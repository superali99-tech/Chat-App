import { create } from 'zustand';
import type { ChatDetails, ChatSummary, LocalMessage, Me, PublicProfile } from './types';

export interface AppRelease {
  version: string;
  url: string;
  notes: string[];
  date: string | null;
}

export interface ServerConfig {
  appName: string;
  version: string;
  latestVersion: string;
  /** newest Android app with what is new in it (from the server's release manifest) */
  appRelease?: AppRelease | null;
  /** Verda Plus offer */
  plus?: {
    enabled: boolean;
    /** what a new subscription costs a month now (during an offer: the offer's price) */
    price: string;
    /** the price without the offer */
    regularPrice?: string;
    /** a limited offer: new subscriptions keep its price */
    promo?: { label: string; until: string } | null;
    trialDays: number;
    /** it can be bought now */
    payments: boolean;
    /** how: at once without a card, or by card on Stripe's page (servers from 1.8.3 on) */
    checkout?: 'direct' | 'card';
    /** a whole year, paid at once (servers from 1.8 on) */
    year?: { price: string; perMonth: string; savePercent: number } | null;
    /** chats a member can pin */
    pins?: number;
  };
  publicUrl: string;
  maintenance: { enabled: boolean; message?: string };
  features: Record<string, boolean>;
  announcements: { id: string; kind: string; title: string; body: string; version?: string; url?: string; createdAt: string }[];
  integrations: {
    sms: string;
    smsLogin?: boolean;
    passkeySignup?: boolean;
    /** no SMS: a number without an account gets its code shown in the app */
    signupCodeInApp?: boolean;
    /** without SMS, logins to existing accounts see their code in the app as well */
    loginCodeInApp?: boolean;
    ai: boolean;
    aiWebSearch: boolean;
    /** people without Plus can use the assistant with an API key of their own (servers from 1.8 on) */
    aiOwnKey?: boolean;
    gifs: boolean;
    turn: boolean;
    push: { web: boolean; fcm: boolean; apns: boolean };
    payments: boolean;
    email: boolean;
    storage: string;
  };
  vapidPublicKey: string;
  /** the Firebase project the Android app starts with to get pushes (null: not set up in the admin console) */
  fcmClient?: { projectId: string; appId: string; apiKey: string; senderId: string } | null;
  limits: { maxUploadBytes: number; maxGroupMembers: number; maxCallParticipants: number };
  webauthnRpId: string;
}

interface AppState {
  phase: 'boot' | 'auth' | 'setup' | 'ready' | 'other-tab' | 'locked';
  userId: string | null;
  deviceId: string | null;
  me: Me | null;
  config: ServerConfig | null;
  connected: boolean;
  syncing: boolean;
  maintenance: { enabled: boolean; message?: string } | null;
  set: (p: Partial<AppState>) => void;
}

export const useApp = create<AppState>((set) => ({
  phase: 'boot',
  userId: null,
  deviceId: null,
  me: null,
  config: null,
  connected: false,
  syncing: false,
  maintenance: null,
  set: (p) => set(p),
}));

interface ChatState {
  chats: Record<string, ChatSummary>;
  loaded: boolean;
  previews: Record<string, LocalMessage | undefined>;
  details: Record<string, ChatDetails>;
  profiles: Record<string, PublicProfile>;
  drafts: Record<string, string>;
  activeChatId: string | null;
  setChats: (list: ChatSummary[]) => void;
  upsertChat: (c: ChatSummary) => void;
  patchChat: (id: string, p: Partial<ChatSummary> | ((c: ChatSummary) => Partial<ChatSummary>)) => void;
  removeChat: (id: string) => void;
  setPreview: (chatId: string, m: LocalMessage | undefined) => void;
  setDetails: (d: ChatDetails) => void;
  setProfiles: (list: PublicProfile[]) => void;
}

export const useChats = create<ChatState>((set) => ({
  chats: {},
  loaded: false,
  previews: {},
  details: {},
  profiles: {},
  drafts: {},
  activeChatId: null,
  setChats: (list) =>
    set((s) => {
      const profiles = { ...s.profiles };
      for (const c of list) if (c.peer) profiles[c.peer.id] = c.peer;
      return { chats: Object.fromEntries(list.map((c) => [c.id, c])), loaded: true, profiles };
    }),
  upsertChat: (c) =>
    set((s) => ({ chats: { ...s.chats, [c.id]: c }, profiles: c.peer ? { ...s.profiles, [c.peer.id]: c.peer } : s.profiles })),
  patchChat: (id, p) =>
    set((s) => {
      const c = s.chats[id];
      if (!c) return {};
      const patch = typeof p === 'function' ? p(c) : p;
      return { chats: { ...s.chats, [id]: { ...c, ...patch } } };
    }),
  removeChat: (id) =>
    set((s) => {
      const chats = { ...s.chats };
      delete chats[id];
      return { chats };
    }),
  setPreview: (chatId, m) => set((s) => ({ previews: { ...s.previews, [chatId]: m } })),
  setDetails: (d) =>
    set((s) => {
      const profiles = { ...s.profiles };
      for (const m of d.members) if (m.profile) profiles[m.userId] = m.profile;
      return { details: { ...s.details, [d.id]: d }, profiles, chats: { ...s.chats, [d.id]: { ...(s.chats[d.id] ?? {}), ...stripDetails(d) } } };
    }),
  setProfiles: (list) =>
    set((s) => {
      const profiles = { ...s.profiles };
      for (const p of list) profiles[p.id] = { ...(profiles[p.id] ?? {}), ...p };
      return { profiles };
    }),
}));

function stripDetails(d: ChatDetails): ChatSummary {
  const { members: _m, inviteLink: _i, pendingRequests: _p, ...rest } = d;
  return rest;
}

interface LiveState {
  typing: Record<string, Record<string, { state: 'typing' | 'recording'; at: number }>>;
  presence: Record<string, { online: boolean | null; lastSeenAt: string | null }>;
  setTyping: (chatId: string, userId: string, state: 'typing' | 'recording' | 'stopped') => void;
  setPresence: (userId: string, p: { online: boolean | null; lastSeenAt: string | null }) => void;
  sweep: () => void;
}

export const useLive = create<LiveState>((set) => ({
  typing: {},
  presence: {},
  setTyping: (chatId, userId, state) =>
    set((s) => {
      const chat = { ...(s.typing[chatId] ?? {}) };
      if (state === 'stopped') delete chat[userId];
      else chat[userId] = { state, at: Date.now() };
      return { typing: { ...s.typing, [chatId]: chat } };
    }),
  setPresence: (userId, p) => set((s) => ({ presence: { ...s.presence, [userId]: p } })),
  sweep: () =>
    set((s) => {
      const now = Date.now();
      let changed = false;
      const typing: LiveState['typing'] = {};
      for (const [chatId, users] of Object.entries(s.typing)) {
        const keep: typeof users = {};
        for (const [u, t] of Object.entries(users)) {
          if (now - t.at < 8000) keep[u] = t;
          else changed = true;
        }
        typing[chatId] = keep;
      }
      return changed ? { typing } : {};
    }),
}));

/** UI preferences (persisted locally per installation; some are synced through /me/settings). */
interface UiState {
  theme: 'system' | 'light' | 'dark';
  fontScale: number;
  lang: 'de' | 'en';
  enterToSend: boolean;
  contrast: boolean;
  reduceMotion: boolean;
  /** the fireworks when the app opens (index.html reads it from verda.ui) */
  startAnimation: boolean;
  toast: { id: number; text: string; kind?: 'info' | 'error' | 'success' } | null;
  set: (p: Partial<Omit<UiState, 'set' | 'showToast'>>) => void;
  showToast: (text: string, kind?: 'info' | 'error' | 'success') => void;
}

const savedUi = (() => {
  try {
    return JSON.parse(localStorage.getItem('verda.ui') || '{}');
  } catch {
    return {};
  }
})();

export const useUi = create<UiState>((set, get) => ({
  theme: savedUi.theme ?? 'system',
  fontScale: savedUi.fontScale ?? 1,
  lang: savedUi.lang ?? (navigator.language?.startsWith('de') ? 'de' : navigator.language ? 'en' : 'de'),
  enterToSend: savedUi.enterToSend ?? true,
  contrast: savedUi.contrast ?? false,
  reduceMotion: savedUi.reduceMotion ?? window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false,
  startAnimation: savedUi.startAnimation ?? true,
  toast: null,
  set: (p) => {
    set(p);
    const { theme, fontScale, lang, enterToSend, contrast, reduceMotion, startAnimation } = get();
    localStorage.setItem('verda.ui', JSON.stringify({ theme, fontScale, lang, enterToSend, contrast, reduceMotion, startAnimation }));
  },
  showToast: (text, kind = 'info') => set({ toast: { id: Date.now(), text, kind } }),
}));

export const toast = (text: string, kind?: 'info' | 'error' | 'success') => useUi.getState().showToast(text, kind);
