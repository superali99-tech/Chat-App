/**
 * The Advent calendar: which door may be opened is decided on the server, by the date in Germany, and every gift
 * comes once. The calendar reads its own clock (adventClock), which these tests set; everything else runs on real time.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';

const DAY_MS = 86_400_000;

let base = '';
let app: any;
let q: (sql: string, params?: unknown[]) => Promise<any[]>;
let redis: any;
let clock: { now: () => Date };

/** The calendar's "now". */
const at = (iso: string) => {
  clock.now = () => new Date(iso);
};

async function api(token: string | null, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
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
  return { token: r.accessToken as string, userId: r.user?.id ?? ((await api(r.accessToken, 'GET', '/me')).id as string) };
}

const open = (token: string, day: number | string) => api(token, 'POST', `/advent/${day}/open`);

beforeAll(async () => {
  ({ redis } = await import('../src/lib/redis.js'));
  await redis.flushdb();
  const { migrate } = await import('../src/migrate.js');
  await migrate(() => {});
  ({ q } = await import('../src/db.js'));
  ({ adventClock: clock } = await import('../src/lib/advent.js'));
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
});

describe('Advent calendar', () => {
  it('opens only the doors that are due, by the date in Germany', async () => {
    const A = await signup('Anna Advent');

    // 30 November, 23:30 in Germany: not yet
    at('2026-11-30T22:30:00Z');
    expect(await api(A.token, 'GET', '/advent')).toMatchObject({ season: null, today: null, openUpTo: 0, startsAt: '1. Dezember', opened: [] });
    await expect(open(A.token, 1)).rejects.toMatchObject({ status: 403, body: { error: 'advent_closed' } });

    // 1 December, 0:30 in Germany, while it is still 30 November in London: door 1
    at('2026-11-30T23:30:00Z');
    expect(await api(A.token, 'GET', '/advent')).toMatchObject({ season: 2026, today: 1, openUpTo: 1, until: '6. Januar', opened: [] });
    const first = await open(A.token, 1);
    expect(first).toMatchObject({ first: true, door: { day: 1, sticker: 'glowing-star', emoji: '🌟', gift: null, plusGift: null } });
    expect(first.calendar.opened.map((d: any) => d.day)).toEqual([1]);

    // tomorrow's door stays shut, whatever date the phone shows
    const locked = await open(A.token, 2).catch((e) => e);
    expect(locked).toMatchObject({ status: 403, body: { error: 'door_locked' } });
    expect(locked.body.message).toContain('also morgen');
    expect(await open(A.token, 24).catch((e) => e.body.message)).toContain('noch 23 Tage');
    await expect(open(A.token, 0)).rejects.toMatchObject({ status: 400 });
    await expect(open(A.token, 25)).rejects.toMatchObject({ status: 400 });
    await expect(open(A.token, 'abc')).rejects.toMatchObject({ status: 400 });

    // 5 December: today's door and the missed ones
    at('2026-12-05T10:00:00Z');
    await open(A.token, 3);
    await expect(open(A.token, 6)).rejects.toMatchObject({ status: 403 });
    const cal = await api(A.token, 'GET', '/advent');
    expect(cal).toMatchObject({ season: 2026, today: 5, openUpTo: 5 });
    expect(cal.opened.map((d: any) => d.day)).toEqual([1, 3]);
    expect(cal.opened[1]).toMatchObject({ sticker: 'snowman', title: 'Schneemann' });
    // the stickers behind them are the account's now
    expect((await api(A.token, 'GET', '/me')).advent).toEqual({ stickers: ['glowing-star', 'snowman'], unlocks: [] });
    // and nobody else's
    const other = await signup('Otto Ohne');
    expect((await api(other.token, 'GET', '/me')).advent).toEqual({ stickers: [], unlocks: [] });
  });

  it('brings Plus on Nicholas Day once, and gifts that stay after Christmas', async () => {
    const B = await signup('Ben Bescherung');
    at('2026-12-06T08:00:00Z');
    const nick = await open(B.token, 6);
    expect(nick).toMatchObject({ first: true, door: { day: 6, sticker: 'santa', gift: { kind: 'plus', days: 3 }, plusGift: { given: true } } });
    const plus = (await api(B.token, 'GET', '/me')).plus;
    expect(plus).toMatchObject({ active: true, source: 'advent', trialAvailable: false });
    expect(Date.parse(plus.until) - Date.now()).toBeGreaterThan(2.99 * DAY_MS);
    expect(Date.parse(plus.until) - Date.now()).toBeLessThan(3.01 * DAY_MS);

    // opening it again shows the door with its gift, but gives nothing more
    expect(await open(B.token, 6)).toMatchObject({ first: false, door: { day: 6, plusGift: { given: true, until: nick.door.plusGift.until } } });
    expect((await api(B.token, 'GET', '/me')).plus.until).toBe(plus.until);

    // after Christmas Eve every door can be opened, until 6 January at midnight in Germany
    at('2027-01-06T22:59:00Z');
    expect(await api(B.token, 'GET', '/advent')).toMatchObject({ season: 2026, today: null, openUpTo: 24 });
    expect((await open(B.token, 10)).door.gift).toEqual({ kind: 'accent', id: 'xmas', name: 'Weihnachtsrot' });
    expect((await open(B.token, 13)).door.gift).toEqual({ kind: 'wallpaper', id: 'winter', name: 'Winternacht' });
    expect((await open(B.token, 18)).door.gift).toEqual({ kind: 'reactions', emojis: ['🎄', '🎅', '⛄', '🎁', '❄️', '🔔'] });
    // the big one adds a week to the Plus that is still running
    const eve = await open(B.token, 24);
    expect(eve.door.plusGift.given).toBe(true);
    expect(Date.parse(eve.door.plusGift.until) - Date.parse(plus.until)).toBe(7 * DAY_MS);
    expect((await api(B.token, 'GET', '/me')).plus).toMatchObject({ active: true, source: 'advent', until: eve.door.plusGift.until });

    // 7 January: closed until next December, but stickers and unlocked gifts stay
    at('2027-01-06T23:00:00Z');
    expect(await api(B.token, 'GET', '/advent')).toMatchObject({ season: null, opened: [] });
    await expect(open(B.token, 1)).rejects.toMatchObject({ status: 403, body: { error: 'advent_closed' } });
    expect((await api(B.token, 'GET', '/me')).advent).toEqual({
      stickers: ['santa', 'scarf', 'snowflake', 'bell', 'christmas-tree'],
      unlocks: ['accent:xmas', 'wallpaper:winter', 'reactions:xmas'],
    });

    // a new December, a new calendar
    at('2027-12-01T09:00:00Z');
    expect(await api(B.token, 'GET', '/advent')).toMatchObject({ season: 2027, today: 1, opened: [] });
  });

  it('gives each gift once, even for two taps at the same time, and no Plus days on top of a paid subscription', async () => {
    const C = await signup('Clara Doppelklick');
    at('2026-12-24T12:00:00Z');
    const both = await Promise.all([open(C.token, 24), open(C.token, 24)]);
    expect(both.map((r) => r.first).sort()).toEqual([false, true]);
    const until = Date.parse((await api(C.token, 'GET', '/me')).plus.until);
    expect(until - Date.now()).toBeGreaterThan(6.99 * DAY_MS);
    expect(until - Date.now()).toBeLessThan(7.01 * DAY_MS);

    // the free trial gets the days on top and stays a trial
    const T = await signup('Theo Test');
    await api(T.token, 'POST', '/plus/trial');
    const trialUntil = Date.parse((await api(T.token, 'GET', '/me')).plus.until);
    expect((await open(T.token, 6)).door.plusGift.given).toBe(true);
    const t = (await api(T.token, 'GET', '/me')).plus;
    expect(t.source).toBe('trial');
    expect(Date.parse(t.until) - trialUntil).toBe(3 * DAY_MS);

    // a paid subscription is not touched: Stripe decides when it ends
    const D = await signup('Dora Dauerabo');
    await q(`UPDATE users SET plus_until = now() + interval '20 days', plus_source='stripe' WHERE id=$1`, [D.userId]);
    const before = (await api(D.token, 'GET', '/me')).plus.until;
    expect((await open(D.token, 6)).door.plusGift).toEqual({ given: false, reason: 'subscribed' });
    expect((await api(D.token, 'GET', '/me')).plus).toMatchObject({ source: 'stripe', until: before });
  });
});
