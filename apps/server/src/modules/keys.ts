import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { one, q, tx } from '../db.js';
import { badRequest, conflict, parse } from '../lib/http.js';
import { requireAuth } from '../lib/auth.js';
import { toUser } from '../realtime/io.js';
import { securityEvent } from '../lib/audit.js';

const b64 = z.string().regex(/^[A-Za-z0-9_-]+$/).max(200);
const key32 = b64.refine((s) => Buffer.from(s, 'base64url').length === 32, 'expected 32-byte key');
const sig64 = b64.refine((s) => Buffer.from(s, 'base64url').length === 64, 'expected 64-byte signature');
const buf = (s: string) => Buffer.from(s, 'base64url');
const enc = (b: Buffer | null) => (b ? b.toString('base64url') : null);

const spkSchema = z.object({ id: z.number().int().nonnegative(), publicKey: key32, signature: sig64 });
const otkSchema = z.array(z.object({ id: z.number().int().nonnegative(), publicKey: key32 })).max(200);

export interface DeviceKeyInfo {
  userId: string;
  deviceId: string;
  identityKey: string;
  signingKey: string;
  identitySig: string;
  platform: string;
}

/** Active devices (with published keys) of the given users. */
export async function activeDevices(userIds: string[]): Promise<DeviceKeyInfo[]> {
  if (!userIds.length) return [];
  const rows = await q(
    `SELECT id, user_id, identity_key, signing_key, identity_sig, platform FROM devices
      WHERE user_id = ANY($1::uuid[]) AND revoked_at IS NULL AND identity_key IS NOT NULL ORDER BY created_at`,
    [userIds],
  );
  return rows.map((r) => ({
    userId: r.user_id,
    deviceId: r.id,
    identityKey: enc(r.identity_key)!,
    signingKey: enc(r.signing_key)!,
    identitySig: enc(r.identity_sig)!,
    platform: r.platform,
  }));
}

/** Tell everyone who shares a chat with `userId` (and the user's own devices) to refresh device lists. */
export async function notifyDevicesChanged(userId: string) {
  const peers = await q<{ user_id: string }>(
    `SELECT DISTINCT m2.user_id FROM chat_members m1 JOIN chat_members m2 ON m2.chat_id = m1.chat_id
      WHERE m1.user_id = $1 AND m1.left_at IS NULL AND m2.left_at IS NULL`,
    [userId],
  );
  const ids = new Set(peers.map((p) => p.user_id));
  ids.add(userId);
  toUser([...ids], 'devices:changed', { userId });
}

export default async function keyRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireAuth);

  app.put('/keys/device', { config: { summary: 'Publish identity, signed prekey and one-time prekeys for this device' } }, async (req) => {
    const body = parse(
      z.object({ identityKey: key32, signingKey: key32, identitySig: sig64, signedPreKey: spkSchema, oneTimePreKeys: otkSchema }),
      req.body,
    );
    const { sub: userId, did: deviceId } = req.auth!;
    const dev = await one(`SELECT identity_key FROM devices WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL`, [deviceId, userId]);
    if (!dev) throw badRequest('device_unknown');
    if (dev.identity_key && !buf(body.identityKey).equals(dev.identity_key))
      throw conflict('identity_immutable', 'A device identity cannot be changed; register a new device instead');
    await tx(async (c) => {
      await c.query(
        `UPDATE devices SET identity_key=$2, signing_key=$3, identity_sig=$4, signed_prekey_id=$5, signed_prekey=$6, signed_prekey_sig=$7, last_active_at=now() WHERE id=$1`,
        [deviceId, buf(body.identityKey), buf(body.signingKey), buf(body.identitySig), body.signedPreKey.id, buf(body.signedPreKey.publicKey), buf(body.signedPreKey.signature)],
      );
      for (const k of body.oneTimePreKeys)
        await c.query(`INSERT INTO one_time_prekeys (device_id, key_id, public_key) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [deviceId, k.id, buf(k.publicKey)]);
    });
    if (!dev.identity_key) {
      await securityEvent(userId, 'device_keys_published', req, { deviceId });
      await notifyDevicesChanged(userId);
    }
    return { ok: true };
  });

  app.post('/keys/prekeys', { config: { summary: 'Upload additional one-time prekeys' } }, async (req) => {
    const body = parse(z.object({ oneTimePreKeys: otkSchema }), req.body);
    for (const k of body.oneTimePreKeys)
      await q(`INSERT INTO one_time_prekeys (device_id, key_id, public_key) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [req.auth!.did, k.id, buf(k.publicKey)]);
    return { ok: true };
  });

  app.put('/keys/signed-prekey', { config: { summary: 'Rotate signed prekey' } }, async (req) => {
    const body = parse(spkSchema, req.body);
    await q(`UPDATE devices SET signed_prekey_id=$2, signed_prekey=$3, signed_prekey_sig=$4 WHERE id=$1`, [
      req.auth!.did,
      body.id,
      buf(body.publicKey),
      buf(body.signature),
    ]);
    return { ok: true };
  });

  app.get('/keys/count', async (req) => {
    const r = await one<{ n: number }>(`SELECT count(*)::int AS n FROM one_time_prekeys WHERE device_id=$1`, [req.auth!.did]);
    const d = await one(`SELECT signed_prekey_id FROM devices WHERE id=$1`, [req.auth!.did]);
    return { oneTimePreKeys: r?.n ?? 0, signedPreKeyId: d?.signed_prekey_id ?? null };
  });

  app.post('/keys/devices', { config: { summary: 'List active devices (identity keys) of users' } }, async (req) => {
    const body = parse(z.object({ userIds: z.array(z.string().uuid()).max(1100) }), req.body);
    return activeDevices(body.userIds);
  });

  app.post('/keys/bundles', { config: { summary: 'Fetch prekey bundles (consumes one one-time prekey per device)' } }, async (req) => {
    const body = parse(z.object({ deviceIds: z.array(z.string().uuid()).min(1).max(1100) }), req.body);
    const rows = await q(
      `SELECT id, user_id, identity_key, signing_key, identity_sig, signed_prekey_id, signed_prekey, signed_prekey_sig
         FROM devices WHERE id = ANY($1::uuid[]) AND revoked_at IS NULL AND identity_key IS NOT NULL`,
      [body.deviceIds],
    );
    const out = [];
    for (const r of rows) {
      const otk = await one(
        `DELETE FROM one_time_prekeys WHERE ctid IN (SELECT ctid FROM one_time_prekeys WHERE device_id=$1 ORDER BY key_id LIMIT 1 FOR UPDATE SKIP LOCKED)
         RETURNING key_id, public_key`,
        [r.id],
      );
      out.push({
        userId: r.user_id,
        deviceId: r.id,
        identityKey: enc(r.identity_key),
        signingKey: enc(r.signing_key),
        identitySig: enc(r.identity_sig),
        signedPreKeyId: r.signed_prekey_id,
        signedPreKey: enc(r.signed_prekey),
        signedPreKeySig: enc(r.signed_prekey_sig),
        oneTimePreKeyId: otk?.key_id,
        oneTimePreKey: otk ? enc(otk.public_key) : undefined,
      });
      if (otk) {
        // ask the owner to replenish when running low
        const left = await one<{ n: number }>(`SELECT count(*)::int AS n FROM one_time_prekeys WHERE device_id=$1`, [r.id]);
        if ((left?.n ?? 0) < 20) toUser(r.user_id, 'keys:low', { deviceId: r.id, remaining: left?.n ?? 0 });
      }
    }
    return out;
  });
}
