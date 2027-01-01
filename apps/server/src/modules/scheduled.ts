/**
 * "Später senden" (Verda Plus). The sender's device encrypts the message right away and hands the finished packet over;
 * the server keeps it (it cannot read it) and sends it at the chosen time, also while the sender's phone is off.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { one, q } from '../db.js';
import { HttpError, notFound, parse } from '../lib/http.js';
import { requireAuth } from '../lib/auth.js';
import { hasPlus } from '../lib/plus.js';
import { toDevice } from '../realtime/io.js';
import { requireActiveMember, sendMessage, sendSchema, type SendResult } from './messages.js';

const DAY = 86_400_000;
const MAX_AHEAD = 30 * DAY;
const MAX_WAITING = 50;

const out = (r: any) => ({
  id: r.id,
  chatId: r.chat_id,
  sendAt: new Date(r.send_at).toISOString(),
  status: r.status as 'waiting' | 'sent' | 'failed',
  error: r.error ?? null,
  seq: r.seq == null ? null : Number(r.seq),
  sentAt: r.sent_at ? new Date(r.sent_at).toISOString() : null,
});

export default async function scheduledRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireAuth);

  app.get('/messages/scheduled', { config: { summary: 'This device’s scheduled messages, with the outcome of those already sent' } }, async (req) =>
    (await q(`SELECT * FROM scheduled_messages WHERE device_id=$1 ORDER BY send_at`, [req.auth!.did])).map(out),
  );

  app.post('/messages/scheduled', { config: { summary: 'Hand over an encrypted message to be sent later (Verda Plus)' } }, async (req) => {
    const body = parse(z.object({ packet: sendSchema, sendAt: z.string().datetime() }), req.body);
    const { sub: userId, did: deviceId } = req.auth!;
    const { packet } = body;
    if (!(await hasPlus(userId))) throw new HttpError(403, 'plus_required', 'Nachrichten planen gibt es mit Verda Plus.');
    if (packet.class !== 'content' || packet.targeted) throw new HttpError(400, 'content_only', 'Nur normale Nachrichten lassen sich planen.');
    const at = Date.parse(body.sendAt);
    if (at > Date.now() + MAX_AHEAD + DAY) throw new HttpError(400, 'too_far', 'Nachrichten lassen sich höchstens 30 Tage im Voraus planen.');
    await requireActiveMember(packet.chatId, userId);
    const waiting = await one<{ n: number }>(`SELECT count(*)::int AS n FROM scheduled_messages WHERE user_id=$1 AND status='waiting' AND id<>$2`, [userId, packet.id]);
    if (waiting!.n >= MAX_WAITING) throw new HttpError(400, 'too_many', `Du kannst höchstens ${MAX_WAITING} Nachrichten gleichzeitig planen.`);
    if (await one(`SELECT 1 FROM messages WHERE id=$1`, [packet.id])) throw new HttpError(409, 'id_conflict', 'Diese Nachricht wurde schon gesendet.');
    const row = await one(
      `INSERT INTO scheduled_messages (id, user_id, device_id, chat_id, packet, send_at) VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (id) DO UPDATE SET packet=$5, send_at=$6, error=NULL
         WHERE scheduled_messages.device_id=$3 AND scheduled_messages.status='waiting' RETURNING *`,
      [packet.id, userId, deviceId, packet.chatId, JSON.stringify(packet), new Date(at)],
    );
    if (!row) throw new HttpError(409, 'id_conflict', 'Diese Nachricht wurde schon gesendet.');
    return out(row);
  });

  /** Takes a waiting message back, or clears the outcome of one already sent. The answer says which it was. */
  app.delete('/messages/scheduled/:id', async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    const row = await one(`DELETE FROM scheduled_messages WHERE id=$1 AND device_id=$2 RETURNING *`, [id, req.auth!.did]);
    if (!row) throw notFound();
    return out(row);
  });
}

/** Sends what is due. Sending twice is harmless: the message id is the scheduled one, and a known id is not sent again. */
export async function sendDueMessages(now = new Date()) {
  const due = await q(
    `SELECT s.*, d.revoked_at, u.status AS user_status FROM scheduled_messages s
       JOIN devices d ON d.id=s.device_id JOIN users u ON u.id=s.user_id
      WHERE s.status='waiting' AND s.send_at <= $1 ORDER BY s.send_at LIMIT 200`,
    [now],
  );
  for (const r of due) {
    // a device signed out from afar (lost phone) no longer speaks for the account
    if (r.revoked_at || !['active', 'restricted'].includes(r.user_status)) {
      await q(`DELETE FROM scheduled_messages WHERE id=$1`, [r.id]);
      continue;
    }
    let res: SendResult;
    try {
      res = await sendMessage({ userId: r.user_id, deviceId: r.device_id }, sendSchema.parse(r.packet), { scheduled: true });
    } catch (e) {
      console.error('[scheduled]', r.id, (e as Error).message);
      // the database hiccupped: try again for an hour, then give up
      if (Date.now() - new Date(r.send_at).getTime() < 3_600_000) continue;
      res = { ok: false, error: 'error', message: 'Die Nachricht konnte nicht gesendet werden.' };
    }
    if (!res.ok && res.error === 'rate_limited') continue;
    const done = await one(
      `UPDATE scheduled_messages SET status=$2, packet=NULL, error=$3, seq=$4, sent_at=$5 WHERE id=$1 RETURNING *`,
      res.ok ? [r.id, 'sent', null, res.seq, res.ts] : [r.id, 'failed', ('message' in res && res.message) || res.error, null, null],
    );
    if (done) toDevice(r.device_id, 'scheduled:done', out(done));
  }
}
