import { x25519, ed25519 } from '@noble/curves/ed25519.js';
import { concat, randomBytes, utf8, CryptoError } from './util.js';

export interface KeyPair {
  pub: Uint8Array;
  priv: Uint8Array;
}

/**
 * Device identity. Each device owns two long-term keys:
 *  - dh:   X25519 key used in X3DH
 *  - sign: Ed25519 key used to sign prekeys, sender-key messages and to bind the X25519 key.
 */
export interface IdentityKeyPair {
  dh: KeyPair;
  sign: KeyPair;
  /** Ed25519 signature over "VerdaIdentity" || dh.pub — binds both keys together */
  binding: Uint8Array;
}

export interface SignedPreKey {
  id: number;
  keyPair: KeyPair;
  signature: Uint8Array;
  createdAt: number;
}

export interface OneTimePreKey {
  id: number;
  keyPair: KeyPair;
}

/** Public part published to the server for other devices to start sessions. */
export interface PreKeyBundle {
  identityKey: Uint8Array;
  signingKey: Uint8Array;
  identitySig: Uint8Array;
  signedPreKeyId: number;
  signedPreKey: Uint8Array;
  signedPreKeySig: Uint8Array;
  oneTimePreKeyId?: number;
  oneTimePreKey?: Uint8Array;
}

const IDENTITY_CTX = utf8('VerdaIdentity');
const SPK_CTX = utf8('VerdaSignedPreKey');

export function generateDH(): KeyPair {
  const priv = x25519.utils.randomSecretKey();
  return { priv, pub: x25519.getPublicKey(priv) };
}

export function generateSigning(): KeyPair {
  const priv = ed25519.utils.randomSecretKey();
  return { priv, pub: ed25519.getPublicKey(priv) };
}

export function dh(priv: Uint8Array, pub: Uint8Array): Uint8Array {
  return x25519.getSharedSecret(priv, pub);
}

export function sign(priv: Uint8Array, msg: Uint8Array): Uint8Array {
  return ed25519.sign(msg, priv);
}

export function verify(pub: Uint8Array, msg: Uint8Array, sig: Uint8Array): boolean {
  try {
    return ed25519.verify(sig, msg, pub);
  } catch {
    return false;
  }
}

export function generateIdentity(): IdentityKeyPair {
  const dhKp = generateDH();
  const signKp = generateSigning();
  return { dh: dhKp, sign: signKp, binding: sign(signKp.priv, concat(IDENTITY_CTX, dhKp.pub)) };
}

export function verifyIdentityBinding(identityKey: Uint8Array, signingKey: Uint8Array, sig: Uint8Array): boolean {
  return verify(signingKey, concat(IDENTITY_CTX, identityKey), sig);
}

export function generateSignedPreKey(identity: IdentityKeyPair, id: number): SignedPreKey {
  const keyPair = generateDH();
  return { id, keyPair, signature: sign(identity.sign.priv, concat(SPK_CTX, keyPair.pub)), createdAt: Date.now() };
}

export function verifySignedPreKey(signingKey: Uint8Array, spk: Uint8Array, sig: Uint8Array): boolean {
  return verify(signingKey, concat(SPK_CTX, spk), sig);
}

export function generateOneTimePreKeys(startId: number, count: number): OneTimePreKey[] {
  const out: OneTimePreKey[] = [];
  for (let i = 0; i < count; i++) out.push({ id: (startId + i) >>> 0, keyPair: generateDH() });
  return out;
}

export function verifyBundle(b: PreKeyBundle): void {
  if (!verifyIdentityBinding(b.identityKey, b.signingKey, b.identitySig))
    throw new CryptoError('bad_signature', 'identity binding signature invalid');
  if (!verifySignedPreKey(b.signingKey, b.signedPreKey, b.signedPreKeySig))
    throw new CryptoError('bad_signature', 'signed prekey signature invalid');
}

export function randomId(): number {
  const b = randomBytes(4);
  return ((b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]) >>> 1; // 31-bit positive
}
