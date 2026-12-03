import type { LocalMessage } from './types';
import { toast, useApp, useChats } from './store';
import { playMessageTone, type ToneName } from './sound';
import { previewText, senderName } from './format';
import { emit } from './bus';

export interface NotificationSettings {
  messages: boolean;
  groups: boolean;
  preview: boolean;
  sound: boolean;
  tone: ToneName;
  groupTone: ToneName;
  vibrate: boolean;
  reactions: boolean;
  calls: boolean;
  status: boolean;
}

export const defaultNotificationSettings: NotificationSettings = {
  messages: true,
  groups: true,
  preview: true,
  sound: true,
  tone: 'verda',
  groupTone: 'chime',
  vibrate: true,
  reactions: true,
  calls: true,
  status: true,
};

export function notificationSettings(): NotificationSettings {
  return { ...defaultNotificationSettings, ...(useApp.getState().me?.settings?.notifications ?? {}) };
}

function isMuted(chatId: string, m: LocalMessage) {
  const chat = useChats.getState().chats[chatId];
  if (!chat) return false;
  const mutedUntil = chat.me.mutedUntil ? Date.parse(chat.me.mutedUntil) : 0;
  const me = useApp.getState().userId;
  if (mutedUntil > Date.now()) return !(me && m.mentions?.includes(me));
  return false;
}

export function notifyIncoming(m: LocalMessage) {
  const s = notificationSettings();
  const chat = useChats.getState().chats[m.chatId];
  if (!chat) return;
  if (isMuted(m.chatId, m)) return;
  if (chat.type === 'group' ? !s.groups : !s.messages) return;
  const visible = document.visibilityState === 'visible' && document.hasFocus();
  const open = useChats.getState().activeChatId === m.chatId;
  if (visible && open) return;
  const custom = chat.me.notifySettings?.tone as ToneName | undefined;
  if (s.sound) playMessageTone(custom ?? (chat.type === 'group' ? s.groupTone : s.tone));
  if (s.vibrate && navigator.vibrate) navigator.vibrate(chat.me.notifySettings?.vibrate === false ? 0 : [80, 60, 80]);
  if (visible) {
    emit('inapp-notification', { chatId: m.chatId, messageId: m.id });
    return;
  }
  showSystemNotification(m);
}

async function showSystemNotification(m: LocalMessage) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const s = notificationSettings();
  const chat = useChats.getState().chats[m.chatId];
  const title = chat?.type === 'group' ? chat.name ?? 'Gruppe' : senderName(m.senderId);
  const body = s.preview ? (chat?.type === 'group' ? `${senderName(m.senderId)}: ${previewText(m)}` : previewText(m)) : 'Neue Nachricht';
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    const opts: NotificationOptions = { body, tag: m.chatId, icon: '/icons/icon-192.png', badge: '/icons/badge-96.png', data: { url: `/chats/${m.chatId}` } };
    if (reg) await reg.showNotification(title, opts);
    else new Notification(title, opts);
  } catch {
    /* ignore */
  }
}

export function updateAppBadge() {
  const total = Object.values(useChats.getState().chats).reduce((n, c) => n + (c.me.mutedUntil && Date.parse(c.me.mutedUntil) > Date.now() ? 0 : c.unread || (c.me.markedUnread ? 1 : 0)), 0);
  const nav = navigator as any;
  if (nav.setAppBadge) (total ? nav.setAppBadge(total) : nav.clearAppBadge?.())?.catch?.(() => {});
  (window as any).verdaDesktop?.setBadge?.(total);
  document.title = total ? `(${total}) Verda` : 'Verda';
}

/** Someone reacted to one of my messages. */
export function notifyReaction(d: { chatId: string; messageId: string; userId: string; emoji: string }) {
  const s = notificationSettings();
  if (!s.reactions || isMutedChat(d.chatId)) return;
  const chat = useChats.getState().chats[d.chatId];
  const text = `${senderName(d.userId)} hat mit ${d.emoji} reagiert`;
  const visible = document.visibilityState === 'visible' && document.hasFocus();
  if (visible) {
    if (useChats.getState().activeChatId !== d.chatId) toast(text);
    return;
  }
  void systemNotify(chat?.type === 'group' ? (chat.name ?? 'Gruppe') : senderName(d.userId), text, `reaction-${d.messageId}`, `/chats/${d.chatId}?m=${d.messageId}`);
}

/** Someone liked my status. */
export function notifyStatusLike(d: { userId: string }) {
  if (!notificationSettings().status) return;
  const text = `${senderName(d.userId)} gefällt dein Status`;
  if (document.visibilityState === 'visible') toast(text);
  else void systemNotify('Status', text, `status-like-${d.userId}`, '/status');
}

function isMutedChat(chatId: string) {
  const chat = useChats.getState().chats[chatId];
  return !!(chat?.me.mutedUntil && Date.parse(chat.me.mutedUntil) > Date.now());
}

async function systemNotify(title: string, body: string, tag: string, url: string) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    const opts: NotificationOptions = { body, tag, icon: '/icons/icon-192.png', badge: '/icons/badge-96.png', data: { url } };
    if (reg) await reg.showNotification(title, opts);
    else new Notification(title, opts);
  } catch {
    /* ignore */
  }
}
