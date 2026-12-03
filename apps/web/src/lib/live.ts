/** Live location sharing: the sender's device periodically sends encrypted 'live' controls. */
import { kv, updateMessage } from './db';
import { sendContent, sendControl } from './messaging';
import { emit } from './bus';
import type { LocalMessage } from './types';

interface LiveShare {
  messageId: string;
  chatId: string;
  until: number;
}

let shares: LiveShare[] = [];
let watchId: number | null = null;
let lastSent = 0;
let lastPos: { lat: number; lng: number } | null = null;
let timer: ReturnType<typeof setInterval> | null = null;

async function persist() {
  await kv.set('liveShares', shares);
}

export async function initLiveShares() {
  shares = ((await kv.get<LiveShare[]>('liveShares')) ?? []).filter((s) => s.until > Date.now());
  await persist();
  if (shares.length) startWatch();
}

function startWatch() {
  if (!navigator.geolocation) return;
  if (watchId === null)
    watchId = navigator.geolocation.watchPosition(
      (pos) => {
        lastPos = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        void tick();
      },
      () => {},
      { enableHighAccuracy: true, maximumAge: 15_000 },
    );
  if (!timer) timer = setInterval(() => void tick(true), 60_000);
}

function stopWatch() {
  if (watchId !== null) navigator.geolocation.clearWatch(watchId);
  watchId = null;
  if (timer) clearInterval(timer);
  timer = null;
}

async function tick(force = false) {
  const now = Date.now();
  for (const s of shares.filter((x) => x.until <= now)) await stopLiveShare(s.messageId);
  if (!shares.length || !lastPos || (!force && now - lastSent < 20_000)) return;
  lastSent = now;
  const { lat, lng } = lastPos;
  for (const s of shares) {
    await sendControl(s.chatId, { type: 'live', target: s.messageId, lat, lng });
    const m = await updateMessage(s.messageId, (x) => {
      x.live = { lat, lng, at: now };
    });
    if (m) emit('message', m);
  }
}

export async function startLiveShare(chatId: string, minutes: number, pos: { lat: number; lng: number; accuracy?: number }): Promise<LocalMessage> {
  const until = Date.now() + minutes * 60_000;
  const msg = await sendContent(chatId, { type: 'location', location: { lat: pos.lat, lng: pos.lng, accuracy: pos.accuracy, liveUntil: until } });
  shares.push({ messageId: msg.id, chatId, until });
  lastPos = { lat: pos.lat, lng: pos.lng };
  await persist();
  startWatch();
  return msg;
}

export async function stopLiveShare(messageId: string) {
  const s = shares.find((x) => x.messageId === messageId);
  shares = shares.filter((x) => x.messageId !== messageId);
  await persist();
  if (!shares.length) stopWatch();
  const now = Date.now();
  const m = await updateMessage(messageId, (x) => {
    const lat = x.live?.lat ?? x.location?.lat ?? 0;
    const lng = x.live?.lng ?? x.location?.lng ?? 0;
    x.live = { lat, lng, at: now, stopped: true };
    if (x.location) x.location = { ...x.location, liveUntil: now };
  });
  if (m) emit('message', m);
  if (s && m?.live) await sendControl(s.chatId, { type: 'live', target: messageId, lat: m.live.lat, lng: m.live.lng, stopped: true });
}

export function isSharing(messageId: string) {
  return shares.some((s) => s.messageId === messageId && s.until > Date.now());
}

export function currentPosition(): Promise<{ lat: number; lng: number; accuracy: number }> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('Standortbestimmung wird von diesem Gerät nicht unterstützt.'));
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
      (e) => reject(new Error(e.code === 1 ? 'Zugriff auf den Standort wurde verweigert.' : 'Standort konnte nicht ermittelt werden.')),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 30_000 },
    );
  });
}
