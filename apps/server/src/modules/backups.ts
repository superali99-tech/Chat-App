/**
 * Encrypted chat backups. The client encrypts the backup with a passphrase or a 64-digit recovery key
 * (PBKDF2 + AES-256-GCM, see packages/crypto) BEFORE upload — the server stores an opaque blob.
 * One backup per account; a new upload replaces the previous one.
 */
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { config } from '../config.js';
import { one, q } from '../db.js';
import { badRequest, notFound, parse, tooMany, unavailable } from '../lib/http.js';
import { requireAuth } from '../lib/auth.js';
import { rateLimited } from '../lib/redis.js';
import { storage } from '../lib/storage.js';
import { deleteMedia, readUpload } from './media.js';

async function backupsEnabled() {
  const f = await one(`SELECT enabled FROM feature_flags WHERE key='backups'`);
  if (f && !f.enabled) throw unavailable('feature_disabled', 'Cloud-Backups sind vorübergehend deaktiviert.');
}

export default async function backupRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireAuth);

  app.get('/backups', { config: { summary: 'Info about the stored (encrypted) backup' } }, async (req) => {
    const b = await one(`SELECT size, hint, created_at FROM backups WHERE user_id=$1`, [req.auth!.sub]);
    return b ? { size: Number(b.size), hint: b.hint, createdAt: b.created_at } : null;
  });

  app.put('/backups', { config: { summary: 'Upload an encrypted backup (multipart field "file", optional "hint")' } }, async (req) => {
    await backupsEnabled();
    const me = req.auth!.sub;
    if (await rateLimited(`backup:${me}`, 12, 86400)) throw tooMany();
    const file = await readUpload(req);
    const hint = parse(z.enum(['passphrase', 'recovery_key']).default('passphrase'), (file.fields as any)?.hint?.value ?? undefined);
    const id = randomUUID();
    const key = `backup/${me}/${id}`;
    const size = await storage.put(key, file.file, 'application/octet-stream');
    if (file.file.truncated) {
      await storage.delete(key);
      throw badRequest('file_too_large', `Maximal ${Math.round(config.storage.maxUploadBytes / 1024 / 1024)} MB`);
    }
    await q(`INSERT INTO media (id, owner_id, kind, size, storage_key) VALUES ($1,$2,'backup',$3,$4)`, [id, me, size, key]);
    const old = await one(`SELECT media_id FROM backups WHERE user_id=$1`, [me]);
    await q(
      `INSERT INTO backups (user_id, media_id, size, hint) VALUES ($1,$2,$3,$4)
       ON CONFLICT (user_id) DO UPDATE SET media_id=$2, size=$3, hint=$4, created_at=now()`,
      [me, id, size, hint],
    );
    if (old?.media_id) await deleteMedia(old.media_id);
    return { size, hint, createdAt: new Date().toISOString() };
  });

  app.get('/backups/download', { config: { summary: 'Download the encrypted backup blob' } }, async (req, reply) => {
    const b = await one(`SELECT m.storage_key, m.size FROM backups b JOIN media m ON m.id=b.media_id WHERE b.user_id=$1`, [req.auth!.sub]);
    if (!b) throw notFound('no_backup', 'Kein Backup vorhanden');
    const r = await storage.get(b.storage_key);
    reply.header('Content-Type', 'application/octet-stream');
    reply.header('Content-Length', r.size);
    reply.header('Cache-Control', 'no-store');
    return reply.send(r.stream);
  });

  app.delete('/backups', async (req) => {
    const b = await one(`DELETE FROM backups WHERE user_id=$1 RETURNING media_id`, [req.auth!.sub]);
    if (b?.media_id) await deleteMedia(b.media_id);
    return { ok: true };
  });
}
