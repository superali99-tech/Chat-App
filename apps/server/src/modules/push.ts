import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import http2 from 'node:http2';
import * as webpush from 'web-push';
import { SignJWT, importPKCS8 } from 'jose';
import { config } from '../config.js';
import { one, q } from '../db.js';
import { badRequest, parse } from '../lib/http.js';
import { requireAuth } from '../lib/auth.js';

export interface PushPayload {
  /** call_cancel: stops the ringing of an incoming call on a phone (answered elsewhere, declined); Android only */
  type: 'message' | 'call' | 'call_cancel' | 'missed_call' | 'channel' | 'space' | 'status' | 'system' | 'order' | 'announcement' | 'support';
  title: string;
  body: string;
  chatId?: string;
  callId?: string;
  tag?: string;
  url?: string;
  badge?: number;
  data?: Record<string, unknown>;
  /** calls: voice or video */
  media?: 'audio' | 'video';
  /** calls: the person rung, and the token that lets the notification decline the call without signing in */
  uid?: string;
  declineToken?: string;
  /** calls: a group call (the title is the group's name, the body who calls) */
  group?: boolean;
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

/** What the Android app needs to start Firebase (from google-services.json; public, it ships in every app). */
export interface FcmClient {
  projectId: string;
  appId: string;
  apiKey: string;
  senderId: string;
}

interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

/**
 * Sending needs a service account of the Firebase project; the app needs the project's Android settings. Both come
 * from the environment (FCM_SERVICE_ACCOUNT_JSON, FCM_ANDROID_CONFIG_JSON) or, without it, from the admin console,
 * which keeps them in the database.
 */
export interface FcmSetup {
  serviceAccount: ServiceAccount | null;
  client: FcmClient | null;
  source: { serviceAccount: 'env' | 'admin' | null; client: 'env' | 'admin' | null };
}

/** Reads the Android app's settings from a google-services.json. Throws a message for the admin when it does not fit. */
export function fcmClientFrom(googleServices: any): FcmClient {
  const project = googleServices?.project_info;
  const app = (Array.isArray(googleServices?.client) ? googleServices.client : []).find(
    (c: any) => c?.client_info?.android_client_info?.package_name === config.push.androidPackage,
  );
  if (!project?.project_id || !project?.project_number) throw new Error('Das ist keine google-services.json aus Firebase.');
  if (!app) throw new Error(`In dieser google-services.json fehlt die Android-App „${config.push.androidPackage}“. Lege sie in Firebase mit genau diesem Paketnamen an.`);
  const appId = app.client_info?.mobilesdk_app_id;
  const apiKey = app.api_key?.[0]?.current_key;
  if (!appId || !apiKey) throw new Error('In dieser google-services.json fehlen App-ID oder API-Schlüssel.');
  return { projectId: String(project.project_id), appId: String(appId), apiKey: String(apiKey), senderId: String(project.project_number) };
}

/** Checks a service account key file. Throws a message for the admin when it does not fit. */
export async function serviceAccountFrom(json: any): Promise<ServiceAccount> {
  if (json?.type !== 'service_account' || !json.project_id || !json.client_email || typeof json.private_key !== 'string') {
    throw new Error('Das ist kein privater Schlüssel eines Firebase-Dienstkontos (Projekteinstellungen → Dienstkonten).');
  }
  try {
    await importPKCS8(json.private_key, 'RS256');
  } catch {
    throw new Error('Der private Schlüssel in der Datei ist beschädigt.');
  }
  return { project_id: String(json.project_id), client_email: String(json.client_email), private_key: json.private_key };
}

let fcmCache: { at: number; setup: FcmSetup } | null = null;

export function forgetFcmSetup() {
  fcmCache = null;
  fcmToken = null;
}

export async function fcmSetup(): Promise<FcmSetup> {
  if (fcmCache && Date.now() - fcmCache.at < 60_000) return fcmCache.setup;
  const stored = (await one<{ value: any }>(`SELECT value FROM system_settings WHERE key='fcm'`))?.value ?? {};
  let serviceAccount: ServiceAccount | null = null;
  let client: FcmClient | null = null;
  const source: FcmSetup['source'] = { serviceAccount: null, client: null };
  try {
    if (config.push.fcmServiceAccount) [serviceAccount, source.serviceAccount] = [JSON.parse(config.push.fcmServiceAccount), 'env'];
  } catch {
    console.error('[push] FCM_SERVICE_ACCOUNT_JSON is not valid JSON');
  }
  if (!serviceAccount && stored.serviceAccount) [serviceAccount, source.serviceAccount] = [stored.serviceAccount, 'admin'];
  try {
    if (config.push.fcmAndroidConfig) [client, source.client] = [fcmClientFrom(JSON.parse(config.push.fcmAndroidConfig)), 'env'];
  } catch (e) {
    console.error('[push] FCM_ANDROID_CONFIG_JSON:', (e as Error).message);
  }
  if (!client && stored.client) [client, source.client] = [stored.client, 'admin'];
  const setup = { serviceAccount, client, source };
  fcmCache = { at: Date.now(), setup };
  return setup;
}

let fcmToken: { token: string; exp: number; email: string } | null = null;
async function fcmAccessToken(sa: ServiceAccount) {
  if (fcmToken && fcmToken.email === sa.client_email && fcmToken.exp > Date.now() + 60_000) return fcmToken.token;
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
  fcmToken = { token: j.access_token, exp: Date.now() + j.expires_in * 1000, email: sa.client_email };
  return fcmToken.token;
}

/**
 * Data messages only: the app shows every notification itself, so a call rings with a full-screen incoming call
 * screen, a call that was answered elsewhere stops ringing, and a tap opens the right chat.
 */
export function fcmMessage(token: string, p: PushPayload) {
  const data: Record<string, string> = {};
  for (const [k, v] of Object.entries({
    type: p.type,
    title: p.title,
    body: p.body,
    chatId: p.chatId,
    callId: p.callId,
    tag: p.tag,
    url: p.url,
    badge: p.badge,
    media: p.media,
    uid: p.uid,
    declineToken: p.declineToken,
    group: p.group ? '1' : undefined,
  })) {
    if (v != null && v !== '') data[k] = String(v);
  }
  return {
    message: {
      token,
      data,
      // every push ends in a notification on the phone (or ends one): high priority wakes the app at once
      android: { priority: 'high', ...(p.type === 'call' ? { ttl: `${config.calls.ringTimeoutSec}s` } : {}) },
    },
  };
}

async function sendFcm(token: string, p: PushPayload): Promise<'ok' | 'invalid' | 'error'> {
  const { serviceAccount } = await fcmSetup();
  if (!serviceAccount) return 'error';
  const access = await fcmAccessToken(serviceAccount);
  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${serviceAccount.project_id}/messages:send`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(fcmMessage(token, p)),
  });
  if (res.ok) return 'ok';
  // a token of an uninstalled app, or of another Firebase project; other errors keep the subscription
  const err = await res.text().catch(() => '');
  if (res.status === 404 || res.status === 403 || (res.status === 400 && /registration token/i.test(err))) return 'invalid';
  console.error('[push] fcm', res.status, err.slice(0, 300));
  return 'error';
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

function validWebPushEndpoint(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash) return false;
    return ['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'push.services.mozilla.com', 'web.push.apple.com'].includes(url.hostname)
      || url.hostname.endsWith('.notify.windows.com');
  } catch {
    return false;
  }
}

async function deliver(sub: any, p: PushPayload) {
  let result: 'ok' | 'invalid' | 'error' = 'error';
  try {
    if (sub.provider === 'webpush') {
      if (config.publicWeb && !validWebPushEndpoint(sub.token)) return;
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

/** providers: only these kinds of subscription (call_cancel goes to Android only; Web Push must show something) */
export async function pushToUsers(userIds: string[], p: PushPayload, opts: { providers?: string[] } = {}) {
  if (!userIds.length) return;
  const subs = await q(`SELECT * FROM push_subscriptions WHERE user_id = ANY($1::uuid[]) AND ($2::text[] IS NULL OR provider = ANY($2::text[]))`, [
    userIds,
    opts.providers ?? null,
  ]);
  await Promise.all(subs.map((s) => deliver(s, p)));
}

export async function pushStatus() {
  const fcm = await fcmSetup();
  return {
    webpush: true,
    fcm: !!fcm.serviceAccount,
    apns: !!(config.push.apnsKeyP8 && config.push.apnsKeyId && config.push.apnsTeamId),
  };
}

export default async function pushRoutes(app: FastifyInstance) {
  app.get('/push/vapid', async () => ({ publicKey: (await vapidKeys()).publicKey, providers: await pushStatus() }));

  app.post('/push/subscribe', { preHandler: requireAuth, config: { summary: 'Register a push subscription (WebPush, FCM or APNs token)' } }, async (req) => {
    const body = parse(
      z.object({
        provider: z.enum(['webpush', 'fcm', 'apns', 'apns_voip']),
        token: z.string().min(10).max(2000),
        keys: z.object({ p256dh: z.string(), auth: z.string() }).optional(),
      }),
      req.body,
    );
    if (body.provider === 'webpush' && (!body.keys || (config.publicWeb && !validWebPushEndpoint(body.token)))) {
      throw badRequest('push_endpoint', 'Die Push-Adresse dieses Browsers wird nicht unterstützt.');
    }
    await q(
      `INSERT INTO push_subscriptions (user_id, device_id, provider, token, keys) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (provider, token) DO UPDATE SET user_id=EXCLUDED.user_id, device_id=EXCLUDED.device_id, keys=EXCLUDED.keys`,
      [req.auth!.sub, req.auth!.did, body.provider, body.token, body.keys ?? null],
    );
    // an app has one token at a time: an older one of this device would bring every notification twice
    if (body.provider !== 'webpush') {
      await q(`DELETE FROM push_subscriptions WHERE device_id=$1 AND provider=$2 AND token<>$3`, [req.auth!.did, body.provider, body.token]);
    }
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
