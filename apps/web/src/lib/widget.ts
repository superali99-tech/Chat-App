/**
 * The Android home-screen widget: who wrote last, and the latest calls. The app hands it a small summary whenever
 * chats or calls change (also while it runs in the background); the summary stays in the app's private storage.
 * Locked chats never appear, previews follow the notification setting, and with the app lock on the widget shows
 * nothing but a hint.
 */
import { registerPlugin } from '@capacitor/core';
import { useApp, useChats } from './store';
import { api, cachedGet } from './api';
import { on } from './bus';
import { chatTitle, colorFor, initials, previewText, profileName, senderName } from './format';
import { notificationSettings } from './notify';
import { getLockConfig } from './applock';
import type { LocalMessage, PublicProfile } from './types';

interface WidgetPlugin {
  update(o: { data: string }): Promise<void>;
  clear(): Promise<void>;
  /** asks the launcher to add the widget to the home screen (Android 8+, if the launcher supports it) */
  pin(): Promise<{ supported: boolean; requested: boolean }>;
}

const VerdaWidget = registerPlugin<WidgetPlugin>('VerdaWidget');

interface CallEntry {
  id: string;
  chatId: string | null;
  createdAt: string;
  direction: 'incoming' | 'outgoing';
  outcome: 'missed' | 'declined' | 'unanswered' | 'completed';
  media: 'audio' | 'video';
  participants: PublicProfile[];
  link?: string | null;
}

const LABELS = {
  chats: 'Chats',
  calls: 'Anrufe',
  yesterday: 'Gestern',
  emptyChats: 'Noch keine Chats. Tippe hier, um jemandem zu schreiben.',
  emptyCalls: 'Noch keine Anrufe.',
  locked: 'Verda ist gesperrt. Tippe hier, um die App zu öffnen.',
  signedOut: 'Tippe hier, um dich bei Verda anzumelden.',
};

let calls: CallEntry[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let last = '';
let started = false;

const muted = (until: string | null | undefined) => !!until && Date.parse(until) > Date.now();

function chatLine(id: string, p: LocalMessage | undefined, preview: boolean, unread: number): string {
  const c = useChats.getState().chats[id];
  if (!c) return '';
  if (!preview) return unread > 1 ? `${unread} neue Nachrichten` : unread === 1 ? 'Neue Nachricht' : '';
  if (p) {
    const system = p.type === 'system' || p.type === 'notice';
    const text = previewText(p);
    if (system) return text;
    if (p.senderId === useApp.getState().userId) return `Du: ${text}`;
    return c.type === 'group' ? `${senderName(p.senderId)}: ${text}` : text;
  }
  if (c.lastMessage?.system) return previewText({ type: 'system', system: c.lastMessage.system, senderId: c.lastMessage.senderId ?? '' } as LocalMessage);
  return c.type === 'group' ? `${c.memberCount} Mitglieder` : '';
}

async function summary() {
  const { me, phase } = useApp.getState();
  if (phase === 'boot') return null;
  const lock = await getLockConfig().catch(() => null);
  if (phase === 'locked' || lock?.enabled) return { v: 1, state: 'locked', labels: LABELS };
  if (phase !== 'ready' || !me) return { v: 1, state: 'signedOut', labels: LABELS };

  const { chats, previews } = useChats.getState();
  const preview = notificationSettings().preview !== false;
  const time = (id: string) => {
    const c = chats[id];
    return Math.max(Date.parse(c.lastMessageAt ?? c.createdAt) || 0, previews[id]?.ts ?? 0);
  };
  const list = Object.values(chats)
    .filter((c) => !c.me.locked && !c.me.archived && !(c.type !== 'group' && c.me.hiddenBeforeSeq > 0 && c.lastSeq <= c.me.hiddenBeforeSeq))
    .sort((a, b) => time(b.id) - time(a.id))
    .slice(0, 15);
  const unreadChats = list.filter((c) => (c.unread > 0 || c.me.markedUnread) && !muted(c.me.mutedUntil)).length;

  return {
    v: 1,
    state: 'ready',
    labels: LABELS,
    unread: unreadChats,
    chats: list.map((c) => {
      const title = chatTitle(c.id);
      const unread = c.unread || (c.me.markedUnread ? 1 : 0);
      return {
        name: title,
        text: chatLine(c.id, previews[c.id], preview, unread),
        ts: time(c.id),
        unread,
        muted: muted(c.me.mutedUntil),
        initials: initials(title),
        color: colorFor(c.type === 'group' ? c.id : c.peer?.id ?? c.id),
        path: `/chats/${c.id}`,
      };
    }),
    calls: calls.slice(0, 15).map((e) => {
      const chat = e.chatId ? chats[e.chatId] : undefined;
      const group = chat?.type === 'group';
      const name = group ? chatTitle(chat.id) : e.participants.length ? e.participants.map((p) => profileName(p)).join(', ') : e.link ? 'Anruflink' : 'Anruf';
      const missed = e.direction === 'incoming' && e.outcome !== 'completed';
      return {
        name,
        dir: missed ? 'missed' : e.direction === 'incoming' ? 'in' : 'out',
        text: `${missed ? 'Verpasst' : e.direction === 'incoming' ? 'Eingehend' : 'Ausgehend'} · ${e.media === 'video' ? 'Videoanruf' : 'Sprachanruf'}`,
        ts: Date.parse(e.createdAt) || 0,
        initials: initials(name),
        // the same colour as the person's (or group's) avatar in the chat list
        color: colorFor(group ? chat.id : (chat?.peer?.id ?? e.participants[0]?.id ?? e.chatId ?? e.id)),
        path: e.chatId ? `/chats/${e.chatId}` : '/calls',
      };
    }),
  };
}

async function push() {
  timer = null;
  const sum = await summary();
  if (!sum) return;
  const data = JSON.stringify(sum);
  if (data === last) return;
  last = data;
  await VerdaWidget.update({ data }).catch(() => {});
}

/** Coalesces bursts of changes (a sync brings many messages at once) into one update. */
function schedule(ms = 1200) {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void push(), ms);
}

async function loadCalls() {
  calls = cachedGet<CallEntry[]>('/calls') ?? calls;
  try {
    calls = await api<CallEntry[]>('/calls', { cache: true });
  } catch {
    /* offline: keep what we have */
  }
  schedule(300);
}

/** Starts keeping the widget current (Android app only). */
export function startWidgetSync() {
  if (started) return;
  started = true;
  useChats.subscribe((s, prev) => {
    if (s.chats !== prev.chats || s.previews !== prev.previews || s.profiles !== prev.profiles) schedule();
  });
  useApp.subscribe((s, prev) => {
    if (s.phase !== prev.phase || s.me?.settings !== prev.me?.settings) {
      if (s.phase === 'ready' && prev.phase !== 'ready') void loadCalls();
      schedule(300);
    }
  });
  on('ws:call:ended', () => setTimeout(() => void loadCalls(), 1500));
  on('ws:connect', () => void loadCalls());
  window.addEventListener('verda:applock', () => schedule(0));
  // leaving the app: the widget should show the latest state right away
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && timer) {
      clearTimeout(timer);
      void push();
    }
  });
  if (useApp.getState().phase === 'ready') void loadCalls();
  schedule(500);
}

/** "Widget hinzufügen" in the settings. */
export async function pinWidget(): Promise<'requested' | 'unsupported'> {
  const r = await VerdaWidget.pin().catch(() => ({ supported: false, requested: false }));
  return r.requested ? 'requested' : 'unsupported';
}
