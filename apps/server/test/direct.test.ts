/**
 * Buying without a card (CARD_PAYMENTS off, the default): Verda Plus and the business account are active at once, and
 * Stripe is never asked, not even when a key is set.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import { randomBytes } from 'node:crypto';

const DAY = 86_400_000;
let base = '';
let app: any;
let q: any;
let redis: any;
let config: any;
let stripe: Server;
let asked = 0;

async function api(token: string | null, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data: any = await r.json().catch(() => null);
  if (!r.ok) throw Object.assign(new Error(`${method} ${path} → ${r.status}`), { status: r.status, body: data });
  return data;
}

async function signup(name: string) {
  const phone = `+99900${String(Date.now()).slice(-7)}${randomBytes(1)[0] % 10}`;
  const { devCode } = await api(null, 'POST', '/auth/otp/request', { phone });
  const r = await api(null, 'POST', '/auth/otp/verify', { phone, code: devCode, device: { name: 'Vitest', platform: 'web' } });
  await api(r.accessToken, 'PATCH', '/me', { displayName: name });
  return { token: r.accessToken as string, userId: (await api(r.accessToken, 'GET', '/me')).id as string };
}

const daysLeft = (iso: string) => (Date.parse(iso) - Date.now()) / DAY;

beforeAll(async () => {
  stripe = createServer((_req, res) => {
    asked++;
    res.statusCode = 500;
    res.end('{}');
  });
  await new Promise<void>((r) => stripe.listen(0, '127.0.0.1', r));
  delete process.env.CARD_PAYMENTS;
  process.env.STRIPE_SECRET_KEY = 'sk_test_verda';
  process.env.STRIPE_API_URL = `http://127.0.0.1:${(stripe.address() as any).port}`;
  ({ redis } = await import('../src/lib/redis.js'));
  await redis.flushdb();
  const { migrate } = await import('../src/migrate.js');
  await migrate(() => {});
  ({ q } = await import('../src/db.js'));
  ({ config } = await import('../src/config.js'));
  const { buildApp } = await import('../src/app.js');
  app = await buildApp();
  await app.listen({ port: 0, host: '127.0.0.1' });
  base = `http://127.0.0.1:${(app.server.address() as any).port}`;
});

beforeEach(() => {
  config.payments.card = false;
});

afterAll(async () => {
  await app?.close();
  const { pool } = await import('../src/db.js');
  await pool.end();
  redis?.disconnect();
  stripe?.close();
});

describe('Verda Plus without a card', () => {
  it('says that it can be bought directly', async () => {
    expect((await api(null, 'GET', '/config')).plus).toMatchObject({ payments: true, checkout: 'direct', price: '20,99 €', year: { price: '69,99 €' } });
  });

  it('is active at once for a month, ends by itself and can then be bought again', async () => {
    const U = await signup('Mona Monat');
    const r = await api(U.token, 'POST', '/plus/checkout', { plan: 'month' });
    expect(r).toMatchObject({ url: null, plus: { active: true, source: 'order', plan: 'month', cancelAtPeriodEnd: false, canCancel: false } });
    expect(daysLeft(r.plus.until)).toBeGreaterThan(27.9);
    expect(daysLeft(r.plus.until)).toBeLessThan(31.1);
    expect((await api(U.token, 'GET', '/me')).plus).toMatchObject({ active: true, source: 'order', plan: 'month' });
    await q(`UPDATE users SET plus_until = now() - interval '1 minute' WHERE id=$1`, [U.userId]);
    expect(await api(U.token, 'GET', '/plus')).toMatchObject({ active: false, source: null, plan: null });
    expect((await api(U.token, 'POST', '/plus/checkout', { plan: 'year' })).plus).toMatchObject({ active: true, plan: 'year' });
  });

  it('is bought once when tapped twice at the same moment', async () => {
    const U = await signup('Doro Doppelt');
    const r = await Promise.allSettled([1, 2, 3].map(() => api(U.token, 'POST', '/plus/checkout', { plan: 'year' })));
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    for (const x of r) if (x.status === 'rejected') expect(x.reason).toMatchObject({ status: 409 });
    const { until } = await api(U.token, 'GET', '/plus');
    expect(daysLeft(until)).toBeGreaterThan(364.9);
    expect(daysLeft(until)).toBeLessThan(366.1);
  });

  it('comes on top of the days that are left of the free trial', async () => {
    const U = await signup('Tilda Test');
    await api(U.token, 'POST', '/plus/trial');
    const { plus } = await api(U.token, 'POST', '/plus/checkout', { plan: 'year' });
    expect(daysLeft(plus.until)).toBeGreaterThan(394);
    expect(plus).toMatchObject({ source: 'order', plan: 'year' });
  });

  it('also works for apps up to 1.8.2, which send the address', async () => {
    const U = await signup('Alma Alt');
    const billing = { firstName: 'Alma', lastName: 'Alt', email: 'alma@example.com', phone: '+49 30 1234567', street: 'Gartenweg 12', zip: '80331', city: 'München', state: 'Bayern', country: 'DE' };
    expect(await api(U.token, 'POST', '/plus/checkout', { plan: 'month', billing })).toMatchObject({ url: null, plus: { active: true } });
  });
});

/** the details of a company */
const billing = { legalName: 'Bea Test GmbH', legalForm: 'GmbH', representative: 'Bea Test', street: 'Hauptstraße 1', zip: '10115', city: 'Berlin', country: 'DE', taxNumber: '12/345/67890', billingEmail: 'rechnung@example.com' };

describe('the business account without a card', () => {
  it('is active as soon as it is bought', async () => {
    const U = await signup('Bea Business');
    expect((await api(U.token, 'PUT', '/business/me', { name: 'Bea Shop', category: 'Lebensmittel', billing })).status).toBe('pending_payment');
    expect((await api(U.token, 'GET', '/business/me')).fee).toEqual({ required: true, cents: 8000, label: '80 €', payments: true, checkout: 'direct' });
    expect(await api(U.token, 'POST', '/business/activation/checkout')).toEqual({ activated: true });
    expect((await api(U.token, 'GET', '/business/me')).profile).toMatchObject({ status: 'active' });
    expect((await q(`SELECT activation_source FROM business_profiles WHERE user_id=$1`, [U.userId]))[0]).toEqual({ activation_source: 'order' });
    await expect(api(U.token, 'POST', '/business/activation/checkout')).rejects.toMatchObject({ status: 409 });
  });

  it('stays closed for a suspended business', async () => {
    const U = await signup('Gesa Gesperrt');
    await api(U.token, 'PUT', '/business/me', { name: 'Gesa Shop', category: 'Lebensmittel', billing });
    await q(`UPDATE business_profiles SET status='suspended' WHERE user_id=$1`, [U.userId]);
    await expect(api(U.token, 'POST', '/business/activation/checkout')).rejects.toMatchObject({ status: 403 });
  });
});

describe('Stripe', () => {
  it('was never asked', () => expect(asked).toBe(0));

  it('is needed once card payments are on', async () => {
    const key = config.stripe.secretKey;
    config.payments.card = true;
    config.stripe.secretKey = '';
    try {
      const U = await signup('Karla Karte');
      expect((await api(null, 'GET', '/config')).plus).toMatchObject({ payments: false, checkout: 'card' });
      await expect(api(U.token, 'POST', '/plus/checkout', { plan: 'month' })).rejects.toMatchObject({ status: 503 });
      expect((await api(U.token, 'GET', '/plus')).active).toBe(false);
      await api(U.token, 'PUT', '/business/me', { name: 'Karla Shop', category: 'Lebensmittel', billing });
      await expect(api(U.token, 'POST', '/business/activation/checkout')).rejects.toMatchObject({ status: 503 });
      expect((await api(U.token, 'GET', '/business/me')).profile.status).toBe('pending_payment');
    } finally {
      config.stripe.secretKey = key;
    }
  });
});
