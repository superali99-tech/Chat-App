/**
 * Voice/video calls: WebRTC with signaling over Socket.IO.
 * 1:1 and group calls use a full mesh of peer connections (DTLS-SRTP, end-to-end between peers).
 * SDP/ICE messages from registered users are relayed opaquely; clients may wrap them in their
 * E2EE session (see web client). TURN credentials are short-lived (coturn REST API scheme).
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { config } from '../config.js';
import { one, q, tx, type Queryable } from '../db.js';
import { badRequest, forbidden, notFound, parse, tooMany } from '../lib/http.js';
import { requireAuth, signGuest } from '../lib/auth.js';
import { rateLimited } from '../lib/redis.js';
import { profilesFor } from '../lib/privacy.js';
import { room, toRoom, toUser, getIO } from '../realtime/io.js';
import { onDisconnect, safe, socketHandlers, AppSocket } from '../realtime/gateway.js';
import { activeMemberIds, membership, postSystemMessage } from './messages.js';
import { getOrCreateDirect } from './chats.js';
import { pushToUsers } from './push.js';
import { featureSwitchedOn, featureDisabled, requireFeature } from '../lib/features.js';
import { channelAccess, channelAudience } from '../lib/spaceAccess.js';

export function iceServers(userId: string, relayOnly = false) {
  const servers: { urls: string[]; username?: string; credential?: string }[] = [];
  if (!relayOnly && config.turn.stunUrls.length) servers.push({ urls: config.turn.stunUrls });
  if (config.turn.turnUrls.length && config.turn.turnSecret) {
    const username = `${Math.floor(Date.now() / 1000) + config.turn.ttlSec}:${userId}`;
    const credential = createHmac('sha1', config.turn.turnSecret).update(username).digest('base64');
    servers.push({ urls: config.turn.turnUrls, username, credential });
  }
  return { iceServers: servers, iceTransportPolicy: relayOnly && config.turn.turnUrls.length ? 'relay' : 'all', turnConfigured: config.turn.turnUrls.length > 0 };
}

interface Participant {
  key: string; // userId or guest id
  userId: string | null;
  guestName?: string;
  socketId: string;
  deviceId: string | null;
  muted: boolean;
  video: boolean;
  screen: boolean;
}

async function callRow(callId: string) {
  return one(`SELECT * FROM calls WHERE id=$1`, [callId]);
}

async function participantsOf(callId: string) {
  return q(
    `SELECT user_id, guest_id, guest_name, status, joined_at, left_at FROM call_participants WHERE call_id=$1`,
    [callId],
  );
}

/** live state of connected participants: stored in socket rooms; we query sockets in the call room */
async function liveParticipants(callId: string): Promise<Participant[]> {
  const sockets = await getIO().in(room.call(callId)).fetchSockets();
  return sockets.map((s) => (s.data as any).call as Participant).filter(Boolean);
}

export async function spaceVoiceRoster(channelIds: string[]) {
  if (!channelIds.length) return {} as Record<string, string[]>;
  const calls = await q<{ id: string; space_channel_id: string }>(
    'SELECT id,space_channel_id FROM calls WHERE space_channel_id=ANY($1::uuid[]) AND status=\'active\'',
    [channelIds],
  );
  const entries = await Promise.all(calls.map(async (call) => {
    const participants = await liveParticipants(call.id);
    return [call.space_channel_id, [...new Set(participants.flatMap((p) => p.userId ? [p.userId] : []))]] as const;
  }));
  return Object.fromEntries(entries);
}

async function updateSpaceVoice(channelId: string) {
  const [roster, users] = await Promise.all([spaceVoiceRoster([channelId]), channelAudience(channelId)]);
  toUser(users, 'space:voice', { channelId, userIds: roster[channelId] ?? [] });
}

export async function closeSpaceVoice(callIds: string[], filter?: { userId?: string; staffOnly?: boolean }) {
  for (const id of callIds) {
    const call = await callRow(id);
    const audience = filter?.staffOnly && call ? new Set(await channelAudience(call.space_channel_id)) : null;
    const sockets = await getIO().in(room.call(id)).fetchSockets();
    for (const socket of sockets) {
      const { userId } = socket.data;
      if ((filter?.userId && filter.userId !== userId) || audience?.has(userId)) continue;
      await socket.leave(room.call(id));
      socket.emit('call:ended', { callId: id, reason: 'ended' });
      toRoom(room.call(id), 'call:participant-left', { callId: id, socketId: socket.id, reason: 'left' });
      await q("UPDATE call_participants SET status='left', left_at=now() WHERE call_id=$1 AND user_id=$2", [id, userId]);
    }
    if (call) {
      await endCallIfEmpty(id);
      await updateSpaceVoice(call.space_channel_id);
    }
  }
}

export async function expireRingingCalls() {
  const expired = await q(
    `UPDATE calls SET status='missed', ended_at=now() WHERE status='ringing' AND link_code IS NULL AND created_at < now() - make_interval(secs => $1) RETURNING *`,
    [config.calls.ringTimeoutSec],
  );
  for (const c of expired) await finalizeMissed(c);
}

async function pushMissed(c: any, userIds: string[]) {
  const caller = await one(`SELECT display_name FROM users WHERE id=$1`, [c.initiator_id]);
  void pushToUsers(userIds, {
    type: 'missed_call',
    title: 'Verpasster Anruf',
    body: `${caller?.display_name ?? 'Unbekannt'} (${c.media === 'video' ? 'Video' : 'Sprache'})`,
    callId: c.id,
    chatId: c.chat_id ?? undefined,
    tag: `call-${c.id}`,
  });
}

/** Stops the ringing on a person's phones: the call was answered on another device, or declined. Android only. */
function stopRinging(userId: string, callId: string) {
  void pushToUsers([userId], { type: 'call_cancel', title: '', body: '', callId, tag: `call-${callId}` }, { providers: ['fcm'] });
}

/**
 * Lets the incoming call notification decline the call: the phone may have no valid sign-in at that moment (the app
 * was closed for a long time), so the push carries this token, good for this one call and person.
 */
export function declineToken(callId: string, userId: string) {
  return createHmac('sha256', config.jwtSecret).update(`call-decline:${callId}:${userId}`).digest('base64url');
}

/** Declines a ringing call for a person: in a one-to-one call that ends it. */
async function declineCall(callId: string, userId: string, busy: boolean) {
  const c = await callRow(callId);
  if (!c) return false;
  await q(`UPDATE call_participants SET status='declined' WHERE call_id=$1 AND user_id=$2 AND status='ringing'`, [callId, userId]);
  toUser(userId, 'call:handled', { callId });
  stopRinging(userId, callId);
  // a one-to-one call that still rings ends; a late tap on an old notification leaves a running call alone
  const ended = !c.is_group && (await one(`UPDATE calls SET status='declined', ended_at=now() WHERE id=$1 AND status='ringing' RETURNING id`, [callId]));
  if (ended) {
    toUser(c.initiator_id, 'call:ended', { callId, reason: busy ? 'busy' : 'declined' });
    toRoom(room.call(callId), 'call:ended', { callId, reason: busy ? 'busy' : 'declined' });
    if (c.chat_id) await postSystemMessage(c.chat_id, c.initiator_id, { type: 'call', callId: c.id, media: c.media, outcome: 'declined' });
  }
  return true;
}

async function finalizeMissed(c: any) {
  const missed = await q(
    `UPDATE call_participants SET status='missed' WHERE call_id=$1 AND status='ringing' AND user_id IS NOT NULL RETURNING user_id`,
    [c.id],
  );
  const ids = missed.map((m) => m.user_id);
  toUser([...ids, c.initiator_id], 'call:ended', { callId: c.id, reason: 'missed' });
  if (ids.length) await pushMissed(c, ids);
  if (c.chat_id) await postSystemMessage(c.chat_id, c.initiator_id, { type: 'call', callId: c.id, media: c.media, outcome: 'missed' });
}

async function endCallIfEmpty(callId: string) {
  const live = await liveParticipants(callId);
  if (live.length > 0) return;
  const c = await one(`UPDATE calls SET status='ended', ended_at=now() WHERE id=$1 AND status IN ('active','ringing') RETURNING *`, [callId]);
  if (!c) return;
  const missed = await q(`UPDATE call_participants SET status='missed' WHERE call_id=$1 AND status='ringing' AND user_id IS NOT NULL RETURNING user_id`, [callId]);
  await q(`UPDATE call_participants SET left_at=coalesce(left_at, now()) WHERE call_id=$1`, [callId]);
  const all = (await participantsOf(callId)).map((p) => p.user_id).filter(Boolean);
  toUser(all, 'call:ended', { callId, reason: 'ended' });
  // the caller hung up while it was still ringing: the phones stop ringing and show a missed call
  if (missed.length) await pushMissed(c, missed.map((m) => m.user_id));
  if (c.chat_id && c.started_at) {
    const duration = Math.round((Date.now() - new Date(c.started_at).getTime()) / 1000);
    await postSystemMessage(c.chat_id, c.initiator_id, { type: 'call', callId, media: c.media, outcome: 'completed', duration });
  }
}

function registerSocket(socket: AppSocket) {
  const { userId, guest } = socket.data;

  socket.on(
    'call:join',
    safe(async (data) => {
      const d = z.object({ callId: z.string().uuid(), video: z.boolean().default(false), muted: z.boolean().default(false) }).parse(data);
      const join = async (c: Awaited<ReturnType<typeof callRow>>, client?: Queryable) => {
        if (!c || ['ended', 'missed', 'declined'].includes(c.status)) return { ok: false, error: 'call_ended' };
        if (c.space_channel_id) {
          if (guest) return { ok: false, error: 'forbidden' };
          await channelAccess(c.space_channel_id, userId, client);
        } else if (guest) {
          if ((socket.data.claims as any).callId !== d.callId) return { ok: false, error: 'forbidden' };
        } else {
          const p = await one(`SELECT 1 FROM call_participants WHERE call_id=$1 AND user_id=$2`, [d.callId, userId]);
          const viaLink = c.link_code && (!c.link_expires_at || new Date(c.link_expires_at) > new Date());
          const viaChat = c.chat_id && (await membership(c.chat_id, userId))?.left_at === null;
          if (!p && !viaLink && !viaChat) return { ok: false, error: 'forbidden' };
        }
        const live = await liveParticipants(d.callId);
        if (live.length >= config.calls.maxParticipants) return { ok: false, error: 'call_full' };
        const me: Participant = {
          key: guest ? `guest:${userId}` : userId,
          userId: guest ? null : userId,
          guestName: guest ? (socket.data.claims as any).name : undefined,
          socketId: socket.id,
          deviceId: socket.data.deviceId,
          muted: d.muted,
          video: d.video,
          screen: false,
        };
        (socket.data as any).call = me;
        (socket.data as any).callId = d.callId;
        await socket.join(room.call(d.callId));
        if (guest) {
          await q(
            `INSERT INTO call_participants (call_id, guest_id, guest_name, status, joined_at) VALUES ($1,$2,$3,'joined',now())
             ON CONFLICT (call_id, guest_id) WHERE guest_id IS NOT NULL DO UPDATE SET status='joined', joined_at=now(), left_at=NULL`,
            [d.callId, userId, me.guestName], client,
          );
        } else {
          await q(
            `INSERT INTO call_participants (call_id, user_id, status, joined_at) VALUES ($1,$2,'joined',now())
             ON CONFLICT (call_id, user_id) WHERE user_id IS NOT NULL DO UPDATE SET status='joined', joined_at=coalesce(call_participants.joined_at, now()), left_at=NULL`,
            [d.callId, userId], client,
          );
          if (!c.space_channel_id) {
            toUser(userId, 'call:handled', { callId: d.callId, deviceId: socket.data.deviceId }); // stop ringing on other devices
            if (userId !== c.initiator_id) stopRinging(userId, d.callId);
          }
        }
        if (c.status === 'ringing' && live.length >= 1) await q(`UPDATE calls SET status='active', started_at=now() WHERE id=$1`, [d.callId]);
        socket.to(room.call(d.callId)).emit('call:participant-joined', { callId: d.callId, participant: me });
        const relayOnly = !guest && !!(await one(`SELECT 1 FROM user_privacy WHERE user_id=$1 AND protect_ip_in_calls`, [userId], client));
        // the new participant creates offers to everyone already in the call (avoids glare)
        return { ok: true, call: callOut(c), participants: live, self: me, ice: iceServers(userId, relayOnly) };
      };
      const call = await callRow(d.callId);
      if (!call?.space_channel_id) return join(call);
      // A room join must see earlier participants before deciding who sends WebRTC offers.
      const joined = await tx(async (client) => join(await one('SELECT * FROM calls WHERE id=$1 FOR UPDATE', [d.callId], client), client));
      if (joined.ok) await updateSpaceVoice(call.space_channel_id);
      return joined;
    }),
  );

  socket.on(
    'call:signal',
    safe(async (data) => {
      const d = z
        .object({ callId: z.string().uuid(), to: z.string(), data: z.any() })
        .parse(data);
      if (!socket.rooms.has(room.call(d.callId)) || (socket.data as any).callId !== d.callId) return { ok: false, error: 'not_in_call' };
      const live = await getIO().in(room.call(d.callId)).fetchSockets();
      const target = live.find((s) => (s.data as any).call?.socketId === d.to);
      if (!target) return { ok: false, error: 'peer_gone' };
      target.emit('call:signal', { callId: d.callId, from: socket.id, fromKey: (socket.data as any).call.key, data: d.data });
      return { ok: true };
    }),
  );

  socket.on(
    'call:state',
    safe(async (data) => {
      const d = z.object({ callId: z.string().uuid(), muted: z.boolean().optional(), video: z.boolean().optional(), screen: z.boolean().optional(), speaking: z.boolean().optional() }).parse(data);
      const me = (socket.data as any).call as Participant | undefined;
      if (!me || !socket.rooms.has(room.call(d.callId)) || (socket.data as any).callId !== d.callId) return { ok: false };
      Object.assign(me, { muted: d.muted ?? me.muted, video: d.video ?? me.video, screen: d.screen ?? me.screen });
      socket.to(room.call(d.callId)).emit('call:state', { ...d, socketId: socket.id });
      return { ok: true };
    }),
  );

  const leave = async (reason = 'left') => {
    const callId = (socket.data as any).callId as string | undefined;
    if (!callId) return;
    delete (socket.data as any).callId;
    delete (socket.data as any).call;
    await socket.leave(room.call(callId));
    if (guest) await q(`UPDATE call_participants SET status='left', left_at=now() WHERE call_id=$1 AND guest_id=$2`, [callId, userId]);
    else await q(`UPDATE call_participants SET status='left', left_at=now() WHERE call_id=$1 AND user_id=$2 AND status='joined'`, [callId, userId]);
    toRoom(room.call(callId), 'call:participant-left', { callId, socketId: socket.id, reason });
    const call = await callRow(callId);
    if (call?.space_channel_id) await updateSpaceVoice(call.space_channel_id);
    setTimeout(() => void endCallIfEmpty(callId).catch(() => {}), 1500);
  };

  socket.on('call:leave', safe(async () => (await leave(), { ok: true })));
  onDisconnect(socket, 'call', () => leave('disconnected'));

  socket.on(
    'call:decline',
    safe(async (data) => {
      const d = z.object({ callId: z.string().uuid(), busy: z.boolean().default(false) }).parse(data);
      if (guest) return { ok: false };
      if ((await callRow(d.callId))?.space_channel_id) return { ok: false, error: 'forbidden' };
      return { ok: await declineCall(d.callId, userId, d.busy) };
    }),
  );
}

socketHandlers.push(registerSocket);

function callOut(c: any) {
  return {
    id: c.id,
    chatId: c.chat_id,
    spaceChannelId: c.space_channel_id ?? undefined,
    initiatorId: c.initiator_id,
    media: c.media,
    isGroup: c.is_group,
    status: c.status,
    link: c.link_code ? `${config.publicUrl}/call/${c.link_code}` : null,
    createdAt: c.created_at,
    startedAt: c.started_at,
    endedAt: c.ended_at,
  };
}

/** respect blocks and "silence unknown callers" */
async function filterCallees(me: string, invitees: string[]) {
  const allowed: string[] = [];
  const silenced: string[] = [];
  for (const u of invitees) {
    const r = await one(
      `SELECT EXISTS(SELECT 1 FROM blocks WHERE blocker_id=$1 AND blocked_id=$2) AS blocked,
              EXISTS(SELECT 1 FROM blocks WHERE blocker_id=$2 AND blocked_id=$1) AS blocked_by_me,
              coalesce((SELECT silence_unknown_callers FROM user_privacy WHERE user_id=$1), false) AS silence,
              EXISTS(SELECT 1 FROM contacts WHERE owner_id=$1 AND contact_user_id=$2) AS known,
              EXISTS(SELECT 1 FROM users WHERE id=$1 AND status IN ('active','restricted')) AS exists`,
      [u, me],
    );
    if (!r?.exists || r.blocked || r.blocked_by_me) continue;
    if (r.silence && !r.known) silenced.push(u);
    else allowed.push(u);
  }
  return { allowed, silenced };
}

async function ringUsers(c: any, me: string, allowed: string[]) {
  const caller = (await profilesFor(me, [me])).get(me);
  const chat = c.chat_id ? await one(`SELECT name, type, avatar_url FROM chats WHERE id=$1`, [c.chat_id]) : null;
  const payload = {
    call: callOut(c),
    caller: { id: me, displayName: caller?.displayName, avatarUrl: caller?.avatarUrl },
    chat: chat ? { id: c.chat_id, name: chat.name, type: chat.type, avatarUrl: chat.avatar_url } : null,
  };
  // the name each person saved for the caller ("Anruf von Alex"), and who turned call notifications off
  const [contacts, quiet] = await Promise.all([
    q(`SELECT owner_id, name FROM contacts WHERE contact_user_id=$1 AND owner_id = ANY($2::uuid[]) AND name IS NOT NULL`, [me, allowed]),
    q(`SELECT user_id FROM user_settings WHERE user_id = ANY($1::uuid[]) AND data->'notifications'->>'calls' = 'false'`, [allowed]),
  ]);
  const savedName = new Map(contacts.map((r) => [r.owner_id as string, r.name as string]));
  const noPush = new Set(quiet.map((r) => r.user_id as string));
  const group = chat?.type === 'group' || !!c.is_group;
  for (const u of allowed) {
    // the token lets the phone's call screen decline the call, also when the app is closed
    const token = declineToken(c.id, u);
    toUser(u, 'call:incoming', { ...payload, declineToken: token });
    if (noPush.has(u)) continue;
    const name = savedName.get(u) || caller?.displayName || 'Unbekannt';
    void pushToUsers([u], {
      type: 'call',
      title: group ? `${chat?.name ?? 'Gruppenanruf'}` : name,
      body: group ? `${name} ruft an` : c.media === 'video' ? 'Eingehender Videoanruf' : 'Eingehender Sprachanruf',
      callId: c.id,
      chatId: c.chat_id ?? undefined,
      tag: `call-${c.id}`,
      media: c.media === 'video' ? 'video' : 'audio',
      group,
      uid: u,
      declineToken: token,
    });
  }
}

export default async function callRoutes(app: FastifyInstance) {
  app.post('/space-channels/:id/voice', { preHandler: requireAuth }, async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    const me = req.auth!.sub;
    if (await rateLimited(`space:voice:${me}`, 30, 600)) throw tooMany();
    const call = await tx(async (client) => {
      const channel = await channelAccess(id, me, client, true);
      if (channel.kind !== 'voice') throw badRequest('not_voice_channel', 'Dieser Kanal ist kein Sprachkanal.');
      const active = await one("SELECT * FROM calls WHERE space_channel_id=$1 AND status='active'", [id], client);
      return active ?? one(
        "INSERT INTO calls (space_channel_id,initiator_id,media,is_group,status,started_at) VALUES ($1,$2,'audio',true,'active',now()) RETURNING *",
        [id, me], client,
      );
    });
    return callOut(call);
  });

  app.get('/calls/ice', { preHandler: requireAuth, config: { summary: 'STUN/TURN servers with short-lived credentials' } }, async (req) => {
    const p = await one(`SELECT protect_ip_in_calls FROM user_privacy WHERE user_id=$1`, [req.auth!.sub]);
    return iceServers(req.auth!.sub, !!p?.protect_ip_in_calls);
  });

  app.post('/calls', { preHandler: requireAuth, config: { summary: 'Start a call (rings recipients)' } }, async (req) => {
    const body = parse(
      z.object({ chatId: z.string().uuid().optional(), userIds: z.array(z.string().uuid()).max(31).optional(), media: z.enum(['audio', 'video']).default('audio') }),
      req.body,
    );
    const me = req.auth!.sub;
    if (await rateLimited(`call:${me}`, 30, 600)) throw tooMany();
    let chatId = body.chatId ?? null;
    let invitees: string[] = [];
    let isGroup = false;
    if (chatId) {
      const m = await membership(chatId, me);
      if (!m || m.left_at) throw forbidden('not_member');
      const members = await activeMemberIds(chatId);
      invitees = (body.userIds?.length ? body.userIds.filter((u) => members.includes(u)) : members).filter((u) => u !== me);
      isGroup = m.type === 'group';
      if (isGroup && invitees.length + 1 > config.calls.maxParticipants) invitees = invitees.slice(0, config.calls.maxParticipants - 1);
    } else if (body.userIds?.length) {
      invitees = body.userIds.filter((u) => u !== me);
      isGroup = invitees.length > 1;
      if (invitees.length === 1) chatId = await getOrCreateDirect(me, invitees[0]);
    } else throw badRequest('no_recipients');
    if (isGroup) await requireFeature('group_calls', me);
    const { allowed, silenced } = await filterCallees(me, invitees);
    const c = await one(`INSERT INTO calls (chat_id, initiator_id, media, is_group) VALUES ($1,$2,$3,$4) RETURNING *`, [chatId, me, body.media, isGroup]);
    await q(`INSERT INTO call_participants (call_id, user_id, status) VALUES ($1,$2,'joined')`, [c.id, me]);
    for (const u of [...allowed, ...silenced]) await q(`INSERT INTO call_participants (call_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [c.id, u]);
    await q(`INSERT INTO stats_daily (day, calls) VALUES (current_date, 1) ON CONFLICT (day) DO UPDATE SET calls = stats_daily.calls + 1`);
    await ringUsers(c, me, allowed);
    return { call: callOut(c), ringing: allowed.length, silenced: silenced.length };
  });

  app.post('/calls/:id/push-decline', { config: { summary: 'Decline from the incoming call notification (token from the push)' } }, async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    const body = parse(z.object({ uid: z.string().uuid(), token: z.string().min(20).max(100) }), req.body);
    if (await rateLimited(`push-decline:${req.ip}`, 30, 600)) throw tooMany();
    const want = Buffer.from(declineToken(id, body.uid));
    const got = Buffer.from(body.token);
    if (want.length !== got.length || !timingSafeEqual(want, got)) throw forbidden('invalid_token');
    if (!(await declineCall(id, body.uid, false))) throw notFound('call');
    return { ok: true };
  });

  app.post('/calls/:id/invite', { preHandler: requireAuth, config: { summary: 'Ring additional people into a running call' } }, async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    const body = parse(z.object({ userIds: z.array(z.string().uuid()).min(1).max(31) }), req.body);
    const me = req.auth!.sub;
    await requireFeature('group_calls', me);
    if (await rateLimited(`call-invite:${me}`, 60, 600)) throw tooMany();
    let c = await callRow(id);
    if (!c || ['ended', 'missed', 'declined'].includes(c.status)) throw badRequest('call_ended', 'Der Anruf ist bereits beendet.');
    if (c.space_channel_id) throw forbidden('space_channel', 'Teile stattdessen eine Server-Einladung.');
    const mine = await one(`SELECT 1 FROM call_participants WHERE call_id=$1 AND user_id=$2 AND status='joined'`, [id, me]);
    if (!mine) throw forbidden('not_in_call');
    const total = await one(`SELECT count(*)::int AS n FROM call_participants WHERE call_id=$1 AND status IN ('joined','ringing')`, [id]);
    const free = Math.max(0, config.calls.maxParticipants - total.n);
    const { allowed, silenced } = await filterCallees(me, body.userIds.filter((u) => u !== me).slice(0, free));
    for (const u of [...allowed, ...silenced])
      await q(
        `INSERT INTO call_participants (call_id, user_id) VALUES ($1,$2)
         ON CONFLICT (call_id, user_id) WHERE user_id IS NOT NULL DO UPDATE SET status='ringing', hidden=false
         WHERE call_participants.status IN ('declined','missed','left')`,
        [id, u],
      );
    if (!c.is_group) c = await one(`UPDATE calls SET is_group=true WHERE id=$1 RETURNING *`, [id]);
    await ringUsers(c, me, allowed);
    return { ringing: allowed.length, silenced: silenced.length, full: free < body.userIds.length };
  });

  app.post('/calls/:id/link', { preHandler: requireAuth, config: { summary: 'Create (or get) a guest link for a running call' } }, async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    const me = req.auth!.sub;
    await requireFeature('call_links', me);
    const mine = await one(`SELECT 1 FROM call_participants WHERE call_id=$1 AND user_id=$2`, [id, me]);
    if (!mine) throw forbidden('not_in_call');
    let c = await callRow(id);
    if (!c) throw notFound();
    if (c.space_channel_id) throw forbidden('space_channel', 'Teile stattdessen eine Server-Einladung.');
    if (!c.link_code || (c.link_expires_at && new Date(c.link_expires_at) < new Date()))
      c = await one(`UPDATE calls SET link_code=$2, link_expires_at=now() + interval '1 day', is_group=true WHERE id=$1 RETURNING *`, [id, randomBytes(9).toString('base64url')]);
    return callOut(c);
  });

  app.post('/calls/link', { preHandler: requireAuth, config: { summary: 'Create a call link (guests can join without an account)' } }, async (req) => {
    await requireFeature('call_links', req.auth!.sub);
    const body = parse(z.object({ media: z.enum(['audio', 'video']).default('video'), chatId: z.string().uuid().optional(), expiresInHours: z.number().int().min(1).max(24 * 30).default(24 * 7) }), req.body ?? {});
    if (body.chatId) {
      const m = await membership(body.chatId, req.auth!.sub);
      if (!m || m.left_at) throw forbidden();
    }
    const code = randomBytes(9).toString('base64url');
    const c = await one(
      `INSERT INTO calls (chat_id, initiator_id, media, is_group, link_code, link_expires_at, status) VALUES ($1,$2,$3,true,$4, now() + make_interval(hours => $5), 'scheduled') RETURNING *`,
      [body.chatId ?? null, req.auth!.sub, body.media, code, body.expiresInHours],
    );
    await q(`INSERT INTO call_participants (call_id, user_id, status) VALUES ($1,$2,'left')`, [c.id, req.auth!.sub]);
    return callOut(c);
  });

  app.get('/calls/link/:code', { config: { summary: 'Resolve call link' } }, async (req) => {
    const { code } = req.params as { code: string };
    const c = await one(`SELECT * FROM calls WHERE link_code=$1 AND (link_expires_at IS NULL OR link_expires_at > now())`, [code]);
    if (!c) throw notFound('link_invalid', 'Anruflink ungültig oder abgelaufen');
    if (c.status !== 'active' && c.status !== 'ringing') await q(`UPDATE calls SET status='ringing', ended_at=NULL, started_at=NULL, created_at=now() WHERE id=$1 AND status NOT IN ('active','ringing')`, [c.id]);
    const host = await one(`SELECT display_name FROM users WHERE id=$1`, [c.initiator_id]);
    return { call: callOut(c), host: host?.display_name ?? null };
  });

  app.post('/calls/link/:code/guest', { config: { summary: 'Guest token for joining a call link without an account' } }, async (req) => {
    const { code } = req.params as { code: string };
    const body = parse(z.object({ name: z.string().trim().min(1).max(40) }), req.body);
    if (!(await featureSwitchedOn('call_links'))) throw featureDisabled('call_links');
    if (await rateLimited(`guest:${req.ip}`, 20, 3600)) throw tooMany();
    const c = await one(`SELECT * FROM calls WHERE link_code=$1 AND (link_expires_at IS NULL OR link_expires_at > now())`, [code]);
    if (!c) throw notFound('link_invalid');
    if (c.status !== 'active' && c.status !== 'ringing') await q(`UPDATE calls SET status='ringing', ended_at=NULL, started_at=NULL, created_at=now() WHERE id=$1 AND status NOT IN ('active','ringing')`, [c.id]);
    const guestId = randomUUID();
    const token = await signGuest({ sub: guestId, name: `${body.name} (Gast)`, callId: c.id });
    return { token, callId: c.id, ice: iceServers(`guest-${guestId}`) };
  });

  app.get('/calls', { preHandler: requireAuth, config: { summary: 'Call history' } }, async (req) => {
    const me = req.auth!.sub;
    const rows = await q(
      `SELECT c.*, p.status AS my_status, p.joined_at AS my_joined_at,
              (SELECT array_agg(DISTINCT x.user_id) FROM call_participants x WHERE x.call_id=c.id AND x.user_id IS NOT NULL AND x.user_id<>$1) AS others,
              (SELECT count(*) FROM call_participants x WHERE x.call_id=c.id AND x.guest_id IS NOT NULL)::int AS guests
         FROM call_participants p JOIN calls c ON c.id=p.call_id
        WHERE p.user_id=$1 AND NOT p.hidden AND c.space_channel_id IS NULL ORDER BY c.created_at DESC LIMIT 300`,
      [me],
    );
    const profiles = await profilesFor(me, rows.flatMap((r) => r.others ?? []));
    return rows.map((r) => ({
      ...callOut(r),
      direction: r.initiator_id === me ? 'outgoing' : 'incoming',
      outcome: r.my_status === 'missed' ? 'missed' : r.my_status === 'declined' ? 'declined' : r.status === 'declined' && r.initiator_id === me ? 'declined' : r.status === 'missed' && r.initiator_id === me ? 'unanswered' : 'completed',
      duration: r.started_at && r.ended_at ? Math.round((new Date(r.ended_at).getTime() - new Date(r.started_at).getTime()) / 1000) : null,
      participants: (r.others ?? []).map((id: string) => profiles.get(id)).filter(Boolean),
      guests: r.guests,
    }));
  });

  app.delete('/calls/:id', { preHandler: requireAuth }, async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    await q(`UPDATE call_participants SET hidden=true WHERE call_id=$1 AND user_id=$2`, [id, req.auth!.sub]);
    return { ok: true };
  });

  app.delete('/calls', { preHandler: requireAuth, config: { summary: 'Clear call log' } }, async (req) => {
    await q(`UPDATE call_participants SET hidden=true WHERE user_id=$1`, [req.auth!.sub]);
    return { ok: true };
  });
}
