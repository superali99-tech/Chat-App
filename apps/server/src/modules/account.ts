import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { randomBytes } from 'node:crypto';
import { config } from '../config.js';
import { one, q, tx } from '../db.js';
import { badRequest, conflict, forbidden, notFound, parse } from '../lib/http.js';
import { requireAuth, revokeSessions, signStep, verifyStep } from '../lib/auth.js';
import { securityEvent } from '../lib/audit.js';
import { checkOtp, createSession, issueOtp, passkeyChallenge, phoneInput, removeDevice, usernameSchema, verifyPasskey } from './auth.js';
import { deleteMedia, mediaIdFromUrl, readUpload, storePublicImage } from './media.js';
import { toUser, toDevice } from '../realtime/io.js';
import { redis } from '../lib/redis.js';
import { notifyDevicesChanged } from './keys.js';
import { plusState } from '../lib/plus.js';
import { syncPlus } from './plus.js';
import { adventPerks } from '../lib/advent.js';

export async function meResponse(userId: string) {
  const u = await one(
    `SELECT u.id, u.phone, u.username, u.display_name, u.about, u.avatar_url, u.avatar_thumb_url, u.role, u.status, u.is_business,
            u.verified, u.locale, u.birth_year, u.contact_token, u.created_at, (u.two_step_pin_hash IS NOT NULL) AS two_step,
            u.two_step_email, u.plus_until, u.plus_source, u.plus_trial_used, u.plus_cancel_at_period_end, p.last_seen, p.online, p.profile_photo, p.about AS about_vis, p.status_audience, p.groups_add,
            p.read_receipts, p.silence_unknown_callers, p.protect_ip_in_calls, p.disappearing_default, s.data AS settings
       FROM users u LEFT JOIN user_privacy p ON p.user_id=u.id LEFT JOIN user_settings s ON s.user_id=u.id WHERE u.id=$1`,
    [userId],
  );
  if (!u) throw notFound();
  const lists = await q(`SELECT setting, array_agg(target_id) AS ids FROM privacy_lists WHERE user_id=$1 GROUP BY setting`, [userId]);
  const guardian = await one(`SELECT restrictions FROM guardian_links WHERE child_id=$1 AND status='active' LIMIT 1`, [userId]);
  const age = u.birth_year ? new Date().getFullYear() - u.birth_year : null;
  return {
    id: u.id,
    phone: u.phone ?? '',
    username: u.username,
    displayName: u.display_name,
    about: u.about,
    avatarUrl: u.avatar_url,
    avatarThumbUrl: u.avatar_thumb_url,
    role: u.role,
    status: u.status,
    isBusiness: u.is_business,
    verified: u.verified,
    locale: u.locale,
    birthYear: u.birth_year,
    isMinor: age !== null && age < 16,
    contactLink: `${config.publicUrl}/u/${u.contact_token}`,
    createdAt: u.created_at,
    twoStep: { enabled: u.two_step, email: u.two_step_email },
    plus: plusState(u),
    /** Advent calendar: the stickers collected and what its gifts unlocked */
    advent: await adventPerks(userId),
    privacy: {
      lastSeen: u.last_seen,
      online: u.online,
      profilePhoto: u.profile_photo,
      about: u.about_vis,
      statusAudience: u.status_audience,
      groupsAdd: u.groups_add,
      readReceipts: u.read_receipts,
      silenceUnknownCallers: u.silence_unknown_callers,
      protectIpInCalls: u.protect_ip_in_calls,
      disappearingDefault: u.disappearing_default,
      lists: Object.fromEntries(lists.map((l) => [l.setting, l.ids])),
    },
    settings: u.settings ?? {},
    restrictions: guardian?.restrictions ?? (age !== null && age < 16 ? { aiDisabled: true, contactsOnly: false, channelsDisabled: false } : null),
  };
}

export default async function accountRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireAuth);

  app.get('/me', { config: { summary: 'Own account, privacy and synced settings' } }, async (req) => {
    // a Plus payment or renewal that Stripe's webhook has not brought (yet): the devices hear of it when it is in
    void syncPlus(req.auth!.sub).catch(() => {});
    return meResponse(req.auth!.sub);
  });

  app.patch('/me', { config: { summary: 'Update profile' } }, async (req) => {
    const body = parse(
      z.object({
        displayName: z.string().trim().min(1).max(60).optional(),
        about: z.string().max(140).optional(),
        username: usernameSchema.nullable().optional(),
        locale: z.string().max(10).optional(),
        birthYear: z.number().int().min(1900).max(2100).optional(),
      }),
      req.body,
    );
    if (body.username) {
      const taken = await one(`SELECT 1 FROM users WHERE username=$1 AND id<>$2`, [body.username, req.auth!.sub]);
      if (taken) throw conflict('username_taken', 'Benutzername ist vergeben');
    }
    await q(
      `UPDATE users SET display_name=coalesce($2,display_name), about=coalesce($3,about),
              username = CASE WHEN $4::boolean THEN $5 ELSE username END, locale=coalesce($6,locale),
              birth_year=coalesce(birth_year,$7), updated_at=now() WHERE id=$1`,
      [req.auth!.sub, body.displayName ?? null, body.about ?? null, body.username !== undefined, body.username ?? null, body.locale ?? null, body.birthYear ?? null],
    );
    await broadcastProfileChange(req.auth!.sub);
    return meResponse(req.auth!.sub);
  });

  app.get('/me/username-available', async (req) => {
    const { username } = parse(z.object({ username: z.string() }), req.query);
    const taken = await one(`SELECT 1 FROM users WHERE username=$1 AND id<>$2`, [username, req.auth!.sub]);
    return { available: !taken && /^[a-zA-Z][a-zA-Z0-9_.]{2,29}$/.test(username) };
  });

  app.post('/me/avatar', { config: { summary: 'Upload profile photo' } }, async (req) => {
    const file = await readUpload(req);
    if (!file.mimetype.startsWith('image/')) throw badRequest('unsupported_type');
    const img = await storePublicImage(req.auth!.sub, await file.toBuffer(), { max: 640, thumb: 128 });
    const old = await one(`SELECT avatar_url FROM users WHERE id=$1`, [req.auth!.sub]);
    await q(`UPDATE users SET avatar_url=$2, avatar_thumb_url=$3, updated_at=now() WHERE id=$1`, [req.auth!.sub, img.url, img.thumbUrl]);
    const oldId = mediaIdFromUrl(old?.avatar_url);
    if (oldId) await deleteMedia(oldId);
    await broadcastProfileChange(req.auth!.sub);
    return { avatarUrl: img.url, avatarThumbUrl: img.thumbUrl };
  });

  app.delete('/me/avatar', async (req) => {
    const old = await one(`SELECT avatar_url FROM users WHERE id=$1`, [req.auth!.sub]);
    await q(`UPDATE users SET avatar_url=NULL, avatar_thumb_url=NULL WHERE id=$1`, [req.auth!.sub]);
    const oldId = mediaIdFromUrl(old?.avatar_url);
    if (oldId) await deleteMedia(oldId);
    await broadcastProfileChange(req.auth!.sub);
    return { ok: true };
  });

  app.patch('/me/privacy', { config: { summary: 'Update privacy settings' } }, async (req) => {
    const vis = z.enum(['everyone', 'contacts', 'contacts_except', 'nobody']);
    const body = parse(
      z.object({
        lastSeen: vis.optional(),
        online: z.enum(['everyone', 'same_as_last_seen']).optional(),
        profilePhoto: vis.optional(),
        about: vis.optional(),
        statusAudience: z.enum(['contacts', 'contacts_except', 'only_share_with']).optional(),
        groupsAdd: z.enum(['everyone', 'contacts', 'contacts_except']).optional(),
        readReceipts: z.boolean().optional(),
        silenceUnknownCallers: z.boolean().optional(),
        protectIpInCalls: z.boolean().optional(),
        disappearingDefault: z.number().int().min(0).max(90 * 86400).optional(),
        lists: z.record(z.enum(['last_seen', 'profile_photo', 'about', 'groups_add', 'status_except', 'status_only']), z.array(z.string().uuid()).max(5000)).optional(),
      }),
      req.body,
    );
    const map: Record<string, string> = {
      lastSeen: 'last_seen',
      online: 'online',
      profilePhoto: 'profile_photo',
      about: 'about',
      statusAudience: 'status_audience',
      groupsAdd: 'groups_add',
      readReceipts: 'read_receipts',
      silenceUnknownCallers: 'silence_unknown_callers',
      protectIpInCalls: 'protect_ip_in_calls',
      disappearingDefault: 'disappearing_default',
    };
    const sets: string[] = [];
    const vals: unknown[] = [req.auth!.sub];
    for (const [k, col] of Object.entries(map)) {
      const v = (body as any)[k];
      if (v !== undefined) {
        vals.push(v);
        sets.push(`${col}=$${vals.length}`);
      }
    }
    await tx(async (c) => {
      if (sets.length) await c.query(`UPDATE user_privacy SET ${sets.join(', ')}, updated_at=now() WHERE user_id=$1`, vals);
      for (const [setting, ids] of Object.entries(body.lists ?? {})) {
        await c.query(`DELETE FROM privacy_lists WHERE user_id=$1 AND setting=$2`, [req.auth!.sub, setting]);
        if (ids.length)
          await c.query(`INSERT INTO privacy_lists (user_id, setting, target_id) SELECT $1, $2, unnest($3::uuid[]) ON CONFLICT DO NOTHING`, [
            req.auth!.sub,
            setting,
            ids,
          ]);
      }
    });
    toUser(req.auth!.sub, 'me:update', {});
    return meResponse(req.auth!.sub);
  });

  /** Settings synced between devices (theme, font size, notification tones, auto-download, …) */
  app.put('/me/settings', { config: { summary: 'Replace synced client settings (merged shallowly)' } }, async (req) => {
    const body = parse(z.record(z.string(), z.unknown()), req.body);
    if (JSON.stringify(body).length > 64_000) throw badRequest('settings_too_large');
    const r = await one(`UPDATE user_settings SET data = data || $2::jsonb, updated_at=now() WHERE user_id=$1 RETURNING data`, [req.auth!.sub, body]);
    toUser(req.auth!.sub, 'settings:update', r?.data ?? {});
    return r?.data ?? {};
  });

  /* ───────────── Devices & sessions ───────────── */

  app.get('/me/devices', { config: { summary: 'Linked devices' } }, async (req) => {
    const rows = await q(
      `SELECT d.id, d.name, d.platform, d.created_at, d.last_active_at, (d.identity_key IS NOT NULL) AS has_keys,
              (SELECT s.ip FROM sessions s WHERE s.device_id=d.id ORDER BY s.last_used_at DESC LIMIT 1) AS ip
         FROM devices d WHERE d.user_id=$1 AND d.revoked_at IS NULL ORDER BY d.last_active_at DESC`,
      [req.auth!.sub],
    );
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      platform: r.platform,
      createdAt: r.created_at,
      lastActiveAt: r.last_active_at,
      current: r.id === req.auth!.did,
      ip: r.ip,
    }));
  });

  app.patch('/me/devices/:id', async (req) => {
    const { id } = req.params as { id: string };
    const body = parse(z.object({ name: z.string().max(80) }), req.body);
    await q(`UPDATE devices SET name=$3 WHERE id=$1 AND user_id=$2`, [id, req.auth!.sub, body.name]);
    return { ok: true };
  });

  app.delete('/me/devices/:id', { config: { summary: 'Remotely log out a device' } }, async (req) => {
    const { id } = req.params as { id: string };
    const d = await one(`SELECT id FROM devices WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL`, [id, req.auth!.sub]);
    if (!d) throw notFound();
    await removeDevice(req.auth!.sub, id);
    await securityEvent(req.auth!.sub, 'device_revoked', req, { deviceId: id });
    return { ok: true };
  });

  app.post('/me/devices/logout-others', async (req) => {
    const others = await q(`SELECT id FROM devices WHERE user_id=$1 AND id<>$2 AND revoked_at IS NULL`, [req.auth!.sub, req.auth!.did]);
    for (const d of others) await removeDevice(req.auth!.sub, d.id);
    return { ok: true, count: others.length };
  });

  /* ───────────── Device linking via QR code ───────────── */
  // 1) new (logged-out) device: POST /link/start → shows QR with token
  // 2) logged-in device scans: POST /me/link/approve {token} → server creates device+session for the new device
  // 3) new device polls/receives tokens; approving device may upload an encrypted history bundle

  app.post('/me/link/approve', { config: { summary: 'Approve a device link request (QR)' } }, async (req) => {
    const body = parse(z.object({ token: z.string().min(16).max(64) }), req.body);
    const link = await one(`SELECT * FROM device_links WHERE token=$1 AND status='pending' AND expires_at > now()`, [body.token]);
    if (!link) throw notFound('link_expired', 'QR-Code abgelaufen');
    const user = await one(`SELECT * FROM users WHERE id=$1`, [req.auth!.sub]);
    const session = await createSession(user, { name: '', platform: (await redis.get(`link:platform:${body.token}`)) as any || 'web' }, req);
    await q(`UPDATE device_links SET status='approved', user_id=$2, approved_by_device=$3 WHERE token=$1`, [body.token, req.auth!.sub, req.auth!.did]);
    await redis.set(`link:session:${body.token}`, JSON.stringify(session), 'EX', 300);
    await securityEvent(req.auth!.sub, 'device_linked', req, { deviceId: session.deviceId });
    return { ok: true, linkPublicKey: Buffer.from(link.link_pub).toString('base64url'), deviceId: session.deviceId };
  });

  app.post('/me/link/transfer', { config: { summary: 'Attach encrypted history bundle to a link' } }, async (req) => {
    const body = parse(z.object({ token: z.string(), mediaId: z.string().uuid() }), req.body);
    const r = await one(`UPDATE device_links SET transfer_media_id=$3 WHERE token=$1 AND user_id=$2 RETURNING token`, [body.token, req.auth!.sub, body.mediaId]);
    if (!r) throw notFound();
    await redis.publish('link', JSON.stringify({ token: body.token, transfer: body.mediaId }));
    await redis.set(`link:transfer:${body.token}`, body.mediaId, 'EX', 3600);
    return { ok: true };
  });

  /* ───────────── Change phone number ───────────── */

  app.post('/me/phone/request', { config: { summary: 'Start phone number change: SMS to new number' } }, async (req) => {
    const body = parse(z.object({ newPhone: z.string(), country: z.string().length(2).optional() }), req.body);
    const phone = phoneInput(body.newPhone, body.country);
    if (await one(`SELECT 1 FROM users WHERE phone=$1`, [phone])) throw conflict('phone_taken', 'Nummer bereits registriert');
    return { phone, ...(await issueOtp(phone, 'change_number', req, req.auth!.sub)) };
  });

  app.post('/me/phone/verify', async (req) => {
    const body = parse(z.object({ newPhone: z.string(), code: z.string().regex(/^\d{6}$/), notifyContacts: z.boolean().default(false) }), req.body);
    const phone = phoneInput(body.newPhone);
    const otp = await checkOtp(phone, 'change_number', body.code, req);
    if (otp.user_id !== req.auth!.sub) throw forbidden();
    const old = await one(`SELECT phone FROM users WHERE id=$1`, [req.auth!.sub]);
    await tx(async (c) => {
      await c.query(`UPDATE users SET phone=$2, updated_at=now() WHERE id=$1`, [req.auth!.sub, phone]);
      await c.query(`UPDATE contacts SET contact_user_id=NULL WHERE contact_user_id=$1 AND phone=$2`, [req.auth!.sub, old.phone]);
      await c.query(`UPDATE contacts SET contact_user_id=$1 WHERE phone=$2`, [req.auth!.sub, phone]);
    });
    await securityEvent(req.auth!.sub, 'phone_changed', req);
    if (body.notifyContacts) {
      const peers = await q(`SELECT DISTINCT owner_id FROM contacts WHERE contact_user_id=$1 OR phone=$2`, [req.auth!.sub, old.phone]);
      toUser(peers.map((p) => p.owner_id), 'contact:phone_changed', { userId: req.auth!.sub, phone });
    }
    return meResponse(req.auth!.sub);
  });

  /* ───────────── Delete account (30 days recovery window) ───────────── */

  app.post('/me/delete/request', async (req) => {
    const u = await one(`SELECT phone FROM users WHERE id=$1`, [req.auth!.sub]);
    if (!u?.phone) throw badRequest('passkey_required', 'Bestätige die Löschung mit deinem Passkey.');
    return issueOtp(u.phone, 'delete_account', req, req.auth!.sub);
  });

  async function scheduleDeletion(req: Parameters<typeof securityEvent>[2], userId: string, reason?: string) {
    await q(`UPDATE users SET status='deleting', deletion_requested_at=now() WHERE id=$1`, [userId]);
    await securityEvent(userId, 'account_deletion_requested', req, { reason });
    const devices = await q(`SELECT id FROM devices WHERE user_id=$1 AND revoked_at IS NULL`, [userId]);
    for (const d of devices) await removeDevice(userId, d.id);
    await revokeSessions({ userId });
    return { ok: true, purgeAfterDays: 30 };
  }

  app.post('/me/delete/confirm', { config: { summary: 'Delete account (recoverable for 30 days by logging in)' } }, async (req) => {
    const body = parse(z.object({ code: z.string().regex(/^\d{6}$/), reason: z.string().max(500).optional() }), req.body);
    const u = await one(`SELECT phone FROM users WHERE id=$1`, [req.auth!.sub]);
    if (!u?.phone || !config.sms.enabled) throw badRequest('passkey_required', 'Bestätige die Löschung mit deinem Passkey.');
    await checkOtp(u.phone, 'delete_account', body.code, req);
    return scheduleDeletion(req, req.auth!.sub, body.reason);
  });

  app.post('/me/delete/passkey/options', async (req) => passkeyChallenge(req, req.auth!.sub));

  app.post('/me/delete/passkey/confirm', async (req) => {
    const body = parse(z.object({ challengeId: z.string().uuid(), response: z.any(), reason: z.string().max(500).optional() }), req.body);
    const userId = await verifyPasskey(body.challengeId, body.response, req, req.auth!.sub);
    return scheduleDeletion(req, userId, body.reason);
  });

  /* ───────────── GDPR: download personal data ───────────── */

  app.get('/me/export', { config: { summary: 'Export all personal data stored on the server (GDPR Art. 15/20)' } }, async (req) => {
    const id = req.auth!.sub;
    const data = {
      exportedAt: new Date().toISOString(),
      notice:
        'Private Nachrichten sind Ende-zu-Ende-verschlüsselt und werden nach der Zustellung vom Server gelöscht. ' +
        'Dein Nachrichtenverlauf befindet sich ausschließlich auf deinen Geräten (Export über Einstellungen → Chats → Chatverlauf exportieren).',
      account: await meResponse(id),
      devices: await q(`SELECT id, name, platform, created_at, last_active_at, revoked_at FROM devices WHERE user_id=$1`, [id]),
      sessions: await q(`SELECT id, ip, user_agent, created_at, last_used_at, revoked_at FROM sessions WHERE user_id=$1`, [id]),
      contacts: await q(`SELECT phone, name, is_favorite, created_at FROM contacts WHERE owner_id=$1`, [id]),
      blocked: await q(`SELECT blocked_id, created_at FROM blocks WHERE blocker_id=$1`, [id]),
      chats: await q(
        `SELECT c.id, c.type, c.name, m.role, m.joined_at, m.left_at FROM chat_members m JOIN chats c ON c.id=m.chat_id WHERE m.user_id=$1`,
        [id],
      ),
      communities: await q(`SELECT community_id, role, joined_at FROM community_members WHERE user_id=$1`, [id]),
      channelsFollowed: await q(`SELECT channel_id, followed_at FROM channel_followers WHERE user_id=$1`, [id]),
      channelsOwned: await q(`SELECT id, name, handle, created_at FROM channels WHERE owner_id=$1`, [id]),
      statuses: await q(`SELECT id, type, text, created_at, expires_at FROM statuses WHERE user_id=$1`, [id]),
      calls: await q(`SELECT call_id, status, invited_at, joined_at, left_at FROM call_participants WHERE user_id=$1`, [id]),
      reportsFiled: await q(`SELECT target_type, reason, status, created_at FROM reports WHERE reporter_id=$1`, [id]),
      supportTickets: await q(`SELECT id, subject, status, created_at FROM support_tickets WHERE user_id=$1`, [id]),
      aiConversations: await q(
        `SELECT c.id, c.title, c.created_at, json_agg(json_build_object('role', m.role, 'content', m.content, 'at', m.created_at) ORDER BY m.created_at) AS messages
           FROM ai_conversations c LEFT JOIN ai_messages m ON m.conversation_id=c.id WHERE c.user_id=$1 GROUP BY c.id`,
        [id],
      ),
      business: await one(`SELECT * FROM business_profiles WHERE user_id=$1`, [id]),
      orders: await q(`SELECT id, business_id, items, total_cents, currency, status, created_at FROM orders WHERE customer_id=$1`, [id]),
      adventCalendar: await q(`SELECT year, day, opened_at, gift FROM advent_doors WHERE user_id=$1 ORDER BY year, day`, [id]),
      securityEvents: await q(`SELECT type, ip, created_at FROM security_events WHERE user_id=$1 ORDER BY created_at DESC LIMIT 500`, [id]),
    };
    return data;
  });

  /* ───────────── Guardian / parental controls ───────────── */

  app.post('/me/guardian/invite', async (req) => {
    const body = parse(z.object({ guardianPhone: z.string() }), req.body);
    const g = await one(`SELECT id FROM users WHERE phone=$1`, [phoneInput(body.guardianPhone)]);
    if (!g) throw notFound('user_not_found', 'Kein Konto mit dieser Nummer');
    await q(`INSERT INTO guardian_links (child_id, guardian_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [req.auth!.sub, g.id]);
    toUser(g.id, 'notification', { type: 'guardian_request', from: req.auth!.sub });
    return { ok: true };
  });

  app.get('/me/guardian', async (req) => {
    return {
      guardians: await q(
        `SELECT g.guardian_id AS "userId", u.display_name AS "name", g.status, g.restrictions FROM guardian_links g JOIN users u ON u.id=g.guardian_id WHERE g.child_id=$1`,
        [req.auth!.sub],
      ),
      children: await q(
        `SELECT g.child_id AS "userId", u.display_name AS "name", g.status, g.restrictions FROM guardian_links g JOIN users u ON u.id=g.child_id WHERE g.guardian_id=$1`,
        [req.auth!.sub],
      ),
    };
  });

  app.post('/me/guardian/:childId', async (req) => {
    const { childId } = req.params as { childId: string };
    const body = parse(
      z.object({
        action: z.enum(['accept', 'revoke', 'update']),
        restrictions: z.object({ aiDisabled: z.boolean(), contactsOnly: z.boolean(), channelsDisabled: z.boolean() }).optional(),
      }),
      req.body,
    );
    const status = body.action === 'accept' ? 'active' : body.action === 'revoke' ? 'revoked' : undefined;
    const r = await one(
      `UPDATE guardian_links SET status=coalesce($3,status), restrictions=coalesce($4,restrictions) WHERE child_id=$1 AND guardian_id=$2 RETURNING child_id`,
      [childId, req.auth!.sub, status ?? null, body.restrictions ?? null],
    );
    if (!r) throw notFound();
    toUser(childId, 'me:update', {});
    return { ok: true };
  });
}

export async function broadcastProfileChange(userId: string) {
  const peers = await q<{ user_id: string }>(
    `SELECT DISTINCT m2.user_id FROM chat_members m1 JOIN chat_members m2 ON m2.chat_id=m1.chat_id
      WHERE m1.user_id=$1 AND m1.left_at IS NULL AND m2.left_at IS NULL
     UNION SELECT owner_id FROM contacts WHERE contact_user_id=$1`,
    [userId],
  );
  toUser(peers.map((p) => p.user_id), 'profile:update', { userId });
}

/** Public part of the QR device-link flow (the new device is not logged in yet). */
export async function linkRoutes(app: FastifyInstance) {
  app.post('/link/start', { config: { summary: 'New device: start QR link' } }, async (req) => {
    const body = parse(z.object({ publicKey: z.string(), platform: z.string().max(20).default('web') }), req.body);
    const token = randomBytes(24).toString('base64url');
    await q(`INSERT INTO device_links (token, link_pub, expires_at) VALUES ($1,$2, now() + interval '3 minutes')`, [
      token,
      Buffer.from(body.publicKey, 'base64url'),
    ]);
    await redis.set(`link:platform:${token}`, body.platform, 'EX', 300);
    return { token, qr: `verda-link:${token}`, expiresIn: 180 };
  });

  app.get('/link/status/:token', { config: { summary: 'New device: poll link status' } }, async (req) => {
    const { token } = req.params as { token: string };
    const link = await one(`SELECT status, expires_at FROM device_links WHERE token=$1`, [token]);
    if (!link) throw notFound();
    if (link.status === 'approved') {
      const s = await redis.getdel(`link:session:${token}`);
      if (s) {
        await q(`UPDATE device_links SET status='completed' WHERE token=$1`, [token]);
        return { status: 'approved', session: JSON.parse(s) };
      }
    }
    if (link.status === 'completed') {
      return { status: 'completed', transferMediaId: await redis.get(`link:transfer:${token}`) };
    }
    if (new Date(link.expires_at) < new Date()) return { status: 'expired' };
    return { status: link.status };
  });
}

export { notifyDevicesChanged, toDevice };
