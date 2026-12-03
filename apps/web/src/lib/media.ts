/** Client-side media processing: compression, thumbnails, end-to-end encrypted upload/download. */
import { decryptFile, encryptFile } from '@verda/crypto';
import { getMedia, putMedia, updateMessage, getMessage } from './db';
import { upload, baseFor } from './api';
import { emit } from './bus';
import type { Content, LocalMessage, MediaRef, MessageType } from './types';
import { sendContent, getChat, fetchChat } from './messaging';
import { myDevice } from './e2ee';
import { useApp } from './store';

export interface Prepared {
  blob: Blob;
  mime: string;
  width?: number;
  height?: number;
  duration?: number;
  thumb?: string;
  animated?: boolean;
}

function canvasToBlob(c: HTMLCanvasElement, type: string, q: number): Promise<Blob> {
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('encode failed'))), type, q));
}

export async function thumbFrom(source: CanvasImageSource, w: number, h: number, max = 64): Promise<string> {
  const s = Math.min(1, max / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * s));
  c.height = Math.max(1, Math.round(h * s));
  c.getContext('2d')!.drawImage(source, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.6);
}

export async function prepareImage(file: Blob, hd = false): Promise<Prepared> {
  const animated = file.type === 'image/gif' || (file.type === 'image/webp' && file.size < 1024 * 1024 && hd === false && (await isAnimatedWebp(file)));
  const bmp = await createImageBitmap(file);
  const thumb = await thumbFrom(bmp, bmp.width, bmp.height, 64);
  if (animated) return { blob: file, mime: file.type, width: bmp.width, height: bmp.height, thumb, animated: true };
  const max = hd ? 4096 : 1600;
  const s = Math.min(1, max / Math.max(bmp.width, bmp.height));
  // small images that are already JPEG/WebP and within limits are sent unchanged
  if (s === 1 && file.size < (hd ? 8 : 1.5) * 1024 * 1024 && /image\/(jpeg|webp)/.test(file.type))
    return { blob: file, mime: file.type, width: bmp.width, height: bmp.height, thumb };
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * s);
  c.height = Math.round(bmp.height * s);
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff';
  if (file.type !== 'image/png') ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  const keepPng = file.type === 'image/png' && file.size < 2 * 1024 * 1024;
  const blob = await canvasToBlob(c, keepPng ? 'image/png' : 'image/jpeg', hd ? 0.92 : 0.82);
  return { blob, mime: blob.type, width: c.width, height: c.height, thumb };
}

async function isAnimatedWebp(file: Blob): Promise<boolean> {
  const head = new Uint8Array(await file.slice(0, 64).arrayBuffer());
  const s = new TextDecoder().decode(head);
  return s.includes('ANIM');
}

export function prepareVideo(file: Blob): Promise<Prepared> {
  return new Promise((resolve) => {
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.muted = true;
    v.playsInline = true;
    const url = URL.createObjectURL(file);
    let done = false;
    const finish = async () => {
      if (done) return;
      done = true;
      let thumb: string | undefined;
      try {
        if (v.videoWidth) thumb = await thumbFrom(v, v.videoWidth, v.videoHeight, 96);
      } catch {
        /* ignore */
      }
      URL.revokeObjectURL(url);
      resolve({ blob: file, mime: file.type || 'video/mp4', width: v.videoWidth || undefined, height: v.videoHeight || undefined, duration: Number.isFinite(v.duration) ? v.duration : undefined, thumb });
    };
    v.onloadeddata = () => {
      v.currentTime = Math.min(0.5, (v.duration || 1) / 2);
    };
    v.onseeked = finish;
    v.onerror = finish;
    setTimeout(finish, 4000);
    v.src = url;
  });
}

export function audioDuration(file: Blob): Promise<number | undefined> {
  return new Promise((resolve) => {
    const a = document.createElement('audio');
    const url = URL.createObjectURL(file);
    a.preload = 'metadata';
    a.onloadedmetadata = () => {
      // webm from MediaRecorder reports Infinity until seeked
      if (a.duration === Infinity) {
        a.currentTime = 1e9;
        a.ontimeupdate = () => {
          a.ontimeupdate = null;
          URL.revokeObjectURL(url);
          resolve(Number.isFinite(a.duration) ? a.duration : undefined);
        };
      } else {
        URL.revokeObjectURL(url);
        resolve(a.duration);
      }
    };
    a.onerror = () => resolve(undefined);
    a.src = url;
  });
}

/** Encrypt (AES-256-GCM, random key) and upload; the key travels only inside the E2EE message. */
export async function uploadEncrypted(blob: Blob, onProgress?: (p: number) => void, signal?: AbortSignal) {
  const plain = new Uint8Array(await blob.arrayBuffer());
  const enc = await encryptFile(plain);
  const form = new FormData();
  form.append('file', new Blob([enc.data as BlobPart], { type: 'application/octet-stream' }), 'blob');
  const r = await upload<{ id: string; url: string; size: number }>('/media/e2ee', form, { onProgress, signal });
  return { id: r.id, key: enc.key, sha256: enc.sha256, size: plain.length };
}

const inflight = new Map<string, Promise<Blob>>();

export async function downloadMedia(ref: MediaRef, chatId?: string, onProgress?: (p: number) => void): Promise<Blob> {
  const cached = await getMedia(ref.id);
  if (cached) return cached;
  let p = inflight.get(ref.id);
  if (!p) {
    p = (async () => {
      const res = await fetch(`${baseFor()}/media/${ref.id}`);
      if (!res.ok) throw new Error(res.status === 404 ? 'Medium nicht mehr auf dem Server verfügbar' : 'Download fehlgeschlagen');
      const total = Number(res.headers.get('content-length')) || 0;
      let data: Uint8Array;
      if (res.body && total && onProgress) {
        const reader = res.body.getReader();
        const chunks: Uint8Array[] = [];
        let n = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          n += value.length;
          onProgress(n / total);
        }
        data = new Uint8Array(n);
        let o = 0;
        for (const c of chunks) {
          data.set(c, o);
          o += c.length;
        }
      } else data = new Uint8Array(await res.arrayBuffer());
      const plain = await decryptFile(data, ref.key, ref.sha256 || undefined);
      const blob = new Blob([plain as BlobPart], { type: ref.mime });
      await putMedia(ref.id, blob, chatId);
      return blob;
    })().finally(() => inflight.delete(ref.id));
    inflight.set(ref.id, p);
  }
  return p;
}

export function kindFor(file: File | Blob, asDocument = false): MessageType {
  const type = file.type;
  if (asDocument) return 'file';
  if (type.startsWith('image/')) return 'image';
  if (type.startsWith('video/')) return 'video';
  if (type.startsWith('audio/')) return 'audio';
  return 'file';
}

export interface SendMediaOptions {
  caption?: string;
  viewOnce?: boolean;
  hd?: boolean;
  asDocument?: boolean;
  type?: MessageType;
  waveform?: number[];
  duration?: number;
  transcript?: string;
  album?: string;
  replyTo?: Content['replyTo'];
  mentions?: string[];
  name?: string;
}

/**
 * Show the message immediately (with local preview + upload progress), encrypt & upload,
 * then send the E2EE message containing the media key.
 */
export async function sendMedia(chatId: string, file: File | Blob, opts: SendMediaOptions = {}) {
  const limit = useApp.getState().config?.limits.maxUploadBytes ?? 256 * 1024 * 1024;
  if (file.size > limit) throw new Error(`Datei zu groß (max. ${Math.round(limit / 1024 / 1024)} MB)`);
  const type = opts.type ?? kindFor(file, opts.asDocument);
  let prep: Prepared = { blob: file, mime: file.type || 'application/octet-stream' };
  if (type === 'image' || type === 'sticker') prep = await prepareImage(file, opts.hd || type === 'sticker');
  else if (type === 'video' || type === 'videonote') prep = await prepareVideo(file);
  else if (type === 'audio' || type === 'voice') prep = { ...prep, duration: opts.duration ?? (await audioDuration(file)) };
  const id = crypto.randomUUID();
  const localKey = `local:${id}`;
  await putMedia(localKey, prep.blob, chatId);
  const media: MediaRef = {
    id: localKey,
    key: '',
    sha256: '',
    mime: prep.mime,
    size: prep.blob.size,
    name: opts.name ?? (file instanceof File ? file.name : undefined),
    width: prep.width,
    height: prep.height,
    duration: prep.duration ?? opts.duration,
    thumb: prep.thumb,
    waveform: opts.waveform,
    animated: prep.animated,
  };
  const content: Content = {
    type: type === 'image' && prep.animated && file.type === 'image/gif' ? 'gif' : type,
    media,
    caption: opts.caption || undefined,
    viewOnce: opts.viewOnce || undefined,
    album: opts.album,
    replyTo: opts.replyTo,
    mentions: opts.mentions?.length ? opts.mentions : undefined,
    transcript: opts.transcript,
  };
  const chat = getChat(chatId) ?? (await fetchChat(chatId));
  const { userId, deviceId } = myDevice();
  const pending: LocalMessage = {
    ...content,
    id,
    chatId,
    senderId: userId,
    senderDeviceId: deviceId,
    ts: Date.now(),
    status: 'pending',
    recipients: chat?.type === 'group' ? chat.memberCount - 1 : chat?.type === 'self' ? 0 : 1,
  };
  const { putMessage } = await import('./db');
  await putMessage(pending);
  emit('message', pending);
  await uploadAndSend(pending, prep.blob);
  return id;
}

async function uploadAndSend(m: LocalMessage, blob: Blob) {
  try {
    const up = await uploadEncrypted(blob, (p) => emit('upload:progress', { id: m.id, p }));
    emit('upload:progress', { id: m.id, p: 1 });
    await putMedia(up.id, blob, m.chatId);
    const media: MediaRef = { ...m.media!, id: up.id, key: up.key, sha256: up.sha256, size: up.size };
    const { id, chatId, senderId: _s, senderDeviceId: _d, ts: _t, status: _st, recipients: _r, ...rest } = m;
    await sendContent(chatId, { ...(rest as Content), media }, { id });
  } catch (e) {
    const updated = await updateMessage(m.id, (x) => ({ ...x, status: 'failed', error: (e as Error).message || 'Upload fehlgeschlagen' }));
    if (updated) emit('message', updated);
  }
}

/** retry a failed upload (media still cached locally under local:<id>) */
export async function retryUpload(messageId: string) {
  const m = await getMessage(messageId);
  if (!m?.media || !m.media.id.startsWith('local:')) return false;
  const blob = await getMedia(m.media.id);
  if (!blob) return false;
  const updated = await updateMessage(m.id, (x) => ({ ...x, status: 'pending', error: undefined }));
  if (updated) emit('message', updated);
  await uploadAndSend(updated ?? m, blob);
  return true;
}

export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function extFor(mime: string) {
  const map: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'video/mp4': 'mp4',
    'video/webm': 'webm',
    'audio/webm': 'webm',
    'audio/ogg': 'ogg',
    'audio/mp4': 'm4a',
    'audio/mpeg': 'mp3',
    'application/pdf': 'pdf',
  };
  return map[mime.split(';')[0]] ?? 'bin';
}
