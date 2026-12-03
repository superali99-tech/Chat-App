/**
 * Chat history bundles. The server never sees message plaintext, so history only exists on devices.
 * Two ways to move it:
 *  - device link transfer: the bundle is encrypted with a random key that is sealed to the new
 *    device's one-time link key (X25519), uploaded as an opaque blob and deleted after a day;
 *  - backups: the bundle is encrypted with a passphrase or a 64-digit recovery key (PBKDF2 + AES-GCM)
 *    before upload. The operator cannot decrypt either.
 */
import { decryptBackup, decryptFile, encryptBackup, encryptFile, fromB64, fromUtf8, openSealed, seal, utf8 } from '@verda/crypto';
import { adb, kv } from './db';
import { api, ApiError, baseFor, mediaUrl, upload } from './api';
import { loadPreviews } from './messaging';
import { emit } from './bus';
import { toast, useApp } from './store';
import type { LocalMessage } from './types';

const MAGIC = 'VRDH1';

interface BundleHeader {
  magic: typeof MAGIC;
  createdAt: number;
  userId: string;
  messageCount: number;
  media: { id: string; size: number; type: string; chatId?: string; at: number }[];
}

export interface BundleStats {
  messages: number;
  media: number;
  bytes: number;
}

function u32(n: number) {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n);
  return b;
}
function readU32(b: Uint8Array, at: number) {
  return new DataView(b.buffer, b.byteOffset + at, 4).getUint32(0);
}

/** Collect the local history into one binary blob: header JSON, messages JSON, media blobs. */
export async function buildBundle(opts: { includeMedia: boolean; maxMediaBytes?: number }): Promise<{ blob: Blob; stats: BundleStats }> {
  const now = Date.now();
  const all = (await adb().getAll('messages')).filter((m) => !(m.expiresAt && m.expiresAt < now));
  const keepMedia = new Set<string>();
  for (const m of all) if (m.media?.id && !m.viewOnce) keepMedia.add(m.media.id);
  const media: BundleHeader['media'] = [];
  const blobs: Blob[] = [];
  if (opts.includeMedia) {
    let total = 0;
    const limit = opts.maxMediaBytes ?? Number.MAX_SAFE_INTEGER;
    const rows = (await adb().getAll('media')).filter((r) => keepMedia.has(r.id)).sort((a, b) => b.at - a.at);
    for (const r of rows) {
      if (total + r.size > limit) continue;
      total += r.size;
      media.push({ id: r.id, size: r.blob.size, type: r.blob.type, chatId: r.chatId, at: r.at });
      blobs.push(r.blob);
    }
  }
  const header: BundleHeader = { magic: MAGIC, createdAt: now, userId: useApp.getState().userId ?? '', messageCount: all.length, media };
  const h = utf8(JSON.stringify(header));
  const msgs = utf8(JSON.stringify(all));
  const blob = new Blob([u32(h.length) as BlobPart, h as BlobPart, u32(msgs.length) as BlobPart, msgs as BlobPart, ...blobs]);
  return { blob, stats: { messages: all.length, media: media.length, bytes: blob.size } };
}

/** Merge a bundle into the local database. Existing messages are kept (they may be newer). */
export async function importBundle(bytes: Uint8Array): Promise<BundleStats> {
  const hl = readU32(bytes, 0);
  const header = JSON.parse(fromUtf8(bytes.subarray(4, 4 + hl))) as BundleHeader;
  if (header.magic !== MAGIC) throw new Error('Unbekanntes Format');
  const me = useApp.getState().userId;
  if (header.userId && me && header.userId !== me) throw new Error('Dieses Backup gehört zu einem anderen Konto.');
  let at = 4 + hl;
  const ml = readU32(bytes, at);
  at += 4;
  const messages = JSON.parse(fromUtf8(bytes.subarray(at, at + ml))) as LocalMessage[];
  at += ml;

  const tx = adb().transaction(['messages', 'media'], 'readwrite');
  const ms = tx.objectStore('messages');
  const md = tx.objectStore('media');
  let added = 0;
  const chats = new Set<string>();
  for (const m of messages) {
    if (await ms.get(m.id)) continue;
    await ms.put(m);
    chats.add(m.chatId);
    added++;
  }
  let mediaAdded = 0;
  for (const e of header.media) {
    const slice = bytes.slice(at, at + e.size);
    at += e.size;
    if (await md.get(e.id)) continue;
    const blob = new Blob([slice], { type: e.type });
    await md.put({ id: e.id, blob, at: e.at, size: blob.size, chatId: e.chatId });
    mediaAdded++;
  }
  await tx.done;
  await loadPreviews([...chats]);
  for (const c of chats) emit('chat:reload', c);
  return { messages: added, media: mediaAdded, bytes: bytes.length };
}

/* ───────────── device link transfer ───────────── */

/** Called on the approving (old) device after POST /me/link/approve. */
export async function sendLinkTransfer(token: string, linkPublicKeyB64: string, opts: { includeMedia: boolean; onProgress?: (p: number) => void }) {
  const { blob, stats } = await buildBundle({ includeMedia: opts.includeMedia, maxMediaBytes: 400 * 1024 * 1024 });
  const enc = await encryptFile(new Uint8Array(await blob.arrayBuffer()));
  const sealed = utf8(seal(fromB64(linkPublicKeyB64), utf8(JSON.stringify({ key: enc.key, sha256: enc.sha256 }))));
  const container = new Blob([u32(sealed.length) as BlobPart, sealed as BlobPart, enc.data as BlobPart], { type: 'application/octet-stream' });
  const fd = new FormData();
  fd.append('file', container, 'transfer.bin');
  const up = await upload<{ id: string }>('/media/e2ee', fd, { query: { kind: 'transfer' }, onProgress: opts.onProgress });
  await api('/me/link/transfer', { body: { token, mediaId: up.id } });
  return stats;
}

const LINK_KEY = 'verda.linkTransfer';

/** New device: wait for the history bundle of the approving device (if it sends one) and import it. */
export async function receiveLinkTransfer() {
  const raw = sessionStorage.getItem(LINK_KEY);
  if (!raw) return;
  let info: { token: string; priv: string; pub: string; since?: number };
  try {
    info = JSON.parse(raw);
  } catch {
    sessionStorage.removeItem(LINK_KEY);
    return;
  }
  info.since ??= Date.now();
  sessionStorage.setItem(LINK_KEY, JSON.stringify(info));
  const deadline = info.since + 15 * 60_000;
  let announced = false;
  while (Date.now() < deadline && sessionStorage.getItem(LINK_KEY)) {
    try {
      const s = await api<{ status: string; transferMediaId?: string | null }>(`/link/status/${encodeURIComponent(info.token)}`, { auth: false, base: baseFor() });
      if (s.status === 'completed' && s.transferMediaId) {
        toast('Chatverlauf wird vom anderen Gerät übernommen …');
        const res = await fetch(mediaUrl(s.transferMediaId));
        if (!res.ok) throw new Error('Download fehlgeschlagen');
        const bytes = new Uint8Array(await res.arrayBuffer());
        const sl = readU32(bytes, 0);
        const sealed = fromUtf8(bytes.subarray(4, 4 + sl));
        const meta = JSON.parse(fromUtf8(openSealed({ pub: fromB64(info.pub), priv: fromB64(info.priv) }, sealed))) as { key: string; sha256: string };
        const plain = await decryptFile(bytes.subarray(4 + sl), meta.key, meta.sha256);
        const stats = await importBundle(plain);
        sessionStorage.removeItem(LINK_KEY);
        toast(`Chatverlauf übernommen: ${stats.messages} Nachrichten${stats.media ? `, ${stats.media} Medien` : ''}`, 'success');
        return;
      }
      if (!announced && s.status === 'completed') {
        announced = true;
        emit('link:waiting-transfer');
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) break;
      if (!(e instanceof ApiError)) {
        toast(`Chatverlauf konnte nicht übernommen werden: ${(e as Error).message}`, 'error');
        break;
      }
    }
    await new Promise((r) => setTimeout(r, 4000));
  }
  sessionStorage.removeItem(LINK_KEY);
}

export function skipLinkTransfer() {
  sessionStorage.removeItem(LINK_KEY);
}

/* ───────────── encrypted backups ───────────── */

export interface BackupInfo {
  size: number;
  hint: 'passphrase' | 'recovery_key';
  createdAt: string;
}

export async function createBackup(secret: string, hint: BackupInfo['hint'], opts: { includeMedia: boolean; onProgress?: (step: string, p?: number) => void }) {
  opts.onProgress?.('Verlauf wird gesammelt …');
  const maxUpload = useApp.getState().config?.limits.maxUploadBytes;
  const { blob, stats } = await buildBundle({ includeMedia: opts.includeMedia, maxMediaBytes: maxUpload ? Math.max(0, maxUpload - 20 * 1024 * 1024) : undefined });
  opts.onProgress?.('Wird verschlüsselt …');
  const data = await encryptBackup(new Uint8Array(await blob.arrayBuffer()), normalizeSecret(secret, hint));
  if (maxUpload && data.length > maxUpload) throw new Error(`Backup ist zu groß (${Math.round(data.length / 1048576)} MB). Ohne Medien erneut versuchen.`);
  const fd = new FormData();
  fd.append('hint', hint);
  fd.append('file', new Blob([data as BlobPart], { type: 'application/octet-stream' }), 'verda-backup.bin');
  const info = await upload<BackupInfo>('/backups', fd, { method: 'PUT', onProgress: (p) => opts.onProgress?.('Wird hochgeladen …', p) });
  return { info, stats };
}

export async function restoreBackup(secret: string, hint: BackupInfo['hint'], onProgress?: (step: string) => void) {
  onProgress?.('Backup wird geladen …');
  const res = await api<Response>('/backups/download', { raw: true });
  const data = new Uint8Array(await res.arrayBuffer());
  onProgress?.('Wird entschlüsselt …');
  let plain: Uint8Array;
  try {
    plain = await decryptBackup(data, normalizeSecret(secret, hint));
  } catch {
    throw new Error(hint === 'recovery_key' ? 'Wiederherstellungsschlüssel ist falsch.' : 'Passwort ist falsch.');
  }
  onProgress?.('Nachrichten werden importiert …');
  return importBundle(plain);
}

/** Local file export (no server involved). */
export async function exportBackupFile(secret: string) {
  const { blob } = await buildBundle({ includeMedia: true });
  const data = await encryptBackup(new Uint8Array(await blob.arrayBuffer()), secret);
  return new Blob([data as BlobPart], { type: 'application/octet-stream' });
}

export async function importBackupFile(file: Blob, secret: string, hint: BackupInfo['hint'] = 'passphrase') {
  const data = new Uint8Array(await file.arrayBuffer());
  let plain: Uint8Array;
  try {
    plain = await decryptBackup(data, normalizeSecret(secret, hint));
  } catch {
    throw new Error('Passwort oder Schlüssel ist falsch.');
  }
  return importBundle(plain);
}

function normalizeSecret(secret: string, hint: BackupInfo['hint']) {
  return hint === 'recovery_key' ? secret.replace(/\D/g, '') : secret;
}

export function formatRecoveryKey(k: string) {
  return k.replace(/\D/g, '').replace(/(\d{4})(?=\d)/g, '$1 ');
}

/* ───────────── automatic backups (secret kept on this device only) ───────────── */

export interface AutoBackupConfig {
  frequency: 'off' | 'daily' | 'weekly' | 'monthly';
  includeMedia: boolean;
  hint: BackupInfo['hint'];
  /** the passphrase / recovery key; stored only in this device's local database */
  secret: string;
  lastRun?: number;
  lastError?: string;
}

const PERIOD = { daily: 86400_000, weekly: 7 * 86400_000, monthly: 30 * 86400_000 } as const;

export async function getAutoBackup(): Promise<AutoBackupConfig | null> {
  return (await kv.get<AutoBackupConfig>('autoBackup')) ?? null;
}

export async function setAutoBackup(c: AutoBackupConfig | null) {
  if (c) await kv.set('autoBackup', c);
  else await kv.del('autoBackup');
}

let running = false;
export async function maybeAutoBackup() {
  const c = await getAutoBackup().catch(() => null);
  if (!c || c.frequency === 'off' || running) return;
  if (c.lastRun && Date.now() - c.lastRun < PERIOD[c.frequency]) return;
  const conn = (navigator as any).connection;
  if (c.includeMedia && conn?.type && conn.type !== 'wifi' && conn.type !== 'ethernet') return;
  running = true;
  try {
    await createBackup(c.secret, c.hint, { includeMedia: c.includeMedia });
    await setAutoBackup({ ...c, lastRun: Date.now(), lastError: undefined });
  } catch (e) {
    await setAutoBackup({ ...c, lastRun: Date.now(), lastError: (e as Error).message });
  } finally {
    running = false;
  }
}
