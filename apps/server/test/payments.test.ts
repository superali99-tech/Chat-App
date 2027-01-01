/**
 * Paying by card (CARD_PAYMENTS) for Verda Plus and the business setup fee with nothing but STRIPE_SECRET_KEY: no Stripe price and no webhook.
 * Stripe itself is played by a small local server that answers the few API calls Verda makes.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import { randomBytes } from 'node:crypto';

const DAY = 86_400;
const now = () => Math.floor(Date.now() / 1000);
/** a limited offer that is running: 6,99 € instead of 20,99 € a month */
const PROMO = { label: 'Angebot', until: new Date(Date.now() + 7 * DAY * 1000).toISOString() };

/* ───────────── a stand-in for Stripe's API ───────────── */

const sessions = new Map<string, any>();
const subscriptions = new Map<string, any>();
const customers = new Map<string, Record<string, string>>();
const calls: { method: string; path: string; params: URLSearchParams }[] = [];
let stripeServer: Server;

function json(res: any, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

function startStripe(): Promise<string> {
  stripeServer = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const path = (req.url ?? '').replace(/^\/v1\//, '');
      const params = new URLSearchParams(raw);
      calls.push({ method: req.method!, path, params });
      if (req.headers.authorization !== 'Bearer sk_test_verda') return json(res, 401, { error: { message: 'Invalid API Key provided' } });
      if (req.method === 'POST' && path === 'checkout/sessions') {
        const id = `cs_test_${randomBytes(12).toString('hex')}`;
        const s = {
          id,
          object: 'checkout.session',
          status: 'open',
          mode: params.get('mode'),
          url: `https://checkout.stripe.test/${id}`,
          client_reference_id: params.get('client_reference_id'),
          metadata: { userId: params.get('metadata[userId]'), kind: params.get('metadata[kind]') ?? undefined, plan: params.get('metadata[plan]') ?? undefined },
          payment_status: 'unpaid',
          subscription: null,
          payment_intent: null,
          customer: params.get('customer'),
          params,
        };
        sessions.set(id, s);
        return json(res, 200, s);
      }
      const expire = path.match(/^checkout\/sessions\/(cs_\w+)\/expire$/);
      if (expire && req.method === 'POST') {
        const s = sessions.get(expire[1]);
        if (s?.status !== 'open') return json(res, 400, { error: { message: 'Only open sessions can be expired' } });
        s.status = 'expired';
        return json(res, 200, s);
      }
      const session = path.match(/^checkout\/sessions\/(cs_\w+)$/);
      if (session) return sessions.has(session[1]) ? json(res, 200, sessions.get(session[1])) : json(res, 404, { error: { message: 'No such checkout.session' } });
      const customer = path.match(/^customers(?:\/(cus_\w+))?$/);
      if (customer && req.method === 'POST') {
        if (customer[1] && !customers.has(customer[1])) return json(res, 404, { error: { message: 'No such customer' } });
        const id = customer[1] ?? `cus_test_${randomBytes(6).toString('hex')}`;
        customers.set(id, Object.fromEntries(params));
        return json(res, 200, { id, object: 'customer' });
      }
      const sub = path.match(/^subscriptions\/(sub_\w+)$/);
      if (sub && subscriptions.has(sub[1])) {
        const s = subscriptions.get(sub[1]);
        if (req.method === 'DELETE') s.status = 'canceled';
        if (req.method === 'POST' && params.has('cancel_at_period_end')) s.cancel_at_period_end = params.get('cancel_at_period_end') === 'true';
        return json(res, 200, s);
      }
      json(res, 404, { error: { message: `No such route: ${req.method} ${path}` } });
    });
  });
  return new Promise((r) => stripeServer.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${(stripeServer.address() as any).port}`)));
}

/** The customer pays on Stripe's page. */
function pay(sessionId: string) {
  const s = sessions.get(sessionId);
  s.status = 'complete';
  if (s.mode === 'subscription') {
    const trialEnd = Number(s.params.get('subscription_data[trial_end]')) || 0;
    const id = `sub_test_${randomBytes(8).toString('hex')}`;
    subscriptions.set(id, {
      id,
      object: 'subscription',
      status: trialEnd ? 'trialing' : 'active',
      current_period_end: trialEnd || now() + 30 * DAY,
      cancel_at_period_end: false,
      customer: s.customer ?? 'cus_test_1',
      metadata: { userId: s.params.get('subscription_data[metadata][userId]') },
      items: { data: [{ price: { recurring: { interval: s.params.get('line_items[0][price_data][recurring][interval]') } } }] },
    });
    s.subscription = id;
    s.payment_status = trialEnd ? 'no_payment_required' : 'paid';
  } else {
    s.payment_status = 'paid';
    s.payment_intent = `pi_test_${randomBytes(8).toString('hex')}`;
  }
}

/* ───────────── a stand-in for the AI provider: remembers which API key asked ───────────── */

const SERVER_KEY = 'sk-ant-server-0123456789abcdefghij';
const OWN_KEY = 'sk-ant-own-0123456789abcdefghijklm';
const aiCalls: { path: string; key: string | undefined }[] = [];
let aiServer: Server;

function startAi(): Promise<string> {
  aiServer = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      const path = (req.url ?? '').split('?')[0];
      // the SDK sends the key as a bearer token (older ones: x-api-key)
      const key = (req.headers['x-api-key'] as string | undefined) ?? req.headers.authorization?.replace(/^Bearer /, '');
      aiCalls.push({ path, key });
      if (key !== SERVER_KEY && key !== OWN_KEY) return json(res, 401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } });
      if (path.startsWith('/v1/models/')) return json(res, 200, { type: 'model', id: path.split('/').pop(), display_name: 'Claude', created_at: '2026-01-01T00:00:00Z' });
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const send = (type: string, data: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      send('message_start', { message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-test', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 5, output_tokens: 1 } } });
      send('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
      send('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'Hallo' } });
      send('content_block_stop', { index: 0 });
      send('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 3 } });
      send('message_stop', {});
      res.end();
    });
  });
  return new Promise((r) => aiServer.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${(aiServer.address() as any).port}`)));
}

/* ───────────── the Verda server ───────────── */

let base = '';
let app: any;
let q: (sql: string, params?: unknown[]) => Promise<any[]>;
let redis: any;

async function api(token: string | null, method: string, path: string, body?: unknown, extra: Record<string, string> = {}) {
  const r = await fetch(base + path, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...extra, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let data: any;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  if (!r.ok) throw Object.assign(new Error(`${method} ${path} → ${r.status} ${text}`), { status: r.status, body: data });
  return data;
}

async function signup(name: string) {
  const phone = `+99900${String(Date.now()).slice(-7)}${randomBytes(1)[0] % 10}`;
  const { devCode } = await api(null, 'POST', '/auth/otp/request', { phone });
  const r = await api(null, 'POST', '/auth/otp/verify', { phone, code: devCode, device: { name: 'Vitest', platform: 'web' } });
  await api(r.accessToken, 'PATCH', '/me', { displayName: name });
  return { token: r.accessToken as string, userId: r.user?.id ?? (await api(r.accessToken, 'GET', '/me')).id as string };
}

const sessionOf = (url: string) => url.split('/').pop()!;
const created = () => calls.filter((c) => c.method === 'POST' && c.path === 'checkout/sessions');

beforeAll(async () => {
  process.env.CARD_PAYMENTS = 'true';
  process.env.STRIPE_SECRET_KEY = 'sk_test_verda';
  process.env.STRIPE_API_URL = await startStripe();
  process.env.ANTHROPIC_API_KEY = SERVER_KEY;
  process.env.ANTHROPIC_BASE_URL = await startAi();
  delete process.env.ANTHROPIC_AUTH_TOKEN;
  delete process.env.STRIPE_PLUS_PRICE_ID;
  delete process.env.STRIPE_WEBHOOK_SECRET;
  process.env.PLUS_PROMO_LABEL = PROMO.label;
  process.env.PLUS_PROMO_UNTIL = PROMO.until;
  ({ redis } = await import('../src/lib/redis.js'));
  await redis.flushdb();
  const { migrate } = await import('../src/migrate.js');
  await migrate(() => {});
  ({ q } = await import('../src/db.js'));
  const { buildApp } = await import('../src/app.js');
  app = await buildApp();
  await app.listen({ port: 0, host: '127.0.0.1' });
  base = `http://127.0.0.1:${(app.server.address() as any).port}`;
});

afterAll(async () => {
  await app?.close();
  const { pool } = await import('../src/db.js');
  await pool.end();
  redis?.disconnect();
  stripeServer?.close();
  aiServer?.close();
});

describe('Apps up to 1.6', () => {
  it('hear that the Advent calendar is closed', async () => {
    const U = await signup('Ada Alt');
    expect(await api(U.token, 'GET', '/advent')).toMatchObject({ season: null, today: null, openUpTo: 0, opened: [] });
    expect((await api(U.token, 'GET', '/me')).advent).toBeUndefined();
  });
});

describe('Verda Plus with only a Stripe key', () => {
  it('sells the monthly subscription, notices the payment, cancels, renews and ends without a webhook', async () => {
    const U = await signup('Paula Plus');
    expect((await api(null, 'GET', '/config')).plus).toMatchObject({ enabled: true, payments: true, price: '6,99 €', regularPrice: '20,99 €', promo: PROMO });
    expect(await api(U.token, 'GET', '/plus')).toMatchObject({ active: false, payments: true, trialAvailable: true, price: '6,99 €', regularPrice: '20,99 €', promo: PROMO });

    // the price comes from the server's settings: no price has to be set up in Stripe
    const { url } = await api(U.token, 'POST', '/plus/checkout');
    expect(url).toMatch(/^https:\/\/checkout\.stripe\.test\/cs_test_/);
    const params = created().at(-1)!.params;
    expect(Object.fromEntries(params)).toMatchObject({
      mode: 'subscription',
      'line_items[0][price_data][currency]': 'eur',
      'line_items[0][price_data][unit_amount]': '699',
      'line_items[0][price_data][recurring][interval]': 'month',
      'line_items[0][price_data][product_data][name]': 'Verda Plus',
      client_reference_id: U.userId,
      'subscription_data[metadata][userId]': U.userId,
    });
    expect(params.get('success_url')).toContain('session_id={CHECKOUT_SESSION_ID}');

    // tapping again opens the same payment page: nobody pays twice
    expect((await api(U.token, 'POST', '/plus/checkout')).url).toBe(url);
    expect(created()).toHaveLength(1);

    // not paid yet
    expect((await api(U.token, 'GET', '/plus')).active).toBe(false);
    // paid: the app's next look shows Plus
    pay(sessionOf(url));
    const paid = await api(U.token, 'GET', '/plus');
    expect(paid).toMatchObject({ active: true, source: 'stripe', canCancel: true, cancelAtPeriodEnd: false });
    expect(new Date(paid.until).getTime() / 1000).toBeGreaterThan(now() + 29 * DAY);
    expect((await api(U.token, 'GET', '/me')).plus).toMatchObject({ active: true, source: 'stripe' });
    // the checkout is done with: Stripe is not asked about it again
    const lookups = calls.length;
    await api(U.token, 'GET', '/plus');
    expect(calls.length).toBe(lookups);
    // and the subscription cannot be bought twice
    await expect(api(U.token, 'POST', '/plus/checkout')).rejects.toMatchObject({ status: 409 });

    // cancel and resume go straight to Stripe
    expect(await api(U.token, 'POST', '/plus/cancel')).toMatchObject({ active: true, cancelAtPeriodEnd: true });
    expect(await api(U.token, 'POST', '/plus/resume')).toMatchObject({ active: true, cancelAtPeriodEnd: false });

    // a month later Stripe has renewed the subscription: Plus follows when the paid period runs out
    const sub = [...subscriptions.values()].find((s) => s.metadata.userId === U.userId);
    sub.current_period_end = now() + 60 * DAY;
    await q(`UPDATE users SET plus_until = now() + interval '10 minutes' WHERE id=$1`, [U.userId]);
    const renewed = await api(U.token, 'GET', '/plus');
    expect(new Date(renewed.until).getTime() / 1000).toBeGreaterThan(now() + 59 * DAY);

    // the subscription ended (not paid any more): Plus ends with it, and Stripe is not asked about it again
    sub.status = 'canceled';
    await q(`UPDATE users SET plus_until = now() + interval '5 minutes' WHERE id=$1`, [U.userId]);
    await redis.del(`rl:plus-sync-renewal:${U.userId}`);
    expect(await api(U.token, 'GET', '/plus')).toMatchObject({ active: false, canCancel: false });
    expect((await q(`SELECT stripe_subscription_id FROM users WHERE id=$1`, [U.userId]))[0].stripe_subscription_id).toBeNull();
    // the customer can subscribe again
    expect((await api(U.token, 'POST', '/plus/checkout')).url).toMatch(/^https:\/\/checkout\.stripe\.test\//);
  });

  it('charges the regular price once the offer is over', async () => {
    const { config } = await import('../src/config.js');
    const until = config.plus.promo.until;
    config.plus.promo.until = '2026-01-01T00:00:00+01:00';
    try {
      expect((await api(null, 'GET', '/config')).plus).toMatchObject({ price: '20,99 €', regularPrice: '20,99 €', promo: null });
      const U = await signup('Rita Regulär');
      await api(U.token, 'POST', '/plus/checkout');
      expect(created().at(-1)!.params.get('line_items[0][price_data][unit_amount]')).toBe('2099');
    } finally {
      config.plus.promo.until = until;
    }
  });

  it('keeps Plus after the free trial: the first payment is due when the trial ends', async () => {
    const U = await signup('Tim Test');
    const trial = await api(U.token, 'POST', '/plus/trial');
    expect(trial).toMatchObject({ active: true, source: 'trial' });
    const { url } = await api(U.token, 'POST', '/plus/checkout');
    const trialEnd = Number(created().at(-1)!.params.get('subscription_data[trial_end]'));
    expect(Math.abs(trialEnd - new Date(trial.until).getTime() / 1000)).toBeLessThan(2);
    pay(sessionOf(url));
    const after = await api(U.token, 'GET', '/plus');
    expect(after).toMatchObject({ active: true, source: 'stripe', trialAvailable: false });
    expect(Math.abs(new Date(after.until).getTime() / 1000 - trialEnd)).toBeLessThan(2);
  });

  it('ends the free trial on request, for good', async () => {
    const U = await signup('Erik Ende');
    await expect(api(U.token, 'POST', '/plus/trial/end')).rejects.toMatchObject({ status: 400 });
    await api(U.token, 'POST', '/plus/trial');
    const ended = await api(U.token, 'POST', '/plus/trial/end');
    expect(ended).toMatchObject({ active: false, source: null, trialAvailable: false });
    expect((await api(U.token, 'GET', '/me')).plus).toMatchObject({ active: false });
    await expect(api(U.token, 'POST', '/plus/trial')).rejects.toMatchObject({ status: 409 });
  });

  it('activates at once when Stripe sends the customer back, before the app asks', async () => {
    const U = await signup('Doris Done');
    const { url } = await api(U.token, 'POST', '/plus/checkout');
    pay(sessionOf(url));
    const page = await fetch(`${base}/plus/checkout/done?ok=1&session_id=${sessionOf(url)}`);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('Willkommen bei Verda Plus');
    expect((await q(`SELECT plus_until > now() AS on, plus_source FROM users WHERE id=$1`, [U.userId]))[0]).toEqual({ on: true, plus_source: 'stripe' });
    // a made-up or unpaid session changes nothing
    const V = await signup('Viktor Vorsicht');
    const open = await api(V.token, 'POST', '/plus/checkout');
    await fetch(`${base}/plus/checkout/done?ok=1&session_id=${sessionOf(open.url)}`);
    await fetch(`${base}/plus/checkout/done?ok=1&session_id=cs_test_doesnotexist000`);
    expect((await q(`SELECT plus_until FROM users WHERE id=$1`, [V.userId]))[0].plus_until).toBeNull();
  });
});

describe('subscribing with name, address and card', () => {
  const billing = { firstName: 'Nora', lastName: 'Neumann', email: 'nora@example.com', phone: '+49 30 1234567', street: 'Gartenweg 12', zip: '80331', city: 'München', state: 'Bayern', country: 'DE' };

  it('hands the details to Stripe and charges nothing during the free month', async () => {
    const U = await signup('Nora Neumann');
    const before = await api(U.token, 'GET', '/plus');
    const inDays = (iso: string) => (Date.parse(iso) / 1000 - now()) / DAY;
    expect(inDays(before.firstCharge)).toBeCloseTo(30, 1);
    const { url } = await api(U.token, 'POST', '/plus/checkout', { plan: 'year', billing });
    const params = created().at(-1)!.params;
    expect(customers.get(params.get('customer')!)).toMatchObject({
      name: 'Nora Neumann',
      email: 'nora@example.com',
      'address[line1]': 'Gartenweg 12',
      'address[postal_code]': '80331',
      'address[city]': 'München',
      'address[state]': 'Bayern',
      'address[country]': 'DE',
    });
    expect(params.get('payment_method_collection')).toBe('always');
    expect(params.has('billing_address_collection')).toBe(false);
    expect((Number(params.get('subscription_data[trial_end]')) - now()) / DAY).toBeCloseTo(30, 1);
    pay(sessionOf(url));
    // the free month is used up by it
    expect(await api(U.token, 'GET', '/plus')).toMatchObject({ active: true, source: 'stripe', plan: 'year', trialAvailable: false, firstCharge: null });
  });

  it('is charged at once without a free month left, and keeps one customer at Stripe', async () => {
    const U = await signup('Otto Ohne');
    await api(U.token, 'POST', '/plus/trial');
    await api(U.token, 'POST', '/plus/trial/end');
    expect((await api(U.token, 'GET', '/plus')).firstCharge).toBeNull();
    const first = await api(U.token, 'POST', '/plus/checkout', { plan: 'month', billing });
    const customer = created().at(-1)!.params.get('customer')!;
    expect(created().at(-1)!.params.has('subscription_data[trial_end]')).toBe(false);
    expect((await api(U.token, 'POST', '/plus/checkout', { plan: 'month', billing: { ...billing, city: 'Berlin' } })).url).toBe(first.url);
    expect(customers.get(customer)!['address[city]']).toBe('Berlin');
    // the customer was deleted at Stripe: a new one, and the old payment page closes
    customers.delete(customer);
    const again = await api(U.token, 'POST', '/plus/checkout', { plan: 'month', billing });
    expect(again.url).not.toBe(first.url);
    expect(sessions.get(sessionOf(first.url)).status).toBe('expired');
  });

  it('refuses incomplete details', async () => {
    const U = await signup('Lena Lücke');
    for (const wrong of [{ firstName: ' ' }, { email: 'keine' }, { zip: '123' }, { country: 'Deutschland' }, { phone: 'abc' }])
      await expect(api(U.token, 'POST', '/plus/checkout', { plan: 'year', billing: { ...billing, ...wrong } })).rejects.toMatchObject({ status: 400 });
  });

  it('ends with the account', async () => {
    const { stopSubscription } = await import('../src/modules/plus.js');
    const U = await signup('Gustav Gegangen');
    const { url } = await api(U.token, 'POST', '/plus/checkout', { plan: 'year', billing });
    pay(sessionOf(url));
    await api(U.token, 'GET', '/plus');
    const sub = subscriptions.get(sessions.get(sessionOf(url)).subscription);
    await stopSubscription(U.userId);
    expect(sub).toMatchObject({ status: 'trialing', cancel_at_period_end: true });
    await stopSubscription(U.userId, true);
    expect(sub.status).toBe('canceled');
    expect((await api(U.token, 'GET', '/plus')).active).toBe(false);
  });
});

describe('business setup fee with only a Stripe key', () => {
  it('takes the 80 € by card and activates the business when Stripe sends the customer back', async () => {
    const U = await signup('Bea Business');
    const billing = { legalName: 'Bea Test GmbH', legalForm: 'GmbH', representative: 'Bea Test', street: 'Hauptstraße 1', zip: '10115', city: 'Berlin', country: 'DE', taxNumber: '12/345/67890', billingEmail: 'rechnung@example.com' };
    const profile = await api(U.token, 'PUT', '/business/me', { name: 'Bea Shop', category: 'Lebensmittel', billing });
    expect(profile.status).toBe('pending_payment');
    expect((await api(U.token, 'GET', '/business/me')).fee).toEqual({ required: true, cents: 8000, label: '80 €', payments: true, checkout: 'card' });
    const { url } = await api(U.token, 'POST', '/business/activation/checkout');
    const params = created().at(-1)!.params;
    expect(Object.fromEntries(params)).toMatchObject({ mode: 'payment', 'line_items[0][price_data][unit_amount]': '8000', 'metadata[kind]': 'business_fee', customer_email: 'rechnung@example.com' });
    expect(params.get('success_url')).toContain('kind=business&session_id={CHECKOUT_SESSION_ID}');
    pay(sessionOf(url));
    await fetch(`${base}/plus/checkout/done?ok=1&kind=business&session_id=${sessionOf(url)}`);
    expect((await q(`SELECT status, activation_source FROM business_profiles WHERE user_id=$1`, [U.userId]))[0]).toEqual({ status: 'active', activation_source: 'stripe' });
  });
});

describe('Verda Plus for a year', () => {
  it('costs 69,99 € once a year and says what it saves', async () => {
    expect((await api(null, 'GET', '/config')).plus.year).toEqual({ price: '69,99 €', perMonth: '5,84 €', savePercent: 72 });
    const U = await signup('Jana Jahr');
    const { url } = await api(U.token, 'POST', '/plus/checkout', { plan: 'year' });
    expect(Object.fromEntries(created().at(-1)!.params)).toMatchObject({
      mode: 'subscription',
      'line_items[0][price_data][unit_amount]': '6999',
      'line_items[0][price_data][recurring][interval]': 'year',
      'metadata[plan]': 'year',
    });
    pay(sessionOf(url));
    expect(await api(U.token, 'GET', '/plus')).toMatchObject({ active: true, source: 'stripe', plan: 'year' });
  });

  it('closes the payment page of the other plan, so only one can be paid', async () => {
    const U = await signup('Wilma Wechsel');
    const month = await api(U.token, 'POST', '/plus/checkout', { plan: 'month' });
    const year = await api(U.token, 'POST', '/plus/checkout', { plan: 'year' });
    expect(year.url).not.toBe(month.url);
    expect(sessions.get(sessionOf(month.url)).status).toBe('expired');
    // the same plan again: the same page
    expect((await api(U.token, 'POST', '/plus/checkout', { plan: 'year' })).url).toBe(year.url);
    await expect(api(U.token, 'POST', '/plus/checkout', { plan: 'day' })).rejects.toMatchObject({ status: 400 });
  });
});

describe('The AI assistant', () => {
  const ask = (token: string, extra?: Record<string, string>) => api(token, 'POST', '/ai/assist', { task: 'correct', text: 'Halo', consentConfirmed: true }, extra);

  it('is included in Plus without an API key, and needs an own key without Plus', async () => {
    const U = await signup('Karla Klug');
    await api(U.token, 'POST', '/ai/consent', { accept: true });
    expect(await api(U.token, 'GET', '/ai/status')).toMatchObject({ available: true, access: 'none', serverKey: true, ownKeys: true, blockedReason: null });
    const before = aiCalls.length;
    await expect(ask(U.token)).rejects.toMatchObject({ status: 403, body: { error: 'ai_plus_required' } });
    expect(aiCalls.length).toBe(before);

    // with a key of her own: that key is used, and nothing counts against a limit
    const own = { 'x-ai-key': OWN_KEY };
    expect(await api(U.token, 'GET', '/ai/status', undefined, own)).toMatchObject({ access: 'own' });
    expect(await ask(U.token, own)).toMatchObject({ text: 'Hallo' });
    expect(aiCalls.at(-1)!.key).toBe(OWN_KEY);
    expect((await api(U.token, 'GET', '/ai/status', undefined, own)).usedToday).toBe(0);

    // with Plus: the server's key, even if the app still sends the own one
    await api(U.token, 'POST', '/plus/trial');
    expect(await api(U.token, 'GET', '/ai/status')).toMatchObject({ access: 'plus', dailyLimit: 200 });
    expect(await ask(U.token)).toMatchObject({ text: 'Hallo' });
    expect(aiCalls.at(-1)!.key).toBe(SERVER_KEY);
    await ask(U.token, own);
    expect(aiCalls.at(-1)!.key).toBe(SERVER_KEY);
    expect((await api(U.token, 'GET', '/ai/status')).usedToday).toBe(2);
  });

  it('checks an own key before the app keeps it', async () => {
    const U = await signup('Kim Key');
    await expect(api(U.token, 'POST', '/ai/key/check', {}, { 'x-ai-key': 'hallo' })).rejects.toMatchObject({ status: 400 });
    await expect(api(U.token, 'POST', '/ai/key/check', {}, { 'x-ai-key': 'sk-ant-wrong-0123456789abcdefghij' })).rejects.toMatchObject({ status: 503, body: { error: 'ai_auth' } });
    expect(await api(U.token, 'POST', '/ai/key/check', {}, { 'x-ai-key': OWN_KEY })).toEqual({ ok: true });
  });
});

describe('The symbol of a Plus member', () => {
  it('is seen by others while Plus runs, and only the known ones', async () => {
    const U = await signup('Gina Glück');
    const V = await signup('Viktor Sieht');
    await api(U.token, 'PUT', '/me/settings', { plusBadge: 'clover' });
    const seen = async () => {
      const { id } = await api(V.token, 'POST', '/chats/direct', { userId: U.userId });
      return (await api(V.token, 'GET', `/chats/${id}`)).peer;
    };
    expect(await seen()).toMatchObject({ plus: false, plusBadge: null });
    await api(U.token, 'POST', '/plus/trial');
    expect(await seen()).toMatchObject({ plus: true, plusBadge: 'clover' });
    await api(U.token, 'PUT', '/me/settings', { plusBadge: '<b>x</b>' });
    expect(await seen()).toMatchObject({ plus: true, plusBadge: null });
  });
});
