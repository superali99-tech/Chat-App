/**
 * "Später senden" (Verda Plus). The message is encrypted on this device right away and handed to the server, which
 * sends it at the chosen time, also while the phone is off, and cannot read it. This list stays on the device.
 * A server without the update cannot do that yet: then the app sends the message itself once it is open at that time.
 */
import { create } from 'zustand';
import { api, ApiError } from './api';
import { kv } from './db';
import { on } from './bus';
import { toast, useApp } from './store';
import { sealForLater, sealOf, sendContent, storeSentLater } from './messaging';
import type { Content } from './types';

export interface PlannedMessage {
  id: string;
  chatId: string;
  content: Content;
  at: number;
  /** who sends it: the server, or this app because the server cannot yet */
  by: 'server' | 'app';
  /** see sealOf: what the packet on the server was encrypted for */
  seal?: string;
  error?: string;
}

interface Outcome {
  id: string;
  status: 'waiting' | 'sent' | 'failed';
  error: string | null;
  seq: number | null;
  sentAt: string | null;
}

export const MAX_AHEAD_DAYS = 30;

export const usePlanned = create<{ items: PlannedMessage[] }>(() => ({ items: [] }));

const KEY = 'planned';

async function save(items: PlannedMessage[]) {
  usePlanned.setState({ items: [...items].sort((a, b) => a.at - b.at) });
  await kv.set(KEY, usePlanned.getState().items);
}
const find = (id: string) => usePlanned.getState().items.find((x) => x.id === id);
const drop = (id: string) => save(usePlanned.getState().items.filter((x) => x.id !== id));
const patch = (id: string, p: Partial<PlannedMessage>) => save(usePlanned.getState().items.map((x) => (x.id === id ? { ...x, ...p } : x)));

async function handOver(m: PlannedMessage) {
  const { packet, seal } = await sealForLater(m.id, m.chatId, m.content, m.at);
  await api('/messages/scheduled', { body: { packet, sendAt: new Date(m.at).toISOString() } });
  return seal;
}

/** Plans a message. Resolves to who will send it. */
export async function planMessage(chatId: string, content: Content, at: number): Promise<'server' | 'app'> {
  const m: PlannedMessage = { id: crypto.randomUUID(), chatId, content, at, by: 'server' };
  try {
    m.seal = await handOver(m);
  } catch (e) {
    // 404: a server from before this feature
    if (!(e instanceof ApiError && e.status === 404)) throw e;
    m.by = 'app';
  }
  await save([...usePlanned.getState().items, m]);
  return m.by;
}

async function settle(o: Outcome) {
  const m = find(o.id);
  if (o.status === 'sent') {
    if (m) {
      await storeSentLater(m.id, m.chatId, m.content, { seq: o.seq ?? 0, ts: Date.parse(o.sentAt ?? '') || m.at });
      await drop(m.id);
    }
    await api(`/messages/scheduled/${o.id}`, { method: 'DELETE' }).catch(() => {});
  } else if (o.status === 'failed' && m && !m.error) {
    await patch(m.id, { error: o.error ?? 'Die Nachricht konnte nicht gesendet werden.' });
    toast('Eine geplante Nachricht konnte nicht gesendet werden.', 'error');
  }
}

/** Takes a planned message back. False if it went out in the meantime. */
export async function unplan(id: string): Promise<boolean> {
  const m = find(id);
  if (!m) return false;
  if (m.by === 'server') {
    try {
      const o = await api<Outcome>(`/messages/scheduled/${id}`, { method: 'DELETE' });
      if (o.status === 'sent') {
        await storeSentLater(m.id, m.chatId, m.content, { seq: o.seq ?? 0, ts: Date.parse(o.sentAt ?? '') || m.at });
        await drop(id);
        return false;
      }
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 404)) throw e;
    }
  }
  await drop(id);
  return true;
}

export async function sendPlannedNow(id: string) {
  const m = find(id);
  if (!m || !(await unplan(id))) return;
  await sendContent(m.chatId, m.content);
}

let syncing = false;

/** After (re)connecting: what has been sent meanwhile, and packets that have to be encrypted again. */
async function sync() {
  if (syncing || !usePlanned.getState().items.some((m) => m.by === 'server' && !m.error)) return;
  syncing = true;
  try {
    const rows = await api<Outcome[]>('/messages/scheduled');
    for (const o of rows) await settle(o);
    for (const m of usePlanned.getState().items) {
      if (m.by !== 'server' || m.error) continue;
      if (!rows.some((o) => o.id === m.id)) {
        // the server no longer has it (e.g. it was restored from a backup): hand it over again, or say so
        if (m.at > Date.now()) await patch(m.id, { seal: await handOver(m) });
        else await patch(m.id, { error: 'Die Nachricht wurde nicht gesendet.' });
      } else if (m.at - Date.now() > 60_000 && m.seal !== (await sealOf(m.chatId, true))) await patch(m.id, { seal: await handOver(m) });
    }
  } catch {
    /* offline: the next connection tries again */
  } finally {
    syncing = false;
  }
}

/** Messages this app has to send itself. */
async function sendDue() {
  for (const m of usePlanned.getState().items) {
    if (m.by !== 'app' || m.at > Date.now()) continue;
    await drop(m.id);
    await sendContent(m.chatId, m.content, { id: m.id });
  }
}

/** Called with every session; the database of the account is open. */
export async function startPlanned(userId: string): Promise<() => void> {
  usePlanned.setState({ items: (await kv.get<PlannedMessage[]>(KEY)) ?? [] });
  const mine = () => useApp.getState().userId === userId;
  const timer = setInterval(() => mine() && void sendDue(), 15_000);
  const offs = [
    on('ws:connect', () => mine() && void sync().then(sendDue)),
    on('ws:scheduled:done', (o: Outcome) => mine() && void settle(o)),
  ];
  return () => {
    clearInterval(timer);
    offs.forEach((f) => f());
    usePlanned.setState({ items: [] });
  };
}
