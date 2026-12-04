import { api, ApiError, errorText } from './api';
import { useApp, useChats, toast } from './store';
import type { ChatSummary, ChatMe, LocalMessage } from './types';
import { allMessages, deleteMessages } from './db';
import { refreshPreview } from './messaging';
import { request } from './socket';
import { choiceDialog, confirmDialog } from '../components/ui';
import { chatTitle, previewText, senderName } from './format';
import { saveBlob } from './media';
import { updateAppBadge } from './notify';
import { hasPlus, openPlusUpsell, plusOffered } from './plus';

export async function setChatState(chatId: string, patch: Partial<Record<keyof ChatMe | 'pinned', unknown>>) {
  try {
    const c = await api<ChatSummary>(`/chats/${chatId}/state`, { method: 'PATCH', body: patch });
    useChats.getState().upsertChat({ ...(useChats.getState().chats[chatId] ?? {}), ...c });
    updateAppBadge();
    return c;
  } catch (e) {
    // more pinned chats come with Verda Plus
    if (e instanceof ApiError && e.code === 'pin_limit' && plusOffered() && !hasPlus()) openPlusUpsell('pins');
    else toast(errorText(e), 'error');
    throw e;
  }
}

export async function muteDialog(chat: ChatSummary) {
  const muted = chat.me.mutedUntil && Date.parse(chat.me.mutedUntil) > Date.now();
  if (muted) return setChatState(chat.id, { mutedUntil: null });
  const v = await choiceDialog('Benachrichtigungen stummschalten', [
    { value: '8h', label: '8 Stunden' },
    { value: '1w', label: '1 Woche' },
    { value: 'always', label: 'Immer' },
  ], 'Andere Mitglieder sehen nicht, dass du den Chat stummgeschaltet hast. Du wirst weiterhin benachrichtigt, wenn du erwähnt wirst.');
  if (!v) return;
  const until = v === '8h' ? Date.now() + 8 * 3600_000 : v === '1w' ? Date.now() + 7 * 86400_000 : Date.parse('2999-12-31T00:00:00Z');
  return setChatState(chat.id, { mutedUntil: new Date(until).toISOString() });
}

export function markChatRead(chatId: string) {
  const c = useChats.getState().chats[chatId];
  if (!c) return;
  if (c.unread || c.me.markedUnread || c.unreadMentions) {
    useChats.getState().patchChat(chatId, { unread: 0, unreadMentions: 0, me: { ...c.me, markedUnread: false, lastReadSeq: c.lastSeq } });
    updateAppBadge();
  }
  if (c.lastSeq > c.me.lastReadSeq || c.me.markedUnread) request('msg:read', { chatId, seq: c.lastSeq }).catch(() => {});
}

export async function markChatUnread(chat: ChatSummary) {
  if (chat.unread || chat.me.markedUnread) {
    markChatRead(chat.id);
    if (chat.me.markedUnread) await setChatState(chat.id, { markedUnread: false });
  } else await setChatState(chat.id, { markedUnread: true });
}

export async function clearChat(chat: ChatSummary) {
  const ok = await confirmDialog(`„${chatTitle(chat.id)}“ leeren?`, 'Alle Nachrichten werden auf deinen Geräten gelöscht.', { confirmLabel: 'Chat leeren', danger: true, checkbox: 'Markierte Nachrichten behalten' });
  if (!ok) return false;
  await api(`/chats/${chat.id}/clear`, { body: { keepStarred: ok.checked } });
  const list = await allMessages(chat.id);
  await deleteMessages(list.filter((m) => !(ok.checked && m.starred)).map((m) => m.id));
  await refreshPreview(chat.id);
  return true;
}

export async function deleteChat(chat: ChatSummary) {
  const group = chat.type === 'group';
  const ok = await confirmDialog(
    group ? `Gruppe „${chat.name}“ ${chat.me.left ? 'löschen' : 'verlassen und löschen'}?` : `Chat mit ${chatTitle(chat.id)} löschen?`,
    group ? 'Du erhältst keine Nachrichten mehr aus dieser Gruppe. Der Verlauf wird auf deinen Geräten gelöscht.' : 'Der Chatverlauf wird auf deinen Geräten gelöscht.',
    { confirmLabel: 'Löschen', danger: true },
  );
  if (!ok) return false;
  if (group && !chat.me.left) await api(`/chats/${chat.id}/leave`, { method: 'POST' });
  await api(`/chats/${chat.id}`, { method: 'DELETE' });
  const list = await allMessages(chat.id);
  await deleteMessages(list.map((m) => m.id));
  useChats.getState().removeChat(chat.id);
  return true;
}

export async function leaveGroup(chat: ChatSummary) {
  const ok = await confirmDialog(`Gruppe „${chat.name}“ verlassen?`, 'Nur Gruppenadmins werden benachrichtigt, dass du die Gruppe verlassen hast.', { confirmLabel: 'Verlassen', danger: true });
  if (!ok) return false;
  await api(`/chats/${chat.id}/leave`, { method: 'POST' });
  return true;
}

/** Export as text file (like "Chat exportieren"); media are referenced by file name. */
export async function exportChat(chat: ChatSummary) {
  const list = await allMessages(chat.id);
  const lines = list
    .filter((m) => m.type !== 'notice')
    .map((m) => {
      const d = new Date(m.ts);
      const ts = `${d.toLocaleDateString('de-DE')}, ${d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}`;
      if (m.type === 'system') return `${ts} - ${previewText(m)}`;
      const body = m.type === 'text' ? m.text : `${previewText(m)}${m.media?.name ? ` (${m.media.name})` : ''}`;
      return `${ts} - ${senderName(m.senderId)}: ${body ?? ''}`;
    });
  const header = `Chatverlauf „${chatTitle(chat.id)}“ – exportiert am ${new Date().toLocaleString('de-DE')}\nNachrichten und Anrufe sind Ende-zu-Ende-verschlüsselt.\n\n`;
  saveBlob(new Blob([header + lines.join('\n')], { type: 'text/plain;charset=utf-8' }), `Verda-Chat ${chatTitle(chat.id).replace(/[\\/:*?"<>|]/g, '')}.txt`);
}

export async function openDirectChat(userId: string): Promise<string | null> {
  try {
    const c = await api<ChatSummary>('/chats/direct', { body: { userId } });
    useChats.getState().upsertChat(c);
    return c.id;
  } catch (e) {
    toast(errorText(e), 'error');
    return null;
  }
}

export async function openSelfChat(): Promise<string> {
  const c = await api<ChatSummary>('/chats/self', { method: 'POST' });
  useChats.getState().upsertChat(c);
  return c.id;
}

export async function blockUser(userId: string, block: boolean) {
  if (block) {
    const ok = await confirmDialog(`${senderName(userId)} blockieren?`, 'Blockierte Kontakte können dich nicht mehr anrufen oder dir Nachrichten senden. Sie werden nicht darüber benachrichtigt.', { confirmLabel: 'Blockieren', danger: true });
    if (!ok) return false;
    await api(`/blocks/${userId}`, { method: 'POST' });
  } else await api(`/blocks/${userId}`, { method: 'DELETE' });
  const profiles = useChats.getState().profiles;
  if (profiles[userId]) useChats.getState().setProfiles([{ ...profiles[userId], blocked: block }]);
  for (const c of Object.values(useChats.getState().chats)) if (c.peer?.id === userId) useChats.getState().patchChat(c.id, { peer: { ...c.peer, blocked: block } });
  toast(block ? 'Blockiert' : 'Blockierung aufgehoben', 'success');
  return true;
}

const REASONS = [
  { value: 'spam', label: 'Spam' },
  { value: 'scam', label: 'Betrug / Phishing' },
  { value: 'harassment', label: 'Belästigung oder Mobbing' },
  { value: 'hate', label: 'Hassrede' },
  { value: 'violence', label: 'Gewalt oder Drohungen' },
  { value: 'sexual', label: 'Sexuelle Inhalte' },
  { value: 'child_safety', label: 'Gefährdung von Kindern' },
  { value: 'impersonation', label: 'Identitätsdiebstahl' },
  { value: 'illegal', label: 'Illegale Inhalte' },
  { value: 'other', label: 'Sonstiges' },
];

/**
 * Reports: by default only metadata is sent. The reporter may voluntarily forward the last 5 messages
 * (decrypted on this device) – the only way message content ever reaches moderators.
 */
export async function report(targetType: string, targetId: string, opts: { chatId?: string; block?: boolean; leave?: boolean; evidence?: LocalMessage[] } = {}) {
  const reason = await choiceDialog('Melden – Grund auswählen', REASONS);
  if (!reason) return false;
  let evidence: { senderId?: string; text?: string; type?: string; at?: string }[] = [];
  const candidates = opts.evidence ?? (opts.chatId ? (await allMessages(opts.chatId)).filter((m) => m.senderId !== useApp.getState().userId && m.type !== 'system' && m.type !== 'notice').slice(-5) : []);
  if (candidates.length) {
    const share = await confirmDialog(
      'Letzte Nachrichten mitsenden?',
      `Deine Chats sind Ende-zu-Ende-verschlüsselt – Verda kann sie nicht lesen. Wenn du zustimmst, werden die letzten ${candidates.length} Nachrichten dieser Person von deinem Gerät an die Moderation weitergeleitet.`,
      { confirmLabel: 'Mitsenden' },
    );
    if (share) evidence = candidates.map((m) => ({ senderId: m.senderId, text: previewText(m).slice(0, 4000), type: m.type, at: new Date(m.ts).toISOString() }));
  }
  const extra = targetType === 'user' ? await confirmDialog('Auch blockieren?', undefined, { confirmLabel: 'Blockieren', danger: true }) : targetType === 'group' ? await confirmDialog('Gruppe auch verlassen?', undefined, { confirmLabel: 'Verlassen', danger: true }) : false;
  await api('/reports', { body: { targetType, targetId, reason, evidence, block: targetType === 'user' && !!extra, leave: targetType === 'group' && !!extra } });
  toast('Danke! Die Meldung wurde übermittelt.', 'success');
  return true;
}
