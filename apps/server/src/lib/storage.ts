import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { S3Client, GetObjectCommand, DeleteObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { config } from '../config.js';
import { one, q } from '../db.js';

export interface Storage {
  put(key: string, body: Readable | Buffer, contentType: string): Promise<number>;
  get(key: string, range?: { start: number; end?: number }): Promise<{ stream: Readable; size: number }>;
  delete(key: string): Promise<void>;
  /** optional direct download URL (S3 presigned) */
  signedUrl?(key: string, ttlSec: number): Promise<string>;
}

class LocalStorage implements Storage {
  constructor(private dir: string) {}
  private p(key: string) {
    const safe = key.replace(/[^a-zA-Z0-9/_.-]/g, '_').replace(/\.\.+/g, '_');
    return path.join(this.dir, safe);
  }
  async put(key: string, body: Readable | Buffer) {
    const file = this.p(key);
    await mkdir(path.dirname(file), { recursive: true });
    if (Buffer.isBuffer(body)) await pipeline(Readable.from([body]), createWriteStream(file));
    else await pipeline(body, createWriteStream(file));
    return (await stat(file)).size;
  }
  async get(key: string, range?: { start: number; end?: number }) {
    const file = this.p(key);
    const s = await stat(file);
    return { stream: createReadStream(file, range ? { start: range.start, end: range.end } : undefined), size: s.size };
  }
  async delete(key: string) {
    await rm(this.p(key), { force: true });
  }
}

class S3Storage implements Storage {
  private s3 = new S3Client({
    region: config.storage.s3Region,
    endpoint: config.storage.s3Endpoint || undefined,
    forcePathStyle: config.storage.s3ForcePathStyle,
    credentials: config.storage.s3AccessKey
      ? { accessKeyId: config.storage.s3AccessKey, secretAccessKey: config.storage.s3SecretKey }
      : undefined,
  });
  async put(key: string, body: Readable | Buffer, contentType: string) {
    const up = new Upload({ client: this.s3, params: { Bucket: config.storage.s3Bucket, Key: key, Body: body, ContentType: contentType } });
    await up.done();
    const head = await this.s3.send(new HeadObjectCommand({ Bucket: config.storage.s3Bucket, Key: key }));
    return Number(head.ContentLength ?? 0);
  }
  async get(key: string, range?: { start: number; end?: number }) {
    const r = await this.s3.send(
      new GetObjectCommand({
        Bucket: config.storage.s3Bucket,
        Key: key,
        Range: range ? `bytes=${range.start}-${range.end ?? ''}` : undefined,
      }),
    );
    const size = Number(r.ContentRange?.split('/')[1] ?? r.ContentLength ?? 0);
    return { stream: r.Body as Readable, size };
  }
  async delete(key: string) {
    await this.s3.send(new DeleteObjectCommand({ Bucket: config.storage.s3Bucket, Key: key }));
  }
  async signedUrl(key: string, ttlSec: number) {
    return getSignedUrl(this.s3, new GetObjectCommand({ Bucket: config.storage.s3Bucket, Key: key }), { expiresIn: ttlSec });
  }
}

/**
 * Media in PostgreSQL (STORAGE_DRIVER=db), for hosts without a persistent disk: on free cloud plans the file
 * system starts empty after every restart. Meant for small servers, as each file passes through memory once.
 */
export class DbStorage implements Storage {
  async put(key: string, body: Readable | Buffer) {
    let data: Buffer;
    if (Buffer.isBuffer(body)) data = body;
    else {
      const chunks: Buffer[] = [];
      for await (const chunk of body) chunks.push(chunk as Buffer);
      data = Buffer.concat(chunks);
    }
    await q(`INSERT INTO media_blobs (key, data) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET data = excluded.data, created_at = now()`, [key, data]);
    return data.length;
  }
  async get(key: string, range?: { start: number; end?: number }) {
    // substring() counts from 1; without an end the range runs to the last byte
    const row = range
      ? await one<{ size: number; data: Buffer }>(
          `SELECT octet_length(data) AS size, substring(data FROM $2::int FOR coalesce($3::int, octet_length(data))) AS data FROM media_blobs WHERE key = $1`,
          [key, range.start + 1, range.end === undefined ? null : range.end - range.start + 1],
        )
      : await one<{ size: number; data: Buffer }>(`SELECT octet_length(data) AS size, data FROM media_blobs WHERE key = $1`, [key]);
    // the same error as a missing file of the local driver
    if (!row) throw Object.assign(new Error(`no stored file ${key}`), { code: 'ENOENT' });
    return { stream: Readable.from([row.data]), size: Number(row.size) };
  }
  async delete(key: string) {
    await q(`DELETE FROM media_blobs WHERE key = $1`, [key]);
  }
}

function createStorage(): Storage {
  if (config.storage.driver === 's3') return new S3Storage();
  if (config.storage.driver === 'db') return new DbStorage();
  return new LocalStorage(path.resolve(config.storage.localDir));
}

export const storage: Storage = createStorage();
