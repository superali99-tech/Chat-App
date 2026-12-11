/* Verda service worker: offline app shell, push notifications, share target. */
const VERSION = 'verda-v1';
const SHELL = ['/', '/index.html', '/manifest.webmanifest', '/logo.svg', '/logo-xmas.svg', '/xmas-hat.svg', '/icons/icon-192.png', '/icons/badge-96.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (e) => {
  if (e.data === 'skip-waiting') self.skipWaiting();
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method === 'POST' && url.pathname === '/share') {
    e.respondWith(handleShare(req));
    return;
  }
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/socket.io')) return;
  // hashed build assets, icons and sticker packs: cache first
  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/icons/') || url.pathname.startsWith('/stickers/') || url.pathname.startsWith('/studio/')) {
    e.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok) caches.open(VERSION).then((c) => c.put(req, res.clone()));
            return res;
          }),
      ),
    );
    return;
  }
  // navigations: network first, fall back to cached shell (offline)
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then((res) => {
          caches.open(VERSION).then((c) => c.put('/index.html', res.clone()));
          return res;
        })
        .catch(() => caches.match('/index.html')),
    );
  }
});

/* ── Share target: keep shared files until the app picks them up ── */
async function handleShare(req) {
  const data = await req.formData();
  const cache = await caches.open('verda-share');
  const files = data.getAll('files').filter((f) => f && typeof f !== 'string');
  const meta = { title: data.get('title') || '', text: data.get('text') || '', url: data.get('url') || '', files: [] };
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    const key = `/share-file/${Date.now()}-${i}`;
    await cache.put(key, new Response(f, { headers: { 'content-type': f.type || 'application/octet-stream', 'x-name': encodeURIComponent(f.name || 'datei') } }));
    meta.files.push(key);
  }
  await cache.put('/share-meta', new Response(JSON.stringify(meta), { headers: { 'content-type': 'application/json' } }));
  return Response.redirect('/?share=1', 303);
}

/* ── Push notifications (payload contains no message content) ── */
self.addEventListener('push', (e) => {
  let p = {};
  try {
    p = e.data ? e.data.json() : {};
  } catch {
    p = { title: 'Verda', body: e.data ? e.data.text() : '' };
  }
  e.waitUntil(
    (async () => {
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const focused = clients.some((c) => c.focused && c.visibilityState === 'visible');
      // the open app shows its own in-app notification
      if (focused && (p.type === 'message' || p.type === 'space')) return;
      const isCall = p.type === 'call';
      await self.registration.showNotification(p.title || 'Verda', {
        body: p.body || '',
        tag: p.tag || p.chatId || p.type,
        renotify: true,
        icon: '/icons/icon-192.png',
        badge: '/icons/badge-96.png',
        requireInteraction: isCall,
        vibrate: isCall ? [400, 200, 400, 200, 400] : [120, 60, 120],
        data: { url: p.url || (p.chatId ? `/chats/${p.chatId}` : p.callId ? `/calls?incoming=${p.callId}` : '/'), ...p },
        actions: isCall
          ? [
              { action: 'accept', title: 'Annehmen' },
              { action: 'decline', title: 'Ablehnen' },
            ]
          : [],
      });
      if (typeof p.badge === 'number' && self.navigator.setAppBadge) self.navigator.setAppBadge(p.badge).catch(() => {});
    })(),
  );
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const d = e.notification.data || {};
  let url = d.url || '/';
  if (e.action === 'accept' && d.callId) url = `/calls?accept=${d.callId}`;
  if (e.action === 'decline' && d.callId) url = `/calls?decline=${d.callId}`;
  e.waitUntil(
    (async () => {
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const c of clients) {
        if ('focus' in c) {
          c.postMessage({ type: 'navigate', url });
          return c.focus();
        }
      }
      return self.clients.openWindow(url);
    })(),
  );
});

self.addEventListener('pushsubscriptionchange', (e) => {
  e.waitUntil(
    self.clients.matchAll({ type: 'window' }).then((cs) => cs.forEach((c) => c.postMessage({ type: 'push-resubscribe' }))),
  );
});
