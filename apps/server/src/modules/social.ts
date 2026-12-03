import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { config } from '../config.js';
import { one, q, tx } from '../db.js';
import { badRequest, notFound, parse, tooMany } from '../lib/http.js';
import { requireAuth } from '../lib/auth.js';
import { profileFor, profilesFor } from '../lib/privacy.js';
import { tryNormalizePhone } from '../lib/phone.js';
import { rateLimited } from '../lib/redis.js';
import { toUser } from '../realtime/io.js';

export default async function socialRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireAuth);

  /* ───────────── Users ───────────── */

  app.get('/users/search', { config: { summary: 'Find users by username (prefix) or phone number (exact)' } }, async (req) => {
    const { q: term, country } = parse(z.object({ q: z.string().trim().min(2).max(64), country: z.string().length(2).optional() }), req.query);
    if (await rateLimited(`search:${req.auth!.sub}`, 60, 60)) throw tooMany();
    const me = req.auth!.sub;
    let ids: string[] = [];
    const phone = /^[+\d][\d\s()-]{5,}$/.test(term) ? (/^\+99900\d+$/.test(term.replace(/\s/g, '')) && !config.isProd ? term.replace(/\s/g, '') : tryNormalizePhone(term, country)) : null;
    if (phone) {
      ids = (await q(`SELECT id FROM users WHERE phone=$1 AND status IN ('active','restricted')`, [phone])).map((r) => r.id);
    } else {
      const uname = term.replace(/^@/, '');
      ids = (
        await q(
          `SELECT id FROM users WHERE status IN ('active','restricted') AND username IS NOT NULL AND username::text ILIKE $1 || '%'
            ORDER BY (username = $1::citext) DESC, length(username::text) LIMIT 20`,
          [uname.replace(/[%_]/g, '')],
        )
      ).map((r) => r.id);
      // also search the user's own address book by name
      const mine = await q(
        `SELECT contact_user_id AS id FROM contacts WHERE owner_id=$1 AND contact_user_id IS NOT NULL AND name ILIKE '%' || $2 || '%' LIMIT 20`,
        [me, term.replace(/[%_]/g, '')],
      );
      ids = [...new Set([...mine.map((r) => r.id), ...ids])];
    }
    const profiles = await profilesFor(me, ids);
    return ids.map((id) => profiles.get(id)).filter((p) => p && !p.deleted);
  });

  app.get('/users/:id', { config: { summary: 'Public profile (privacy-filtered)' } }, async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    const p = await profileFor(req.auth!.sub, id, { withOnline: true });
    if (!p) throw notFound();
    const commonGroups = await q(
      `SELECT c.id, c.name, c.avatar_url AS "avatarUrl" FROM chats c
         JOIN chat_members a ON a.chat_id=c.id AND a.user_id=$1 AND a.left_at IS NULL
         JOIN chat_members b ON b.chat_id=c.id AND b.user_id=$2 AND b.left_at IS NULL
        WHERE c.type='group' ORDER BY c.last_message_at DESC NULLS LAST LIMIT 50`,
      [req.auth!.sub, id],
    );
    const business = p.isBusiness ? await one(`SELECT name, category, description, address, hours, website, email, verified FROM business_profiles WHERE user_id=$1`, [id]) : null;
    return { ...p, commonGroups, business };
  });

  app.get('/users/by-token/:token', { config: { summary: 'Resolve personal QR code / contact link' } }, async (req) => {
    const { token } = req.params as { token: string };
    const u = await one(`SELECT id FROM users WHERE contact_token=$1 AND status IN ('active','restricted')`, [token]);
    if (!u) throw notFound('invalid_code', 'Ungültiger QR-Code');
    const p = await profileFor(req.auth!.sub, u.id);
    // scanning someone's QR code reveals their number, like exchanging business cards
    const phone = (await one(`SELECT phone FROM users WHERE id=$1`, [u.id]))!.phone;
    return { ...p, phone };
  });

  app.post('/me/contact-token/reset', async (req) => {
    const r = await one(`UPDATE users SET contact_token=encode(gen_random_bytes(12),'hex') WHERE id=$1 RETURNING contact_token`, [req.auth!.sub]);
    return { contactLink: `${config.publicUrl}/u/${r.contact_token}` };
  });

  /* ───────────── Contacts ───────────── */

  app.get('/contacts', { config: { summary: 'Address book (synced across devices)' } }, async (req) => {
    const rows = await q(
      `SELECT phone, name, is_favorite, contact_user_id, notify_settings FROM contacts WHERE owner_id=$1 ORDER BY lower(name)`,
      [req.auth!.sub],
    );
    const profiles = await profilesFor(req.auth!.sub, rows.map((r) => r.contact_user_id).filter(Boolean));
    return rows.map((r) => ({
      phone: r.phone,
      name: r.name,
      isFavorite: r.is_favorite,
      notifySettings: r.notify_settings,
      userId: r.contact_user_id,
      profile: r.contact_user_id ? profiles.get(r.contact_user_id) ?? null : null,
    }));
  });

  const contactSchema = z.object({
    phone: z.string().min(3).max(32),
    name: z.string().trim().min(1).max(100),
    isFavorite: z.boolean().optional(),
    country: z.string().length(2).optional(),
    notifySettings: z.record(z.string(), z.unknown()).optional(),
  });

  const normalizeContactPhone = (p: string, country?: string) =>
    !config.isProd && /^\+99900\d+$/.test(p.replace(/\s/g, '')) ? p.replace(/\s/g, '') : tryNormalizePhone(p, country);

  app.put('/contacts', { config: { summary: 'Add or edit a contact' } }, async (req) => {
    const body = parse(contactSchema, req.body);
    const phone = normalizeContactPhone(body.phone, body.country);
    if (!phone) throw badRequest('invalid_phone', 'Ungültige Telefonnummer');
    const u = await one(`SELECT id FROM users WHERE phone=$1`, [phone]);
    await q(
      `INSERT INTO contacts (owner_id, phone, name, contact_user_id, is_favorite, notify_settings) VALUES ($1,$2,$3,$4,coalesce($5::boolean,false),coalesce($6::jsonb,'{}'::jsonb))
       ON CONFLICT (owner_id, phone) DO UPDATE SET name=EXCLUDED.name, contact_user_id=EXCLUDED.contact_user_id,
          is_favorite=coalesce($5::boolean, contacts.is_favorite), notify_settings=coalesce($6::jsonb, contacts.notify_settings), updated_at=now()`,
      [req.auth!.sub, phone, body.name, u?.id ?? null, body.isFavorite ?? null, body.notifySettings ?? null],
    );
    toUser(req.auth!.sub, 'contacts:update', {});
    return { phone, userId: u?.id ?? null, profile: u ? await profileFor(req.auth!.sub, u.id) : null };
  });

  app.delete('/contacts/:phone', async (req) => {
    const { phone } = req.params as { phone: string };
    await q(`DELETE FROM contacts WHERE owner_id=$1 AND phone=$2`, [req.auth!.sub, decodeURIComponent(phone)]);
    toUser(req.auth!.sub, 'contacts:update', {});
    return { ok: true };
  });

  app.post('/contacts/sync', { config: { summary: 'Upload address book entries; returns which are registered' } }, async (req) => {
    const body = parse(z.object({ contacts: z.array(contactSchema).max(5000), country: z.string().length(2).optional() }), req.body);
    if (await rateLimited(`csync:${req.auth!.sub}`, 20, 3600)) throw tooMany();
    const normalized = body.contacts
      .map((c) => ({ ...c, phone: normalizeContactPhone(c.phone, c.country ?? body.country) }))
      .filter((c): c is typeof c & { phone: string } => !!c.phone);
    await tx(async (c) => {
      for (const ct of normalized) {
        await c.query(
          `INSERT INTO contacts (owner_id, phone, name, contact_user_id) VALUES ($1,$2,$3,(SELECT id FROM users WHERE phone=$2))
           ON CONFLICT (owner_id, phone) DO UPDATE SET name=EXCLUDED.name, contact_user_id=EXCLUDED.contact_user_id, updated_at=now()`,
          [req.auth!.sub, ct.phone, ct.name],
        );
      }
    });
    const registered = await q(`SELECT phone, contact_user_id FROM contacts WHERE owner_id=$1 AND phone = ANY($2) AND contact_user_id IS NOT NULL`, [
      req.auth!.sub,
      normalized.map((c) => c.phone),
    ]);
    toUser(req.auth!.sub, 'contacts:update', {});
    return { synced: normalized.length, registered: registered.map((r) => ({ phone: r.phone, userId: r.contact_user_id })) };
  });

  app.get('/contacts/invite-text', async () => ({
    text: `Lass uns auf ${config.appName} chatten! Es ist schnell, einfach und Ende-zu-Ende-verschlüsselt: ${config.publicUrl}`,
  }));

  /* ───────────── Blocking ───────────── */

  app.get('/blocks', async (req) => {
    const rows = await q(`SELECT blocked_id, created_at FROM blocks WHERE blocker_id=$1 ORDER BY created_at DESC`, [req.auth!.sub]);
    const profiles = await profilesFor(req.auth!.sub, rows.map((r) => r.blocked_id));
    return rows.map((r) => ({ userId: r.blocked_id, blockedAt: r.created_at, profile: profiles.get(r.blocked_id) }));
  });

  app.post('/blocks/:userId', async (req) => {
    const { userId } = parse(z.object({ userId: z.string().uuid() }), req.params);
    if (userId === req.auth!.sub) throw badRequest();
    await q(`INSERT INTO blocks (blocker_id, blocked_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [req.auth!.sub, userId]);
    toUser(req.auth!.sub, 'blocks:update', {});
    return { ok: true };
  });

  app.delete('/blocks/:userId', async (req) => {
    const { userId } = parse(z.object({ userId: z.string().uuid() }), req.params);
    await q(`DELETE FROM blocks WHERE blocker_id=$1 AND blocked_id=$2`, [req.auth!.sub, userId]);
    toUser(req.auth!.sub, 'blocks:update', {});
    return { ok: true };
  });

  /* ───────────── Reports ───────────── */

  app.post('/reports', { config: { summary: 'Report a user, group, channel, post or status' } }, async (req) => {
    const body = parse(
      z.object({
        targetType: z.enum(['user', 'group', 'channel', 'channel_post', 'status', 'business', 'community']),
        targetId: z.string().uuid(),
        reason: z.enum(['spam', 'scam', 'harassment', 'hate', 'violence', 'sexual', 'child_safety', 'impersonation', 'illegal', 'other']),
        details: z.string().max(2000).default(''),
        // last messages the reporter chose to share (decrypted locally — voluntarily forwarded)
        evidence: z.array(z.object({ senderId: z.string().optional(), text: z.string().max(4000).optional(), type: z.string().optional(), at: z.string().optional() })).max(5).default([]),
        block: z.boolean().default(false),
        leave: z.boolean().default(false),
      }),
      req.body,
    );
    if (await rateLimited(`report:${req.auth!.sub}`, 30, 3600)) throw tooMany();
    const r = await one(
      `INSERT INTO reports (reporter_id, target_type, target_id, reason, details, evidence) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [req.auth!.sub, body.targetType, body.targetId, body.reason, body.details, JSON.stringify(body.evidence)],
    );
    if (body.targetType === 'user') {
      if (body.block) await q(`INSERT INTO blocks (blocker_id, blocked_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [req.auth!.sub, body.targetId]);
      await maybeAutoRestrict(body.targetId);
    }
    if (body.targetType === 'group' && body.leave) {
      await q(`UPDATE chat_members SET left_at=now() WHERE chat_id=$1 AND user_id=$2`, [body.targetId, req.auth!.sub]);
    }
    return { ok: true, id: r.id };
  });

  /* ───────────── Safety ───────────── */

  app.get('/safety/blocklist', { config: { summary: 'Phishing domain blocklist (checked locally on the device)' } }, async () => {
    return (await q(`SELECT domain FROM blocked_domains`)).map((r) => r.domain);
  });
}

/**
 * Spam protection: many reports from distinct users within 24 h → temporary restriction pending review.
 * Reports that moderators rejected do not count, and staff accounts are only reviewed manually (otherwise
 * a group could silence moderators by mass-reporting them).
 */
export async function maybeAutoRestrict(userId: string) {
  const r = await one<{ n: number }>(
    `SELECT count(DISTINCT reporter_id)::int AS n FROM reports
      WHERE target_type='user' AND target_id=$1 AND status IN ('open','in_review') AND created_at > now() - interval '24 hours'`,
    [userId],
  );
  if ((r?.n ?? 0) >= config.limits.reportsToAutoRestrict) {
    await q(
      `UPDATE users SET status='restricted', status_reason='Automatisch eingeschränkt wegen mehrfacher Meldungen', restricted_until=now() + interval '72 hours'
        WHERE id=$1 AND status='active' AND role='user'`,
      [userId],
    );
  }
}
