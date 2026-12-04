/**
 * Per-account local database (IndexedDB). Holds the device's private keys, ratchet sessions and the
 * decrypted message history — the server only ever has ciphertext, so this is the source of truth.
 */
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { IdentityKeyPair, KeyPair, SessionRecord, SenderKeyState } from '@verda/crypto';
import type { LocalMessage, Delivery, DeviceKeyInfo } from './types';

export interface SignedPreKeyRow {
  id: number;
  keyPair: KeyPair;
  signature: Uint8Array;
  createdAt: number;
}

export interface SenderKeyRow {
  /** `${chatId}:${deviceId}` ("self" device id for our own key) */
  id: string;
  chatId: string;
  deviceId: string;
  state: SenderKeyState;
  /** own key only: devices that received the distribution */
  distributedTo?: string[];
  createdAt: number;
}

export interface IdentityRow {
  userId: string;
  /** sorted signing keys of all devices of the user */
  keys: string[];
  verified: boolean;
  updatedAt: number;
}

export interface OutboxRow {
  id: string;
  chatId: string;
  createdAt: number;
  /** content | control */
  cls: 'content' | 'control';
  wire: string;
  notify: 'message' | 'media' | 'call' | 'none';
  mentions?: string[];
  /** pairwise to specific devices only (retry/resend) */
  targetDevices?: string[];
  attempts: number;
}

interface VerdaDB extends DBSchema {
  kv: { key: string; value: any };
  spks: { key: number; value: SignedPreKeyRow };
  otks: { key: number; value: { id: number; keyPair: KeyPair } };
  sessions: { key: string; value: { deviceId: string; userId: string; record: SessionRecord; updatedAt: number } };
  devices: { key: string; value: DeviceKeyInfo & { firstSeen: number } };
  identities: { key: string; value: IdentityRow };
  senderKeys: { key: string; value: SenderKeyRow; indexes: { chatId: string } };
  messages: {
    key: string;
    value: LocalMessage;
    indexes: { chat_ts: [string, number]; starred: number; expires: number };
  };
  media: { key: string; value: { id: string; blob: Blob; at: number; size: number; chatId?: string } };
  outbox: { key: string; value: OutboxRow; indexes: { createdAt: number } };
  drafts: { key: string; value: { chatId: string; text: string; replyTo?: any; at: number } };
  held: { key: string; value: { id: string; delivery: Delivery; at: number; tries: number } };
}

let db: IDBPDatabase<VerdaDB> | null = null;
let dbUser: string | null = null;

export async function openAccountDb(userId: string) {
  if (db && dbUser === userId) return db;
  db?.close();
  db = await openDB<VerdaDB>(`verda-${userId}`, 1, {
    upgrade(d) {
      d.createObjectStore('kv');
      d.createObjectStore('spks', { keyPath: 'id' });
      d.createObjectStore('otks', { keyPath: 'id' });
      d.createObjectStore('sessions', { keyPath: 'deviceId' });
      d.createObjectStore('devices', { keyPath: 'deviceId' });
      d.createObjectStore('identities', { keyPath: 'userId' });
      const sk = d.createObjectStore('senderKeys', { keyPath: 'id' });
      sk.createIndex('chatId', 'chatId');
      const m = d.createObjectStore('messages', { keyPath: 'id' });
      m.createIndex('chat_ts', ['chatId', 'ts']);
      m.createIndex('starred', 'starredAt');
      m.createIndex('expires', 'expiresAt');
      d.createObjectStore('media', { keyPath: 'id' });
      const o = d.createObjectStore('outbox', { keyPath: 'id' });
      o.createIndex('createdAt', 'createdAt');
      d.createObjectStore('drafts', { keyPath: 'chatId' });
      d.createObjectStore('held', { keyPath: 'id' });
    },
    blocking() {
      db?.close();
      db = null;
    },
  });
  dbUser = userId;
  return db;
}

export function adb() {
  if (!db) throw new Error('account database not open');
  return db;
}

/** The account whose database is open, if any. */
export function currentDbUser() {
  return db ? dbUser : null;
}

export function closeAccountDb() {
  db?.close();
  db = null;
  dbUser = null;
}

export async function deleteAccountDb(userId: string) {
  if (dbUser === userId) closeAccountDb();
  await new Promise<void>((resolve) => {
    const r = indexedDB.deleteDatabase(`verda-${userId}`);
    r.onsuccess = r.onerror = r.onblocked = () => resolve();
  });
}

export const kv = {
  get: <T = any>(key: string): Promise<T | undefined> => adb().get('kv', key),
  set: (key: string, value: unknown) => adb().put('kv', value, key),
  del: (key: string) => adb().delete('kv', key),
};

/* ───────── messages ───────── */

export async function putMessage(m: LocalMessage) {
  await adb().put('messages', m);
}

export async function getMessage(id: string) {
  return adb().get('messages', id);
}

export async function updateMessage(id: string, fn: (m: LocalMessage) => LocalMessage | null | void): Promise<LocalMessage | null> {
  const tx = adb().transaction('messages', 'readwrite');
  const m = await tx.store.get(id);
  if (!m) {
    await tx.done;
    return null;
  }
  const next = fn(m) ?? m;
  await tx.store.put(next);
  await tx.done;
  return next;
}

/** newest `limit` messages before `beforeTs` (ascending order) */
export async function loadMessages(chatId: string, limit = 60, beforeTs = Number.MAX_SAFE_INTEGER): Promise<LocalMessage[]> {
  const range = IDBKeyRange.bound([chatId, 0], [chatId, beforeTs], false, true);
  const out: LocalMessage[] = [];
  let cursor = await adb().transaction('messages').store.index('chat_ts').openCursor(range, 'prev');
  while (cursor && out.length < limit) {
    out.push(cursor.value);
    cursor = await cursor.continue();
  }
  return out.reverse();
}

export async function lastMessage(chatId: string): Promise<LocalMessage | undefined> {
  const range = IDBKeyRange.bound([chatId, 0], [chatId, Number.MAX_SAFE_INTEGER]);
  let cursor = await adb().transaction('messages').store.index('chat_ts').openCursor(range, 'prev');
  while (cursor) {
    const v = cursor.value;
    if (v.type !== 'notice' || v.notice?.kind !== 'info') return v;
    cursor = await cursor.continue();
  }
  return undefined;
}

export async function allMessages(chatId: string): Promise<LocalMessage[]> {
  const range = IDBKeyRange.bound([chatId, 0], [chatId, Number.MAX_SAFE_INTEGER]);
  return adb().getAllFromIndex('messages', 'chat_ts', range);
}

export async function deleteMessages(ids: string[]) {
  const tx = adb().transaction(['messages', 'media'], 'readwrite');
  for (const id of ids) {
    const m = await tx.objectStore('messages').get(id);
    if (m?.media?.id) await tx.objectStore('media').delete(m.media.id);
    await tx.objectStore('messages').delete(id);
  }
  await tx.done;
}

export async function searchMessages(term: string, chatId?: string, limit = 200): Promise<LocalMessage[]> {
  const needle = term.toLowerCase();
  const out: LocalMessage[] = [];
  const store = adb().transaction('messages').store;
  let cursor = chatId
    ? await store.index('chat_ts').openCursor(IDBKeyRange.bound([chatId, 0], [chatId, Number.MAX_SAFE_INTEGER]), 'prev')
    : await store.openCursor();
  while (cursor && out.length < limit) {
    const m = cursor.value;
    const hay = `${m.text ?? ''} ${m.caption ?? ''} ${m.media?.name ?? ''} ${m.poll?.question ?? ''} ${m.event?.title ?? ''} ${m.contact?.name ?? ''} ${m.linkPreview?.title ?? ''}`.toLowerCase();
    if (!m.deletedForEveryone && hay.includes(needle)) out.push(m);
    cursor = await cursor.continue();
  }
  return out.sort((a, b) => b.ts - a.ts);
}

/* ───────── media cache (decrypted blobs) ───────── */

export async function putMedia(id: string, blob: Blob, chatId?: string) {
  await adb().put('media', { id, blob, at: Date.now(), size: blob.size, chatId });
}

export async function getMedia(id: string): Promise<Blob | undefined> {
  return (await adb().get('media', id))?.blob;
}

export async function storageUsage(): Promise<{ chatId: string; bytes: number; count: number }[]> {
  const rows = await adb().getAll('media');
  const map = new Map<string, { chatId: string; bytes: number; count: number }>();
  for (const r of rows) {
    const k = r.chatId ?? '';
    const e = map.get(k) ?? { chatId: k, bytes: 0, count: 0 };
    e.bytes += r.size;
    e.count += 1;
    map.set(k, e);
  }
  return [...map.values()].sort((a, b) => b.bytes - a.bytes);
}

export async function clearMediaForChat(chatId: string) {
  const tx = adb().transaction('media', 'readwrite');
  let cursor = await tx.store.openCursor();
  while (cursor) {
    if (cursor.value.chatId === chatId) await cursor.delete();
    cursor = await cursor.continue();
  }
  await tx.done;
}

export async function starredMessages(chatId?: string): Promise<LocalMessage[]> {
  const all = await adb().getAllFromIndex('messages', 'starred');
  return all.filter((m) => !chatId || m.chatId === chatId).sort((a, b) => (b.starredAt ?? 0) - (a.starredAt ?? 0));
}

export async function expiredMessages(now = Date.now()): Promise<LocalMessage[]> {
  return adb().getAllFromIndex('messages', 'expires', IDBKeyRange.upperBound(now));
}

export async function mediaMessages(chatId: string, kinds: string[]): Promise<LocalMessage[]> {
  const all = await allMessages(chatId);
  return all.filter((m) => kinds.includes(m.type) && !m.deletedForEveryone).reverse();
}
