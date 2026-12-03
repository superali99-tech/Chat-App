import type { FastifyRequest } from 'fastify';
import { q } from '../db.js';

export async function audit(req: FastifyRequest | null, action: string, target?: { type: string; id: string }, details: object = {}) {
  await q(`INSERT INTO audit_logs (actor_id, action, target_type, target_id, details, ip) VALUES ($1,$2,$3,$4,$5,$6)`, [
    req?.auth?.sub ?? null,
    action,
    target?.type ?? null,
    target?.id ?? null,
    details,
    req?.ip ?? null,
  ]);
}

export async function securityEvent(userId: string | null, type: string, req: FastifyRequest | null, details: object = {}) {
  await q(`INSERT INTO security_events (user_id, type, ip, user_agent, details) VALUES ($1,$2,$3,$4,$5)`, [
    userId,
    type,
    req?.ip ?? null,
    req?.headers['user-agent']?.slice(0, 300) ?? null,
    details,
  ]);
}
