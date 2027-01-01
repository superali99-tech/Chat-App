/**
 * Android/iOS app (Capacitor): integration with the system UI.
 * Loaded on demand inside the apps only (see isNativeApp), so the web build does not carry it.
 */
import { SystemBars, SystemBarsStyle, registerPlugin } from '@capacitor/core';
import { App } from '@capacitor/app';
import { LocalNotifications } from '@capacitor/local-notifications';
import { useApp } from './store';
import { playIntroOnReturn, skipIntro } from './introAgain';
import { cancelNativeCall } from './nativePush';
import { noteCallLink } from './call';

/** apps/mobile/native/java/app/verda/messenger/VerdaContactsPlugin.java */
const VerdaContacts = registerPlugin<{
  checkPermissions(): Promise<{ contacts: string }>;
  requestPermissions(): Promise<{ contacts: string }>;
  read(): Promise<{ contacts: { name: string; phone: string }[] }>;
  openSettings(): Promise<void>;
}>('VerdaContacts');

/** Layers that close on Escape: dialogs, menus, media and status viewers. */
const DISMISSABLE = '.overlay:not([data-leaving]), .menu:not([data-leaving]), .viewer:not([data-leaving]), .story[role="dialog"]:not([data-leaving]), .side-panel';

export function initNativeApp() {
  // Back button: end the start animation, close what is open, else go back, else move the app to the background like
  // other messengers do
  void App.addListener('backButton', ({ canGoBack }) => {
    if (skipIntro()) return;
    if (document.querySelector(DISMISSABLE)) window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    else if (canGoBack) history.back();
    else void App.minimizeApp();
  });
  // tapping a notification opens what it is about (chat, incoming call, status)
  void LocalNotifications.addListener('localNotificationActionPerformed', ({ notification }) => {
    const url = notification.extra?.url;
    if (typeof url === 'string') {
      skipIntro();
      openWhenReady(url);
    }
  });
  // the home-screen widget opens chats with verda://open/<path>, while the app runs and when it starts the app
  void App.addListener('appUrlOpen', ({ url }) => openDeepLink(url));
  void App.getLaunchUrl()
    .then((r) => r?.url && openDeepLink(r.url))
    .catch(() => {});
  void import('./widget').then((w) => w.startWidgetSync());
  playIntroOnReturn();
}

/**
 * Only paths of the app itself, e.g. verda://open/chats/<id>, from the home-screen widget and from pushes (a support
 * answer: /settings/help/tickets/<id>; the call screen's Annehmen: /calls?accept=<id>).
 */
function openDeepLink(url: string) {
  const m = /^verda:\/\/open(\/[\w/-]*)?(\?(accept|decline)=[\w-]{8,64})?$/.exec(url);
  const path = m ? (m[1] || '/') + (m[2] ?? '') : null;
  if (
    path &&
    /^\/((chats|channels|communities)\/[\w-]{1,64}|calls(\?(accept|decline)=[\w-]{8,64})?|status|settings(\/[\w-]{1,40}){0,3}|business(\/[\w-]{1,40}){0,2})?$/.test(path)
  ) {
    skipIntro();
    if (m?.[2]) noteCallLink();
    openWhenReady(path);
  }
}

/** Navigates once the app has started (a link that started the app arrives before the screens exist). */
function openWhenReady(path: string) {
  const go = () => window.dispatchEvent(new CustomEvent('verda:navigate', { detail: path }));
  if (useApp.getState().phase === 'ready') return go();
  const off = useApp.subscribe((s) => {
    if (s.phase !== 'ready') return;
    off();
    setTimeout(go, 50);
  });
}

/** Status and navigation bar icons follow the app's theme rather than the system's. */
export function setSystemBarStyle(dark: boolean) {
  void SystemBars.setStyle({ style: dark ? SystemBarsStyle.Dark : SystemBarsStyle.Light }).catch(() => {});
}

/* ───────────── permissions ───────────── */

/** granted, denied (Android won't ask again: only the system settings can allow it) or prompt (can be asked) */
export type Permission = 'granted' | 'denied' | 'prompt';

const asPermission = (state: string): Permission => (state === 'granted' || state === 'limited' ? 'granted' : state === 'denied' ? 'denied' : 'prompt');

export async function notificationPermission(): Promise<Permission> {
  try {
    return asPermission((await LocalNotifications.checkPermissions()).display);
  } catch {
    return 'denied';
  }
}

export async function requestNotificationPermission(): Promise<Permission> {
  try {
    const p = asPermission((await LocalNotifications.requestPermissions()).display);
    if (p === 'granted') await ensureChannels();
    return p;
  } catch {
    return 'denied';
  }
}

export async function contactsPermission(): Promise<Permission> {
  try {
    return asPermission((await VerdaContacts.checkPermissions()).contacts);
  } catch {
    return 'denied';
  }
}

export async function requestContactsPermission(): Promise<Permission> {
  try {
    return asPermission((await VerdaContacts.requestPermissions()).contacts);
  } catch {
    return 'denied';
  }
}

/** Verda's page in the Android settings, the only place where a blocked permission can be allowed again. */
export async function openAppSettings() {
  await VerdaContacts.openSettings().catch(() => {});
}

/** Calls `fn` whenever the app is in front again, e.g. after the Android settings. Returns how to stop. */
export function onAppReturn(fn: () => void): () => void {
  const listener = App.addListener('appStateChange', ({ isActive }) => isActive && fn());
  return () => void listener.then((l) => l.remove());
}

/* ───────────── address book ───────────── */

/** Name and number of every phone number in the address book (needs the contacts permission). */
export async function readDeviceContacts(): Promise<{ name: string; phone: string }[]> {
  const { contacts } = await VerdaContacts.read();
  return contacts.map(({ name, phone }) => ({ name: name.trim() || phone.trim(), phone: phone.trim() }));
}

/* ───────────── notifications ───────────── */

let channels: Promise<void> | null = null;

/** Android groups notifications in channels; people can set sound and importance for each in the system settings. */
function ensureChannels() {
  channels ??= (async () => {
    await LocalNotifications.createChannel({ id: 'messages', name: 'Nachrichten', description: 'Neue Nachrichten in Chats und Gruppen', importance: 4, visibility: 0, vibration: true, lights: true, lightColor: '#10A36E' });
    await LocalNotifications.createChannel({ id: 'calls', name: 'Anrufe', description: 'Eingehende Sprach- und Videoanrufe', importance: 5, visibility: 1, vibration: true });
    await LocalNotifications.createChannel({ id: 'other', name: 'Reaktionen und Status', description: 'Reaktionen auf deine Nachrichten und deinen Status', importance: 3, visibility: 0 });
  })().catch(() => {
    channels = null;
  });
  return channels;
}

/** Android needs a number for each notification: the same tag (a chat, a call) replaces its earlier one. */
function notificationId(tag: string) {
  let h = 7;
  for (let i = 0; i < tag.length; i++) h = (Math.imul(h, 31) + tag.charCodeAt(i)) | 0;
  return Math.abs(h % 2_000_000_000) + 1;
}

export async function nativeNotify(n: { title: string; body: string; tag: string; url: string; channel: 'messages' | 'calls' | 'other'; sticky?: boolean }) {
  if ((await notificationPermission()) !== 'granted') return;
  await ensureChannels();
  await LocalNotifications.schedule({
    notifications: [
      {
        id: notificationId(n.tag),
        title: n.title,
        body: n.body,
        largeBody: n.body,
        channelId: n.channel,
        group: n.channel,
        autoCancel: true,
        ongoing: !!n.sticky,
        extra: { url: n.url },
      },
    ],
  }).catch(() => {});
}

export async function cancelNativeNotification(tag: string) {
  // a ringing call: the phone's call screen closes as well
  if (tag.startsWith('call-')) await cancelNativeCall(tag.slice(5));
  await LocalNotifications.cancel({ notifications: [{ id: notificationId(tag) }] }).catch(() => {});
}
