/**
 * Sender Keys for efficient group encryption (as used by Signal / WhatsApp groups).
 * Each sender device keeps a symmetric hash ratchet per group and distributes the
 * chain key + a signing public key to every member device via pairwise sessions.
 * Group messages are then encrypted once and signed with the sender's signing key.
 */
import { gcm } from '@noble/ciphers/aes.js';
import { generateSigning, sign, verify, randomId } from './keys.js';
import { concat, fromB64, hkdfSha256, hmacSha256, randomBytes, toB64, u32, utf8, CryptoError } from './util.js';

const MAX_GROUP_SKIP = 2000;
const MAX_GROUP_SKIPPED = 500;

export interface SenderKeyState {
  keyId: number;
  chainKey: Uint8Array;
  iteration: number;
  signPub: Uint8Array;
  signPriv?: Uint8Array;
  skipped: { n: number; mk: Uint8Array }[];
}

export interface SenderKeyDistribution {
  keyId: number;
  iteration: number;
  chainKey: string;
  signPub: string;
}

export function createSenderKey(): SenderKeyState {
  const s = generateSigning();
  return { keyId: randomId(), chainKey: randomBytes(32), iteration: 0, signPub: s.pub, signPriv: s.priv, skipped: [] };
}

export function distribution(state: SenderKeyState): SenderKeyDistribution {
  return { keyId: state.keyId, iteration: state.iteration, chainKey: toB64(state.chainKey), signPub: toB64(state.signPub) };
}

export function fromDistribution(d: SenderKeyDistribution): SenderKeyState {
  return { keyId: d.keyId, iteration: d.iteration, chainKey: fromB64(d.chainKey), signPub: fromB64(d.signPub), skipped: [] };
}

function step(ck: Uint8Array): [Uint8Array, Uint8Array] {
  return [hmacSha256(ck, new Uint8Array([2])), hmacSha256(ck, new Uint8Array([1]))];
}

function keys(mk: Uint8Array) {
  const k = hkdfSha256(mk, undefined, 'VerdaGroupMessage', 44);
  return { key: k.slice(0, 32), nonce: k.slice(32, 44) };
}

function signedPart(groupId: string, keyId: number, iteration: number, ct: Uint8Array) {
  return concat(utf8(groupId), u32(keyId), u32(iteration), ct);
}

export function groupEncrypt(
  state: SenderKeyState,
  groupId: string,
  plaintext: Uint8Array,
): { state: SenderKeyState; body: string } {
  if (!state.signPriv) throw new CryptoError('no_sender_key', 'not our sender key');
  const next = structuredClone(state);
  const [nextCk, mk] = step(next.chainKey);
  const iteration = next.iteration;
  next.chainKey = nextCk;
  next.iteration += 1;
  const { key, nonce } = keys(mk);
  const ct = gcm(key, nonce, concat(utf8(groupId), u32(next.keyId))).encrypt(plaintext);
  const sig = sign(next.signPriv!, signedPart(groupId, next.keyId, iteration, ct));
  return { state: next, body: JSON.stringify({ v: 1, k: next.keyId, i: iteration, c: toB64(ct), s: toB64(sig) }) };
}

export function parseGroupKeyId(body: string): number {
  try {
    const w = JSON.parse(body);
    if (typeof w.k === 'number') return w.k;
  } catch {
    /* fallthrough */
  }
  throw new CryptoError('bad_format');
}

export function groupDecrypt(
  state: SenderKeyState,
  groupId: string,
  body: string,
): { state: SenderKeyState; plaintext: Uint8Array } {
  let w: { v: number; k: number; i: number; c: string; s: string };
  try {
    w = JSON.parse(body);
  } catch {
    throw new CryptoError('bad_format');
  }
  if (w.v !== 1 || w.k !== state.keyId) throw new CryptoError('no_sender_key', 'unknown sender key id');
  const ct = fromB64(w.c);
  if (!verify(state.signPub, signedPart(groupId, w.k, w.i, ct), fromB64(w.s))) throw new CryptoError('bad_signature');
  const next = structuredClone(state);
  let mk: Uint8Array | undefined;
  if (w.i < next.iteration) {
    const idx = next.skipped.findIndex((s) => s.n === w.i);
    if (idx < 0) throw new CryptoError('duplicate');
    mk = next.skipped[idx].mk;
    next.skipped.splice(idx, 1);
  } else {
    if (w.i - next.iteration > MAX_GROUP_SKIP) throw new CryptoError('too_many_skipped');
    while (next.iteration < w.i) {
      const [ck, skippedMk] = step(next.chainKey);
      next.skipped.push({ n: next.iteration, mk: skippedMk });
      next.chainKey = ck;
      next.iteration++;
    }
    if (next.skipped.length > MAX_GROUP_SKIPPED) next.skipped.splice(0, next.skipped.length - MAX_GROUP_SKIPPED);
    const [ck, m] = step(next.chainKey);
    next.chainKey = ck;
    next.iteration++;
    mk = m;
  }
  const { key, nonce } = keys(mk);
  try {
    const plaintext = gcm(key, nonce, concat(utf8(groupId), u32(w.k))).decrypt(ct);
    return { state: next, plaintext };
  } catch {
    throw new CryptoError('bad_mac');
  }
}
