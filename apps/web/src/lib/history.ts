/**
 * Chat history export/import for encrypted backups and device-to-device transfer.
 * The bundle never leaves the device unencrypted: backups use a passphrase/recovery key
 * (PBKDF2 + AES-GCM), device transfers are sealed to the new device's public key.
 */
import { decryptBackup, encryptBackup, fromB64, fromUtf8, openSealed, seal, utf8 } from '@verda/crypto';
import { adb, kv } from './db';
import { api, baseFor, upload } from './api';
import { emit } from './bus';
import { toast } from './store';
import type { LocalMessage } from './types';

interface Bundle {
  v: 1;
  createdAt: string;
  messages: LocalMessage[];
  stickers?: unknown;
  drafts?: unknown[];
}

async function gzip(data: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream === 'undefined') return data;
  const s = new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
async function gunzip(data: Uint8Array): Promise<Uint8Array> {
  if (data[0] !== 0x1f || data[1] !== 0x8b) return data;
  const s = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}

export async function exportHistory(): Promise<Uint8Array> {
  const messages = (await adb().getAll('messages')).filter((m) => m.status !== 'pending' && m.type !== 'undecryptable');
  const bundle: Bundle = { v: 1, createdAt: new Date().toISOString(), messages, stickers: await kv.get('stickers'), drafts: await adb().getAll('drafts') };
  return gzip(utf8(JSON.stringify(bundle)));
}

export async function importHistory(data: Uint8Array): Promise<number> {
  const bundle = JSON.parse(fromUtf8(await gunzip(data))) as Bundle;
  if (bundle?.v !== 1 || !Array.isArray(bundle.messages)) throw new Error('Unbekanntes Backup-Format');
  const tx = adb().transaction('messages', 'readwrite');
  let n = 0;
  for (const m of bundle.messages) {
    if (!m?.id || !m.chatId) continue;
    const existing = await tx.store.get(m.id);
    if (!existing) {
      await tx.store.put(m);
      n++;
    }
  }
  await tx.done;
  if (bundle.stickers && !(await kv.get('stickers'))) await kv.set('stickers', bundle.stickers);
  emit('history:imported', n);
  for (const chatId of new Set(bundle.messages.map((m) => m.chatId))) emit('chat:reload', chatId);
  return n;
}

/* ───────────── encrypted cloud backup ───────────── */

export async function createBackup(secret: string, hint: 'passphrase' | 'recovery_key', onProgress?: (p: number) => void) {
  const plain = await exportHistory();
  const enc = await encryptBackup(plain, secret.trim());
  const form = new FormData();
  form.append('hint', hint);
  form.append('file', new Blob([enc as BlobPart], { type: 'application/octet-stream' }), 'backup.bin');
  const r = await upload<{ size: number; createdAt: string }>('/backups', form, { onProgress });
  await kv.set('lastBackupAt', r.createdAt);
  return r;
}

export async function restoreBackup(secret: string): Promise<number> {
  const res = await api<Response>('/backups/download', { raw: true });
  const data = new Uint8Array(await res.arrayBuffer());
  let plain: Uint8Array;
  try {
    plain = await decryptBackup(data, secret.trim());
  } catch {
    throw new Error('Passwort oder Wiederherstellungsschlüssel ist falsch.');
  }
  return importHistory(plain);
}

/* ───────────── device-to-device transfer (QR link) ───────────── */

/** Called on the approving (old) device after scanning the new device's QR code. */
export async function sendHistoryToLinkedDevice(token: string, linkPublicKeyB64: string, onProgress?: (p: number) => void) {
  const plain = await exportHistory();
  const sealed = seal(fromB64(linkPublicKeyB64), plain);
  const form = new FormData();
  form.append('file', new Blob([sealed], { type: 'application/octet-stream' }), 'transfer.bin');
  const r = await upload<{ id: string }>('/media/e2ee', form, { onProgress });
  await api('/me/link/transfer', { body: { token, mediaId: r.id } });
}

/** Called on the new device after login via QR: waits for the sealed history bundle and imports it. */
export async function receiveLinkedHistory() {
  const raw = sessionStorage.getItem('verda.linkTransfer');
  if (!raw) return;
  const { token, priv, pub } = JSON.parse(raw) as { token: string; priv: string; pub: string };
  const until = Date.now() + 10 * 60_000;
  while (Date.now() < until) {
    try {
      const s = await api<{ status: string; transferMediaId?: string | null }>(`/link/status/${token}`, { auth: false });
      if (s.transferMediaId) {
        toast('Chatverlauf wird übertragen …');
        const res = await fetch(`${baseFor()}/media/${s.transferMediaId}`);
        if (!res.ok) throw new Error('download');
        const sealed = await res.text();
        const plain = openSealed({ pub: fromB64(pub), priv: fromB64(priv) }, sealed);
        const n = await importHistory(plain);
        sessionStorage.removeItem('verda.linkTransfer');
        toast(`Chatverlauf übertragen (${n} Nachrichten)`, 'success');
        return;
      }
    } catch (e) {
      if ((e as any)?.status === 404) break;
    }
    await new Promise((r) => setTimeout(r, 4000));
  }
  sessionStorage.removeItem('verda.linkTransfer');
}
