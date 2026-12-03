/**
 * Communities: an umbrella over several groups plus an announcement group in which only admins
 * post. Group messages inside a community are E2EE group chats like any other group.
 * Community members only see the admins and the member count (not every member's profile).
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { randomBytes } from 'node:crypto';
import { config } from '../config.js';
import { one, q, tx } from '../db.js';
import { badRequest, forbidden, notFound, parse, tooMany } from '../lib/http.js';
import { requireAuth } from '../lib/auth.js';
import { canAddToGroup, profilesFor } from '../lib/privacy.js';
import { rateLimited } from '../lib/redis.js';
import { toUser } from '../realtime/io.js';
import { activeMemberIds, postSystemMessage } from './messages.js';
import { chatSummary } from './chats.js';
import { deleteMedia, mediaIdFromUrl, readUpload, storePublicImage } from './media.js';
import { requireFeature } from '../lib/features.js';

const MAX_GROUPS = 100;
const ANNOUNCEMENT_SETTINGS = { onlyAdminsSend: true, onlyAdminsEditInfo: true, approveNewMembers: false, mentionAll: 'admins', membersCanInvite: false };

async function communityRole(communityId: string, userId: string) {
  return (await one(`SELECT role FROM community_members WHERE community_id=$1 AND user_id=$2`, [communityId, userId]))?.role as
    | 'member'
    | 'admin'
    | 'owner'
    | undefined;
}
async function requireMember(communityId: string, userId: string) {
  const r = await communityRole(communityId, userId);
  if (!r) throw notFound('community_not_found');
  return r;
}
async function requireAdmin(communityId: string, userId: string) {
  const r = await requireMember(communityId, userId);
  if (r === 'member') throw forbidden('community_admin_only');
  return r;
}

/** Add users to a chat (idempotent), announce it and notify members. */
async function addToChat(chatId: string, actorId: string | null, userIds: string[], role: 'member' | 'admin' | 'owner' = 'member') {
  const added: string[] = [];
  for (const uid of userIds) {
    const r = await one(
      `INSERT INTO chat_members (chat_id, user_id, added_by, role) VALUES ($1,$2,$3,$4)
       ON CONFLICT (chat_id,user_id) DO UPDATE SET left_at=NULL, joined_at=now(), role=$4, added_by=$3
         WHERE chat_members.left_at IS NOT NULL
       RETURNING user_id`,
      [chatId, uid, actorId, role],
    );
    if (r) added.push(uid);
  }
  if (added.length) {
    await postSystemMessage(chatId, actorId, { type: 'members_added', userIds: added });
    toUser(await activeMemberIds(chatId), 'chat:update', { chatId, membersChanged: true, added });
  }
  return added;
}

async function removeFromChat(chatId: string, actorId: string | null, userId: string, type: 'member_removed' | 'member_left') {
  const before = await activeMemberIds(chatId);
  if (!before.includes(userId)) return;
  await q(`UPDATE chat_members SET left_at=now(), role='member' WHERE chat_id=$1 AND user_id=$2`, [chatId, userId]);
  // keep at least one admin
  const admins = await one(`SELECT 1 FROM chat_members WHERE chat_id=$1 AND left_at IS NULL AND role IN ('admin','owner')`, [chatId]);
  if (!admins)
    await q(
      `UPDATE chat_members SET role='owner' WHERE chat_id=$1 AND user_id=(SELECT user_id FROM chat_members WHERE chat_id=$1 AND left_at IS NULL ORDER BY joined_at LIMIT 1)`,
      [chatId],
    );
  await postSystemMessage(chatId, actorId, { type, userId });
  toUser(before, 'chat:update', { chatId, membersChanged: true, removed: [userId] });
}

async function communityOut(id: string, userId: string) {
  const c = await one(
    `SELECT c.*, (SELECT count(*) FROM community_members m WHERE m.community_id=c.id)::int AS member_count,
            (SELECT role FROM community_members m WHERE m.community_id=c.id AND m.user_id=$2) AS my_role
       FROM communities c WHERE c.id=$1`,
    [id, userId],
  );
  if (!c) throw notFound('community_not_found');
  const groups = await q(
    `SELECT ch.id, ch.name, ch.description, ch.avatar_url, ch.is_announcement, ch.settings, ch.last_message_at,
            (SELECT count(*) FROM chat_members m WHERE m.chat_id=ch.id AND m.left_at IS NULL)::int AS member_count,
            EXISTS (SELECT 1 FROM chat_members m WHERE m.chat_id=ch.id AND m.user_id=$2 AND m.left_at IS NULL) AS joined,
            EXISTS (SELECT 1 FROM chat_join_requests r WHERE r.chat_id=ch.id AND r.user_id=$2 AND r.status='pending') AS requested
       FROM chats ch WHERE ch.community_id=$1 ORDER BY ch.is_announcement DESC, ch.last_message_at DESC NULLS LAST`,
    [id, userId],
  );
  const admins = await q(`SELECT user_id, role FROM community_members WHERE community_id=$1 AND role IN ('admin','owner')`, [id]);
  const profiles = await profilesFor(userId, admins.map((a) => a.user_id));
  return {
    id: c.id,
    name: c.name,
    description: c.description,
    avatarUrl: c.avatar_url,
    settings: c.settings,
    memberCount: c.member_count,
    role: c.my_role,
    announcementChatId: c.announcement_chat_id,
    inviteLink: c.my_role && c.my_role !== 'member' ? `${config.publicUrl}/community/${c.invite_code}` : null,
    createdAt: c.created_at,
    admins: admins.map((a) => ({ userId: a.user_id, role: a.role, profile: profiles.get(a.user_id) })),
    groups: groups.map((g) => ({
      chatId: g.id,
      name: g.name,
      description: g.description,
      avatarUrl: g.avatar_url,
      isAnnouncement: g.is_announcement,
      memberCount: g.member_count,
      joined: g.joined,
      requested: g.requested,
      requiresApproval: !!g.settings?.approveNewMembers,
      lastMessageAt: g.last_message_at,
    })),
  };
}

export default async function communityRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireAuth);

  app.get('/communities', { config: { summary: 'My communities' } }, async (req) => {
    const rows = await q(`SELECT community_id FROM community_members WHERE user_id=$1 ORDER BY joined_at DESC`, [req.auth!.sub]);
    return Promise.all(rows.map((r) => communityOut(r.community_id, req.auth!.sub)));
  });

  app.post('/communities', { config: { summary: 'Create a community (creates the announcement group)' } }, async (req) => {
    const me = req.auth!.sub;
    await requireFeature('communities', me);
    const body = parse(
      z.object({
        name: z.string().trim().min(1).max(100),
        description: z.string().max(2000).default(''),
        groupIds: z.array(z.string().uuid()).max(MAX_GROUPS).default([]),
        membersCanSuggestGroups: z.boolean().default(true),
      }),
      req.body,
    );
    if (await rateLimited(`community:${me}`, 10, 86400)) throw tooMany();
    // only groups where I am admin and that are not part of another community may be linked
    const linkable = body.groupIds.length
      ? (
          await q(
            `SELECT c.id FROM chats c JOIN chat_members m ON m.chat_id=c.id AND m.user_id=$1 AND m.left_at IS NULL AND m.role IN ('admin','owner')
              WHERE c.id = ANY($2::uuid[]) AND c.type='group' AND c.community_id IS NULL AND NOT c.is_announcement`,
            [me, body.groupIds],
          )
        ).map((r) => r.id)
      : [];
    const { communityId, announcementId } = await tx(async (cl) => {
      const c = await cl.query(`INSERT INTO communities (name, description, created_by, settings) VALUES ($1,$2,$3,$4) RETURNING id`, [
        body.name,
        body.description,
        me,
        { membersCanSuggestGroups: body.membersCanSuggestGroups },
      ]);
      const communityId = c.rows[0].id;
      const a = await cl.query(
        `INSERT INTO chats (type, name, description, created_by, community_id, is_announcement, settings, invite_code)
         VALUES ('group',$1,$2,$3,$4,true,$5,$6) RETURNING id`,
        [body.name, 'Ankündigungen', me, communityId, ANNOUNCEMENT_SETTINGS, randomBytes(9).toString('base64url')],
      );
      const announcementId = a.rows[0].id;
      await cl.query(`UPDATE communities SET announcement_chat_id=$2 WHERE id=$1`, [communityId, announcementId]);
      await cl.query(`INSERT INTO community_members (community_id, user_id, role) VALUES ($1,$2,'owner')`, [communityId, me]);
      await cl.query(`INSERT INTO chat_members (chat_id, user_id, role) VALUES ($1,$2,'owner')`, [announcementId, me]);
      if (linkable.length) await cl.query(`UPDATE chats SET community_id=$1 WHERE id = ANY($2::uuid[])`, [communityId, linkable]);
      return { communityId, announcementId };
    });
    await postSystemMessage(announcementId, me, { type: 'community_created', name: body.name });
    // members of linked groups become community members and join the announcement group
    if (linkable.length) {
      const members = (await q(`SELECT DISTINCT user_id FROM chat_members WHERE chat_id = ANY($1::uuid[]) AND left_at IS NULL AND user_id<>$2`, [linkable, me])).map(
        (r) => r.user_id,
      );
      for (const uid of members) await q(`INSERT INTO community_members (community_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [communityId, uid]);
      await addToChat(announcementId, me, members);
      for (const g of linkable) {
        await postSystemMessage(g, me, { type: 'group_linked_to_community', communityId, name: body.name });
        toUser(await activeMemberIds(g), 'chat:update', { chatId: g });
      }
    }
    toUser(me, 'chat:update', { chatId: announcementId, created: true });
    return communityOut(communityId, me);
  });

  app.get('/communities/:id', async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    await requireMember(id, req.auth!.sub);
    return communityOut(id, req.auth!.sub);
  });

  app.patch('/communities/:id', async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    await requireAdmin(id, req.auth!.sub);
    const body = parse(
      z.object({ name: z.string().trim().min(1).max(100).optional(), description: z.string().max(2000).optional(), membersCanSuggestGroups: z.boolean().optional() }),
      req.body,
    );
    await q(
      `UPDATE communities SET name=coalesce($2,name), description=coalesce($3,description),
              settings = CASE WHEN $4::boolean IS NULL THEN settings ELSE settings || jsonb_build_object('membersCanSuggestGroups',$4::boolean) END WHERE id=$1`,
      [id, body.name ?? null, body.description ?? null, body.membersCanSuggestGroups ?? null],
    );
    if (body.name) await q(`UPDATE chats SET name=$2 WHERE community_id=$1 AND is_announcement`, [id, body.name]);
    const members = (await q(`SELECT user_id FROM community_members WHERE community_id=$1`, [id])).map((r) => r.user_id);
    toUser(members, 'community:update', { communityId: id });
    return communityOut(id, req.auth!.sub);
  });

  app.post('/communities/:id/avatar', async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    await requireAdmin(id, req.auth!.sub);
    const file = await readUpload(req);
    const img = await storePublicImage(req.auth!.sub, await file.toBuffer(), { max: 640, thumb: 128 });
    const old = await one(`SELECT avatar_url FROM communities WHERE id=$1`, [id]);
    await q(`UPDATE communities SET avatar_url=$2 WHERE id=$1`, [id, img.url]);
    await q(`UPDATE chats SET avatar_url=$2 WHERE community_id=$1 AND is_announcement`, [id, img.url]);
    const oldId = mediaIdFromUrl(old?.avatar_url);
    if (oldId) await deleteMedia(oldId);
    return { avatarUrl: img.url };
  });

  app.delete('/communities/:id', { config: { summary: 'Deactivate community (groups are unlinked and remain)' } }, async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    if ((await requireMember(id, req.auth!.sub)) !== 'owner') throw forbidden('owner_only');
    const c = await one(`SELECT announcement_chat_id FROM communities WHERE id=$1`, [id]);
    const members = (await q(`SELECT user_id FROM community_members WHERE community_id=$1`, [id])).map((r) => r.user_id);
    if (c?.announcement_chat_id) {
      await postSystemMessage(c.announcement_chat_id, req.auth!.sub, { type: 'community_deactivated' });
      await q(`UPDATE chats SET is_announcement=false WHERE id=$1`, [c.announcement_chat_id]);
    }
    await q(`DELETE FROM communities WHERE id=$1`, [id]);
    toUser(members, 'community:update', { communityId: id, deleted: true });
    return { ok: true };
  });

  /* ───── Groups ───── */
  app.post('/communities/:id/groups', { config: { summary: 'Link existing groups (community admin + group admin)' } }, async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    const { chatIds } = parse(z.object({ chatIds: z.array(z.string().uuid()).min(1).max(20) }), req.body);
    const me = req.auth!.sub;
    await requireAdmin(id, me);
    const n = (await one(`SELECT count(*)::int AS n FROM chats WHERE community_id=$1`, [id])).n;
    if (n + chatIds.length > MAX_GROUPS + 1) throw badRequest('too_many_groups', `Maximal ${MAX_GROUPS} Gruppen`);
    const ok = (
      await q(
        `UPDATE chats c SET community_id=$1 FROM chat_members m
          WHERE c.id = ANY($2::uuid[]) AND c.type='group' AND c.community_id IS NULL AND NOT c.is_announcement
            AND m.chat_id=c.id AND m.user_id=$3 AND m.left_at IS NULL AND m.role IN ('admin','owner')
         RETURNING c.id`,
        [id, chatIds, me],
      )
    ).map((r) => r.id);
    const comm = await one(`SELECT name, announcement_chat_id FROM communities WHERE id=$1`, [id]);
    for (const g of ok) {
      const members = await activeMemberIds(g);
      for (const uid of members) await q(`INSERT INTO community_members (community_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [id, uid]);
      if (comm.announcement_chat_id) await addToChat(comm.announcement_chat_id, me, members);
      await postSystemMessage(g, me, { type: 'group_linked_to_community', communityId: id, name: comm.name });
      toUser(members, 'chat:update', { chatId: g });
    }
    return { linked: ok };
  });

  app.delete('/communities/:id/groups/:chatId', async (req) => {
    const { id, chatId } = parse(z.object({ id: z.string().uuid(), chatId: z.string().uuid() }), req.params);
    await requireAdmin(id, req.auth!.sub);
    const r = await one(`UPDATE chats SET community_id=NULL WHERE id=$1 AND community_id=$2 AND NOT is_announcement RETURNING id`, [chatId, id]);
    if (!r) throw notFound();
    await postSystemMessage(chatId, req.auth!.sub, { type: 'group_unlinked_from_community', communityId: id });
    toUser(await activeMemberIds(chatId), 'chat:update', { chatId });
    return { ok: true };
  });

  app.post('/communities/:id/groups/:chatId/join', { config: { summary: 'Join a group of the community (or request to join)' } }, async (req) => {
    const { id, chatId } = parse(z.object({ id: z.string().uuid(), chatId: z.string().uuid() }), req.params);
    const me = req.auth!.sub;
    await requireMember(id, me);
    const c = await one(`SELECT id, settings, max_members FROM chats WHERE id=$1 AND community_id=$2 AND NOT is_announcement`, [chatId, id]);
    if (!c) throw notFound();
    if ((await activeMemberIds(chatId)).length >= c.max_members) throw badRequest('group_full', 'Gruppe ist voll');
    if (c.settings?.approveNewMembers) {
      await q(
        `INSERT INTO chat_join_requests (chat_id, user_id) VALUES ($1,$2) ON CONFLICT (chat_id,user_id) DO UPDATE SET status='pending', created_at=now()`,
        [chatId, me],
      );
      const admins = await q(`SELECT user_id FROM chat_members WHERE chat_id=$1 AND left_at IS NULL AND role IN ('admin','owner')`, [chatId]);
      toUser(admins.map((a) => a.user_id), 'chat:update', { chatId, joinRequest: true });
      return { status: 'requested' };
    }
    await q(
      `INSERT INTO chat_members (chat_id, user_id) VALUES ($1,$2) ON CONFLICT (chat_id,user_id) DO UPDATE SET left_at=NULL, joined_at=now(), role='member'`,
      [chatId, me],
    );
    await postSystemMessage(chatId, me, { type: 'member_joined', userId: me, via: 'community' });
    toUser(await activeMemberIds(chatId), 'chat:update', { chatId, membersChanged: true, added: [me] });
    return { status: 'joined', chat: await chatSummary(me, chatId) };
  });

  /* ───── Members ───── */
  app.get('/communities/:id/members', { config: { summary: 'Members (full list for admins only)' } }, async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    const role = await requireMember(id, req.auth!.sub);
    const rows = await q(
      `SELECT user_id, role, joined_at FROM community_members WHERE community_id=$1 ${role === 'member' ? `AND role<>'member'` : ''} ORDER BY role DESC, joined_at`,
      [id],
    );
    const profiles = await profilesFor(req.auth!.sub, rows.map((r) => r.user_id));
    return rows.map((r) => ({ userId: r.user_id, role: r.role, joinedAt: r.joined_at, profile: profiles.get(r.user_id) }));
  });

  app.post('/communities/:id/members', { config: { summary: 'Add members (admins); they join the announcement group' } }, async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    const { userIds } = parse(z.object({ userIds: z.array(z.string().uuid()).min(1).max(500) }), req.body);
    const me = req.auth!.sub;
    await requireAdmin(id, me);
    const allowed: string[] = [];
    const notAdded: string[] = [];
    for (const uid of [...new Set(userIds)]) (await canAddToGroup(me, uid)) ? allowed.push(uid) : notAdded.push(uid);
    for (const uid of allowed) await q(`INSERT INTO community_members (community_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [id, uid]);
    const c = await one(`SELECT announcement_chat_id, invite_code FROM communities WHERE id=$1`, [id]);
    if (c.announcement_chat_id) await addToChat(c.announcement_chat_id, me, allowed);
    toUser(allowed, 'community:update', { communityId: id, joined: true });
    return { added: allowed, notAdded, inviteLink: notAdded.length ? `${config.publicUrl}/community/${c.invite_code}` : null };
  });

  app.delete('/communities/:id/members/:userId', { config: { summary: 'Remove a member from the community and all its groups' } }, async (req) => {
    const { id, userId } = parse(z.object({ id: z.string().uuid(), userId: z.string().uuid() }), req.params);
    const me = req.auth!.sub;
    const myRole = await requireAdmin(id, me);
    const target = await communityRole(id, userId);
    if (!target) throw notFound();
    if (target === 'owner' || (target === 'admin' && myRole !== 'owner')) throw forbidden('cannot_remove_admin');
    await q(`DELETE FROM community_members WHERE community_id=$1 AND user_id=$2`, [id, userId]);
    const chats = await q(`SELECT id FROM chats WHERE community_id=$1`, [id]);
    for (const ch of chats) await removeFromChat(ch.id, me, userId, 'member_removed');
    toUser(userId, 'community:update', { communityId: id, removed: true });
    return { ok: true };
  });

  app.post('/communities/:id/members/:userId/role', async (req) => {
    const { id, userId } = parse(z.object({ id: z.string().uuid(), userId: z.string().uuid() }), req.params);
    const { role } = parse(z.object({ role: z.enum(['admin', 'member']) }), req.body);
    await requireAdmin(id, req.auth!.sub);
    const target = await communityRole(id, userId);
    if (!target) throw notFound();
    if (target === 'owner') throw forbidden('cannot_change_owner');
    await q(`UPDATE community_members SET role=$3 WHERE community_id=$1 AND user_id=$2`, [id, userId, role]);
    // community admins are admins of the announcement group
    const c = await one(`SELECT announcement_chat_id FROM communities WHERE id=$1`, [id]);
    if (c.announcement_chat_id) {
      await q(`UPDATE chat_members SET role=$3 WHERE chat_id=$1 AND user_id=$2 AND left_at IS NULL`, [c.announcement_chat_id, userId, role]);
      toUser(await activeMemberIds(c.announcement_chat_id), 'chat:update', { chatId: c.announcement_chat_id });
    }
    toUser(userId, 'community:update', { communityId: id });
    return { ok: true };
  });

  app.post('/communities/:id/leave', { config: { summary: 'Leave the community and all its groups' } }, async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    const me = req.auth!.sub;
    const role = await requireMember(id, me);
    if (role === 'owner') {
      const next = await one(
        `SELECT user_id FROM community_members WHERE community_id=$1 AND user_id<>$2 ORDER BY (role='admin') DESC, joined_at LIMIT 1`,
        [id, me],
      );
      if (!next) throw badRequest('last_member', 'Du bist das letzte Mitglied – deaktiviere die Community stattdessen.');
      await q(`UPDATE community_members SET role='owner' WHERE community_id=$1 AND user_id=$2`, [id, next.user_id]);
    }
    await q(`DELETE FROM community_members WHERE community_id=$1 AND user_id=$2`, [id, me]);
    const chats = await q(`SELECT id FROM chats WHERE community_id=$1`, [id]);
    for (const ch of chats) await removeFromChat(ch.id, me, me, 'member_left');
    return { ok: true };
  });

  /* ───── Invite links ───── */
  app.post('/communities/:id/invite/reset', async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    await requireAdmin(id, req.auth!.sub);
    const code = randomBytes(9).toString('hex');
    await q(`UPDATE communities SET invite_code=$2 WHERE id=$1`, [id, code]);
    return { link: `${config.publicUrl}/community/${code}` };
  });

  app.get('/community-invite/:code', { config: { summary: 'Preview community from invite link' } }, async (req) => {
    const { code } = req.params as { code: string };
    const c = await one(
      `SELECT c.id, c.name, c.description, c.avatar_url, (SELECT count(*) FROM community_members m WHERE m.community_id=c.id)::int AS member_count,
              (SELECT count(*) FROM chats ch WHERE ch.community_id=c.id AND NOT ch.is_announcement)::int AS group_count
         FROM communities c WHERE c.invite_code=$1`,
      [code],
    );
    if (!c) throw notFound('invite_invalid', 'Einladungslink ungültig oder zurückgesetzt');
    return {
      communityId: c.id,
      name: c.name,
      description: c.description,
      avatarUrl: c.avatar_url,
      memberCount: c.member_count,
      groupCount: c.group_count,
      isMember: !!(await communityRole(c.id, req.auth!.sub)),
    };
  });

  app.post('/community-invite/:code/join', async (req) => {
    const { code } = req.params as { code: string };
    const me = req.auth!.sub;
    const c = await one(`SELECT id, announcement_chat_id FROM communities WHERE invite_code=$1`, [code]);
    if (!c) throw notFound('invite_invalid');
    await q(`INSERT INTO community_members (community_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [c.id, me]);
    if (c.announcement_chat_id) await addToChat(c.announcement_chat_id, null, [me]);
    return communityOut(c.id, me);
  });
}
