/**
 * Status updates (24h stories). Content is stored server-side with access control based on the
 * poster's status privacy (my contacts / contacts except… / only share with…).
 * NOTE: unlike private chats, status is not end-to-end encrypted in this version (see docs/SECURITY.md).
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { one, q } from '../db.js';
import { forbidden, notFound, parse, tooMany } from '../lib/http.js';
import { requireAuth } from '../lib/auth.js';
import { profilesFor } from '../lib/privacy.js';
import { rateLimited } from '../lib/redis.js';
import { toUser } from '../realtime/io.js';
import { deleteMedia, mediaIdFromUrl, readUpload, storePublicFile, storePublicImage } from './media.js';
import { requireFeature } from '../lib/features.js';
import { hasPlus } from '../lib/plus.js';

/** Users who may see `posterId`'s status according to the audience snapshot. */
async function audienceOf(posterId: string, audience: { mode: string; list: string[] }): Promise<string[]> {
  // WhatsApp semantics: only people saved in the poster's address book
  const contacts = (
    await q(
      `SELECT DISTINCT c.contact_user_id AS id FROM contacts c
        WHERE c.owner_id=$1 AND c.contact_user_id IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id=$1 AND b.blocked_id=c.contact_user_id) OR (b.blocker_id=c.contact_user_id AND b.blocked_id=$1))`,
      [posterId],
    )
  ).map((r) => r.id);
  if (audience.mode === 'only_share_with') return contacts.filter((c) => audience.list.includes(c));
  if (audience.mode === 'contacts_except') return contacts.filter((c) => !audience.list.includes(c));
  return contacts;
}

async function canView(viewerId: string, s: any) {
  if (s.user_id === viewerId) return true;
  const allowed = await audienceOf(s.user_id, s.audience);
  return allowed.includes(viewerId);
}

const statusOut = (s: any, viewerId: string) => ({
  id: s.id,
  userId: s.user_id,
  type: s.type,
  text: s.text,
  background: s.background,
  font: s.font,
  mediaUrl: s.media_url,
  mediaMime: s.media_mime,
  durationMs: s.duration_ms,
  music: s.music,
  question: s.question,
  mentions: s.mentions,
  createdAt: s.created_at,
  expiresAt: s.expires_at,
  viewed: s.viewed ?? false,
  liked: s.liked ?? false,
  ...(s.user_id === viewerId ? { viewCount: s.view_count ?? 0, likeCount: s.like_count ?? 0, audience: s.audience, externalShare: s.external_share } : {}),
});

export default async function statusRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireAuth);

  app.get('/status', { config: { summary: 'Status feed: own + visible contacts (grouped by user)' } }, async (req) => {
    const me = req.auth!.sub;
    // candidates: people who have me in their contacts and posted something live
    const rows = await q(
      `SELECT s.*, v.viewed_at IS NOT NULL AS viewed, coalesce(v.liked,false) AS liked,
              (SELECT count(*) FROM status_views x WHERE x.status_id=s.id AND NOT x.hidden)::int AS view_count,
              (SELECT count(*) FROM status_views x WHERE x.status_id=s.id AND x.liked)::int AS like_count
         FROM statuses s LEFT JOIN status_views v ON v.status_id=s.id AND v.viewer_id=$1
        WHERE s.expires_at > now()
          AND (s.user_id=$1 OR EXISTS (SELECT 1 FROM contacts c WHERE c.owner_id=s.user_id AND c.contact_user_id=$1))
        ORDER BY s.created_at`,
      [me],
    );
    const visible = [];
    for (const r of rows) if (r.user_id === me || (await canView(me, r))) visible.push(r);
    const muted = new Set((await q(`SELECT muted_user_id FROM status_mutes WHERE user_id=$1`, [me])).map((r) => r.muted_user_id));
    const byUser = new Map<string, any[]>();
    for (const s of visible) byUser.set(s.user_id, [...(byUser.get(s.user_id) ?? []), statusOut(s, me)]);
    const profiles = await profilesFor(me, [...byUser.keys()]);
    const groups = [...byUser.entries()].map(([userId, items]) => ({
      userId,
      profile: profiles.get(userId),
      items,
      allViewed: items.every((i) => i.viewed || userId === me),
      muted: muted.has(userId),
      lastAt: items[items.length - 1].createdAt,
    }));
    groups.sort((a, b) => (a.userId === me ? -1 : b.userId === me ? 1 : +a.allViewed - +b.allViewed || +new Date(b.lastAt) - +new Date(a.lastAt)));
    return groups;
  });

  app.post('/status', { config: { summary: 'Post a text/media status (multipart for media)' } }, async (req) => {
    const me = req.auth!.sub;
    await requireFeature('status', me);
    if (await rateLimited(`status:${me}`, 60, 86400)) throw tooMany();
    let mediaUrl: string | null = null;
    let mediaMime: string | null = null;
    let fields: Record<string, any>;
    if (req.isMultipart()) {
      const file = await readUpload(req);
      fields = Object.fromEntries(Object.entries(file.fields).map(([k, v]: [string, any]) => [k, v?.value]));
      const expires = new Date(Date.now() + 26 * 3600_000);
      if (file.mimetype.startsWith('image/')) {
        const img = await storePublicImage(me, await file.toBuffer(), { max: 1920, expiresAt: expires, keepAnimation: file.mimetype === 'image/gif' });
        mediaUrl = img.url;
        mediaMime = 'image/webp';
      } else {
        const f = await storePublicFile(me, file.file, file.mimetype, expires);
        mediaUrl = f.url;
        mediaMime = file.mimetype;
      }
      for (const k of ['music', 'mentions', 'durationMs']) if (typeof fields[k] === 'string' && fields[k]) fields[k] = JSON.parse(fields[k]);
    } else fields = req.body as any;
    const body = parse(
      z.object({
        type: z.enum(['text', 'image', 'video', 'voice', 'music', 'gif', 'sticker', 'question']),
        text: z.string().max(700).default(''),
        background: z.string().max(60).optional(),
        font: z.string().max(30).optional(),
        durationMs: z.number().int().max(10 * 60_000).optional(),
        music: z.object({ title: z.string().max(120), artist: z.string().max(120).optional(), lyrics: z.string().max(2000).optional() }).optional(),
        question: z.string().max(200).optional(),
        mentions: z.array(z.string().uuid()).max(30).default([]),
        externalShare: z.object({ network: z.string().max(30), url: z.string().url() }).optional(),
      }),
      fields,
    );
    const priv = await one(`SELECT status_audience FROM user_privacy WHERE user_id=$1`, [me]);
    const mode = priv?.status_audience ?? 'contacts';
    const list =
      mode === 'contacts'
        ? []
        : (await q(`SELECT target_id FROM privacy_lists WHERE user_id=$1 AND setting=$2`, [me, mode === 'contacts_except' ? 'status_except' : 'status_only'])).map(
            (r) => r.target_id,
          );
    const audience = { mode, list };
    const s = await one(
      `INSERT INTO statuses (user_id, type, text, background, font, media_url, media_mime, duration_ms, music, question, mentions, audience, external_share)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
      [me, body.type, body.text, body.background ?? null, body.font ?? null, mediaUrl, mediaMime, body.durationMs ?? null, body.music ?? null, body.question ?? null, body.mentions, audience, body.externalShare ?? null],
    );
    const viewers = await audienceOf(me, audience);
    toUser(viewers, 'status:new', { userId: me, statusId: s.id });
    const mentioned = body.mentions.filter((m) => viewers.includes(m));
    if (mentioned.length) toUser(mentioned, 'notification', { type: 'status_mention', userId: me, statusId: s.id });
    return statusOut(s, me);
  });

  app.post('/status/:id/view', { config: { summary: 'Mark status viewed (adds you to the viewer list)' } }, async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    const s = await one(`SELECT * FROM statuses WHERE id=$1 AND expires_at > now()`, [id]);
    if (!s) throw notFound();
    if (s.user_id === req.auth!.sub) return { ok: true };
    if (!(await canView(req.auth!.sub, s))) throw forbidden();
    // honour read receipts setting: viewers with receipts off are not listed (like WhatsApp)
    const p = await one(`SELECT read_receipts FROM user_privacy WHERE user_id=$1`, [req.auth!.sub]);
    if (p?.read_receipts !== false) {
      await q(`INSERT INTO status_views (status_id, viewer_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [id, req.auth!.sub]);
      toUser(s.user_id, 'status:viewed', { statusId: id, userId: req.auth!.sub });
    }
    return { ok: true };
  });

  // a route of its own, not a flag on /view: a server that does not know it must never announce the viewer instead
  app.post('/status/:id/peek', { config: { summary: 'Mark status viewed without appearing in the viewer list (Verda Plus)' } }, async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    if (!(await hasPlus(req.auth!.sub))) throw forbidden('plus_required', 'Den Unsichtbar-Modus gibt es mit Verda Plus.');
    const s = await one(`SELECT * FROM statuses WHERE id=$1 AND expires_at > now()`, [id]);
    if (!s) throw notFound();
    if (s.user_id === req.auth!.sub) return { ok: true };
    if (!(await canView(req.auth!.sub, s))) throw forbidden();
    await q(`INSERT INTO status_views (status_id, viewer_id, hidden) VALUES ($1,$2,true) ON CONFLICT DO NOTHING`, [id, req.auth!.sub]);
    return { ok: true };
  });

  app.post('/status/:id/like', async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    const { liked } = parse(z.object({ liked: z.boolean() }), req.body);
    const s = await one(`SELECT * FROM statuses WHERE id=$1 AND expires_at > now()`, [id]);
    if (!s || !(await canView(req.auth!.sub, s))) throw notFound();
    await q(
      `INSERT INTO status_views (status_id, viewer_id, liked) VALUES ($1,$2,$3) ON CONFLICT (status_id, viewer_id) DO UPDATE SET liked=$3, hidden = status_views.hidden AND NOT $3`,
      [id, req.auth!.sub, liked],
    );
    if (liked) toUser(s.user_id, 'status:liked', { statusId: id, userId: req.auth!.sub });
    return { ok: true };
  });

  app.post('/status/:id/answer', { config: { summary: 'Answer an interactive question status' } }, async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    const { answer } = parse(z.object({ answer: z.string().trim().min(1).max(300) }), req.body);
    const s = await one(`SELECT * FROM statuses WHERE id=$1 AND expires_at > now() AND type='question'`, [id]);
    if (!s || !(await canView(req.auth!.sub, s))) throw notFound();
    await q(
      `INSERT INTO status_views (status_id, viewer_id, answer) VALUES ($1,$2,$3) ON CONFLICT (status_id, viewer_id) DO UPDATE SET answer=$3, hidden=false`,
      [id, req.auth!.sub, answer],
    );
    toUser(s.user_id, 'status:answer', { statusId: id, userId: req.auth!.sub });
    return { ok: true };
  });

  app.get('/status/:id/viewers', { config: { summary: 'Viewer list (own status only)' } }, async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    const s = await one(`SELECT user_id FROM statuses WHERE id=$1`, [id]);
    if (!s || s.user_id !== req.auth!.sub) throw notFound();
    const rows = await q(`SELECT viewer_id, viewed_at, liked, answer FROM status_views WHERE status_id=$1 AND NOT hidden ORDER BY viewed_at DESC`, [id]);
    const profiles = await profilesFor(req.auth!.sub, rows.map((r) => r.viewer_id));
    return rows.map((r) => ({ userId: r.viewer_id, viewedAt: r.viewed_at, liked: r.liked, answer: r.answer, profile: profiles.get(r.viewer_id) }));
  });

  app.delete('/status/:id', async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    const s = await one(`DELETE FROM statuses WHERE id=$1 AND user_id=$2 RETURNING media_url`, [id, req.auth!.sub]);
    if (!s) throw notFound();
    const mid = mediaIdFromUrl(s.media_url);
    if (mid) await deleteMedia(mid);
    return { ok: true };
  });

  app.post('/status/mute/:userId', async (req) => {
    const { userId } = parse(z.object({ userId: z.string().uuid() }), req.params);
    const { muted } = parse(z.object({ muted: z.boolean() }), req.body);
    if (muted) await q(`INSERT INTO status_mutes VALUES ($1,$2) ON CONFLICT DO NOTHING`, [req.auth!.sub, userId]);
    else await q(`DELETE FROM status_mutes WHERE user_id=$1 AND muted_user_id=$2`, [req.auth!.sub, userId]);
    return { ok: true };
  });
}
