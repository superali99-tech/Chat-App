import { sha512 } from '@noble/hashes/sha2.js';
import { gcm } from '@noble/ciphers/aes.js';
import { generateDH, dh } from './keys.js';
import { compareBytes, concat, fromB64, hkdfSha256, randomBytes, toB64, utf8, CryptoError } from './util.js';

/* ------------------------------------------------------------------ */
/* Safety numbers                                                      */
/* ------------------------------------------------------------------ */

const FINGERPRINT_ITERATIONS = 5200;

function userFingerprint(userId: string, keys: Uint8Array[]): string {
  const sorted = [...keys].sort(compareBytes);
  const joined = concat(...sorted);
  let hash = sha512(concat(new Uint8Array([0, 2]), joined, utf8(userId)));
  for (let i = 0; i < FINGERPRINT_ITERATIONS; i++) hash = sha512(concat(hash, joined));
  let digits = '';
  for (let i = 0; i < 6; i++) {
    const c = hash.slice(i * 5, i * 5 + 5);
    const n = c[0] * 2 ** 32 + c[1] * 2 ** 24 + c[2] * 2 ** 16 + c[3] * 2 ** 8 + c[4];
    digits += String(n % 100000).padStart(5, '0');
  }
  return digits;
}

/**
 * 60-digit safety number for a conversation between two users. Both sides compute the same
 * number when they see the same (identity) signing keys for all devices.
 */
export function safetyNumber(
  localUserId: string,
  localKeys: Uint8Array[],
  remoteUserId: string,
  remoteKeys: Uint8Array[],
): { digits: string; groups: string[]; qr: string } {
  const a = userFingerprint(localUserId, localKeys);
  const b = userFingerprint(remoteUserId, remoteKeys);
  const digits = localUserId < remoteUserId ? a + b : b + a;
  const groups = digits.match(/.{5}/g)!;
  return { digits, groups, qr: `verda-sn:1:${digits}` };
}

/* ------------------------------------------------------------------ */
/* Sealed box (ECIES with X25519 + HKDF + AES-256-GCM)                  */
/* Used for device-link transfers and encrypted push payloads.          */
/* ------------------------------------------------------------------ */

export function seal(recipientPub: Uint8Array, plaintext: Uint8Array): string {
  const eph = generateDH();
  const k = hkdfSha256(dh(eph.priv, recipientPub), concat(eph.pub, recipientPub), 'VerdaSeal', 44);
  const ct = gcm(k.slice(0, 32), k.slice(32, 44)).encrypt(plaintext);
  return `${toB64(eph.pub)}.${toB64(ct)}`;
}

export function openSealed(recipient: { pub: Uint8Array; priv: Uint8Array }, sealed: string): Uint8Array {
  const [e, c] = sealed.split('.');
  if (!e || !c) throw new CryptoError('bad_format');
  const ephPub = fromB64(e);
  const k = hkdfSha256(dh(recipient.priv, ephPub), concat(ephPub, recipient.pub), 'VerdaSeal', 44);
  try {
    return gcm(k.slice(0, 32), k.slice(32, 44)).decrypt(fromB64(c));
  } catch {
    throw new CryptoError('bad_mac');
  }
}

/* ------------------------------------------------------------------ */
/* Media / file encryption (WebCrypto AES-256-GCM, fast for big blobs)  */
/* ------------------------------------------------------------------ */

const subtle = () => {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error('WebCrypto not available');
  return s;
};

const buf = (u: Uint8Array): ArrayBuffer => u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;

export interface EncryptedBlob {
  /** iv (12 bytes) || ciphertext+tag */
  data: Uint8Array;
  key: string;
  sha256: string;
}

export async function encryptFile(plain: Uint8Array): Promise<EncryptedBlob> {
  const rawKey = randomBytes(32);
  const iv = randomBytes(12);
  const key = await subtle().importKey('raw', buf(rawKey), 'AES-GCM', false, ['encrypt']);
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv: buf(iv) }, key, buf(plain)));
  const data = concat(iv, ct);
  const digest = new Uint8Array(await subtle().digest('SHA-256', buf(data)));
  return { data, key: toB64(rawKey), sha256: toB64(digest) };
}

export async function decryptFile(data: Uint8Array, keyB64: string, sha256B64?: string): Promise<Uint8Array> {
  if (sha256B64) {
    const digest = new Uint8Array(await subtle().digest('SHA-256', buf(data)));
    if (toB64(digest) !== sha256B64) throw new CryptoError('bad_mac', 'file hash mismatch');
  }
  const key = await subtle().importKey('raw', buf(fromB64(keyB64)), 'AES-GCM', false, ['decrypt']);
  try {
    return new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: buf(data.slice(0, 12)) }, key, buf(data.slice(12))));
  } catch {
    throw new CryptoError('bad_mac', 'file decryption failed');
  }
}

/* ------------------------------------------------------------------ */
/* Backups: passphrase → PBKDF2-SHA256 (600k) → AES-256-GCM             */
/* Format: "VRDB" | 0x01 | salt(16) | iv(12) | ciphertext               */
/* ------------------------------------------------------------------ */

const MAGIC = utf8('VRDB');
export const BACKUP_PBKDF2_ITERATIONS = 600_000;

async function backupKey(passphrase: string, salt: Uint8Array, iterations: number) {
  const base = await subtle().importKey('raw', buf(utf8(passphrase.normalize('NFKC'))), 'PBKDF2', false, ['deriveKey']);
  return subtle().deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: buf(salt), iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptBackup(plain: Uint8Array, passphrase: string, iterations = BACKUP_PBKDF2_ITERATIONS) {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = await backupKey(passphrase, salt, iterations);
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv: buf(iv) }, key, buf(plain)));
  const it = new Uint8Array(4);
  new DataView(it.buffer).setUint32(0, iterations);
  return concat(MAGIC, new Uint8Array([1]), it, salt, iv, ct);
}

export async function decryptBackup(data: Uint8Array, passphrase: string): Promise<Uint8Array> {
  if (data.length < 37 || compareBytes(data.slice(0, 4), MAGIC) !== 0 || data[4] !== 1)
    throw new CryptoError('bad_format', 'not a Verda backup');
  const iterations = new DataView(data.buffer, data.byteOffset + 5, 4).getUint32(0);
  const salt = data.slice(9, 25);
  const iv = data.slice(25, 37);
  const key = await backupKey(passphrase, salt, iterations);
  try {
    return new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: buf(iv) }, key, buf(data.slice(37))));
  } catch {
    throw new CryptoError('bad_mac', 'wrong passphrase or corrupted backup');
  }
}

/** Random 64-digit recovery key for backups (like WhatsApp's 64-digit key). */
export function generateRecoveryKey(): string {
  let out = '';
  while (out.length < 64) for (const x of randomBytes(64)) if (x < 250 && out.length < 64) out += String(x % 10);
  return out;
}
