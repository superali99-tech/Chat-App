/** Account session lifecycle: open local DB, keys, socket, realtime wiring; logout and account switching. */
import { api, ApiError, forgetApiCache, loadApiCache } from './api';
import { activeAccountId, getAccount, listAccounts, removeAccount, setActiveAccount, upsertAccount } from './accounts';
import { closeAccountDb, deleteAccountDb, kv, openAccountDb, allMessages, deleteMessages, adb } from './db';
import { ensureRegistered, initKeystore, maybeRotateSignedPreKey, replenishPreKeys, forgetChatKeys } from './e2ee';
import { connectSocket, disconnectSocket } from './socket';
import { emit, on } from './bus';
import { loadAiKey } from './aiKey';
import { withCurrentPrices } from './plus';
import { startPlanned } from './schedule';
import { useApp, useChats, useLive, toast, type ServerConfig } from './store';
import { wireMessaging, loadPreviews, refreshPreview, invalidateDevices, flushOutbox } from './messaging';
import { enablePush } from './push';
import { notifyReaction, notifyStatusLike, updateAppBadge } from './notify';
import { initLiveShares } from './live';
import { maybeAutoBackup, receiveLinkTransfer } from './history';
import type { ChatSummary, Me } from './types';
import { featureOn } from './features';
import { apiBase, isNativeApp } from './config';
import { markVersionSeen } from './update';

let unwire: (() => void)[] = [];
let releaseTab: (() => void) | null = null;
let tabChannel: BroadcastChannel | null = null;

/** Only one tab per account may run the crypto pipeline (ratchet state is not shareable between tabs). */
function acquireTab(userId: string, steal: boolean): Promise<boolean> {
  const locks = (navigator as any).locks;
  if (!locks) return Promise.resolve(true);
  return new Promise((resolve) => {
    // After a reload the new page can start before the old one has released the lock, so wait
    // briefly for it instead of failing at once; only a tab that keeps the lock counts as "other tab".
    const ctl = steal ? null : new AbortController();
    const timer = ctl ? setTimeout(() => ctl.abort(), 2500) : undefined;
    let granted = false;
    locks
      .request(`verda-tab-${userId}`, ctl ? { signal: ctl.signal } : { steal: true }, async () => {
        clearTimeout(timer);
        granted = true;
        resolve(true);
        await new Promise<void>((r) => (releaseTab = r));
      })
      .catch(() => {
        clearTimeout(timer);
        if (!granted) return resolve(false); // still held by another tab
        // lock stolen by another tab
        if (useApp.getState().userId === userId) void suspendForOtherTab();
      });
  });
}

async function suspendForOtherTab() {
  teardown();
  useApp.getState().set({ phase: 'other-tab' });
}

const CONFIG_KEY = 'verda.config';
let configAt = 0;

/** The server's configuration from the last start, so features and the update card show before it answers. */
function restoreConfig() {
  if (useApp.getState().config) return;
  try {
    const saved = JSON.parse(localStorage.getItem(CONFIG_KEY) || 'null') as { base: string; cfg: ServerConfig } | null;
    if (saved?.base === apiBase() && saved.cfg) useApp.getState().set({ config: withCurrentPrices(saved.cfg) });
  } catch {
    /* ignore */
  }
}

export async function loadConfig(): Promise<ServerConfig | null> {
  try {
    const cfg = withCurrentPrices(await api<ServerConfig>('/config', { auth: !!activeAccountId() }));
    useApp.getState().set({ config: cfg, maintenance: cfg.maintenance?.enabled ? cfg.maintenance : null });
    configAt = Date.now();
    try {
      localStorage.setItem(CONFIG_KEY, JSON.stringify({ base: apiBase(), cfg }));
    } catch {
      /* storage full */
    }
    return cfg;
  } catch {
    return null;
  }
}

export async function refreshMe() {
  const me = await api<Me>('/me');
  useApp.getState().set({ me });
  const acc = getAccount(me.id);
  if (acc) upsertAccount({ ...acc, displayName: me.displayName, avatarUrl: me.avatarThumbUrl ?? me.avatarUrl, phone: me.phone });
  await kv.set('me', me);
  return me;
}

export async function refreshChats() {
  const list = await api<ChatSummary[]>('/chats');
  useChats.getState().setChats(list);
  await kv.set('chats', list);
  updateAppBadge();
  return list;
}

export async function startSession(userId: string, opts: { steal?: boolean } = {}) {
  const acc = getAccount(userId);
  if (!acc) throw new Error('unknown account');
  teardown();
  setActiveAccount(userId);
  useApp.getState().set({ userId, deviceId: acc.deviceId, me: null, phase: 'boot' });
  useChats.setState({ chats: {}, previews: {}, details: {}, profiles: {}, loaded: false, activeChatId: null });

  if (!(await acquireTab(userId, !!opts.steal))) {
    useApp.getState().set({ phase: 'other-tab' });
    return;
  }
  tabChannel = new BroadcastChannel(`verda-tab-${userId}`);
  tabChannel.postMessage({ type: 'took' });
  tabChannel.onmessage = (e) => {
    if (e.data?.type === 'took' && useApp.getState().userId === userId) void suspendForOtherTab();
  };

  await openAccountDb(userId);
  await initKeystore(userId, acc.deviceId);
  await loadApiCache(userId);
  await loadAiKey();
  prefetchedAt = 0;

  // cached state first (offline start), then network
  const cachedMe = await kv.get<Me>('me');
  const cachedChats = await kv.get<ChatSummary[]>('chats');
  if (cachedMe) useApp.getState().set({ me: cachedMe });
  if (cachedChats) {
    useChats.getState().setChats(cachedChats);
    void loadPreviews(cachedChats.map((c) => c.id));
  }
  // With a profile on the device the app opens at once and catches up in the background rather than
  // waiting for the server, which can take long to answer (a sleeping free host needs up to a minute).
  if (cachedMe?.displayName) useApp.getState().set({ phase: 'ready' });

  try {
    await ensureRegistered();
  } catch (e) {
    if (e instanceof ApiError && e.status !== 0) {
      console.error('key registration failed', e);
      if (e.code === 'identity_immutable') return;
    }
  }

  let me = cachedMe;
  try {
    [me] = await Promise.all([refreshMe(), loadConfig()]);
  } catch (e) {
    if (!me) {
      if (e instanceof ApiError && e.status === 401) return;
      toast('Keine Verbindung zum Server – Offline-Modus', 'error');
    }
  }
  wire(userId);
  unwire.push(await startPlanned(userId));
  connectSocket(userId);
  try {
    const list = await refreshChats();
    void loadPreviews(list.map((c) => c.id));
  } catch {
    /* offline */
  }
  useApp.getState().set({ phase: me && !me.displayName ? 'setup' : 'ready' });
  void replenishPreKeys().catch(() => {});
  void maybeRotateSignedPreKey().catch(() => {});
  if ('Notification' in window && Notification.permission === 'granted') void enablePush(false);
  // the Android app: pushes while it is closed (Firebase project from the server's settings)
  if (isNativeApp()) void import('./nativePush').then((p) => p.syncNativePush()).catch(() => {});
  void initLiveShares().catch(() => {});
  void receiveLinkTransfer().catch(() => {});
  const backupTimer = setTimeout(() => void maybeAutoBackup(), 90_000);
  const prefetchTimer = setTimeout(() => void prefetchPages(userId), 2000);
  unwire.push(() => clearTimeout(backupTimer), () => clearTimeout(prefetchTimer));
}

let prefetchedAt = 0;

/** Fetches what the other tabs and the settings show, in the background, so they open at once (see cachedGet). */
async function prefetchPages(userId: string) {
  if (Date.now() - prefetchedAt < 10 * 60_000) return;
  prefetchedAt = Date.now();
  const paths = [
    ...(featureOn('status') || featureOn('channels') ? ['/status', '/channels'] : []),
    '/calls',
    ...(featureOn('communities') ? ['/communities'] : []),
    ...(featureOn('ai') ? ['/ai/status', '/ai/conversations'] : []),
    '/me/devices',
    '/me/guardian',
    '/blocks',
    '/me/passkeys',
    '/broadcast-lists',
    '/notifications',
    '/backups',
    '/support/tickets',
  ];
  for (const path of paths) {
    if (useApp.getState().userId !== userId) return;
    await api(path, { cache: true, userId }).catch(() => {});
  }
}

function wire(userId: string) {
  unwire.push(wireMessaging());
  const chats = () => useChats.getState();
  unwire.push(
    on('ws:chat:update', async (d: { chatId: string; created?: boolean; membersChanged?: boolean; removed?: string[] }) => {
      if (d.membersChanged) invalidateDevices();
      if (d.removed?.includes(userId)) {
        await forgetChatKeys(d.chatId);
      }
      try {
        const det = await api(`/chats/${d.chatId}`);
        chats().setDetails(det);
        if (d.created) await refreshPreview(d.chatId);
      } catch {
        /* removed from chat */
      }
      emit('chat:changed', d.chatId);
    }),
    on('ws:chat:state', (d: { chatId: string; me: ChatSummary['me'] }) => {
      if (d.me) chats().patchChat(d.chatId, { me: d.me });
      updateAppBadge();
    }),
    on('ws:chat:read', (d: { chatId: string; seq: number }) => {
      chats().patchChat(d.chatId, (c) => (d.seq >= c.lastSeq ? { unread: 0, unreadMentions: 0, me: { ...c.me, lastReadSeq: d.seq, markedUnread: false } } : { me: { ...c.me, lastReadSeq: d.seq } }));
      updateAppBadge();
    }),
    on('ws:chat:cleared', async (d: { chatId: string; seq: number; keepStarred: boolean }) => {
      const list = await allMessages(d.chatId);
      const del = list.filter((m) => (m.seq ?? Number.MAX_SAFE_INTEGER) <= d.seq && !(d.keepStarred && m.starred)).map((m) => m.id);
      await deleteMessages(del);
      await refreshPreview(d.chatId);
      chats().patchChat(d.chatId, { unread: 0 });
      emit('chat:reload', d.chatId);
    }),
    on('ws:chat:deleted', async (d: { chatId: string }) => {
      const list = await allMessages(d.chatId);
      await deleteMessages(list.map((m) => m.id));
      chats().removeChat(d.chatId);
      emit('chat:reload', d.chatId);
    }),
    on('ws:typing', (d: { chatId: string; userId: string; state: 'typing' | 'recording' | 'stopped' }) => useLive.getState().setTyping(d.chatId, d.userId, d.state)),
    on('ws:presence', (d: { userId: string; online: boolean; lastSeenAt?: string }) =>
      useLive.getState().setPresence(d.userId, { online: d.online, lastSeenAt: d.lastSeenAt ?? useLive.getState().presence[d.userId]?.lastSeenAt ?? null }),
    ),
    on('ws:keys:low', () => void replenishPreKeys().catch(() => {})),
    on('ws:session:revoked', () => {
      toast('Dieses Gerät wurde abgemeldet.', 'error');
      void logout(userId, { remote: false });
    }),
    on('ws:me:update', () => void refreshMe().catch(() => {})),
    on('ws:settings:update', (data: Record<string, unknown>) => {
      const me = useApp.getState().me;
      if (me) useApp.getState().set({ me: { ...me, settings: data } });
    }),
    on('ws:profile:update', async (d: { userId: string }) => {
      try {
        const p = await api(`/users/${d.userId}`);
        chats().setProfiles([p]);
        for (const c of Object.values(chats().chats)) if (c.peer?.id === d.userId) chats().patchChat(c.id, { peer: p });
      } catch {
        /* ignore */
      }
    }),
    on('ws:maintenance', (m: { enabled: boolean; message?: string }) => useApp.getState().set({ maintenance: m.enabled ? m : null })),
    on('maintenance', (m: { enabled: boolean; message?: string }) => useApp.getState().set({ maintenance: m.enabled ? m : null })),
    on('ws:config:update', () => void loadConfig()),
    on('ws:announcement', () => void loadConfig()),
    on('ws:notification', (n: { title?: string; body?: string }) => {
      if (n?.title) toast(`${n.title}${n.body ? ` – ${n.body}` : ''}`);
      emit('notifications:changed');
    }),
    on('ws:connect', () => {
      void refreshChats().catch(() => {});
      void prefetchPages(userId);
      // a long-running app learns about new versions and changed flags when it reconnects
      if (Date.now() - configAt > 30 * 60_000) void loadConfig();
    }),
    on('reaction', notifyReaction),
    on('ws:status:liked', notifyStatusLike),
  );
  const sweep = setInterval(() => useLive.getState().sweep(), 3000);
  unwire.push(() => clearInterval(sweep));
  const online = () => void flushOutbox();
  window.addEventListener('online', online);
  unwire.push(() => window.removeEventListener('online', online));
}

function teardown() {
  unwire.forEach((f) => f());
  unwire = [];
  disconnectSocket();
  closeAccountDb();
  tabChannel?.close();
  tabChannel = null;
  releaseTab?.();
  releaseTab = null;
}

/** Log out this device: server revokes the session & keys; local keys and history are wiped. */
export async function logout(userId: string, opts: { remote?: boolean } = {}) {
  if (opts.remote !== false) await api('/auth/logout', { method: 'POST', userId }).catch(() => {});
  if (useApp.getState().userId === userId) teardown();
  await deleteAccountDb(userId);
  forgetApiCache(userId);
  removeAccount(userId);
  const next = listAccounts()[0];
  if (next) await startSession(next.userId);
  else useApp.getState().set({ phase: 'auth', userId: null, deviceId: null, me: null });
}

export async function switchAccount(userId: string) {
  await startSession(userId);
}

export async function boot() {
  restoreConfig();
  const id = activeAccountId();
  if (!id) {
    await loadConfig();
    useApp.getState().set({ phase: 'auth' });
    return;
  }
  await startSession(id);
}

on('session:expired', ({ userId, code }: { userId: string; code: string }) => {
  if (!userId || !getAccount(userId)) return;
  toast(code === 'keys_lost' ? 'Die Schlüssel dieses Geräts fehlen. Bitte erneut anmelden.' : 'Sitzung abgelaufen – bitte erneut anmelden.', 'error');
  void logout(userId, { remote: false });
});

/** Called after OTP/passkey/link login. */
export async function completeLogin(r: { accessToken: string; refreshToken: string; expiresIn: number; deviceId: string; userId: string }, phone: string) {
  const { tokensFromResponse } = await import('./accounts');
  upsertAccount({ userId: r.userId, deviceId: r.deviceId, phone }, tokensFromResponse(r));
  // a fresh login is a fresh device: never reuse old local keys of a previous device registration
  const prevDevice = await (async () => {
    try {
      await openAccountDb(r.userId);
      const d = await kv.get<string>('deviceId');
      return d;
    } catch {
      return undefined;
    }
  })();
  if (prevDevice && prevDevice !== r.deviceId) {
    closeAccountDb();
    await deleteAccountDb(r.userId);
    await openAccountDb(r.userId);
  }
  await kv.set('deviceId', r.deviceId);
  closeAccountDb();
  // a fresh login gets the setup (contacts, notifications), not "Neu in Verda"
  markVersionSeen();
  await startSession(r.userId);
}

export async function wipeChatLocal(chatId: string) {
  const list = await allMessages(chatId);
  await deleteMessages(list.map((m) => m.id));
  await adb().delete('drafts', chatId);
}
