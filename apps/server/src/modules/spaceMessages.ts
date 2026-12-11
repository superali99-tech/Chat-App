import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { one, q, tx, type Queryable } from '../db.js';
import { requireAuth } from '../lib/auth.js';
import { badRequest, forbidden, notFound, parse, tooMany, uuid } from '../lib/http.js';
import { profilesFor } from '../lib/privacy.js';
import { rateLimited } from '../lib/redis.js';
import { channelAccess, channelAudience, roleLevel, spaceAccess, type SpaceChannel, type SpaceRole } from '../lib/spaceAccess.js';
import { storage } from '../lib/storage.js';
import { safe, socketHandlers } from '../realtime/gateway.js';
import { toUser } from '../realtime/io.js';
import { pushToUsers } from './push.js';

const channelParam = z.object({ channelId: uuid });
const messageParam = channelParam.extend({ messageId: uuid });
const seqSchema = z.string().regex(/^[0-9]{1,19}$/).refine((value) => BigInt(value) <= 9223372036854775807n);
const textSchema = z.string().trim().max(4000);
const writeSchema = z.object({
  clientId: uuid,
  body: textSchema.default(''),
  parentId: uuid.optional(),
  replyId: uuid.optional(),
  fileId: uuid.optional(),
  poll: z.array(z.string().trim().min(1).max(100)).min(2).max(6).optional(),
}).refine((data) => !!data.body || !!data.fileId, 'Schreibe eine Nachricht oder wähle eine Datei.')
  .refine((data) => !data.poll || !!data.body, 'Umfragen brauchen eine Frage.');

type Message = {
  id: string;
  seq: number;
  channel_id: string;
  author_id: string | null;
  body: string;
  parent_id: string | null;
  reply_id: string | null;
  poll_options: string[] | null;
  created_at: string;
  edited_at: string | null;
  pinned_at: string | null;
  deleted_at: string | null;
};
type ExpandedMessage = Omit<Message, 'seq'> & {
  seq: string;
  reply_body: string | null;
  reply_author: string | null;
  thread_count: number;
  reactions: { emoji: string; count: number; mine: boolean }[];
  votes: { choice: number; count: number; mine: boolean }[];
  attachment: { id: string; name: string; size: number } | null;
};

const expanded = `SELECT m.*, m.seq::text AS seq,
  CASE WHEN replied.deleted_at IS NULL THEN left(replied.body, 160) ELSE NULL END AS reply_body,
  replied.author_id AS reply_author,
  (SELECT count(*)::int FROM space_messages t WHERE t.parent_id=m.id AND t.deleted_at IS NULL) AS thread_count,
  coalesce((SELECT jsonb_agg(r ORDER BY r.emoji) FROM (
    SELECT emoji, count(*)::int AS count, bool_or(user_id=$1) AS mine FROM space_reactions
    WHERE message_id=m.id GROUP BY emoji
  ) r), '[]'::jsonb) AS reactions,
  coalesce((SELECT jsonb_agg(v) FROM (
    SELECT choice, count(*)::int AS count, bool_or(user_id=$1) AS mine FROM space_poll_votes
    WHERE message_id=m.id GROUP BY choice
  ) v), '[]'::jsonb) AS votes,
  CASE WHEN f.id IS NULL THEN NULL ELSE jsonb_build_object('id', f.id, 'name', f.filename, 'size', f.size) END AS attachment
  FROM space_messages m LEFT JOIN space_messages replied ON replied.id=m.reply_id LEFT JOIN space_files f ON f.message_id=m.id`;

async function messageOutput(rows: ExpandedMessage[], viewer: string) {
  const ids = rows.flatMap((r) => [r.author_id, r.reply_author].filter((id): id is string => !!id));
  const profiles = await profilesFor(viewer, ids);
  return rows.map((m) => {
    const p = m.author_id ? profiles.get(m.author_id) : undefined;
    return {
      id: m.id, seq: m.seq, channelId: m.channel_id, authorId: m.author_id, parentId: m.parent_id,
      author: p?.displayName || 'Verda-Mitglied', avatar: p?.avatarThumbUrl ?? p?.avatarUrl ?? null,
      createdAt: m.created_at, editedAt: m.edited_at, pinnedAt: m.pinned_at, deleted: !!m.deleted_at,
      body: m.deleted_at ? '' : m.body, attachment: m.deleted_at ? null : m.attachment,
      replies: m.thread_count, reactions: m.deleted_at ? [] : m.reactions,
      reply: m.reply_id ? { id: m.reply_id, body: m.reply_body, author: profiles.get(m.reply_author ?? '')?.displayName } : null,
      poll: m.poll_options?.map((label, choice) => {
        const vote = m.votes.find((v) => v.choice === choice);
        return { label, count: vote?.count ?? 0, mine: vote?.mine ?? false };
      }) ?? null,
    };
  });
}

async function currentMessage(id: string, user: string) {
  return (await messageOutput(await q<ExpandedMessage>(`${expanded} WHERE m.id=$2`, [user, id]), user))[0];
}

function writable(channel: SpaceChannel & { role: SpaceRole }) {
  if (channel.kind === 'voice') throw badRequest('space_channel_type', 'Dieser Sprachkanal hat keinen Textchat.');
  if (channel.kind === 'announcement' && roleLevel(channel.role) < roleLevel('moderator')) {
    throw forbidden('space_channel_readonly', 'Hier darf nur das Moderationsteam schreiben.');
  }
}

async function checkText(spaceId: string, text: string, client: Queryable) {
  const settings = await one<{ filtered_words: string[] }>(`SELECT filtered_words FROM spaces WHERE id=$1`, [spaceId], client);
  const normalized = text.normalize('NFKC').toLowerCase();
  if (settings?.filtered_words.some((word) => normalized.includes(word.normalize('NFKC').toLowerCase()))) {
    throw badRequest('space_filter', 'Die Nachricht enthält einen Begriff, der auf diesem Server gefiltert wird.');
  }
}

async function getMessage(channelId: string, id: string, client?: Queryable) {
  const message = await one<Message>(`SELECT * FROM space_messages WHERE id=$1 AND channel_id=$2`, [id, channelId], client);
  if (!message) throw notFound('space_message', 'Nachricht nicht gefunden.');
  return message;
}

async function activity(channel: SpaceChannel, messageId: string, parentId: string | null) {
  toUser(await channelAudience(channel.id), 'space:activity', { spaceId: channel.space_id, channelId: channel.id, messageId, parentId });
}

function uploadKey(id: string) {
  return `spaces/${id}`;
}

export async function expireSpaceFiles() {
  await tx(async (client) => {
    const files = await q<{ id: string }>(
      `SELECT id FROM space_files WHERE message_id IS NULL AND (channel_id IS NULL OR uploader_id IS NULL OR created_at < now() - interval '1 day')
       LIMIT 100 FOR UPDATE SKIP LOCKED`, [], client,
    );
    for (const { id } of files) {
      await storage.delete(uploadKey(id));
      await q(`DELETE FROM space_files WHERE id=$1`, [id], client);
    }
  });
}

async function notifyNew(channel: SpaceChannel & { role: SpaceRole }, message: Message, me: string, client: Queryable) {
  const mentions = [...new Set(message.body.toLowerCase().match(/@[\p{L}\d._-]{2,30}/gu)?.map((word) => word.slice(1)) ?? [])];
  const everyone = roleLevel(channel.role) >= roleLevel('moderator') && mentions.includes('everyone');
  return q<{ user_id: string; mentioned: boolean; push: boolean }>(
    `WITH recipients AS (
      SELECT sm.user_id, sm.notifications,
        ($4 OR lower(u.username::text)=ANY($5::text[]) OR u.id=(SELECT author_id FROM space_messages WHERE id=$6)) IS TRUE AS mentioned
      FROM space_members sm JOIN users u ON u.id=sm.user_id AND u.status IN ('active','restricted')
      WHERE sm.space_id=$1 AND sm.user_id<>$2 AND (NOT $7 OR sm.role<>'member') AND sm.notifications<>'muted'
        AND NOT EXISTS(SELECT 1 FROM blocks b WHERE (b.blocker_id=sm.user_id AND b.blocked_id=$2) OR (b.blocker_id=$2 AND b.blocked_id=sm.user_id))
    ), added AS (
      INSERT INTO space_notifications (space_id,user_id,message_id,mentioned)
      SELECT $1,user_id,$3,mentioned FROM recipients WHERE notifications='all' OR mentioned
      ON CONFLICT DO NOTHING RETURNING user_id,mentioned
    )
    SELECT a.*, coalesce(us.data->'notifications'->>'groups','true') <> 'false' AS push
      FROM added a LEFT JOIN user_settings us ON us.user_id=a.user_id`,
    [channel.space_id, me, message.id, everyone, mentions, message.reply_id ?? message.parent_id, channel.staff_only], client,
  );
}

socketHandlers.push((socket) => {
  if (socket.data.guest) return;
  const { userId } = socket.data;
  socket.on('space:typing', safe(async (input) => {
    const { channelId } = parse(channelParam, input);
    if (await rateLimited(`space:typing:${socket.id}`, 20, 10)) return { ok: false };
    const channel = await channelAccess(channelId, userId);
    writable(channel);
    toUser((await channelAudience(channelId)).filter((id) => id !== userId), 'space:typing', { channelId, userId });
    return { ok: true };
  }));
});

export default async function spaceMessageRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireAuth);

  app.get('/space-channels/:channelId/messages', async (req) => {
    const { channelId } = parse(channelParam, req.params);
    const { before, parent, pinned } = parse(z.object({ before: seqSchema.optional(), parent: uuid.optional(), pinned: z.enum(['1']).optional() }), req.query);
    const me = req.auth!.sub;
    await channelAccess(channelId, me);
    if (parent) await getMessage(channelId, parent);
    const rows = await q<ExpandedMessage>(
      `${expanded} WHERE m.channel_id=$2 AND ($3::bigint IS NULL OR m.seq < $3)
       AND (CASE WHEN $5 THEN m.pinned_at IS NOT NULL AND m.deleted_at IS NULL ELSE m.parent_id IS NOT DISTINCT FROM $4::uuid END)
       ORDER BY m.seq DESC LIMIT 41`, [me, channelId, before ?? null, parent ?? null, !!pinned],
    );
    return {
      next: rows.length > 40 ? rows[39].seq : null,
      messages: await messageOutput(rows.slice(0, 40).reverse(), me),
    };
  });

  app.get('/space-channels/:channelId/messages/:messageId', async (req) => {
    const { channelId, messageId } = parse(messageParam, req.params);
    const me = req.auth!.sub;
    await channelAccess(channelId, me);
    await getMessage(channelId, messageId);
    return currentMessage(messageId, me);
  });

  app.get('/spaces/:spaceId/search', async (req) => {
    const { spaceId } = parse(z.object({ spaceId: uuid }), req.params);
    const { term } = parse(z.object({ term: z.string().trim().min(2).max(100) }), req.query);
    const me = req.auth!.sub;
    const { role } = await spaceAccess(spaceId, me);
    const escaped = term.replace(/[\\%_]/g, '\\$&');
    const rows = await q<ExpandedMessage>(
      `${expanded} JOIN space_channels ch ON ch.id=m.channel_id
       WHERE ch.space_id=$2 AND (NOT ch.staff_only OR $3 <> 'member') AND m.deleted_at IS NULL
         AND m.body ILIKE $4 ORDER BY m.seq DESC LIMIT 40`, [me, spaceId, role, `%${escaped}%`],
    );
    return { messages: await messageOutput(rows, me) };
  });

  app.post('/space-channels/:channelId/messages', async (req, reply) => {
    const { channelId } = parse(channelParam, req.params);
    const body = parse(writeSchema, req.body);
    const me = req.auth!.sub;
    if (await rateLimited(`space:post:${me}`, 90, 60)) throw tooMany();
    const result = await tx(async (client) => {
      const channel = await channelAccess(channelId, me, client, true);
      writable(channel);
      const existing = await one<Message>(
        `SELECT * FROM space_messages WHERE channel_id=$1 AND author_id=$2 AND client_id=$3`, [channelId, me, body.clientId], client,
      );
      if (existing) return { message: existing, channel, isNew: false, notices: [] };
      if (body.parentId) {
        const parent = await getMessage(channelId, body.parentId, client);
        if (parent.parent_id || parent.deleted_at) throw badRequest('space_thread', 'Dieses Thema nimmt keine Antworten mehr an.');
      }
      if (body.replyId) {
        const target = await getMessage(channelId, body.replyId, client);
        if (target.deleted_at || target.parent_id !== (body.parentId ?? null)) throw badRequest('space_reply');
      }
      await checkText(channel.space_id, [body.body, ...(body.poll ?? [])].join('\n'), client);
      const message = (await one<Message>(
        `INSERT INTO space_messages (channel_id,author_id,client_id,body,parent_id,reply_id,poll_options)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [channelId, me, body.clientId, body.body, body.parentId ?? null, body.replyId ?? null, body.poll ?? null], client,
      ))!;
      if (body.fileId) {
        const file = await one(
          `UPDATE space_files SET message_id=$1 WHERE id=$2 AND channel_id=$3 AND uploader_id=$4 AND message_id IS NULL
             AND created_at >= now() - interval '1 day' RETURNING id`,
          [message.id, body.fileId, channelId, me], client,
        );
        if (!file) throw badRequest('space_attachment', 'Die Datei konnte nicht angehängt werden.');
      }
      const notices = await notifyNew(channel, message, me, client);
      return { channel, message, isNew: true, notices };
    });
    const { channel, message, notices } = result;
    if (result.isNew) {
      await activity(channel, message.id, message.parent_id);
      const path = `/server/${channel.space_id}/${channel.id}?message=${message.id}${message.parent_id ? `&thread=${message.parent_id}` : ''}`;
      for (const notice of notices) {
        toUser(notice.user_id, 'space:notification', { spaceId: channel.space_id, channelId, messageId: message.id, mentioned: notice.mentioned, url: path });
      }
      for (const mention of [true, false]) {
        const users = notices.filter((n) => n.mentioned === mention && n.push).map((n) => n.user_id);
        if (users.length) void pushToUsers(users, {
          type: 'space', title: 'Verda', body: mention ? 'Du wurdest auf einem Server erwähnt.' : 'Neue Nachricht auf einem deiner Server.',
          url: path, tag: `space-${channel.id}`,
        }).catch((err) => req.log.warn({ err }, 'space push delivery failed'));
      }
    }
    return reply.code(result.isNew ? 201 : 200).send(await currentMessage(message.id, me));
  });

  app.patch('/space-channels/:channelId/messages/:messageId', async (req) => {
    const { channelId, messageId } = parse(messageParam, req.params);
    const body = parse(z.object({ body: textSchema }).refine((data) => !!data.body), req.body);
    const me = req.auth!.sub;
    const { ch, message } = await tx(async (client) => {
      const ch = await channelAccess(channelId, me, client, true);
      writable(ch);
      const message = await getMessage(channelId, messageId, client);
      if (message.author_id !== me || message.deleted_at) throw forbidden('space_message');
      await checkText(ch.space_id, body.body, client);
      await q(`UPDATE space_messages SET body=$2,edited_at=now() WHERE id=$1`, [messageId, body.body], client);
      return { ch, message };
    });
    await activity(ch, messageId, message.parent_id);
    return currentMessage(messageId, me);
  });

  app.delete('/space-channels/:channelId/messages/:messageId', async (req) => {
    const { channelId, messageId } = parse(messageParam, req.params);
    const me = req.auth!.sub;
    const { ch, message } = await tx(async (client) => {
      const ch = await channelAccess(channelId, me, client, true);
      const message = await getMessage(channelId, messageId, client);
      if (message.author_id !== me && roleLevel(ch.role) < roleLevel('moderator')) throw forbidden('space_message');
      await q(`UPDATE space_messages SET deleted_at=coalesce(deleted_at,now()),body='',pinned_at=NULL,poll_options=NULL WHERE id=$1`, [messageId], client);
      await q(`UPDATE space_files SET message_id=NULL,channel_id=NULL WHERE message_id=$1`, [messageId], client);
      await q(`DELETE FROM space_notifications WHERE message_id=$1`, [messageId], client);
      await q(`DELETE FROM space_reactions WHERE message_id=$1`, [messageId], client);
      await q(`DELETE FROM space_poll_votes WHERE message_id=$1`, [messageId], client);
      return { ch, message };
    });
    await activity(ch, messageId, message.parent_id);
    return { ok: true };
  });

  app.put('/space-channels/:channelId/messages/:messageId/pin', async (req) => {
    const { channelId, messageId } = parse(messageParam, req.params);
    const { pinned } = parse(z.object({ pinned: z.boolean() }), req.body);
    const me = req.auth!.sub;
    const { ch, message } = await tx(async (client) => {
      const ch = await channelAccess(channelId, me, client, true);
      if (roleLevel(ch.role) < roleLevel('moderator')) throw forbidden('space_role');
      const message = await getMessage(channelId, messageId, client);
      if (message.deleted_at) throw notFound('space_message');
      await q(`UPDATE space_messages SET pinned_at=CASE WHEN $2 THEN now() ELSE NULL END WHERE id=$1`, [messageId, pinned], client);
      return { ch, message };
    });
    await activity(ch, messageId, message.parent_id);
    return currentMessage(messageId, me);
  });

  app.put('/space-channels/:channelId/messages/:messageId/reaction', async (req) => {
    const { channelId, messageId } = parse(messageParam, req.params);
    const { emoji, active } = parse(z.object({ emoji: z.string().min(1).max(20).regex(/^[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F\u200D]+$/u), active: z.boolean() }), req.body);
    const me = req.auth!.sub;
    const { ch, message } = await tx(async (client) => {
      const ch = await channelAccess(channelId, me, client, true);
      const message = await getMessage(channelId, messageId, client);
      if (message.deleted_at) throw notFound('space_message');
      if (active) {
        const limit = await one(`SELECT 1 FROM space_reactions WHERE message_id=$1 AND user_id=$2 HAVING count(*)>=12`, [messageId, me], client);
        if (limit) throw badRequest('space_reaction_limit', 'Pro Person sind zwölf Reaktionen pro Nachricht möglich.');
        await q(`INSERT INTO space_reactions (message_id,user_id,emoji) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [messageId, me, emoji], client);
      } else {
        await q(`DELETE FROM space_reactions WHERE message_id=$1 AND user_id=$2 AND emoji=$3`, [messageId, me, emoji], client);
      }
      return { ch, message };
    });
    await activity(ch, messageId, message.parent_id);
    return currentMessage(messageId, me);
  });

  app.put('/space-channels/:channelId/messages/:messageId/vote', async (req) => {
    const { channelId, messageId } = parse(messageParam, req.params);
    const { choice } = parse(z.object({ choice: z.number().int().min(0).max(5) }), req.body);
    const me = req.auth!.sub;
    const { ch, message } = await tx(async (client) => {
      const ch = await channelAccess(channelId, me, client, true);
      const message = await getMessage(channelId, messageId, client);
      if (message.deleted_at || !message.poll_options || choice >= message.poll_options.length) throw badRequest('space_poll_choice');
      await q(
        `INSERT INTO space_poll_votes (message_id,user_id,choice) VALUES ($1,$2,$3)
         ON CONFLICT (message_id,user_id) DO UPDATE SET choice=excluded.choice`, [messageId, me, choice], client,
      );
      return { ch, message };
    });
    await activity(ch, messageId, message.parent_id);
    return currentMessage(messageId, me);
  });

  app.post('/space-channels/:channelId/files', async (req, reply) => {
    const { channelId } = parse(channelParam, req.params);
    const me = req.auth!.sub;
    if (await rateLimited(`space:upload:${me}`, 40, 3600)) throw tooMany();
    writable(await channelAccess(channelId, me));
    const maxBytes = 8 * 1024 * 1024;
    const file = await req.file({ limits: { fileSize: maxBytes, files: 1 } });
    if (!file) throw badRequest('space_file', 'Wähle eine Datei.');
    const data = await file.toBuffer();
    if (file.file.truncated || data.length > maxBytes) throw badRequest('space_file_size', 'Dateien dürfen bis zu 8 MB groß sein.');
    const id = randomUUID();
    const filename = file.filename.replace(/[\p{C}\/\\]/gu, '_').slice(0, 180) || 'Datei';
    await storage.put(uploadKey(id), data, 'application/octet-stream');
    try {
      await q(`INSERT INTO space_files (id,channel_id,uploader_id,filename,size) VALUES ($1,$2,$3,$4,$5)`, [id, channelId, me, filename, data.length]);
    } catch (error) {
      await storage.delete(uploadKey(id)).catch(() => {});
      throw error;
    }
    return reply.code(201).send({ id, name: filename, size: data.length });
  });

  app.get('/space-channels/:channelId/files/:fileId', async (req, reply) => {
    const { channelId, fileId } = parse(channelParam.extend({ fileId: uuid }), req.params);
    await channelAccess(channelId, req.auth!.sub);
    const file = await one<{ filename: string; size: number }>(
      `SELECT f.filename,f.size FROM space_files f JOIN space_messages m ON m.id=f.message_id
       WHERE f.id=$1 AND m.channel_id=$2 AND m.deleted_at IS NULL`, [fileId, channelId],
    );
    if (!file) throw notFound('space_file');
    const { stream } = await storage.get(uploadKey(fileId));
    const encoded = encodeURIComponent(file.filename).replace(/['()*]/g, (char) => '%' + char.charCodeAt(0).toString(16));
    return reply.type('application/octet-stream').headers({
      'Content-Length': file.size, 'Cache-Control': 'private, no-store', 'Content-Disposition': `attachment; filename*=UTF-8''${encoded}`,
    }).send(stream);
  });

  app.post('/space-channels/:channelId/read', async (req) => {
    const { channelId } = parse(channelParam, req.params);
    const { seq } = parse(z.object({ seq: seqSchema }), req.body);
    const me = req.auth!.sub;
    const changed = await tx(async (client) => {
      await channelAccess(channelId, me, client, true);
      return one(
        `INSERT INTO space_reads (channel_id,user_id,seq)
         SELECT channel_id,$2,seq FROM space_messages WHERE channel_id=$1 AND seq=$3
         ON CONFLICT (channel_id,user_id) DO UPDATE SET seq=excluded.seq WHERE space_reads.seq<excluded.seq RETURNING seq`,
        [channelId, me, seq], client,
      );
    });
    if (changed) toUser(me, 'space:read', { channelId });
    return { ok: true };
  });

  app.get('/space-inbox', async (req) => {
    const me = req.auth!.sub;
    const rows = await q(
      `SELECT n.id,n.mentioned,n.read_at AS "readAt",n.created_at AS "createdAt",
         s.id AS "spaceId",s.name AS "spaceName",ch.id AS "channelId", ch.name AS "channelName",
         m.id AS "messageId",m.parent_id AS "threadId",m.author_id AS "authorId",left(m.body,120) AS preview
       FROM space_notifications n JOIN spaces s ON s.id=n.space_id JOIN space_messages m ON m.id=n.message_id
         JOIN space_members sm ON sm.space_id=s.id AND sm.user_id=$1 JOIN space_channels ch ON ch.id=m.channel_id
       WHERE n.user_id=$1 AND m.deleted_at IS NULL AND (NOT ch.staff_only OR sm.role<>'member')
       ORDER BY n.created_at DESC LIMIT 60`, [me],
    );
    const profiles = await profilesFor(me, rows.flatMap((r) => r.authorId ? [r.authorId] : []));
    return { entries: rows.map((r) => ({ ...r, author: profiles.get(r.authorId)?.displayName || 'Verda-Mitglied' })) };
  });

  app.post('/space-inbox/read', async (req) => {
    const { id } = parse(z.object({ id: uuid.optional() }), req.body ?? {});
    const me = req.auth!.sub;
    await q(
      `UPDATE space_notifications SET read_at=now() WHERE user_id=$1 AND read_at IS NULL AND ($2::uuid IS NULL OR id=$2)`, [me, id ?? null],
    );
    toUser(me, 'space:inbox', {});
    return { ok: true };
  });
}
