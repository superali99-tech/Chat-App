import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { hash as argonHash, verify as argonVerify } from '@node-rs/argon2';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { config } from '../config.js';
import { one, q, tx } from '../db.js';
import { badRequest, conflict, forbidden, notFound, parse, tooMany, unauthorized } from '../lib/http.js';
import { normalizePhone } from '../lib/phone.js';
import { sendSms } from '../lib/sms.js';
import { sendMail } from '../lib/mail.js';
import { rateLimited, redis } from '../lib/redis.js';
import {
  newRefreshToken,
  requireAuth,
  revokeSessions,
  sha256hex,
  signAccess,
  signStep,
  verifyStep,
} from '../lib/auth.js';
import { securityEvent } from '../lib/audit.js';
import { toDevice } from '../realtime/io.js';

const deviceSchema = z
  .object({
    name: z.string().max(80).default(''),
    platform: z.enum(['web', 'pwa', 'android', 'ios', 'windows', 'macos', 'linux', 'watch', 'car']).default('web'),
  })
  .default({ name: '', platform: 'web' });

export function phoneInput(phone: string, country?: string) {
  const raw = phone.replace(/[\s()-]/g, '');
  // dedicated test range for development & automated tests
  if (!config.isProd && /^\+99900\d{6,10}$/.test(raw)) return raw;
  return normalizePhone(raw, country);
}

const codeHash = (phone: string, code: string) => sha256hex(`${config.otpPepper}:${phone}:${code}`);

export async function issueOtp(phone: string, purpose: 'login' | 'change_number' | 'delete_account', req: FastifyRequest, userId?: string) {
  if (!config.sms.enabled) throw badRequest('sms_unavailable', 'Die SMS-Anmeldung ist auf diesem Server nicht eingerichtet.');
  if (await rateLimited(`otp:phone:${phone}`, 5, 3600)) throw tooMany('otp_rate_limited', 'Zu viele Codes angefordert. Bitte später erneut versuchen.');
  if (await rateLimited(`otp:ip:${req.ip}`, 30, 3600)) throw tooMany('otp_rate_limited');
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  await q(`UPDATE otp_codes SET consumed_at=now() WHERE phone=$1 AND purpose=$2 AND consumed_at IS NULL`, [phone, purpose]);
  await q(`INSERT INTO otp_codes (phone, purpose, code_hash, user_id, expires_at) VALUES ($1,$2,$3,$4, now() + interval '10 minutes')`, [
    phone,
    purpose,
    codeHash(phone, code),
    userId ?? null,
  ]);
  const sms = await sendSms(phone, `${config.appName}-Code: ${code}. Gib diesen Code niemals weiter.`, (m) => req.log.info(m));
  if (!sms.ok) {
    req.log.error({ err: sms.error }, 'sms delivery failed');
    throw badRequest('sms_failed', 'SMS konnte nicht gesendet werden');
  }
  // Without SMS the code is shown in the app: in development, and on private servers for new registrations
  // (SMS_SHOW_SIGNUP_CODE) and for logins (SMS_SHOW_LOGIN_CODE; otherwise only for accounts with a two-step PIN,
  // which still has to be entered, 5 tries an hour). Any other code is only in the server's log.
  let show = sms.provider === 'console' && config.sms.exposeDevCode;
  if (sms.provider === 'console' && !show && purpose === 'login' && (config.sms.showSignupCode || config.sms.showLoginCode)) {
    const user = await one<{ pin: boolean }>(`SELECT two_step_pin_hash IS NOT NULL AS pin FROM users WHERE phone=$1`, [phone]);
    show = user ? config.sms.showLoginCode || (config.sms.showSignupCode && user.pin) : config.sms.showSignupCode;
  }
  return { ok: true, expiresIn: 600, ...(show ? { devCode: code } : {}) };
}

export async function checkOtp(phone: string, purpose: string, code: string, req: FastifyRequest) {
  const row = await one<{ id: string; code_hash: string; attempts: number; user_id: string | null }>(
    `SELECT id, code_hash, attempts, user_id FROM otp_codes
      WHERE phone=$1 AND purpose=$2 AND consumed_at IS NULL AND expires_at > now()
      ORDER BY created_at DESC LIMIT 1`,
    [phone, purpose],
  );
  if (!row) throw badRequest('otp_expired', 'Code abgelaufen. Bitte neuen Code anfordern.');
  if (row.attempts >= 5) throw tooMany('otp_attempts', 'Zu viele Fehlversuche');
  const a = Buffer.from(row.code_hash);
  const b = Buffer.from(codeHash(phone, code));
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    await q(`UPDATE otp_codes SET attempts = attempts + 1 WHERE id=$1`, [row.id]);
    await securityEvent(null, 'otp_failed', req, { phone: phone.slice(0, -4) + '****' });
    throw badRequest('otp_invalid', 'Falscher Code');
  }
  await q(`UPDATE otp_codes SET consumed_at = now() WHERE id=$1`, [row.id]);
  return row;
}

interface UserRow {
  id: string;
  phone: string | null;
  role: string;
  status: string;
  status_reason: string | null;
  two_step_pin_hash: string | null;
  two_step_email: string | null;
  display_name: string;
  deletion_requested_at: Date | null;
}

export async function createSession(user: UserRow, device: z.infer<typeof deviceSchema>, req: FastifyRequest) {
  const refreshToken = newRefreshToken();
  const ua = req.headers['user-agent'] ?? '';
  const { deviceId, sessionId } = await tx(async (c) => {
    const d = await c.query(`INSERT INTO devices (user_id, name, platform) VALUES ($1,$2,$3) RETURNING id`, [
      user.id,
      device.name || guessDeviceName(ua),
      device.platform,
    ]);
    const s = await c.query(
      `INSERT INTO sessions (user_id, device_id, refresh_token_hash, ip, user_agent, expires_at)
       VALUES ($1,$2,$3,$4,$5, now() + make_interval(days => $6)) RETURNING id`,
      [user.id, d.rows[0].id, sha256hex(refreshToken), req.ip, ua.slice(0, 300), config.refreshTokenTtlDays],
    );
    return { deviceId: d.rows[0].id as string, sessionId: s.rows[0].id as string };
  });
  await securityEvent(user.id, 'login', req, { deviceId, platform: device.platform });
  const accessToken = await signAccess({ sub: user.id, did: deviceId, sid: sessionId, role: user.role });
  return { accessToken, refreshToken, deviceId, userId: user.id, expiresIn: config.accessTokenTtlSec };
}

function guessDeviceName(ua: string) {
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${browser} (${os})` : browser;
}

async function finishLogin(user: UserRow, device: z.infer<typeof deviceSchema>, req: FastifyRequest) {
  if (user.status === 'banned') throw forbidden('account_banned', user.status_reason || 'Dieses Konto wurde gesperrt.');
  let restored = false;
  if (user.status === 'deleting') {
    await q(`UPDATE users SET status='active', deletion_requested_at=NULL WHERE id=$1`, [user.id]);
    restored = true;
    await securityEvent(user.id, 'account_restored', req);
  }
  const s = await createSession(user, device, req);
  const profile = await one(`SELECT display_name, username, avatar_url FROM users WHERE id=$1`, [user.id]);
  return { ...s, restored, needsProfile: !profile?.display_name, role: user.role };
}

export const usernameSchema = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_.]{2,29}$/, 'Benutzername: 3–30 Zeichen, Buchstaben, Ziffern, _ und .');

export async function passkeyChallenge(req: FastifyRequest, userId?: string) {
  if (await rateLimited(`wa:options:${req.ip}`, 60, 300)) throw tooMany();
  const credentials = userId ? await q<{ id: string; transports: any }>(`SELECT id,transports FROM passkeys WHERE user_id=$1`, [userId]) : undefined;
  if (credentials && !credentials.length) throw badRequest('passkey_required', 'Richte zuerst in den Kontoeinstellungen einen Passkey ein.');
  const options = await generateAuthenticationOptions({
    rpID: config.webauthn.rpId,
    userVerification: config.publicWeb || userId ? 'required' : 'preferred',
    allowCredentials: credentials,
  });
  const challengeId = randomUUID();
  await redis.set(`wa:assert:${userId ?? 'login'}:${challengeId}`, options.challenge, 'EX', 300);
  return { challengeId, options };
}

export async function verifyPasskey(challengeId: string, response: any, req: FastifyRequest, userId?: string) {
  const challenge = await redis.getdel(`wa:assert:${userId ?? 'login'}:${challengeId}`);
  if (!challenge) throw badRequest('challenge_expired');
  const pk = await one(`SELECT * FROM passkeys WHERE id=$1 AND ($2::uuid IS NULL OR user_id=$2)`, [response?.id, userId ?? null]);
  if (!pk) throw notFound('passkey_unknown', 'Unbekannter Passkey');
  const result = await verifyAuthenticationResponse({
    response,
    expectedChallenge: challenge,
    expectedOrigin: config.webauthn.origins,
    expectedRPID: config.webauthn.rpId,
    credential: { id: pk.id, publicKey: new Uint8Array(pk.public_key), counter: Number(pk.counter), transports: pk.transports },
    requireUserVerification: config.publicWeb || !!userId,
  }).catch(() => null);
  if (!result?.verified) {
    await securityEvent(pk.user_id, 'passkey_failed', req);
    throw unauthorized('passkey_invalid', 'Der Passkey konnte nicht bestätigt werden.');
  }
  await q(`UPDATE passkeys SET counter=greatest(counter,$2), last_used_at=now() WHERE id=$1`, [pk.id, result.authenticationInfo.newCounter]);
  return pk.user_id as string;
}

export default async function authRoutes(app: FastifyInstance) {
  app.post('/auth/otp/request', { config: { summary: 'Request SMS verification code' } }, async (req) => {
    const body = parse(z.object({ phone: z.string().min(4).max(32), country: z.string().length(2).optional() }), req.body);
    const phone = phoneInput(body.phone, body.country);
    return { phone, ...(await issueOtp(phone, 'login', req)) };
  });

  app.post('/auth/otp/verify', { config: { summary: 'Verify SMS code and sign in / register' } }, async (req) => {
    if (!config.sms.enabled) throw badRequest('sms_unavailable', 'Die SMS-Anmeldung ist auf diesem Server nicht eingerichtet.');
    const body = parse(
      z.object({ phone: z.string(), code: z.string().regex(/^\d{6}$/), device: deviceSchema, birthYear: z.number().int().min(1900).max(2100).optional() }),
      req.body,
    );
    const phone = phoneInput(body.phone);
    await checkOtp(phone, 'login', body.code, req);
    let user = await one<UserRow>(`SELECT * FROM users WHERE phone=$1`, [phone]);
    let isNew = false;
    if (!user) {
      const role = config.admin.bootstrapPhones.includes(phone) ? 'superadmin' : 'user';
      user = (await tx(async (c) => {
        const u = await c.query(`INSERT INTO users (phone, role, birth_year) VALUES ($1,$2,$3) RETURNING *`, [phone, role, body.birthYear ?? null]);
        await c.query(`INSERT INTO user_privacy (user_id) VALUES ($1)`, [u.rows[0].id]);
        await c.query(`INSERT INTO user_settings (user_id) VALUES ($1)`, [u.rows[0].id]);
        // link address-book entries of existing users that already contain this number
        await c.query(`UPDATE contacts SET contact_user_id=$1 WHERE phone=$2`, [u.rows[0].id, phone]);
        await c.query(`INSERT INTO stats_daily (day, signups) VALUES (current_date, 1) ON CONFLICT (day) DO UPDATE SET signups = stats_daily.signups + 1`);
        return u.rows[0];
      })) as UserRow;
      isNew = true;
    } else if (config.admin.bootstrapPhones.includes(phone) && user.role !== 'superadmin') {
      await q(`UPDATE users SET role='superadmin' WHERE id=$1`, [user.id]);
      user.role = 'superadmin';
    }
    if (user.status === 'banned') throw forbidden('account_banned', user.status_reason || 'Dieses Konto wurde gesperrt.');
    if (user.two_step_pin_hash) {
      return {
        step: 'pin',
        stepToken: await signStep({ purpose: 'pin', uid: user.id, device: body.device }),
        hasRecoveryEmail: !!user.two_step_email,
      };
    }
    return { ...(await finishLogin(user, body.device, req)), isNew };
  });

  app.post('/auth/pin/verify', { config: { summary: 'Two-step verification PIN' } }, async (req) => {
    const body = parse(z.object({ stepToken: z.string(), pin: z.string().regex(/^\d{6}$/) }), req.body);
    const st = await verifyStep<{ uid: string; device: any }>(body.stepToken, 'pin');
    if (await redis.exists(`pinlock:${st.uid}`)) throw tooMany('pin_locked', 'Zu viele Fehlversuche. Bitte später erneut versuchen.');
    const user = await one<UserRow>(`SELECT * FROM users WHERE id=$1`, [st.uid]);
    if (!user?.two_step_pin_hash) throw unauthorized();
    if (!(await argonVerify(user.two_step_pin_hash, body.pin))) {
      await securityEvent(user.id, 'pin_failed', req);
      if (await rateLimited(`pinfail:${user.id}`, 5, 3600)) await redis.set(`pinlock:${user.id}`, '1', 'EX', 3600);
      throw badRequest('pin_invalid', 'Falsche PIN');
    }
    return finishLogin(user, parse(deviceSchema, st.device), req);
  });

  app.post('/auth/pin/forgot', { config: { summary: 'Email a link to disable two-step verification' } }, async (req) => {
    const body = parse(z.object({ stepToken: z.string() }), req.body);
    const st = await verifyStep<{ uid: string }>(body.stepToken, 'pin');
    const user = await one<UserRow>(`SELECT * FROM users WHERE id=$1`, [st.uid]);
    if (!user?.two_step_email) throw badRequest('no_recovery_email', 'Keine Wiederherstellungs-E-Mail hinterlegt');
    const token = await signStep({ purpose: 'pin_reset', uid: user.id }, '24h');
    await sendMail(
      user.two_step_email,
      `${config.appName}: Bestätigung in zwei Schritten zurücksetzen`,
      `Öffne diesen Link, um die PIN zu deaktivieren:\n${config.publicUrl}/reset-pin?token=${encodeURIComponent(token)}\n\nWenn du das nicht angefordert hast, ignoriere diese E-Mail.`,
      (m) => req.log.info(m),
    );
    return { ok: true };
  });

  app.post('/auth/pin/reset', { config: { summary: 'Disable two-step PIN via email link' } }, async (req) => {
    const body = parse(z.object({ token: z.string() }), req.body);
    const st = await verifyStep<{ uid: string }>(body.token, 'pin_reset');
    await q(`UPDATE users SET two_step_pin_hash=NULL WHERE id=$1`, [st.uid]);
    await securityEvent(st.uid, 'pin_reset_email', req);
    return { ok: true };
  });

  app.post('/auth/refresh', { config: { summary: 'Rotate refresh token' } }, async (req) => {
    const body = parse(z.object({ refreshToken: z.string().min(20) }), req.body);
    const h = sha256hex(body.refreshToken);
    const s = await one(
      `SELECT s.id, s.user_id, s.device_id, s.expires_at, s.revoked_at, u.role, u.status
         FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.refresh_token_hash=$1`,
      [h],
    );
    if (!s || s.revoked_at || new Date(s.expires_at) < new Date()) throw unauthorized('session_expired');
    if (s.status === 'banned') {
      await revokeSessions({ userId: s.user_id });
      throw forbidden('account_banned');
    }
    const next = newRefreshToken();
    await q(
      `UPDATE sessions SET refresh_token_hash=$2, last_used_at=now(), ip=$3, expires_at = now() + make_interval(days => $4) WHERE id=$1`,
      [s.id, sha256hex(next), req.ip, config.refreshTokenTtlDays],
    );
    await q(`UPDATE devices SET last_active_at=now() WHERE id=$1`, [s.device_id]);
    return {
      accessToken: await signAccess({ sub: s.user_id, did: s.device_id, sid: s.id, role: s.role }),
      refreshToken: next,
      expiresIn: config.accessTokenTtlSec,
    };
  });

  app.post('/auth/logout', { preHandler: requireAuth, config: { summary: 'Log out this device' } }, async (req) => {
    await removeDevice(req.auth!.sub, req.auth!.did);
    return { ok: true };
  });

  /* ───────────── Passkeys (WebAuthn) ───────────── */

  app.post('/auth/passkey/signup/options', async (req) => {
    if (!config.publicWeb) throw notFound();
    if (await rateLimited(`wa:signup:${req.ip}`, 15, 3600)) throw tooMany();
    const { username } = parse(z.object({ username: usernameSchema }), req.body);
    if (await one(`SELECT 1 FROM users WHERE username=$1`, [username])) throw conflict('username_taken', 'Benutzername ist vergeben.');
    const userId = randomUUID();
    const options = await generateRegistrationOptions({
      rpName: config.webauthn.rpName,
      rpID: config.webauthn.rpId,
      userName: username,
      userID: new TextEncoder().encode(userId),
      attestationType: 'none',
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    });
    await redis.set(`wa:signup:${userId}`, JSON.stringify({ username, challenge: options.challenge }), 'EX', 300);
    return { challengeId: userId, options };
  });

  app.post('/auth/passkey/signup/verify', async (req) => {
    if (!config.publicWeb) throw notFound();
    const { challengeId, response, device } = parse(z.object({ challengeId: z.string().uuid(), response: z.any(), device: deviceSchema }), req.body);
    const saved = await redis.getdel(`wa:signup:${challengeId}`);
    if (!saved) throw badRequest('challenge_expired');
    const { username, challenge } = JSON.parse(saved) as { username: string; challenge: string };
    const result = await verifyRegistrationResponse({
      response, expectedChallenge: challenge,
      expectedOrigin: config.webauthn.origins, expectedRPID: config.webauthn.rpId, requireUserVerification: true,
    }).catch(() => null);
    if (!result?.verified || !result.registrationInfo) throw badRequest('passkey_invalid', 'Der Passkey konnte nicht bestätigt werden.');
    const credential = result.registrationInfo.credential;
    const user = await tx(async (client) => {
      const newUser = await one<UserRow>(
        `INSERT INTO users (id,username) VALUES ($1,$2) ON CONFLICT (username) DO NOTHING RETURNING *`, [challengeId, username], client,
      );
      if (!newUser) throw conflict('username_taken', 'Benutzername ist vergeben.');
      await q(`INSERT INTO passkeys (id,user_id,public_key,counter,transports,name) VALUES ($1,$2,$3,$4,$5,'Passkey')`,
        [credential.id, newUser.id, Buffer.from(credential.publicKey), credential.counter, credential.transports ?? []], client);
      await q(`INSERT INTO user_privacy (user_id) VALUES ($1)`, [newUser.id], client);
      await q(`INSERT INTO user_settings (user_id) VALUES ($1)`, [newUser.id], client);
      await q(`INSERT INTO stats_daily (day, signups) VALUES (current_date, 1) ON CONFLICT (day) DO UPDATE SET signups=stats_daily.signups+1`, [], client);
      return newUser;
    });
    return { ...(await finishLogin(user, device, req)), isNew: true };
  });

  app.post('/auth/passkey/register/options', { preHandler: requireAuth }, async (req) => {
    const user = await one(`SELECT id, phone, username, display_name FROM users WHERE id=$1`, [req.auth!.sub]);
    const existing = await q(`SELECT id, transports FROM passkeys WHERE user_id=$1`, [user.id]);
    const opts = await generateRegistrationOptions({
      rpName: config.webauthn.rpName,
      rpID: config.webauthn.rpId,
      userName: user.username || user.phone || user.id,
      userDisplayName: user.display_name || user.username || user.phone || 'Verda',
      userID: new TextEncoder().encode(user.id),
      attestationType: 'none',
      excludeCredentials: existing.map((c) => ({ id: c.id, transports: c.transports })),
      authenticatorSelection: { residentKey: 'required', userVerification: config.publicWeb ? 'required' : 'preferred' },
    });
    await redis.set(`wa:reg:${user.id}`, opts.challenge, 'EX', 300);
    return opts;
  });

  app.post('/auth/passkey/register/verify', { preHandler: requireAuth }, async (req) => {
    const body = parse(z.object({ response: z.any(), name: z.string().max(60).optional() }), req.body);
    const challenge = await redis.getdel(`wa:reg:${req.auth!.sub}`);
    if (!challenge) throw badRequest('challenge_expired');
    const v = await verifyRegistrationResponse({
      response: body.response,
      expectedChallenge: challenge,
      expectedOrigin: config.webauthn.origins,
      expectedRPID: config.webauthn.rpId,
      requireUserVerification: config.publicWeb,
    });
    if (!v.verified || !v.registrationInfo) throw badRequest('passkey_invalid');
    const cred = v.registrationInfo.credential;
    await q(`INSERT INTO passkeys (id, user_id, public_key, counter, transports, name) VALUES ($1,$2,$3,$4,$5,$6)`, [
      cred.id,
      req.auth!.sub,
      Buffer.from(cred.publicKey),
      cred.counter,
      cred.transports ?? [],
      body.name || 'Passkey',
    ]);
    await securityEvent(req.auth!.sub, 'passkey_added', req);
    return { ok: true, id: cred.id };
  });

  app.post('/auth/passkey/login/options', async (req) => passkeyChallenge(req));

  app.post('/auth/passkey/login/verify', async (req) => {
    const body = parse(z.object({ challengeId: z.string().uuid(), response: z.any(), device: deviceSchema }), req.body);
    const userId = await verifyPasskey(body.challengeId, body.response, req);
    const user = await one<UserRow>(`SELECT * FROM users WHERE id=$1`, [userId]);
    return finishLogin(user!, body.device, req);
  });

  app.get('/me/passkeys', { preHandler: requireAuth }, async (req) => {
    return q(`SELECT id, name, created_at AS "createdAt", last_used_at AS "lastUsedAt" FROM passkeys WHERE user_id=$1 ORDER BY created_at`, [req.auth!.sub]);
  });

  app.delete('/me/passkeys/:id', { preHandler: requireAuth }, async (req) => {
    const { id } = req.params as { id: string };
    const userId = req.auth!.sub;
    await tx(async (client) => {
      const user = await one<{ phone: string | null }>(`SELECT phone FROM users WHERE id=$1 FOR UPDATE`, [userId], client);
      if ((!user?.phone || !config.sms.enabled) && !(await one(
        `SELECT 1 FROM passkeys WHERE user_id=$1 AND id<>$2`, [userId, id], client,
      ))) throw conflict('last_passkey', 'Dein Konto braucht mindestens einen Passkey.');
      await q(`DELETE FROM passkeys WHERE id=$1 AND user_id=$2`, [id, userId], client);
    });
    await securityEvent(req.auth!.sub, 'passkey_removed', req);
    return { ok: true };
  });

  /* ───────────── Two-step PIN management ───────────── */

  app.put('/me/two-step', { preHandler: requireAuth }, async (req) => {
    const body = parse(z.object({ pin: z.string().regex(/^\d{6}$/), email: z.string().email().optional().or(z.literal('')) }), req.body);
    await q(`UPDATE users SET two_step_pin_hash=$2, two_step_email=$3 WHERE id=$1`, [req.auth!.sub, await argonHash(body.pin), body.email || null]);
    await securityEvent(req.auth!.sub, 'two_step_enabled', req);
    return { ok: true };
  });

  app.delete('/me/two-step', { preHandler: requireAuth }, async (req) => {
    await q(`UPDATE users SET two_step_pin_hash=NULL, two_step_email=NULL WHERE id=$1`, [req.auth!.sub]);
    await securityEvent(req.auth!.sub, 'two_step_disabled', req);
    return { ok: true };
  });

  app.post('/me/two-step/check', { preHandler: requireAuth }, async (req) => {
    const body = parse(z.object({ pin: z.string() }), req.body);
    const u = await one(`SELECT two_step_pin_hash FROM users WHERE id=$1`, [req.auth!.sub]);
    return { ok: !!u?.two_step_pin_hash && (await argonVerify(u.two_step_pin_hash, body.pin)) };
  });
}

/** Remove a device: revoke sessions, delete keys & pending deliveries, notify. */
export async function removeDevice(userId: string, deviceId: string) {
  await revokeSessions({ deviceId });
  await q(`UPDATE devices SET revoked_at=now(), identity_key=NULL, signing_key=NULL, signed_prekey=NULL WHERE id=$1 AND user_id=$2`, [deviceId, userId]);
  await q(`DELETE FROM one_time_prekeys WHERE device_id=$1`, [deviceId]);
  await q(`DELETE FROM message_deliveries WHERE device_id=$1 AND delivered_at IS NULL`, [deviceId]);
  await q(`DELETE FROM push_subscriptions WHERE device_id=$1`, [deviceId]);
  toDevice(deviceId, 'session:revoked', { reason: 'device_removed' });
  const { notifyDevicesChanged } = await import('./keys.js');
  await notifyDevicesChanged(userId);
}
