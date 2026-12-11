import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { one, q, tx, type Queryable } from '../db.js';
import { requireAuth } from '../lib/auth.js';
import { badRequest, conflict, forbidden, name, notFound, parse, tooMany, uuid } from '../lib/http.js';
import { profilesFor } from '../lib/privacy.js';
import { rateLimited } from '../lib/redis.js';
import { roleLevel, spaceAccess, spaceRoles, type SpaceChannel, type SpaceNotifications, type SpaceRole } from '../lib/spaceAccess.js';
import { toUser } from '../realtime/io.js';
import { closeSpaceVoice, spaceVoiceRoster } from './calls.js';

const colors = z.enum(['mint', 'violet', 'amber', 'blue', 'rose']);
const settings = z.object({
  name: name(60),
  description: z.string().trim().max(280).default(''),
  color: colors.default('mint'),
  discoverable: z.boolean().default(false),
  filteredWords: z.array(z.string().trim().min(2).max(40)).max(25).default([]),
});
const channelSchema = z.object({
  name: name(36),
  topic: z.string().trim().max(160).default(''),
  category: name(32).default('Textkanäle'),
  kind: z.enum(['text', 'announcement', 'forum', 'voice']).default('text'),
  staffOnly: z.boolean().default(false),
});
const inviteSchema = z.object({ code: z.string().regex(/^[a-f0-9]{32}$/) });
const spaceParam = z.object({ spaceId: uuid });
const editChannelParam = spaceParam.extend({ channelId: uuid });
const memberParam = spaceParam.extend({ userId: uuid });

interface SpaceRow {
  id: string;
  name: string;
  description: string;
  color: z.infer<typeof colors>;
  discoverable: boolean;
  role?: SpaceRole;
  notifications?: SpaceNotifications;
  invite_code: string;
  filtered_words: string[];
  member_count?: number;
  unread?: number;
}

const summary = (s: SpaceRow) => ({
  id: s.id, name: s.name, description: s.description, color: s.color, discoverable: s.discoverable,
  memberCount: s.member_count ?? 0, unread: s.unread ?? 0, role: s.role ?? null,
});

async function spaceUpdate(spaceId: string, extraUsers: string[] = []) {
  const members = await q<{ user_id: string }>(`SELECT user_id FROM space_members WHERE space_id=$1`, [spaceId]);
  toUser([...new Set([...extraUsers, ...members.map((m) => m.user_id)])], 'space:update', { spaceId });
}

async function lockSpace(spaceId: string, client: Queryable) {
  const s = await one<SpaceRow>(`SELECT * FROM spaces WHERE id=$1 FOR UPDATE`, [spaceId], client);
  if (!s) throw notFound('space', 'Server nicht gefunden.');
  return s;
}

async function joinSpace(spaceId: string, userId: string, client: Queryable) {
  if (await one(`SELECT 1 FROM space_bans WHERE space_id=$1 AND user_id=$2`, [spaceId, userId], client)) {
    throw forbidden('space_banned', 'Der Zugriff auf diesen Server wurde gesperrt.');
  }
  if (await one(`SELECT 1 FROM space_members WHERE space_id=$1 AND user_id=$2`, [spaceId, userId], client)) return;
  const count = await one<{ n: number }>(`SELECT count(*)::int AS n FROM space_members WHERE space_id=$1`, [spaceId], client);
  if (count!.n >= 250) throw conflict('space_full', 'Dieser Server ist voll.');
  await q(`INSERT INTO space_members (space_id, user_id) VALUES ($1,$2)`, [spaceId, userId], client);
  await q(
    `INSERT INTO space_reads (channel_id,user_id,seq)
     SELECT ch.id,$2,coalesce(max(m.seq),0) FROM space_channels ch LEFT JOIN space_messages m ON m.channel_id=ch.id
      WHERE ch.space_id=$1 GROUP BY ch.id`, [spaceId, userId], client,
  );
}

async function memberList(ids: { user_id: string; role: SpaceRole }[], viewer: string) {
  const profiles = await profilesFor(viewer, ids.map((m) => m.user_id), { withOnline: true });
  return ids.map(({ user_id, role }) => {
    const p = profiles.get(user_id);
    return {
      id: user_id, role, name: p?.displayName || 'Verda-Mitglied', username: p?.username ?? null,
      avatar: p?.avatarThumbUrl ?? p?.avatarUrl ?? null, online: !!p?.online,
    };
  });
}

export default async function spacesRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireAuth);

  app.get('/spaces', async (req) => {
    const me = req.auth!.sub;
    const rows = await q<SpaceRow>(
      `SELECT s.*, sm.role, sm.notifications,
         (SELECT count(*)::int FROM space_members m WHERE m.space_id=s.id) AS member_count,
         (SELECT count(*)::int FROM space_channels ch
           LEFT JOIN space_reads r ON r.channel_id=ch.id AND r.user_id=$1
           WHERE ch.space_id=s.id AND (NOT ch.staff_only OR sm.role <> 'member')
             AND EXISTS (SELECT 1 FROM space_messages msg WHERE msg.channel_id=ch.id AND msg.deleted_at IS NULL
               AND msg.author_id IS DISTINCT FROM $1 AND msg.seq > coalesce(r.seq,0))) AS unread
       FROM spaces s JOIN space_members sm ON sm.space_id=s.id AND sm.user_id=$1 ORDER BY sm.joined_at, s.id`, [me],
    );
    return rows.map(summary);
  });

  app.get('/spaces/discover', async (req) => {
    const { term } = parse(z.object({ term: z.string().trim().max(60).default('') }), req.query);
    const rows = await q<SpaceRow>(
      `SELECT s.*, sm.role, (SELECT count(*)::int FROM space_members m WHERE m.space_id=s.id) AS member_count
       FROM spaces s LEFT JOIN space_members sm ON sm.space_id=s.id AND sm.user_id=$1
       WHERE s.discoverable AND strpos(lower(s.name || ' ' || s.description),lower($2)) > 0
         AND NOT EXISTS (SELECT 1 FROM space_bans b WHERE b.space_id=s.id AND b.user_id=$1)
       ORDER BY member_count DESC, s.created_at DESC LIMIT 50`, [req.auth!.sub, term],
    );
    return rows.map(summary);
  });

  app.post('/spaces', async (req, reply) => {
    const body = parse(settings, req.body);
    const me = req.auth!.sub;
    if (await rateLimited(`space:create:${me}`, 12, 86400)) throw tooMany();
    const result = await tx(async (client) => {
      const row = (await one<SpaceRow>(
        `INSERT INTO spaces (name,description,color,discoverable,filtered_words) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
        [body.name, body.description, body.color, body.discoverable, body.filteredWords], client,
      ))!;
      await q(`INSERT INTO space_members (space_id,user_id,role) VALUES ($1,$2,'owner')`, [row.id, me], client);
      const channels = await q<{ id: string; name: string }>(
        `INSERT INTO space_channels (space_id,name,topic,category,kind,position) VALUES
          ($1,'allgemein','Der Treffpunkt für alle','Textkanäle','text',0),
          ($1,'ankündigungen','Neuigkeiten aus dem Server','Textkanäle','announcement',1),
          ($1,'ideen','Neue Themen und Vorschläge','Foren','forum',2),
          ($1,'Lounge','Platz für Gespräche','Sprachkanäle','voice',3) RETURNING id,name`,
        [row.id], client,
      );
      return { id: row.id, channelId: channels.find((ch) => ch.name === 'allgemein')!.id };
    });
    toUser(me, 'space:update', { spaceId: result.id });
    return reply.code(201).send(result);
  });

  app.get('/spaces/:spaceId', async (req) => {
    const { spaceId } = parse(spaceParam, req.params);
    const me = req.auth!.sub;
    const { role, notifications } = await spaceAccess(spaceId, me);
    const [s, channels, members, bans] = await Promise.all([
      one<SpaceRow>(`SELECT * FROM spaces WHERE id=$1`, [spaceId]),
      q<SpaceChannel & { unread: boolean }>(
        `SELECT ch.*, EXISTS(SELECT 1 FROM space_messages m WHERE m.channel_id=ch.id AND m.deleted_at IS NULL
           AND m.author_id IS DISTINCT FROM $2 AND m.seq > coalesce(r.seq,0)) AS unread
         FROM space_channels ch LEFT JOIN space_reads r ON r.channel_id=ch.id AND r.user_id=$2
         WHERE ch.space_id=$1 AND (NOT ch.staff_only OR $3 <> 'member') ORDER BY ch.position,ch.created_at`, [spaceId, me, role],
      ),
      q<{ user_id: string; role: SpaceRole }>(
        `SELECT user_id,role FROM space_members WHERE space_id=$1 ORDER BY joined_at`, [spaceId],
      ),
      roleLevel(role) >= roleLevel('moderator') ? q<{ id: string; name: string }>(
        `SELECT u.id, u.display_name AS name FROM space_bans b JOIN users u ON u.id=b.user_id WHERE b.space_id=$1 ORDER BY b.created_at DESC LIMIT 250`, [spaceId],
      ) : Promise.resolve([]),
    ]);
    if (!s) throw notFound('space');
    const [profiles, voice] = await Promise.all([
      memberList(members, me),
      spaceVoiceRoster(channels.filter((ch) => ch.kind === 'voice').map((ch) => ch.id)),
    ]);
    return {
      ...summary({ ...s, role, member_count: members.length }),
      notifications,
      inviteCode: roleLevel(role) >= roleLevel('moderator') ? s.invite_code : null,
      filteredWords: roleLevel(role) >= roleLevel('admin') ? s.filtered_words : [],
      bans,
      members: profiles,
      channels: channels.map((ch) => ({
        id: ch.id, name: ch.name, topic: ch.topic, category: ch.category, kind: ch.kind, staffOnly: ch.staff_only,
        position: ch.position, unread: ch.unread, voice: voice[ch.id] ?? [],
      })),
    };
  });

  app.patch('/spaces/:spaceId', async (req) => {
    const { spaceId } = parse(spaceParam, req.params);
    const body = parse(settings, req.body);
    await tx(async (client) => {
      await lockSpace(spaceId, client);
      await spaceAccess(spaceId, req.auth!.sub, 'admin', client);
      await q(
        `UPDATE spaces SET name=$2,description=$3,color=$4,discoverable=$5,filtered_words=$6 WHERE id=$1`,
        [spaceId, body.name, body.description, body.color, body.discoverable, body.filteredWords], client,
      );
    });
    await spaceUpdate(spaceId);
    return { ok: true };
  });

  app.delete('/spaces/:spaceId', async (req) => {
    const { spaceId } = parse(spaceParam, req.params);
    const { memberIds, voiceIds } = await tx(async (client) => {
      await lockSpace(spaceId, client);
      await spaceAccess(spaceId, req.auth!.sub, 'owner', client);
      const members = await q<{ user_id: string }>(`SELECT user_id FROM space_members WHERE space_id=$1`, [spaceId], client);
      const calls = await q<{ id: string }>(`SELECT c.id FROM calls c JOIN space_channels ch ON ch.id=c.space_channel_id WHERE ch.space_id=$1 AND c.status='active'`, [spaceId], client);
      await q(`DELETE FROM spaces WHERE id=$1`, [spaceId], client);
      return { memberIds: members.map((m) => m.user_id), voiceIds: calls.map((c) => c.id) };
    });
    await closeSpaceVoice(voiceIds);
    await spaceUpdate(spaceId, memberIds);
    return { ok: true };
  });

  app.post('/spaces/:spaceId/join', async (req) => {
    const { spaceId } = parse(spaceParam, req.params);
    const me = req.auth!.sub;
    if (await rateLimited(`space:join:${me}`, 30, 600)) throw tooMany();
    await tx(async (client) => {
      const s = await lockSpace(spaceId, client);
      if (!s.discoverable) throw notFound('space', 'Dieser Server ist nur per Einladung erreichbar.');
      await joinSpace(spaceId, me, client);
    });
    await spaceUpdate(spaceId);
    return { id: spaceId };
  });

  app.get('/spaces/invites/:code', async (req) => {
    const { code } = parse(inviteSchema, req.params);
    const s = await one<SpaceRow>(
      `SELECT s.*, (SELECT count(*)::int FROM space_members m WHERE m.space_id=s.id) AS member_count
       FROM spaces s WHERE s.invite_code=$1 AND NOT EXISTS (SELECT 1 FROM space_bans b WHERE b.space_id=s.id AND b.user_id=$2)`,
      [code, req.auth!.sub],
    );
    if (!s) throw notFound('space_invite', 'Die Einladung ist ungültig oder wurde zurückgesetzt.');
    return summary(s);
  });

  app.post('/spaces/invites/:code', async (req) => {
    const { code } = parse(inviteSchema, req.params);
    const me = req.auth!.sub;
    if (await rateLimited(`space:join:${me}`, 30, 600)) throw tooMany();
    const spaceId = await tx(async (client) => {
      const s = await one<{ id: string }>(`SELECT id FROM spaces WHERE invite_code=$1 FOR UPDATE`, [code], client);
      if (!s) throw notFound('space_invite', 'Die Einladung ist ungültig oder wurde zurückgesetzt.');
      await joinSpace(s.id, me, client);
      return s.id;
    });
    await spaceUpdate(spaceId);
    return { id: spaceId };
  });

  app.post('/spaces/:spaceId/invite', async (req) => {
    const { spaceId } = parse(spaceParam, req.params);
    await tx(async (client) => {
      await lockSpace(spaceId, client);
      await spaceAccess(spaceId, req.auth!.sub, 'admin', client);
      await q(`UPDATE spaces SET invite_code=$2 WHERE id=$1`, [spaceId, randomBytes(16).toString('hex')], client);
    });
    await spaceUpdate(spaceId);
    return { ok: true };
  });

  app.patch('/spaces/:spaceId/notifications', async (req) => {
    const { spaceId } = parse(spaceParam, req.params);
    const { mode } = parse(z.object({ mode: z.enum(['all','mentions','muted']) }), req.body);
    const me = req.auth!.sub;
    const changed = await one(`UPDATE space_members SET notifications=$3 WHERE space_id=$1 AND user_id=$2 RETURNING user_id`, [spaceId, me, mode]);
    if (!changed) throw notFound('space');
    toUser(me, 'space:update', { spaceId });
    return { ok: true };
  });

  app.post('/spaces/:spaceId/channels', async (req, reply) => {
    const { spaceId } = parse(spaceParam, req.params);
    const body = parse(channelSchema, req.body);
    const id = await tx(async (client) => {
      await lockSpace(spaceId, client);
      await spaceAccess(spaceId, req.auth!.sub, 'admin', client);
      const row = await one<{ n: number; pos: number }>(
        `SELECT count(*)::int AS n,coalesce(max(position),0) AS pos FROM space_channels WHERE space_id=$1`, [spaceId], client,
      );
      if (row!.n >= 60) throw conflict('channel_limit', 'Dieser Server hat bereits 60 Kanäle.');
      const ch = await one<{ id: string }>(
        `INSERT INTO space_channels (space_id,name,topic,category,kind,staff_only,position)
         VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (space_id,name) DO NOTHING RETURNING id`,
        [spaceId, body.name, body.topic, body.category, body.kind, body.staffOnly, row!.pos + 1], client,
      );
      if (!ch) throw conflict('channel_name', 'Der Kanalname ist schon vergeben.');
      return ch.id;
    });
    await spaceUpdate(spaceId);
    return reply.code(201).send({ id });
  });

  app.patch('/spaces/:spaceId/channels/:channelId', async (req) => {
    const { spaceId, channelId } = parse(editChannelParam, req.params);
    const body = parse(channelSchema.omit({ kind: true }), req.body);
    const callIds = await tx(async (client) => {
      await lockSpace(spaceId, client);
      await spaceAccess(spaceId, req.auth!.sub, 'admin', client);
      const ch = await one<SpaceChannel>(`SELECT * FROM space_channels WHERE id=$1 AND space_id=$2 FOR UPDATE`, [channelId, spaceId], client);
      if (!ch) throw notFound('space_channel');
      if (await one(`SELECT 1 FROM space_channels WHERE space_id=$1 AND name=$2 AND id <> $3`, [spaceId, body.name, channelId], client)) {
        throw conflict('channel_name', 'Der Kanalname ist schon vergeben.');
      }
      await q(
        `UPDATE space_channels SET name=$2,topic=$3,category=$4,staff_only=$5 WHERE id=$1`,
        [channelId, body.name, body.topic, body.category, body.staffOnly], client,
      );
      if (!body.staffOnly || ch.staff_only) return [];
      await q(
        `DELETE FROM space_notifications n USING space_messages m, space_members sm
          WHERE n.message_id=m.id AND m.channel_id=$1 AND sm.space_id=n.space_id AND sm.user_id=n.user_id AND sm.role='member'`, [channelId], client,
      );
      return (await q<{ id: string }>(`SELECT id FROM calls WHERE space_channel_id=$1 AND status='active'`, [channelId], client)).map((r) => r.id);
    });
    await closeSpaceVoice(callIds, { staffOnly: true });
    await spaceUpdate(spaceId);
    return { ok: true };
  });

  app.delete('/spaces/:spaceId/channels/:channelId', async (req) => {
    const { spaceId, channelId } = parse(editChannelParam, req.params);
    const callIds = await tx(async (client) => {
      await lockSpace(spaceId, client);
      await spaceAccess(spaceId, req.auth!.sub, 'admin', client);
      const calls = await q<{ id: string }>(`SELECT c.id FROM calls c JOIN space_channels ch ON ch.id=c.space_channel_id WHERE ch.space_id=$1 AND ch.id=$2 AND c.status='active'`, [spaceId, channelId], client);
      await q(`DELETE FROM space_channels WHERE space_id=$1 AND id=$2`, [spaceId, channelId], client);
      return calls.map((r) => r.id);
    });
    await closeSpaceVoice(callIds);
    await spaceUpdate(spaceId);
    return { ok: true };
  });

  app.patch('/spaces/:spaceId/members/:userId', async (req) => {
    const { spaceId, userId } = parse(memberParam, req.params);
    const { role } = parse(z.object({ role: z.enum(spaceRoles) }), req.body);
    const me = req.auth!.sub;
    const callIds = await tx(async (client) => {
      await lockSpace(spaceId, client);
      const actor = await spaceAccess(spaceId, me, 'admin', client);
      const target = await spaceAccess(spaceId, userId, 'member', client);
      if (me === userId || roleLevel(target.role) >= roleLevel(actor.role)) throw forbidden('space_role');
      if (role === 'owner') {
        if (actor.role !== 'owner') throw forbidden('space_role');
        await q(`UPDATE space_members SET role='admin' WHERE space_id=$1 AND user_id=$2`, [spaceId, me], client);
      } else if (roleLevel(role) >= roleLevel(actor.role)) throw forbidden('space_role');
      await q(`UPDATE space_members SET role=$3 WHERE space_id=$1 AND user_id=$2`, [spaceId, userId, role], client);
      if (role !== 'member') return [];
      await q(
        `DELETE FROM space_notifications n USING space_messages m, space_channels ch
         WHERE n.message_id=m.id AND m.channel_id=ch.id AND n.space_id=$1 AND n.user_id=$2 AND ch.staff_only`, [spaceId, userId], client,
      );
      return (await q<{ id: string }>(
        `SELECT c.id FROM calls c JOIN space_channels ch ON ch.id=c.space_channel_id WHERE ch.space_id=$1 AND ch.staff_only AND c.status='active'`, [spaceId], client,
      )).map((r) => r.id);
    });
    await closeSpaceVoice(callIds, { userId });
    await spaceUpdate(spaceId);
    return { ok: true };
  });

  app.delete('/spaces/:spaceId/members/:userId', async (req) => {
    const { spaceId, userId } = parse(memberParam, req.params);
    const { ban } = parse(z.object({ ban: z.enum(['true','false']).default('false') }), req.query);
    const me = req.auth!.sub;
    const callIds = await tx(async (client) => {
      await lockSpace(spaceId, client);
      const actor = await spaceAccess(spaceId, me, me === userId ? 'member' : 'moderator', client);
      const target = await spaceAccess(spaceId, userId, 'member', client);
      if ((me !== userId && roleLevel(actor.role) <= roleLevel(target.role)) || target.role === 'owner' || (me === userId && ban === 'true')) {
        throw forbidden('space_role', 'Der Eigentümer muss den Server zuerst übertragen oder löschen.');
      }
      if (ban === 'true') await q(`INSERT INTO space_bans (space_id,user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [spaceId, userId], client);
      await q(`DELETE FROM space_members WHERE space_id=$1 AND user_id=$2`, [spaceId, userId], client);
      await q(`DELETE FROM space_reads r USING space_channels ch WHERE r.channel_id=ch.id AND ch.space_id=$1 AND r.user_id=$2`, [spaceId, userId], client);
      return (await q<{ id: string }>(
        `SELECT c.id FROM calls c JOIN space_channels ch ON ch.id=c.space_channel_id WHERE ch.space_id=$1 AND c.status='active'`, [spaceId], client,
      )).map((r) => r.id);
    });
    await closeSpaceVoice(callIds, { userId });
    await spaceUpdate(spaceId, [userId]);
    return { ok: true };
  });

  app.delete('/spaces/:spaceId/bans/:userId', async (req) => {
    const { spaceId, userId } = parse(memberParam, req.params);
    await tx(async (client) => {
      await lockSpace(spaceId, client);
      await spaceAccess(spaceId, req.auth!.sub, 'moderator', client);
      await q(`DELETE FROM space_bans WHERE space_id=$1 AND user_id=$2`, [spaceId, userId], client);
    });
    await spaceUpdate(spaceId);
    return { ok: true };
  });
}
