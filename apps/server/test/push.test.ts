/**
 * Push in the Android app: an admin uploads the two Firebase files, the app learns the Firebase settings from /config,
 * and calls reach the phone as data messages (the app rings with a full-screen screen). A call can be declined from
 * the notification with the token in the push, and the ringing stops when the call is answered, declined or given up.
 * Google is not called: requests to its hosts are answered here and recorded.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { io as connect, type Socket } from 'socket.io-client';

let base = '';
let app: any;
let q: (sql: string, params?: unknown[]) => Promise<any[]>;

/* ───────────── Google, answered here ───────────── */

const realFetch = globalThis.fetch;
const sent: { token: string; data: Record<string, string>; android: any; notification?: unknown }[] = [];
let fcmAnswer: (token: string) => { status: number; body: string } = () => ({ status: 200, body: '{"name":"projects/x/messages/1"}' });
globalThis.fetch = (async (input: any, init?: any) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.startsWith('https://oauth2.googleapis.com/')) return new Response(JSON.stringify({ access_token: 'test-access', expires_in: 3600 }), { status: 200 });
  if (url.startsWith('https://fcm.googleapis.com/')) {
    const { message } = JSON.parse(init.body);
    sent.push(message);
    const a = fcmAnswer(message.token);
    return new Response(a.body, { status: a.status });
  }
  return realFetch(input, init);
}) as typeof fetch;

/** waits for pushes sent in the background */
async function pushesTo(token: string, type: string, n = 1) {
  for (let i = 0; i < 100; i++) {
    const got = sent.filter((m) => m.token === token && m.data.type === type);
    if (got.length >= n) return got;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`no ${type} push to ${token}: ${JSON.stringify(sent.map((m) => [m.token, m.data.type]))}`);
}

/* ───────────── Firebase files ───────────── */

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const serviceAccount = (project = 'verda-test') => ({
  type: 'service_account',
  project_id: project,
  private_key_id: 'abc',
  private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  client_email: `firebase-adminsdk@${project}.iam.gserviceaccount.com`,
  client_id: '1',
});
const googleServices = (project = 'verda-test', pkg = 'app.verda.messenger') => ({
  project_info: { project_number: '123456789012', project_id: project, storage_bucket: `${project}.appspot.com` },
  client: [
    {
      client_info: { mobilesdk_app_id: '1:123456789012:android:abcdef0123456789', android_client_info: { package_name: pkg } },
      api_key: [{ current_key: 'AIzaSyTest-Key-0123456789' }],
    },
  ],
  configuration_version: '1',
});

/* ───────────── clients ───────────── */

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

const emit = (s: Socket, ev: string, data: unknown) => new Promise<any>((res) => s.emit(ev, data, res));

function waitFor(s: Socket, ev: string, pred: (d: any) => boolean = () => true, ms = 6000) {
  return new Promise<any>((res, rej) => {
    const t = setTimeout(() => rej(new Error(`timeout waiting for ${ev}`)), ms);
    const h = (d: any) => {
      if (!pred(d)) return;
      clearTimeout(t);
      s.off(ev, h);
      res(d);
    };
    s.on(ev, h);
  });
}

interface User {
  token: string;
  userId: string;
  deviceId: string;
  socket?: Socket;
}

async function signup(name: string, online = false): Promise<User> {
  const phone = `+99900${String(Date.now()).slice(-7)}${randomBytes(1)[0] % 10}`;
  const { devCode } = await api(null, 'POST', '/auth/otp/request', { phone });
  const r = await api(null, 'POST', '/auth/otp/verify', { phone, code: devCode, device: { name: 'Vitest', platform: 'android' } });
  await api(r.accessToken, 'PATCH', '/me', { displayName: name });
  const u: User = { token: r.accessToken, userId: r.userId, deviceId: r.deviceId };
  if (online) {
    u.socket = connect(base, { auth: { token: u.token }, transports: ['websocket'], reconnection: false });
    await new Promise<void>((res, rej) => {
      u.socket!.once('connect', () => res());
      u.socket!.once('connect_error', rej);
    });
  }
  return u;
}

let admin: User;
let caller: User;
let callee: User;
const calleePhone = `fcm-${randomBytes(8).toString('hex')}-phone`;

beforeAll(async () => {
  const { redis } = await import('../src/lib/redis.js');
  await redis.flushdb();
  const { migrate } = await import('../src/migrate.js');
  await migrate(() => {});
  ({ q } = await import('../src/db.js'));
  await q(`DELETE FROM system_settings WHERE key='fcm'`);
  const { buildApp } = await import('../src/app.js');
  const { createGateway } = await import('../src/realtime/gateway.js');
  app = await buildApp();
  createGateway(app);
  await app.listen({ port: 0, host: '127.0.0.1' });
  base = `http://127.0.0.1:${(app.server.address() as any).port}`;
  admin = await signup('Ada Admin');
  await q(`UPDATE users SET role='superadmin' WHERE id=$1`, [admin.userId]);
  caller = await signup('Alex Anrufer', true);
  callee = await signup('Berta Handy', true);
});

afterAll(async () => {
  caller?.socket?.close();
  callee?.socket?.close();
  await q?.(`DELETE FROM system_settings WHERE key='fcm'`);
  await app?.close();
  const { pool } = await import('../src/db.js');
  const { redis } = await import('../src/lib/redis.js');
  await pool.end();
  redis.disconnect();
  globalThis.fetch = realFetch;
});

describe('push in the Android app', () => {
  it('is set up in the admin console with the two Firebase files', async () => {
    expect((await api(null, 'GET', '/config')).fcmClient).toBeNull();
    expect((await api(admin.token, 'GET', '/admin/push/fcm')).ready).toBe(false);
    // only admins
    await expect(api(caller.token, 'PUT', '/admin/push/fcm', { googleServices: googleServices() })).rejects.toMatchObject({ status: 403 });

    // files that do not fit say why
    const wrong = async (body: object) => (await api(admin.token, 'PUT', '/admin/push/fcm', body).catch((e) => e)).body.message as string;
    expect(await wrong({ googleServices: '{ not json' })).toContain('keine JSON-Datei');
    expect(await wrong({ googleServices: serviceAccount() })).toContain('keine google-services.json');
    expect(await wrong({ googleServices: googleServices('verda-test', 'com.example.other') })).toContain('app.verda.messenger');
    expect(await wrong({ serviceAccount: googleServices() })).toContain('Dienstkonto');
    expect(await wrong({ serviceAccount: { ...serviceAccount(), private_key: '-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----' } })).toContain('beschädigt');
    expect(await wrong({ googleServices: googleServices('projekt-a'), serviceAccount: serviceAccount('projekt-b') })).toContain('verschiedenen Firebase-Projekten');

    // one file after the other, as uploaded from a phone (as text)
    const half = await api(admin.token, 'PUT', '/admin/push/fcm', { googleServices: JSON.stringify(googleServices()) });
    expect(half).toMatchObject({ ready: false, client: { projectId: 'verda-test', source: 'admin' }, serviceAccount: null });
    expect(await wrong({ serviceAccount: serviceAccount('anderes-projekt') })).toContain('verschiedenen Firebase-Projekten');
    const done = await api(admin.token, 'PUT', '/admin/push/fcm', { serviceAccount: serviceAccount() });
    expect(done).toMatchObject({ ready: true, mismatch: false, serviceAccount: { projectId: 'verda-test', email: 'firebase-adminsdk@verda-test.iam.gserviceaccount.com' } });
    expect(JSON.stringify(done)).not.toContain('PRIVATE KEY');

    // the app gets the public settings, never the key
    const cfg = await api(null, 'GET', '/config');
    expect(cfg.fcmClient).toEqual({ projectId: 'verda-test', appId: '1:123456789012:android:abcdef0123456789', apiKey: 'AIzaSyTest-Key-0123456789', senderId: '123456789012' });
    expect(cfg.integrations.push.fcm).toBe(true);
    expect(JSON.stringify(cfg)).not.toContain('PRIVATE KEY');
    expect((await api(admin.token, 'GET', '/admin/system')).integrations.fcm).toBe(true);
  });

  it('rings the phone with a data message that carries the caller, and stops when the call is declined from it', async () => {
    await api(callee.token, 'POST', '/push/subscribe', { provider: 'fcm', token: calleePhone });
    const r = await api(caller.token, 'POST', '/calls', { userIds: [callee.userId], media: 'video' });
    const [ring] = await pushesTo(calleePhone, 'call');
    expect(ring.notification).toBeUndefined();
    expect(ring.android).toEqual({ priority: 'high', ttl: '45s' });
    expect(ring.data).toMatchObject({ type: 'call', title: 'Alex Anrufer', body: 'Eingehender Videoanruf', callId: r.call.id, media: 'video', uid: callee.userId, tag: `call-${r.call.id}` });
    expect(Object.values(ring.data).every((v) => typeof v === 'string')).toBe(true);

    // a wrong token does nothing
    await expect(api(null, 'POST', `/calls/${r.call.id}/push-decline`, { uid: callee.userId, token: 'x'.repeat(43) })).rejects.toMatchObject({ status: 403 });
    await expect(api(null, 'POST', `/calls/${r.call.id}/push-decline`, { uid: caller.userId, token: ring.data.declineToken })).rejects.toMatchObject({ status: 403 });

    // "Ablehnen" in the notification: the caller hears it was declined, the phone stops ringing
    const ended = waitFor(caller.socket!, 'call:ended', (d) => d.callId === r.call.id);
    expect(await api(null, 'POST', `/calls/${r.call.id}/push-decline`, { uid: callee.userId, token: ring.data.declineToken })).toEqual({ ok: true });
    expect(await ended).toMatchObject({ reason: 'declined' });
    const [cancel] = await pushesTo(calleePhone, 'call_cancel');
    expect(cancel.data).toMatchObject({ callId: r.call.id, tag: `call-${r.call.id}` });
    const [{ status }] = await q(`SELECT status FROM calls WHERE id=$1`, [r.call.id]);
    expect(status).toBe('declined');

    // a late tap on an old notification leaves a running call alone
    const r2 = await api(caller.token, 'POST', '/calls', { userIds: [callee.userId], media: 'audio' });
    const ring2 = (await pushesTo(calleePhone, 'call', 2)).find((m) => m.data.callId === r2.call.id)!;
    expect(ring2.data).toMatchObject({ media: 'audio', body: 'Eingehender Sprachanruf' });
    expect((await emit(caller.socket!, 'call:join', { callId: r2.call.id })).ok).toBe(true);
    // answered on another device: that phone stops ringing
    expect((await emit(callee.socket!, 'call:join', { callId: r2.call.id })).ok).toBe(true);
    expect((await pushesTo(calleePhone, 'call_cancel', 2)).some((m) => m.data.callId === r2.call.id)).toBe(true);
    await api(null, 'POST', `/calls/${r2.call.id}/push-decline`, { uid: callee.userId, token: ring2.data.declineToken });
    const [{ status: running }] = await q(`SELECT status FROM calls WHERE id=$1`, [r2.call.id]);
    expect(running).toBe('active');
    await emit(caller.socket!, 'call:leave', {});
    await emit(callee.socket!, 'call:leave', {});
  });

  it('shows a missed call when the caller gives up while it rings', async () => {
    const r = await api(caller.token, 'POST', '/calls', { userIds: [callee.userId] });
    await pushesTo(calleePhone, 'call', 3);
    expect((await emit(caller.socket!, 'call:join', { callId: r.call.id })).ok).toBe(true);
    await emit(caller.socket!, 'call:leave', {});
    const missed = (await pushesTo(calleePhone, 'missed_call')).find((m) => m.data.callId === r.call.id)!;
    expect(missed.data).toMatchObject({ title: 'Verpasster Anruf', body: 'Alex Anrufer (Sprache)', tag: `call-${r.call.id}` });
  });

  it('forgets a phone whose app is gone, and keeps it on other errors', async () => {
    const gone = `fcm-${randomBytes(8).toString('hex')}-gone`;
    const flaky = `fcm-${randomBytes(8).toString('hex')}-flaky`;
    const other = await signup('Otto Offline');
    await api(other.token, 'POST', '/push/subscribe', { provider: 'fcm', token: gone });
    fcmAnswer = (t) =>
      t === gone
        ? { status: 404, body: '{"error":{"status":"NOT_FOUND","details":[{"errorCode":"UNREGISTERED"}]}}' }
        : t === flaky
          ? { status: 400, body: '{"error":{"status":"INVALID_ARGUMENT","message":"Invalid value at message.data"}}' }
          : { status: 200, body: '{}' };
    // a second phone of the same person (one token per device: as if from another device)
    await q(`INSERT INTO push_subscriptions (user_id, device_id, provider, token) VALUES ($1,NULL,'fcm',$2)`, [other.userId, flaky]);
    await api(admin.token, 'POST', '/calls', { userIds: [other.userId] });
    await pushesTo(gone, 'call');
    await pushesTo(flaky, 'call');
    await new Promise((r) => setTimeout(r, 200));
    const left = (await q(`SELECT token FROM push_subscriptions WHERE user_id=$1`, [other.userId])).map((s) => s.token);
    expect(left).toEqual([flaky]);
    fcmAnswer = () => ({ status: 200, body: '{}' });
  });

  it('names the caller as the owner of the phone saved them, says who calls in a group, and respects call notifications turned off', async () => {
    const [{ phone }] = await q(`SELECT phone FROM users WHERE id=$1`, [caller.userId]);
    await q(`INSERT INTO contacts (owner_id, phone, name, contact_user_id) VALUES ($1,$2,'Alex vom Weihnachtsmarkt',$3)`, [callee.userId, phone, caller.userId]);

    // one to one: "Anruf von Alex vom Weihnachtsmarkt"; the open app gets the same decline token for its call screen
    const incoming = waitFor(callee.socket!, 'call:incoming', (d) => d.call.media === 'audio' && !d.call.isGroup);
    const r = await api(caller.token, 'POST', '/calls', { userIds: [callee.userId] });
    const ring = (await pushesTo(calleePhone, 'call', 4)).find((m) => m.data.callId === r.call.id)!;
    expect(ring.data).toMatchObject({ title: 'Alex vom Weihnachtsmarkt', body: 'Eingehender Sprachanruf' });
    expect(ring.data.group).toBeUndefined();
    expect((await incoming).declineToken).toBe(ring.data.declineToken);
    expect((await emit(callee.socket!, 'call:decline', { callId: r.call.id })).ok).toBe(true);

    // a group call: the group's name, and who calls
    const clara = await signup('Clara Dritte');
    const g = await api(caller.token, 'POST', '/calls', { userIds: [callee.userId, clara.userId] });
    const gring = (await pushesTo(calleePhone, 'call', 5)).find((m) => m.data.callId === g.call.id)!;
    expect(gring.data).toMatchObject({ title: 'Gruppenanruf', body: 'Alex vom Weihnachtsmarkt ruft an', group: '1' });
    expect((await emit(caller.socket!, 'call:join', { callId: g.call.id })).ok).toBe(true);
    await emit(caller.socket!, 'call:leave', {});

    // call notifications off in the settings: the phone does not ring (the open app still learns of the call)
    await api(callee.token, 'PUT', '/me/settings', { notifications: { calls: false } });
    const quiet = waitFor(callee.socket!, 'call:incoming', (d) => d.call.media === 'video');
    const r3 = await api(caller.token, 'POST', '/calls', { userIds: [callee.userId], media: 'video' });
    expect((await quiet).call.id).toBe(r3.call.id);
    await new Promise((res) => setTimeout(res, 400));
    expect(sent.some((m) => m.data.type === 'call' && m.data.callId === r3.call.id)).toBe(false);
    await emit(callee.socket!, 'call:decline', { callId: r3.call.id });
    await api(callee.token, 'PUT', '/me/settings', { notifications: { calls: true } });
  });

  it('is removed again in the admin console', async () => {
    expect(await api(admin.token, 'DELETE', '/admin/push/fcm')).toMatchObject({ ready: false, client: null, serviceAccount: null });
    expect((await api(null, 'GET', '/config')).fcmClient).toBeNull();
  });
});
