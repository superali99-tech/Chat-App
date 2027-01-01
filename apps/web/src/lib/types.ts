/* Shared client types (server responses + local message model). */

export interface PublicProfile {
  id: string;
  displayName: string | null;
  username: string | null;
  phone: string | null;
  about: string | null;
  avatarUrl: string | null;
  avatarThumbUrl: string | null;
  lastSeenAt: string | null;
  isBusiness: boolean;
  verified: boolean;
  /** has Verda Plus: a small crown next to the name */
  plus?: boolean;
  /** the symbol they chose instead of the crown (see PLUS_BADGES) */
  plusBadge?: string | null;
  contactName: string | null;
  isContact: boolean;
  blocked: boolean;
  deleted: boolean;
  online?: boolean;
  commonGroups?: { id: string; name: string; avatarUrl: string | null }[];
  business?: any;
}

export interface ChatMe {
  role: 'owner' | 'admin' | 'member';
  lastReadSeq: number;
  clearedSeq: number;
  hiddenBeforeSeq: number;
  mutedUntil: string | null;
  archived: boolean;
  pinnedAt: string | null;
  locked: boolean;
  isFavorite: boolean;
  markedUnread: boolean;
  wallpaper: string | null;
  themeColor: string | null;
  notifySettings: Record<string, any>;
  left: boolean;
  joinedAt: string;
}

export interface ChatSummary {
  id: string;
  type: 'direct' | 'group' | 'self';
  name: string | null;
  description: string | null;
  avatarUrl: string | null;
  rules: string | null;
  communityId: string | null;
  communityName: string | null;
  isAnnouncement: boolean;
  settings: {
    onlyAdminsSend?: boolean;
    onlyAdminsEditInfo?: boolean;
    approveNewMembers?: boolean;
    mentionAll?: 'admins' | 'everyone';
    membersCanInvite?: boolean;
  };
  disappearingSeconds: number;
  lastSeq: number;
  lastMessageAt: string | null;
  lastMessage: { id: string; seq: number; senderId: string | null; at: string; kind: string; system: any; deleted: boolean } | null;
  createdAt: string;
  memberCount: number;
  peer: PublicProfile | null;
  me: ChatMe;
  unread: number;
  unreadMentions: number;
}

export interface ChatMember {
  userId: string;
  role: 'owner' | 'admin' | 'member';
  joinedAt: string;
  profile?: PublicProfile;
}

export interface ChatDetails extends ChatSummary {
  members: ChatMember[];
  inviteLink: string | null;
  pendingRequests: number;
}

export interface DeviceKeyInfo {
  userId: string;
  deviceId: string;
  identityKey: string;
  signingKey: string;
  identitySig: string;
  platform: string;
}

export interface Delivery {
  id: string;
  chatId: string;
  seq: number;
  senderId: string | null;
  senderDeviceId: string | null;
  kind: 'pairwise' | 'group' | 'system' | 'business';
  class: 'content' | 'control';
  ts: string;
  expiresAt: string | null;
  deleted: boolean;
  payload: string | null;
  envelope: { type: 1 | 2; body: string } | null;
  system: any;
}

export interface PlusState {
  active: boolean;
  until: string | null;
  /** trial | order (bought without a card) | stripe | admin | advent (days given away in December 2026) */
  source: string | null;
  cancelAtPeriodEnd: boolean;
  trialAvailable: boolean;
  /** what was bought (servers from 1.8 on) */
  plan?: 'month' | 'year' | null;
  /** when a subscription made now is charged for the first time; null: at once (only from /plus, servers from 1.8.1 on) */
  firstCharge?: string | null;
}

export interface Me {
  id: string;
  phone: string;
  username: string | null;
  displayName: string | null;
  about: string | null;
  avatarUrl: string | null;
  avatarThumbUrl: string | null;
  role: string;
  status: string;
  isBusiness: boolean;
  verified: boolean;
  locale: string | null;
  birthYear: number | null;
  isMinor: boolean;
  contactLink: string;
  createdAt: string;
  twoStep: { enabled: boolean; email: string | null };
  plus?: PlusState;
  privacy: {
    lastSeen: string;
    online: string;
    profilePhoto: string;
    about: string;
    statusAudience: string;
    groupsAdd: string;
    readReceipts: boolean;
    silenceUnknownCallers: boolean;
    protectIpInCalls: boolean;
    disappearingDefault: number;
    lists: Record<string, string[]>;
  };
  settings: Record<string, any>;
  restrictions: { aiDisabled: boolean; contactsOnly: boolean; channelsDisabled: boolean } | null;
}

/* ───────────── message model (stored locally, end-to-end encrypted in transit) ───────────── */

export interface MediaRef {
  id: string;
  key: string;
  sha256: string;
  mime: string;
  size: number;
  name?: string;
  width?: number;
  height?: number;
  duration?: number;
  /** tiny inline preview (data URL) */
  thumb?: string;
  waveform?: number[];
  /** sticker / gif flags */
  animated?: boolean;
}

export interface LinkPreview {
  url: string;
  title?: string | null;
  description?: string | null;
  siteName?: string | null;
  image?: string | null;
}

export interface PollContent {
  question: string;
  options: string[];
  multiple: boolean;
}

export interface EventContent {
  title: string;
  description?: string;
  start: string;
  end?: string;
  location?: string;
  callLink?: string;
  cancelled?: boolean;
}

export interface LocationContent {
  lat: number;
  lng: number;
  accuracy?: number;
  name?: string;
  address?: string;
  /** live location: shared until (ms) */
  liveUntil?: number;
}

export interface ContactContent {
  name: string;
  phones: string[];
  userId?: string;
}

export type MessageType =
  | 'text'
  | 'image'
  | 'video'
  | 'audio'
  | 'voice'
  | 'videonote'
  | 'file'
  | 'sticker'
  | 'gif'
  | 'contact'
  | 'location'
  | 'poll'
  | 'event'
  | 'system'
  | 'deleted'
  | 'undecryptable'
  | 'notice'
  /** order card posted by the server for Verda Business orders (data in `system`) */
  | 'order';

export interface Content {
  type: MessageType;
  text?: string;
  media?: MediaRef;
  /** several images/videos sent together share an album id */
  album?: string;
  caption?: string;
  replyTo?: { id: string; senderId: string; preview: string; type: MessageType };
  mentions?: string[];
  forwarded?: number;
  viewOnce?: boolean;
  poll?: PollContent;
  event?: EventContent;
  location?: LocationContent;
  contact?: ContactContent;
  linkPreview?: LinkPreview;
  gif?: { url: string; mp4?: string; width: number; height: number };
  transcript?: string;
  /** broadcast list id (shown to the sender only) */
  broadcast?: string;
  /** animation played when the message arrives (Verda Plus, see lib/effects.ts) */
  effect?: string;
}

export type MsgStatus = 'pending' | 'sent' | 'delivered' | 'read' | 'played' | 'failed';

export interface LocalMessage extends Content {
  id: string;
  chatId: string;
  seq?: number;
  senderId: string;
  senderDeviceId?: string;
  ts: number;
  status?: MsgStatus;
  error?: string;
  recipients?: number;
  deliveredTo?: string[];
  readBy?: string[];
  playedBy?: string[];
  reactions?: Record<string, { emoji: string; at: number }>;
  votes?: Record<string, number[]>;
  rsvps?: Record<string, 'yes' | 'no' | 'maybe'>;
  edited?: number;
  editHistory?: { text: string; at: number }[];
  starred?: boolean;
  starredAt?: number;
  pinned?: { until: number; by: string } | null;
  viewed?: boolean;
  expiresAt?: number | null;
  keep?: boolean;
  deletedForEveryone?: { by: string; at: number };
  system?: any;
  notice?: { kind: 'security_changed' | 'decrypt_failed' | 'info'; text: string; userId?: string };
  /** live location updates */
  live?: { lat: number; lng: number; at: number; stopped?: boolean };
  outgoingRetryCount?: number;
  /** the message's effect has been shown on this device */
  effectSeen?: boolean;
}

export type WireMessage =
  | { v: 1; t: 'content'; c: Content; at: number }
  | { v: 1; t: 'control'; c: Control; at: number }
  | { v: 1; t: 'skd'; chatId: string; skd: { keyId: number; iteration: number; chainKey: string; signPub: string } };

export type Control =
  | { type: 'reaction'; target: string; emoji: string | null }
  | { type: 'edit'; target: string; text: string }
  | { type: 'revoke'; target: string }
  | { type: 'vote'; target: string; options: number[] }
  | { type: 'rsvp'; target: string; answer: 'yes' | 'no' | 'maybe' }
  | { type: 'pin'; target: string; pinned: boolean; until?: number }
  | { type: 'keep'; target: string; keep: boolean }
  | { type: 'live'; target: string; lat: number; lng: number; stopped?: boolean }
  | { type: 'retry'; target: string; chatId: string }
  | { type: 'resend'; target: string; content: Content; ts: number; seq?: number; chatId: string; skd?: any }
  | { type: 'skreq'; chatId: string }
  | { type: 'sync'; op: 'star' | 'unstar' | 'delete_for_me'; targets: string[]; chatId: string }
  | { type: 'event_cancel'; target: string };
