import type { FastifyInstance } from 'fastify';
import { Server, Socket } from 'socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { z } from 'zod';
import { config } from '../config.js';
import { q } from '../db.js';
import { redis } from '../lib/redis.js';
import { AnyClaims, maintenanceState, STAFF_ROLES, verifyToken } from '../lib/auth.js';
import { profilesFor } from '../lib/privacy.js';
import { markOffline, markOnline, isUserOnline, room, setIO, toRoom } from './io.js';
import { ackDelivered, activeMemberIds, markPlayed, markRead, pullPending, sendMessage, sendSchema } from '../modules/messages.js';

export type Ack = (res: unknown) => void;
export interface SocketData {
  claims: AnyClaims;
  userId: string;
  deviceId: string | null;
  guest: boolean;
}
export type AppSocket = Socket<any, any, any, SocketData>;

/** Other modules (calls, …) register additional handlers here. */
export const socketHandlers: ((socket: AppSocket) => void)[] = [];

const memberCache = new Map<string, { ids: string[]; at: number }>();
export async function cachedMembers(chatId: string) {
  const c = memberCache.get(chatId);
  if (c && Date.now() - c.at < 10_000) return c.ids;
  const ids = await activeMemberIds(chatId);
  memberCache.set(chatId, { ids, at: Date.now() });
  if (memberCache.size > 10_000) memberCache.clear();
  return ids;
}

export function safe(handler: (data: any, ack: Ack) => Promise<unknown>) {
  return async (data: any, ack?: Ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    try {
      const r = await handler(data, reply);
      if (r !== undefined) reply(r);
    } catch (e: any) {
      reply({ ok: false, error: e?.code ?? 'error', message: e?.message });
    }
  };
}

type GatewayLog = { info: (...a: any[]) => void; error: (...a: any[]) => void };
let gatewayLog: GatewayLog = console;

/** Cleanup started by socket disconnects (presence, calls). Closing the app waits for it, so it still finds the database open. */
const pendingCleanup = new Set<Promise<void>>();

/**
 * Runs async cleanup when a socket disconnects. A failure is logged: rejected from a plain listener it
 * would be an unhandled rejection, which ends the process.
 */
export function onDisconnect(socket: AppSocket, what: string, work: () => Promise<unknown>) {
  socket.on('disconnect', () => {
    const done = (async () => {
      try {
        await work();
      } catch (err) {
        gatewayLog.error({ err }, `${what} cleanup after disconnect failed`);
      }
    })();
    pendingCleanup.add(done);
    void done.finally(() => pendingCleanup.delete(done));
  });
}

export function createGateway(app: FastifyInstance) {
  const log: GatewayLog = (gatewayLog = app.log);
  const io = new Server(app.server, {
    cors: { origin: config.corsOrigins, credentials: true },
    maxHttpBufferSize: 8e6,
    pingInterval: 25_000,
    pingTimeout: 20_000,
    connectionStateRecovery: { maxDisconnectionDuration: 60_000 },
  });
  const pub = redis.duplicate();
  const sub = redis.duplicate();
  io.adapter(createAdapter(pub, sub));
  setIO(io);

  // Close every socket before the HTTP server closes: open websockets would keep it from closing at all.
  // "server shutting down" lets clients reconnect on their own (to another instance), which they don't
  // after socket.disconnect(). Their cleanup then finishes while the database is still open.
  app.addHook('preClose', async () => {
    await io.close();
    while (pendingCleanup.size) await Promise.all(pendingCleanup);
    await Promise.allSettled([pub.quit(), sub.quit()]);
  });

  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token as string | undefined;
      if (!token) return next(new Error('unauthorized'));
      const claims = await verifyToken(token);
      if (claims.typ === 'access') {
        const m = await maintenanceState();
        if (m.enabled && !STAFF_ROLES.includes(claims.role)) return next(new Error('maintenance'));
      }
      socket.data = {
        claims,
        userId: claims.sub,
        deviceId: claims.typ === 'access' ? claims.did : null,
        guest: claims.typ === 'guest',
      };
      next();
    } catch (e: any) {
      next(new Error(e?.code ?? 'unauthorized'));
    }
  });

  // NOTE: handlers must be registered synchronously — events emitted by the client right after
  // "connect" (e.g. sync:pull) would otherwise arrive before the listener exists and be lost.
  io.on('connection', (socket: AppSocket) => {
    const { userId, deviceId, guest } = socket.data;
    if (guest) {
      for (const h of socketHandlers) h(socket);
      return;
    }
    socket.join([room.user(userId), room.device(deviceId!)]);
    void (async () => {
      const wasOnline = await isUserOnline(userId);
      await markOnline(userId, deviceId!, socket.id);
      if (!wasOnline) toRoom(room.presence(userId), 'presence', { userId, online: true });
      await q(`UPDATE devices SET last_active_at=now() WHERE id=$1`, [deviceId]);
    })().catch((e) => log.error({ err: e }, 'presence update failed'));

    const heartbeat = setInterval(() => markOnline(userId, deviceId!, socket.id).catch(() => {}), 30_000);

    onDisconnect(socket, 'presence', async () => {
      clearInterval(heartbeat);
      await markOffline(userId, deviceId!, socket.id);
      if (!(await isUserOnline(userId))) {
        const at = new Date();
        await q(`UPDATE users SET last_seen_at=$2 WHERE id=$1`, [userId, at]);
        toRoom(room.presence(userId), 'presence', { userId, online: false, lastSeenAt: at.toISOString() });
      }
    });

    /* ───── messaging ───── */
    socket.on(
      'msg:send',
      safe(async (data) => sendMessage({ userId, deviceId: deviceId! }, sendSchema.parse(data))),
    );

    socket.on(
      'sync:pull',
      safe(async (data) => ({ ok: true, messages: await pullPending(deviceId!, Number(data?.limit) || 200) })),
    );

    socket.on(
      'msg:ack',
      safe(async (data) => {
        const ids = z.array(z.string().uuid()).max(1000).parse(data?.ids ?? []);
        await ackDelivered(userId, deviceId!, ids);
        return { ok: true };
      }),
    );

    socket.on(
      'msg:read',
      safe(async (data) => {
        const d = z.object({ chatId: z.string().uuid(), seq: z.number().int().nonnegative() }).parse(data);
        await markRead(userId, d.chatId, d.seq);
        return { ok: true };
      }),
    );

    socket.on(
      'msg:played',
      safe(async (data) => {
        const d = z.object({ messageId: z.string().uuid() }).parse(data);
        await markPlayed(userId, d.messageId);
        return { ok: true };
      }),
    );

    /* ───── typing / recording indicators ───── */
    socket.on('typing', async (data: any) => {
      try {
        const d = z.object({ chatId: z.string().uuid(), state: z.enum(['typing', 'recording', 'stopped']) }).parse(data);
        const members = await cachedMembers(d.chatId);
        if (!members.includes(userId)) return;
        const others = members.filter((m) => m !== userId);
        if (others.length) io.to(others.map(room.user)).emit('typing', { chatId: d.chatId, userId, state: d.state });
      } catch {
        /* ignore malformed */
      }
    });

    /* ───── presence subscriptions (privacy-checked) ───── */
    socket.on(
      'presence:sub',
      safe(async (data) => {
        const ids = z.array(z.string().uuid()).max(200).parse(data?.userIds ?? []);
        const profiles = await profilesFor(userId, ids, { withOnline: true });
        const snapshot = [];
        for (const id of ids) {
          const p = profiles.get(id);
          if (!p) continue;
          if (p.online !== undefined) socket.join(room.presence(id));
          snapshot.push({ userId: id, online: p.online ?? null, lastSeenAt: p.lastSeenAt });
        }
        return { ok: true, presence: snapshot };
      }),
    );
    socket.on('presence:unsub', (data: any) => {
      for (const id of Array.isArray(data?.userIds) ? data.userIds : []) socket.leave(room.presence(String(id)));
    });

    for (const h of socketHandlers) h(socket);
    socket.emit('ready', { userId, deviceId, serverTime: new Date().toISOString() });
  });

  log.info('socket gateway ready');
  return io;
}
