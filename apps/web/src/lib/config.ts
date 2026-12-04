/** Where is the Verda API? (configurable per installation, overridable by the user for self-hosted servers) */
declare global {
  interface Window {
    __VERDA_CONFIG__?: { apiUrl?: string };
  }
  const __APP_VERSION__: string;
}

const SERVER_KEY = 'verda.server';

export function apiBase(): string {
  const custom = localStorage.getItem(SERVER_KEY);
  if (custom) return custom.replace(/\/+$/, '');
  const cfg = window.__VERDA_CONFIG__?.apiUrl;
  if (cfg) return cfg.replace(/\/+$/, '');
  const { protocol, hostname, port, origin } = window.location;
  // Vite dev server / preview → API on :4000 of the same host
  if (port === '5173' || port === '4173') return `${protocol}//${hostname}:4000`;
  // the apps serve their files themselves: without a server from runtime-config.js they ask for one (needsServerSetup)
  return `${origin}/api`;
}

export function setCustomServer(url: string | null) {
  if (url) localStorage.setItem(SERVER_KEY, url.replace(/\/+$/, ''));
  else localStorage.removeItem(SERVER_KEY);
}

export function customServer(): string | null {
  return localStorage.getItem(SERVER_KEY);
}

/** Android/iOS app (Capacitor): files come from the app itself, the server from configuration or the user. */
export function isNativeApp(): boolean {
  const p = platform();
  return p === 'android' || p === 'ios';
}

/** The apps have no server of their own: until one is set at build time or by the user, they ask for it first. */
export function needsServerSetup(): boolean {
  return isNativeApp() && !customServer() && !window.__VERDA_CONFIG__?.apiUrl;
}

/**
 * Completes a typed server address: "chat.example.com/api" gets https, an IP address or a local name
 * ("192.168.1.20:4000", "raspberrypi:4000", "server.local") gets http, as such servers rarely have a certificate.
 */
export function normalizeServer(input: string): string | null {
  const v = input.trim().replace(/\/+$/, '');
  if (!v) return null;
  if (/^https?:\/\//i.test(v)) return v;
  const host = v.split(/[/:]/)[0].toLowerCase();
  const local = /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || !host.includes('.') || host.endsWith('.local');
  return `${local ? 'http' : 'https'}://${v}`;
}

/** Socket.IO endpoint derived from the API base (a path prefix like /api is kept: /api/socket.io). */
export function socketEndpoint(base = apiBase()): { url: string; path: string } {
  const u = new URL(base, window.location.href);
  const prefix = u.pathname.replace(/\/+$/, '');
  return { url: u.origin, path: `${prefix}/socket.io` };
}

export const APP_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '1.0.0';

export function platform(): 'web' | 'pwa' | 'desktop' | 'android' | 'ios' {
  const w = window as any;
  if (w.verdaDesktop) return 'desktop';
  if (w.Capacitor?.getPlatform) {
    const p = w.Capacitor.getPlatform();
    if (p === 'android' || p === 'ios') return p;
  }
  if (window.matchMedia?.('(display-mode: standalone)').matches || (navigator as any).standalone) return 'pwa';
  return 'web';
}

export function deviceName(): string {
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  const p = platform();
  if (p === 'desktop') return `Verda Desktop (${os})`;
  if (p === 'android' || p === 'ios') return `Verda ${os}`;
  return `${browser}${os ? ` (${os})` : ''}`;
}

/** platform value accepted by the API's device registry */
export function serverPlatform(): 'web' | 'pwa' | 'android' | 'ios' | 'windows' | 'macos' | 'linux' {
  const p = platform();
  if (p === 'desktop') {
    const ua = navigator.userAgent;
    return /Windows/.test(ua) ? 'windows' : /Mac OS X/.test(ua) ? 'macos' : 'linux';
  }
  return p;
}
