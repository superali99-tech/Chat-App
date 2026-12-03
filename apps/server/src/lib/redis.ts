import { Redis } from 'ioredis';
import { config } from '../config.js';

export const redis = new Redis(config.redisUrl, { maxRetriesPerRequest: 3, lazyConnect: false });
redis.on('error', (e) => console.error('[redis]', e.message));

/** Simple fixed-window counter. Returns true when the limit is exceeded. */
export async function rateLimited(key: string, limit: number, windowSec: number): Promise<boolean> {
  const k = `rl:${key}`;
  const n = await redis.incr(k);
  if (n === 1) await redis.expire(k, windowSec);
  return n > limit;
}

/** Distributed lock for background jobs running on several instances. */
export async function withLock(name: string, ttlMs: number, fn: () => Promise<void>) {
  const ok = await redis.set(`lock:${name}`, String(process.pid), 'PX', ttlMs, 'NX');
  if (!ok) return;
  try {
    await fn();
  } finally {
    await redis.del(`lock:${name}`).catch(() => {});
  }
}
