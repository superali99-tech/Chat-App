import { SignJWT, jwtVerify } from 'jose';
import { createHash, randomBytes } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { config } from '../config.js';
import { redis } from './redis.js';
import { one, q } from '../db.js';
import { forbidden, unauthorized, unavailable } from './http.js';

const key = new TextEncoder().encode(config.jwtSecret);

export interface AccessClaims {
  typ: 'access';
  sub: string; // user id
  did: string; // device id
  sid: string; // session id
  role: string;
}
export interface GuestClaims {
  typ: 'guest';
  sub: string; // guest id
  name: string;
  callId: string;
}
export type AnyClaims = AccessClaims | GuestClaims;

export async function signAccess(c: Omit<AccessClaims, 'typ'>): Promise<string> {
  return new SignJWT({ typ: 'access', did: c.did, sid: c.sid, role: c.role })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(c.sub)
    .setIssuedAt()
    .setExpirationTime(`${config.accessTokenTtlSec}s`)
    .sign(key);
}

export async function signGuest(c: Omit<GuestClaims, 'typ'>, ttl = '12h'): Promise<string> {
  return new SignJWT({ typ: 'guest', name: c.name, callId: c.callId })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(c.sub)
    .setIssuedAt()
    .setExpirationTime(ttl)
    .sign(key);
}

/** Short-lived token for multi-step flows (two-step PIN, number change, …) */
export async function signStep(payload: Record<string, unknown>, ttl = '10m'): Promise<string> {
  return new SignJWT({ ...payload, typ: 'step' }).setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime(ttl).sign(key);
}

export async function verifyStep<T = Record<string, unknown>>(token: string, purpose: string): Promise<T> {
  try {
    const { payload } = await jwtVerify(token, key);
    if (payload.typ !== 'step' || payload.purpose !== purpose) throw new Error('wrong token');
    return payload as T;
  } catch {
    throw unauthorized('invalid_step_token');
  }
}

export async function verifyToken(token: string): Promise<AnyClaims> {
  let payload: any;
  try {
    ({ payload } = await jwtVerify(token, key));
  } catch {
    throw unauthorized('invalid_token');
  }
  if (payload.typ === 'access') {
    if (await redis.exists(`revoked:sid:${payload.sid}`)) throw unauthorized('session_revoked');
    return { typ: 'access', sub: payload.sub, did: payload.did, sid: payload.sid, role: payload.role };
  }
  if (payload.typ === 'guest') return { typ: 'guest', sub: payload.sub, name: payload.name, callId: payload.callId };
  throw unauthorized('invalid_token');
}

export const sha256hex = (s: string) => createHash('sha256').update(s).digest('hex');
export const newRefreshToken = () => randomBytes(32).toString('base64url');

export async function revokeSessions(where: { sessionId?: string; deviceId?: string; userId?: string }) {
  const rows = await q<{ id: string }>(
    `UPDATE sessions SET revoked_at = now()
       WHERE revoked_at IS NULL AND (($1::uuid IS NOT NULL AND id = $1) OR ($2::uuid IS NOT NULL AND device_id = $2) OR ($3::uuid IS NOT NULL AND user_id = $3))
     RETURNING id`,
    [where.sessionId ?? null, where.deviceId ?? null, where.userId ?? null],
  );
  if (rows.length) {
    const m = redis.multi();
    for (const r of rows) m.set(`revoked:sid:${r.id}`, '1', 'EX', config.accessTokenTtlSec + 60);
    await m.exec();
  }
  return rows.map((r) => r.id);
}

/* ───────────── request helpers ───────────── */

declare module 'fastify' {
  interface FastifyRequest {
    auth?: AccessClaims;
    guest?: GuestClaims;
  }
  interface FastifyContextConfig {
    summary?: string;
  }
}

function bearer(req: FastifyRequest): string | undefined {
  const h = req.headers.authorization;
  if (h?.startsWith('Bearer ')) return h.slice(7);
  return undefined;
}

let maintenanceCache = { enabled: false, message: '', at: 0 };
export async function maintenanceState() {
  if (Date.now() - maintenanceCache.at < 5000) return maintenanceCache;
  const row = await one<{ value: { enabled: boolean; message: string } }>(`SELECT value FROM system_settings WHERE key='maintenance'`);
  maintenanceCache = { enabled: !!row?.value.enabled, message: row?.value.message ?? '', at: Date.now() };
  return maintenanceCache;
}
export const invalidateMaintenanceCache = () => (maintenanceCache.at = 0);

export const STAFF_ROLES = ['support', 'moderator', 'admin', 'superadmin'];

export async function requireAuth(req: FastifyRequest, _reply: FastifyReply) {
  const t = bearer(req);
  if (!t) throw unauthorized();
  const c = await verifyToken(t);
  if (c.typ !== 'access') throw unauthorized('guest_not_allowed');
  req.auth = c;
  const m = await maintenanceState();
  if (m.enabled && !STAFF_ROLES.includes(c.role)) throw unavailable('maintenance', m.message || 'Wartungsarbeiten');
}

export async function optionalAuth(req: FastifyRequest) {
  const t = bearer(req);
  if (!t) return;
  try {
    const c = await verifyToken(t);
    if (c.typ === 'access') req.auth = c;
    else req.guest = c;
  } catch {
    /* ignore */
  }
}

/** Role-based permissions for the admin dashboard */
export const PERMISSIONS: Record<string, string[]> = {
  support: ['tickets', 'stats.view', 'users.view'],
  moderator: ['tickets', 'stats.view', 'users.view', 'reports', 'channels.moderate', 'users.ban', 'verification'],
  admin: [
    'tickets', 'stats.view', 'users.view', 'reports', 'channels.moderate', 'users.ban', 'verification',
    'announcements', 'push.broadcast', 'flags', 'maintenance', 'audit.view', 'security.view', 'domains', 'plus', 'billing',
    'integrations',
  ],
  superadmin: ['*'],
};

export function can(role: string, perm: string) {
  const p = PERMISSIONS[role];
  return !!p && (p.includes('*') || p.includes(perm));
}

export function requirePerm(perm: string) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    await requireAuth(req, reply);
    // re-check role from DB so demotions take effect immediately
    const u = await one<{ role: string; status: string }>(`SELECT role, status FROM users WHERE id=$1`, [req.auth!.sub]);
    if (!u || u.status === 'banned' || !can(u.role, perm)) throw forbidden('insufficient_permissions');
    req.auth!.role = u.role;
  };
}
