/** Account session lifecycle: open local DB, keys, socket, realtime wiring; logout and account switching. */
import { api, ApiError } from './api';
import { activeAccountId, getAccount, listAccounts, removeAccount, setActiveAccount, upsertAccount } from './accounts';
import { closeAccountDb, deleteAccountDb, kv, openAccountDb, allMessages, deleteMessages, adb } from './db';
import { ensureRegistered, initKeystore, maybeRotateSignedPreKey, replenishPreKeys, forgetChatKeys } from './e2ee';
import { connectSocket, disconnectSocket } from './socket';
import { emit, on } from './bus';
import { useApp, useChats, useLive, toast, type ServerConfig } from './store';
import { wireMessaging, loadPreviews, refreshPreview, invalidateDevices, flushOutbox } from './messaging';
import { enablePush } from './push';
import { notifyReaction, notifyStatusLike, updateAppBadge } from './notify';
import { initLiveShares } from './live';
import { maybeAutoBackup, receiveLinkTransfer } from './history';
import type { ChatSummary, Me } from './types';

let unwire: (() => void)[] = [];
let releaseTab: (() => void) | null = null;
let tabLockUser: string | null = null;
let tabChannel: BroadcastChannel | null = null;

function releaseTabLock() {
  releaseTab?.();
  releaseTab = null;
  tabLockUser = null;
}

/** Only one tab per account may run the crypto pipeline (ratchet state is not shareable between tabs). */
function acquireTab(userId: string, steal: boolean): Promise<boolean> {
  const locks = (navigator as any).locks;
  if (!locks) return Promise.resolve(true);
  // restarting the session of the account this tab already holds: keep the lock (releasing and
  // re-requesting it with ifAvailable would race with the asynchronous release)
  if (tabLockUser === userId && releaseTab) return Promise.resolve(true);
  releaseTabLock();
  return new Promise((resolve) => {
    locks
      .request(`verda-tab-${userId}`, steal ? { steal: true } : { ifAvailable: true }, async (lock: unknown) => {
        if (!lock) {
          resolve(false);
          return;
        }
        tabLockUser = userId;
        resolve(true);
        await new Promise<void>((r) => (releaseTab = r));
      })
      .catch(() => {
        // lock stolen by another tab ("use here" there)
        if (tabLockUser !== userId) return;
        releaseTab = null;
        tabLockUser = null;
        if (useApp.getState().userId === userId) void suspendForOtherTab();
      });
  });
}

async function suspendForOtherTab() {
  teardown();
  useApp.getState().set({ phase: 'other-tab' });
}

export async function loadConfig(): Promise<ServerConfig | null> {
  try {
    const cfg = await api<ServerConfig>('/config', { auth: !!activeAccountId() });
    useApp.getState().set({ config: cfg, maintenance: cfg.maintenance?.enabled ? cfg.maintenance : null });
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

let sessionQueue: Promise<unknown> = Promise.resolve();

/** Start (or restart) the session of an account. Calls are serialised: two starts never interleave. */
export function startSession(userId: string, opts: { steal?: boolean } = {}): Promise<void> {
  const run = sessionQueue.then(
    () => runSession(userId, opts),
    () => runSession(userId, opts),
  );
  sessionQueue = run.catch(() => undefined);
  return run;
}

async function runSession(userId: string, opts: { steal?: boolean }) {
  const acc = getAccount(userId);
  if (!acc) throw new Error('unknown account');
  teardown({ keepTab: true });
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

  // cached state first (offline start), then network
  const cachedMe = await kv.get<Me>('me');
  const cachedChats = await kv.get<ChatSummary[]>('chats');
  if (cachedMe) useApp.getState().set({ me: cachedMe });
  if (cachedChats) {
    useChats.getState().setChats(cachedChats);
    void loadPreviews(cachedChats.map((c) => c.id));
  }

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
  void initLiveShares().catch(() => {});
  void receiveLinkTransfer().catch(() => {});
  const backupTimer = setTimeout(() => void maybeAutoBackup(), 90_000);
  unwire.push(() => clearTimeout(backupTimer));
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

function teardown(opts: { keepTab?: boolean } = {}) {
  unwire.forEach((f) => f());
  unwire = [];
  disconnectSocket();
  closeAccountDb();
  tabChannel?.close();
  tabChannel = null;
  if (!opts.keepTab) releaseTabLock();
}

/** Log out this device: server revokes the session & keys; local keys and history are wiped. */
export async function logout(userId: string, opts: { remote?: boolean } = {}) {
  if (opts.remote !== false) await api('/auth/logout', { method: 'POST', userId }).catch(() => {});
  if (useApp.getState().userId === userId) teardown();
  await deleteAccountDb(userId);
  removeAccount(userId);
  const next = listAccounts()[0];
  if (next) await startSession(next.userId);
  else useApp.getState().set({ phase: 'auth', userId: null, deviceId: null, me: null });
}

export async function switchAccount(userId: string) {
  await startSession(userId);
}

let booted: Promise<void> | null = null;

/** App start: resume the active account (idempotent). */
export function boot(): Promise<void> {
  booted ??= (async () => {
    const id = activeAccountId();
    if (!id) {
      await loadConfig();
      useApp.getState().set({ phase: 'auth' });
      return;
    }
    await startSession(id);
  })();
  return booted;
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
  await startSession(r.userId);
}

export async function wipeChatLocal(chatId: string) {
  const list = await allMessages(chatId);
  await deleteMessages(list.map((m) => m.id));
  await adb().delete('drafts', chatId);
}
