/**
 * Pairwise sessions: X3DH key agreement + Double Ratchet, following the public
 * Signal specifications (https://signal.org/docs/specifications/x3dh/ and
 * https://signal.org/docs/specifications/doubleratchet/).
 *
 * Primitives: X25519, Ed25519, HKDF-SHA256, HMAC-SHA256, AES-256-GCM
 * (all from the audited @noble libraries).
 *
 * All functions are pure with respect to their inputs: they return a NEW state
 * object, so callers can persist the state only when an operation succeeded.
 */
import { gcm } from '@noble/ciphers/aes.js';
import {
  KeyPair,
  IdentityKeyPair,
  PreKeyBundle,
  generateDH,
  dh,
  verifyBundle,
  verifyIdentityBinding,
} from './keys.js';
import {
  concat,
  equal,
  fromB64,
  hkdfSha256,
  hmacSha256,
  readU32,
  toB64,
  toHex,
  u32,
  utf8,
  CryptoError,
} from './util.js';

export const MAX_SKIP = 1000;
const MAX_SKIPPED_STORED = 2000;
const MAX_PREVIOUS_SESSIONS = 5;

interface Chain {
  key: Uint8Array;
  n: number;
}

export interface SessionState {
  version: 1;
  rootKey: Uint8Array;
  dhSelf: KeyPair;
  dhRemote: Uint8Array | null;
  sendChain: Chain | null;
  recvChain: Chain | null;
  prevSendCount: number;
  skipped: { dh: string; n: number; mk: Uint8Array }[];
  ad: Uint8Array;
  remoteIdentityKey: Uint8Array;
  remoteSigningKey: Uint8Array;
  /** initiator's X3DH ephemeral key, identifies the session */
  baseKey: Uint8Array;
  /** Present on the initiator until the first reply arrives: every outgoing message carries the X3DH header. */
  pending?: {
    identityKey: Uint8Array;
    signingKey: Uint8Array;
    identitySig: Uint8Array;
    baseKey: Uint8Array;
    signedPreKeyId: number;
    oneTimePreKeyId?: number;
  };
  createdAt: number;
}

export interface SessionRecord {
  current: SessionState | null;
  previous: SessionState[];
}

export const emptyRecord = (): SessionRecord => ({ current: null, previous: [] });

export interface Envelope {
  /** 1 = PreKey (session-establishing) message, 2 = normal ratchet message */
  type: 1 | 2;
  body: string;
}

interface WireMessage {
  v: 1;
  t: 1 | 2;
  h: string;
  c: string;
  ik?: string;
  sk?: string;
  is?: string;
  ek?: string;
  spk?: number;
  opk?: number;
}

export interface PreKeyProvider {
  signedPreKey(id: number): KeyPair | undefined;
  oneTimePreKey(id: number): KeyPair | undefined;
}

const clone = <T>(v: T): T => structuredClone(v);

function kdfRK(rk: Uint8Array, dhOut: Uint8Array): [Uint8Array, Uint8Array] {
  const out = hkdfSha256(dhOut, rk, 'VerdaRatchet', 64);
  return [out.slice(0, 32), out.slice(32, 64)];
}

function kdfCK(ck: Uint8Array): [Uint8Array, Uint8Array] {
  return [hmacSha256(ck, new Uint8Array([2])), hmacSha256(ck, new Uint8Array([1]))]; // [nextChainKey, messageKey]
}

function aeadSeal(mk: Uint8Array, plaintext: Uint8Array, ad: Uint8Array): Uint8Array {
  const k = hkdfSha256(mk, undefined, 'VerdaMessageKeys', 44);
  return gcm(k.slice(0, 32), k.slice(32, 44), ad).encrypt(plaintext);
}

function aeadOpen(mk: Uint8Array, ciphertext: Uint8Array, ad: Uint8Array): Uint8Array {
  const k = hkdfSha256(mk, undefined, 'VerdaMessageKeys', 44);
  try {
    return gcm(k.slice(0, 32), k.slice(32, 44), ad).decrypt(ciphertext);
  } catch {
    throw new CryptoError('bad_mac', 'message authentication failed');
  }
}

function encodeHeader(dhPub: Uint8Array, pn: number, n: number): Uint8Array {
  return concat(dhPub, u32(pn), u32(n));
}

function decodeHeader(h: Uint8Array): { dh: Uint8Array; pn: number; n: number } {
  if (h.length !== 40) throw new CryptoError('bad_format', 'bad header');
  return { dh: h.slice(0, 32), pn: readU32(h, 32), n: readU32(h, 36) };
}

function x3dhSecret(parts: Uint8Array[]): Uint8Array {
  const F = new Uint8Array(32).fill(0xff);
  return hkdfSha256(concat(F, ...parts), new Uint8Array(32), 'VerdaX3DH', 32);
}

function associatedData(
  initiator: { ik: Uint8Array; sk: Uint8Array },
  responder: { ik: Uint8Array; sk: Uint8Array },
): Uint8Array {
  return concat(initiator.ik, initiator.sk, responder.ik, responder.sk);
}

/** Alice: start a session with Bob from his published prekey bundle. */
export function initiateSession(identity: IdentityKeyPair, bundle: PreKeyBundle): SessionState {
  verifyBundle(bundle);
  const ek = generateDH();
  const parts = [
    dh(identity.dh.priv, bundle.signedPreKey),
    dh(ek.priv, bundle.identityKey),
    dh(ek.priv, bundle.signedPreKey),
  ];
  if (bundle.oneTimePreKey) parts.push(dh(ek.priv, bundle.oneTimePreKey));
  const sk = x3dhSecret(parts);
  const ratchetKey = generateDH();
  const [rk, cks] = kdfRK(sk, dh(ratchetKey.priv, bundle.signedPreKey));
  return {
    version: 1,
    rootKey: rk,
    dhSelf: ratchetKey,
    dhRemote: bundle.signedPreKey,
    sendChain: { key: cks, n: 0 },
    recvChain: null,
    prevSendCount: 0,
    skipped: [],
    ad: associatedData(
      { ik: identity.dh.pub, sk: identity.sign.pub },
      { ik: bundle.identityKey, sk: bundle.signingKey },
    ),
    remoteIdentityKey: bundle.identityKey,
    remoteSigningKey: bundle.signingKey,
    baseKey: ek.pub,
    pending: {
      identityKey: identity.dh.pub,
      signingKey: identity.sign.pub,
      identitySig: identity.binding,
      baseKey: ek.pub,
      signedPreKeyId: bundle.signedPreKeyId,
      oneTimePreKeyId: bundle.oneTimePreKeyId,
    },
    createdAt: Date.now(),
  };
}

function ratchetEncrypt(state: SessionState, plaintext: Uint8Array): { header: Uint8Array; ciphertext: Uint8Array } {
  if (!state.sendChain) throw new CryptoError('no_session', 'session cannot send yet');
  const [nextCk, mk] = kdfCK(state.sendChain.key);
  const header = encodeHeader(state.dhSelf.pub, state.prevSendCount, state.sendChain.n);
  state.sendChain = { key: nextCk, n: state.sendChain.n + 1 };
  return { header, ciphertext: aeadSeal(mk, plaintext, concat(state.ad, header)) };
}

function skipMessageKeys(state: SessionState, until: number) {
  if (!state.recvChain) return;
  if (state.recvChain.n + MAX_SKIP < until) throw new CryptoError('too_many_skipped');
  const dhId = toHex(state.dhRemote!);
  while (state.recvChain.n < until) {
    const [nextCk, mk] = kdfCK(state.recvChain.key);
    state.skipped.push({ dh: dhId, n: state.recvChain.n, mk });
    state.recvChain = { key: nextCk, n: state.recvChain.n + 1 };
  }
  if (state.skipped.length > MAX_SKIPPED_STORED) state.skipped.splice(0, state.skipped.length - MAX_SKIPPED_STORED);
}

function dhRatchet(state: SessionState, remoteDh: Uint8Array) {
  state.prevSendCount = state.sendChain ? state.sendChain.n : 0;
  state.dhRemote = remoteDh;
  const [rk1, ckr] = kdfRK(state.rootKey, dh(state.dhSelf.priv, remoteDh));
  state.recvChain = { key: ckr, n: 0 };
  state.dhSelf = generateDH();
  const [rk2, cks] = kdfRK(rk1, dh(state.dhSelf.priv, remoteDh));
  state.rootKey = rk2;
  state.sendChain = { key: cks, n: 0 };
}

function ratchetDecrypt(state: SessionState, headerBytes: Uint8Array, ciphertext: Uint8Array): Uint8Array {
  const header = decodeHeader(headerBytes);
  const ad = concat(state.ad, headerBytes);
  const dhId = toHex(header.dh);
  const idx = state.skipped.findIndex((s) => s.dh === dhId && s.n === header.n);
  if (idx >= 0) {
    const mk = state.skipped[idx].mk;
    const pt = aeadOpen(mk, ciphertext, ad);
    state.skipped.splice(idx, 1);
    return pt;
  }
  if (!state.dhRemote || !equal(header.dh, state.dhRemote)) {
    skipMessageKeys(state, header.pn);
    dhRatchet(state, header.dh);
  } else if (state.recvChain && header.n < state.recvChain.n) {
    throw new CryptoError('duplicate', 'message key already used');
  }
  if (!state.recvChain) throw new CryptoError('bad_format', 'no receiving chain');
  skipMessageKeys(state, header.n);
  const [nextCk, mk] = kdfCK(state.recvChain!.key);
  const pt = aeadOpen(mk, ciphertext, ad);
  state.recvChain = { key: nextCk, n: state.recvChain!.n + 1 };
  // first successful decryption → peer has our session, stop sending X3DH header
  delete state.pending;
  return pt;
}

/** Encrypt with the record's current session. */
export function encrypt(record: SessionRecord, plaintext: Uint8Array): { record: SessionRecord; envelope: Envelope } {
  if (!record.current) throw new CryptoError('no_session');
  const next = clone(record);
  const s = next.current!;
  const { header, ciphertext } = ratchetEncrypt(s, plaintext);
  const wire: WireMessage = { v: 1, t: s.pending ? 1 : 2, h: toB64(header), c: toB64(ciphertext) };
  if (s.pending) {
    wire.ik = toB64(s.pending.identityKey);
    wire.sk = toB64(s.pending.signingKey);
    wire.is = toB64(s.pending.identitySig);
    wire.ek = toB64(s.pending.baseKey);
    wire.spk = s.pending.signedPreKeyId;
    if (s.pending.oneTimePreKeyId !== undefined) wire.opk = s.pending.oneTimePreKeyId;
  }
  return { record: next, envelope: { type: wire.t, body: JSON.stringify(wire) } };
}

export interface DecryptResult {
  record: SessionRecord;
  plaintext: Uint8Array;
  /** one-time prekey consumed by this message — caller must delete it */
  usedOneTimePreKeyId?: number;
  remoteIdentityKey: Uint8Array;
  remoteSigningKey: Uint8Array;
  /** true when a new session was established by this message */
  newSession: boolean;
}

function parseWire(body: string): WireMessage {
  let w: WireMessage;
  try {
    w = JSON.parse(body);
  } catch {
    throw new CryptoError('bad_format', 'invalid envelope');
  }
  if (w.v !== 1 || (w.t !== 1 && w.t !== 2) || typeof w.h !== 'string' || typeof w.c !== 'string')
    throw new CryptoError('bad_format', 'invalid envelope');
  return w;
}

function promote(record: SessionRecord, state: SessionState, replaceIndex: number | 'current') {
  if (replaceIndex === 'current') {
    record.current = state;
    return;
  }
  record.previous.splice(replaceIndex, 1);
  if (record.current) record.previous.unshift(record.current);
  record.current = state;
  if (record.previous.length > MAX_PREVIOUS_SESSIONS) record.previous.length = MAX_PREVIOUS_SESSIONS;
}

/**
 * Decrypt an envelope from a remote device.
 * @param expectedIdentity optional trusted identity key of the sender (TOFU check is left to the caller)
 */
export function decrypt(
  record: SessionRecord,
  identity: IdentityKeyPair,
  prekeys: PreKeyProvider,
  envelope: Envelope,
): DecryptResult {
  const w = parseWire(envelope.body);
  const header = fromB64(w.h);
  const ct = fromB64(w.c);
  const candidates: { state: SessionState; where: number | 'current' }[] = [];

  if (w.t === 1) {
    if (!w.ik || !w.sk || !w.is || !w.ek || typeof w.spk !== 'number') throw new CryptoError('bad_format');
    const ik = fromB64(w.ik);
    const sk = fromB64(w.sk);
    const ek = fromB64(w.ek);
    // Retransmission of an initial message for a session we already have?
    const all = [record.current, ...record.previous];
    const existingIdx = all.findIndex((s) => s && equal(s.baseKey, ek));
    if (existingIdx >= 0) {
      const next = clone(record);
      const where = existingIdx === 0 ? ('current' as const) : existingIdx - 1;
      const state = where === 'current' ? next.current! : next.previous[where];
      const plaintext = ratchetDecrypt(state, header, ct);
      promote(next, state, where);
      return {
        record: next,
        plaintext,
        remoteIdentityKey: state.remoteIdentityKey,
        remoteSigningKey: state.remoteSigningKey,
        newSession: false,
      };
    }
    if (!verifyIdentityBinding(ik, sk, fromB64(w.is))) throw new CryptoError('bad_signature');
    const spk = prekeys.signedPreKey(w.spk);
    if (!spk) throw new CryptoError('no_prekey', `signed prekey ${w.spk} unknown`);
    let opk: KeyPair | undefined;
    if (typeof w.opk === 'number') {
      opk = prekeys.oneTimePreKey(w.opk);
      if (!opk) throw new CryptoError('no_prekey', `one-time prekey ${w.opk} unknown`);
    }
    const parts = [dh(spk.priv, ik), dh(identity.dh.priv, ek), dh(spk.priv, ek)];
    if (opk) parts.push(dh(opk.priv, ek));
    const skey = x3dhSecret(parts);
    const state: SessionState = {
      version: 1,
      rootKey: skey,
      dhSelf: spk,
      dhRemote: null,
      sendChain: null,
      recvChain: null,
      prevSendCount: 0,
      skipped: [],
      ad: associatedData({ ik, sk }, { ik: identity.dh.pub, sk: identity.sign.pub }),
      remoteIdentityKey: ik,
      remoteSigningKey: sk,
      baseKey: ek,
      createdAt: Date.now(),
    };
    const plaintext = ratchetDecrypt(state, header, ct);
    const next = clone(record);
    if (next.current) next.previous.unshift(next.current);
    if (next.previous.length > MAX_PREVIOUS_SESSIONS) next.previous.length = MAX_PREVIOUS_SESSIONS;
    next.current = state;
    return {
      record: next,
      plaintext,
      usedOneTimePreKeyId: opk ? w.opk : undefined,
      remoteIdentityKey: ik,
      remoteSigningKey: sk,
      newSession: true,
    };
  }

  if (record.current) candidates.push({ state: record.current, where: 'current' });
  record.previous.forEach((s, i) => candidates.push({ state: s, where: i }));
  if (!candidates.length) throw new CryptoError('no_session');
  let lastErr: unknown;
  for (const c of candidates) {
    const state = clone(c.state);
    try {
      const plaintext = ratchetDecrypt(state, header, ct);
      const next = clone(record);
      promote(next, state, c.where);
      return {
        record: next,
        plaintext,
        remoteIdentityKey: state.remoteIdentityKey,
        remoteSigningKey: state.remoteSigningKey,
        newSession: false,
      };
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr instanceof CryptoError ? lastErr : new CryptoError('bad_mac');
}

export function hasSession(record: SessionRecord | undefined | null): boolean {
  return !!record?.current;
}

export const encodeText = utf8;
