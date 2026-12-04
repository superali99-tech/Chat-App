import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { randomBytes } from 'node:crypto';
import { config } from '../config.js';
import { one, q, tx } from '../db.js';
import { badRequest, conflict, forbidden, notFound, parse, tooMany } from '../lib/http.js';
import { requireAuth } from '../lib/auth.js';
import { canAddToGroup, directKey, profilesFor } from '../lib/privacy.js';
import { rateLimited } from '../lib/redis.js';
import { toUser } from '../realtime/io.js';
import { activeDevices } from './keys.js';
import { activeMemberIds, batchReceipts, deleteForEveryone, membership, messageReceipts, postSystemMessage, requireActiveMember } from './messages.js';
import { deleteMedia, mediaIdFromUrl, readUpload, storePublicImage } from './media.js';
import { hasPlus, PIN_LIMIT } from '../lib/plus.js';

const id = z.object({ id: z.string().uuid() });

export async function chatSummary(userId: string, chatId: string) {
  return (await listChats(userId, chatId))[0];
}

export async function listChats(userId: string, onlyChat?: string) {
  const rows = await q(
    `SELECT c.id, c.type, c.name, c.description, c.avatar_url, c.rules, c.community_id, c.is_announcement, c.settings,
            c.disappearing_seconds, c.last_seq, c.last_message_at, c.created_at, c.created_by,
            m.role, m.last_read_seq, m.cleared_seq, m.hidden_before_seq, m.muted_until, m.archived, m.pinned_at, m.locked,
            m.is_favorite, m.marked_unread, m.wallpaper, m.theme_color, m.notify_settings, m.left_at, m.joined_at,
            (SELECT count(*) FROM messages x WHERE x.chat_id=c.id AND x.seq > greatest(m.last_read_seq, m.cleared_seq)
               AND x.sender_id IS DISTINCT FROM $1 AND x.class='content' AND x.kind <> 'system' AND x.deleted_at IS NULL)::int AS unread,
            (SELECT count(*) FROM messages x WHERE x.chat_id=c.id AND x.seq > m.last_read_seq AND $1 = ANY(x.mentions))::int AS unread_mentions,
            (SELECT count(*) FROM chat_members cm WHERE cm.chat_id=c.id AND cm.left_at IS NULL)::int AS member_count,
            CASE WHEN c.type='direct' THEN (SELECT cm.user_id FROM chat_members cm WHERE cm.chat_id=c.id AND cm.user_id<>$1 LIMIT 1) END AS peer_id,
            (SELECT json_build_object('id', x.id, 'seq', x.seq, 'senderId', x.sender_id, 'at', x.created_at, 'kind', x.kind,
                                      'system', x.system, 'deleted', x.deleted_at IS NOT NULL)
               FROM messages x WHERE x.chat_id=c.id AND x.class='content' ORDER BY x.seq DESC LIMIT 1) AS last_message,
            co.name AS community_name
       FROM chat_members m JOIN chats c ON c.id=m.chat_id LEFT JOIN communities co ON co.id=c.community_id
      WHERE m.user_id=$1 AND ($2::uuid IS NULL OR c.id=$2)
        AND ($2::uuid IS NOT NULL OR NOT (c.type<>'group' AND m.hidden_before_seq > 0 AND c.last_seq <= m.hidden_before_seq))
      ORDER BY m.pinned_at DESC NULLS LAST, coalesce(c.last_message_at, c.created_at) DESC`,
    [userId, onlyChat ?? null],
  );
  const peers = await profilesFor(userId, rows.map((r) => r.peer_id).filter(Boolean));
  return rows.map((r) => ({
    id: r.id,
    type: r.type,
    name: r.type === 'group' ? r.name : r.type === 'self' ? null : null,
    description: r.description,
    avatarUrl: r.avatar_url,
    rules: r.rules,
    communityId: r.community_id,
    communityName: r.community_name,
    isAnnouncement: r.is_announcement,
    settings: r.settings,
    disappearingSeconds: r.disappearing_seconds,
    lastSeq: Number(r.last_seq),
    lastMessageAt: r.last_message_at,
    lastMessage: r.last_message,
    createdAt: r.created_at,
    memberCount: r.member_count,
    peer: r.peer_id ? peers.get(r.peer_id) ?? null : null,
    me: {
      role: r.role,
      lastReadSeq: Number(r.last_read_seq),
      clearedSeq: Number(r.cleared_seq),
      hiddenBeforeSeq: Number(r.hidden_before_seq),
      mutedUntil: r.muted_until,
      archived: r.archived,
      pinnedAt: r.pinned_at,
      locked: r.locked,
      isFavorite: r.is_favorite,
      markedUnread: r.marked_unread,
      wallpaper: r.wallpaper,
      themeColor: r.theme_color,
      notifySettings: r.notify_settings,
      left: !!r.left_at,
      joinedAt: r.joined_at,
    },
    unread: r.unread,
    unreadMentions: r.unread_mentions,
  }));
}

async function chatMembers(viewerId: string, chatId: string) {
  const rows = await q(
    `SELECT user_id, role, joined_at FROM chat_members WHERE chat_id=$1 AND left_at IS NULL ORDER BY (role='owner') DESC, (role='admin') DESC, joined_at`,
    [chatId],
  );
  const profiles = await profilesFor(viewerId, rows.map((r) => r.user_id));
  return rows.map((r) => ({ userId: r.user_id, role: r.role, joinedAt: r.joined_at, profile: profiles.get(r.user_id) }));
}

function isAdmin(role: string) {
  return role === 'admin' || role === 'owner';
}

async function requireGroupAdmin(chatId: string, userId: string) {
  const m = await requireActiveMember(chatId, userId);
  if (m.type !== 'group') throw badRequest('not_group');
  if (!isAdmin(m.role)) throw forbidden('admin_only', 'Nur Administratoren');
  return m;
}

async function guardianRestricted(userId: string) {
  const r = await one(`SELECT restrictions FROM guardian_links WHERE child_id=$1 AND status='active' LIMIT 1`, [userId]);
  return r?.restrictions as { contactsOnly?: boolean } | undefined;
}

export async function getOrCreateDirect(userId: string, peerId: string) {
  const key = directKey(userId, peerId);
  const existing = await one(`SELECT id FROM chats WHERE direct_key=$1`, [key]);
  if (existing) {
    // make sure both are (still) members
    await q(`INSERT INTO chat_members (chat_id, user_id) VALUES ($1,$2),($1,$3) ON CONFLICT DO NOTHING`, [existing.id, userId, peerId]);
    return existing.id as string;
  }
  return tx(async (c) => {
    const r = await c.query(`INSERT INTO chats (type, direct_key, created_by) VALUES ('direct',$1,$2) ON CONFLICT (direct_key) DO UPDATE SET direct_key=EXCLUDED.direct_key RETURNING id`, [
      key,
      userId,
    ]);
    const chatId = r.rows[0].id;
    const pd = await c.query(`SELECT disappearing_default FROM user_privacy WHERE user_id=$1`, [userId]);
    if (pd.rows[0]?.disappearing_default) await c.query(`UPDATE chats SET disappearing_seconds=$2 WHERE id=$1`, [chatId, pd.rows[0].disappearing_default]);
    await c.query(`INSERT INTO chat_members (chat_id, user_id) VALUES ($1,$2),($1,$3) ON CONFLICT DO NOTHING`, [chatId, userId, peerId]);
    return chatId as string;
  });
}

export default async function chatRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireAuth);

  app.get('/chats', { config: { summary: 'Chat list with unread counts and per-user state' } }, async (req) => listChats(req.auth!.sub));

  app.get('/chats/:id', { config: { summary: 'Chat details incl. members' } }, async (req) => {
    const { id: chatId } = parse(id, req.params);
    const chat = await chatSummary(req.auth!.sub, chatId);
    if (!chat) throw notFound();
    const members = chat.type === 'self' ? [] : await chatMembers(req.auth!.sub, chatId);
    const inviteCode = chat.type === 'group' && isAdmin(chat.me.role) ? (await one(`SELECT invite_code FROM chats WHERE id=$1`, [chatId]))?.invite_code : null;
    const pendingRequests =
      chat.type === 'group' && isAdmin(chat.me.role)
        ? (await one<{ n: number }>(`SELECT count(*)::int AS n FROM chat_join_requests WHERE chat_id=$1 AND status='pending'`, [chatId]))?.n
        : 0;
    return { ...chat, members, inviteLink: inviteCode ? `${config.publicUrl}/join/${inviteCode}` : null, pendingRequests };
  });

  app.get('/chats/:id/devices', { config: { summary: 'Devices of all members (for client-side encryption)' } }, async (req) => {
    const { id: chatId } = parse(id, req.params);
    await requireActiveMember(chatId, req.auth!.sub);
    return activeDevices(await activeMemberIds(chatId));
  });

  app.post('/chats/direct', { config: { summary: 'Open (or create) a 1:1 chat' } }, async (req) => {
    const { userId: peerId } = parse(z.object({ userId: z.string().uuid() }), req.body);
    const me = req.auth!.sub;
    if (peerId === me) return chatSummary(me, await getSelfChat(me));
    const peer = await one(`SELECT id, status FROM users WHERE id=$1`, [peerId]);
    if (!peer || peer.status === 'deleting') throw notFound('user_not_found');
    const existing = await one(`SELECT id FROM chats WHERE direct_key=$1`, [directKey(me, peerId)]);
    if (!existing) {
      const [myRestr, peerRestr] = [await guardianRestricted(me), await guardianRestricted(peerId)];
      if (myRestr?.contactsOnly && !(await one(`SELECT 1 FROM contacts WHERE owner_id=$1 AND contact_user_id=$2`, [me, peerId])))
        throw forbidden('restricted', 'Elternkontrolle: Nur Chats mit Kontakten erlaubt');
      if (peerRestr?.contactsOnly && !(await one(`SELECT 1 FROM contacts WHERE owner_id=$1 AND contact_user_id=$2`, [peerId, me])))
        throw forbidden('recipient_restricted', 'Diese Person kann keine Nachrichten von Unbekannten empfangen');
      const u = await one(`SELECT created_at, status FROM users WHERE id=$1`, [me]);
      const young = Date.now() - new Date(u.created_at).getTime() < 86400_000;
      if ((young || u.status === 'restricted') && (await rateLimited(`newchat:${me}`, config.limits.newAccountDirectChatsPerDay, 86400)))
        throw tooMany('new_chat_limit', 'Limit für neue Chats erreicht. Bitte später erneut versuchen.');
    }
    const chatId = await getOrCreateDirect(me, peerId);
    return chatSummary(me, chatId);
  });

  app.post('/chats/self', { config: { summary: 'Chat with yourself (notes)' } }, async (req) => chatSummary(req.auth!.sub, await getSelfChat(req.auth!.sub)));

  app.post('/chats/group', { config: { summary: 'Create a group' } }, async (req) => {
    const body = parse(
      z.object({
        name: z.string().trim().min(1).max(100),
        description: z.string().max(2000).default(''),
        memberIds: z.array(z.string().uuid()).max(1023).default([]),
        disappearingSeconds: z.number().int().min(0).max(90 * 86400).default(0),
        communityId: z.string().uuid().optional(),
        settings: z.record(z.string(), z.unknown()).optional(),
      }),
      req.body,
    );
    const me = req.auth!.sub;
    if (await rateLimited(`groupcreate:${me}`, 50, 86400)) throw tooMany();
    if (body.communityId) {
      const cm = await one(`SELECT role FROM community_members WHERE community_id=$1 AND user_id=$2`, [body.communityId, me]);
      const settings = (await one(`SELECT settings FROM communities WHERE id=$1`, [body.communityId]))?.settings;
      if (!cm || (cm.role === 'member' && !settings?.membersCanSuggestGroups)) throw forbidden('community_admin_only');
    }
    const added: string[] = [];
    const notAdded: string[] = [];
    for (const uid of [...new Set(body.memberIds)].filter((u) => u !== me)) {
      if (await canAddToGroup(me, uid)) added.push(uid);
      else notAdded.push(uid);
    }
    const chatId = await tx(async (c) => {
      const r = await c.query(
        `INSERT INTO chats (type, name, description, created_by, disappearing_seconds, community_id, invite_code, settings)
         VALUES ('group',$1,$2,$3,$4,$5,$6, '{"onlyAdminsSend":false,"onlyAdminsEditInfo":false,"approveNewMembers":false,"mentionAll":"admins","membersCanInvite":true}'::jsonb || coalesce($7::jsonb,'{}'::jsonb)) RETURNING id`,
        [body.name, body.description, me, body.disappearingSeconds, body.communityId ?? null, randomBytes(9).toString('base64url'), body.settings ?? null],
      );
      const chatId = r.rows[0].id;
      await c.query(`INSERT INTO chat_members (chat_id, user_id, role) VALUES ($1,$2,'owner')`, [chatId, me]);
      for (const uid of added) await c.query(`INSERT INTO chat_members (chat_id, user_id, added_by) VALUES ($1,$2,$3)`, [chatId, uid, me]);
      return chatId;
    });
    await postSystemMessage(chatId, me, { type: 'created', name: body.name });
    if (added.length) await postSystemMessage(chatId, me, { type: 'members_added', userIds: added });
    toUser([me, ...added], 'chat:update', { chatId, created: true });
    return { chat: await chatSummary(me, chatId), notAdded };
  });

  app.patch('/chats/:id', { config: { summary: 'Update group info, settings or disappearing timer' } }, async (req) => {
    const { id: chatId } = parse(id, req.params);
    const body = parse(
      z.object({
        name: z.string().trim().min(1).max(100).optional(),
        description: z.string().max(2000).optional(),
        rules: z.string().max(4000).optional(),
        disappearingSeconds: z.number().int().min(0).max(90 * 86400).optional(),
        settings: z
          .object({
            onlyAdminsSend: z.boolean(),
            onlyAdminsEditInfo: z.boolean(),
            approveNewMembers: z.boolean(),
            mentionAll: z.enum(['admins', 'everyone']),
            membersCanInvite: z.boolean(),
          })
          .partial()
          .optional(),
      }),
      req.body,
    );
    const me = req.auth!.sub;
    const m = await requireActiveMember(chatId, me);
    if (m.type === 'group') {
      const infoChange = body.name !== undefined || body.description !== undefined || body.rules !== undefined || body.disappearingSeconds !== undefined;
      if (body.settings && !isAdmin(m.role)) throw forbidden('admin_only');
      if (infoChange && m.settings?.onlyAdminsEditInfo && !isAdmin(m.role)) throw forbidden('admin_only');
    } else if (body.name || body.description || body.rules || body.settings) throw badRequest('not_group');
    await q(
      `UPDATE chats SET name=coalesce($2,name), description=coalesce($3,description), rules=coalesce($4,rules),
              disappearing_seconds=coalesce($5,disappearing_seconds), settings = settings || coalesce($6::jsonb,'{}'::jsonb) WHERE id=$1`,
      [chatId, body.name ?? null, body.description ?? null, body.rules ?? null, body.disappearingSeconds ?? null, body.settings ?? null],
    );
    if (body.name) await postSystemMessage(chatId, me, { type: 'name_changed', name: body.name });
    if (body.description !== undefined) await postSystemMessage(chatId, me, { type: 'description_changed' });
    if (body.disappearingSeconds !== undefined) await postSystemMessage(chatId, me, { type: 'disappearing_changed', seconds: body.disappearingSeconds });
    if (body.settings) await postSystemMessage(chatId, me, { type: 'settings_changed', settings: body.settings });
    toUser(await activeMemberIds(chatId), 'chat:update', { chatId });
    return chatSummary(me, chatId);
  });

  app.post('/chats/:id/avatar', async (req) => {
    const { id: chatId } = parse(id, req.params);
    const m = await requireActiveMember(chatId, req.auth!.sub);
    if (m.type !== 'group') throw badRequest('not_group');
    if (m.settings?.onlyAdminsEditInfo && !isAdmin(m.role)) throw forbidden('admin_only');
    const file = await readUpload(req);
    const img = await storePublicImage(req.auth!.sub, await file.toBuffer(), { max: 640, thumb: 128 });
    const old = await one(`SELECT avatar_url FROM chats WHERE id=$1`, [chatId]);
    await q(`UPDATE chats SET avatar_url=$2 WHERE id=$1`, [chatId, img.url]);
    const oldId = mediaIdFromUrl(old?.avatar_url);
    if (oldId) await deleteMedia(oldId);
    await postSystemMessage(chatId, req.auth!.sub, { type: 'avatar_changed' });
    toUser(await activeMemberIds(chatId), 'chat:update', { chatId });
    return { avatarUrl: img.url };
  });

  app.post('/chats/:id/members', { config: { summary: 'Add members' } }, async (req) => {
    const { id: chatId } = parse(id, req.params);
    const body = parse(z.object({ userIds: z.array(z.string().uuid()).min(1).max(1023) }), req.body);
    const me = req.auth!.sub;
    const m = await requireActiveMember(chatId, me);
    if (m.type !== 'group') throw badRequest('not_group');
    if (!isAdmin(m.role) && !m.settings?.membersCanInvite) throw forbidden('admin_only');
    const count = (await activeMemberIds(chatId)).length;
    const added: string[] = [];
    const notAdded: string[] = [];
    for (const uid of [...new Set(body.userIds)]) {
      if (count + added.length >= m.max_members) {
        notAdded.push(uid);
        continue;
      }
      if (await canAddToGroup(me, uid)) added.push(uid);
      else notAdded.push(uid);
    }
    for (const uid of added) {
      await q(
        `INSERT INTO chat_members (chat_id, user_id, added_by) VALUES ($1,$2,$3)
         ON CONFLICT (chat_id, user_id) DO UPDATE SET left_at=NULL, role='member', joined_at=now(), added_by=$3`,
        [chatId, uid, me],
      );
    }
    if (added.length) {
      await postSystemMessage(chatId, me, { type: 'members_added', userIds: added });
      toUser(await activeMemberIds(chatId), 'chat:update', { chatId, membersChanged: true, added });
    }
    return { added, notAdded, inviteLink: notAdded.length ? await ensureInviteLink(chatId) : null };
  });

  app.delete('/chats/:id/members/:userId', { config: { summary: 'Remove a member (admin)' } }, async (req) => {
    const { id: chatId, userId } = parse(z.object({ id: z.string().uuid(), userId: z.string().uuid() }), req.params);
    const m = await requireGroupAdmin(chatId, req.auth!.sub);
    const target = await one(`SELECT role FROM chat_members WHERE chat_id=$1 AND user_id=$2 AND left_at IS NULL`, [chatId, userId]);
    if (!target) throw notFound();
    if (target.role === 'owner' && m.role !== 'owner') throw forbidden('cannot_remove_owner');
    const before = await activeMemberIds(chatId);
    await q(`UPDATE chat_members SET left_at=now(), role='member' WHERE chat_id=$1 AND user_id=$2`, [chatId, userId]);
    await postSystemMessage(chatId, req.auth!.sub, { type: 'member_removed', userId });
    toUser(before, 'chat:update', { chatId, membersChanged: true, removed: [userId] });
    return { ok: true };
  });

  app.post('/chats/:id/members/:userId/role', { config: { summary: 'Promote/demote admin' } }, async (req) => {
    const { id: chatId, userId } = parse(z.object({ id: z.string().uuid(), userId: z.string().uuid() }), req.params);
    const { role } = parse(z.object({ role: z.enum(['admin', 'member']) }), req.body);
    await requireGroupAdmin(chatId, req.auth!.sub);
    const target = await one(`SELECT role FROM chat_members WHERE chat_id=$1 AND user_id=$2 AND left_at IS NULL`, [chatId, userId]);
    if (!target) throw notFound();
    if (target.role === 'owner') throw forbidden('cannot_change_owner');
    await q(`UPDATE chat_members SET role=$3 WHERE chat_id=$1 AND user_id=$2`, [chatId, userId, role]);
    await postSystemMessage(chatId, req.auth!.sub, { type: role === 'admin' ? 'admin_promoted' : 'admin_demoted', userId });
    toUser(await activeMemberIds(chatId), 'chat:update', { chatId });
    return { ok: true };
  });

  app.post('/chats/:id/leave', { config: { summary: 'Leave a group' } }, async (req) => {
    const { id: chatId } = parse(id, req.params);
    const me = req.auth!.sub;
    const m = await requireActiveMember(chatId, me);
    if (m.type !== 'group') throw badRequest('not_group');
    const before = await activeMemberIds(chatId);
    await tx(async (c) => {
      await c.query(`UPDATE chat_members SET left_at=now() WHERE chat_id=$1 AND user_id=$2`, [chatId, me]);
      if (m.role === 'owner' || m.role === 'admin') {
        // ensure the group keeps an admin
        const admins = await c.query(`SELECT 1 FROM chat_members WHERE chat_id=$1 AND left_at IS NULL AND role IN ('admin','owner')`, [chatId]);
        if (!admins.rowCount)
          await c.query(
            `UPDATE chat_members SET role='owner' WHERE chat_id=$1 AND user_id=(SELECT user_id FROM chat_members WHERE chat_id=$1 AND left_at IS NULL ORDER BY joined_at LIMIT 1)`,
            [chatId],
          );
      }
      await c.query(`UPDATE chat_members SET role='member' WHERE chat_id=$1 AND user_id=$2`, [chatId, me]);
    });
    await postSystemMessage(chatId, me, { type: 'member_left', userId: me });
    toUser(before, 'chat:update', { chatId, membersChanged: true, removed: [me] });
    return { ok: true };
  });

  /* ───────────── Invite links & join requests ───────────── */

  app.get('/chats/:id/invite', async (req) => {
    const { id: chatId } = parse(id, req.params);
    const m = await requireActiveMember(chatId, req.auth!.sub);
    if (!isAdmin(m.role) && !m.settings?.membersCanInvite) throw forbidden('admin_only');
    return { link: await ensureInviteLink(chatId) };
  });

  app.post('/chats/:id/invite/reset', async (req) => {
    const { id: chatId } = parse(id, req.params);
    await requireGroupAdmin(chatId, req.auth!.sub);
    const code = randomBytes(9).toString('base64url');
    await q(`UPDATE chats SET invite_code=$2 WHERE id=$1`, [chatId, code]);
    return { link: `${config.publicUrl}/join/${code}` };
  });

  app.get('/invite/:code', { config: { summary: 'Preview group from invite link' } }, async (req) => {
    const { code } = req.params as { code: string };
    const c = await one(
      `SELECT c.id, c.name, c.description, c.avatar_url, c.settings, c.community_id,
              (SELECT count(*) FROM chat_members m WHERE m.chat_id=c.id AND m.left_at IS NULL)::int AS member_count
         FROM chats c WHERE c.invite_code=$1 AND c.type='group'`,
      [code],
    );
    if (!c) throw notFound('invite_invalid', 'Einladungslink ungültig oder zurückgesetzt');
    const mine = await membership(c.id, req.auth!.sub);
    return {
      chatId: c.id,
      name: c.name,
      description: c.description,
      avatarUrl: c.avatar_url,
      memberCount: c.member_count,
      requiresApproval: !!c.settings?.approveNewMembers,
      isMember: !!mine && !mine.left_at,
    };
  });

  app.post('/invite/:code/join', { config: { summary: 'Join group via invite link (or request to join)' } }, async (req) => {
    const { code } = req.params as { code: string };
    const me = req.auth!.sub;
    const c = await one(`SELECT id, settings, max_members FROM chats WHERE invite_code=$1 AND type='group'`, [code]);
    if (!c) throw notFound('invite_invalid');
    const removed = await one(`SELECT 1 FROM chat_members WHERE chat_id=$1 AND user_id=$2 AND left_at IS NOT NULL`, [c.id, me]);
    const count = (await activeMemberIds(c.id)).length;
    if (count >= c.max_members) throw conflict('group_full', 'Gruppe ist voll');
    if (c.settings?.approveNewMembers) {
      await q(
        `INSERT INTO chat_join_requests (chat_id, user_id) VALUES ($1,$2) ON CONFLICT (chat_id,user_id) DO UPDATE SET status='pending', created_at=now()`,
        [c.id, me],
      );
      const admins = await q(`SELECT user_id FROM chat_members WHERE chat_id=$1 AND left_at IS NULL AND role IN ('admin','owner')`, [c.id]);
      toUser(admins.map((a) => a.user_id), 'chat:update', { chatId: c.id, joinRequest: true });
      return { status: 'requested' };
    }
    await q(
      `INSERT INTO chat_members (chat_id, user_id) VALUES ($1,$2) ON CONFLICT (chat_id,user_id) DO UPDATE SET left_at=NULL, joined_at=now(), role='member'`,
      [c.id, me],
    );
    await postSystemMessage(c.id, me, { type: 'member_joined', userId: me, via: 'link', rejoined: !!removed });
    toUser(await activeMemberIds(c.id), 'chat:update', { chatId: c.id, membersChanged: true, added: [me] });
    return { status: 'joined', chat: await chatSummary(me, c.id) };
  });

  app.get('/chats/:id/requests', async (req) => {
    const { id: chatId } = parse(id, req.params);
    await requireGroupAdmin(chatId, req.auth!.sub);
    const rows = await q(`SELECT user_id, created_at FROM chat_join_requests WHERE chat_id=$1 AND status='pending' ORDER BY created_at`, [chatId]);
    const profiles = await profilesFor(req.auth!.sub, rows.map((r) => r.user_id));
    return rows.map((r) => ({ userId: r.user_id, requestedAt: r.created_at, profile: profiles.get(r.user_id) }));
  });

  app.post('/chats/:id/requests/:userId', async (req) => {
    const { id: chatId, userId } = parse(z.object({ id: z.string().uuid(), userId: z.string().uuid() }), req.params);
    const { approve } = parse(z.object({ approve: z.boolean() }), req.body);
    await requireGroupAdmin(chatId, req.auth!.sub);
    const r = await one(
      `UPDATE chat_join_requests SET status=$3, decided_by=$4 WHERE chat_id=$1 AND user_id=$2 AND status='pending' RETURNING user_id`,
      [chatId, userId, approve ? 'approved' : 'rejected', req.auth!.sub],
    );
    if (!r) throw notFound();
    if (approve) {
      await q(
        `INSERT INTO chat_members (chat_id, user_id, added_by) VALUES ($1,$2,$3) ON CONFLICT (chat_id,user_id) DO UPDATE SET left_at=NULL, joined_at=now(), role='member'`,
        [chatId, userId, req.auth!.sub],
      );
      await postSystemMessage(chatId, req.auth!.sub, { type: 'members_added', userIds: [userId], viaRequest: true });
      toUser(await activeMemberIds(chatId), 'chat:update', { chatId, membersChanged: true, added: [userId] });
    }
    return { ok: true };
  });

  /* ───────────── Per-user chat state ───────────── */

  app.patch('/chats/:id/state', { config: { summary: 'Mute, archive, pin, lock, favorite, mark unread, wallpaper…' } }, async (req) => {
    const { id: chatId } = parse(id, req.params);
    const body = parse(
      z.object({
        mutedUntil: z.string().datetime().nullable().optional(),
        archived: z.boolean().optional(),
        pinned: z.boolean().optional(),
        locked: z.boolean().optional(),
        isFavorite: z.boolean().optional(),
        markedUnread: z.boolean().optional(),
        wallpaper: z.string().max(500).nullable().optional(),
        themeColor: z.string().max(20).nullable().optional(),
        notifySettings: z.record(z.string(), z.unknown()).optional(),
      }),
      req.body,
    );
    const me = req.auth!.sub;
    if (!(await membership(chatId, me))) throw notFound();
    if (body.pinned) {
      const n = await one<{ n: number }>(`SELECT count(*)::int AS n FROM chat_members WHERE user_id=$1 AND pinned_at IS NOT NULL AND chat_id<>$2`, [me, chatId]);
      const plus = await hasPlus(me);
      const limit = plus ? PIN_LIMIT.plus : PIN_LIMIT.free;
      if ((n?.n ?? 0) >= limit)
        throw badRequest('pin_limit', plus ? `Du kannst maximal ${limit} Chats anheften` : `Du kannst maximal ${limit} Chats anheften – mit Verda Plus bis zu ${PIN_LIMIT.plus}`);
    }
    await q(
      `UPDATE chat_members SET
          muted_until = CASE WHEN $3 THEN $4::timestamptz ELSE muted_until END,
          archived = coalesce($5, archived),
          pinned_at = CASE WHEN $6::boolean IS NULL THEN pinned_at WHEN $6 THEN now() ELSE NULL END,
          locked = coalesce($7, locked),
          is_favorite = coalesce($8, is_favorite),
          marked_unread = coalesce($9, marked_unread),
          wallpaper = CASE WHEN $10 THEN $11 ELSE wallpaper END,
          theme_color = CASE WHEN $12 THEN $13 ELSE theme_color END,
          notify_settings = coalesce($14, notify_settings)
        WHERE chat_id=$1 AND user_id=$2`,
      [
        chatId, me, body.mutedUntil !== undefined, body.mutedUntil ?? null, body.archived ?? null, body.pinned ?? null, body.locked ?? null,
        body.isFavorite ?? null, body.markedUnread ?? null, body.wallpaper !== undefined, body.wallpaper ?? null,
        body.themeColor !== undefined, body.themeColor ?? null, body.notifySettings ?? null,
      ],
    );
    const chat = await chatSummary(me, chatId);
    toUser(me, 'chat:state', { chatId, me: chat?.me });
    return chat;
  });

  app.post('/chats/:id/clear', { config: { summary: 'Clear chat history (for me, all devices)' } }, async (req) => {
    const { id: chatId } = parse(id, req.params);
    const { keepStarred } = parse(z.object({ keepStarred: z.boolean().default(false) }), req.body ?? {});
    const me = req.auth!.sub;
    const r = await one(`UPDATE chat_members m SET cleared_seq = c.last_seq, last_read_seq = c.last_seq FROM chats c WHERE c.id=m.chat_id AND m.chat_id=$1 AND m.user_id=$2 RETURNING m.cleared_seq`, [chatId, me]);
    if (!r) throw notFound();
    toUser(me, 'chat:cleared', { chatId, seq: Number(r.cleared_seq), keepStarred });
    return { ok: true, clearedSeq: Number(r.cleared_seq) };
  });

  app.delete('/chats/:id', { config: { summary: 'Delete chat from my list' } }, async (req) => {
    const { id: chatId } = parse(id, req.params);
    const me = req.auth!.sub;
    const m = await membership(chatId, me);
    if (!m) throw notFound();
    if (m.type === 'group') {
      if (!m.left_at) throw badRequest('leave_first', 'Verlasse die Gruppe zuerst');
      await q(`DELETE FROM chat_members WHERE chat_id=$1 AND user_id=$2`, [chatId, me]);
    } else {
      await q(
        `UPDATE chat_members m SET hidden_before_seq = c.last_seq, cleared_seq = c.last_seq, last_read_seq = c.last_seq, pinned_at=NULL, archived=false
           FROM chats c WHERE c.id=m.chat_id AND m.chat_id=$1 AND m.user_id=$2`,
        [chatId, me],
      );
    }
    toUser(me, 'chat:deleted', { chatId });
    return { ok: true };
  });

  /* ───────────── Messages (metadata operations) ───────────── */

  app.get('/chats/:id/messages/:messageId/info', { config: { summary: 'Message info: delivered/read/played per recipient' } }, async (req) => {
    const { id: chatId, messageId } = parse(z.object({ id: z.string().uuid(), messageId: z.string().uuid() }), req.params);
    const info = await messageReceipts(req.auth!.sub, chatId, messageId);
    const profiles = await profilesFor(req.auth!.sub, info.recipients.map((r: any) => r.userId));
    return { ...info, recipients: info.recipients.map((r: any) => ({ ...r, profile: profiles.get(r.userId) })) };
  });

  app.post('/chats/:id/receipts', { config: { summary: 'Delivery/read/played state of own messages (batch)' } }, async (req) => {
    const { id: chatId } = parse(id, req.params);
    const { messageIds } = parse(z.object({ messageIds: z.array(z.string().uuid()).min(1).max(500) }), req.body);
    return batchReceipts(req.auth!.sub, chatId, messageIds);
  });

  app.post('/chats/:id/messages/:messageId/revoke', { config: { summary: 'Delete for everyone (server part)' } }, async (req) => {
    const { id: chatId, messageId } = parse(z.object({ id: z.string().uuid(), messageId: z.string().uuid() }), req.params);
    return deleteForEveryone(req.auth!.sub, chatId, messageId);
  });

  /* ───────────── Custom chat lists ───────────── */

  app.get('/chat-lists', async (req) =>
    q(`SELECT id, name, chat_ids AS "chatIds", position FROM chat_lists WHERE owner_id=$1 ORDER BY position, created_at`, [req.auth!.sub]),
  );
  app.post('/chat-lists', async (req) => {
    const body = parse(z.object({ name: z.string().trim().min(1).max(40), chatIds: z.array(z.string().uuid()).max(500).default([]) }), req.body);
    const r = await one(`INSERT INTO chat_lists (owner_id, name, chat_ids) VALUES ($1,$2,$3) RETURNING id`, [req.auth!.sub, body.name, body.chatIds]);
    toUser(req.auth!.sub, 'chat-lists:update', {});
    return { id: r.id };
  });
  app.patch('/chat-lists/:id', async (req) => {
    const { id: listId } = parse(id, req.params);
    const body = parse(z.object({ name: z.string().trim().min(1).max(40).optional(), chatIds: z.array(z.string().uuid()).max(500).optional(), position: z.number().int().optional() }), req.body);
    await q(`UPDATE chat_lists SET name=coalesce($3,name), chat_ids=coalesce($4,chat_ids), position=coalesce($5,position) WHERE id=$1 AND owner_id=$2`, [
      listId, req.auth!.sub, body.name ?? null, body.chatIds ?? null, body.position ?? null,
    ]);
    toUser(req.auth!.sub, 'chat-lists:update', {});
    return { ok: true };
  });
  app.delete('/chat-lists/:id', async (req) => {
    const { id: listId } = parse(id, req.params);
    await q(`DELETE FROM chat_lists WHERE id=$1 AND owner_id=$2`, [listId, req.auth!.sub]);
    toUser(req.auth!.sub, 'chat-lists:update', {});
    return { ok: true };
  });

  /* ───────────── Broadcast lists ───────────── */
  // Recipients receive broadcast messages as normal 1:1 messages (encrypted individually by the sender's device).

  app.get('/broadcast-lists', async (req) =>
    q(`SELECT id, name, recipient_ids AS "recipientIds", created_at AS "createdAt" FROM broadcast_lists WHERE owner_id=$1 ORDER BY created_at DESC`, [req.auth!.sub]),
  );
  app.post('/broadcast-lists', async (req) => {
    const body = parse(z.object({ name: z.string().trim().min(1).max(60), recipientIds: z.array(z.string().uuid()).min(1).max(256) }), req.body);
    const r = await one(`INSERT INTO broadcast_lists (owner_id, name, recipient_ids) VALUES ($1,$2,$3) RETURNING id`, [req.auth!.sub, body.name, body.recipientIds]);
    return { id: r.id };
  });
  app.patch('/broadcast-lists/:id', async (req) => {
    const { id: listId } = parse(id, req.params);
    const body = parse(z.object({ name: z.string().trim().min(1).max(60).optional(), recipientIds: z.array(z.string().uuid()).max(256).optional() }), req.body);
    await q(`UPDATE broadcast_lists SET name=coalesce($3,name), recipient_ids=coalesce($4,recipient_ids) WHERE id=$1 AND owner_id=$2`, [
      listId, req.auth!.sub, body.name ?? null, body.recipientIds ?? null,
    ]);
    return { ok: true };
  });
  app.delete('/broadcast-lists/:id', async (req) => {
    const { id: listId } = parse(id, req.params);
    await q(`DELETE FROM broadcast_lists WHERE id=$1 AND owner_id=$2`, [listId, req.auth!.sub]);
    return { ok: true };
  });
  app.post('/broadcast-lists/:id/chats', { config: { summary: 'Resolve/create the 1:1 chats for all broadcast recipients' } }, async (req) => {
    const { id: listId } = parse(id, req.params);
    const l = await one(`SELECT recipient_ids FROM broadcast_lists WHERE id=$1 AND owner_id=$2`, [listId, req.auth!.sub]);
    if (!l) throw notFound();
    // WhatsApp semantics: only recipients who saved the sender as a contact receive broadcasts
    const allowed = await q(`SELECT owner_id FROM contacts WHERE contact_user_id=$1 AND owner_id = ANY($2::uuid[])`, [req.auth!.sub, l.recipient_ids]);
    const out = [];
    for (const r of allowed) out.push({ userId: r.owner_id, chatId: await getOrCreateDirect(req.auth!.sub, r.owner_id) });
    return out;
  });
}

async function ensureInviteLink(chatId: string) {
  const r = await one(`UPDATE chats SET invite_code = coalesce(invite_code, $2) WHERE id=$1 RETURNING invite_code`, [chatId, randomBytes(9).toString('base64url')]);
  return `${config.publicUrl}/join/${r.invite_code}`;
}

export async function getSelfChat(userId: string) {
  const key = `${userId}:${userId}`;
  const existing = await one(`SELECT id FROM chats WHERE direct_key=$1`, [key]);
  if (existing) return existing.id as string;
  return tx(async (c) => {
    const r = await c.query(`INSERT INTO chats (type, direct_key, created_by) VALUES ('self',$1,$2) ON CONFLICT (direct_key) DO UPDATE SET direct_key=EXCLUDED.direct_key RETURNING id`, [key, userId]);
    await c.query(`INSERT INTO chat_members (chat_id, user_id, role) VALUES ($1,$2,'owner') ON CONFLICT DO NOTHING`, [r.rows[0].id, userId]);
    return r.rows[0].id as string;
  });
}
