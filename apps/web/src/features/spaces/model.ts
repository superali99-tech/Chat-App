import { useCallback, useEffect, useState } from 'react';
import { api, errorText } from '../../lib/api';
import { on } from '../../lib/bus';
import { notificationSettings } from '../../lib/notify';
import { playMessageTone } from '../../lib/sound';
import { toast } from '../../lib/store';

export type Role = 'owner' | 'admin' | 'moderator' | 'member';
export type ChannelKind = 'text' | 'announcement' | 'forum' | 'voice';
export type Color = 'mint' | 'violet' | 'amber' | 'blue' | 'rose';
export type NotificationMode = 'all' | 'mentions' | 'muted';

export const roles: Record<Role, string> = { owner: 'Eigentümer', admin: 'Admin', moderator: 'Moderation', member: 'Mitglied' };
export const rolePower: Record<Role, number> = { owner: 3, admin: 2, moderator: 1, member: 0 };
export const colors: Record<Color, string> = { mint: 'Minze', violet: 'Violett', amber: 'Bernstein', blue: 'Blau', rose: 'Rosé' };

export interface SpaceSummary {
  id: string;
  name: string;
  description: string;
  color: Color;
  discoverable: boolean;
  role: Role | null;
  memberCount: number;
  unread: number;
}
export interface Channel {
  id: string;
  name: string;
  topic: string;
  category: string;
  kind: ChannelKind;
  staffOnly: boolean;
  position: number;
  unread: boolean;
  voice: string[];
}
export interface Member {
  id: string;
  role: Role;
  name: string;
  username: string | null;
  avatar: string | null;
  online: boolean;
}
export interface Space extends SpaceSummary {
  role: Role;
  notifications: NotificationMode;
  inviteCode: string | null;
  filteredWords: string[];
  bans: { id: string; name: string }[];
  channels: Channel[];
  members: Member[];
}
export interface Attachment {
  id: string;
  name: string;
  size: number;
}
export interface Message {
  id: string;
  seq: string;
  channelId: string;
  authorId: string | null;
  author: string;
  avatar: string | null;
  parentId: string | null;
  body: string;
  createdAt: string;
  editedAt: string | null;
  pinnedAt: string | null;
  deleted: boolean;
  replies: number;
  reply: { id: string; author?: string; body: string | null } | null;
  reactions: { emoji: string; count: number; mine: boolean }[];
  poll: { label: string; count: number; mine: boolean }[] | null;
  attachment: Attachment | null;
}
export interface MessagePage {
  messages: Message[];
  next: string | null;
}
export interface Entry {
  id: string;
  mentioned: boolean;
  readAt: string | null;
  createdAt: string;
  spaceId: string;
  spaceName: string;
  channelId: string;
  channelName: string;
  messageId: string;
  threadId: string | null;
  preview: string;
  author: string;
}

export const spacePath = (spaceId: string, channelId?: string) => `/server/${spaceId}${channelId ? '/' + channelId : ''}`;
export const channelApi = (channelId: string) => `/space-channels/${channelId}`;
export const messageApi = (channelId: string, messageId: string) => `${channelApi(channelId)}/messages/${messageId}`;
export function messagePath(spaceId: string, message: Pick<Message, 'id' | 'channelId' | 'parentId'>) {
  const params = new URLSearchParams({ message: message.id });
  if (message.parentId) params.set('thread', message.parentId);
  return `${spacePath(spaceId, message.channelId)}?${params}`;
}

export function useSpaceResource<T>(url: string | null) {
  const [state, set] = useState<{ url: string; value?: T; error?: string }>();
  const [version, bump] = useState(0);
  const refresh = useCallback(() => bump((revision) => revision + 1), []);
  const update = useCallback((fn: (value: T) => T) => {
    set((previous) => previous?.url === url && previous.value !== undefined ? { ...previous, value: fn(previous.value) } : previous);
  }, [url]);
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    api<T>(url, { signal: controller.signal }).then((value) => {
      if (!controller.signal.aborted) set({ url, value });
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) set((previous) => ({ url, error: errorText(error), value: previous?.url === url ? previous.value : undefined }));
    });
    return () => controller.abort();
  }, [url, version]);
  return { value: state?.url === url ? state.value : undefined, error: state?.url === url ? state.error : undefined, busy: !!url && state?.url !== url, refresh, update };
}

export function wireSpaceNotices() {
  return on('ws:space:notification', ({ url, mentioned }: { url: string; mentioned: boolean }) => {
    if (document.visibilityState !== 'visible' || !document.hasFocus() || window.location.pathname === url.split('?')[0]) return;
    const settings = notificationSettings();
    if (!settings.groups) return;
    if (settings.sound) playMessageTone('chime');
    toast(mentioned ? 'Du wurdest auf einem Server erwähnt.' : 'Neue Servernachricht');
  });
}
