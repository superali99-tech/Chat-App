/**
 * End-to-end integration test against a real server instance (PostgreSQL + Redis required):
 * registration via SMS code, key publication, E2EE 1:1 and group messaging over WebSockets,
 * delivery/read receipts, call signaling, status, channels, communities, backups, admin and safety.
 * Nothing is mocked: two independent clients talk to each other through the server.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { io as connect, type Socket } from 'socket.io-client';
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import * as C from '@verda/crypto';

let base = '';
let app: any;

async function api(token: string | null, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let json: any;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  if (!r.ok) throw Object.assign(new Error(`${method} ${path} → ${r.status} ${text}`), { status: r.status, body: json });
  return json;
}

const emit = (s: Socket, ev: string, data: unknown) => new Promise<any>((res) => s.emit(ev, data, res));

function waitFor<T = any>(s: Socket, ev: string, pred: (d: any) => boolean = () => true, ms = 6000): Promise<T> {
  return new Promise((res, rej) => {
    const t = setTimeout(() => {
      s.off(ev, h);
      rej(new Error(`timeout waiting for ${ev}`));
    }, ms);
    const h = (d: any) => {
      if (!pred(d)) return;
      clearTimeout(t);
      s.off(ev, h);
      res(d);
    };
    s.on(ev, h);
  });
}

interface Client {
  phone: string;
  token: string;
  userId: string;
  deviceId: string;
  identity: C.IdentityKeyPair;
  spk: C.SignedPreKey;
  otks: C.OneTimePreKey[];
  sessions: Map<string, C.SessionRecord>;
  socket: Socket;
}

const phoneNo = (suffix: string) => `+99900${suffix}`;

async function signup(phone: string, name: string): Promise<Client> {
  const r1 = await api(null, 'POST', '/auth/otp/request', { phone });
  expect(r1.devCode).toMatch(/^\d{6}$/);
  const r2 = await api(null, 'POST', '/auth/otp/verify', { phone, code: r1.devCode, device: { name: 'Vitest', platform: 'web' } });
  const token = r2.accessToken as string;
  // a fixed test number may still have devices from earlier runs: keep only this one
  await api(token, 'POST', '/me/devices/logout-others', {});
  await api(token, 'PATCH', '/me', { displayName: name });
  const identity = C.generateIdentity();
  const spk = C.generateSignedPreKey(identity, 1);
  const otks = C.generateOneTimePreKeys(1, 10);
  await api(token, 'PUT', '/keys/device', {
    identityKey: C.toB64(identity.dh.pub),
    signingKey: C.toB64(identity.sign.pub),
    identitySig: C.toB64(identity.binding),
    signedPreKey: { id: spk.id, publicKey: C.toB64(spk.keyPair.pub), signature: C.toB64(spk.signature) },
    oneTimePreKeys: otks.map((k) => ({ id: k.id, publicKey: C.toB64(k.keyPair.pub) })),
  });
  const socket = connect(base, { auth: { token }, transports: ['websocket'], reconnection: false });
  await new Promise<void>((res, rej) => {
    socket.once('connect', () => res());
    socket.once('connect_error', rej);
  });
  return { phone, token, userId: r2.userId, deviceId: r2.deviceId, identity, spk, otks, sessions: new Map(), socket };
}

const prekeys = (c: Client): C.PreKeyProvider => ({
  signedPreKey: (id) => (id === c.spk.id ? c.spk.keyPair : undefined),
  oneTimePreKey: (id) => c.otks.find((k) => k.id === id)?.keyPair,
});

/** Encrypt for every device of the chat (pairwise), establishing sessions via prekey bundles when needed. */
async function sealFor(from: Client, deviceIds: string[], plaintext: object) {
  const missing = deviceIds.filter((d) => !from.sessions.has(d));
  if (missing.length) {
    const bundles = await api(from.token, 'POST', '/keys/bundles', { deviceIds: missing });
    for (const b of bundles) {
      const bundle: C.PreKeyBundle = {
        identityKey: C.fromB64(b.identityKey),
        signingKey: C.fromB64(b.signingKey),
        identitySig: C.fromB64(b.identitySig),
        signedPreKeyId: b.signedPreKeyId,
        signedPreKey: C.fromB64(b.signedPreKey),
        signedPreKeySig: C.fromB64(b.signedPreKeySig),
        oneTimePreKeyId: b.oneTimePreKeyId ?? undefined,
        oneTimePreKey: b.oneTimePreKey ? C.fromB64(b.oneTimePreKey) : undefined,
      };
      C.verifyBundle(bundle);
      from.sessions.set(b.deviceId, { current: C.initiateSession(from.identity, bundle), previous: [] });
    }
  }
  return deviceIds.map((deviceId) => {
    const { record, envelope } = C.encrypt(from.sessions.get(deviceId)!, C.utf8(JSON.stringify(plaintext)));
    from.sessions.set(deviceId, record);
    return { deviceId, type: envelope.type, body: envelope.body };
  });
}

function open(to: Client, fromDeviceId: string, envelope: C.Envelope) {
  const res = C.decrypt(to.sessions.get(fromDeviceId) ?? C.emptyRecord(), to.identity, prekeys(to), envelope);
  to.sessions.set(fromDeviceId, res.record);
  return JSON.parse(C.fromUtf8(res.plaintext));
}

let A: Client;
let B: Client;
let directChatId = '';

beforeAll(async () => {
  const { redis } = await import('../src/lib/redis.js');
  await redis.flushdb();
  const { migrate } = await import('../src/migrate.js');
  await migrate(() => {});
  // the admin test account has a fixed number and lives on between runs: start it from a clean state
  const { q } = await import('../src/db.js');
  await q(`UPDATE users SET status='active', status_reason=NULL, restricted_until=NULL WHERE phone='+99900100000001'`);
  const { buildApp } = await import('../src/app.js');
  const { createGateway } = await import('../src/realtime/gateway.js');
  app = await buildApp();
  createGateway(app);
  await app.listen({ port: 0, host: '127.0.0.1' });
  base = `http://127.0.0.1:${(app.server.address() as any).port}`;
  const run = String(Date.now()).slice(-7);
  A = await signup('+99900100000001', 'Alice Test'); // ADMIN_PHONES → superadmin
  B = await signup(phoneNo(`2${run}`), 'Bob Test');
});

afterAll(async () => {
  A?.socket.close();
  B?.socket.close();
  await app?.close();
  const { pool } = await import('../src/db.js');
  const { redis } = await import('../src/lib/redis.js');
  await pool.end();
  redis.disconnect();
});

describe('accounts', () => {
  it('returns the own profile and public config', async () => {
    const me = await api(A.token, 'GET', '/me');
    expect(me.displayName ?? me.display_name).toBe('Alice Test');
    const cfg = await api(null, 'GET', '/config');
    expect(cfg.appName).toBe('Verda');
    expect(cfg.integrations.ai).toBe(false);
  });

  it('allows every API method in CORS preflights from the web origin and the Android app', async () => {
    for (const origin of ['http://localhost:5173', 'https://localhost'])
      for (const method of ['PUT', 'PATCH', 'DELETE']) {
        const r = await fetch(`${base}/me`, { method: 'OPTIONS', headers: { origin, 'access-control-request-method': method, 'access-control-request-headers': 'authorization,content-type' } });
        expect(r.status).toBeLessThan(300);
        expect(r.headers.get('access-control-allow-origin')).toBe(origin);
        expect(r.headers.get('access-control-allow-methods')).toContain(method);
      }
    const other = await fetch(`${base}/me`, { method: 'OPTIONS', headers: { origin: 'https://evil.example', 'access-control-request-method': 'PATCH' } });
    expect(other.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('shows the code of a new registration in the app with SMS_SHOW_SIGNUP_CODE, for an existing account only behind its PIN', async () => {
    const { config } = await import('../src/config.js');
    const saved = { ...config.sms };
    const fresh = () => phoneNo(`3${randomInt(1e6, 1e7)}`);
    try {
      Object.assign(config.sms, { exposeDevCode: false, showSignupCode: true });
      expect((await api(null, 'POST', '/auth/otp/request', { phone: fresh() })).devCode).toMatch(/^\d{6}$/);
      expect((await api(null, 'POST', '/auth/otp/request', { phone: B.phone })).devCode).toBeUndefined();
      expect((await api(null, 'GET', '/config')).integrations.signupCodeInApp).toBe(true);
      // with a two-step PIN the code is shown, and signing in still needs the PIN
      await api(B.token, 'PUT', '/me/two-step', { pin: '482915' });
      try {
        const { devCode } = await api(null, 'POST', '/auth/otp/request', { phone: B.phone });
        expect(devCode).toMatch(/^\d{6}$/);
        const r = await api(null, 'POST', '/auth/otp/verify', { phone: B.phone, code: devCode, device: { name: 'Vitest', platform: 'web' } });
        expect(r).toMatchObject({ step: 'pin' });
        expect(r.accessToken).toBeUndefined();
        await expect(api(null, 'POST', '/auth/pin/verify', { stepToken: r.stepToken, pin: '000000' })).rejects.toMatchObject({ status: 400 });
      } finally {
        await api(B.token, 'DELETE', '/me/two-step');
      }
      // SMS_SHOW_LOGIN_CODE: every login sees its code in the app
      Object.assign(config.sms, { showLoginCode: true });
      expect((await api(null, 'POST', '/auth/otp/request', { phone: B.phone })).devCode).toMatch(/^\d{6}$/);
      expect((await api(null, 'GET', '/config')).integrations.loginCodeInApp).toBe(true);
      Object.assign(config.sms, { showLoginCode: false });
      Object.assign(config.sms, { showSignupCode: false });
      expect((await api(null, 'POST', '/auth/otp/request', { phone: fresh() })).devCode).toBeUndefined();
    } finally {
      Object.assign(config.sms, saved);
    }
  });

  it('finds users by exact phone number', async () => {
    const r = await api(A.token, 'GET', `/users/search?q=${encodeURIComponent(B.phone)}`);
    const list = Array.isArray(r) ? r : r.items ?? r.results;
    expect(list.some((u: any) => (u.id ?? u.userId) === B.userId)).toBe(true);
  });
});

describe('shutdown', () => {
  it('closes open sockets and finishes their cleanup before the app is closed', async () => {
    const { buildApp } = await import('../src/app.js');
    const { createGateway } = await import('../src/realtime/gateway.js');
    const { getIO, setIO } = await import('../src/realtime/io.js');
    const { redis } = await import('../src/lib/redis.js');
    const mainIO = getIO();
    const other = await buildApp();
    createGateway(other); // becomes the process-wide socket server until restored below
    try {
      await other.listen({ port: 0, host: '127.0.0.1' });
      const s = connect(`http://127.0.0.1:${(other.server.address() as any).port}`, { auth: { token: B.token }, transports: ['websocket'], reconnection: false });
      await waitFor(s, 'ready');
      const online = async () => (await redis.zscore(`pres:${B.userId}`, s.id!)) !== null;
      for (let i = 0; i < 100 && !(await online()); i++) await new Promise((r) => setTimeout(r, 20));
      expect(await online()).toBe(true);
      const disconnected = waitFor(s, 'disconnect');
      // the open websocket used to keep close() from finishing; the presence cleanup used to run after it
      await other.close();
      expect(await online()).toBe(false);
      // unlike "io server disconnect", clients reconnect by themselves after this
      expect(await disconnected).toBe('transport close');
    } finally {
      setIO(mainIO);
    }
  });
});

describe('end-to-end encrypted 1:1 chat', () => {
  it('delivers an encrypted message, then delivered + read receipts', async () => {
    const chat = await api(A.token, 'POST', '/chats/direct', { userId: B.userId });
    directChatId = chat.id ?? chat.chatId;
    expect(directChatId).toBeTruthy();

    const id = randomUUID();
    const envelopes = await sealFor(A, [B.deviceId], { type: 'text', text: 'Hallo Bob 👋' });
    const incoming = waitFor(B.socket, 'msg:new', (d) => d.id === id);
    const ack = await emit(A.socket, 'msg:send', { id, chatId: directChatId, kind: 'pairwise', envelopes });
    expect(ack.ok).toBe(true);
    const delivery = await incoming;
    // the server only ever sees ciphertext
    expect(delivery.envelope.body).not.toContain('Hallo Bob');
    expect(open(B, A.deviceId, delivery.envelope).text).toBe('Hallo Bob 👋');

    const delivered = waitFor(A.socket, 'receipt', (r) => r.type === 'delivered' && r.messageIds.includes(id));
    await emit(B.socket, 'msg:ack', { ids: [id] });
    await delivered;

    const read = waitFor(A.socket, 'receipt', (r) => r.type === 'read' && r.messageIds.includes(id));
    await emit(B.socket, 'msg:read', { chatId: directChatId, seq: ack.seq });
    await read;

    const info = await api(A.token, 'GET', `/chats/${directChatId}/messages/${id}/info`);
    expect(JSON.stringify(info)).toContain(B.userId);
  });

  it('continues the double ratchet in both directions', async () => {
    for (const [from, to, text] of [
      [B, A, 'Hi Alice!'],
      [A, B, 'Wie geht’s?'],
      [B, A, 'Gut, danke 😊'],
    ] as const) {
      const id = randomUUID();
      const envelopes = await sealFor(from, [to.deviceId], { type: 'text', text });
      const incoming = waitFor(to.socket, 'msg:new', (d) => d.id === id);
      expect((await emit(from.socket, 'msg:send', { id, chatId: directChatId, kind: 'pairwise', envelopes })).ok).toBe(true);
      expect(open(to, from.deviceId, (await incoming).envelope).text).toBe(text);
      await emit(to.socket, 'msg:ack', { ids: [id] });
    }
  });

  it('rejects sends that do not cover every recipient device', async () => {
    const r = await emit(A.socket, 'msg:send', { id: randomUUID(), chatId: directChatId, kind: 'pairwise', envelopes: [] });
    expect(r.ok).toBe(false);
    expect(r.error).toBe('device_mismatch');
  });

  it('queues messages for offline devices and delivers them on sync', async () => {
    B.socket.disconnect();
    const id = randomUUID();
    const envelopes = await sealFor(A, [B.deviceId], { type: 'text', text: 'Offline-Nachricht' });
    expect((await emit(A.socket, 'msg:send', { id, chatId: directChatId, kind: 'pairwise', envelopes })).ok).toBe(true);
    // the app comes back online (new connection, as after a restart)
    B.socket = connect(base, { auth: { token: B.token }, transports: ['websocket'], reconnection: false });
    await new Promise<void>((res, rej) => {
      B.socket.once('connect', () => res());
      B.socket.once('connect_error', rej);
    });
    const pulled = await emit(B.socket, 'sync:pull', {});
    const m = pulled.messages.find((x: any) => x.id === id);
    expect(open(B, A.deviceId, m.envelope).text).toBe('Offline-Nachricht');
    await emit(B.socket, 'msg:ack', { ids: [id] });
    const again = await emit(B.socket, 'sync:pull', {});
    expect(again.messages.find((x: any) => x.id === id)).toBeUndefined();
  });
});

describe('groups with sender keys', () => {
  it('creates a group, distributes a sender key and decrypts group messages', async () => {
    const created = await api(A.token, 'POST', '/chats/group', { name: 'Testgruppe', memberIds: [B.userId] });
    const groupId = created.chat.id ?? created.chat.chatId;
    expect(created.notAdded).toEqual([]);

    // A distributes its sender key to B pairwise (control message)
    const sk = C.createSenderKey();
    const ctrlId = randomUUID();
    const envelopes = await sealFor(A, [B.deviceId], { type: 'sender_key', groupId, distribution: C.distribution(sk) });
    const gotCtrl = waitFor(B.socket, 'msg:new', (d) => d.id === ctrlId);
    expect((await emit(A.socket, 'msg:send', { id: ctrlId, chatId: groupId, kind: 'pairwise', class: 'control', envelopes, notify: 'none' })).ok).toBe(true);
    const ctrl = open(B, A.deviceId, (await gotCtrl).envelope);
    let bState = C.fromDistribution(ctrl.distribution);

    // group message: one ciphertext for all devices
    const { body } = C.groupEncrypt(sk, groupId, C.utf8(JSON.stringify({ type: 'text', text: 'Hallo Gruppe!', mentions: [B.userId] })));
    const msgId = randomUUID();
    const got = waitFor(B.socket, 'msg:new', (d) => d.id === msgId);
    const ack = await emit(A.socket, 'msg:send', { id: msgId, chatId: groupId, kind: 'group', payload: body, devices: [B.deviceId], mentions: [B.userId] });
    expect(ack.ok).toBe(true);
    const d = await got;
    const dec = C.groupDecrypt(bState, groupId, d.payload);
    bState = dec.state;
    expect(JSON.parse(C.fromUtf8(dec.plaintext)).text).toBe('Hallo Gruppe!');
    expect(d.payload).not.toContain('Hallo Gruppe');
  });
});

describe('calls (WebRTC signaling)', () => {
  it('rings the callee and relays SDP between participants', async () => {
    const ringing = waitFor(B.socket, 'call:incoming');
    const r = await api(A.token, 'POST', '/calls', { userIds: [B.userId], media: 'video' });
    const incoming = await ringing;
    expect(incoming.call.id).toBe(r.call.id);

    const joinA = await emit(A.socket, 'call:join', { callId: r.call.id, video: true });
    expect(joinA.ok).toBe(true);
    expect(joinA.ice.iceServers?.length ?? joinA.ice.length).toBeGreaterThan(0);
    const aSeesB = waitFor(A.socket, 'call:participant-joined');
    const joinB = await emit(B.socket, 'call:join', { callId: r.call.id, video: true });
    expect(joinB.ok).toBe(true);
    expect(joinB.participants.length).toBe(1);
    await aSeesB;

    // B (newcomer) sends an offer to A, A answers
    const offerAtA = waitFor(A.socket, 'call:signal', (s) => s.data?.type === 'offer');
    expect((await emit(B.socket, 'call:signal', { callId: r.call.id, to: joinB.participants[0].socketId, data: { type: 'offer', sdp: 'v=0 test' } })).ok).toBe(true);
    const offer = await offerAtA;
    const answerAtB = waitFor(B.socket, 'call:signal', (s) => s.data?.type === 'answer');
    await emit(A.socket, 'call:signal', { callId: r.call.id, to: offer.from, data: { type: 'answer', sdp: 'v=0 answer' } });
    await answerAtB;

    const ended = waitFor(B.socket, 'call:participant-left');
    await emit(A.socket, 'call:leave', {});
    await ended;
    await emit(B.socket, 'call:leave', {});
    const history = await api(A.token, 'GET', '/calls');
    expect(JSON.stringify(history)).toContain(r.call.id);
  });
});

describe('status, channels and communities', () => {
  it('shows a status only to contacts', async () => {
    await api(A.token, 'PUT', '/contacts', { phone: B.phone, name: 'Bob' });
    const s = await api(A.token, 'POST', '/status', { type: 'text', text: 'Mein erster Status', background: '#1f8a5b' });
    const feedB = await api(B.token, 'GET', '/status');
    const group = feedB.find((g: any) => g.userId === A.userId);
    expect(group.items.some((i: any) => i.id === s.id && i.text === 'Mein erster Status')).toBe(true);
    await api(B.token, 'POST', `/status/${s.id}/view`, {});
    const viewers = await api(A.token, 'GET', `/status/${s.id}/viewers`);
    expect(viewers[0].userId).toBe(B.userId);
  });

  it('publishes channel posts to followers', async () => {
    const ch = await api(A.token, 'POST', '/channels', { name: 'Verda News', description: 'Neuigkeiten' });
    await api(B.token, 'POST', `/channels/${ch.id}/follow`, {});
    const post = await api(A.token, 'POST', `/channels/${ch.id}/posts`, { type: 'poll', text: '', poll: { question: 'Gefällt es dir?', options: ['Ja', 'Nein'] } });
    await api(B.token, 'POST', `/channels/${ch.id}/posts/${post.id}/vote`, { options: [0] });
    const posts = await api(B.token, 'GET', `/channels/${ch.id}/posts`);
    expect(posts.at(-1).poll.votes).toEqual([1, 0]);
    const stats = await api(A.token, 'GET', `/channels/${ch.id}/stats`);
    expect(stats.followerCount).toBe(1);
  });

  it('creates a community with an announcement group', async () => {
    const c = await api(A.token, 'POST', '/communities', { name: 'Nachbarschaft' });
    expect(c.groups[0].isAnnouncement).toBe(true);
    const added = await api(A.token, 'POST', `/communities/${c.id}/members`, { userIds: [B.userId] });
    expect(added.added).toEqual([B.userId]);
    const mine = await api(B.token, 'GET', '/communities');
    expect(mine.find((x: any) => x.id === c.id).groups[0].joined).toBe(true);
    // only admins may post in the announcement group
    const r = await emit(B.socket, 'msg:send', { id: randomUUID(), chatId: c.announcementChatId, kind: 'group', payload: 'x', devices: [A.deviceId] });
    expect(r.error).toBe('admins_only');
  });
});

describe('Verda Plus: sending later and invisible mode', () => {
  /** gives the account Plus through the one-time trial, or directly when that was used in an earlier run */
  const withPlus = async (c: Client) => {
    const { setPlus } = await import('../src/lib/plus.js');
    await setPlus(c.userId, new Date(Date.now() + 86_400_000), 'admin');
  };
  const withoutPlus = async (c: Client) => {
    const { setPlus } = await import('../src/lib/plus.js');
    await setPlus(c.userId, null, 'admin');
  };
  const sendDue = async () => (await import('../src/modules/scheduled.js')).sendDueMessages();
  const plan = (id: string, envelopes: unknown[], ms: number) => ({
    packet: { id, chatId: directChatId, kind: 'pairwise', envelopes },
    sendAt: new Date(Date.now() + ms).toISOString(),
  });

  it('keeps a planned message and sends it at its time, even though newer ones went out before it', async () => {
    await withoutPlus(A);
    const id = randomUUID();
    const planned = await sealFor(A, [B.deviceId], { type: 'text', text: 'Alles Gute!' });
    await expect(api(A.token, 'POST', '/messages/scheduled', plan(id, planned, 1000))).rejects.toMatchObject({ status: 403, body: { error: 'plus_required' } });
    await withPlus(A);
    expect(await api(A.token, 'POST', '/messages/scheduled', plan(id, planned, 700))).toMatchObject({ id, status: 'waiting' });
    await expect(api(A.token, 'POST', '/messages/scheduled', plan(randomUUID(), planned, 60 * 86_400_000))).rejects.toMatchObject({ status: 400, body: { error: 'too_far' } });

    // not due yet; a message written meanwhile overtakes it
    await sendDue();
    const newer = randomUUID();
    const first = waitFor(B.socket, 'msg:new', (d) => d.id === newer);
    await emit(A.socket, 'msg:send', { id: newer, chatId: directChatId, kind: 'pairwise', envelopes: await sealFor(A, [B.deviceId], { type: 'text', text: 'Vorher' }) });
    expect(open(B, A.deviceId, (await first).envelope).text).toBe('Vorher');

    // Plus ending does not hold back what is already planned
    await withoutPlus(A);
    const incoming = waitFor(B.socket, 'msg:new', (d) => d.id === id);
    const done = waitFor(A.socket, 'scheduled:done', (d) => d.id === id);
    await new Promise((r) => setTimeout(r, 750));
    await sendDue();
    expect(open(B, A.deviceId, (await incoming).envelope).text).toBe('Alles Gute!');
    const outcome = await done;
    expect(outcome).toMatchObject({ status: 'sent', error: null });
    expect(outcome.seq).toBeGreaterThan(0);

    // the phone was off: it reads the outcome later, clears it, and nothing is sent twice
    expect(await api(A.token, 'GET', '/messages/scheduled')).toMatchObject([{ id, status: 'sent', seq: outcome.seq }]);
    await sendDue();
    expect(await api(A.token, 'DELETE', `/messages/scheduled/${id}`)).toMatchObject({ status: 'sent' });
    expect(await api(A.token, 'GET', '/messages/scheduled')).toEqual([]);
    await emit(B.socket, 'msg:ack', { ids: [id, newer] });
  });

  it('takes a planned message back, and keeps others from seeing or touching it', async () => {
    await withPlus(A);
    const id = randomUUID();
    await api(A.token, 'POST', '/messages/scheduled', plan(id, await sealFor(A, [B.deviceId], { type: 'text', text: 'Doch nicht' }), 300));
    expect(await api(B.token, 'GET', '/messages/scheduled')).toEqual([]);
    await expect(api(B.token, 'DELETE', `/messages/scheduled/${id}`)).rejects.toMatchObject({ status: 404 });
    expect(await api(A.token, 'DELETE', `/messages/scheduled/${id}`)).toMatchObject({ status: 'waiting' });
    await new Promise((r) => setTimeout(r, 350));
    await sendDue();
    const { one } = await import('../src/db.js');
    expect(await one('SELECT 1 FROM messages WHERE id=$1', [id])).toBeUndefined();
  });

  it('still reaches a device the packet was not encrypted for: it gets the message without a key and can ask for it', async () => {
    const id = randomUUID();
    const incoming = waitFor(B.socket, 'msg:new', (d) => d.id === id);
    await api(A.token, 'POST', '/messages/scheduled', plan(id, [], 0));
    await sendDue();
    expect(await incoming).toMatchObject({ id, envelope: null });
    await api(A.token, 'DELETE', `/messages/scheduled/${id}`);
    await emit(B.socket, 'msg:ack', { ids: [id] });
  });

  it('watches a status without appearing among its viewers', async () => {
    const s = await api(A.token, 'POST', '/status', { type: 'text', text: 'Wer schaut?', background: '#1f8a5b' });
    await withoutPlus(B);
    await expect(api(B.token, 'POST', `/status/${s.id}/peek`, {})).rejects.toMatchObject({ status: 403, body: { error: 'plus_required' } });
    await withPlus(B);
    await api(B.token, 'POST', `/status/${s.id}/peek`, {});
    const seen = async (c: Client) => (await api(c.token, 'GET', '/status')).flatMap((g: any) => g.items).find((i: any) => i.id === s.id);
    expect((await seen(B)).viewed).toBe(true);
    expect((await seen(A)).viewCount).toBe(0);
    expect(await api(A.token, 'GET', `/status/${s.id}/viewers`)).toEqual([]);
    // liking it is a choice to be seen
    await api(B.token, 'POST', `/status/${s.id}/like`, { liked: true });
    expect((await api(A.token, 'GET', `/status/${s.id}/viewers`)).map((v: any) => v.userId)).toEqual([B.userId]);
    await withoutPlus(A);
    await withoutPlus(B);
  });
});

describe('community servers', () => {
  it('scopes history, activities, notifications and voice to channel permissions', async () => {
    const space = await api(A.token, 'POST', '/spaces', { name: 'Community API test' });
    const id = space.id as string;
    const channelId = space.channelId as string;
    const root = `/spaces/${id}`;
    const channel = `/space-channels/${channelId}`;
    try {
      await expect(api(B.token, 'GET', `${channel}/messages`)).rejects.toMatchObject({ status: 404 });
      await expect(api(B.token, 'POST', `${root}/join`)).rejects.toMatchObject({ status: 404 });
      const { inviteCode, channels } = await api(A.token, 'GET', root);
      await api(B.token, 'POST', `/spaces/invites/${inviteCode}`);
      await api(B.token, 'PATCH', `${root}/notifications`, { mode: 'mentions' });

      const secret = await api(A.token, 'POST', `${root}/channels`, { name: 'intern', staffOnly: true });
      const privateChannel = `/space-channels/${secret.id}`;
      await api(A.token, 'POST', `${privateChannel}/messages`, { clientId: randomUUID(), body: 'Nur fürs Team @everyone' });
      await expect(api(B.token, 'GET', `${privateChannel}/messages`)).rejects.toMatchObject({ status: 404 });
      expect((await api(B.token, 'GET', `${root}/search?term=Team`)).messages).toEqual([]);
      expect((await api(B.token, 'GET', '/space-inbox')).entries).toEqual([]);

      const clientId = randomUUID();
      const live = waitFor(B.socket, 'space:activity', (event) => event.channelId === channelId);
      const notice = waitFor(B.socket, 'space:notification', (event) => event.channelId === channelId);
      const body = { clientId, body: '@everyone Willkommen', poll: ['Ja', 'Später'] };
      const message = await api(A.token, 'POST', `${channel}/messages`, body);
      expect(await live).toMatchObject({ channelId, messageId: message.id, spaceId: id });
      expect(await notice).toMatchObject({ mentioned: true, messageId: message.id });
      expect(await api(A.token, 'POST', `${channel}/messages`, body)).toMatchObject({ id: message.id });
      expect((await api(B.token, 'GET', '/space-inbox')).entries).toHaveLength(1);
      const voted = await api(B.token, 'PUT', `${channel}/messages/${message.id}/vote`, { choice: 1 });
      expect(voted.poll[1]).toMatchObject({ count: 1, mine: true });
      const reacted = await api(B.token, 'PUT', `${channel}/messages/${message.id}/reaction`, { emoji: '💚', active: true });
      expect(reacted.reactions).toEqual([{ emoji: '💚', count: 1, mine: true }]);
      await expect(api(B.token, 'PUT', `${channel}/messages/${message.id}/pin`, { pinned: true })).rejects.toMatchObject({ status: 403 });
      await api(A.token, 'PUT', `${channel}/messages/${message.id}/pin`, { pinned: true });
      expect((await api(B.token, 'GET', `${channel}/messages?pinned=1`)).messages[0].id).toBe(message.id);

      const reply = await api(B.token, 'POST', `${channel}/messages`, { clientId: randomUUID(), parentId: message.id, body: 'Thread-Antwort' });
      expect((await api(A.token, 'GET', `${channel}/messages?parent=${message.id}`)).messages).toMatchObject([{ id: reply.id, parentId: message.id }]);
      await api(B.token, 'POST', `${channel}/read`, { seq: reply.seq });
      expect((await api(B.token, 'GET', root)).channels.find((ch: any) => ch.id === channelId).unread).toBe(false);
      await api(B.token, 'POST', '/space-inbox/read', {});
      expect((await api(B.token, 'GET', '/space-inbox')).entries[0].readAt).toBeTruthy();

      const voiceChannelId = channels.find((ch: any) => ch.kind === 'voice').id;
      const voice = `/space-channels/${voiceChannelId}/voice`;
      const [aCall, bCall] = await Promise.all([api(A.token, 'POST', voice), api(B.token, 'POST', voice)]);
      expect(aCall.id).toBe(bCall.id);
      expect(await emit(A.socket, 'call:join', { callId: aCall.id })).toMatchObject({ ok: true });
      expect(await emit(B.socket, 'call:join', { callId: aCall.id })).toMatchObject({ ok: true });
      await expect(api(B.token, 'POST', `/calls/${aCall.id}/link`)).rejects.toMatchObject({ status: 403 });
      const ended = waitFor(B.socket, 'call:ended', (event) => event.callId === aCall.id);
      await api(A.token, 'DELETE', `${root}/members/${B.userId}?ban=true`);
      await ended;
      await expect(api(B.token, 'GET', `${channel}/messages`)).rejects.toMatchObject({ status: 404 });
      await expect(api(B.token, 'POST', `/spaces/invites/${inviteCode}`)).rejects.toMatchObject({ status: 403 });
      expect(await emit(B.socket, 'call:join', { callId: aCall.id })).toMatchObject({ ok: false });
    } finally {
      await api(A.token, 'DELETE', root);
    }
  });
});

describe('media', () => {
  it('serves an encrypted upload unchanged, also in byte ranges', async () => {
    const blob = randomBytes(70_000);
    const form = new FormData();
    form.append('file', new Blob([blob]), 'voice.bin');
    const up = await fetch(`${base}/media/e2ee`, { method: 'POST', headers: { authorization: `Bearer ${A.token}` }, body: form });
    expect(up.status).toBe(200);
    const { id, size } = (await up.json()) as { id: string; size: number };
    expect(size).toBe(blob.length);
    expect(Buffer.from(await (await fetch(`${base}/media/${id}`)).arrayBuffer())).toEqual(blob);
    const part = await fetch(`${base}/media/${id}`, { headers: { range: 'bytes=1000-1999' } });
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe(`bytes 1000-1999/${blob.length}`);
    expect(Buffer.from(await part.arrayBuffer())).toEqual(blob.subarray(1000, 2000));
    const tail = await fetch(`${base}/media/${id}`, { headers: { range: 'bytes=-100' } });
    expect(Buffer.from(await tail.arrayBuffer())).toEqual(blob.subarray(-100));
  });

  it('keeps files in PostgreSQL with STORAGE_DRIVER=db', async () => {
    const { DbStorage } = await import('../src/lib/storage.js');
    const store = new DbStorage();
    const read = async (r: { stream: Readable }) => Buffer.concat(await r.stream.toArray());
    const key = `test/${randomUUID()}`;
    const data = randomBytes(300_000); // spans several TOAST chunks
    expect(await store.put(key, Readable.from([data.subarray(0, 100_000), data.subarray(100_000)]))).toBe(data.length);
    expect(await read(await store.get(key))).toEqual(data);
    const part = await store.get(key, { start: 150_000, end: 150_999 });
    expect(part.size).toBe(data.length);
    expect(await read(part)).toEqual(data.subarray(150_000, 151_000));
    expect(await read(await store.get(key, { start: data.length - 10 }))).toEqual(data.subarray(-10));
    await store.put(key, Buffer.from('ersetzt'));
    expect((await store.get(key)).size).toBe(7);
    await store.delete(key);
    await expect(store.get(key)).rejects.toMatchObject({ code: 'ENOENT' });
  });
});

describe('backups, AI, safety and admin', () => {
  it('stores an encrypted backup blob and returns it unchanged', async () => {
    const plain = C.utf8(JSON.stringify({ chats: [{ id: directChatId, messages: ['…'] }] }));
    const enc = await C.encryptBackup(plain, 'sehr geheimes passwort', 1000);
    const form = new FormData();
    form.append('hint', 'passphrase');
    form.append('file', new Blob([Buffer.from(enc)]), 'backup.bin');
    const up = await fetch(`${base}/backups`, { method: 'PUT', headers: { authorization: `Bearer ${A.token}` }, body: form });
    expect(up.status).toBe(200);
    const down = new Uint8Array(await (await fetch(`${base}/backups/download`, { headers: { authorization: `Bearer ${A.token}` } })).arrayBuffer());
    const restored = await C.decryptBackup(down, 'sehr geheimes passwort');
    expect(C.fromUtf8(restored)).toBe(C.fromUtf8(plain));
  });

  it('reports the AI assistant as not configured without an API key', async () => {
    const s = await api(A.token, 'GET', '/ai/status');
    expect(s.available).toBe(false);
    await expect(api(A.token, 'POST', '/ai/assist', { task: 'correct', text: 'Halo', consentConfirmed: true })).rejects.toMatchObject({ status: 503 });
  });

  it('refuses link previews for internal addresses (SSRF)', async () => {
    const r = await api(A.token, 'POST', '/util/link-preview', { url: `${base}/health` });
    expect(r.description).toBeNull();
    expect(JSON.stringify(r)).not.toContain('version');
  });

  it('gives staff aggregated statistics but no message content', async () => {
    const stats = await api(A.token, 'GET', '/admin/stats');
    expect(stats.totals.users).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(stats)).not.toContain('Hallo');
    await expect(api(B.token, 'GET', '/admin/stats')).rejects.toMatchObject({ status: 403 });
    const user = await api(A.token, 'GET', `/admin/users/${B.userId}`);
    expect(user.devices.length).toBe(1);
    expect(JSON.stringify(user)).not.toContain('Hallo');
  });

  it('switches features off and rolls them out to a stable share of users', async () => {
    const statusFor = async (c: Client) => (await api(c.token, 'GET', '/config')).features.status;
    try {
      await api(A.token, 'PUT', '/admin/flags/status', { enabled: false });
      expect(await statusFor(B)).toBe(false);
      await expect(api(B.token, 'POST', '/status', { type: 'text', text: 'Hallo' })).rejects.toMatchObject({ status: 503, body: { error: 'feature_disabled' } });
      await api(A.token, 'PUT', '/admin/flags/status', { enabled: true, rollout: 0 });
      expect(await statusFor(B)).toBe(false);
      await api(A.token, 'PUT', '/admin/flags/status', { enabled: true, rollout: 50 });
      const first = await statusFor(B);
      for (let i = 0; i < 3; i++) expect(await statusFor(B)).toBe(first);
      await expect(api(B.token, 'PUT', '/admin/flags/status', { enabled: true })).rejects.toMatchObject({ status: 403 });
    } finally {
      await api(A.token, 'PUT', '/admin/flags/status', { enabled: true, rollout: 100 });
    }
    expect(await statusFor(B)).toBe(true);
  });

  it('lets users report abuse and moderators act on it', async () => {
    const rep = await api(B.token, 'POST', '/reports', { targetType: 'user', targetId: A.userId, reason: 'spam', details: 'Test' });
    const list = await api(A.token, 'GET', '/admin/reports?status=open');
    expect(list.some((r: any) => r.id === rep.id)).toBe(true);
    await api(A.token, 'POST', `/admin/reports/${rep.id}`, { status: 'rejected', resolution: 'Testmeldung' });
    const audit = await api(A.token, 'GET', '/admin/audit?action=admin.report');
    expect(audit.length).toBeGreaterThan(0);
  });
});

describe('business', () => {
  it('runs a shop: profile, catalog, orders, team and closing down', async () => {
    const Biz = await signup(phoneNo(`3${String(Date.now()).slice(-7)}`), 'Bäckerei Test');
    try {
      // opening hours are validated
      await expect(api(Biz.token, 'PUT', '/business/me', { name: 'Bäckerei', hours: { mon: [['18:00', '09:00']] } })).rejects.toMatchObject({ status: 400 });
      await expect(api(Biz.token, 'PUT', '/business/me', { name: 'Bäckerei', hours: { timezone: 'Mars/Olympus', mon: [['09:00', '18:00']] } })).rejects.toMatchObject({ status: 400 });
      // a new business account needs its company and tax details, and waits for the setup fee
      const billing = { legalName: 'Bäckerei Test GmbH', legalForm: 'GmbH', representative: 'Bea Test', street: 'Hauptstraße 1', zip: '10115', city: 'Berlin', country: 'DE', taxNumber: '12/345/67890', billingEmail: 'rechnung@example.com' };
      const shop = { name: 'Bäckerei', category: 'Lebensmittel', hours: { timezone: 'Europe/Berlin', mon: [['06:00', '24:00']] } };
      await expect(api(Biz.token, 'PUT', '/business/me', shop)).rejects.toMatchObject({ status: 400 });
      await expect(api(Biz.token, 'PUT', '/business/me', { ...shop, billing: { ...billing, taxNumber: '' } })).rejects.toMatchObject({ status: 400 });
      await expect(api(Biz.token, 'PUT', '/business/me', { ...shop, billing: { ...billing, vatId: 'DE12' } })).rejects.toMatchObject({ status: 400 });
      await expect(api(Biz.token, 'PUT', '/business/me', { ...shop, billing: { ...billing, taxNumber: '123' } })).rejects.toMatchObject({ status: 400 });
      const profile = await api(Biz.token, 'PUT', '/business/me', { ...shop, billing: { ...billing, vatId: 'de 123 456 789' } });
      expect(profile).toMatchObject({ userId: Biz.userId, name: 'Bäckerei', hours: { mon: [['06:00', '24:00']] }, status: 'pending_payment', billing: { taxNumber: '12/345/67890', vatId: 'DE123456789' } });
      expect((await api(Biz.token, 'GET', '/business/me')).fee).toMatchObject({ required: true, cents: 3000, payments: false });
      // until then the business is not visible and its features are locked
      await expect(api(A.token, 'GET', `/business/${Biz.userId}/profile`)).rejects.toMatchObject({ status: 404 });
      await expect(api(Biz.token, 'POST', '/business/products', { name: 'X', priceCents: 1 })).rejects.toMatchObject({ status: 403 });
      await expect(api(Biz.token, 'POST', '/business/activation/checkout')).rejects.toMatchObject({ status: 503 });
      // an admin confirms the fee (paid another way)
      await expect(api(B.token, 'POST', `/admin/users/${Biz.userId}/business`, { action: 'activate' })).rejects.toMatchObject({ status: 403 });
      await api(A.token, 'POST', `/admin/users/${Biz.userId}/business`, { action: 'activate' });
      expect((await api(Biz.token, 'GET', '/business/me')).profile).toMatchObject({ status: 'active', activationSource: 'admin' });
      expect((await api(A.token, 'GET', `/admin/users/${Biz.userId}`)).business).toMatchObject({ status: 'active', billing: { legalName: 'Bäckerei Test GmbH' } });
      expect((await api(A.token, 'GET', `/business/${Biz.userId}/profile`)).openNow).toBeTypeOf('boolean');

      const bread = await api(Biz.token, 'POST', '/business/products', {
        name: 'Brot',
        priceCents: 250,
        variants: [{ name: 'Größe', options: [{ label: 'S', priceDeltaCents: 0 }, { label: 'L', priceDeltaCents: 100 }] }],
      });
      await api(Biz.token, 'POST', '/business/products', { name: 'Geheimrezept', priceCents: 100, hidden: true });
      expect((await api(A.token, 'GET', `/business/${Biz.userId}/catalog`)).map((p: any) => p.name)).toEqual(['Brot']);
      expect(await api(Biz.token, 'GET', `/business/${Biz.userId}/catalog`)).toHaveLength(2);

      // ordering: the variant must be chosen, the price comes from the server
      await expect(api(A.token, 'POST', `/business/${Biz.userId}/orders`, { items: [{ productId: bread.id, qty: 2 }] })).rejects.toMatchObject({ status: 400 });
      await expect(api(Biz.token, 'POST', `/business/${Biz.userId}/orders`, { items: [{ productId: bread.id, qty: 1, variant: { Größe: 'S' } }] })).rejects.toMatchObject({ status: 400 });
      const update = waitFor(A.socket, 'order:update');
      const placed = await api(A.token, 'POST', `/business/${Biz.userId}/orders`, { items: [{ productId: bread.id, qty: 2, variant: { Größe: 'L' } }], note: 'Bitte geschnitten' });
      expect(placed.order).toMatchObject({ totalCents: 700, currency: 'EUR', status: 'pending', paymentStatus: 'unpaid' });
      await update;
      // ordering makes A a customer of the business
      expect((await api(Biz.token, 'GET', '/business/customers')).find((c: any) => c.userId === A.userId)).toMatchObject({ orders: 1 });
      expect((await api(A.token, 'GET', `/orders/${placed.order.id}`)).viewer).toBe('customer');
      expect((await api(Biz.token, 'GET', `/orders/${placed.order.id}`)).viewer).toBe('business');
      await expect(api(B.token, 'GET', `/orders/${placed.order.id}`)).rejects.toMatchObject({ status: 404 });

      // customers can withdraw an order until the business accepts it
      const second = await api(A.token, 'POST', `/business/${Biz.userId}/orders`, { items: [{ productId: bread.id, qty: 1, variant: { Größe: 'S' } }] });
      expect((await api(A.token, 'POST', `/orders/${second.order.id}/cancel`)).status).toBe('cancelled');
      await expect(api(A.token, 'POST', `/orders/${second.order.id}/cancel`)).rejects.toMatchObject({ status: 400 });

      // team: an agent sees orders but cannot edit the catalog, and can leave
      await expect(api(Biz.token, 'POST', '/business/staff', { userId: Biz.userId, role: 'agent' })).rejects.toMatchObject({ status: 400 });
      await api(Biz.token, 'POST', '/business/staff', { userId: B.userId, role: 'agent' });
      expect((await api(B.token, 'GET', '/business/me')).staffOf).toEqual([{ businessId: Biz.userId, role: 'agent', name: 'Bäckerei' }]);
      expect((await api(B.token, 'GET', '/business/orders')).map((o: any) => o.id)).toEqual([second.order.id, placed.order.id]);
      await expect(api(B.token, 'POST', '/business/products', { name: 'X', priceCents: 1 })).rejects.toMatchObject({ status: 403 });
      const accepted = await api(B.token, 'PATCH', `/business/orders/${placed.order.id}`, { status: 'accepted' });
      expect(accepted.status).toBe('accepted');
      await expect(api(A.token, 'POST', `/orders/${placed.order.id}/cancel`)).rejects.toMatchObject({ status: 400 });
      await api(Biz.token, 'PUT', '/business/me', { ...profile, website: null, email: null, quickReplies: [{ shortcut: 'danke', text: 'Vielen Dank!' }] });
      expect((await api(B.token, 'GET', '/business/quick-replies')).quickReplies).toEqual([{ shortcut: 'danke', text: 'Vielen Dank!' }]);
      await api(B.token, 'DELETE', `/business/staff/${B.userId}`);
      await expect(api(B.token, 'GET', '/business/quick-replies')).rejects.toMatchObject({ status: 403 });
      await expect(api(B.token, 'GET', '/business/orders')).rejects.toMatchObject({ status: 403 });

      // payment is tracked separately; the customer sees the state
      await api(Biz.token, 'PATCH', `/business/orders/${placed.order.id}`, { paymentStatus: 'paid' });
      const mine = (await api(A.token, 'GET', '/orders')).find((o: any) => o.id === placed.order.id);
      expect(mine).toMatchObject({ status: 'accepted', paymentStatus: 'paid', businessName: 'Bäckerei' });

      // cancelled orders do not count as revenue
      expect((await api(Biz.token, 'GET', '/business/stats')).days.reduce((a: number, d: any) => a + Number(d.revenueCents), 0)).toBe(700);
      await expect(api(Biz.token, 'DELETE', '/business/me')).rejects.toMatchObject({ status: 400 });
      await api(Biz.token, 'PATCH', `/business/orders/${placed.order.id}`, { status: 'cancelled' });
      expect((await api(Biz.token, 'GET', '/business/stats')).days.reduce((a: number, d: any) => a + Number(d.revenueCents), 0)).toBe(0);

      // closing down removes the profile
      await api(Biz.token, 'DELETE', '/business/me');
      await expect(api(A.token, 'GET', `/business/${Biz.userId}/profile`)).rejects.toMatchObject({ status: 404 });
      expect((await api(Biz.token, 'GET', '/me')).isBusiness).toBe(false);
    } finally {
      Biz.socket.close();
    }
  });
});
