import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { config } from '../config.js';
import { one, q, tx } from '../db.js';
import { HttpError, forbidden, notFound } from '../lib/http.js';
import { rateLimited } from '../lib/redis.js';
import { activeDevices, DeviceKeyInfo } from './keys.js';
import { onlineDevices, toDevice, toUser } from '../realtime/io.js';
import { hasBlocked } from '../lib/privacy.js';
import { pushToDevices } from './push.js';

export const sendSchema = z.object({
  id: z.string().uuid(),
  chatId: z.string().uuid(),
  kind: z.enum(['pairwise', 'group']),
  class: z.enum(['content', 'control']).default('content'),
  payload: z.string().max(1_000_000).optional(),
  envelopes: z
    .array(z.object({ deviceId: z.string().uuid(), type: z.union([z.literal(1), z.literal(2)]), body: z.string().max(1_000_000) }))
    .max(5000)
    .default([]),
  /** group kind: devices the sender believes are current recipients */
  devices: z.array(z.string().uuid()).max(5000).optional(),
  mentions: z.array(z.string().uuid()).max(1100).optional(),
  /** content hint for notifications: never contains message text */
  notify: z.enum(['message', 'media', 'call', 'none']).default('message'),
  /** pairwise control messages (retry requests, sender-key requests, resends) may address only some devices */
  targeted: z.boolean().default(false),
});
export type SendInput = z.infer<typeof sendSchema>;

export interface Delivery {
  id: string;
  chatId: string;
  seq: number;
  senderId: string | null;
  senderDeviceId: string | null;
  kind: string;
  class: string;
  ts: string;
  expiresAt: string | null;
  deleted: boolean;
  payload: string | null;
  envelope: { type: number; body: string } | null;
  system: unknown;
}

export interface Membership {
  chat_id: string;
  type: 'direct' | 'group' | 'self';
  settings: any;
  disappearing_seconds: number;
  role: string;
  left_at: Date | null;
  max_members: number;
  is_announcement: boolean;
  community_id: string | null;
}

export async function membership(chatId: string, userId: string): Promise<Membership | undefined> {
  return one<Membership>(
    `SELECT c.id AS chat_id, c.type, c.settings, c.disappearing_seconds, c.max_members, c.is_announcement, c.community_id, m.role, m.left_at
       FROM chats c JOIN chat_members m ON m.chat_id=c.id AND m.user_id=$2 WHERE c.id=$1`,
    [chatId, userId],
  );
}

export async function requireActiveMember(chatId: string, userId: string) {
  const m = await membership(chatId, userId);
  if (!m || m.left_at) throw forbidden('not_member', 'Du bist kein Mitglied dieses Chats');
  return m;
}

export async function activeMemberIds(chatId: string): Promise<string[]> {
  return (await q<{ user_id: string }>(`SELECT user_id FROM chat_members WHERE chat_id=$1 AND left_at IS NULL`, [chatId])).map((r) => r.user_id);
}

function toDelivery(r: any): Delivery {
  return {
    id: r.id,
    chatId: r.chat_id,
    seq: Number(r.seq),
    senderId: r.sender_id,
    senderDeviceId: r.sender_device_id,
    kind: r.kind,
    class: r.class,
    ts: new Date(r.created_at).toISOString(),
    expiresAt: r.expires_at ? new Date(r.expires_at).toISOString() : null,
    deleted: !!r.deleted_at,
    payload: r.deleted_at ? null : r.payload,
    envelope: r.envelope && !r.deleted_at ? { type: r.envelope_type, body: r.envelope } : null,
    system: r.system ?? null,
  };
}

export type SendResult =
  | { ok: true; seq: number; ts: string; duplicate?: boolean }
  | { ok: false; error: 'device_mismatch'; missing: DeviceKeyInfo[]; extra: string[] }
  | { ok: false; error: string; message?: string };

/**
 * `scheduled`: a message encrypted earlier and sent now by the server. Devices that joined the chat since get it without
 * a key and ask the sender's device for it (the usual retry); devices that are gone are left out.
 */
export async function sendMessage(sender: { userId: string; deviceId: string }, input: SendInput, opts: { scheduled?: boolean } = {}): Promise<SendResult> {
  const m = await membership(input.chatId, sender.userId);
  if (!m || m.left_at) return { ok: false, error: 'not_member', message: 'Du bist kein Mitglied dieses Chats' };
  if (m.type === 'group' && input.class === 'content' && (m.settings?.onlyAdminsSend || m.is_announcement) && m.role === 'member')
    return { ok: false, error: 'admins_only', message: 'Nur Administratoren können Nachrichten senden' };

  const existing = await one(`SELECT seq, created_at, sender_id FROM messages WHERE id=$1`, [input.id]);
  if (existing) {
    if (existing.sender_id !== sender.userId) return { ok: false, error: 'id_conflict' };
    return { ok: true, seq: Number(existing.seq), ts: new Date(existing.created_at).toISOString(), duplicate: true };
  }
  if (await rateLimited(`msg:${sender.userId}`, config.limits.messagesPerMinute, 60))
    return { ok: false, error: 'rate_limited', message: 'Zu viele Nachrichten. Bitte kurz warten.' };

  const userStatus = await one(`SELECT status, restricted_until FROM users WHERE id=$1`, [sender.userId]);
  if (userStatus?.status === 'banned') return { ok: false, error: 'banned' };

  const memberIds = await activeMemberIds(input.chatId);
  const devices = await activeDevices(memberIds);
  const expected = devices.filter((d) => d.deviceId !== sender.deviceId);
  const expectedIds = new Set(expected.map((d) => d.deviceId));
  const provided = new Set(input.kind === 'pairwise' ? input.envelopes.map((e) => e.deviceId) : input.devices ?? []);
  if (input.kind === 'group' && !input.payload) return { ok: false, error: 'payload_required' };
  if (input.kind === 'group' && m.type !== 'group') return { ok: false, error: 'kind_invalid' };
  const targeted = input.targeted && input.kind === 'pairwise' && input.class === 'control';
  if (input.targeted && !targeted) return { ok: false, error: 'targeted_control_only' };
  const missing = targeted ? [] : expected.filter((d) => !provided.has(d.deviceId));
  const extra = [...provided].filter((id) => !expectedIds.has(id));
  if (!opts.scheduled && (missing.length || extra.length)) return { ok: false, error: 'device_mismatch', missing, extra };

  // direct chat: a peer who blocked the sender silently receives nothing (sender sees a single tick)
  let excludedUsers = new Set<string>();
  if (m.type === 'direct') {
    const peer = memberIds.find((u) => u !== sender.userId);
    if (peer && (await hasBlocked(peer, sender.userId))) excludedUsers.add(peer);
    if (userStatus?.status === 'restricted' && peer) {
      const known = await one(`SELECT 1 FROM contacts WHERE owner_id=$1 AND contact_user_id=$2`, [peer, sender.userId]);
      if (!known) return { ok: false, error: 'restricted', message: 'Dein Konto ist vorübergehend eingeschränkt.' };
    }
  }
  const envByDevice = new Map(input.envelopes.map((e) => [e.deviceId, e]));
  const targets = expected.filter((d) => !excludedUsers.has(d.userId) && (!targeted || provided.has(d.deviceId)));
  if (targeted && !targets.length) return { ok: true, seq: 0, ts: new Date().toISOString() };
  const mentions = (input.mentions ?? []).filter((u) => memberIds.includes(u));

  const row = await tx(async (c) => {
    const s = await c.query(
      `UPDATE chats SET last_seq = last_seq + 1, last_message_at = CASE WHEN $2 = 'content' THEN now() ELSE last_message_at END
        WHERE id=$1 RETURNING last_seq, disappearing_seconds`,
      [input.chatId, input.class],
    );
    const seq = s.rows[0].last_seq;
    const disappearing = input.class === 'content' ? s.rows[0].disappearing_seconds : 0;
    const msg = await c.query(
      `INSERT INTO messages (id, chat_id, seq, sender_id, sender_device_id, kind, class, payload, mentions, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, CASE WHEN $10::int > 0 THEN now() + make_interval(secs => $10::int) END)
       RETURNING *`,
      [input.id, input.chatId, seq, sender.userId, sender.deviceId, input.kind, input.class, input.payload ?? null, mentions.length ? mentions : null, disappearing],
    );
    if (targets.length) {
      await c.query(
        `INSERT INTO message_deliveries (message_id, device_id, user_id, envelope_type, envelope)
         SELECT $1, x.d, x.u, x.t, x.e FROM unnest($2::uuid[], $3::uuid[], $4::smallint[], $5::text[]) AS x(d,u,t,e)`,
        [
          input.id,
          targets.map((t) => t.deviceId),
          targets.map((t) => t.userId),
          targets.map((t) => envByDevice.get(t.deviceId)?.type ?? null),
          targets.map((t) => envByDevice.get(t.deviceId)?.body ?? null),
        ],
      );
    }
    if (input.class === 'content')
      await c.query(`INSERT INTO stats_daily (day, messages) VALUES (current_date, 1) ON CONFLICT (day) DO UPDATE SET messages = stats_daily.messages + 1`);
    return msg.rows[0];
  });

  for (const t of targets) {
    const env = envByDevice.get(t.deviceId);
    toDevice(t.deviceId, 'msg:new', toDelivery({ ...row, envelope_type: env?.type, envelope: env?.body }));
  }
  if (input.class === 'content' && input.notify !== 'none') {
    void notifyOffline(input.chatId, sender.userId, targets, mentions, input.notify).catch((e) => console.error('[push]', e));
    void import('./business.js').then((b) => b.onCustomerMessage(input.chatId, sender.userId, m.type)).catch(() => {});
  }
  return { ok: true, seq: Number(row.seq), ts: new Date(row.created_at).toISOString() };
}

async function notifyOffline(chatId: string, senderId: string, targets: DeviceKeyInfo[], mentions: string[], hint: string) {
  const online = await onlineDevices(targets.map((t) => t.deviceId));
  const offline = targets.filter((t) => !online.has(t.deviceId) && t.userId !== senderId);
  if (!offline.length) return;
  const users = [...new Set(offline.map((t) => t.userId))];
  const states = await q(
    `SELECT m.user_id, m.muted_until, c.type, c.name, (SELECT display_name FROM users WHERE id=$2) AS sender_name,
            (SELECT name FROM contacts WHERE owner_id=m.user_id AND contact_user_id=$2) AS contact_name,
            (SELECT data->'notifications' FROM user_settings WHERE user_id=m.user_id) AS notify
       FROM chat_members m JOIN chats c ON c.id=m.chat_id WHERE m.chat_id=$1 AND m.user_id = ANY($3::uuid[])`,
    [chatId, senderId, users],
  );
  for (const s of states) {
    const muted = s.muted_until && new Date(s.muted_until) > new Date();
    if (muted && !mentions.includes(s.user_id)) continue;
    // notifications for chats or groups turned off in the settings (as the app itself does)
    if ((s.type === 'group' ? s.notify?.groups : s.notify?.messages) === false) continue;
    const from = s.contact_name || s.sender_name || 'Jemand';
    const body = hint === 'media' ? '📎 Medien' : 'Neue Nachricht';
    await pushToDevices(
      offline.filter((t) => t.userId === s.user_id).map((t) => t.deviceId),
      {
        type: 'message',
        title: s.type === 'group' ? `${s.name}` : from,
        body: s.type === 'group' ? `${from}: ${body}` : body,
        chatId,
        tag: chatId,
      },
    );
  }
}

/** Server-originated messages (group events, business auto replies). Not E2EE: contain no private content. */
export async function postSystemMessage(chatId: string, actorId: string | null, system: Record<string, unknown>, kind: 'system' | 'business' = 'system') {
  const memberIds = await activeMemberIds(chatId);
  const devices = await activeDevices(memberIds);
  const id = randomUUID();
  const row = await tx(async (c) => {
    const s = await c.query(`UPDATE chats SET last_seq = last_seq + 1, last_message_at = now() WHERE id=$1 RETURNING last_seq`, [chatId]);
    const msg = await c.query(
      `INSERT INTO messages (id, chat_id, seq, sender_id, kind, class, system) VALUES ($1,$2,$3,$4,$5,'content',$6) RETURNING *`,
      [id, chatId, s.rows[0].last_seq, actorId, kind, system],
    );
    if (devices.length)
      await c.query(
        `INSERT INTO message_deliveries (message_id, device_id, user_id) SELECT $1, x.d, x.u FROM unnest($2::uuid[], $3::uuid[]) AS x(d,u)`,
        [id, devices.map((d) => d.deviceId), devices.map((d) => d.userId)],
      );
    return msg.rows[0];
  });
  const d = toDelivery(row);
  for (const dev of devices) toDevice(dev.deviceId, 'msg:new', d);
  return d;
}

export async function pullPending(deviceId: string, limit = 200): Promise<Delivery[]> {
  const rows = await q(
    `SELECT m.*, d.envelope_type, d.envelope FROM message_deliveries d JOIN messages m ON m.id=d.message_id
      WHERE d.device_id=$1 AND d.delivered_at IS NULL ORDER BY m.created_at, m.seq LIMIT $2`,
    [deviceId, Math.min(limit, 500)],
  );
  return rows.map(toDelivery);
}

/** Device confirms it stored the messages → delete ciphertext, emit "delivered" receipts. */
export async function ackDelivered(userId: string, deviceId: string, ids: string[]) {
  if (!ids.length) return;
  const done = await q<{ message_id: string }>(
    `UPDATE message_deliveries SET delivered_at=now(), envelope=NULL WHERE message_id = ANY($1::uuid[]) AND device_id=$2 AND delivered_at IS NULL RETURNING message_id`,
    [ids, deviceId],
  );
  if (!done.length) return;
  const msgIds = done.map((d) => d.message_id);
  const fresh = await q(
    `WITH ins AS (
       INSERT INTO message_receipts (message_id, user_id, delivered_at)
       SELECT m.id, $2, now() FROM messages m
        WHERE m.id = ANY($1::uuid[]) AND m.class='content' AND m.kind IN ('pairwise','group') AND m.sender_id IS DISTINCT FROM $2
       ON CONFLICT (message_id, user_id) DO NOTHING RETURNING message_id, delivered_at)
     SELECT ins.message_id, ins.delivered_at, m.sender_id, m.chat_id FROM ins JOIN messages m ON m.id = ins.message_id`,
    [msgIds, userId],
  );
  emitReceipts(fresh, userId, 'delivered');
  await q(
    `UPDATE messages SET payload=NULL WHERE id = ANY($1::uuid[]) AND payload IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM message_deliveries d WHERE d.message_id = messages.id AND d.delivered_at IS NULL)`,
    [msgIds],
  );
}

function emitReceipts(rows: any[], readerId: string, type: 'delivered' | 'read' | 'played') {
  const bySender = new Map<string, { chatId: string; ids: string[]; at: string }[]>();
  for (const r of rows) {
    if (!r.sender_id || r.sender_id === readerId) continue;
    const list = bySender.get(r.sender_id) ?? [];
    let entry = list.find((e) => e.chatId === r.chat_id);
    if (!entry) list.push((entry = { chatId: r.chat_id, ids: [], at: new Date().toISOString() }));
    entry.ids.push(r.message_id);
    bySender.set(r.sender_id, list);
  }
  for (const [sender, list] of bySender) for (const e of list) toUser(sender, 'receipt', { chatId: e.chatId, messageIds: e.ids, userId: readerId, type, at: e.at });
}

export async function markRead(userId: string, chatId: string, seq: number) {
  const m = await membership(chatId, userId);
  if (!m) return;
  const prev = await one<{ last_read_seq: number }>(`SELECT last_read_seq FROM chat_members WHERE chat_id=$1 AND user_id=$2`, [chatId, userId]);
  await q(`UPDATE chat_members SET last_read_seq = greatest(last_read_seq, $3), marked_unread=false WHERE chat_id=$1 AND user_id=$2`, [chatId, userId, seq]);
  toUser(userId, 'chat:read', { chatId, seq });
  // direct chats: read receipts are reciprocal (both participants must have them enabled)
  const sendReceipts = m.type === 'group' || (await receiptsEnabled(chatId));
  const rows = await q(
    `WITH target AS (
        SELECT id, sender_id, chat_id FROM messages
         WHERE chat_id=$1 AND seq > $3 AND seq <= $4 AND class='content' AND kind IN ('pairwise','group') AND sender_id IS DISTINCT FROM $2)
     , up AS (
        INSERT INTO message_receipts (message_id, user_id, delivered_at, read_at)
        SELECT id, $2, now(), now() FROM target
        ON CONFLICT (message_id, user_id) DO UPDATE SET read_at = coalesce(message_receipts.read_at, now()),
                                                      delivered_at = coalesce(message_receipts.delivered_at, now())
        RETURNING message_id)
     SELECT t.id AS message_id, t.sender_id, t.chat_id FROM target t JOIN up ON up.message_id = t.id`,
    [chatId, userId, prev?.last_read_seq ?? 0, seq],
  );
  if (sendReceipts) emitReceipts(rows, userId, 'read');
}

export async function receiptsEnabled(chatId: string): Promise<boolean> {
  const rows = await q(
    `SELECT coalesce(p.read_receipts, true) AS on FROM chat_members cm LEFT JOIN user_privacy p ON p.user_id = cm.user_id
      WHERE cm.chat_id=$1 AND cm.left_at IS NULL`,
    [chatId],
  );
  return rows.every((r) => r.on);
}

export async function markPlayed(userId: string, messageId: string) {
  const r = await one(
    `WITH up AS (UPDATE message_receipts SET played_at = coalesce(played_at, now()), read_at = coalesce(read_at, now())
                  WHERE message_id=$1 AND user_id=$2 RETURNING message_id)
     SELECT m.id AS message_id, m.sender_id, m.chat_id FROM messages m JOIN up ON up.message_id=m.id`,
    [messageId, userId],
  );
  if (!r) return;
  const chat = await one(`SELECT type FROM chats WHERE id=$1`, [r.chat_id]);
  if (chat?.type === 'direct' && !(await receiptsEnabled(r.chat_id))) return;
  emitReceipts([r], userId, 'played');
}

/** Server side of "delete for everyone": stop delivering the original ciphertext. */
export async function deleteForEveryone(userId: string, chatId: string, messageId: string) {
  const m = await requireActiveMember(chatId, userId);
  const msg = await one(`SELECT sender_id, created_at FROM messages WHERE id=$1 AND chat_id=$2`, [messageId, chatId]);
  if (!msg) throw notFound();
  const isAdmin = m.type === 'group' && m.role !== 'member';
  if (msg.sender_id !== userId && !isAdmin) throw forbidden('not_allowed');
  if (Date.now() - new Date(msg.created_at).getTime() > 2 * 86400_000 + 12 * 3600_000) throw new HttpError(400, 'too_old', 'Zu alt zum Löschen für alle');
  await q(`UPDATE messages SET deleted_at=now(), payload=NULL WHERE id=$1`, [messageId]);
  await q(`UPDATE message_deliveries SET envelope=NULL WHERE message_id=$1 AND delivered_at IS NULL`, [messageId]);
  return { ok: true };
}

/** Batch receipt state of own messages (clients refresh ticks after being offline). */
export async function batchReceipts(userId: string, chatId: string, messageIds: string[]) {
  const m = await membership(chatId, userId);
  if (!m) throw forbidden('not_member');
  const rows = await q(
    `SELECT r.message_id, r.user_id, r.delivered_at, r.read_at, r.played_at
       FROM message_receipts r JOIN messages msg ON msg.id = r.message_id
      WHERE r.message_id = ANY($1::uuid[]) AND msg.chat_id=$2 AND msg.sender_id=$3`,
    [messageIds, chatId, userId],
  );
  const hideRead = m.type === 'direct' && !(await receiptsEnabled(chatId));
  const out = new Map<string, { id: string; delivered: string[]; read: string[]; played: string[] }>();
  for (const r of rows) {
    const e = out.get(r.message_id) ?? { id: r.message_id as string, delivered: [] as string[], read: [] as string[], played: [] as string[] };
    if (r.delivered_at) e.delivered.push(r.user_id);
    if (r.read_at && !hideRead) e.read.push(r.user_id);
    if (r.played_at && !hideRead) e.played.push(r.user_id);
    out.set(r.message_id, e);
  }
  return [...out.values()];
}

export async function messageReceipts(userId: string, chatId: string, messageId: string) {
  await requireActiveMember(chatId, userId);
  const msg = await one(`SELECT sender_id, created_at FROM messages WHERE id=$1 AND chat_id=$2`, [messageId, chatId]);
  if (!msg) throw notFound();
  if (msg.sender_id !== userId) throw forbidden();
  const rows = await q(
    `SELECT r.user_id AS "userId", r.delivered_at AS "deliveredAt", r.read_at AS "readAt", r.played_at AS "playedAt",
            coalesce(p.read_receipts, true) AS "receiptsOn"
       FROM message_receipts r LEFT JOIN user_privacy p ON p.user_id = r.user_id WHERE r.message_id=$1`,
    [messageId],
  );
  const chat = await one(`SELECT type FROM chats WHERE id=$1`, [chatId]);
  // in direct chats, read times are only visible when both participants have read receipts enabled
  const hideRead = chat.type === 'direct' && !(await receiptsEnabled(chatId));
  return {
    sentAt: msg.created_at,
    recipients: rows.map((r) => (hideRead ? { ...r, readAt: null, playedAt: null } : r)),
    memberCount: (await activeMemberIds(chatId)).length - 1,
  };
}
