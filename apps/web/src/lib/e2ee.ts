/**
 * Device keystore and end-to-end encryption (Signal protocol building blocks from @verda/crypto):
 *  - X3DH + Double Ratchet sessions per remote device (1:1 chats, own other devices, sender-key distribution)
 *  - Sender Keys for groups
 *  - TOFU tracking of contacts' device keys → "security code changed" notices, safety numbers
 * All state mutations run inside `cryptoLock` so concurrent send/receive never corrupt a ratchet.
 */
import {
  decrypt,
  emptyRecord,
  encrypt,
  fromB64,
  generateIdentity,
  generateOneTimePreKeys,
  generateSignedPreKey,
  hasSession,
  initiateSession,
  randomId,
  safetyNumber,
  toB64,
  verifyBundle,
  createSenderKey,
  fromDistribution,
  groupDecrypt,
  groupEncrypt,
  distribution,
  type Envelope,
  type IdentityKeyPair,
  type KeyPair,
  type PreKeyBundle,
  type SessionRecord,
  type SenderKeyDistribution,
} from '@verda/crypto';
import { adb, kv, type SenderKeyRow } from './db';
import { api, ApiError } from './api';
import { Mutex, emit } from './bus';
import type { DeviceKeyInfo } from './types';

export const cryptoLock = new Mutex();

let identity: IdentityKeyPair | null = null;
let me: { userId: string; deviceId: string } | null = null;
const spks = new Map<number, KeyPair>();
const otks = new Map<number, KeyPair>();
const sessions = new Map<string, SessionRecord>();

export function myIdentity() {
  return identity;
}

export function myDevice() {
  if (!me) throw new Error('keystore not initialised');
  return me;
}

export async function initKeystore(userId: string, deviceId: string) {
  me = { userId, deviceId };
  sessions.clear();
  spks.clear();
  otks.clear();
  identity = (await kv.get<IdentityKeyPair>('identity')) ?? null;
  for (const s of await adb().getAll('spks')) spks.set(s.id, s.keyPair);
  for (const o of await adb().getAll('otks')) otks.set(o.id, o.keyPair);
}

/** Create and publish this device's keys (first start after login). */
export async function ensureRegistered() {
  if (!identity) {
    const id = generateIdentity();
    const spk = generateSignedPreKey(id, randomId());
    const start = randomId() % 0x40000000;
    const batch = generateOneTimePreKeys(start, 100);
    const tx = adb().transaction(['kv', 'spks', 'otks'], 'readwrite');
    await tx.objectStore('kv').put(id, 'identity');
    await tx.objectStore('kv').put(start + 100, 'nextOtkId');
    await tx.objectStore('kv').put(spk.id, 'currentSpk');
    await tx.objectStore('kv').put(false, 'registered');
    await tx.objectStore('spks').put(spk);
    for (const k of batch) await tx.objectStore('otks').put(k);
    await tx.done;
    identity = id;
    spks.set(spk.id, spk.keyPair);
    for (const k of batch) otks.set(k.id, k.keyPair);
  }
  if (await kv.get('registered')) return;
  const spkId = (await kv.get<number>('currentSpk'))!;
  const spk = (await adb().get('spks', spkId))!;
  const list = await adb().getAll('otks');
  try {
    await api('/keys/device', {
      method: 'PUT',
      body: {
        identityKey: toB64(identity.dh.pub),
        signingKey: toB64(identity.sign.pub),
        identitySig: toB64(identity.binding),
        signedPreKey: { id: spk.id, publicKey: toB64(spk.keyPair.pub), signature: toB64(spk.signature) },
        oneTimePreKeys: list.slice(0, 200).map((k) => ({ id: k.id, publicKey: toB64(k.keyPair.pub) })),
      },
    });
  } catch (e) {
    if (e instanceof ApiError && e.code === 'identity_immutable') {
      // keys of this device were lost locally (site data cleared) – this device must log in again
      emit('session:expired', { userId: me?.userId, code: 'keys_lost' });
    }
    throw e;
  }
  await kv.set('registered', true);
}

export async function replenishPreKeys(min = 40, batch = 100) {
  return cryptoLock.run(async () => {
    const { oneTimePreKeys } = await api<{ oneTimePreKeys: number }>('/keys/count');
    if (oneTimePreKeys >= min) return;
    const start = (await kv.get<number>('nextOtkId')) ?? randomId() % 0x40000000;
    const keys = generateOneTimePreKeys(start, batch);
    const tx = adb().transaction(['kv', 'otks'], 'readwrite');
    for (const k of keys) await tx.objectStore('otks').put(k);
    await tx.objectStore('kv').put(start + batch, 'nextOtkId');
    await tx.done;
    for (const k of keys) otks.set(k.id, k.keyPair);
    await api('/keys/prekeys', { body: { oneTimePreKeys: keys.map((k) => ({ id: k.id, publicKey: toB64(k.keyPair.pub) })) } });
  });
}

/** Signed prekeys are rotated weekly; old ones are kept 30 days for in-flight session setups. */
export async function maybeRotateSignedPreKey(maxAgeDays = 7) {
  return cryptoLock.run(async () => {
    if (!identity) return;
    const currentId = await kv.get<number>('currentSpk');
    const current = currentId !== undefined ? await adb().get('spks', currentId) : undefined;
    if (current && Date.now() - current.createdAt < maxAgeDays * 86400_000) return;
    const spk = generateSignedPreKey(identity, randomId());
    await adb().put('spks', spk);
    spks.set(spk.id, spk.keyPair);
    await api('/keys/signed-prekey', { method: 'PUT', body: { id: spk.id, publicKey: toB64(spk.keyPair.pub), signature: toB64(spk.signature) } });
    await kv.set('currentSpk', spk.id);
    for (const old of await adb().getAll('spks')) {
      if (old.id !== spk.id && Date.now() - old.createdAt > 37 * 86400_000) {
        await adb().delete('spks', old.id);
        spks.delete(old.id);
      }
    }
  });
}

/* ───────────── sessions ───────────── */

async function loadSession(deviceId: string): Promise<SessionRecord> {
  let r = sessions.get(deviceId);
  if (!r) {
    r = (await adb().get('sessions', deviceId))?.record ?? emptyRecord();
    sessions.set(deviceId, r);
  }
  return r;
}

async function saveSession(deviceId: string, userId: string, record: SessionRecord) {
  sessions.set(deviceId, record);
  await adb().put('sessions', { deviceId, userId, record, updatedAt: Date.now() });
}

export async function dropSession(deviceId: string) {
  sessions.delete(deviceId);
  await adb().delete('sessions', deviceId);
}

/** Make sure every device has a ratchet session; fetches prekey bundles for the missing ones. */
async function ensureSessions(devices: DeviceKeyInfo[], forceNew: string[] = []) {
  const missing: DeviceKeyInfo[] = [];
  for (const d of devices) {
    if (forceNew.includes(d.deviceId) || !hasSession(await loadSession(d.deviceId))) missing.push(d);
  }
  if (!missing.length) return;
  for (let i = 0; i < missing.length; i += 500) {
    const chunk = missing.slice(i, i + 500);
    const bundles = await api<any[]>('/keys/bundles', { body: { deviceIds: chunk.map((d) => d.deviceId) } });
    for (const b of bundles) {
      const info = chunk.find((d) => d.deviceId === b.deviceId);
      // the bundle must belong to the identity announced in the device list (and the one we trusted before)
      if (!info || info.identityKey !== b.identityKey || info.signingKey !== b.signingKey) continue;
      if (!(await checkDeviceIdentity(info))) continue;
      const bundle: PreKeyBundle = {
        identityKey: fromB64(b.identityKey),
        signingKey: fromB64(b.signingKey),
        identitySig: fromB64(b.identitySig),
        signedPreKeyId: b.signedPreKeyId,
        signedPreKey: fromB64(b.signedPreKey),
        signedPreKeySig: fromB64(b.signedPreKeySig),
        ...(b.oneTimePreKey ? { oneTimePreKeyId: b.oneTimePreKeyId, oneTimePreKey: fromB64(b.oneTimePreKey) } : {}),
      };
      try {
        verifyBundle(bundle);
      } catch {
        console.warn('[e2ee] invalid prekey bundle signature for device', b.deviceId);
        continue;
      }
      const state = initiateSession(identity!, bundle);
      const old = await loadSession(b.deviceId);
      const next: SessionRecord = { current: state, previous: [...(old.current ? [old.current] : []), ...old.previous].slice(0, 5) };
      await saveSession(b.deviceId, b.userId, next);
    }
  }
}

/** TOFU: a device id is bound to one identity forever (the server enforces this too). */
async function checkDeviceIdentity(d: DeviceKeyInfo): Promise<boolean> {
  const known = await adb().get('devices', d.deviceId);
  if (!known) {
    await adb().put('devices', { ...d, firstSeen: Date.now() });
    return true;
  }
  if (known.identityKey !== d.identityKey || known.signingKey !== d.signingKey) {
    console.error('[e2ee] identity key of a known device changed — refusing', d.deviceId);
    return false;
  }
  return true;
}

export interface EncryptedEnvelope {
  deviceId: string;
  type: 1 | 2;
  body: string;
}

/** Encrypt one plaintext for many devices (pairwise). Devices without a usable session are skipped. */
export async function encryptForDevices(devices: DeviceKeyInfo[], plaintext: Uint8Array, opts: { freshSessionFor?: string[] } = {}) {
  await ensureSessions(devices, opts.freshSessionFor);
  const out: EncryptedEnvelope[] = [];
  for (const d of devices) {
    const rec = await loadSession(d.deviceId);
    if (!hasSession(rec)) continue;
    const { record, envelope } = encrypt(rec, plaintext);
    await saveSession(d.deviceId, d.userId, record);
    out.push({ deviceId: d.deviceId, type: envelope.type, body: envelope.body });
  }
  return out;
}

export async function decryptFromDevice(senderUserId: string, senderDeviceId: string, envelope: Envelope) {
  if (!identity) throw new Error('no identity');
  const rec = await loadSession(senderDeviceId);
  const res = decrypt(
    rec,
    identity,
    { signedPreKey: (id) => spks.get(id), oneTimePreKey: (id) => otks.get(id) },
    envelope,
  );
  // TOFU check against the identity this device announced before
  const known = await adb().get('devices', senderDeviceId);
  const ik = toB64(res.remoteIdentityKey);
  const sk = toB64(res.remoteSigningKey);
  if (known && (known.identityKey !== ik || known.signingKey !== sk)) throw new Error('identity_mismatch');
  if (!known) await adb().put('devices', { userId: senderUserId, deviceId: senderDeviceId, identityKey: ik, signingKey: sk, identitySig: '', platform: '', firstSeen: Date.now() });
  await saveSession(senderDeviceId, senderUserId, res.record);
  if (res.usedOneTimePreKeyId !== undefined) {
    otks.delete(res.usedOneTimePreKeyId);
    await adb().delete('otks', res.usedOneTimePreKeyId);
  }
  return res;
}

/* ───────────── sender keys (groups) ───────────── */

export async function ownSenderKey(chatId: string, currentDeviceIds: Set<string>): Promise<SenderKeyRow> {
  const id = `${chatId}:self`;
  let row = await adb().get('senderKeys', id);
  // rotate when a device that knows our key is no longer in the group (member removed / device logged out)
  const stale = row?.distributedTo?.some((d) => !currentDeviceIds.has(d));
  const old = row && Date.now() - row.createdAt > 30 * 86400_000;
  if (!row || stale || old) {
    row = { id, chatId, deviceId: 'self', state: createSenderKey(), distributedTo: [], createdAt: Date.now() };
    await adb().put('senderKeys', row);
  }
  return row;
}

export async function rotateSenderKey(chatId: string) {
  await adb().delete('senderKeys', `${chatId}:self`);
}

export function groupEncryptWith(row: SenderKeyRow, chatId: string, plaintext: Uint8Array) {
  const dist = distribution(row.state);
  const { state, body } = groupEncrypt(row.state, chatId, plaintext);
  return { dist, body, next: { ...row, state } as SenderKeyRow };
}

export async function saveSenderKeyRow(row: SenderKeyRow) {
  await adb().put('senderKeys', row);
}

export async function storeRemoteSenderKey(chatId: string, deviceId: string, skd: SenderKeyDistribution) {
  const id = `${chatId}:${deviceId}`;
  const existing = await adb().get('senderKeys', id);
  if (existing && existing.state.keyId === skd.keyId && existing.state.iteration <= skd.iteration) return;
  await adb().put('senderKeys', { id, chatId, deviceId, state: fromDistribution(skd), createdAt: Date.now() });
}

export async function groupDecryptFrom(chatId: string, deviceId: string, body: string): Promise<Uint8Array> {
  const row = await adb().get('senderKeys', `${chatId}:${deviceId}`);
  if (!row) throw Object.assign(new Error('no_sender_key'), { code: 'no_sender_key' });
  const { state, plaintext } = groupDecrypt(row.state, chatId, body);
  await adb().put('senderKeys', { ...row, state });
  return plaintext;
}

export async function forgetChatKeys(chatId: string) {
  const tx = adb().transaction('senderKeys', 'readwrite');
  for (const k of await tx.store.index('chatId').getAllKeys(chatId)) await tx.store.delete(k);
  await tx.done;
}

/* ───────────── identity changes & safety numbers ───────────── */

/**
 * Compare the set of device keys of a user with what we saw before.
 * Returns 'changed' when a previously known set changed (→ show security notice, reset verification).
 */
export async function trackUserKeys(userId: string, devices: DeviceKeyInfo[]): Promise<'new' | 'same' | 'changed'> {
  if (!devices.length) return 'same';
  const keys = [...new Set(devices.map((d) => d.signingKey))].sort();
  const row = await adb().get('identities', userId);
  if (!row) {
    await adb().put('identities', { userId, keys, verified: false, updatedAt: Date.now() });
    return 'new';
  }
  const same = row.keys.length === keys.length && row.keys.every((k, i) => k === keys[i]);
  if (same) return 'same';
  // only a REMOVED device does not change trust in the remaining keys
  const added = keys.some((k) => !row.keys.includes(k));
  await adb().put('identities', { userId, keys, verified: added ? false : row.verified, updatedAt: Date.now() });
  return added ? 'changed' : 'same';
}

export async function identityInfo(userId: string) {
  return adb().get('identities', userId);
}

export async function setVerified(userId: string, verified: boolean) {
  const row = await adb().get('identities', userId);
  if (row) await adb().put('identities', { ...row, verified });
}

export async function computeSafetyNumber(myUserId: string, myDevices: DeviceKeyInfo[], peerId: string, peerDevices: DeviceKeyInfo[]) {
  const mine = [...new Set(myDevices.map((d) => d.signingKey))].map(fromB64);
  const theirs = [...new Set(peerDevices.map((d) => d.signingKey))].map(fromB64);
  return safetyNumber(myUserId, mine, peerId, theirs);
}
