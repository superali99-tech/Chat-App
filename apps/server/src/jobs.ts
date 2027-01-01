import { q } from './db.js';
import { withLock } from './lib/redis.js';
import { storage } from './lib/storage.js';
import { mediaIdFromUrl, deleteMedia } from './modules/media.js';
import { expireRingingCalls } from './modules/calls.js';
import { expireSpaceFiles } from './modules/spaceMessages.js';
import { sendDueMessages } from './modules/scheduled.js';
import { stopSubscription } from './modules/plus.js';

type Log = { info: (...a: any[]) => void; error: (...a: any[]) => void };

/** Periodic maintenance jobs. Safe to run on many instances (Redis locks). */
export function startJobs(log: Log) {
  const every = (name: string, ms: number, fn: () => Promise<void>) => {
    const run = () => withLock(name, ms, fn).catch((e) => log.error({ err: e }, `job ${name} failed`));
    const t = setInterval(run, ms);
    setTimeout(run, 2000);
    return t;
  };

  const timers = [
    every('expire-messages', 30_000, async () => {
      // disappearing messages: drop metadata and any undelivered ciphertext
      await q(`DELETE FROM messages WHERE expires_at IS NOT NULL AND expires_at < now()`);
    }),
    every('expire-calls', 10_000, expireRingingCalls),
    every('expire-space-files', 60_000, expireSpaceFiles),
    every('scheduled-messages', 5_000, () => sendDueMessages()),
    every('expire-media', 60_000, async () => {
      const rows = await q(`SELECT id, storage_key, thumb_key FROM media WHERE expires_at < now() LIMIT 500`);
      for (const r of rows) {
        await storage.delete(r.storage_key).catch(() => {});
        if (r.thumb_key) await storage.delete(r.thumb_key).catch(() => {});
        await q(`DELETE FROM media WHERE id=$1`, [r.id]);
      }
    }),
    every('expire-status', 60_000, async () => {
      const rows = await q(`DELETE FROM statuses WHERE expires_at < now() RETURNING media_url`);
      for (const r of rows) {
        const id = mediaIdFromUrl(r.media_url);
        if (id) await deleteMedia(id);
      }
    }),
    every('housekeeping', 3600_000, async () => {
      await q(`DELETE FROM otp_codes WHERE created_at < now() - interval '1 day'`);
      await q(`UPDATE device_links SET status='expired' WHERE status='pending' AND expires_at < now()`);
      await q(`DELETE FROM device_links WHERE created_at < now() - interval '2 days'`);
      await q(`DELETE FROM sessions WHERE (revoked_at IS NOT NULL AND revoked_at < now() - interval '30 days') OR expires_at < now() - interval '30 days'`);
      await q(`UPDATE users SET status='active', status_reason=NULL, restricted_until=NULL WHERE status='restricted' AND restricted_until < now()`);
      // metadata retention: fully delivered message rows older than 180 days
      await q(
        `DELETE FROM messages m WHERE m.created_at < now() - interval '180 days'
           AND NOT EXISTS (SELECT 1 FROM message_deliveries d WHERE d.message_id=m.id AND d.delivered_at IS NULL)`,
      );
      // undelivered ciphertext is kept at most 30 days (offline devices)
      await q(`DELETE FROM message_deliveries WHERE delivered_at IS NULL AND message_id IN (SELECT id FROM messages WHERE created_at < now() - interval '30 days')`);
      // outcomes the sender's device never picked up
      await q(`DELETE FROM scheduled_messages WHERE status<>'waiting' AND send_at < now() - interval '60 days'`);
      await q(`DELETE FROM security_events WHERE created_at < now() - interval '365 days'`);
    }),
    every('purge-deleted-accounts', 3600_000, async () => {
      const rows = await q(`SELECT id, avatar_url, deletion_requested_at < now() - interval '37 days' AS overdue FROM users WHERE status='deleting' AND deletion_requested_at < now() - interval '30 days' LIMIT 100`);
      for (const u of rows) {
        // a subscription must not outlive its account: if Stripe does not answer, the account waits up to a week more
        const stopped = await stopSubscription(u.id, true).then(
          () => true,
          () => false,
        );
        if (!stopped && !u.overdue) continue;
        const media = await q(`SELECT id FROM media WHERE owner_id=$1`, [u.id]);
        for (const m of media) await deleteMedia(m.id);
        await q(`DELETE FROM users WHERE id=$1`, [u.id]);
        log.info(`purged account ${u.id}`);
      }
    }),
  ];
  return () => timers.forEach(clearInterval);
}
