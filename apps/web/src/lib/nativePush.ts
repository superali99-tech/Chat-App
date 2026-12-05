/**
 * Pushes in the Android app (VerdaPush plugin: apps/mobile/native/java/app/verda/messenger/VerdaPushPlugin.java).
 * Firebase starts with the project the server names (/config fcmClient, set up in the admin console) and the phone's
 * push address is registered at the server: messages and calls then arrive while Verda is closed. A call that comes in
 * while the app runs in the background rings with the same "Anruf von …" screen, over the lock screen too.
 * Loaded inside the apps only (see native.ts).
 */
import { registerPlugin } from '@capacitor/core';
import { create } from 'zustand';
import { api } from './api';
import { apiBase } from './config';
import { useApp, type ServerConfig } from './store';

type FcmClient = NonNullable<ServerConfig['fcmClient']>;

interface VerdaPushPlugin {
  configure(o: { apiUrl: string; fcm: FcmClient | null }): Promise<{ token?: string }>;
  showIncomingCall(o: NativeCall & { apiUrl: string }): Promise<{ shown: boolean }>;
  cancelIncomingCall(o: { callId: string }): Promise<void>;
  fullScreenAllowed(): Promise<{ allowed: boolean }>;
  openFullScreenSettings(): Promise<void>;
  addListener(event: 'token', fn: (d: { token: string }) => void): Promise<{ remove: () => Promise<void> }>;
}

const VerdaPush = registerPlugin<VerdaPushPlugin>('VerdaPush');

export interface NativeCall {
  callId: string;
  /** "Alex", or the group's name */
  title: string;
  /** in a group: "Alex ruft an" */
  body?: string;
  media: 'audio' | 'video';
  group: boolean;
  chatId?: string;
  /** lets the call screen decline through the server (from call:incoming) */
  uid?: string;
  declineToken?: string;
}

/**
 * active: pushes reach this phone while Verda is closed · not_configured: the server has no Firebase project yet ·
 * unavailable: this phone gets no pushes (no Google services) · pending: not known yet (older app or starting)
 */
export type NativePushState = 'active' | 'not_configured' | 'unavailable' | 'pending';

export const useNativePush = create<{ state: NativePushState }>(() => ({ state: 'pending' }));

/** what the server last took: a new sign-in is a new device there, which needs the address again */
let registered = '';
let running: Promise<void> | null = null;
let again = false;
let watching = false;

/** Brings Firebase and the server's push subscription up to date (after sign-in, and when the server's setup changes). */
export function syncNativePush(): Promise<void> {
  watch();
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    do {
      again = false;
      await sync();
    } while (again);
  })().finally(() => (running = null));
  return running;
}

async function sync() {
  const { userId, config } = useApp.getState();
  if (!config) return;
  const fcm = config.fcmClient ?? null;
  let token: string | undefined;
  try {
    token = (await VerdaPush.configure({ apiUrl: apiBase(), fcm })).token;
  } catch (e) {
    // an app without the plugin (before 1.5.0) or a phone without Google services
    useNativePush.setState({ state: fcm ? 'unavailable' : 'not_configured' });
    console.warn('push', e);
    return;
  }
  if (!fcm) return useNativePush.setState({ state: 'not_configured' });
  if (!token) return useNativePush.setState({ state: 'unavailable' });
  if (userId) await register(userId, token);
}

async function register(userId: string, token: string) {
  const key = [userId, useApp.getState().deviceId, token, apiBase()].join('|');
  if (registered === key) {
    useNativePush.setState({ state: 'active' });
    return;
  }
  try {
    await api('/push/subscribe', { body: { provider: 'fcm', token }, userId });
    registered = key;
    useNativePush.setState({ state: 'active' });
  } catch (e) {
    console.warn('push subscribe', e);
  }
}

/** The server's Firebase project, the signed-in account and Firebase's push address can change while the app runs. */
function watch() {
  if (watching) return;
  watching = true;
  const key = (s: ReturnType<typeof useApp.getState>) => JSON.stringify([!!s.config, s.config?.fcmClient ?? null, s.userId, s.deviceId]);
  let last = key(useApp.getState());
  useApp.subscribe((s) => {
    const now = key(s);
    if (now === last) return;
    last = now;
    void syncNativePush();
  });
  void VerdaPush.addListener('token', ({ token }) => {
    const userId = useApp.getState().userId;
    if (userId && token) void register(userId, token);
  }).catch(() => {});
}

/** Rings with the phone's call screen. False where that is not possible (older app): the caller rings itself then. */
export async function showNativeCall(call: NativeCall): Promise<boolean> {
  try {
    return (await VerdaPush.showIncomingCall({ ...call, apiUrl: apiBase() })).shown;
  } catch {
    return false;
  }
}

/** Stops the ringing and closes the call screen (answered, declined, ended, or Verda took over on screen). */
export async function cancelNativeCall(callId: string) {
  await VerdaPush.cancelIncomingCall({ callId }).catch(() => {});
}

/** Android 14+: whether the call screen may appear over the lock screen (people can turn it off per app). */
export async function fullScreenAllowed(): Promise<boolean> {
  try {
    return (await VerdaPush.fullScreenAllowed()).allowed;
  } catch {
    return true;
  }
}

export async function openFullScreenSettings() {
  await VerdaPush.openFullScreenSettings().catch(() => {});
}
