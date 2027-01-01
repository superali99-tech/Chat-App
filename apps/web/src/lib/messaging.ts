/**
 * Message pipeline: encrypt → outbox → socket, and socket → decrypt → local store.
 *  - 1:1, notes-to-self and own other devices: pairwise Double Ratchet envelopes per device
 *  - groups: one Sender Key ciphertext + pairwise sender-key distribution for devices that lack it
 *  - offline sending: persistent outbox, flushed in order when the connection is back
 *  - decryption failures: placeholder + retry request → the sender re-sends pairwise
 */
import { fromUtf8, utf8 } from '@verda/crypto';
import { adb, getMessage, putMessage, updateMessage, deleteMessages, type OutboxRow, kv, lastMessage } from './db';
import {
  cryptoLock,
  decryptFromDevice,
  encryptForDevices,
  groupDecryptFrom,
  groupEncryptWith,
  ownSenderKey,
  saveSenderKeyRow,
  storeRemoteSenderKey,
  trackUserKeys,
  myDevice,
  rotateSenderKey,
} from './e2ee';
import { api } from './api';
import { emit, Mutex, on } from './bus';
import { isConnected, request, SocketTimeout } from './socket';
import { useApp, useChats } from './store';
import type { ChatSummary, Content, Control, Delivery, DeviceKeyInfo, LocalMessage, MsgStatus, WireMessage } from './types';
import { notifyIncoming } from './notify';
import { orderSummary } from './format';
import { isEffect } from './effects';

const recvQueue = new Mutex();
const deviceCache = new Map<string, { at: number; devices: DeviceKeyInfo[] }>();
const retried = new Set<string>();

export const EDIT_WINDOW_MS = 15 * 60_000;
export const REVOKE_WINDOW_MS = 2 * 86400_000 + 12 * 3600_000;

const myId = () => myDevice().userId;

export function getChat(chatId: string): ChatSummary | undefined {
  return useChats.getState().chats[chatId];
}

export async function fetchChat(chatId: string): Promise<ChatSummary | undefined> {
  try {
    const d = await api(`/chats/${chatId}`);
    useChats.getState().setDetails(d);
    return useChats.getState().chats[chatId];
  } catch {
    return undefined;
  }
}

/* ───────────── devices ───────────── */

export async function chatDevices(chatId: string, force = false): Promise<DeviceKeyInfo[]> {
  const c = deviceCache.get(chatId);
  if (!force && c && Date.now() - c.at < 5 * 60_000) return c.devices;
  const devices = await api<DeviceKeyInfo[]>(`/chats/${chatId}/devices`);
  deviceCache.set(chatId, { at: Date.now(), devices });
  const chat = getChat(chatId);
  const byUser = new Map<string, DeviceKeyInfo[]>();
  for (const d of devices) byUser.set(d.userId, [...(byUser.get(d.userId) ?? []), d]);
  for (const [userId, list] of byUser) {
    if (userId === myId()) continue;
    const r = await trackUserKeys(userId, list);
    if (r === 'changed') await securityNotice(userId, chat?.type === 'direct' ? chatId : undefined);
  }
  return devices;
}

export function invalidateDevices() {
  deviceCache.clear();
}

async function securityNotice(userId: string, chatId?: string) {
  if (useApp.getState().me?.settings?.securityNotifications === false) return;
  const chats = Object.values(useChats.getState().chats).filter((c) => c.type === 'direct' && c.peer?.id === userId);
  const ids = chatId ? [chatId] : chats.map((c) => c.id);
  for (const id of ids) {
    const m: LocalMessage = {
      id: crypto.randomUUID(),
      chatId: id,
      senderId: userId,
      ts: Date.now(),
      type: 'notice',
      notice: { kind: 'security_changed', text: 'Die Sicherheitsnummer hat sich geändert (neues Gerät). Tippe, um sie zu überprüfen.', userId },
    };
    await putMessage(m);
    emit('message', m);
  }
}

/* ───────────── sending ───────────── */

function recipientsOf(chat: ChatSummary | undefined): number {
  if (!chat) return 1;
  if (chat.type === 'self') return 0;
  if (chat.type === 'direct') return 1;
  return Math.max(0, chat.memberCount - 1);
}

export function computeStatus(m: LocalMessage): MsgStatus {
  if (m.status === 'failed') return 'failed';
  const n = m.recipients ?? 1;
  const sent = m.seq !== undefined && m.seq > 0;
  if (n <= 0) return sent ? 'sent' : 'pending';
  const del = m.deliveredTo?.length ?? 0;
  const read = m.readBy?.length ?? 0;
  const played = m.playedBy?.length ?? 0;
  if ((m.type === 'voice' || m.type === 'videonote' || m.viewOnce) && played >= n) return 'played';
  if (read >= n) return 'read';
  if (del >= n) return 'delivered';
  return sent || del || read ? 'sent' : 'pending';
}

function notifyKind(c: Content): OutboxRow['notify'] {
  return c.media || c.type === 'location' || c.type === 'contact' || c.type === 'gif' ? 'media' : 'message';
}

export async function sendContent(chatId: string, content: Content, opts: { id?: string } = {}): Promise<LocalMessage> {
  const chat = getChat(chatId) ?? (await fetchChat(chatId));
  const { userId, deviceId } = myDevice();
  const id = opts.id ?? crypto.randomUUID();
  const now = Date.now();
  const msg: LocalMessage = {
    ...content,
    id,
    chatId,
    senderId: userId,
    senderDeviceId: deviceId,
    ts: now,
    status: 'pending',
    recipients: recipientsOf(chat),
    expiresAt: chat?.disappearingSeconds ? now + chat.disappearingSeconds * 1000 : null,
  };
  await putMessage(msg);
  emit('message', msg);
  const wire: WireMessage = { v: 1, t: 'content', c: content, at: now };
  await enqueue({ id, chatId, cls: 'content', wire: JSON.stringify(wire), notify: notifyKind(content), mentions: content.mentions, createdAt: now, attempts: 0 });
  return msg;
}

export async function sendControl(chatId: string, c: Control, targetDevices?: string[]) {
  const wire: WireMessage = { v: 1, t: 'control', c, at: Date.now() };
  await enqueue({ id: crypto.randomUUID(), chatId, cls: 'control', wire: JSON.stringify(wire), notify: 'none', createdAt: Date.now(), attempts: 0, targetDevices });
}

/**
 * Encrypts a message now that the server sends later (see lib/schedule.ts). The sender key of a group is included for
 * everyone who does not have it yet, but not noted as handed out: until the message goes out they still need it.
 * `seal` changes when the message has to be encrypted again: other devices in the chat, or a new sender key.
 */
export async function sealForLater(id: string, chatId: string, content: Content, at: number) {
  const chat = getChat(chatId) ?? (await fetchChat(chatId));
  if (!chat) throw new Error('Chat nicht gefunden');
  const wire: WireMessage = { v: 1, t: 'content', c: content, at };
  const item: OutboxRow = { id, chatId, cls: 'content', wire: JSON.stringify(wire), notify: notifyKind(content), mentions: content.mentions, createdAt: at, attempts: 0 };
  const packet = await cryptoLock.run(() => buildPacket(item, chat, true));
  return { packet: packet.data, seal: await sealOf(chatId) };
}

export async function sealOf(chatId: string, force = false) {
  const devices = (await chatDevices(chatId, force)).map((d) => d.deviceId).sort();
  const key = getChat(chatId)?.type === 'group' ? (await adb().get('senderKeys', `${chatId}:self`))?.state.keyId : undefined;
  return JSON.stringify([key ?? null, devices]);
}

/** A planned message has gone out: show it in the chat as sent. */
export async function storeSentLater(id: string, chatId: string, content: Content, sent: { seq: number; ts: number }) {
  if (await getMessage(id)) return;
  const chat = getChat(chatId) ?? (await fetchChat(chatId));
  const { userId, deviceId } = myDevice();
  const msg: LocalMessage = {
    ...content,
    id,
    chatId,
    senderId: userId,
    senderDeviceId: deviceId,
    seq: sent.seq,
    ts: sent.ts,
    status: 'sent',
    recipients: recipientsOf(chat),
    expiresAt: chat?.disappearingSeconds ? sent.ts + chat.disappearingSeconds * 1000 : null,
  };
  await putMessage(msg);
  emit('message', msg);
  useChats.getState().patchChat(chatId, (c) => ({ lastSeq: Math.max(c.lastSeq, sent.seq), lastMessageAt: new Date(Math.max(sent.ts, Date.parse(c.lastMessageAt ?? '') || 0)).toISOString() }));
  await refreshReceipts(chatId, [msg]).catch(() => {});
}

async function enqueue(row: OutboxRow) {
  await adb().put('outbox', row);
  void flushOutbox();
}

let flushing = false;
let flushAgain = false;

export async function flushOutbox() {
  if (flushing) {
    flushAgain = true;
    return;
  }
  if (!isConnected()) return;
  flushing = true;
  try {
    do {
      flushAgain = false;
      const items = await adb().getAllFromIndex('outbox', 'createdAt');
      for (const item of items) {
        const r = await trySend(item);
        if (r === 'later') return;
      }
    } while (flushAgain);
  } finally {
    flushing = false;
  }
}

interface SendAck {
  ok: boolean;
  seq?: number;
  ts?: string;
  error?: string;
  message?: string;
  missing?: DeviceKeyInfo[];
  extra?: string[];
}

async function trySend(item: OutboxRow): Promise<'done' | 'later'> {
  const chat = getChat(item.chatId) ?? (await fetchChat(item.chatId));
  if (!chat) {
    await failOutbox(item, 'not_member', 'Chat nicht gefunden');
    return 'done';
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    let res: SendAck;
    try {
      const packet = await cryptoLock.run(() => buildPacket(item, chat, attempt > 0));
      res = await request<SendAck>('msg:send', packet.data, 30_000);
      if (res.ok) {
        if (packet.onSuccess) await cryptoLock.run(packet.onSuccess);
        await onSent(item, res);
        return 'done';
      }
    } catch (e) {
      if (e instanceof SocketTimeout) return 'later';
      console.error('[send] failed to build/send', e);
      if ((e as any)?.status === 0) return 'later';
      await failOutbox(item, 'error', (e as Error).message);
      return 'done';
    }
    if (res.error === 'device_mismatch') {
      deviceCache.delete(item.chatId);
      continue;
    }
    if (res.error === 'rate_limited') return 'later';
    await failOutbox(item, res.error ?? 'error', res.message);
    return 'done';
  }
  await failOutbox(item, 'device_mismatch', 'Geräteliste konnte nicht abgeglichen werden');
  return 'done';
}

async function buildPacket(item: OutboxRow, chat: ChatSummary, forceDevices: boolean) {
  const { deviceId } = myDevice();
  const plaintext = utf8(item.wire);
  const devices = await chatDevices(item.chatId, forceDevices);
  const base = { id: item.id, chatId: item.chatId, class: item.cls, mentions: item.mentions, notify: item.notify };
  if (chat.type === 'group' && !item.targetDevices) {
    const others = devices.filter((d) => d.deviceId !== deviceId);
    const row = await ownSenderKey(item.chatId, new Set(devices.map((d) => d.deviceId)));
    const { dist, body, next } = groupEncryptWith(row, item.chatId, plaintext);
    await saveSenderKeyRow(next);
    const need = others.filter((d) => !(row.distributedTo ?? []).includes(d.deviceId));
    const skdWire: WireMessage = { v: 1, t: 'skd', chatId: item.chatId, skd: dist };
    const envelopes = need.length ? await encryptForDevices(need, utf8(JSON.stringify(skdWire))) : [];
    return {
      data: { ...base, kind: 'group', payload: body, envelopes, devices: others.map((d) => d.deviceId) },
      onSuccess: async () => {
        const cur = await adb().get('senderKeys', `${item.chatId}:self`);
        if (cur && cur.state.keyId === next.state.keyId) {
          cur.distributedTo = [...new Set([...(cur.distributedTo ?? []), ...envelopes.map((e) => e.deviceId)])];
          await saveSenderKeyRow(cur);
        }
      },
    };
  }
  const targets = item.targetDevices
    ? devices.filter((d) => item.targetDevices!.includes(d.deviceId) && d.deviceId !== deviceId)
    : devices.filter((d) => d.deviceId !== deviceId);
  const envelopes = await encryptForDevices(targets, plaintext);
  return { data: { ...base, kind: 'pairwise', envelopes, targeted: !!item.targetDevices }, onSuccess: undefined };
}

async function onSent(item: OutboxRow, res: SendAck) {
  await adb().delete('outbox', item.id);
  if (item.cls !== 'content') return;
  const m = await updateMessage(item.id, (m) => {
    m.seq = res.seq;
    if (res.ts) m.ts = Date.parse(res.ts);
    m.status = 'sent';
    m.status = computeStatus(m);
    delete m.error;
    return m;
  });
  if (m) {
    emit('message', m);
    if (res.seq) useChats.getState().patchChat(item.chatId, (c) => ({ lastSeq: Math.max(c.lastSeq, res.seq!), lastMessageAt: new Date(m.ts).toISOString() }));
  }
}

async function failOutbox(item: OutboxRow, error: string, message?: string) {
  await adb().delete('outbox', item.id);
  if (item.cls !== 'content') return;
  const m = await updateMessage(item.id, (m) => ({ ...m, status: 'failed', error: message ?? error }));
  if (m) emit('message', m);
}

/** "Erneut senden" for a failed message */
export async function resendFailed(id: string) {
  const m = await getMessage(id);
  if (!m || m.status !== 'failed') return;
  if (m.media?.id.startsWith('local:')) {
    const { retryUpload } = await import('./media');
    await retryUpload(id);
    return;
  }
  const content = contentOf(m);
  await updateMessage(id, (x) => ({ ...x, status: 'pending', error: undefined }));
  emit('message', { ...m, status: 'pending', error: undefined });
  const wire: WireMessage = { v: 1, t: 'content', c: content, at: m.ts };
  await enqueue({ id, chatId: m.chatId, cls: 'content', wire: JSON.stringify(wire), notify: notifyKind(content), mentions: m.mentions, createdAt: Date.now(), attempts: 0 });
}

export function contentOf(m: LocalMessage): Content {
  const keys: (keyof Content)[] = [
    'type', 'text', 'media', 'album', 'caption', 'replyTo', 'mentions', 'forwarded', 'viewOnce', 'poll', 'event', 'location', 'contact', 'linkPreview', 'gif', 'transcript', 'effect',
  ];
  const c: any = {};
  for (const k of keys) if (m[k] !== undefined) c[k] = m[k];
  return c as Content;
}

/* ───────────── receiving ───────────── */

export function receiveDeliveries(list: Delivery[]) {
  return recvQueue.run(async () => {
    const acks: string[] = [];
    for (const d of list) {
      try {
        await processDelivery(d);
      } catch (e) {
        console.error('[recv] processing failed', d.id, e);
      }
      acks.push(d.id);
    }
    if (acks.length) {
      try {
        await request('msg:ack', { ids: acks });
      } catch {
        /* will be re-delivered and de-duplicated */
      }
    }
  });
}

/** Pull everything queued for this device (after (re)connect). */
export async function syncPending() {
  useApp.getState().set({ syncing: true });
  try {
    for (let i = 0; i < 50; i++) {
      const r = await request<{ ok: boolean; messages: Delivery[] }>('sync:pull', { limit: 200 });
      if (!r?.ok || !r.messages.length) break;
      await receiveDeliveries(r.messages);
      if (r.messages.length < 200) break;
    }
  } finally {
    useApp.getState().set({ syncing: false });
  }
}

async function processDelivery(d: Delivery) {
  if (d.kind === 'system' || d.kind === 'business') return handleSystem(d);
  if (!d.senderId || !d.senderDeviceId) return;
  const existing = await getMessage(d.id);
  if (existing && existing.type !== 'undecryptable') return; // duplicate
  if (d.deleted) {
    if (d.class === 'content') await storeIncoming(d, { type: 'deleted' }, { deletedForEveryone: { by: d.senderId, at: Date.parse(d.ts) } });
    return;
  }
  let wire: WireMessage;
  try {
    wire = await cryptoLock.run(() => decryptDelivery(d));
  } catch (e) {
    console.warn('[recv] decryption failed', d.id, (e as Error).message);
    if (d.class === 'content') await storeIncoming(d, { type: 'undecryptable' });
    await requestRetry(d);
    return;
  }
  if (wire.t === 'skd') {
    await cryptoLock.run(() => storeRemoteSenderKey(wire.chatId || d.chatId, d.senderDeviceId!, wire.skd));
    return;
  }
  if (wire.t === 'content') {
    await storeIncoming(d, sanitizeContent(wire.c));
    return;
  }
  if (wire.t === 'control') await applyControl(d, wire.c);
}

async function decryptDelivery(d: Delivery): Promise<WireMessage> {
  if (d.kind === 'pairwise') {
    if (!d.envelope) throw new Error('no_envelope');
    const r = await decryptFromDevice(d.senderId!, d.senderDeviceId!, d.envelope);
    return JSON.parse(fromUtf8(r.plaintext));
  }
  if (d.envelope) {
    const r = await decryptFromDevice(d.senderId!, d.senderDeviceId!, d.envelope);
    const w = JSON.parse(fromUtf8(r.plaintext)) as WireMessage;
    if (w.t === 'skd') await storeRemoteSenderKey(d.chatId, d.senderDeviceId!, w.skd);
  }
  if (!d.payload) throw new Error('no_payload');
  const pt = await groupDecryptFrom(d.chatId, d.senderDeviceId!, d.payload);
  return JSON.parse(fromUtf8(pt));
}

async function requestRetry(d: Delivery) {
  const key = `${d.id}:${d.senderDeviceId}`;
  if (retried.has(key)) return;
  retried.add(key);
  try {
    const devices = await chatDevices(d.chatId, true);
    const dev = devices.find((x) => x.deviceId === d.senderDeviceId);
    if (!dev) return;
    // a fresh session (PreKey message) heals a broken ratchet on both sides
    const control: Control = { type: 'retry', target: d.id, chatId: d.chatId };
    const wire: WireMessage = { v: 1, t: 'control', c: control, at: Date.now() };
    const envs = await cryptoLock.run(() => encryptForDevices([dev], utf8(JSON.stringify(wire)), { freshSessionFor: [dev.deviceId] }));
    if (!envs.length) return;
    await request('msg:send', { id: crypto.randomUUID(), chatId: d.chatId, kind: 'pairwise', class: 'control', envelopes: envs, notify: 'none', targeted: true });
  } catch (e) {
    console.warn('[recv] retry request failed', e);
  }
}

function sanitizeContent(c: any): Content {
  const types = ['text', 'image', 'video', 'audio', 'voice', 'videonote', 'file', 'sticker', 'gif', 'contact', 'location', 'poll', 'event'];
  const out: Content = { type: types.includes(c?.type) ? c.type : 'text' };
  const str = (v: unknown, max = 65_536) => (typeof v === 'string' ? v.slice(0, max) : undefined);
  out.text = str(c?.text);
  out.caption = str(c?.caption, 4096);
  out.album = str(c?.album, 64);
  out.transcript = str(c?.transcript, 20_000);
  if (c?.media && typeof c.media.id === 'string' && typeof c.media.key === 'string') {
    out.media = {
      id: c.media.id,
      key: c.media.key,
      sha256: str(c.media.sha256, 100) ?? '',
      mime: str(c.media.mime, 120) ?? 'application/octet-stream',
      size: Number(c.media.size) || 0,
      name: str(c.media.name, 255),
      width: Number(c.media.width) || undefined,
      height: Number(c.media.height) || undefined,
      duration: Number(c.media.duration) || undefined,
      thumb: typeof c.media.thumb === 'string' && c.media.thumb.startsWith('data:image/') ? c.media.thumb.slice(0, 200_000) : undefined,
      waveform: Array.isArray(c.media.waveform) ? c.media.waveform.slice(0, 128).map((x: unknown) => Math.max(0, Math.min(1, Number(x) || 0))) : undefined,
      animated: !!c.media.animated,
    };
  }
  if (c?.replyTo && typeof c.replyTo.id === 'string')
    out.replyTo = { id: c.replyTo.id, senderId: str(c.replyTo.senderId, 64) ?? '', preview: str(c.replyTo.preview, 300) ?? '', type: c.replyTo.type };
  if (Array.isArray(c?.mentions)) out.mentions = c.mentions.filter((x: unknown) => typeof x === 'string').slice(0, 1100);
  if (typeof c?.forwarded === 'number') out.forwarded = Math.min(c.forwarded, 1000);
  if (c?.viewOnce) out.viewOnce = true;
  if (isEffect(c?.effect)) out.effect = c.effect;
  if (c?.poll && typeof c.poll.question === 'string' && Array.isArray(c.poll.options))
    out.poll = { question: c.poll.question.slice(0, 300), options: c.poll.options.slice(0, 12).map((o: unknown) => String(o).slice(0, 100)), multiple: !!c.poll.multiple };
  if (c?.event && typeof c.event.title === 'string')
    out.event = {
      title: c.event.title.slice(0, 200),
      description: str(c.event.description, 2000),
      start: str(c.event.start, 40) ?? new Date().toISOString(),
      end: str(c.event.end, 40),
      location: str(c.event.location, 300),
      callLink: typeof c.event.callLink === 'string' && /^https?:\/\//.test(c.event.callLink) ? c.event.callLink.slice(0, 500) : undefined,
    };
  if (c?.location && Number.isFinite(c.location.lat) && Number.isFinite(c.location.lng))
    out.location = { lat: c.location.lat, lng: c.location.lng, accuracy: Number(c.location.accuracy) || undefined, name: str(c.location.name, 200), address: str(c.location.address, 300), liveUntil: Number(c.location.liveUntil) || undefined };
  if (c?.contact && typeof c.contact.name === 'string')
    out.contact = { name: c.contact.name.slice(0, 120), phones: Array.isArray(c.contact.phones) ? c.contact.phones.slice(0, 10).map(String) : [], userId: str(c.contact.userId, 64) };
  if (c?.linkPreview && typeof c.linkPreview.url === 'string' && /^https?:\/\//.test(c.linkPreview.url))
    out.linkPreview = {
      url: c.linkPreview.url.slice(0, 2000),
      title: str(c.linkPreview.title, 300),
      description: str(c.linkPreview.description, 500),
      siteName: str(c.linkPreview.siteName, 100),
      image: typeof c.linkPreview.image === 'string' && c.linkPreview.image.startsWith('data:image/') ? c.linkPreview.image.slice(0, 200_000) : null,
    };
  if (c?.gif && typeof c.gif.url === 'string') out.gif = { url: c.gif.url.slice(0, 2000), mp4: str(c.gif.mp4, 2000), width: Number(c.gif.width) || 200, height: Number(c.gif.height) || 200 };
  return out;
}

async function storeIncoming(d: Delivery, content: Content, extra: Partial<LocalMessage> = {}) {
  const fromMe = d.senderId === myId();
  const chat = getChat(d.chatId) ?? (await fetchChat(d.chatId));
  const msg: LocalMessage = {
    ...content,
    ...extra,
    id: d.id,
    chatId: d.chatId,
    seq: d.seq,
    senderId: d.senderId!,
    senderDeviceId: d.senderDeviceId ?? undefined,
    ts: Date.parse(d.ts),
    expiresAt: d.expiresAt ? Date.parse(d.expiresAt) : null,
    ...(fromMe ? { status: 'sent' as MsgStatus, recipients: recipientsOf(chat) } : {}),
  };
  const prev = await getMessage(d.id);
  if (prev) {
    // a resend may have arrived first – keep reactions etc.
    Object.assign(msg, { reactions: prev.reactions, votes: prev.votes, rsvps: prev.rsvps, starred: prev.starred, starredAt: prev.starredAt });
  }
  await putMessage(msg);
  emit('message', msg);
  if (content.type !== 'undecryptable') {
    useChats.getState().patchChat(d.chatId, (c) => ({
      lastSeq: Math.max(c.lastSeq, d.seq),
      lastMessageAt: d.ts,
      unread: !fromMe && useChats.getState().activeChatId !== d.chatId ? c.unread + 1 : c.unread,
      unreadMentions: !fromMe && content.mentions?.includes(myId()) && useChats.getState().activeChatId !== d.chatId ? c.unreadMentions + 1 : c.unreadMentions,
    }));
    if (!getChat(d.chatId)) await fetchChat(d.chatId);
    if (!fromMe) notifyIncoming(msg);
  }
}

async function handleSystem(d: Delivery) {
  const existing = await getMessage(d.id);
  if (existing) return;
  const isOrder = d.system?.type === 'order' || d.system?.type === 'order_status';
  const msg: LocalMessage = {
    id: d.id,
    chatId: d.chatId,
    seq: d.seq,
    senderId: d.senderId ?? '',
    ts: Date.parse(d.ts),
    // business messages: automatic greeting/away texts and order cards (server-generated, not end-to-end encrypted)
    type: d.kind === 'business' ? (isOrder ? 'order' : 'text') : 'system',
    text: d.kind === 'business' ? (isOrder ? orderSummary(d.system) : String(d.system?.text ?? '')) : undefined,
    system: d.system,
  };
  await putMessage(msg);
  emit('message', msg);
  useChats.getState().patchChat(d.chatId, (c) => ({ lastSeq: Math.max(c.lastSeq, d.seq), lastMessageAt: d.ts }));
  const t = d.system?.type;
  if (['members_added', 'member_removed', 'member_left', 'member_joined', 'admin_promoted', 'admin_demoted', 'settings_changed', 'name_changed', 'disappearing_changed', 'avatar_changed', 'description_changed', 'created'].includes(t)) {
    deviceCache.delete(d.chatId);
    if (['member_removed', 'member_left'].includes(t)) await cryptoLock.run(() => rotateSenderKey(d.chatId));
    void fetchChat(d.chatId);
  }
}

async function applyControl(d: Delivery, c: Control) {
  const sender = d.senderId!;
  const at = Date.parse(d.ts);
  const chat = getChat(d.chatId);
  const isAdmin = (uid: string) => {
    const det = useChats.getState().details[d.chatId];
    const role = det?.members.find((m) => m.userId === uid)?.role;
    return role === 'admin' || role === 'owner';
  };
  const upd = async (id: string, fn: (m: LocalMessage) => LocalMessage | void) => {
    if (!id || typeof id !== 'string') return;
    const m = await updateMessage(id, (m) => (m.chatId === d.chatId ? fn(m) : m));
    if (m) emit('message', m);
    return m;
  };
  switch (c.type) {
    case 'reaction':
      await upd(c.target, (m) => {
        const r = { ...(m.reactions ?? {}) };
        if (c.emoji) r[sender] = { emoji: String(c.emoji).slice(0, 16), at };
        else delete r[sender];
        m.reactions = r;
        if (m.senderId === myId() && c.emoji && sender !== myId()) emit('reaction', { chatId: d.chatId, messageId: m.id, userId: sender, emoji: c.emoji });
      });
      break;
    case 'edit':
      await upd(c.target, (m) => {
        if (m.senderId !== sender || at - m.ts > EDIT_WINDOW_MS + 60_000 || m.deletedForEveryone) return;
        const old = m.text ?? m.caption ?? '';
        m.editHistory = [...(m.editHistory ?? []), { text: old, at: m.edited ?? m.ts }];
        if (m.type === 'text') m.text = String(c.text).slice(0, 65536);
        else m.caption = String(c.text).slice(0, 4096);
        m.edited = at;
      });
      break;
    case 'revoke': {
      const m = await getMessage(c.target);
      if (!m || m.chatId !== d.chatId) break;
      if (m.senderId !== sender && !(chat?.type === 'group' && isAdmin(sender))) break;
      await upd(c.target, (m) => revokeLocal(m, sender, at));
      if (m.media?.id) await adb().delete('media', m.media.id);
      break;
    }
    case 'vote':
      await upd(c.target, (m) => {
        if (!m.poll) return;
        const opts = (Array.isArray(c.options) ? c.options : []).filter((i) => Number.isInteger(i) && i >= 0 && i < m.poll!.options.length);
        m.votes = { ...(m.votes ?? {}), [sender]: m.poll.multiple ? [...new Set(opts)] : opts.slice(0, 1) };
      });
      break;
    case 'rsvp':
      await upd(c.target, (m) => {
        if (!m.event || !['yes', 'no', 'maybe'].includes(c.answer)) return;
        m.rsvps = { ...(m.rsvps ?? {}), [sender]: c.answer };
      });
      break;
    case 'event_cancel':
      await upd(c.target, (m) => {
        if (m.senderId === sender && m.event) m.event = { ...m.event, cancelled: true };
      });
      break;
    case 'pin':
      await upd(c.target, (m) => {
        if (chat?.type === 'group' && chat.settings?.onlyAdminsEditInfo && !isAdmin(sender)) return;
        m.pinned = c.pinned ? { until: Number(c.until) || at + 7 * 86400_000, by: sender } : null;
      });
      break;
    case 'keep':
      await upd(c.target, (m) => {
        m.keep = !!c.keep;
        if (m.keep) m.expiresAt = null;
      });
      break;
    case 'live':
      await upd(c.target, (m) => {
        if (m.senderId !== sender) return;
        m.live = { lat: Number(c.lat), lng: Number(c.lng), at, stopped: !!c.stopped };
      });
      break;
    case 'retry': {
      // a device could not decrypt one of our messages → re-send it pairwise to that device only
      const m = await getMessage(c.target);
      if (!m || m.senderId !== myId() || m.deletedForEveryone || Date.now() - m.ts > 14 * 86400_000) break;
      if ((m.outgoingRetryCount ?? 0) > 20) break;
      await updateMessage(m.id, (x) => ({ ...x, outgoingRetryCount: (x.outgoingRetryCount ?? 0) + 1 }));
      await forgetDistribution(d.chatId, d.senderDeviceId!);
      await sendControl(d.chatId, { type: 'resend', target: m.id, content: contentOf(m), ts: m.ts, seq: m.seq, chatId: m.chatId }, [d.senderDeviceId!]);
      break;
    }
    case 'resend': {
      const prev = await getMessage(c.target);
      if (prev && prev.senderId !== sender) break;
      if (prev && prev.type !== 'undecryptable') break;
      const content = sanitizeContent(c.content);
      const msg: LocalMessage = {
        ...(prev ?? {}),
        ...content,
        id: c.target,
        chatId: prev?.chatId ?? d.chatId,
        senderId: sender,
        senderDeviceId: d.senderDeviceId ?? undefined,
        ts: prev?.ts ?? (Number(c.ts) || at),
        seq: prev?.seq ?? c.seq,
      } as LocalMessage;
      if (msg.type === ('undecryptable' as any)) msg.type = 'text';
      await putMessage(msg);
      emit('message', msg);
      break;
    }
    case 'skreq':
      await forgetDistribution(d.chatId, d.senderDeviceId!);
      break;
    case 'sync': {
      if (sender !== myId()) break;
      for (const id of (c.targets ?? []).slice(0, 500)) {
        if (c.op === 'delete_for_me') {
          await deleteMessages([id]);
          emit('message:deleted', { chatId: d.chatId, id });
        } else
          await upd(id, (m) => {
            m.starred = c.op === 'star';
            m.starredAt = c.op === 'star' ? at : undefined;
          });
      }
      break;
    }
  }
}

async function forgetDistribution(chatId: string, deviceId: string) {
  await cryptoLock.run(async () => {
    const row = await adb().get('senderKeys', `${chatId}:self`);
    if (row?.distributedTo?.includes(deviceId)) {
      row.distributedTo = row.distributedTo.filter((x) => x !== deviceId);
      await saveSenderKeyRow(row);
    }
  });
}

export function revokeLocal(m: LocalMessage, by: string, at: number): LocalMessage {
  return {
    id: m.id,
    chatId: m.chatId,
    seq: m.seq,
    senderId: m.senderId,
    senderDeviceId: m.senderDeviceId,
    ts: m.ts,
    status: m.status,
    recipients: m.recipients,
    deliveredTo: m.deliveredTo,
    readBy: m.readBy,
    type: 'deleted',
    deletedForEveryone: { by, at },
  };
}

/* ───────────── receipts ───────────── */

export async function applyReceipt(r: { chatId: string; messageIds: string[]; userId: string; type: 'delivered' | 'read' | 'played' }) {
  for (const id of r.messageIds) {
    const m = await updateMessage(id, (m) => {
      const add = (arr: string[] | undefined) => (arr?.includes(r.userId) ? arr : [...(arr ?? []), r.userId]);
      m.deliveredTo = add(m.deliveredTo);
      if (r.type === 'read' || r.type === 'played') m.readBy = add(m.readBy);
      if (r.type === 'played') m.playedBy = add(m.playedBy);
      if (m.status !== 'failed') m.status = computeStatus(m);
      return m;
    });
    if (m) emit('message', m);
  }
}

/** Receipts that happened while this device was offline (socket events are not queued). */
export async function refreshReceipts(chatId: string, messages: LocalMessage[]) {
  const mine = messages.filter((m) => m.senderId === myId() && m.seq && m.status !== 'read' && m.status !== 'played' && m.status !== 'failed' && (m.recipients ?? 0) > 0);
  if (!mine.length) return;
  try {
    const rows = await api<{ id: string; delivered: string[]; read: string[]; played: string[] }[]>(`/chats/${chatId}/receipts`, {
      body: { messageIds: mine.slice(-200).map((m) => m.id) },
    });
    for (const row of rows) {
      const m = await updateMessage(row.id, (m) => {
        m.deliveredTo = [...new Set([...(m.deliveredTo ?? []), ...row.delivered])];
        m.readBy = [...new Set([...(m.readBy ?? []), ...row.read])];
        m.playedBy = [...new Set([...(m.playedBy ?? []), ...row.played])];
        m.status = computeStatus(m);
        return m;
      });
      if (m) emit('message', m);
    }
  } catch {
    /* best effort */
  }
}

/* ───────────── user actions ───────────── */

export async function react(m: LocalMessage, emoji: string | null) {
  const me = myId();
  const updated = await updateMessage(m.id, (x) => {
    const r = { ...(x.reactions ?? {}) };
    if (emoji) r[me] = { emoji, at: Date.now() };
    else delete r[me];
    x.reactions = r;
  });
  if (updated) emit('message', updated);
  await sendControl(m.chatId, { type: 'reaction', target: m.id, emoji });
}

export async function editMessage(m: LocalMessage, text: string) {
  if (m.senderId !== myId() || Date.now() - m.ts > EDIT_WINDOW_MS) throw new Error('Nachrichten können nur 15 Minuten lang bearbeitet werden.');
  const updated = await updateMessage(m.id, (x) => {
    x.editHistory = [...(x.editHistory ?? []), { text: x.text ?? x.caption ?? '', at: x.edited ?? x.ts }];
    if (x.type === 'text') x.text = text;
    else x.caption = text;
    x.edited = Date.now();
  });
  if (updated) emit('message', updated);
  await sendControl(m.chatId, { type: 'edit', target: m.id, text });
}

export async function deleteForEveryone(m: LocalMessage) {
  const me = myId();
  if (Date.now() - m.ts > REVOKE_WINDOW_MS) throw new Error('Diese Nachricht ist zu alt, um sie für alle zu löschen.');
  // server: stop delivering the ciphertext to devices that have not received it yet
  if (m.seq) await api(`/chats/${m.chatId}/messages/${m.id}/revoke`, { method: 'POST' });
  const updated = await updateMessage(m.id, (x) => revokeLocal(x, me, Date.now()));
  if (m.media?.id) await adb().delete('media', m.media.id);
  if (updated) emit('message', updated);
  await sendControl(m.chatId, { type: 'revoke', target: m.id });
}

export async function deleteForMe(chatId: string, ids: string[]) {
  await deleteMessages(ids);
  for (const id of ids) emit('message:deleted', { chatId, id });
  await syncOwnDevices(chatId, { type: 'sync', op: 'delete_for_me', targets: ids, chatId });
  await refreshPreview(chatId);
}

export async function setStarred(chatId: string, ids: string[], starred: boolean) {
  for (const id of ids) {
    const m = await updateMessage(id, (x) => {
      x.starred = starred;
      x.starredAt = starred ? Date.now() : undefined;
    });
    if (m) emit('message', m);
  }
  await syncOwnDevices(chatId, { type: 'sync', op: starred ? 'star' : 'unstar', targets: ids, chatId });
}

/** Controls that only concern my own other devices (star, delete for me). */
async function syncOwnDevices(chatId: string, c: Control) {
  try {
    const devices = await chatDevices(chatId);
    const mine = devices.filter((d) => d.userId === myId() && d.deviceId !== myDevice().deviceId).map((d) => d.deviceId);
    if (mine.length) await sendControl(chatId, c, mine);
  } catch {
    /* offline: best effort */
  }
}

export async function vote(m: LocalMessage, options: number[]) {
  const me = myId();
  const updated = await updateMessage(m.id, (x) => {
    x.votes = { ...(x.votes ?? {}), [me]: options };
  });
  if (updated) emit('message', updated);
  await sendControl(m.chatId, { type: 'vote', target: m.id, options });
}

export async function rsvp(m: LocalMessage, answer: 'yes' | 'no' | 'maybe') {
  const me = myId();
  const updated = await updateMessage(m.id, (x) => {
    x.rsvps = { ...(x.rsvps ?? {}), [me]: answer };
  });
  if (updated) emit('message', updated);
  await sendControl(m.chatId, { type: 'rsvp', target: m.id, answer });
}

export async function pinMessage(m: LocalMessage, pinned: boolean, days = 7) {
  const until = Date.now() + days * 86400_000;
  const updated = await updateMessage(m.id, (x) => {
    x.pinned = pinned ? { until, by: myId() } : null;
  });
  if (updated) emit('message', updated);
  await sendControl(m.chatId, { type: 'pin', target: m.id, pinned, until });
}

export async function keepMessage(m: LocalMessage, keep: boolean) {
  const updated = await updateMessage(m.id, (x) => {
    x.keep = keep;
    if (keep) x.expiresAt = null;
  });
  if (updated) emit('message', updated);
  await sendControl(m.chatId, { type: 'keep', target: m.id, keep });
}

export async function markViewed(m: LocalMessage) {
  const updated = await updateMessage(m.id, (x) => {
    x.viewed = true;
    if (x.viewOnce) {
      delete x.media;
      delete x.text;
    }
  });
  if (m.viewOnce && m.media?.id) await adb().delete('media', m.media.id);
  if (updated) emit('message', updated);
  try {
    await request('msg:played', { messageId: m.id });
  } catch {
    /* offline */
  }
}

export async function refreshPreview(chatId: string) {
  useChats.getState().setPreview(chatId, await lastMessage(chatId));
}

/** Delete expired disappearing messages locally (server deletes its copy too). */
export async function sweepExpired() {
  const { expiredMessages } = await import('./db');
  const list = (await expiredMessages()).filter((m) => !m.keep && !m.starred);
  if (!list.length) return;
  await deleteMessages(list.map((m) => m.id));
  const chats = new Set(list.map((m) => m.chatId));
  for (const m of list) emit('message:deleted', { chatId: m.chatId, id: m.id });
  for (const c of chats) await refreshPreview(c);
}

/** Wire bus events (called once per account session). */
export function wireMessaging() {
  const offs = [
    on('ws:msg:new', (d: Delivery) => void receiveDeliveries([d])),
    on('ws:receipt', (r) => void applyReceipt(r)),
    on('ws:devices:changed', () => invalidateDevices()),
    on('ws:connect', () => {
      void syncPending().then(() => flushOutbox());
    }),
    on('message', (m: LocalMessage) => {
      const cur = useChats.getState().previews[m.chatId];
      if (!cur || cur.id === m.id || cur.ts <= m.ts) useChats.getState().setPreview(m.chatId, m);
    }),
    on('message:deleted', ({ chatId, id }) => {
      const cur = useChats.getState().previews[chatId];
      if (cur?.id === id) void refreshPreview(chatId);
    }),
  ];
  const timer = setInterval(() => void sweepExpired(), 30_000);
  return () => {
    offs.forEach((f) => f());
    clearInterval(timer);
  };
}

export async function loadPreviews(chatIds: string[]) {
  const entries = await Promise.all(chatIds.map(async (id) => [id, await lastMessage(id)] as const));
  const prev = useChats.getState().previews;
  useChats.setState({ previews: { ...prev, ...Object.fromEntries(entries) } });
}

export async function hasPendingOutbox(chatId: string) {
  return (await adb().getAll('outbox')).some((o) => o.chatId === chatId);
}

export async function myOtherDeviceCount(): Promise<number> {
  return (await kv.get<number>('otherDevices')) ?? 0;
}
