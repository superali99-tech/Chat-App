import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import http2 from 'node:http2';
import * as webpush from 'web-push';
import { SignJWT, importPKCS8 } from 'jose';
import { config } from '../config.js';
import { one, q } from '../db.js';
import { parse } from '../lib/http.js';
import { requireAuth } from '../lib/auth.js';

export interface PushPayload {
  type: 'message' | 'call' | 'missed_call' | 'channel' | 'status' | 'system' | 'order' | 'announcement' | 'support';
  title: string;
  body: string;
  chatId?: string;
  callId?: string;
  tag?: string;
  url?: string;
  badge?: number;
  data?: Record<string, unknown>;
}

/* ───────────── Web Push (VAPID) ───────────── */

let vapid: { publicKey: string; privateKey: string } | null = null;

export async function vapidKeys() {
  if (vapid) return vapid;
  if (config.push.vapidPublicKey && config.push.vapidPrivateKey) {
    vapid = { publicKey: config.push.vapidPublicKey, privateKey: config.push.vapidPrivateKey };
  } else {
    // generate once and persist so all instances share the same keys
    const row = await one(`SELECT value FROM system_settings WHERE key='vapid'`);
    if (row) vapid = row.value;
    else {
      const k = webpush.generateVAPIDKeys();
      await q(`INSERT INTO system_settings (key, value) VALUES ('vapid', $1) ON CONFLICT (key) DO NOTHING`, [k]);
      vapid = (await one(`SELECT value FROM system_settings WHERE key='vapid'`))!.value;
    }
  }
  webpush.setVapidDetails(config.push.vapidSubject, vapid!.publicKey, vapid!.privateKey);
  return vapid!;
}

/* ───────────── FCM HTTP v1 (Android) ───────────── */

let fcmToken: { token: string; exp: number } | null = null;
async function fcmAccessToken() {
  if (!config.push.fcmServiceAccount) return null;
  if (fcmToken && fcmToken.exp > Date.now() + 60_000) return fcmToken;
  const sa = JSON.parse(config.push.fcmServiceAccount);
  const key = await importPKCS8(sa.private_key, 'RS256');
  const assertion = await new SignJWT({ scope: 'https://www.googleapis.com/auth/firebase.messaging' })
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
    .setIssuer(sa.client_email)
    .setAudience('https://oauth2.googleapis.com/token')
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(key);
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
  });
  if (!res.ok) throw new Error(`fcm oauth ${res.status}`);
  const j = (await res.json()) as { access_token: string; expires_in: number };
  fcmToken = { token: j.access_token, exp: Date.now() + j.expires_in * 1000 };
  return { ...fcmToken, projectId: sa.project_id as string };
}

async function sendFcm(token: string, p: PushPayload): Promise<'ok' | 'invalid' | 'error'> {
  const t = await fcmAccessToken();
  if (!t) return 'error';
  const projectId = JSON.parse(config.push.fcmServiceAccount).project_id;
  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${t.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: {
        token,
        // the app (Capacitor) shows these as system notifications; channels are created by the app on start
        notification: { title: p.title, body: p.body },
        data: Object.fromEntries(Object.entries({ type: p.type, chatId: p.chatId, callId: p.callId, url: p.url, title: p.title, body: p.body }).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)])),
        android: {
          priority: 'high',
          ...(p.type === 'call' ? { ttl: `${config.calls.ringTimeoutSec}s` } : {}),
          notification: { tag: p.tag, channel_id: p.type === 'call' ? 'calls' : p.type === 'message' ? 'messages' : 'default' },
        },
      },
    }),
  });
  if (res.status === 404 || res.status === 400) return 'invalid';
  return res.ok ? 'ok' : 'error';
}

/* ───────────── APNs (iOS) ───────────── */

let apnsJwt: { token: string; at: number } | null = null;
async function apnsToken() {
  if (!config.push.apnsKeyP8) return null;
  if (apnsJwt && Date.now() - apnsJwt.at < 50 * 60_000) return apnsJwt.token;
  const key = await importPKCS8(config.push.apnsKeyP8.replace(/\\n/g, '\n'), 'ES256');
  const token = await new SignJWT({}).setProtectedHeader({ alg: 'ES256', kid: config.push.apnsKeyId }).setIssuer(config.push.apnsTeamId).setIssuedAt().sign(key);
  apnsJwt = { token, at: Date.now() };
  return token;
}

async function sendApns(token: string, p: PushPayload, voip = false): Promise<'ok' | 'invalid' | 'error'> {
  const jwt = await apnsToken();
  if (!jwt) return 'error';
  const host = config.push.apnsProduction ? 'https://api.push.apple.com' : 'https://api.sandbox.push.apple.com';
  return new Promise((resolve) => {
    const client = http2.connect(host);
    client.on('error', () => resolve('error'));
    const req = client.request({
      ':method': 'POST',
      ':path': `/3/device/${token}`,
      authorization: `bearer ${jwt}`,
      'apns-topic': voip ? `${config.push.apnsBundleId}.voip` : config.push.apnsBundleId,
      'apns-push-type': voip ? 'voip' : 'alert',
      'apns-priority': '10',
      ...(p.tag ? { 'apns-collapse-id': p.tag.slice(0, 64) } : {}),
    });
    req.setEncoding('utf8');
    let status = 0;
    req.on('response', (h) => (status = Number(h[':status'])));
    req.on('end', () => {
      client.close();
      resolve(status === 200 ? 'ok' : status === 410 || status === 400 ? 'invalid' : 'error');
    });
    req.end(
      JSON.stringify({
        aps: voip ? {} : { alert: { title: p.title, body: p.body }, sound: 'default', badge: p.badge, 'thread-id': p.chatId },
        type: p.type,
        chatId: p.chatId,
        callId: p.callId,
        url: p.url,
      }),
    );
  });
}

/* ───────────── Dispatch ───────────── */

async function deliver(sub: any, p: PushPayload) {
  let result: 'ok' | 'invalid' | 'error' = 'error';
  try {
    if (sub.provider === 'webpush') {
      await vapidKeys();
      try {
        await webpush.sendNotification({ endpoint: sub.token, keys: sub.keys }, JSON.stringify(p), {
          TTL: p.type === 'call' ? 60 : 86400,
          urgency: p.type === 'call' || p.type === 'message' ? 'high' : 'normal',
          topic: p.tag?.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32),
        });
        result = 'ok';
      } catch (e: any) {
        result = e?.statusCode === 404 || e?.statusCode === 410 ? 'invalid' : 'error';
      }
    } else if (sub.provider === 'fcm') result = await sendFcm(sub.token, p);
    else if (sub.provider === 'apns') result = await sendApns(sub.token, p);
    else if (sub.provider === 'apns_voip' && p.type === 'call') result = await sendApns(sub.token, p, true);
  } catch {
    result = 'error';
  }
  if (result === 'invalid') await q(`DELETE FROM push_subscriptions WHERE id=$1`, [sub.id]);
}

async function withBadge(userId: string, p: PushPayload): Promise<PushPayload> {
  const r = await one<{ n: number }>(
    `SELECT coalesce(sum((SELECT count(*) FROM messages x WHERE x.chat_id=m.chat_id AND x.seq > m.last_read_seq
                          AND x.sender_id IS DISTINCT FROM m.user_id AND x.class='content' AND x.kind <> 'system')),0)::int AS n
       FROM chat_members m WHERE m.user_id=$1 AND m.left_at IS NULL AND (m.muted_until IS NULL OR m.muted_until < now())`,
    [userId],
  );
  return { ...p, badge: r?.n ?? 0 };
}

export async function pushToDevices(deviceIds: string[], p: PushPayload) {
  if (!deviceIds.length) return;
  const subs = await q(`SELECT * FROM push_subscriptions WHERE device_id = ANY($1::uuid[])`, [deviceIds]);
  const userBadge = new Map<string, PushPayload>();
  await Promise.all(
    subs.map(async (s) => {
      if (!userBadge.has(s.user_id)) userBadge.set(s.user_id, await withBadge(s.user_id, p));
      return deliver(s, userBadge.get(s.user_id)!);
    }),
  );
}

export async function pushToUsers(userIds: string[], p: PushPayload) {
  if (!userIds.length) return;
  const subs = await q(`SELECT * FROM push_subscriptions WHERE user_id = ANY($1::uuid[])`, [userIds]);
  await Promise.all(subs.map((s) => deliver(s, p)));
}

export const pushStatus = () => ({
  webpush: true,
  fcm: !!config.push.fcmServiceAccount,
  apns: !!(config.push.apnsKeyP8 && config.push.apnsKeyId && config.push.apnsTeamId),
});

export default async function pushRoutes(app: FastifyInstance) {
  app.get('/push/vapid', async () => ({ publicKey: (await vapidKeys()).publicKey, providers: pushStatus() }));

  app.post('/push/subscribe', { preHandler: requireAuth, config: { summary: 'Register a push subscription (WebPush, FCM or APNs token)' } }, async (req) => {
    const body = parse(
      z.object({
        provider: z.enum(['webpush', 'fcm', 'apns', 'apns_voip']),
        token: z.string().min(10).max(2000),
        keys: z.object({ p256dh: z.string(), auth: z.string() }).optional(),
      }),
      req.body,
    );
    await q(
      `INSERT INTO push_subscriptions (user_id, device_id, provider, token, keys) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (provider, token) DO UPDATE SET user_id=EXCLUDED.user_id, device_id=EXCLUDED.device_id, keys=EXCLUDED.keys`,
      [req.auth!.sub, req.auth!.did, body.provider, body.token, body.keys ?? null],
    );
    return { ok: true };
  });

  app.post('/push/unsubscribe', { preHandler: requireAuth }, async (req) => {
    const body = parse(z.object({ token: z.string() }), req.body);
    await q(`DELETE FROM push_subscriptions WHERE token=$1 AND user_id=$2`, [body.token, req.auth!.sub]);
    return { ok: true };
  });

  app.post('/push/test', { preHandler: requireAuth }, async (req) => {
    await pushToDevices([req.auth!.did], { type: 'system', title: config.appName, body: 'Test-Benachrichtigung ✔' });
    return { ok: true };
  });
}
