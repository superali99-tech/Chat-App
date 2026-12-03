/**
 * End-to-end integration test against a real server instance (PostgreSQL + Redis required):
 * registration via SMS code, key publication, E2EE 1:1 and group messaging over WebSockets,
 * delivery/read receipts, call signaling, status, channels, communities, backups, admin and safety.
 * Nothing is mocked: two independent clients talk to each other through the server.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { io as connect, type Socket } from 'socket.io-client';
import { randomUUID } from 'node:crypto';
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
  // every run starts from an empty database (accounts, reports, restrictions of earlier runs would leak in)
  const { pool } = await import('../src/db.js');
  const { rows } = await pool.query(`SELECT current_database() AS db`);
  if (!/_test$/.test(rows[0].db)) throw new Error(`refusing to wipe "${rows[0].db}": integration tests need a database whose name ends in _test`);
  const tables = (
    await pool.query(`SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename NOT IN ('schema_migrations','feature_flags','system_settings')`)
  ).rows.map((r) => `"${r.tablename}"`);
  await pool.query(`TRUNCATE ${tables.join(', ')} RESTART IDENTITY CASCADE`);
  const { buildApp } = await import('../src/app.js');
  const { createGateway } = await import('../src/realtime/gateway.js');
  app = await buildApp();
  createGateway(app.server, app.log);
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

  it('finds users by exact phone number', async () => {
    const r = await api(A.token, 'GET', `/users/search?q=${encodeURIComponent(B.phone)}`);
    const list = Array.isArray(r) ? r : r.items ?? r.results;
    expect(list.some((u: any) => (u.id ?? u.userId) === B.userId)).toBe(true);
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
    expect(ack.ok, JSON.stringify(ack)).toBe(true);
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
    const callEnded = waitFor(A.socket, 'call:ended', (d) => d.callId === r.call.id);
    await emit(B.socket, 'call:leave', {});
    await callEnded; // the server closes the call once the last participant left
    const history = await api(A.token, 'GET', '/calls');
    const entry = history.find((h: any) => h.id === r.call.id || h.callId === r.call.id);
    expect(entry).toBeTruthy();
    expect(entry.duration).toBeGreaterThanOrEqual(0);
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

  it('lets users report abuse and moderators act on it', async () => {
    const rep = await api(B.token, 'POST', '/reports', { targetType: 'user', targetId: A.userId, reason: 'spam', details: 'Test' });
    const list = await api(A.token, 'GET', '/admin/reports?status=open');
    expect(list.some((r: any) => r.id === rep.id)).toBe(true);
    await api(A.token, 'POST', `/admin/reports/${rep.id}`, { status: 'rejected', resolution: 'Testmeldung' });
    const audit = await api(A.token, 'GET', '/admin/audit?action=admin.report');
    expect(audit.length).toBeGreaterThan(0);
  });
});

describe('business mode', () => {
  let productId = '';
  let orderId = '';

  it('creates a business profile with payment details (https links only)', async () => {
    await expect(
      api(B.token, 'PUT', '/business/me', { name: 'Bobs Laden', payments: { enabled: true, link: 'http://pay.example.com/bob', instructions: '' } }),
    ).rejects.toMatchObject({ status: 400 });
    const p = await api(B.token, 'PUT', '/business/me', {
      name: 'Bobs Laden',
      category: 'Einzelhandel',
      hours: { timezone: 'Europe/Berlin' },
      greeting: { enabled: true, text: 'Willkommen bei Bobs Laden!' },
      quickReplies: [{ shortcut: 'danke', text: 'Vielen Dank für Ihre Bestellung!' }],
      payments: { enabled: true, link: 'https://pay.example.com/bob', instructions: 'Bitte Bestellnummer angeben.' },
    });
    expect(p.name).toBe('Bobs Laden');
    const me = await api(B.token, 'GET', '/me');
    expect(me.isBusiness ?? me.is_business).toBe(true);
    const pub = await api(A.token, 'GET', `/business/${B.userId}/profile`);
    expect(pub.payments).toEqual({ enabled: true, link: 'https://pay.example.com/bob', instructions: 'Bitte Bestellnummer angeben.' });
    // internal settings stay private
    expect(pub.greeting).toBeUndefined();
    expect(pub.quick_replies ?? pub.quickReplies).toBeUndefined();
  });

  it('manages the catalog and hides hidden products from customers', async () => {
    await expect(api(A.token, 'POST', '/business/products', { name: 'X', priceCents: 1 })).rejects.toMatchObject({ status: 403 });
    const p = await api(B.token, 'POST', '/business/products', {
      name: 'T-Shirt',
      priceCents: 1990,
      variants: [{ name: 'Größe', options: [{ label: 'M', priceDeltaCents: 0 }, { label: 'XL', priceDeltaCents: 200 }] }],
    });
    productId = p.id;
    const hidden = await api(B.token, 'POST', '/business/products', { name: 'Geheim', priceCents: 100, hidden: true });
    const own = await api(B.token, 'GET', `/business/${B.userId}/catalog`);
    expect(own.map((x: any) => x.id)).toEqual(expect.arrayContaining([productId, hidden.id]));
    const cat = await api(A.token, 'GET', `/business/${B.userId}/catalog`);
    expect(cat.map((x: any) => x.id)).toEqual([productId]);
    await expect(api(A.token, 'POST', `/business/${B.userId}/orders`, { items: [{ productId: hidden.id, qty: 1 }] })).rejects.toMatchObject({ status: 400 });
  });

  it('places an order: prices are computed on the server and both sides see it in their chat', async () => {
    await expect(api(B.token, 'POST', `/business/${B.userId}/orders`, { items: [{ productId, qty: 1 }] })).rejects.toMatchObject({ status: 400 });
    await expect(
      api(A.token, 'POST', `/business/${B.userId}/orders`, { items: [{ productId, qty: 1, variant: { Größe: 'XXXL' } }] }),
    ).rejects.toMatchObject({ status: 400 });
    const toBusiness = waitFor(B.socket, 'msg:new', (d) => d.system?.type === 'order');
    const r = await api(A.token, 'POST', `/business/${B.userId}/orders`, { items: [{ productId, qty: 2, variant: { Größe: 'XL' } }], note: 'Bitte als Geschenk verpacken' });
    orderId = r.order.id;
    expect(r.order.totalCents).toBe(2 * (1990 + 200));
    expect(r.payment.link).toBe('https://pay.example.com/bob');
    expect(r.chatId).toBe(directChatId);
    const sys = (await toBusiness).system;
    expect(sys).toMatchObject({ type: 'order', orderId, totalCents: 4380, currency: 'EUR' });
    const list = await api(B.token, 'GET', '/business/orders');
    expect(list[0]).toMatchObject({ id: orderId, status: 'pending', paymentStatus: 'unpaid', note: 'Bitte als Geschenk verpacken' });
    expect((await api(A.token, 'GET', '/orders'))[0]).toMatchObject({ id: orderId, businessName: 'Bobs Laden' });
  });

  it('notifies the customer about status and payment changes', async () => {
    await expect(api(A.token, 'PATCH', `/business/orders/${orderId}`, { status: 'completed' })).rejects.toMatchObject({ status: 403 });
    const statusMsg = waitFor(A.socket, 'msg:new', (d) => d.system?.type === 'order_status' && d.system.text === 'Bestellung angenommen');
    const paidMsg = waitFor(A.socket, 'msg:new', (d) => d.system?.type === 'order_status' && /^Zahlung erhalten/.test(d.system.text));
    const o = await api(B.token, 'PATCH', `/business/orders/${orderId}`, { status: 'accepted', paymentStatus: 'paid' });
    expect(o).toMatchObject({ status: 'accepted', paymentStatus: 'paid' });
    expect((await statusMsg).system).toMatchObject({ orderId, status: 'accepted' });
    expect((await paidMsg).system).toMatchObject({ orderId, paymentStatus: 'paid' });
    const stats = await api(B.token, 'GET', '/business/stats');
    const today = stats.days.find((d: any) => d.orders > 0);
    expect(today).toMatchObject({ orders: 1, revenueCents: 4380 });
  });

  it('turns business mode off again', async () => {
    await api(B.token, 'DELETE', '/business/me');
    await expect(api(A.token, 'GET', `/business/${B.userId}/profile`)).rejects.toMatchObject({ status: 404 });
    const me = await api(B.token, 'GET', '/me');
    expect(me.isBusiness ?? me.is_business).toBe(false);
  });
});

describe('http', () => {
  it('allows every REST method for configured browser origins (CORS preflight)', async () => {
    const r = await fetch(`${base}/me`, {
      method: 'OPTIONS',
      headers: { origin: 'http://localhost:5173', 'access-control-request-method': 'PATCH', 'access-control-request-headers': 'authorization,content-type' },
    });
    expect(r.status).toBe(204);
    expect(r.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
    for (const m of ['PUT', 'PATCH', 'DELETE']) expect(r.headers.get('access-control-allow-methods')).toContain(m);
    const evil = await fetch(`${base}/me`, { method: 'OPTIONS', headers: { origin: 'https://evil.example', 'access-control-request-method': 'PATCH' } });
    expect(evil.headers.get('access-control-allow-origin')).toBeNull();
  });
});
