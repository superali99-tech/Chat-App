/**
 * Verda Plus subscription: status, free trial, paying with Stripe Checkout and Stripe's webhook.
 * Paying needs STRIPE_SECRET_KEY, STRIPE_PLUS_PRICE_ID and (for renewals and cancellations) STRIPE_WEBHOOK_SECRET.
 * Without them the free trial still works, and admins can grant Plus in the admin console.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { config } from '../config.js';
import { one, q } from '../db.js';
import { badRequest, conflict, forbidden, unavailable } from '../lib/http.js';
import { requireAuth } from '../lib/auth.js';
import { PLUS_COLUMNS, plusState, setPlus, type PlusRow } from '../lib/plus.js';
import { rateLimited } from '../lib/redis.js';
import { applyBusinessCheckout } from './business.js';

const paymentsReady = () => !!config.stripe.secretKey && !!config.plus.stripePriceId;

async function stripe(path: string, params?: Record<string, string>, method: 'GET' | 'POST' = 'POST') {
  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method,
    headers: { Authorization: `Bearer ${config.stripe.secretKey}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params ? new URLSearchParams(params) : undefined,
    signal: AbortSignal.timeout(20_000),
  }).catch(() => null);
  const data: any = await res?.json().catch(() => null);
  if (!res?.ok) throw unavailable('payment_error', data?.error?.message ?? 'Der Zahlungsanbieter ist nicht erreichbar.');
  return data;
}

async function plusRow(userId: string) {
  return one<PlusRow & { stripe_subscription_id: string | null; stripe_customer_id: string | null }>(
    `SELECT ${PLUS_COLUMNS}, stripe_subscription_id, stripe_customer_id FROM users WHERE id=$1`,
    [userId],
  );
}

async function statusFor(userId: string) {
  const r = await plusRow(userId);
  return {
    ...plusState(r),
    enabled: config.plus.enabled,
    price: config.plus.priceLabel,
    trialDays: config.plus.trialDays,
    payments: paymentsReady(),
    canCancel: !!r?.stripe_subscription_id && plusState(r).active,
  };
}

/** Applies a Stripe subscription to its user: Plus until the end of the paid period. */
async function applySubscription(sub: any, userIdHint?: string | null) {
  const user =
    (userIdHint && (await one<{ id: string }>(`SELECT id FROM users WHERE id=$1`, [userIdHint]))) ||
    (sub.metadata?.userId && (await one<{ id: string }>(`SELECT id FROM users WHERE id=$1`, [sub.metadata.userId]))) ||
    (await one<{ id: string }>(`SELECT id FROM users WHERE stripe_subscription_id=$1`, [sub.id]));
  if (!user) return;
  const periodEnd = sub.current_period_end ?? sub.items?.data?.[0]?.current_period_end;
  const live = ['active', 'trialing', 'past_due'].includes(sub.status) && periodEnd;
  await q(`UPDATE users SET stripe_subscription_id=$2, stripe_customer_id=coalesce($3, stripe_customer_id) WHERE id=$1`, [
    user.id,
    sub.id,
    typeof sub.customer === 'string' ? sub.customer : sub.customer?.id ?? null,
  ]);
  if (live) await setPlus(user.id, new Date(periodEnd * 1000), 'stripe', { cancelAtPeriodEnd: !!sub.cancel_at_period_end });
  else await q(`UPDATE users SET plus_until = least(plus_until, now()), plus_cancel_at_period_end=false WHERE id=$1 AND plus_source='stripe'`, [user.id]);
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
        await applySubscription(await stripe(`subscriptions/${obj.subscription}`, undefined, 'GET'), obj.client_reference_id ?? obj.metadata?.userId);
      } else if (event.type?.startsWith('customer.subscription.')) {
        await applySubscription(obj);
      } else if (event.type === 'invoice.paid' && (obj.subscription || obj.parent?.subscription_details?.subscription)) {
        await applySubscription(await stripe(`subscriptions/${obj.subscription ?? obj.parent.subscription_details.subscription}`, undefined, 'GET'));
      }
      return { received: true };
    });
    // where Stripe Checkout returns to: a plain page, as the payment happens in the browser outside the app
    open.get('/plus/checkout/done', async (req, reply) => {
      const query = req.query as { ok?: string; kind?: string };
      const ok = query.ok !== '0';
      const business = query.kind === 'business';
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

    auth.get('/plus', { config: { summary: 'Verda Plus status and offer' } }, async (req) => statusFor(req.auth!.sub));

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

    auth.post('/plus/checkout', { config: { summary: 'Stripe Checkout page for subscribing to Verda Plus' } }, async (req) => {
      const me = req.auth!.sub;
      if (!paymentsReady()) throw unavailable('payments_not_configured', 'Bezahlen ist auf diesem Server noch nicht eingerichtet.');
      if (await rateLimited(`plus-checkout:${me}`, 10, 3600)) throw badRequest('rate_limited', 'Bitte versuche es später erneut.');
      const r = await plusRow(me);
      if (r?.stripe_subscription_id && plusState(r).active && !r.plus_cancel_at_period_end) throw conflict('already_plus', 'Du hast Verda Plus bereits.');
      const done = `${config.apiUrl}/plus/checkout/done`;
      const session = await stripe('checkout/sessions', {
        mode: 'subscription',
        'line_items[0][price]': config.plus.stripePriceId,
        'line_items[0][quantity]': '1',
        success_url: `${done}?ok=1`,
        cancel_url: `${done}?ok=0`,
        client_reference_id: me,
        'metadata[userId]': me,
        'subscription_data[metadata][userId]': me,
        allow_promotion_codes: 'true',
        locale: 'de',
        ...(r?.stripe_customer_id ? { customer: r.stripe_customer_id } : {}),
      });
      return { url: session.url };
    });

    auth.post('/plus/cancel', { config: { summary: 'Cancel the subscription at the end of the paid period' } }, async (req) => {
      const me = req.auth!.sub;
      const r = await plusRow(me);
      if (!r?.stripe_subscription_id || !paymentsReady()) throw badRequest('nothing_to_cancel', 'Es gibt kein laufendes Abo. Ein Testzeitraum endet von selbst.');
      await applySubscription(await stripe(`subscriptions/${r.stripe_subscription_id}`, { cancel_at_period_end: 'true' }), me);
      return statusFor(me);
    });

    auth.post('/plus/resume', { config: { summary: 'Keep a cancelled subscription running' } }, async (req) => {
      const me = req.auth!.sub;
      const r = await plusRow(me);
      if (!r?.stripe_subscription_id || !paymentsReady()) throw badRequest('nothing_to_resume', 'Es gibt kein Abo zum Fortsetzen.');
      await applySubscription(await stripe(`subscriptions/${r.stripe_subscription_id}`, { cancel_at_period_end: 'false' }), me);
      return statusFor(me);
    });
  });
}
