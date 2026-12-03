import type { Server } from 'socket.io';
import { redis } from '../lib/redis.js';

let io: Server | null = null;
export const setIO = (s: Server) => (io = s);
export const getIO = () => {
  if (!io) throw new Error('socket.io not initialised');
  return io;
};

export const room = {
  user: (id: string) => `u:${id}`,
  device: (id: string) => `d:${id}`,
  presence: (id: string) => `p:${id}`,
  call: (id: string) => `call:${id}`,
  channel: (id: string) => `ch:${id}`,
};

export function toUser(userId: string | string[], event: string, data: unknown) {
  const ids = Array.isArray(userId) ? userId : [userId];
  if (!io || !ids.length) return;
  io.to(ids.map(room.user)).emit(event, data);
}

export function toDevice(deviceId: string, event: string, data: unknown) {
  io?.to(room.device(deviceId)).emit(event, data);
}

export function toRoom(name: string, event: string, data: unknown) {
  io?.to(name).emit(event, data);
}

export function broadcast(event: string, data: unknown) {
  io?.emit(event, data);
}

/* ───────────── Presence (Redis sorted sets, robust against crashed nodes) ───────────── */

const PRESENCE_TTL_MS = 90_000;

export async function markOnline(userId: string, deviceId: string, socketId: string) {
  const now = Date.now();
  await redis.multi().zadd(`pres:${userId}`, now, socketId).zadd(`presd:${deviceId}`, now, socketId).expire(`pres:${userId}`, 3600).expire(`presd:${deviceId}`, 3600).exec();
}

export async function markOffline(userId: string, deviceId: string, socketId: string) {
  await redis.multi().zrem(`pres:${userId}`, socketId).zrem(`presd:${deviceId}`, socketId).exec();
}

export async function isUserOnline(userId: string): Promise<boolean> {
  return (await redis.zcount(`pres:${userId}`, Date.now() - PRESENCE_TTL_MS, '+inf')) > 0;
}

export async function onlineDevices(deviceIds: string[]): Promise<Set<string>> {
  if (!deviceIds.length) return new Set();
  const m = redis.multi();
  const min = Date.now() - PRESENCE_TTL_MS;
  for (const d of deviceIds) m.zcount(`presd:${d}`, min, '+inf');
  const res = (await m.exec()) ?? [];
  return new Set(deviceIds.filter((_, i) => Number(res[i]?.[1] ?? 0) > 0));
}

export async function onlineUserCount(): Promise<number> {
  let cursor = '0';
  let count = 0;
  const min = Date.now() - PRESENCE_TTL_MS;
  do {
    const [next, keys] = await redis.scan(cursor, 'MATCH', 'pres:*', 'COUNT', 500);
    cursor = next;
    if (keys.length) {
      const m = redis.multi();
      for (const k of keys) m.zcount(k, min, '+inf');
      const res = (await m.exec()) ?? [];
      count += res.filter((r) => Number(r?.[1] ?? 0) > 0).length;
    }
  } while (cursor !== '0');
  return count;
}
