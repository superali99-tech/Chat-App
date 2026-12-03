/**
 * App lock (PIN and/or device biometrics via a platform WebAuthn credential).
 * The lock protects the UI on a shared device; keys stay in the browser's storage.
 */
import { kv } from './db';

const enc = new TextEncoder();
const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b instanceof Uint8Array ? b : new Uint8Array(b))));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export async function hashSecret(secret: string, saltB64?: string) {
  const salt = saltB64 ? unb64(saltB64) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations: 210_000 }, key, 256);
  return { hash: b64(bits), salt: b64(salt) };
}

export async function verifySecret(secret: string, stored: { hash: string; salt: string } | undefined) {
  if (!stored) return false;
  const { hash } = await hashSecret(secret, stored.salt);
  return hash === stored.hash;
}

export interface AppLockConfig {
  enabled: boolean;
  pin?: { hash: string; salt: string };
  biometricId?: string;
  /** seconds in background before locking (0 = immediately) */
  timeout: number;
}

export async function getLockConfig(): Promise<AppLockConfig> {
  return (await kv.get<AppLockConfig>('applock')) ?? { enabled: false, timeout: 60 };
}

export async function setLockConfig(c: AppLockConfig) {
  await kv.set('applock', c);
  window.dispatchEvent(new Event('verda:applock'));
}

export function biometricsAvailable(): Promise<boolean> {
  const pkc = (window as any).PublicKeyCredential;
  if (!pkc?.isUserVerifyingPlatformAuthenticatorAvailable) return Promise.resolve(false);
  return pkc.isUserVerifyingPlatformAuthenticatorAvailable();
}

export async function registerBiometric(): Promise<string> {
  const cred = (await navigator.credentials.create({
    publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      rp: { name: 'Verda App-Sperre' },
      user: { id: crypto.getRandomValues(new Uint8Array(16)), name: 'verda-app-lock', displayName: 'Verda App-Sperre' },
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 },
        { type: 'public-key', alg: -257 },
      ],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
      timeout: 60_000,
    },
  })) as PublicKeyCredential | null;
  if (!cred) throw new Error('Abgebrochen');
  return b64(cred.rawId);
}

export async function verifyBiometric(id: string): Promise<boolean> {
  try {
    const r = await navigator.credentials.get({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        allowCredentials: [{ type: 'public-key', id: unb64(id) as BufferSource }],
        userVerification: 'required',
        timeout: 60_000,
      },
    });
    return !!r;
  } catch {
    return false;
  }
}
