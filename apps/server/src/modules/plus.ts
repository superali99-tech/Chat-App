/**
 * Verda Plus: status, free trial, buying, and paying by card with Stripe Checkout and its webhook.
 * Without card payments (CARD_PAYMENTS, off by default) a month or a year is active as soon as it is bought, nothing is
 * charged, and it ends by itself.
 * Paying by card needs CARD_PAYMENTS=true and STRIPE_SECRET_KEY: the price is PLUS_PRICE_CENTS a month or PLUS_YEAR_PRICE_CENTS a year (or prices
 * set up in Stripe, STRIPE_PLUS_PRICE_ID and STRIPE_PLUS_YEAR_PRICE_ID).
 * Payments, renewals and cancellations are looked up at Stripe when the app asks for the account, so the webhook
 * (STRIPE_WEBHOOK_SECRET) is optional; with it they arrive at once. Without Stripe the free trial still works, and
 * admins can grant Plus in the admin console.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { config } from '../config.js';
import { one, q } from '../db.js';
import { badRequest, conflict, forbidden, parse, unavailable } from '../lib/http.js';
import { requireAuth } from '../lib/auth.js';
import { PLUS_COLUMNS, buyPlus, plusOffer, plusState, setPlus, shop, type PlusPlan, type PlusRow } from '../lib/plus.js';
import { rateLimited } from '../lib/redis.js';
import { toUser } from '../realtime/io.js';
import { applyBusinessCheckout } from './business.js';

/** Stripe can be asked: also without card payments, for subscriptions from before they were turned off */
const stripeReady = () => config.plus.enabled && !!config.stripe.secretKey;

async function stripe(path: string, params?: Record<string, string>, method: 'GET' | 'POST' | 'DELETE' = 'POST') {
  const res = await fetch(`${config.stripe.apiUrl}/v1/${path}`, {
    method,
    headers: { Authorization: `Bearer ${config.stripe.secretKey}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params ? new URLSearchParams(params) : undefined,
    signal: AbortSignal.timeout(20_000),
  }).catch(() => null);
  const data: any = await res?.json().catch(() => null);
  if (!res?.ok) throw unavailable('payment_error', data?.error?.message ?? 'Der Zahlungsanbieter ist nicht erreichbar.');
  return data;
}

type StripeRow = PlusRow & { stripe_subscription_id: string | null; stripe_customer_id: string | null; stripe_checkout_id: string | null };

async function plusRow(userId: string) {
  return one<StripeRow>(`SELECT ${PLUS_COLUMNS}, stripe_subscription_id, stripe_customer_id, stripe_checkout_id FROM users WHERE id=$1`, [userId]);
}

/**
 * When a subscription made now is charged for the first time; null: at once. The free month comes first for everyone who
 * has not had it, and during a trial or a gift of Plus it is charged when that ends (Stripe needs 48 hours ahead).
 */
function firstCharge(r: PlusRow | undefined): Date | null {
  const s = plusState(r);
  if (s.trialAvailable) return new Date(Date.now() + config.plus.trialDays * 86_400_000);
  if (!s.active || s.source === 'stripe') return null;
  return new Date(Math.max(Date.parse(s.until!), Date.now() + 49 * 3_600_000));
}

async function statusFor(userId: string) {
  const r = await plusRow(userId);
  const { price, regularPrice, promo, year } = plusOffer();
  return {
    ...plusState(r),
    enabled: config.plus.enabled,
    price,
    regularPrice,
    promo,
    year,
    trialDays: config.plus.trialDays,
    ...shop(),
    /** the first payment of a subscription made now (null: today) */
    firstCharge: firstCharge(r)?.toISOString() ?? null,
    canCancel: !!r?.stripe_subscription_id && plusState(r).active,
  };
}

/** the plan a checkout page is for (those from before the yearly plan say nothing: a month) */
const planOf = (session: any): PlusPlan => (session?.metadata?.plan === 'year' ? 'year' : 'month');

const idOf = (x: any): string | null => (typeof x === 'string' ? x : x?.id ?? null);

/** Applies a Stripe subscription to its user: Plus until the end of the paid period, or the end of Plus. */
async function applySubscription(sub: any, userIdHint?: string | null) {
  const user =
    (userIdHint && (await one<{ id: string; stripe_subscription_id: string | null }>(`SELECT id, stripe_subscription_id FROM users WHERE id=$1`, [userIdHint]))) ||
    (sub.metadata?.userId && (await one<{ id: string; stripe_subscription_id: string | null }>(`SELECT id, stripe_subscription_id FROM users WHERE id=$1`, [sub.metadata.userId]))) ||
    (await one<{ id: string; stripe_subscription_id: string | null }>(`SELECT id, stripe_subscription_id FROM users WHERE stripe_subscription_id=$1`, [sub.id]));
  if (!user) return;
  const periodEnd = sub.current_period_end ?? sub.items?.data?.[0]?.current_period_end;
  const live = ['active', 'trialing', 'past_due'].includes(sub.status) && !!periodEnd;
  // news about an older subscription must not end the one the user has now
  if (!live && user.stripe_subscription_id && user.stripe_subscription_id !== sub.id) return;
  // a subscription that is over for good is forgotten, so it is not looked up again
  const over = ['canceled', 'incomplete_expired'].includes(sub.status);
  await q(`UPDATE users SET stripe_subscription_id=$2, stripe_customer_id=coalesce($3, stripe_customer_id) WHERE id=$1`, [user.id, over ? null : sub.id, idOf(sub.customer)]);
  if (live) {
    const item = sub.items?.data?.[0];
    const interval = item?.price?.recurring?.interval ?? item?.plan?.interval ?? sub.metadata?.plan;
    await q(`UPDATE users SET plus_plan=$2 WHERE id=$1`, [user.id, interval === 'year' ? 'year' : 'month']);
    // a subscription that starts with the free month uses it up
    await setPlus(user.id, new Date(periodEnd * 1000), 'stripe', { cancelAtPeriodEnd: !!sub.cancel_at_period_end, trial: sub.status === 'trialing' });
  } else {
    const ended = await one(
      `UPDATE users SET plus_until = least(plus_until, now()), plus_cancel_at_period_end=false WHERE id=$1 AND plus_source='stripe' AND plus_until > now() RETURNING 1`,
      [user.id],
    );
    if (ended) toUser(user.id, 'me:update', {});
  }
}

/** A checkout the user went through: its subscription becomes their Plus. One that is over is forgotten. */
async function applyCheckout(session: any, userId: string | null) {
  if (!userId) return;
  if (session.status === 'complete' && session.subscription) await applySubscription(await stripe(`subscriptions/${idOf(session.subscription)}`, undefined, 'GET'), userId);
  if (session.status !== 'open') await q(`UPDATE users SET stripe_checkout_id=NULL WHERE id=$1 AND stripe_checkout_id=$2`, [userId, session.id]);
}

/**
 * Brings Plus up to date with Stripe without its webhook (or before it arrives): a checkout that was paid, and a
 * subscription at the end of its paid period (renewed, or over). Stripe is asked at most a few times per account.
 */
export async function syncPlus(userId: string) {
  if (!stripeReady()) return;
  try {
    const r = await one<{ stripe_checkout_id: string | null; stripe_subscription_id: string | null; due: boolean }>(
      `SELECT stripe_checkout_id, stripe_subscription_id,
              stripe_subscription_id IS NOT NULL AND (plus_until IS NULL OR plus_until < now() + interval '1 hour') AS due
         FROM users WHERE id=$1`,
      [userId],
    );
    if (r?.stripe_checkout_id && !(await rateLimited(`plus-sync-checkout:${userId}`, 30, 60)))
      await applyCheckout(await stripe(`checkout/sessions/${r.stripe_checkout_id}`, undefined, 'GET'), userId);
    else if (r?.due && !(await rateLimited(`plus-sync-renewal:${userId}`, 1, 600)))
      await applySubscription(await stripe(`subscriptions/${r.stripe_subscription_id}`, undefined, 'GET'), userId);
  } catch {
    /* Stripe (or the database) not reachable: the next visit tries again */
  }
}

/** Who subscribes: asked for in the app and handed to Stripe, which writes the invoices. Verda does not keep it. */
const billingSchema = z
  .object({
    firstName: z.string().trim().min(1).max(80),
    lastName: z.string().trim().min(1).max(80),
    email: z.string().trim().email().max(200),
    phone: z.string().trim().regex(/^\+?[\d\s()/-]{5,30}$/),
    street: z.string().trim().min(3).max(200),
    zip: z.string().trim().min(3).max(12),
    city: z.string().trim().min(2).max(100),
    state: z.string().trim().max(100).default(''),
    country: z.string().regex(/^[A-Z]{2}$/),
  })
  .refine((b) => b.country !== 'DE' || /^\d{5}$/.test(b.zip), { path: ['zip'], message: 'Eine deutsche PLZ hat 5 Ziffern.' });

/** The Stripe customer of a user with these details: brought up to date, or a new one. */
async function customerFor(userId: string, existing: string | null, b: z.infer<typeof billingSchema>): Promise<string> {
  const params = {
    name: `${b.firstName} ${b.lastName}`,
    email: b.email,
    phone: b.phone,
    'address[line1]': b.street,
    'address[postal_code]': b.zip,
    'address[city]': b.city,
    'address[state]': b.state,
    'address[country]': b.country,
    'preferred_locales[0]': 'de',
    'metadata[userId]': userId,
  };
  // one that is gone at Stripe (deleted there, or from its test mode) is replaced
  const updated = existing ? await stripe(`customers/${existing}`, params).catch(() => null) : null;
  const id = updated?.id ?? (await stripe('customers', params)).id;
  if (id !== existing) await q(`UPDATE users SET stripe_customer_id=$2 WHERE id=$1`, [userId, id]);
  return id;
}

/**
 * For an account that is being deleted: its subscription must not be charged any more. `now` ends it at once, otherwise
 * it ends with the paid period, as the account can still be restored.
 */
export async function stopSubscription(userId: string, now = false) {
  const r = await plusRow(userId);
  if (!r?.stripe_subscription_id || !stripeReady()) return;
  const path = `subscriptions/${r.stripe_subscription_id}`;
  await applySubscription(now ? await stripe(path, undefined, 'DELETE') : await stripe(path, { cancel_at_period_end: 'true' }), userId);
}

/** Checks Stripe's signature (header "t=…,v1=…") over the raw request body. */
function verifyStripeSignature(raw: string, header: string | undefined) {
  if (!header || !config.stripe.webhookSecret) return false;
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=') as [string, string]));
  const t = Number(parts.t);
  if (!t || Math.abs(Date.now() / 1000 - t) > 300) return false;
  const expected = createHmac('sha256', config.stripe.webhookSecret).update(`${t}.${raw}`).digest();
  return header
    .split(',')
    .filter((p) => p.startsWith('v1='))
    .some((p) => {
      const got = Buffer.from(p.slice(3), 'hex');
      return got.length === expected.length && timingSafeEqual(got, expected);
    });
}

export default async function plusRoutes(app: FastifyInstance) {
  // Stripe calls these without a login; the webhook is checked by its signature
  await app.register(async (open) => {
    open.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => done(null, body));
    open.post('/plus/stripe/webhook', { config: { summary: 'Stripe events for Verda Plus subscriptions' } }, async (req, reply) => {
      const raw = String(req.body ?? '');
      if (!verifyStripeSignature(raw, req.headers['stripe-signature'] as string | undefined)) return reply.status(400).send({ error: 'bad_signature' });
      const event = JSON.parse(raw);
      const obj = event.data?.object ?? {};
      if ((event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') && obj.mode === 'payment') {
        await applyBusinessCheckout(obj);
      } else if (event.type === 'checkout.session.completed' && obj.mode === 'subscription' && obj.subscription) {
        await applyCheckout(obj, obj.client_reference_id ?? obj.metadata?.userId ?? null);
      } else if (event.type?.startsWith('customer.subscription.')) {
        await applySubscription(obj);
      } else if (event.type === 'invoice.paid' && (obj.subscription || obj.parent?.subscription_details?.subscription)) {
        await applySubscription(await stripe(`subscriptions/${obj.subscription ?? obj.parent.subscription_details.subscription}`, undefined, 'GET'));
      }
      return { received: true };
    });
    // where Stripe Checkout returns to: a plain page, as the payment happens in the browser outside the app
    open.get('/plus/checkout/done', async (req, reply) => {
      const query = req.query as { ok?: string; kind?: string; session_id?: string };
      const ok = query.ok !== '0';
      const business = query.kind === 'business';
      // the payment counts at once, without waiting for the app or Stripe's webhook: the session is looked up at
      // Stripe by its id, so a made-up link changes nothing
      if (ok && config.stripe.secretKey && /^cs_[A-Za-z0-9_]{10,200}$/.test(query.session_id ?? '')) {
        try {
          if (!(await rateLimited(`checkout-done:${req.ip}`, 60, 600))) {
            const session = await stripe(`checkout/sessions/${query.session_id}`, undefined, 'GET');
            if (session?.mode === 'payment') await applyBusinessCheckout(session);
            else if (session?.mode === 'subscription' && stripeReady()) await applyCheckout(session, session.client_reference_id ?? session.metadata?.userId ?? null);
          }
        } catch {
          /* the app and the webhook pick the payment up as well */
        }
      }
      const product = `${config.appName} ${business ? 'Business' : 'Plus'}`;
      const text = !ok
        ? `Es wurde nichts berechnet. Du kannst dieses Fenster schließen und zu ${config.appName} zurückkehren.`
        : business
          ? `Danke für deine Zahlung! Dein Business-Konto wird in wenigen Sekunden freigeschaltet. Du kannst dieses Fenster schließen und zu ${config.appName} zurückkehren.`
          : `Dein Abo ist aktiv. Du kannst dieses Fenster schließen und zu ${config.appName} zurückkehren.`;
      reply.type('text/html; charset=utf-8');
      return `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${product}</title>
<style>body{font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:90vh;margin:0;background:#06100c;color:#edf5f1;text-align:center}main{max-width:340px;padding:24px}h1{font-size:24px}p{color:#9db0a7;line-height:1.5}</style></head>
<body><main><div style="font-size:56px">${ok ? (business ? '💼' : '👑') : '↩️'}</div><h1>${ok ? `Willkommen bei ${product}!` : 'Zahlung abgebrochen'}</h1>
<p>${text}</p></main></body></html>`;
    });
  });

  await app.register(async (auth) => {
    auth.addHook('preHandler', requireAuth);

    auth.get('/plus', { config: { summary: 'Verda Plus status and offer' } }, async (req) => {
      await syncPlus(req.auth!.sub);
      return statusFor(req.auth!.sub);
    });

    auth.post('/plus/trial', { config: { summary: 'Start the free trial of Verda Plus' } }, async (req) => {
      const me = req.auth!.sub;
      if (!config.plus.enabled || config.plus.trialDays <= 0) throw forbidden('trial_unavailable', 'Kein Testzeitraum verfügbar.');
      const r = await plusRow(me);
      const s = plusState(r);
      if (s.active) throw conflict('already_plus', 'Du hast Verda Plus bereits.');
      if (r?.plus_trial_used) throw conflict('trial_used', 'Du hast Verda Plus bereits getestet.');
      await setPlus(me, new Date(Date.now() + config.plus.trialDays * 86_400_000), 'trial', { trial: true });
      return statusFor(me);
    });

    auth.post('/plus/trial/end', { config: { summary: 'End the free trial of Verda Plus now (there is no second one)' } }, async (req) => {
      const me = req.auth!.sub;
      const s = plusState(await plusRow(me));
      if (!s.active || s.source !== 'trial') throw badRequest('no_trial', 'Es läuft gerade kein Testzeitraum.');
      await setPlus(me, new Date(), 'trial', { trial: true });
      return statusFor(me);
    });

    auth.post('/plus/checkout', { config: { summary: 'Buy Verda Plus: active at once (url null), or the Stripe Checkout page to pay by card' } }, async (req) => {
      const me = req.auth!.sub;
      // apps before 1.8 send nothing and mean the month
      const { plan, billing } = parse(z.object({ plan: z.enum(['month', 'year']).default('month'), billing: billingSchema.optional() }), req.body ?? {});
      if (!config.plus.enabled) throw forbidden('plus_disabled', 'Verda Plus ist auf diesem Server nicht verfügbar.');
      if (!shop().payments) throw unavailable('payments_not_configured', 'Bezahlen ist auf diesem Server noch nicht eingerichtet.');
      if (await rateLimited(`plus-checkout:${me}`, 10, 3600)) throw badRequest('rate_limited', 'Bitte versuche es später erneut.');
      const offer = plusOffer();
      if (plan === 'year' && !offer.year) throw badRequest('no_year_plan', 'Das Jahresabo gibt es auf diesem Server nicht.');
      if (!config.payments.card) {
        if (!(await buyPlus(me, plan))) throw conflict('already_plus', 'Du hast Verda Plus bereits.');
        return { url: null, plus: await statusFor(me) };
      }
      let r = await plusRow(me);
      const customer = billing ? await customerFor(me, r?.stripe_customer_id ?? null, billing) : r?.stripe_customer_id ?? null;
      // a payment page that is still open is used again, so nobody pays twice; one that was paid counts now
      if (r?.stripe_checkout_id) {
        const look = () => stripe(`checkout/sessions/${r!.stripe_checkout_id}`, undefined, 'GET').catch(() => null);
        let open = await look();
        // the other plan is wanted now, or the page is not for this customer: it closes, so that only one can be paid
        const same = planOf(open) === plan && (!billing || idOf(open?.customer) === customer);
        if (open?.status === 'open' && !same) open = await stripe(`checkout/sessions/${r.stripe_checkout_id}/expire`).catch(look);
        if (open?.status === 'open' && open.url && same) return { url: open.url };
        if (open) {
          await applyCheckout(open, me);
          if (open.status === 'complete') return { url: null, plus: await statusFor(me) };
          r = await plusRow(me);
        }
      }
      if (r?.stripe_subscription_id && plusState(r).active && !r.plus_cancel_at_period_end) throw conflict('already_plus', 'Du hast Verda Plus bereits.');
      const done = `${config.apiUrl}/plus/checkout/done`;
      const charge = firstCharge(r);
      const stripePrice = plan === 'year' ? config.plus.stripeYearPriceId : config.plus.stripePriceId;
      const price: Record<string, string> = stripePrice
        ? { 'line_items[0][price]': stripePrice }
        : {
            'line_items[0][price_data][currency]': 'eur',
            // during an offer the subscription keeps the offer's price
            'line_items[0][price_data][unit_amount]': String(plan === 'year' ? config.plus.yearCents : offer.cents),
            'line_items[0][price_data][recurring][interval]': plan,
            'line_items[0][price_data][product_data][name]': `${config.appName} Plus`,
            'line_items[0][price_data][product_data][description]': plan === 'year' ? 'Ein Jahr Verda Plus: KI ohne API-Schlüssel, Nachrichten-Effekte, Sticker und mehr' : 'KI ohne API-Schlüssel, Nachrichten-Effekte, Sticker und mehr – monatlich kündbar',
          };
      const session = await stripe('checkout/sessions', {
        mode: 'subscription',
        ...price,
        'line_items[0][quantity]': '1',
        success_url: `${done}?ok=1&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${done}?ok=0`,
        client_reference_id: me,
        'metadata[userId]': me,
        'metadata[plan]': plan,
        'subscription_data[metadata][userId]': me,
        'subscription_data[metadata][plan]': plan,
        // Stripe checks the card now and charges it on that day
        ...(charge ? { 'subscription_data[trial_end]': String(Math.floor(charge.getTime() / 1000)) } : {}),
        payment_method_collection: 'always',
        allow_promotion_codes: 'true',
        locale: 'de',
        expires_at: String(Math.floor(Date.now() / 1000) + 2 * 3600),
        ...(customer ? { customer } : {}),
        // apps before 1.8.1 do not ask for the address: Stripe does
        ...(billing ? {} : { billing_address_collection: 'required' }),
      });
      await q(`UPDATE users SET stripe_checkout_id=$2 WHERE id=$1`, [me, session.id]);
      return { url: session.url };
    });

    auth.post('/plus/cancel', { config: { summary: 'Cancel the subscription at the end of the paid period' } }, async (req) => {
      const me = req.auth!.sub;
      const r = await plusRow(me);
      if (!r?.stripe_subscription_id || !stripeReady()) throw badRequest('nothing_to_cancel', 'Es gibt kein laufendes Abo. Einen Testzeitraum beendest du mit „Testzeitraum beenden“.');
      await applySubscription(await stripe(`subscriptions/${r.stripe_subscription_id}`, { cancel_at_period_end: 'true' }), me);
      return statusFor(me);
    });

    auth.post('/plus/resume', { config: { summary: 'Keep a cancelled subscription running' } }, async (req) => {
      const me = req.auth!.sub;
      const r = await plusRow(me);
      if (!r?.stripe_subscription_id || !stripeReady()) throw badRequest('nothing_to_resume', 'Es gibt kein Abo zum Fortsetzen.');
      await applySubscription(await stripe(`subscriptions/${r.stripe_subscription_id}`, { cancel_at_period_end: 'false' }), me);
      return statusFor(me);
    });
  });
}
