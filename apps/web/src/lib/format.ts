import { useChats, useApp, useUi } from './store';
import type { LocalMessage, PublicProfile } from './types';
import { t } from '../i18n';

export const locale = () => (useUi.getState().lang === 'en' ? 'en-GB' : 'de-DE');

/** 1.284 / 12.900 (de) – full integer with grouping */
export function fmtNum(n: number | null | undefined): string {
  return Number(n ?? 0).toLocaleString(locale(), { maximumFractionDigits: 0 });
}

/** auto-compact for tiles and axis ticks: 1.284 · 12,9 Tsd. · 4,2 Mio. */
export function fmtCompact(n: number | null | undefined): string {
  const v = Number(n ?? 0);
  if (Math.abs(v) < 10_000) return fmtNum(v);
  return new Intl.NumberFormat(locale(), { notation: 'compact', maximumFractionDigits: 1 }).format(v);
}

export function fmtMoney(cents: number | null | undefined, currency = 'EUR'): string {
  try {
    return new Intl.NumberFormat(locale(), { style: 'currency', currency }).format(Number(cents ?? 0) / 100);
  } catch {
    return `${(Number(cents ?? 0) / 100).toFixed(2)} ${currency}`;
  }
}

export function fmtDate(ts: number | string | Date | null | undefined): string {
  if (!ts) return '–';
  return new Date(ts).toLocaleDateString(locale(), { day: '2-digit', month: '2-digit', year: 'numeric' });
}

export function fmtDateTime(ts: number | string | Date | null | undefined): string {
  if (!ts) return '–';
  return new Date(ts).toLocaleString(locale(), { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** 'YYYY-MM-DD' (date column) → local Date at midnight (no UTC shift) */
export function parseDay(day: string): Date {
  const [y, m, d] = day.slice(0, 10).split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function dayKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function profileName(p: PublicProfile | null | undefined, fallback = 'Unbekannt'): string {
  if (!p) return fallback;
  if (p.deleted) return 'Gelöschtes Konto';
  return p.contactName || p.displayName || (p.username ? `@${p.username}` : p.phone) || fallback;
}

export function senderName(userId: string): string {
  if (userId === useApp.getState().userId) return 'Du';
  return profileName(useChats.getState().profiles[userId], 'Unbekannt');
}

export function chatTitle(chatId: string): string {
  const c = useChats.getState().chats[chatId];
  if (!c) return '';
  if (c.type === 'self') return 'Notizen an mich';
  if (c.type === 'group') return c.name ?? 'Gruppe';
  return profileName(c.peer);
}

export function timeShort(ts: number | string | Date): string {
  return new Date(ts).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
}

export function dayLabel(ts: number): string {
  const d = new Date(ts);
  const today = new Date();
  const y = new Date();
  y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return t('heute').replace(/^./, (c) => c.toUpperCase());
  if (d.toDateString() === y.toDateString()) return t('gestern').replace(/^./, (c) => c.toUpperCase());
  const diff = (today.getTime() - d.getTime()) / 86400_000;
  if (diff < 7) return d.toLocaleDateString(locale(), { weekday: 'long' });
  return d.toLocaleDateString(locale(), { day: '2-digit', month: 'long', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
}

export function listTime(ts: number | string | null | undefined): string {
  if (!ts) return '';
  const d = new Date(ts);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return timeShort(d);
  const y = new Date();
  y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return t('gestern').replace(/^./, (c) => c.toUpperCase());
  if ((now.getTime() - d.getTime()) / 86400_000 < 7) return d.toLocaleDateString(locale(), { weekday: 'short' });
  return d.toLocaleDateString(locale(), { day: '2-digit', month: '2-digit', year: '2-digit' });
}

export function lastSeenText(p: { online?: boolean | null; lastSeenAt?: string | null } | undefined): string {
  if (!p) return '';
  if (p.online) return t('online');
  if (!p.lastSeenAt) return '';
  const d = new Date(p.lastSeenAt);
  const now = new Date();
  const time = timeShort(d);
  if (d.toDateString() === now.toDateString()) return t('zuletzt online {time}', { time: `${t('heute')} ${time}` });
  const y = new Date();
  y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return t('zuletzt online {time}', { time: `${t('gestern')} ${time}` });
  return t('zuletzt online {time}', { time: `${d.toLocaleDateString(locale(), { day: '2-digit', month: '2-digit' })} ${time}` });
}

export function fileSize(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

export function duration(sec: number | undefined): string {
  if (!sec || !Number.isFinite(sec)) return '0:00';
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
}

export function systemText(sys: any, actorId?: string): string {
  const who = (id?: string) => (id ? senderName(id) : 'Jemand');
  const actor = who(actorId);
  switch (sys?.type) {
    case 'created':
      return `${actor} hat die Gruppe „${sys.name}“ erstellt`;
    case 'members_added':
      return sys.viaRequest
        ? `${actor} hat die Beitrittsanfrage von ${(sys.userIds ?? []).map(who).join(', ')} angenommen`
        : `${actor} hat ${(sys.userIds ?? []).map(who).join(', ')} hinzugefügt`;
    case 'member_removed':
      return `${actor} hat ${who(sys.userId)} entfernt`;
    case 'member_left':
      return `${who(sys.userId)} hat die Gruppe verlassen`;
    case 'member_joined':
      return `${who(sys.userId)} ist über den Einladungslink beigetreten`;
    case 'admin_promoted':
      return `${who(sys.userId)} ist jetzt Admin`;
    case 'admin_demoted':
      return `${who(sys.userId)} ist kein Admin mehr`;
    case 'name_changed':
      return `${actor} hat den Gruppennamen in „${sys.name}“ geändert`;
    case 'description_changed':
      return `${actor} hat die Gruppenbeschreibung geändert`;
    case 'avatar_changed':
      return `${actor} hat das Gruppenbild geändert`;
    case 'disappearing_changed':
      return sys.seconds ? `${actor} hat selbstlöschende Nachrichten aktiviert (${disappearingLabel(sys.seconds)})` : `${actor} hat selbstlöschende Nachrichten deaktiviert`;
    case 'settings_changed': {
      const s = sys.settings ?? {};
      if (s.onlyAdminsSend !== undefined) return s.onlyAdminsSend ? `${actor} hat eingestellt, dass nur Admins Nachrichten senden können` : `${actor} hat eingestellt, dass alle Mitglieder Nachrichten senden können`;
      if (s.onlyAdminsEditInfo !== undefined) return s.onlyAdminsEditInfo ? `${actor} hat eingestellt, dass nur Admins die Gruppeninfo bearbeiten können` : `${actor} hat eingestellt, dass alle die Gruppeninfo bearbeiten können`;
      if (s.approveNewMembers !== undefined) return s.approveNewMembers ? `${actor} hat die Genehmigung neuer Mitglieder aktiviert` : `${actor} hat die Genehmigung neuer Mitglieder deaktiviert`;
      return `${actor} hat die Gruppeneinstellungen geändert`;
    }
    case 'call':
      return sys.missed ? `Verpasster ${sys.media === 'video' ? 'Videoanruf' : 'Sprachanruf'}` : `${sys.media === 'video' ? 'Videoanruf' : 'Sprachanruf'}${sys.duration ? ` · ${duration(sys.duration)}` : ''}`;
    case 'community_linked':
      return `Diese Gruppe wurde der Community „${sys.communityName ?? ''}“ hinzugefügt`;
    case 'community_unlinked':
      return `Diese Gruppe wurde aus der Community entfernt`;
    default:
      return sys?.text ?? '';
  }
}

export function disappearingLabel(sec: number): string {
  if (!sec) return 'Aus';
  if (sec % 86400 === 0) return sec === 86400 ? '24 Stunden' : `${sec / 86400} Tage`;
  if (sec % 3600 === 0) return `${sec / 3600} Std.`;
  return `${Math.round(sec / 60)} Min.`;
}

/** Mentions are stored as @[userId] tokens inside the (encrypted) text and resolved locally. */
export const MENTION_RE = /@\[([0-9a-f-]{36})\]/g;
export function mentionName(id: string): string {
  const { userId, me } = useApp.getState();
  return id === userId ? (me?.displayName ?? t('Du')) : senderName(id);
}
export function mentionText(text: string | undefined | null): string {
  if (!text) return '';
  return text.replace(MENTION_RE, (_, id: string) => `@${mentionName(id)}`);
}

/** one-line text for an order message (chat list preview, search, copy) */
export function orderSummary(sys: { type?: string; number?: number; totalCents?: number; currency?: string; text?: string } | undefined): string {
  if (!sys) return 'Bestellung';
  if (sys.type === 'order') return `Bestellung #${sys.number ?? ''} · ${fmtMoney(sys.totalCents ?? 0, sys.currency ?? 'EUR')}`;
  return `${sys.text ?? 'Bestellung aktualisiert'} · #${sys.number ?? ''}`;
}

export function previewText(m: LocalMessage | undefined): string {
  if (!m) return '';
  if (m.deletedForEveryone || m.type === 'deleted') return m.senderId === useApp.getState().userId ? t('Du hast diese Nachricht gelöscht.') : t('Diese Nachricht wurde gelöscht.');
  if (m.type === 'undecryptable') return t('Warte auf diese Nachricht. Das kann etwas dauern.');
  if (m.type === 'system') return systemText(m.system, m.senderId);
  if (m.type === 'notice') return m.notice?.text ?? '';
  if (m.viewOnce) return m.type === 'video' ? '🎥 Video (Einmalansicht)' : m.type === 'voice' ? '🎤 Sprachnachricht (Einmal abspielen)' : '📷 Foto (Einmalansicht)';
  const cap = m.caption ? ` ${mentionText(m.caption)}` : '';
  switch (m.type) {
    case 'image':
      return `📷${cap || ` ${t('Foto')}`}`;
    case 'video':
      return `🎥${cap || ` ${t('Video')}`}`;
    case 'voice':
      return `🎤 ${t('Sprachnachricht')} (${duration(m.media?.duration)})`;
    case 'videonote':
      return `📹 ${t('Videonachricht')}`;
    case 'audio':
      return `🎵 ${m.media?.name ?? t('Audio')}`;
    case 'file':
      return `📄 ${m.media?.name ?? t('Dokument')}`;
    case 'sticker':
      return `💟 ${t('Sticker')}`;
    case 'gif':
      return `${t('GIF')}${cap}`;
    case 'contact':
      return `👤 ${m.contact?.name ?? t('Kontakt')}`;
    case 'location':
      return m.location?.liveUntil ? `📍 ${t('Live-Standort')}` : `📍 ${m.location?.name ?? t('Standort')}`;
    case 'poll':
      return `📊 ${m.poll?.question ?? t('Umfrage')}`;
    case 'event':
      return `📅 ${m.event?.title ?? t('Veranstaltung')}`;
    case 'order':
      return `🛍️ ${orderSummary(m.system)}`;
    default:
      return mentionText(m.text);
  }
}

export function initials(name: string): string {
  const parts = name.replace(/[^\p{L}\p{N}\s]/gu, '').trim().split(/\s+/);
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase() || '?';
}

/** deterministic accent colour per id (for avatars / sender names in groups) */
export function colorFor(id: string): string {
  const palette = ['#0f8f5f', '#d97706', '#2563eb', '#db2777', '#7c3aed', '#059669', '#dc2626', '#0891b2', '#65a30d', '#c2410c', '#4f46e5', '#be185d'];
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return palette[h % palette.length];
}

export const URL_RE = /\bhttps?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]]/gi;

export function firstUrl(text: string | undefined): string | null {
  if (!text) return null;
  const m = text.match(URL_RE);
  return m ? m[0] : null;
}
