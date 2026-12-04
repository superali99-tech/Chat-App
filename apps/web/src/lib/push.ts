/** Web Push (VAPID). Native shells (Capacitor/Electron) register FCM/APNs tokens through the same endpoint. */
import { api } from './api';
import { isNativeApp } from './config';
import { useApp } from './store';

export async function registerServiceWorker() {
  // The apps load their files locally and get no Web Push: neither the offline cache nor push handling applies there.
  if (!('serviceWorker' in navigator) || isNativeApp()) return null;
  try {
    const reg = await navigator.serviceWorker.register('/sw.js');
    navigator.serviceWorker.addEventListener('message', (e) => {
      if (e.data?.type === 'navigate' && typeof e.data.url === 'string') window.dispatchEvent(new CustomEvent('verda:navigate', { detail: e.data.url }));
      if (e.data?.type === 'push-resubscribe') void enablePush(false);
    });
    return reg;
  } catch (e) {
    console.warn('service worker registration failed', e);
    return null;
  }
}

function b64ToBytes(b64: string) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

export type PushResult = 'granted' | 'denied' | 'unsupported' | 'not_configured' | 'error';

export function pushSupported() {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

export async function enablePush(ask = true): Promise<PushResult> {
  const native = (window as any).verdaNative;
  if (native?.registerPush) {
    try {
      const { provider, token } = await native.registerPush();
      await api('/push/subscribe', { body: { provider, token } });
      return 'granted';
    } catch {
      return 'error';
    }
  }
  if (!pushSupported()) return 'unsupported';
  let perm = Notification.permission;
  if (perm === 'default' && ask) perm = await Notification.requestPermission();
  if (perm !== 'granted') return perm === 'denied' ? 'denied' : 'error';
  const key = useApp.getState().config?.vapidPublicKey;
  if (!key) return 'not_configured';
  try {
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(key) as BufferSource });
    const json = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
    await api('/push/subscribe', { body: { provider: 'webpush', token: json.endpoint, keys: json.keys } });
    return 'granted';
  } catch (e) {
    console.warn('push subscribe failed', e);
    return 'error';
  }
}

export async function disablePush() {
  if (!pushSupported()) return;
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (sub) {
    await api('/push/unsubscribe', { body: { token: sub.endpoint } }).catch(() => {});
    await sub.unsubscribe();
  }
}
