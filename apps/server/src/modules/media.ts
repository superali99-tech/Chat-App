import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { randomUUID } from 'node:crypto';
import { Readable, Transform } from 'node:stream';
import sharp from 'sharp';
import { config } from '../config.js';
import { one, q } from '../db.js';
import { badRequest, notFound, tooMany } from '../lib/http.js';
import { requireAuth } from '../lib/auth.js';
import { storage } from '../lib/storage.js';
import { rateLimited } from '../lib/redis.js';

export const mediaUrl = (id: string) => `${config.apiUrl}/media/${id}`;

const IMAGE_MIME = /^image\/(jpeg|png|webp|gif|avif|heic|heif)$/;

/** Store a public (non-E2EE) image: re-encoded (strips EXIF/GPS), resized, with thumbnail. */
export async function storePublicImage(
  ownerId: string,
  input: Buffer,
  opts: { max?: number; thumb?: number; expiresAt?: Date; keepAnimation?: boolean } = {},
) {
  const max = opts.max ?? 1600;
  const id = randomUUID();
  const animated = opts.keepAnimation && (await sharp(input, { animated: true }).metadata()).pages! > 1;
  const pipeline = sharp(input, { animated: !!animated }).rotate().resize({ width: max, height: max, fit: 'inside', withoutEnlargement: true });
  const out = await pipeline.webp({ quality: 82 }).toBuffer({ resolveWithObject: true });
  const key = `public/${id}.webp`;
  await storage.put(key, out.data, 'image/webp');
  let thumbKey: string | null = null;
  if (opts.thumb) {
    const t = await sharp(input).rotate().resize(opts.thumb, opts.thumb, { fit: 'cover' }).webp({ quality: 70 }).toBuffer();
    thumbKey = `public/${id}_t.webp`;
    await storage.put(thumbKey, t, 'image/webp');
  }
  await q(
    `INSERT INTO media (id, owner_id, kind, mime, size, storage_key, width, height, thumb_key, expires_at) VALUES ($1,$2,'public','image/webp',$3,$4,$5,$6,$7,$8)`,
    [id, ownerId, out.data.length, key, out.info.width, out.info.height, thumbKey, opts.expiresAt ?? null],
  );
  await q(`INSERT INTO stats_daily (day, media_bytes) VALUES (current_date, $1) ON CONFLICT (day) DO UPDATE SET media_bytes = stats_daily.media_bytes + $1`, [out.data.length]);
  return { id, url: mediaUrl(id), thumbUrl: thumbKey ? `${mediaUrl(id)}?thumb=1` : null, width: out.info.width, height: out.info.height };
}

/** Store an arbitrary public file (video/audio for status & channels). */
export async function storePublicFile(ownerId: string, stream: Readable, mime: string, expiresAt?: Date) {
  const id = randomUUID();
  const key = `public/${id}`;
  const size = await storage.put(key, limitStream(stream), mime);
  await q(`INSERT INTO media (id, owner_id, kind, mime, size, storage_key, expires_at) VALUES ($1,$2,'public',$3,$4,$5,$6)`, [
    id,
    ownerId,
    mime,
    size,
    key,
    expiresAt ?? null,
  ]);
  return { id, url: mediaUrl(id), mime, size };
}

function limitStream(src: Readable) {
  let n = 0;
  const max = config.storage.maxUploadBytes;
  return src.pipe(
    new Transform({
      transform(chunk, _enc, cb) {
        n += chunk.length;
        if (n > max) cb(badRequest('file_too_large', `Maximal ${Math.round(max / 1024 / 1024)} MB`));
        else cb(null, chunk);
      },
    }),
  );
}

export async function readUpload(req: FastifyRequest) {
  const file = await req.file({ limits: { fileSize: config.storage.maxUploadBytes } });
  if (!file) throw badRequest('no_file');
  return file;
}

export async function deleteMedia(id: string) {
  const m = await one(`DELETE FROM media WHERE id=$1 RETURNING storage_key, thumb_key`, [id]);
  if (m) {
    await storage.delete(m.storage_key).catch(() => {});
    if (m.thumb_key) await storage.delete(m.thumb_key).catch(() => {});
  }
}

/** Extract the media id from one of our media URLs (to clean up replaced avatars etc.) */
export function mediaIdFromUrl(url: string | null | undefined): string | null {
  const m = url?.match(/\/media\/([0-9a-f-]{36})/);
  return m ? m[1] : null;
}

async function send(req: FastifyRequest, reply: FastifyReply, key: string, mime: string, size: number, cacheable: boolean) {
  const range = req.headers.range?.match(/bytes=(\d*)-(\d*)/);
  reply.header('Accept-Ranges', 'bytes');
  reply.header('Cache-Control', cacheable ? 'public, max-age=31536000, immutable' : 'private, max-age=86400');
  reply.header('Cross-Origin-Resource-Policy', 'cross-origin');
  reply.type(mime);
  if (range && size > 0 && (range[1] || range[2])) {
    const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start >= size) return reply.code(416).header('Content-Range', `bytes */${size}`).send();
    const r = await storage.get(key, { start, end });
    reply.code(206).header('Content-Range', `bytes ${start}-${end}/${size}`).header('Content-Length', end - start + 1);
    return reply.send(r.stream);
  }
  const r = await storage.get(key);
  reply.header('Content-Length', r.size);
  return reply.send(r.stream);
}

export default async function mediaRoutes(app: FastifyInstance) {
  /** Upload an end-to-end encrypted blob. The server never sees the key. */
  app.post('/media/e2ee', { preHandler: requireAuth, config: { summary: 'Upload encrypted media blob' } }, async (req) => {
    if (await rateLimited(`upload:${req.auth!.sub}`, 300, 3600)) throw tooMany();
    const file = await readUpload(req);
    const id = randomUUID();
    const key = `e2ee/${id.slice(0, 2)}/${id}`;
    const size = await storage.put(key, limitStream(file.file), 'application/octet-stream');
    if (file.file.truncated) {
      await storage.delete(key);
      throw badRequest('file_too_large');
    }
    const kind = (req.query as any)?.kind === 'backup' ? 'backup' : (req.query as any)?.kind === 'transfer' ? 'transfer' : 'e2ee';
    const retention = kind === 'backup' ? null : kind === 'transfer' ? 1 : config.storage.e2eeRetentionDays;
    await q(
      `INSERT INTO media (id, owner_id, kind, size, storage_key, expires_at) VALUES ($1,$2,$3,$4,$5, CASE WHEN $6::int IS NULL THEN NULL ELSE now() + make_interval(days => $6::int) END)`,
      [id, req.auth!.sub, kind, size, key, retention],
    );
    await q(`INSERT INTO stats_daily (day, media_bytes) VALUES (current_date, $1) ON CONFLICT (day) DO UPDATE SET media_bytes = stats_daily.media_bytes + $1`, [size]);
    return { id, url: mediaUrl(id), size };
  });

  /** Upload a public image (avatars, channel posts, status, products) */
  app.post('/media/public', { preHandler: requireAuth, config: { summary: 'Upload public image or file' } }, async (req) => {
    if (await rateLimited(`upload:${req.auth!.sub}`, 300, 3600)) throw tooMany();
    const file = await readUpload(req);
    if (IMAGE_MIME.test(file.mimetype)) {
      const buf = await file.toBuffer();
      return storePublicImage(req.auth!.sub, buf, { thumb: 320, keepAnimation: file.mimetype === 'image/gif' });
    }
    if (!/^(video|audio)\//.test(file.mimetype) && file.mimetype !== 'application/pdf') throw badRequest('unsupported_type');
    return storePublicFile(req.auth!.sub, file.file, file.mimetype);
  });

  app.get('/media/:id', { config: { summary: 'Download media (ciphertext for E2EE media)' } }, async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!/^[0-9a-f-]{36}$/.test(id)) throw notFound();
    const m = await one(`SELECT * FROM media WHERE id=$1 AND (expires_at IS NULL OR expires_at > now())`, [id]);
    if (!m) throw notFound('media_gone', 'Medium nicht mehr verfügbar');
    if (m.kind === 'backup') throw notFound(); // backups only via /backups
    const thumb = (req.query as any)?.thumb && m.thumb_key;
    if (config.storage.driver === 's3' && storage.signedUrl && m.kind === 'public') {
      return reply.redirect(await storage.signedUrl(thumb ? m.thumb_key : m.storage_key, 3600));
    }
    return send(req, reply, thumb ? m.thumb_key : m.storage_key, m.mime, thumb ? 0 : Number(m.size), m.kind === 'public');
  });

  app.delete('/media/:id', { preHandler: requireAuth }, async (req) => {
    const { id } = req.params as { id: string };
    const m = await one(`SELECT owner_id FROM media WHERE id=$1`, [id]);
    if (!m || m.owner_id !== req.auth!.sub) throw notFound();
    await deleteMedia(id);
    return { ok: true };
  });
}
