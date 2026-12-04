/** System notifications: the browser's (through the service worker) on the web, Android's in the app. */
import { isNativeApp } from './config';

export interface SystemNotice {
  title: string;
  body: string;
  /** a later notice with the same tag replaces this one (one per chat or call) */
  tag: string;
  /** opened when the notice is tapped */
  url: string;
  channel: 'messages' | 'calls' | 'other';
  /** stays until it is handled (incoming calls) */
  sticky?: boolean;
}

export async function showSystemNotice(n: SystemNotice) {
  if (isNativeApp()) {
    const native = await import('./native');
    return native.nativeNotify(n);
  }
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    const opts = { body: n.body, tag: n.tag, icon: '/icons/icon-192.png', badge: '/icons/badge-96.png', data: { url: n.url }, ...(n.sticky ? { requireInteraction: true } : {}) } as NotificationOptions;
    if (reg) await reg.showNotification(n.title, opts);
    else new Notification(n.title, opts);
  } catch {
    /* ignore */
  }
}

export async function clearSystemNotice(tag: string) {
  if (isNativeApp()) return (await import('./native')).cancelNativeNotification(tag);
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    for (const n of (await reg?.getNotifications({ tag })) ?? []) n.close();
  } catch {
    /* ignore */
  }
}
