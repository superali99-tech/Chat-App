/**
 * Bridge to the native shells.
 *
 * - Android / iOS (Capacitor, apps/mobile): push tokens (FCM / APNs), notification taps, the Android
 *   back button and deep links. The plugins are provided by the native runtime as
 *   `window.Capacitor.Plugins`, so nothing native is bundled into the web build.
 * - Desktop (Electron, apps/desktop): the preload script exposes `window.verdaDesktop`
 *   (badge, focus, navigation from deep links and the tray).
 *
 * In a normal browser nothing happens here.
 */

type Listener = { remove: () => Promise<void> | void };

interface CapPlugins {
  PushNotifications?: {
    checkPermissions(): Promise<{ receive: string }>;
    requestPermissions(): Promise<{ receive: string }>;
    register(): Promise<void>;
    createChannel?(c: { id: string; name: string; description?: string; importance?: number; visibility?: number; sound?: string; vibration?: boolean }): Promise<void>;
    addListener(ev: string, cb: (x: any) => void): Promise<Listener>;
  };
  App?: {
    addListener(ev: string, cb: (x: any) => void): Promise<Listener>;
    minimizeApp?(): Promise<void>;
    exitApp?(): Promise<void>;
  };
  StatusBar?: { setStyle(o: { style: 'DARK' | 'LIGHT' | 'DEFAULT' }): Promise<void>; setBackgroundColor?(o: { color: string }): Promise<void> };
  SplashScreen?: { hide(): Promise<void> };
}

interface Cap {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  Plugins?: CapPlugins;
}

const cap = (): Cap | undefined => (window as any).Capacitor;

export function isNativeApp(): boolean {
  return !!cap()?.isNativePlatform?.();
}

function navigateTo(path: string) {
  window.dispatchEvent(new CustomEvent('verda:navigate', { detail: path }));
}

/** verda://join/abc, https://chat.example.com/join/abc → /join/abc (only app paths). */
export function appPathFromUrl(url: string): string | null {
  try {
    const u = new URL(url);
    const path = u.protocol === 'verda:' ? `/${u.host}${u.pathname}`.replace(/\/+$/, '') : u.pathname;
    return /^\/(join|community|c|u|call|chats|channels|communities|settings)(\/|$)/.test(path) ? path + (u.search || '') : null;
  } catch {
    return null;
  }
}

function pathFromPushData(d: Record<string, string> | undefined): string | null {
  if (!d) return null;
  if (d.url && d.url.startsWith('/')) return d.url;
  if (d.chatId) return `/chats/${d.chatId}`;
  if (d.type === 'missed_call' || d.type === 'call') return '/calls';
  return null;
}

async function registerPush(): Promise<{ provider: 'fcm' | 'apns'; token: string }> {
  const P = cap()?.Plugins?.PushNotifications;
  if (!P) throw new Error('push_unavailable');
  let perm = await P.checkPermissions();
  if (perm.receive !== 'granted') perm = await P.requestPermissions();
  if (perm.receive !== 'granted') throw new Error('denied');
  const provider = cap()?.getPlatform?.() === 'ios' ? 'apns' : 'fcm';
  return new Promise((resolve, reject) => {
    const subs: Promise<Listener>[] = [];
    const done = () => subs.forEach((s) => void s.then((l) => l.remove()));
    const timer = setTimeout(() => (done(), reject(new Error('timeout'))), 20_000);
    subs.push(P.addListener('registration', (t: { value: string }) => (clearTimeout(timer), done(), resolve({ provider, token: t.value }))));
    subs.push(P.addListener('registrationError', (e: { error: string }) => (clearTimeout(timer), done(), reject(new Error(e.error)))));
    void P.register();
  });
}

function initCapacitor() {
  const plugins = cap()?.Plugins ?? {};
  (window as any).verdaNative = { registerPush, platform: cap()?.getPlatform?.() };

  const push = plugins.PushNotifications;
  if (push) {
    // Android notification channels (ids used by the server, see apps/server/src/modules/push.ts)
    void push.createChannel?.({ id: 'messages', name: 'Nachrichten', description: 'Neue Nachrichten', importance: 4, visibility: 0, vibration: true }).catch(() => {});
    void push.createChannel?.({ id: 'calls', name: 'Anrufe', description: 'Eingehende Anrufe', importance: 5, visibility: 0, vibration: true }).catch(() => {});
    void push.createChannel?.({ id: 'default', name: 'Allgemein', importance: 3 }).catch(() => {});
    void push.addListener('pushNotificationActionPerformed', (a: { notification?: { data?: Record<string, string> } }) => {
      const path = pathFromPushData(a.notification?.data);
      if (path) navigateTo(path);
    });
  }

  const app = plugins.App;
  if (app) {
    void app.addListener('backButton', (e: { canGoBack: boolean }) => {
      // close an open dialog first (dialogs listen for Escape)
      const modal = document.querySelector('.modal, .menu, .viewer, .editor, .camera');
      if (modal) {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        return;
      }
      if (e.canGoBack && location.pathname !== '/' && location.pathname !== '/chats') history.back();
      else void app.minimizeApp?.();
    });
    void app.addListener('appUrlOpen', (e: { url: string }) => {
      const path = appPathFromUrl(e.url);
      if (path) navigateTo(path);
    });
  }

  void plugins.SplashScreen?.hide().catch(() => {});
}

function initDesktop() {
  const d = (window as any).verdaDesktop;
  // a notification click navigates inside the app: bring the window to the front as well
  window.addEventListener('verda:navigate', () => d.focus?.());
}

export function initNative() {
  if (isNativeApp()) initCapacitor();
  else if ((window as any).verdaDesktop) initDesktop();
}
