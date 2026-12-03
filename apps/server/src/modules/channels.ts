/**
 * Channels: one-to-many broadcasts. Channel content is public by design (not E2EE) and stored on
 * the server; followers are not visible to each other or to admins (only counts/statistics).
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { config } from '../config.js';
import { one, q, tx } from '../db.js';
import { badRequest, conflict, forbidden, notFound, parse, tooMany } from '../lib/http.js';
import { requireAuth } from '../lib/auth.js';
import { rateLimited } from '../lib/redis.js';
import { toUser } from '../realtime/io.js';
import { readUpload, storePublicFile, storePublicImage, deleteMedia, mediaIdFromUrl } from './media.js';
import { pushToUsers } from './push.js';
import { requireFeature } from '../lib/features.js';

async function channelRole(channelId: string, userId: string) {
  return (await one(`SELECT role FROM channel_admins WHERE channel_id=$1 AND user_id=$2`, [channelId, userId]))?.role as string | undefined;
}

async function requireChannelAdmin(channelId: string, userId: string) {
  const r = await channelRole(channelId, userId);
  if (!r) throw forbidden('channel_admin_only');
  return r;
}

async function channelsRestricted(userId: string) {
  const r = await one(`SELECT restrictions FROM guardian_links WHERE child_id=$1 AND status='active' LIMIT 1`, [userId]);
  return !!r?.restrictions?.channelsDisabled;
}

function channelOut(c: any) {
  return {
    id: c.id,
    handle: c.handle,
    name: c.name,
    description: c.description,
    avatarUrl: c.avatar_url,
    isPublic: c.is_public,
    verified: c.verified,
    suspended: c.suspended,
    reactions: c.reactions,
    followerCount: c.follower_count,
    createdAt: c.created_at,
    link: c.handle ? `${config.publicUrl}/c/${c.handle}` : `${config.publicUrl}/c/i/${c.invite_code}`,
    following: c.following ?? undefined,
    muted: c.muted ?? undefined,
    role: c.role ?? null,
    unread: c.unread ?? undefined,
    paid: c.paid ?? null,
  };
}

async function postsOut(userId: string, rows: any[]) {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const reactions = await q(`SELECT post_id, emoji, count(*)::int AS n FROM channel_post_reactions WHERE post_id = ANY($1::uuid[]) GROUP BY post_id, emoji`, [ids]);
  const mine = await q(`SELECT post_id, emoji FROM channel_post_reactions WHERE post_id = ANY($1::uuid[]) AND user_id=$2`, [ids, userId]);
  const votes = await q(`SELECT post_id, unnest(options) AS opt, count(*)::int AS n FROM channel_poll_votes WHERE post_id = ANY($1::uuid[]) GROUP BY post_id, opt`, [ids]);
  const myVotes = await q(`SELECT post_id, options FROM channel_poll_votes WHERE post_id = ANY($1::uuid[]) AND user_id=$2`, [ids, userId]);
  return rows.map((r) => ({
    id: r.id,
    channelId: r.channel_id,
    type: r.type,
    text: r.text,
    mediaUrl: r.media_url,
    mediaMime: r.media_mime,
    poll: r.poll
      ? {
          ...r.poll,
          votes: (r.poll.options as string[]).map((_: string, i: number) => votes.find((v) => v.post_id === r.id && v.opt === i)?.n ?? 0),
          myVotes: myVotes.find((v) => v.post_id === r.id)?.options ?? [],
        }
      : null,
    views: r.views,
    shares: r.shares,
    createdAt: r.created_at,
    editedAt: r.edited_at,
    reactions: Object.fromEntries(reactions.filter((x) => x.post_id === r.id).map((x) => [x.emoji, x.n])),
    myReaction: mine.find((m) => m.post_id === r.id)?.emoji ?? null,
  }));
}

export default async function channelRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireAuth);

  app.get('/channels', { config: { summary: 'Channels I follow or administer' } }, async (req) => {
    const me = req.auth!.sub;
    const rows = await q(
      `SELECT c.*, true AS following, f.muted, a.role,
              (SELECT count(*) FROM channel_posts p WHERE p.channel_id=c.id AND p.deleted_at IS NULL AND p.created_at > coalesce(f.last_read_at, now()))::int AS unread,
              (SELECT max(created_at) FROM channel_posts p WHERE p.channel_id=c.id AND p.deleted_at IS NULL) AS last_post_at
         FROM channels c LEFT JOIN channel_followers f ON f.channel_id=c.id AND f.user_id=$1
         LEFT JOIN channel_admins a ON a.channel_id=c.id AND a.user_id=$1
        WHERE f.user_id IS NOT NULL OR a.user_id IS NOT NULL
        ORDER BY last_post_at DESC NULLS LAST`,
      [me],
    );
    return rows.map((r) => ({ ...channelOut(r), lastPostAt: r.last_post_at }));
  });

  app.get('/channels/directory', { config: { summary: 'Search/browse public channels' } }, async (req) => {
    if (await channelsRestricted(req.auth!.sub)) return [];
    const { q: term, sort } = parse(z.object({ q: z.string().trim().max(80).optional(), sort: z.enum(['popular', 'new']).default('popular') }), req.query);
    const rows = await q(
      `SELECT c.*, EXISTS(SELECT 1 FROM channel_followers f WHERE f.channel_id=c.id AND f.user_id=$1) AS following
         FROM channels c WHERE c.is_public AND NOT c.suspended
          AND ($2::text IS NULL OR c.name ILIKE '%' || $2 || '%' OR c.handle::text ILIKE $2 || '%' OR c.description ILIKE '%' || $2 || '%')
        ORDER BY ${sort === 'new' ? 'c.created_at DESC' : 'c.verified DESC, c.follower_count DESC'} LIMIT 50`,
      [req.auth!.sub, term ? term.replace(/[%_]/g, '') : null],
    );
    return rows.map(channelOut);
  });

  app.post('/channels', { config: { summary: 'Create a channel' } }, async (req) => {
    await requireFeature('channels', req.auth!.sub);
    const body = parse(
      z.object({
        name: z.string().trim().min(1).max(100),
        description: z.string().max(2000).default(''),
        handle: z.string().regex(/^[a-zA-Z0-9_.]{3,40}$/).optional(),
        isPublic: z.boolean().default(true),
        reactions: z.enum(['any', 'default', 'none']).default('any'),
      }),
      req.body,
    );
    if (await rateLimited(`chcreate:${req.auth!.sub}`, 10, 86400)) throw tooMany();
    if (body.handle && (await one(`SELECT 1 FROM channels WHERE handle=$1`, [body.handle]))) throw conflict('handle_taken', 'Name bereits vergeben');
    const c = await tx(async (cl) => {
      const r = await cl.query(`INSERT INTO channels (owner_id, handle, name, description, is_public, reactions) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`, [
        req.auth!.sub, body.handle ?? null, body.name, body.description, body.isPublic, body.reactions,
      ]);
      await cl.query(`INSERT INTO channel_admins (channel_id, user_id, role) VALUES ($1,$2,'owner')`, [r.rows[0].id, req.auth!.sub]);
      return r.rows[0];
    });
    return channelOut({ ...c, role: 'owner' });
  });

  const resolve = async (key: string) =>
    one(
      /^[0-9a-f-]{36}$/.test(key)
        ? `SELECT * FROM channels WHERE id=$1`
        : key.startsWith('i:')
          ? `SELECT * FROM channels WHERE invite_code=substr($1,3)`
          : `SELECT * FROM channels WHERE handle=$1`,
      [key],
    );

  app.get('/channels/:key', { config: { summary: 'Channel by id, @handle or i:<invite>' } }, async (req) => {
    const { key } = req.params as { key: string };
    const c = await resolve(key);
    if (!c || (c.suspended && !(await channelRole(c.id, req.auth!.sub)))) throw notFound('channel_not_found');
    const f = await one(`SELECT muted FROM channel_followers WHERE channel_id=$1 AND user_id=$2`, [c.id, req.auth!.sub]);
    const role = await channelRole(c.id, req.auth!.sub);
    if (!c.is_public && !f && !role && !key.startsWith('i:')) throw notFound('channel_not_found');
    return channelOut({ ...c, following: !!f, muted: f?.muted ?? false, role });
  });

  app.patch('/channels/:id', async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    await requireChannelAdmin(id, req.auth!.sub);
    const body = parse(
      z.object({
        name: z.string().trim().min(1).max(100).optional(),
        description: z.string().max(2000).optional(),
        isPublic: z.boolean().optional(),
        reactions: z.enum(['any', 'default', 'none']).optional(),
        handle: z.string().regex(/^[a-zA-Z0-9_.]{3,40}$/).nullable().optional(),
      }),
      req.body,
    );
    if (body.handle && (await one(`SELECT 1 FROM channels WHERE handle=$1 AND id<>$2`, [body.handle, id]))) throw conflict('handle_taken');
    const c = await one(
      `UPDATE channels SET name=coalesce($2,name), description=coalesce($3,description), is_public=coalesce($4,is_public), reactions=coalesce($5,reactions),
              handle = CASE WHEN $6 THEN $7 ELSE handle END WHERE id=$1 RETURNING *`,
      [id, body.name ?? null, body.description ?? null, body.isPublic ?? null, body.reactions ?? null, body.handle !== undefined, body.handle ?? null],
    );
    return channelOut(c);
  });

  app.post('/channels/:id/avatar', async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    await requireChannelAdmin(id, req.auth!.sub);
    const file = await readUpload(req);
    const img = await storePublicImage(req.auth!.sub, await file.toBuffer(), { max: 640, thumb: 128 });
    const old = await one(`SELECT avatar_url FROM channels WHERE id=$1`, [id]);
    await q(`UPDATE channels SET avatar_url=$2 WHERE id=$1`, [id, img.url]);
    const oldId = mediaIdFromUrl(old?.avatar_url);
    if (oldId) await deleteMedia(oldId);
    return { avatarUrl: img.url };
  });

  app.delete('/channels/:id', async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    if ((await channelRole(id, req.auth!.sub)) !== 'owner') throw forbidden('owner_only');
    await q(`DELETE FROM channels WHERE id=$1`, [id]);
    return { ok: true };
  });

  app.post('/channels/:id/follow', async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    if (await channelsRestricted(req.auth!.sub)) throw forbidden('restricted', 'Elternkontrolle: Kanäle deaktiviert');
    await requireFeature('channels', req.auth!.sub);
    const c = await one(`SELECT id, suspended FROM channels WHERE id=$1`, [id]);
    if (!c || c.suspended) throw notFound();
    const r = await one(`INSERT INTO channel_followers (channel_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING channel_id`, [id, req.auth!.sub]);
    if (r) await q(`UPDATE channels SET follower_count = follower_count + 1 WHERE id=$1`, [id]);
    return { ok: true };
  });

  app.delete('/channels/:id/follow', async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    const r = await one(`DELETE FROM channel_followers WHERE channel_id=$1 AND user_id=$2 RETURNING channel_id`, [id, req.auth!.sub]);
    if (r) await q(`UPDATE channels SET follower_count = greatest(0, follower_count - 1) WHERE id=$1`, [id]);
    return { ok: true };
  });

  app.patch('/channels/:id/follow', async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    const body = parse(z.object({ muted: z.boolean().optional(), read: z.boolean().optional() }), req.body);
    await q(`UPDATE channel_followers SET muted=coalesce($3,muted), last_read_at = CASE WHEN $4 THEN now() ELSE last_read_at END WHERE channel_id=$1 AND user_id=$2`, [
      id, req.auth!.sub, body.muted ?? null, !!body.read,
    ]);
    return { ok: true };
  });

  /* ───── Admins ───── */
  app.get('/channels/:id/admins', async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    await requireChannelAdmin(id, req.auth!.sub);
    return q(`SELECT a.user_id AS "userId", a.role, u.display_name AS "displayName", u.avatar_url AS "avatarUrl" FROM channel_admins a JOIN users u ON u.id=a.user_id WHERE a.channel_id=$1`, [id]);
  });
  app.post('/channels/:id/admins', async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    if ((await channelRole(id, req.auth!.sub)) !== 'owner') throw forbidden('owner_only');
    const { userId } = parse(z.object({ userId: z.string().uuid() }), req.body);
    await q(`INSERT INTO channel_admins (channel_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [id, userId]);
    toUser(userId, 'notification', { type: 'channel_admin', channelId: id });
    return { ok: true };
  });
  app.delete('/channels/:id/admins/:userId', async (req) => {
    const { id, userId } = parse(z.object({ id: z.string().uuid(), userId: z.string().uuid() }), req.params);
    if ((await channelRole(id, req.auth!.sub)) !== 'owner' && userId !== req.auth!.sub) throw forbidden('owner_only');
    await q(`DELETE FROM channel_admins WHERE channel_id=$1 AND user_id=$2 AND role<>'owner'`, [id, userId]);
    return { ok: true };
  });

  /* ───── Posts ───── */
  app.get('/channels/:id/posts', async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    const { before } = parse(z.object({ before: z.string().datetime().optional() }), req.query);
    const c = await one(`SELECT is_public, suspended FROM channels WHERE id=$1`, [id]);
    if (!c) throw notFound();
    const role = await channelRole(id, req.auth!.sub);
    const following = await one(`SELECT 1 FROM channel_followers WHERE channel_id=$1 AND user_id=$2`, [id, req.auth!.sub]);
    if ((c.suspended || !c.is_public) && !role && !following) throw forbidden();
    const rows = await q(
      `SELECT * FROM channel_posts WHERE channel_id=$1 AND deleted_at IS NULL AND ($2::timestamptz IS NULL OR created_at < $2) ORDER BY created_at DESC LIMIT 50`,
      [id, before ?? null],
    );
    // count views once per user (for statistics)
    if (rows.length) {
      const fresh = await q(
        `INSERT INTO channel_post_views (post_id, user_id) SELECT unnest($1::uuid[]), $2 ON CONFLICT DO NOTHING RETURNING post_id`,
        [rows.map((r) => r.id), req.auth!.sub],
      );
      if (fresh.length) await q(`UPDATE channel_posts SET views = views + 1 WHERE id = ANY($1::uuid[])`, [fresh.map((f) => f.post_id)]);
    }
    return (await postsOut(req.auth!.sub, rows)).reverse();
  });

  app.post('/channels/:id/posts', { config: { summary: 'Publish a post (JSON or multipart with media)' } }, async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    await requireChannelAdmin(id, req.auth!.sub);
    const ch = await one(`SELECT suspended, name FROM channels WHERE id=$1`, [id]);
    if (ch.suspended) throw forbidden('channel_suspended');
    let media: { url: string; mime: string } | null = null;
    let fields: any;
    if (req.isMultipart()) {
      const file = await readUpload(req);
      fields = Object.fromEntries(Object.entries(file.fields).map(([k, v]: [string, any]) => [k, v?.value]));
      if (file.mimetype.startsWith('image/')) media = { url: (await storePublicImage(req.auth!.sub, await file.toBuffer(), { max: 1920, keepAnimation: file.mimetype === 'image/gif' })).url, mime: 'image/webp' };
      else media = { url: (await storePublicFile(req.auth!.sub, file.file, file.mimetype)).url, mime: file.mimetype };
      if (typeof fields.poll === 'string' && fields.poll) fields.poll = JSON.parse(fields.poll);
    } else fields = req.body;
    const body = parse(
      z.object({
        type: z.enum(['text', 'image', 'video', 'poll', 'question', 'file', 'voice']).default('text'),
        text: z.string().max(4096).default(''),
        poll: z.object({ question: z.string().max(300), options: z.array(z.string().max(100)).min(2).max(12), multiple: z.boolean().default(false) }).optional(),
      }),
      fields,
    );
    if (body.type === 'poll' && !body.poll) throw badRequest('poll_required');
    const p = await one(
      `INSERT INTO channel_posts (channel_id, author_id, type, text, media_url, media_mime, poll) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [id, req.auth!.sub, body.type, body.text, media?.url ?? null, media?.mime ?? null, body.poll ?? null],
    );
    const followers = await q(`SELECT user_id, muted FROM channel_followers WHERE channel_id=$1`, [id]);
    toUser(followers.map((f) => f.user_id), 'channel:post', { channelId: id, postId: p.id });
    void pushToUsers(
      followers.filter((f) => !f.muted).map((f) => f.user_id),
      { type: 'channel', title: ch.name, body: body.text.slice(0, 100) || (media ? '📷 Medien' : 'Neuer Beitrag'), url: `/channels/${id}`, tag: `channel-${id}` },
    );
    return (await postsOut(req.auth!.sub, [p]))[0];
  });

  app.patch('/channels/:id/posts/:postId', async (req) => {
    const { id, postId } = parse(z.object({ id: z.string().uuid(), postId: z.string().uuid() }), req.params);
    await requireChannelAdmin(id, req.auth!.sub);
    const { text } = parse(z.object({ text: z.string().max(4096) }), req.body);
    const p = await one(`UPDATE channel_posts SET text=$3, edited_at=now() WHERE id=$1 AND channel_id=$2 AND deleted_at IS NULL RETURNING *`, [postId, id, text]);
    if (!p) throw notFound();
    return (await postsOut(req.auth!.sub, [p]))[0];
  });

  app.delete('/channels/:id/posts/:postId', async (req) => {
    const { id, postId } = parse(z.object({ id: z.string().uuid(), postId: z.string().uuid() }), req.params);
    await requireChannelAdmin(id, req.auth!.sub);
    await q(`UPDATE channel_posts SET deleted_at=now() WHERE id=$1 AND channel_id=$2`, [postId, id]);
    return { ok: true };
  });

  app.post('/channels/:id/posts/:postId/react', async (req) => {
    const { id, postId } = parse(z.object({ id: z.string().uuid(), postId: z.string().uuid() }), req.params);
    const { emoji } = parse(z.object({ emoji: z.string().max(16).nullable() }), req.body);
    const c = await one(`SELECT reactions FROM channels WHERE id=$1`, [id]);
    if (!c || c.reactions === 'none') throw forbidden('reactions_disabled');
    if (emoji && c.reactions === 'default' && !['👍', '❤️', '😂', '😮', '😢', '🙏'].includes(emoji)) throw badRequest('emoji_not_allowed');
    if (emoji) await q(`INSERT INTO channel_post_reactions (post_id, user_id, emoji) VALUES ($1,$2,$3) ON CONFLICT (post_id,user_id) DO UPDATE SET emoji=$3`, [postId, req.auth!.sub, emoji]);
    else await q(`DELETE FROM channel_post_reactions WHERE post_id=$1 AND user_id=$2`, [postId, req.auth!.sub]);
    return { ok: true };
  });

  app.post('/channels/:id/posts/:postId/vote', async (req) => {
    const { postId } = parse(z.object({ id: z.string().uuid(), postId: z.string().uuid() }), req.params);
    const { options } = parse(z.object({ options: z.array(z.number().int().min(0).max(11)).max(12) }), req.body);
    const p = await one(`SELECT poll FROM channel_posts WHERE id=$1 AND type='poll'`, [postId]);
    if (!p) throw notFound();
    if (!p.poll.multiple && options.length > 1) throw badRequest('single_choice');
    if (options.length) await q(`INSERT INTO channel_poll_votes (post_id, user_id, options) VALUES ($1,$2,$3) ON CONFLICT (post_id,user_id) DO UPDATE SET options=$3`, [postId, req.auth!.sub, options]);
    else await q(`DELETE FROM channel_poll_votes WHERE post_id=$1 AND user_id=$2`, [postId, req.auth!.sub]);
    return { ok: true };
  });

  app.post('/channels/:id/posts/:postId/answer', { config: { summary: 'Answer a question to subscribers (visible to admins only)' } }, async (req) => {
    const { postId } = parse(z.object({ id: z.string().uuid(), postId: z.string().uuid() }), req.params);
    const { text } = parse(z.object({ text: z.string().trim().min(1).max(1000) }), req.body);
    await q(`INSERT INTO channel_answers (post_id, user_id, text) VALUES ($1,$2,$3) ON CONFLICT (post_id,user_id) DO UPDATE SET text=$3`, [postId, req.auth!.sub, text]);
    return { ok: true };
  });

  app.get('/channels/:id/posts/:postId/answers', async (req) => {
    const { id, postId } = parse(z.object({ id: z.string().uuid(), postId: z.string().uuid() }), req.params);
    await requireChannelAdmin(id, req.auth!.sub);
    return q(`SELECT text, created_at AS "createdAt" FROM channel_answers WHERE post_id=$1 ORDER BY created_at DESC`, [postId]);
  });

  app.post('/channels/:id/posts/:postId/share', async (req) => {
    const { postId } = parse(z.object({ id: z.string().uuid(), postId: z.string().uuid() }), req.params);
    await q(`UPDATE channel_posts SET shares = shares + 1 WHERE id=$1`, [postId]);
    return { ok: true };
  });

  app.get('/channels/:id/stats', { config: { summary: 'Channel statistics (aggregated, no follower identities)' } }, async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    await requireChannelAdmin(id, req.auth!.sub);
    const followers = await q(
      `SELECT date_trunc('day', followed_at)::date AS day, count(*)::int AS n FROM channel_followers WHERE channel_id=$1 AND followed_at > now() - interval '30 days' GROUP BY 1 ORDER BY 1`,
      [id],
    );
    const posts = await q(
      `SELECT id, text, type, views, shares, created_at AS "createdAt",
              (SELECT count(*) FROM channel_post_reactions r WHERE r.post_id=p.id)::int AS reactions
         FROM channel_posts p WHERE channel_id=$1 AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 30`,
      [id],
    );
    const c = await one(`SELECT follower_count FROM channels WHERE id=$1`, [id]);
    return { followerCount: c.follower_count, newFollowers: followers, posts };
  });

  app.post('/channels/:id/verification', { config: { summary: 'Request verification badge (reviewed by moderators)' } }, async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    if ((await channelRole(id, req.auth!.sub)) !== 'owner') throw forbidden('owner_only');
    const body = parse(
      z.object({ legalName: z.string().min(2).max(200), website: z.string().url().optional(), contactEmail: z.string().email().optional(), evidence: z.string().max(4000).default('') }),
      req.body,
    );
    if (await one(`SELECT 1 FROM verification_requests WHERE target_id=$1 AND status='pending'`, [id])) throw conflict('already_pending', 'Antrag läuft bereits');
    await q(
      `INSERT INTO verification_requests (target_type, target_id, submitted_by, legal_name, website, contact_email, evidence) VALUES ('channel',$1,$2,$3,$4,$5,$6)`,
      [id, req.auth!.sub, body.legalName, body.website ?? null, body.contactEmail ?? null, body.evidence],
    );
    return { ok: true };
  });
}
