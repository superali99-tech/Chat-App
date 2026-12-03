/** Help center: support tickets, bug reports, feedback and in-app notifications. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { one, q } from '../db.js';
import { notFound, parse, tooMany } from '../lib/http.js';
import { requireAuth } from '../lib/auth.js';
import { rateLimited } from '../lib/redis.js';

export default async function supportRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireAuth);

  app.post('/support/tickets', { config: { summary: 'Contact support, report a bug or send feedback' } }, async (req) => {
    const me = req.auth!.sub;
    const body = parse(
      z.object({
        kind: z.enum(['support', 'bug', 'complaint', 'feedback']).default('support'),
        subject: z.string().trim().min(3).max(200),
        body: z.string().trim().min(1).max(8000),
        meta: z.object({ appVersion: z.string().max(40).optional(), platform: z.string().max(60).optional(), userAgent: z.string().max(400).optional(), screen: z.string().max(40).optional() }).default({}),
      }),
      req.body,
    );
    if (await rateLimited(`ticket:${me}`, 10, 86400)) throw tooMany();
    const t = await one(`INSERT INTO support_tickets (user_id, kind, subject, meta, priority) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [
      me,
      body.kind,
      body.subject,
      body.meta,
      body.kind === 'complaint' ? 'high' : 'normal',
    ]);
    await q(`INSERT INTO support_messages (ticket_id, author_id, body) VALUES ($1,$2,$3)`, [t.id, me, body.body]);
    return { id: t.id };
  });

  app.get('/support/tickets', async (req) =>
    q(
      `SELECT id, kind, subject, status, created_at AS "createdAt", updated_at AS "updatedAt" FROM support_tickets WHERE user_id=$1 ORDER BY updated_at DESC LIMIT 100`,
      [req.auth!.sub],
    ),
  );

  app.get('/support/tickets/:id', async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    const t = await one(`SELECT id, kind, subject, status, created_at AS "createdAt" FROM support_tickets WHERE id=$1 AND user_id=$2`, [id, req.auth!.sub]);
    if (!t) throw notFound();
    const messages = await q(`SELECT id, body, is_staff AS "isStaff", created_at AS "createdAt" FROM support_messages WHERE ticket_id=$1 ORDER BY created_at`, [id]);
    return { ...t, messages };
  });

  app.post('/support/tickets/:id/messages', async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    const { body } = parse(z.object({ body: z.string().trim().min(1).max(8000) }), req.body);
    if (await rateLimited(`ticketmsg:${req.auth!.sub}`, 60, 3600)) throw tooMany();
    const t = await one(`UPDATE support_tickets SET status='open', updated_at=now() WHERE id=$1 AND user_id=$2 RETURNING id`, [id, req.auth!.sub]);
    if (!t) throw notFound();
    await q(`INSERT INTO support_messages (ticket_id, author_id, body) VALUES ($1,$2,$3)`, [id, req.auth!.sub, body]);
    return { ok: true };
  });

  app.post('/support/tickets/:id/close', async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    await q(`UPDATE support_tickets SET status='closed', updated_at=now() WHERE id=$1 AND user_id=$2`, [id, req.auth!.sub]);
    return { ok: true };
  });

  /* ── notifications (system messages, verification results, warnings) ── */
  app.get('/notifications', async (req) =>
    q(
      `SELECT id, type, title, body, data, read_at AS "readAt", created_at AS "createdAt", user_id IS NULL AS "system"
         FROM notifications WHERE (user_id=$1 OR user_id IS NULL) AND created_at > now() - interval '60 days'
        ORDER BY created_at DESC LIMIT 100`,
      [req.auth!.sub],
    ),
  );

  app.post('/notifications/read', async (req) => {
    const { ids } = parse(z.object({ ids: z.array(z.string().uuid()).max(200).optional() }), req.body ?? {});
    await q(`UPDATE notifications SET read_at=now() WHERE user_id=$1 AND read_at IS NULL AND ($2::uuid[] IS NULL OR id = ANY($2::uuid[]))`, [req.auth!.sub, ids ?? null]);
    return { ok: true };
  });
}
