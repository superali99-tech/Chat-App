/**
 * Admin dashboard API. Role based (support < moderator < admin < superadmin, see lib/auth.ts).
 * Staff can NEVER read private messages: the server only stores ciphertext and routing metadata.
 * Statistics are aggregated counts without content. Every action is written to the audit log.
 */
import type { FastifyInstance } from 'fastify';
import os from 'node:os';
import { z } from 'zod';
import { config } from '../config.js';
import { one, pool, q } from '../db.js';
import { badRequest, forbidden, notFound, parse } from '../lib/http.js';
import { invalidateMaintenanceCache, PERMISSIONS, requirePerm, revokeSessions } from '../lib/auth.js';
import { audit } from '../lib/audit.js';
import { redis } from '../lib/redis.js';
import { broadcast, getIO, onlineUserCount, toUser } from '../realtime/io.js';
import { fcmClientFrom, fcmSetup, forgetFcmSetup, pushStatus, pushToUsers, serviceAccountFrom } from './push.js';
import { invalidateFlags } from '../lib/features.js';
import { PLUS_COLUMNS, plusState, setPlus } from '../lib/plus.js';
import { activateBusiness, suspendBusiness } from './business.js';
import { stopSubscription } from './plus.js';

const id = z.object({ id: z.string().uuid() });
const page = z.object({ limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).default(0) });

async function kickUser(userId: string, reason: string) {
  await revokeSessions({ userId });
  toUser(userId, 'session:revoked', { reason });
  try {
    getIO().in(`u:${userId}`).disconnectSockets(true);
  } catch {
    /* socket server not running (tests) */
  }
}

export default async function adminRoutes(app: FastifyInstance) {
  /* ───────────── Overview & statistics (no content) ───────────── */

  app.get('/admin/me', { preHandler: requirePerm('stats.view') }, async (req) => ({ role: req.auth!.role, permissions: PERMISSIONS[req.auth!.role] }));

  app.get('/admin/stats', { preHandler: requirePerm('stats.view'), config: { summary: 'Aggregated platform statistics (no message content)' } }, async () => {
    const totals = await one(`
      SELECT (SELECT count(*) FROM users WHERE status<>'deleting')::int AS users,
             (SELECT count(*) FROM users WHERE last_seen_at > now() - interval '1 day')::int AS dau,
             (SELECT count(*) FROM users WHERE last_seen_at > now() - interval '30 days')::int AS mau,
             (SELECT count(*) FROM users WHERE status='banned')::int AS banned,
             (SELECT count(*) FROM devices WHERE revoked_at IS NULL)::int AS devices,
             (SELECT count(*) FROM chats WHERE type='group')::int AS groups,
             (SELECT count(*) FROM communities)::int AS communities,
             (SELECT count(*) FROM channels)::int AS channels,
             (SELECT count(*) FROM business_profiles WHERE status='active')::int AS businesses,
             (SELECT count(*) FROM statuses WHERE expires_at > now())::int AS live_statuses,
             (SELECT count(*) FROM calls WHERE status='active')::int AS active_calls,
             (SELECT count(*) FROM reports WHERE status IN ('open','in_review'))::int AS open_reports,
             (SELECT count(*) FROM support_tickets WHERE status IN ('open','pending'))::int AS open_tickets,
             (SELECT count(*) FROM verification_requests WHERE status='pending')::int AS pending_verifications,
             (SELECT count(*) FROM message_deliveries WHERE delivered_at IS NULL)::int AS queued_deliveries`);
    const daily = await q(`SELECT day, messages, media_bytes AS "mediaBytes", calls, signups FROM stats_daily WHERE day > current_date - 30 ORDER BY day`);
    const storage = await q(`SELECT kind, count(*)::int AS files, coalesce(sum(size),0)::bigint AS bytes FROM media GROUP BY kind`);
    const platforms = await q(`SELECT platform, count(*)::int AS n FROM devices WHERE revoked_at IS NULL GROUP BY platform ORDER BY n DESC`);
    const ai = await one(`SELECT coalesce(sum(requests),0)::int AS requests, coalesce(sum(input_tokens),0)::bigint AS input, coalesce(sum(output_tokens),0)::bigint AS output FROM ai_usage WHERE day=current_date`);
    return { totals: { ...totals, online: await onlineUserCount() }, daily, storage, platforms, ai };
  });

  app.get('/admin/system', { preHandler: requirePerm('stats.view'), config: { summary: 'Server load and health' } }, async () => {
    const mem = process.memoryUsage();
    const redisInfo = await redis.info('memory').catch(() => '');
    let sockets = 0;
    try {
      sockets = (await getIO().fetchSockets()).length;
    } catch {
      /* ignore */
    }
    const db = await one(`SELECT pg_database_size(current_database())::bigint AS size, (SELECT count(*) FROM pg_stat_activity WHERE datname=current_database())::int AS connections`);
    return {
      version: config.version,
      node: process.version,
      uptimeSec: Math.round(process.uptime()),
      loadAvg: os.loadavg(),
      cpus: os.cpus().length,
      memory: { rss: mem.rss, heapUsed: mem.heapUsed, systemFree: os.freemem(), systemTotal: os.totalmem() },
      db: { sizeBytes: Number(db.size), connections: db.connections, poolTotal: pool.totalCount, poolIdle: pool.idleCount, poolWaiting: pool.waitingCount },
      redis: { usedMemory: Number(redisInfo.match(/used_memory:(\d+)/)?.[1] ?? 0) },
      sockets,
      integrations: {
        sms: config.sms.provider,
        ai: config.ai.apiKeyConfigured,
        turn: config.turn.turnUrls.length > 0,
        storage: config.storage.driver,
        mail: !!config.mail.smtpUrl,
        fcm: (await pushStatus()).fcm,
        apns: !!config.push.apnsKeyP8,
        gifs: !!config.gif.giphyApiKey,
        payments: config.payments.card && !!config.stripe.secretKey,
      },
    };
  });

  /* ───────────── Users ───────────── */

  app.get('/admin/users', { preHandler: requirePerm('users.view') }, async (req) => {
    const { q: term, status, role, limit, offset } = parse(
      page.extend({ q: z.string().trim().max(100).optional(), status: z.string().max(20).optional(), role: z.string().max(20).optional() }),
      req.query,
    );
    const like = term ? term.replace(/[%_]/g, '') : null;
    const rows = await q(
      `SELECT u.id, u.phone, u.username, u.display_name AS "displayName", u.avatar_url AS "avatarUrl", u.role, u.status, u.status_reason AS "statusReason",
              u.restricted_until AS "restrictedUntil", u.is_business AS "isBusiness", u.verified, u.created_at AS "createdAt", u.last_seen_at AS "lastSeenAt",
              (SELECT count(*) FROM reports r WHERE r.target_type='user' AND r.target_id=u.id)::int AS reports
         FROM users u
        WHERE ($1::text IS NULL OR u.phone LIKE '%' || $1 || '%' OR u.username::text ILIKE $1 || '%' OR u.display_name ILIKE '%' || $1 || '%' OR u.id::text = $1)
          AND ($2::text IS NULL OR u.status=$2) AND ($3::text IS NULL OR u.role=$3)
        ORDER BY u.created_at DESC LIMIT $4 OFFSET $5`,
      [like, status ?? null, role ?? null, limit, offset],
    );
    const total = await one(`SELECT count(*)::int AS n FROM users`);
    return { items: rows, total: total.n };
  });

  app.get('/admin/users/:id', { preHandler: requirePerm('users.view'), config: { summary: 'User details (metadata only, never message content)' } }, async (req) => {
    const { id: userId } = parse(id, req.params);
    const u = await one(
      `SELECT id, phone, username, display_name AS "displayName", about, avatar_url AS "avatarUrl", role, status, status_reason AS "statusReason",
              restricted_until AS "restrictedUntil", is_business AS "isBusiness", verified, locale, created_at AS "createdAt", last_seen_at AS "lastSeenAt",
              deletion_requested_at AS "deletionRequestedAt", two_step_pin_hash IS NOT NULL AS "twoStepEnabled", ${PLUS_COLUMNS}
         FROM users WHERE id=$1`,
      [userId],
    );
    if (!u) throw notFound();
    const { plus_until, plus_source, plus_trial_used, plus_cancel_at_period_end, plus_plan, ...user } = u;
    const plus = plusState({ plus_until, plus_source, plus_trial_used, plus_cancel_at_period_end, plus_plan });
    const devices = await q(
      `SELECT id, name, platform, created_at AS "createdAt", last_active_at AS "lastActiveAt", revoked_at AS "revokedAt" FROM devices WHERE user_id=$1 ORDER BY created_at DESC`,
      [userId],
    );
    const counts = await one(
      `SELECT (SELECT count(*) FROM chat_members WHERE user_id=$1 AND left_at IS NULL)::int AS chats,
              (SELECT count(*) FROM blocks WHERE blocked_id=$1)::int AS "blockedBy",
              (SELECT count(*) FROM reports WHERE target_type='user' AND target_id=$1)::int AS reports,
              (SELECT count(*) FROM passkeys WHERE user_id=$1)::int AS passkeys`,
      [userId],
    );
    const reports = await q(
      `SELECT id, reason, details, status, created_at AS "createdAt" FROM reports WHERE target_type='user' AND target_id=$1 ORDER BY created_at DESC LIMIT 20`,
      [userId],
    );
    const security = await q(`SELECT type, ip, user_agent AS "userAgent", details, created_at AS "createdAt" FROM security_events WHERE user_id=$1 ORDER BY created_at DESC LIMIT 50`, [
      userId,
    ]);
    const biz = await one(
      `SELECT name, status, billing, activated_at AS "activatedAt", activation_source AS "activationSource", stripe_payment_id AS "paymentId", created_at AS "createdAt" FROM business_profiles WHERE user_id=$1`,
      [userId],
    );
    await audit(req, 'admin.user.view', { type: 'user', id: userId });
    return { ...user, plus, business: biz, devices, counts, reports, security };
  });

  app.post('/admin/users/:id/status', { preHandler: requirePerm('users.ban'), config: { summary: 'Ban, restrict or reactivate an account' } }, async (req) => {
    const { id: userId } = parse(id, req.params);
    const body = parse(
      z.object({ status: z.enum(['active', 'restricted', 'banned']), reason: z.string().max(500).default(''), hours: z.number().int().min(1).max(24 * 365).optional() }),
      req.body,
    );
    const target = await one(`SELECT role FROM users WHERE id=$1`, [userId]);
    if (!target) throw notFound();
    if (target.role !== 'user' && req.auth!.role !== 'superadmin') throw forbidden('cannot_moderate_staff');
    if (userId === req.auth!.sub) throw badRequest('cannot_moderate_self');
    await q(
      `UPDATE users SET status=$2, status_reason=$3, restricted_until = CASE WHEN $2='restricted' AND $4::int IS NOT NULL THEN now() + make_interval(hours => $4::int) ELSE NULL END WHERE id=$1`,
      [userId, body.status, body.reason || null, body.hours ?? null],
    );
    if (body.status === 'banned') await kickUser(userId, 'banned');
    else toUser(userId, 'me:update', { status: body.status });
    await audit(req, `admin.user.${body.status}`, { type: 'user', id: userId }, { reason: body.reason, hours: body.hours });
    return { ok: true };
  });

  app.post('/admin/users/:id/logout', { preHandler: requirePerm('users.ban'), config: { summary: 'Revoke all sessions of a user' } }, async (req) => {
    const { id: userId } = parse(id, req.params);
    await kickUser(userId, 'admin_logout');
    await audit(req, 'admin.user.logout', { type: 'user', id: userId });
    return { ok: true };
  });

  app.post('/admin/users/:id/role', { preHandler: requirePerm('roles'), config: { summary: 'Change staff role (superadmin)' } }, async (req) => {
    const { id: userId } = parse(id, req.params);
    const { role } = parse(z.object({ role: z.enum(['user', 'support', 'moderator', 'admin', 'superadmin']) }), req.body);
    if (userId === req.auth!.sub) throw badRequest('cannot_change_own_role');
    const r = await one(`UPDATE users SET role=$2 WHERE id=$1 RETURNING id`, [userId, role]);
    if (!r) throw notFound();
    await revokeSessions({ userId }); // new tokens carry the new role
    toUser(userId, 'session:revoked', { reason: 'role_changed' });
    await audit(req, 'admin.user.role', { type: 'user', id: userId }, { role });
    return { ok: true };
  });

  app.post('/admin/users/:id/plus', { preHandler: requirePerm('plus'), config: { summary: 'Give Verda Plus for some days, or take it away (days 0)' } }, async (req) => {
    const { id: userId } = parse(id, req.params);
    const { days } = parse(z.object({ days: z.number().int().min(0).max(3650) }), req.body);
    if (!(await one(`SELECT 1 FROM users WHERE id=$1`, [userId]))) throw notFound();
    await setPlus(userId, days > 0 ? new Date(Date.now() + days * 86_400_000) : null, 'admin');
    await audit(req, days > 0 ? 'admin.user.plus' : 'admin.user.plus_revoke', { type: 'user', id: userId }, { days });
    return { ok: true };
  });

  app.post('/admin/users/:id/business', { preHandler: requirePerm('billing'), config: { summary: 'Activate a business account (fee paid another way) or suspend it' } }, async (req) => {
    const { id: userId } = parse(id, req.params);
    const { action } = parse(z.object({ action: z.enum(['activate', 'suspend']) }), req.body);
    const ok = action === 'activate' ? await activateBusiness(userId, 'admin') : await suspendBusiness(userId);
    if (!ok && !(await one(`SELECT 1 FROM business_profiles WHERE user_id=$1`, [userId]))) throw notFound();
    await audit(req, action === 'activate' ? 'admin.business.activate' : 'admin.business.suspend', { type: 'user', id: userId });
    return { ok: true };
  });

  app.post('/admin/users/:id/verify', { preHandler: requirePerm('verification') }, async (req) => {
    const { id: userId } = parse(id, req.params);
    const { verified } = parse(z.object({ verified: z.boolean() }), req.body);
    await q(`UPDATE users SET verified=$2 WHERE id=$1`, [userId, verified]);
    await q(`UPDATE business_profiles SET verified=$2 WHERE user_id=$1`, [userId, verified]);
    await audit(req, 'admin.user.verify', { type: 'user', id: userId }, { verified });
    return { ok: true };
  });

  app.delete('/admin/users/:id', { preHandler: requirePerm('users.delete'), config: { summary: 'Schedule account deletion (30-day grace)' } }, async (req) => {
    const { id: userId } = parse(id, req.params);
    const { reason } = parse(z.object({ reason: z.string().max(500).default('') }), req.body ?? {});
    await q(`UPDATE users SET status='deleting', deletion_requested_at=now(), status_reason=$2 WHERE id=$1`, [userId, reason || 'Durch Administrator gelöscht']);
    await kickUser(userId, 'deleted');
    void stopSubscription(userId).catch(() => {});
    await audit(req, 'admin.user.delete', { type: 'user', id: userId }, { reason });
    return { ok: true };
  });

  app.get('/admin/staff', { preHandler: requirePerm('users.view') }, async () =>
    q(`SELECT id, phone, display_name AS "displayName", role, last_seen_at AS "lastSeenAt" FROM users WHERE role<>'user' ORDER BY role, display_name`),
  );

  /* ───────────── Reports & moderation ───────────── */

  app.get('/admin/reports', { preHandler: requirePerm('reports') }, async (req) => {
    const { status, type, limit, offset } = parse(page.extend({ status: z.string().max(20).optional(), type: z.string().max(20).optional() }), req.query);
    const rows = await q(
      `SELECT r.id, r.target_type AS "targetType", r.target_id AS "targetId", r.reason, r.details, r.evidence, r.status, r.resolution,
              r.created_at AS "createdAt", r.resolved_at AS "resolvedAt", r.reporter_id AS "reporterId", r.assigned_to AS "assignedTo",
              (SELECT count(*) FROM reports x WHERE x.target_type=r.target_type AND x.target_id=r.target_id)::int AS "targetReportCount",
              CASE r.target_type
                WHEN 'user' THEN (SELECT display_name FROM users WHERE id=r.target_id)
                WHEN 'business' THEN (SELECT display_name FROM users WHERE id=r.target_id)
                WHEN 'group' THEN (SELECT name FROM chats WHERE id=r.target_id)
                WHEN 'channel' THEN (SELECT name FROM channels WHERE id=r.target_id)
                WHEN 'community' THEN (SELECT name FROM communities WHERE id=r.target_id)
                WHEN 'channel_post' THEN (SELECT left(text, 200) FROM channel_posts WHERE id=r.target_id)
                WHEN 'status' THEN (SELECT left(text, 200) FROM statuses WHERE id=r.target_id)
              END AS "targetLabel"
         FROM reports r WHERE ($1::text IS NULL OR r.status=$1) AND ($2::text IS NULL OR r.target_type=$2)
        ORDER BY r.created_at DESC LIMIT $3 OFFSET $4`,
      [status ?? null, type ?? null, limit, offset],
    );
    return rows;
  });

  app.post('/admin/reports/:id', { preHandler: requirePerm('reports'), config: { summary: 'Handle a report (optionally with an action)' } }, async (req) => {
    const { id: reportId } = parse(id, req.params);
    const body = parse(
      z.object({
        status: z.enum(['in_review', 'resolved', 'rejected']),
        resolution: z.string().max(1000).default(''),
        action: z.enum(['none', 'ban_user', 'restrict_user', 'suspend_channel', 'delete_channel_post', 'delete_status', 'warn']).default('none'),
      }),
      req.body,
    );
    const r = await one(`SELECT * FROM reports WHERE id=$1`, [reportId]);
    if (!r) throw notFound();
    switch (body.action) {
      case 'ban_user':
      case 'restrict_user': {
        const userId = r.target_type === 'user' || r.target_type === 'business' ? r.target_id : null;
        if (!userId) throw badRequest('action_not_applicable');
        await q(
          `UPDATE users SET status=$2, status_reason=$3, restricted_until = CASE WHEN $2='restricted' THEN now() + interval '7 days' ELSE NULL END WHERE id=$1 AND role='user'`,
          [userId, body.action === 'ban_user' ? 'banned' : 'restricted', body.resolution || r.reason],
        );
        if (body.action === 'ban_user') await kickUser(userId, 'banned');
        break;
      }
      case 'suspend_channel':
        if (r.target_type !== 'channel') throw badRequest('action_not_applicable');
        await q(`UPDATE channels SET suspended=true WHERE id=$1`, [r.target_id]);
        break;
      case 'delete_channel_post':
        if (r.target_type !== 'channel_post') throw badRequest('action_not_applicable');
        await q(`UPDATE channel_posts SET deleted_at=now() WHERE id=$1`, [r.target_id]);
        break;
      case 'delete_status':
        if (r.target_type !== 'status') throw badRequest('action_not_applicable');
        await q(`DELETE FROM statuses WHERE id=$1`, [r.target_id]);
        break;
      case 'warn':
        if (r.target_type === 'user') {
          await q(`INSERT INTO notifications (user_id, type, title, body) VALUES ($1,'warning','Hinweis zu deinem Konto',$2)`, [
            r.target_id,
            body.resolution || 'Dein Verhalten verstößt gegen unsere Nutzungsbedingungen.',
          ]);
          toUser(r.target_id, 'notification', { type: 'warning' });
        }
        break;
    }
    await q(
      `UPDATE reports SET status=$2, resolution=$3, assigned_to=$4, resolved_at = CASE WHEN $2 IN ('resolved','rejected') THEN now() ELSE NULL END WHERE id=$1`,
      [reportId, body.status, body.resolution || null, req.auth!.sub],
    );
    // resolve duplicates for the same target as well
    if (body.status === 'resolved' && body.action !== 'none')
      await q(`UPDATE reports SET status='resolved', resolution=$3, resolved_at=now() WHERE target_type=$1 AND target_id=$2 AND status IN ('open','in_review')`, [
        r.target_type,
        r.target_id,
        `Mit Meldung ${reportId} erledigt`,
      ]);
    await audit(req, 'admin.report.handle', { type: 'report', id: reportId }, { status: body.status, action: body.action });
    return { ok: true };
  });

  /* ───────────── Channels ───────────── */

  app.get('/admin/channels', { preHandler: requirePerm('channels.moderate') }, async (req) => {
    const { q: term, limit, offset } = parse(page.extend({ q: z.string().trim().max(100).optional() }), req.query);
    return q(
      `SELECT c.id, c.handle, c.name, c.is_public AS "isPublic", c.verified, c.suspended, c.follower_count AS "followerCount", c.created_at AS "createdAt",
              u.display_name AS "ownerName", c.owner_id AS "ownerId",
              (SELECT count(*) FROM reports r WHERE r.target_type='channel' AND r.target_id=c.id)::int AS reports
         FROM channels c LEFT JOIN users u ON u.id=c.owner_id
        WHERE ($1::text IS NULL OR c.name ILIKE '%' || $1 || '%' OR c.handle::text ILIKE $1 || '%')
        ORDER BY c.follower_count DESC LIMIT $2 OFFSET $3`,
      [term ? term.replace(/[%_]/g, '') : null, limit, offset],
    );
  });

  app.post('/admin/channels/:id', { preHandler: requirePerm('channels.moderate') }, async (req) => {
    const { id: channelId } = parse(id, req.params);
    const body = parse(z.object({ suspended: z.boolean().optional(), verified: z.boolean().optional(), reason: z.string().max(500).default('') }), req.body);
    if (body.verified !== undefined && !(await one(`SELECT 1 FROM users WHERE id=$1 AND role IN ('moderator','admin','superadmin')`, [req.auth!.sub])))
      throw forbidden();
    await q(`UPDATE channels SET suspended=coalesce($2,suspended), verified=coalesce($3,verified) WHERE id=$1`, [channelId, body.suspended ?? null, body.verified ?? null]);
    await audit(req, 'admin.channel.update', { type: 'channel', id: channelId }, body);
    return { ok: true };
  });

  app.get('/admin/channels/:id/posts', { preHandler: requirePerm('channels.moderate') }, async (req) => {
    const { id: channelId } = parse(id, req.params);
    return q(
      `SELECT id, type, text, media_url AS "mediaUrl", views, created_at AS "createdAt", deleted_at AS "deletedAt" FROM channel_posts WHERE channel_id=$1 ORDER BY created_at DESC LIMIT 100`,
      [channelId],
    );
  });

  app.delete('/admin/channel-posts/:id', { preHandler: requirePerm('channels.moderate') }, async (req) => {
    const { id: postId } = parse(id, req.params);
    await q(`UPDATE channel_posts SET deleted_at=now() WHERE id=$1`, [postId]);
    await audit(req, 'admin.channel_post.delete', { type: 'channel_post', id: postId });
    return { ok: true };
  });

  /* ───────────── Verification (real review) ───────────── */

  app.get('/admin/verifications', { preHandler: requirePerm('verification') }, async (req) => {
    const { status } = parse(z.object({ status: z.enum(['pending', 'approved', 'rejected']).default('pending') }), req.query);
    return q(
      `SELECT v.id, v.target_type AS "targetType", v.target_id AS "targetId", v.legal_name AS "legalName", v.website, v.contact_email AS "contactEmail",
              v.evidence, v.status, v.reviewer_note AS "reviewerNote", v.created_at AS "createdAt", v.decided_at AS "decidedAt",
              u.display_name AS "submittedByName", v.submitted_by AS "submittedBy",
              CASE v.target_type WHEN 'channel' THEN (SELECT name FROM channels WHERE id=v.target_id) ELSE (SELECT name FROM business_profiles WHERE user_id=v.target_id) END AS "targetName",
              CASE v.target_type WHEN 'channel' THEN (SELECT follower_count FROM channels WHERE id=v.target_id) END AS "followerCount"
         FROM verification_requests v LEFT JOIN users u ON u.id=v.submitted_by WHERE v.status=$1 ORDER BY v.created_at`,
      [status],
    );
  });

  app.post('/admin/verifications/:id', { preHandler: requirePerm('verification') }, async (req) => {
    const { id: vid } = parse(id, req.params);
    const { approve, note } = parse(z.object({ approve: z.boolean(), note: z.string().max(1000).default('') }), req.body);
    const v = await one(
      `UPDATE verification_requests SET status=$2, reviewer_id=$3, reviewer_note=$4, decided_at=now() WHERE id=$1 AND status='pending' RETURNING *`,
      [vid, approve ? 'approved' : 'rejected', req.auth!.sub, note || null],
    );
    if (!v) throw notFound();
    if (approve) {
      if (v.target_type === 'channel') await q(`UPDATE channels SET verified=true WHERE id=$1`, [v.target_id]);
      else {
        await q(`UPDATE business_profiles SET verified=true WHERE user_id=$1`, [v.target_id]);
        await q(`UPDATE users SET verified=true WHERE id=$1`, [v.target_id]);
      }
    }
    if (v.submitted_by) {
      await q(`INSERT INTO notifications (user_id, type, title, body, data) VALUES ($1,'verification',$2,$3,$4)`, [
        v.submitted_by,
        approve ? 'Verifizierung bestätigt' : 'Verifizierung abgelehnt',
        note || (approve ? 'Herzlichen Glückwunsch – dein Konto/Kanal ist jetzt verifiziert.' : 'Dein Antrag wurde abgelehnt.'),
        { targetType: v.target_type, targetId: v.target_id },
      ]);
      toUser(v.submitted_by, 'notification', { type: 'verification' });
    }
    await audit(req, 'admin.verification.decide', { type: v.target_type, id: v.target_id }, { approve, note });
    return { ok: true };
  });

  /* ───────────── Maintenance, announcements, push, flags ───────────── */

  app.get('/admin/maintenance', { preHandler: requirePerm('maintenance') }, async () => (await one(`SELECT value FROM system_settings WHERE key='maintenance'`))?.value ?? { enabled: false, message: '' });

  app.put('/admin/maintenance', { preHandler: requirePerm('maintenance'), config: { summary: 'Toggle maintenance mode' } }, async (req) => {
    const body = parse(z.object({ enabled: z.boolean(), message: z.string().max(500).default('') }), req.body);
    await q(`INSERT INTO system_settings (key, value) VALUES ('maintenance',$1) ON CONFLICT (key) DO UPDATE SET value=$1`, [body]);
    invalidateMaintenanceCache();
    await redis.publish('verda:maintenance', JSON.stringify(body)).catch(() => {});
    broadcast('maintenance', body);
    await audit(req, 'admin.maintenance', undefined, body);
    return body;
  });

  app.get('/admin/announcements', { preHandler: requirePerm('announcements') }, async () =>
    q(`SELECT id, kind, title, body, version, url, active, created_at AS "createdAt", expires_at AS "expiresAt" FROM announcements ORDER BY created_at DESC LIMIT 100`),
  );

  app.post('/admin/announcements', { preHandler: requirePerm('announcements'), config: { summary: 'Publish an announcement or app update notice' } }, async (req) => {
    const body = parse(
      z.object({
        kind: z.enum(['info', 'warning', 'update', 'maintenance', 'feature']).default('info'),
        title: z.string().trim().min(1).max(200),
        body: z.string().max(4000).default(''),
        version: z.string().max(30).optional(),
        url: z.string().url().optional(),
        expiresAt: z.string().datetime().optional(),
        push: z.boolean().default(false),
      }),
      req.body,
    );
    const a = await one(
      `INSERT INTO announcements (kind, title, body, version, url, created_by, expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, kind, title, body, version, url, created_at AS "createdAt"`,
      [body.kind, body.title, body.body, body.version ?? null, body.url ?? null, req.auth!.sub, body.expiresAt ?? null],
    );
    broadcast('announcement', a);
    if (body.push) void pushAll({ title: body.title, body: body.body.slice(0, 180), url: body.url });
    await audit(req, 'admin.announcement.create', { type: 'announcement', id: a.id }, { kind: body.kind, push: body.push });
    return a;
  });

  app.patch('/admin/announcements/:id', { preHandler: requirePerm('announcements') }, async (req) => {
    const { id: aid } = parse(id, req.params);
    const { active } = parse(z.object({ active: z.boolean() }), req.body);
    await q(`UPDATE announcements SET active=$2 WHERE id=$1`, [aid, active]);
    await audit(req, 'admin.announcement.update', { type: 'announcement', id: aid }, { active });
    return { ok: true };
  });

  app.delete('/admin/announcements/:id', { preHandler: requirePerm('announcements') }, async (req) => {
    const { id: aid } = parse(id, req.params);
    await q(`DELETE FROM announcements WHERE id=$1`, [aid]);
    await audit(req, 'admin.announcement.delete', { type: 'announcement', id: aid });
    return { ok: true };
  });

  async function pushAll(p: { title: string; body: string; url?: string }) {
    let last = '00000000-0000-0000-0000-000000000000';
    for (;;) {
      const batch = await q(`SELECT DISTINCT user_id FROM push_subscriptions WHERE user_id > $1 ORDER BY user_id LIMIT 500`, [last]);
      if (!batch.length) break;
      await pushToUsers(
        batch.map((b) => b.user_id),
        { type: 'announcement', title: p.title, body: p.body, url: p.url ?? '/', tag: 'announcement' },
      );
      last = batch[batch.length - 1].user_id;
    }
  }

  app.post('/admin/push', { preHandler: requirePerm('push.broadcast'), config: { summary: 'Send a system push notification to all users' } }, async (req) => {
    const body = parse(z.object({ title: z.string().trim().min(1).max(100), body: z.string().max(300).default(''), url: z.string().max(300).optional() }), req.body);
    if (await redis.set('admin:push:lock', '1', 'EX', 60, 'NX').then((r) => r !== 'OK')) throw badRequest('push_in_progress', 'Bitte eine Minute warten.');
    await q(`INSERT INTO notifications (user_id, type, title, body, data) VALUES (NULL,'system',$1,$2,$3)`, [body.title, body.body, { url: body.url }]);
    broadcast('notification', { type: 'system', title: body.title, body: body.body });
    void pushAll(body);
    await audit(req, 'admin.push.broadcast', undefined, { title: body.title });
    return { ok: true };
  });

  /* ───────────── push in the Android app (Firebase) ───────────── */

  /** What is set up, without the private key. */
  const fcmState = async () => {
    const s = await fcmSetup();
    return {
      ready: !!(s.serviceAccount && s.client && s.serviceAccount.project_id === s.client.projectId),
      serviceAccount: s.serviceAccount ? { projectId: s.serviceAccount.project_id, email: s.serviceAccount.client_email, source: s.source.serviceAccount } : null,
      client: s.client ? { projectId: s.client.projectId, appId: s.client.appId, source: s.source.client } : null,
      mismatch: !!(s.serviceAccount && s.client && s.serviceAccount.project_id !== s.client.projectId),
      androidPackage: config.push.androidPackage,
      devices: (await one<{ n: number }>(`SELECT count(*)::int AS n FROM push_subscriptions WHERE provider='fcm'`))?.n ?? 0,
    };
  };

  app.get('/admin/push/fcm', { preHandler: requirePerm('integrations') }, fcmState);

  app.put('/admin/push/fcm', { preHandler: requirePerm('integrations'), config: { summary: 'Set up push in the Android app: google-services.json and the service account key of a Firebase project' } }, async (req) => {
    const body = parse(z.object({ googleServices: z.unknown().optional(), serviceAccount: z.unknown().optional() }), req.body);
    const json = (v: unknown) => (typeof v === 'string' ? JSON.parse(v) : v);
    const stored = (await one<{ value: any }>(`SELECT value FROM system_settings WHERE key='fcm'`))?.value ?? {};
    const next = { ...stored };
    try {
      if (body.googleServices !== undefined) next.client = fcmClientFrom(json(body.googleServices));
      if (body.serviceAccount !== undefined) next.serviceAccount = await serviceAccountFrom(json(body.serviceAccount));
    } catch (e) {
      throw badRequest('fcm_file', e instanceof SyntaxError ? 'Die Datei ist keine JSON-Datei aus Firebase.' : (e as Error).message);
    }
    // what will count: the environment wins over the admin console
    const now = await fcmSetup();
    const sa = now.source.serviceAccount === 'env' ? now.serviceAccount : next.serviceAccount;
    const client = now.source.client === 'env' ? now.client : next.client;
    if (sa && client && sa.project_id !== client.projectId) {
      throw badRequest('fcm_project_mismatch', `Die Dateien gehören zu verschiedenen Firebase-Projekten („${client.projectId}“ und „${sa.project_id}“).`);
    }
    await q(`INSERT INTO system_settings (key, value) VALUES ('fcm', $1) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [next]);
    forgetFcmSetup();
    await audit(req, 'admin.push.fcm', undefined, { client: next.client?.projectId ?? null, serviceAccount: next.serviceAccount?.client_email ?? null });
    // the apps load /config again and sign up for push
    broadcast('config:update', { push: true });
    return fcmState();
  });

  app.delete('/admin/push/fcm', { preHandler: requirePerm('integrations') }, async (req) => {
    await q(`DELETE FROM system_settings WHERE key='fcm'`);
    forgetFcmSetup();
    await audit(req, 'admin.push.fcm.remove');
    broadcast('config:update', { push: true });
    return fcmState();
  });

  app.get('/admin/flags', { preHandler: requirePerm('flags') }, async () =>
    q(`SELECT key, enabled, description, rollout, updated_at AS "updatedAt" FROM feature_flags ORDER BY key`),
  );

  app.put('/admin/flags/:key', { preHandler: requirePerm('flags'), config: { summary: 'Create or update a feature flag' } }, async (req) => {
    const { key } = parse(z.object({ key: z.string().regex(/^[a-z0-9_.-]{2,50}$/) }), req.params);
    const body = parse(z.object({ enabled: z.boolean(), description: z.string().max(200).optional(), rollout: z.number().int().min(0).max(100).optional() }), req.body);
    const f = await one(
      `INSERT INTO feature_flags (key, enabled, description, rollout) VALUES ($1,$2,coalesce($3,''),coalesce($4,100))
       ON CONFLICT (key) DO UPDATE SET enabled=$2, description=coalesce($3,feature_flags.description), rollout=coalesce($4,feature_flags.rollout), updated_at=now()
       RETURNING key, enabled, description, rollout`,
      [key, body.enabled, body.description ?? null, body.rollout ?? null],
    );
    invalidateFlags();
    // values can differ per user (rollout), so clients reload /config instead of trusting the event
    broadcast('config:update', { flags: [key] });
    await audit(req, 'admin.flag.update', { type: 'flag', id: key }, body);
    return f;
  });

  /* ───────────── Support tickets ───────────── */

  app.get('/admin/tickets', { preHandler: requirePerm('tickets') }, async (req) => {
    const { status, kind, limit, offset } = parse(page.extend({ status: z.string().max(20).optional(), kind: z.string().max(20).optional() }), req.query);
    return q(
      `SELECT t.id, t.kind, t.subject, t.status, t.priority, t.meta, t.created_at AS "createdAt", t.updated_at AS "updatedAt",
              t.user_id AS "userId", u.display_name AS "userName", t.assigned_to AS "assignedTo", a.display_name AS "assignedName",
              (SELECT count(*) FROM support_messages m WHERE m.ticket_id=t.id)::int AS messages
         FROM support_tickets t LEFT JOIN users u ON u.id=t.user_id LEFT JOIN users a ON a.id=t.assigned_to
        WHERE ($1::text IS NULL OR t.status=$1) AND ($2::text IS NULL OR t.kind=$2)
        ORDER BY CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END, t.updated_at DESC LIMIT $3 OFFSET $4`,
      [status ?? null, kind ?? null, limit, offset],
    );
  });

  app.get('/admin/tickets/:id', { preHandler: requirePerm('tickets') }, async (req) => {
    const { id: tid } = parse(id, req.params);
    const t = await one(`SELECT t.*, u.display_name AS user_name, u.phone AS user_phone FROM support_tickets t LEFT JOIN users u ON u.id=t.user_id WHERE t.id=$1`, [tid]);
    if (!t) throw notFound();
    const messages = await q(
      `SELECT m.id, m.body, m.is_staff AS "isStaff", m.created_at AS "createdAt", u.display_name AS "authorName" FROM support_messages m LEFT JOIN users u ON u.id=m.author_id WHERE ticket_id=$1 ORDER BY m.created_at`,
      [tid],
    );
    return {
      id: t.id,
      kind: t.kind,
      subject: t.subject,
      status: t.status,
      priority: t.priority,
      meta: t.meta,
      userId: t.user_id,
      userName: t.user_name,
      userPhone: t.user_phone,
      assignedTo: t.assigned_to,
      createdAt: t.created_at,
      messages,
    };
  });

  app.post('/admin/tickets/:id/reply', { preHandler: requirePerm('tickets') }, async (req) => {
    const { id: tid } = parse(id, req.params);
    const { body } = parse(z.object({ body: z.string().trim().min(1).max(8000) }), req.body);
    const t = await one(`UPDATE support_tickets SET status='answered', updated_at=now(), assigned_to=coalesce(assigned_to,$2) WHERE id=$1 RETURNING user_id, subject`, [
      tid,
      req.auth!.sub,
    ]);
    if (!t) throw notFound();
    await q(`INSERT INTO support_messages (ticket_id, author_id, is_staff, body) VALUES ($1,$2,true,$3)`, [tid, req.auth!.sub, body]);
    if (t.user_id) {
      toUser(t.user_id, 'support:reply', { ticketId: tid });
      void pushToUsers([t.user_id], { type: 'support', title: 'Antwort vom Support', body: t.subject, url: `/settings/help/tickets/${tid}`, tag: `ticket-${tid}` });
    }
    await audit(req, 'admin.ticket.reply', { type: 'ticket', id: tid });
    return { ok: true };
  });

  app.patch('/admin/tickets/:id', { preHandler: requirePerm('tickets') }, async (req) => {
    const { id: tid } = parse(id, req.params);
    const body = parse(
      z.object({
        status: z.enum(['open', 'pending', 'answered', 'closed']).optional(),
        priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
        assignedTo: z.string().uuid().nullable().optional(),
      }),
      req.body,
    );
    await q(
      `UPDATE support_tickets SET status=coalesce($2,status), priority=coalesce($3,priority),
              assigned_to = CASE WHEN $4 THEN $5::uuid ELSE assigned_to END, updated_at=now() WHERE id=$1`,
      [tid, body.status ?? null, body.priority ?? null, body.assignedTo !== undefined, body.assignedTo ?? null],
    );
    await audit(req, 'admin.ticket.update', { type: 'ticket', id: tid }, body);
    return { ok: true };
  });

  /* ───────────── Logs & safety ───────────── */

  app.get('/admin/audit', { preHandler: requirePerm('audit.view'), config: { summary: 'Audit log of staff actions' } }, async (req) => {
    const { action, actorId, limit, offset } = parse(page.extend({ action: z.string().max(60).optional(), actorId: z.string().uuid().optional() }), req.query);
    return q(
      `SELECT l.id, l.action, l.target_type AS "targetType", l.target_id AS "targetId", l.details, l.ip, l.created_at AS "createdAt",
              l.actor_id AS "actorId", u.display_name AS "actorName"
         FROM audit_logs l LEFT JOIN users u ON u.id=l.actor_id
        WHERE ($1::text IS NULL OR l.action LIKE $1 || '%') AND ($2::uuid IS NULL OR l.actor_id=$2)
        ORDER BY l.id DESC LIMIT $3 OFFSET $4`,
      [action ?? null, actorId ?? null, limit, offset],
    );
  });

  app.get('/admin/security', { preHandler: requirePerm('security.view'), config: { summary: 'Security events (logins, failures, device changes)' } }, async (req) => {
    const { type, userId, limit, offset } = parse(page.extend({ type: z.string().max(40).optional(), userId: z.string().uuid().optional() }), req.query);
    const events = await q(
      `SELECT e.id, e.type, e.ip, e.user_agent AS "userAgent", e.details, e.created_at AS "createdAt", e.user_id AS "userId", u.display_name AS "userName"
         FROM security_events e LEFT JOIN users u ON u.id=e.user_id
        WHERE ($1::text IS NULL OR e.type=$1) AND ($2::uuid IS NULL OR e.user_id=$2)
        ORDER BY e.id DESC LIMIT $3 OFFSET $4`,
      [type ?? null, userId ?? null, limit, offset],
    );
    const summary = await q(`SELECT type, count(*)::int AS n FROM security_events WHERE created_at > now() - interval '24 hours' GROUP BY type ORDER BY n DESC`);
    return { events, last24h: summary };
  });

  app.get('/admin/domains', { preHandler: requirePerm('domains') }, async () => q(`SELECT domain, reason, created_at AS "createdAt" FROM blocked_domains ORDER BY domain`));

  app.post('/admin/domains', { preHandler: requirePerm('domains'), config: { summary: 'Add a phishing/spam domain to the blocklist' } }, async (req) => {
    const body = parse(z.object({ domain: z.string().trim().toLowerCase().regex(/^[a-z0-9.-]+\.[a-z]{2,}$/), reason: z.string().max(200).default('') }), req.body);
    await q(`INSERT INTO blocked_domains (domain, reason) VALUES ($1,$2) ON CONFLICT (domain) DO UPDATE SET reason=$2`, [body.domain, body.reason]);
    broadcast('safety:update', { blocklist: true });
    await audit(req, 'admin.domain.add', { type: 'domain', id: body.domain });
    return { ok: true };
  });

  app.delete('/admin/domains/:domain', { preHandler: requirePerm('domains') }, async (req) => {
    const { domain } = req.params as { domain: string };
    await q(`DELETE FROM blocked_domains WHERE domain=$1`, [domain.toLowerCase()]);
    broadcast('safety:update', { blocklist: true });
    await audit(req, 'admin.domain.remove', { type: 'domain', id: domain });
    return { ok: true };
  });
}
