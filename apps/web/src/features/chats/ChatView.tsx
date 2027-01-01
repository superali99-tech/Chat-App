import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowDown,
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Copy,
  Forward,
  Lock,
  MoreVertical,
  Phone,
  Pin,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Star,
  Timer,
  Trash2,
  Video,
  X,
  Ban,
  Flag,
  UserPlus,
  ShoppingBag,
} from 'lucide-react';
import { Avatar, EmptyState, Menu, Modal, Spinner, choiceDialog, confirmDialog, type MenuItem } from '../../components/ui';
import { EmojiPicker } from '../../components/EmojiPicker';
import { PLUS_WALLPAPERS, useQuickReactions } from '../../lib/plus';
import { playEffect } from '../../lib/effects';
import { MediaViewer } from '../../components/MediaViewer';
import { allMessages, getMessage, loadMessages, searchMessages, updateMessage } from '../../lib/db';
import { emit, on } from '../../lib/bus';
import { fetchChat, markViewed, react, refreshReceipts, resendFailed, setStarred } from '../../lib/messaging';
import { retryUpload } from '../../lib/media';
import { request } from '../../lib/socket';
import { useApp, useChats, useLive, toast } from '../../lib/store';
import { chatTitle, dayLabel, disappearingLabel, lastSeenText, previewText, senderName, systemText } from '../../lib/format';
import { blockUser, clearChat, deleteChat, exportChat, leaveGroup, markChatRead, muteDialog, report, setChatState } from '../../lib/chatActions';
import { aiAssist, aiInChatsAllowed } from '../../lib/ai';
import { softly } from '../../lib/motion';
import { api, errorText } from '../../lib/api';
import { MessageBubble, type BubbleHandlers } from './MessageBubble';
import Composer from './Composer';
import { ForwardModal, MessageInfoModal, PollVotesModal, ReactionsModal, deleteDialog, messageMenu, textOf } from './messageActions';
import { lockedAccessGranted, requestLockedAccess } from './lockedChats';
import ChatInfo, { UserProfileModal, disappearingDialog } from './ChatInfo';
import { AddContactModal } from './NewChat';
import { startCall } from '../calls/CallLayer';
import type { ChatSummary, LocalMessage } from '../../lib/types';
import { CatalogModal } from '../business/shop';
import { useFeature } from '../../lib/features';
import { PlusCrown } from '../plus/Plus';

function upsertSorted(list: LocalMessage[], m: LocalMessage) {
  const rest = list.filter((x) => x.id !== m.id);
  let i = rest.length;
  while (i > 0 && rest[i - 1].ts > m.ts) i--;
  rest.splice(i, 0, m);
  return rest;
}

const isMediaMsg = (m: LocalMessage) => !m.viewOnce && !m.deletedForEveryone && (((m.type === 'image' || m.type === 'video') && !!m.media) || (m.type === 'gif' && !!(m.media || m.gif)));

function wallpaperStyle(w: string | null | undefined, key: string, plus: boolean): React.CSSProperties | undefined {
  if (!w) return undefined;
  if (w.startsWith('plus:')) {
    const p = plus ? PLUS_WALLPAPERS.find((x) => x.id === w) : undefined;
    return p && { background: p.background, opacity: 1 };
  }
  if (w === 'local') {
    const d = localStorage.getItem(`verda.wp.${key}`);
    return d ? { backgroundImage: `url(${d})`, opacity: 1 } : undefined;
  }
  if (w.startsWith('data:image/') || w.startsWith('blob:')) return { backgroundImage: `url(${w})`, opacity: 1 };
  if (/^(#|rgb|hsl|linear-gradient|radial-gradient)/.test(w)) return { background: w, opacity: 1 };
  return undefined;
}

export default function ChatView() {
  const { chatId = '' } = useParams();
  const chat = useChats((s) => s.chats[chatId]);
  const [missing, setMissing] = useState(false);
  const [unlocked, setUnlocked] = useState(false);
  useEffect(() => {
    setMissing(false);
    setUnlocked(lockedAccessGranted());
    if (!useChats.getState().chats[chatId])
      void fetchChat(chatId)
        .then((c) => !c && setMissing(true))
        .catch(() => setMissing(true));
  }, [chatId]);
  if (!chat)
    return missing ? (
      <EmptyState title="Chat nicht gefunden" text="Dieser Chat existiert nicht oder du bist kein Mitglied mehr." />
    ) : (
      <div className="center" style={{ flex: 1 }}>
        <Spinner late />
      </div>
    );
  if (chat.me.locked && !unlocked)
    return (
      <EmptyState
        icon={<Lock size={40} />}
        title="Gesperrter Chat"
        text="Entsperre den Chat mit deiner App-Sperre."
        action={
          <button className="btn" onClick={async () => setUnlocked(await requestLockedAccess())}>
            Entsperren
          </button>
        }
      />
    );
  return <ChatScreen key={chatId} chat={chat} />;
}

function ChatScreen({ chat }: { chat: ChatSummary }) {
  const quickReactions = useQuickReactions();
  const chatId = chat.id;
  const nav = useNavigate();
  const myId = useApp((s) => s.userId)!;
  const me = useApp((s) => s.me);
  const aiOn = useApp((s) => aiInChatsAllowed(s));
  const typingMap = useLive((s) => s.typing[chatId]);
  const presence = useLive((s) => (chat.peer ? s.presence[chat.peer.id] : undefined));
  const details = useChats((s) => s.details[chatId]);
  const [msgs, setMsgs] = useState<LocalMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [hasMore, setHasMore] = useState(false);
  const [replyTo, setReplyTo] = useState<LocalMessage | null>(null);
  const [editing, setEditing] = useState<LocalMessage | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [menu, setMenu] = useState<{ x: number; y: number; m: LocalMessage } | null>(null);
  const [fullPicker, setFullPicker] = useState<LocalMessage | null>(null);
  const [headerMenu, setHeaderMenu] = useState<{ x: number; y: number } | null>(null);
  const [info, setInfo] = useState<LocalMessage | null>(null);
  const [forward, setForward] = useState<LocalMessage[] | null>(null);
  const [reactionsOf, setReactionsOf] = useState<LocalMessage | null>(null);
  const [votesOf, setVotesOf] = useState<LocalMessage | null>(null);
  const [viewer, setViewer] = useState<{ id: string; once?: boolean } | null>(null);
  const [panel, setPanel] = useState<null | { section?: string }>(null);
  const showPanel = (p: typeof panel) => softly(p ? 'forward' : 'back', () => setPanel(p));
  const [profileOf, setProfileOf] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQ, setSearchQ] = useState('');
  const [results, setResults] = useState<LocalMessage[]>([]);
  const [resultIdx, setResultIdx] = useState(0);
  const [translated, setTranslated] = useState<Record<string, string>>({});
  const [summary, setSummary] = useState<string | null>(null);
  const [atBottom, setAtBottom] = useState(true);
  const [newBelow, setNewBelow] = useState(0);
  const [dropFiles, setDropFiles] = useState<File[] | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [pinned, setPinned] = useState<LocalMessage[]>([]);
  const [pinIdx, setPinIdx] = useState(0);
  const [addContact, setAddContact] = useState(false);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const groupCalls = useFeature('group_calls');
  const scroller = useRef<HTMLDivElement>(null);
  const atBottomRef = useRef(true);
  const msgsRef = useRef<LocalMessage[]>([]);
  msgsRef.current = msgs;
  const anchor = useRef<{ height: number; top: number } | null>(null);
  const stickBottom = useRef(true);
  const loadingOlder = useRef(false);
  const unreadAnchor = useRef<number | null>(chat.unread > 0 ? chat.me.lastReadSeq : null);
  const initialScrollDone = useRef(false);
  const pinnedRef = useRef(pinned);
  pinnedRef.current = pinned;

  /* ── load ── */
  const reload = useCallback(async () => {
    const list = await loadMessages(chatId, 60);
    setMsgs(list);
    setHasMore(list.length >= 60);
    setLoading(false);
    void refreshReceipts(chatId, list);
    // an effect that arrived while the chat was closed plays now (the newest one, if there are several)
    const fresh = list.filter((m) => m.effect && !m.effectSeen && m.senderId !== myId);
    if (fresh.length) setTimeout(() => showEffect(fresh[fresh.length - 1]), 450);
    for (const m of fresh.slice(0, -1)) void updateMessage(m.id, (x) => ({ ...x, effectSeen: true }));
  }, [chatId]);

  const showEffect = (m: LocalMessage) => {
    if (useChats.getState().activeChatId !== m.chatId) return;
    playEffect(m.effect);
    void updateMessage(m.id, (x) => ({ ...x, effectSeen: true }));
  };

  const loadPinned = useCallback(async () => {
    const all = await allMessages(chatId);
    setPinned(all.filter((m) => m.pinned && m.pinned.until > Date.now() && !m.deletedForEveryone).sort((a, b) => b.ts - a.ts));
  }, [chatId]);

  useEffect(() => {
    useChats.setState({ activeChatId: chatId });
    void reload();
    void loadPinned();
    if (chat.type === 'group' || chat.type === 'direct') api(`/chats/${chatId}`).then((d) => useChats.getState().setDetails(d)).catch(() => {});
    return () => {
      if (useChats.getState().activeChatId === chatId) useChats.setState({ activeChatId: null });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatId]);

  useEffect(() => {
    const offs = [
      on('message', (m: LocalMessage) => {
        if (m.chatId !== chatId) return;
        const known = msgsRef.current.some((x) => x.id === m.id);
        stickBottom.current = atBottomRef.current || (m.senderId === myId && !known);
        setMsgs((prev) => upsertSorted(prev, m));
        if (!known && m.effect && !m.effectSeen && !m.deletedForEveryone && document.visibilityState === 'visible') showEffect(m);
        if (!known && m.senderId !== myId && !atBottomRef.current) setNewBelow((n) => n + 1);
        if (m.pinned !== undefined || pinnedRef.current.some((p) => p.id === m.id)) void loadPinned();
      }),
      on('message:deleted', ({ chatId: c, id }: { chatId: string; id: string }) => {
        if (c === chatId) setMsgs((prev) => prev.filter((x) => x.id !== id));
      }),
      on('chat:reload', (c: string) => c === chatId && void reload()),
      on('voice:ended', ({ id, chatId: c }: { id: string; chatId: string }) => {
        if (c !== chatId) return;
        const list = msgsRef.current;
        const i = list.findIndex((x) => x.id === id);
        const next = list[i + 1];
        if (next && next.type === 'voice' && !next.deletedForEveryone && !next.viewOnce) emit('voice:play', next.id);
      }),
    ];
    return () => offs.forEach((f) => f());
  }, [chatId, myId, reload, loadPinned]);

  /* ── presence of the direct-chat peer ── */
  useEffect(() => {
    const peer = chat.peer?.id;
    if (!peer || chat.type !== 'direct') return;
    request<{ ok: boolean; presence: { userId: string; online: boolean | null; lastSeenAt: string | null }[] }>('presence:sub', { userIds: [peer] })
      .then((r) => r.presence?.forEach((p) => useLive.getState().setPresence(p.userId, { online: p.online, lastSeenAt: p.lastSeenAt })))
      .catch(() => {});
    return () => {
      void request('presence:unsub', { userIds: [peer] }).catch(() => {});
    };
  }, [chat.peer?.id, chat.type]);

  /* ── read receipts while the chat is visible ── */
  useEffect(() => {
    const tryRead = () => {
      if (document.visibilityState === 'visible') markChatRead(chatId);
    };
    tryRead();
    document.addEventListener('visibilitychange', tryRead);
    window.addEventListener('focus', tryRead);
    return () => {
      document.removeEventListener('visibilitychange', tryRead);
      window.removeEventListener('focus', tryRead);
    };
  }, [chatId, chat.lastSeq, chat.unread]);

  /* ── scrolling ── */
  const scrollToBottom = (smooth = false) => {
    const el = scroller.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
    setNewBelow(0);
  };
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || loading) return;
    if (!initialScrollDone.current && msgs.length) {
      initialScrollDone.current = true;
      const sep = el.querySelector('.unread-sep') as HTMLElement | null;
      if (sep) el.scrollTop = Math.max(0, sep.offsetTop - 80);
      else el.scrollTop = el.scrollHeight;
      return;
    }
    if (anchor.current) {
      el.scrollTop = el.scrollHeight - anchor.current.height + anchor.current.top;
      anchor.current = null;
      return;
    }
    if (stickBottom.current) el.scrollTop = el.scrollHeight;
  }, [msgs, loading]);

  const loadOlder = async () => {
    if (loadingOlder.current || !hasMore || !msgsRef.current.length) return;
    loadingOlder.current = true;
    const el = scroller.current!;
    const older = await loadMessages(chatId, 60, msgsRef.current[0].ts);
    anchor.current = { height: el.scrollHeight, top: el.scrollTop };
    stickBottom.current = false;
    setMsgs((prev) => [...older.filter((o) => !prev.some((p) => p.id === o.id)), ...prev]);
    setHasMore(older.length >= 60);
    loadingOlder.current = false;
  };
  const onScroll = () => {
    const el = scroller.current!;
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    atBottomRef.current = bottom;
    if (bottom !== atBottom) setAtBottom(bottom);
    if (bottom) setNewBelow(0);
    if (el.scrollTop < 300) void loadOlder();
  };

  const jumpTo = useCallback(
    async (id: string) => {
      let el = document.getElementById(`m-${id}`);
      if (!el) {
        const target = await getMessage(id);
        if (!target || target.chatId !== chatId) return toast('Nachricht nicht gefunden');
        const all = await allMessages(chatId);
        const idx = all.findIndex((x) => x.id === id);
        stickBottom.current = false;
        setMsgs(all.slice(Math.max(0, idx - 40)));
        setHasMore(idx - 40 > 0);
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        el = document.getElementById(`m-${id}`);
      }
      if (el) {
        el.scrollIntoView({ block: 'center', behavior: 'smooth' });
        el.classList.remove('flash');
        void el.offsetWidth;
        el.classList.add('flash');
      }
    },
    [chatId],
  );

  // deep link to a message (search results, starred messages): /chats/:id?m=<messageId>
  const [params, setParams] = useSearchParams();
  const focusId = params.get('m');
  useEffect(() => {
    if (!focusId || loading) return;
    const t = setTimeout(() => {
      void jumpTo(focusId);
      setParams({}, { replace: true });
    }, 120);
    return () => clearTimeout(t);
  }, [focusId, loading, jumpTo, setParams]);

  /* ── search inside the chat ── */
  useEffect(() => {
    if (!searchOpen || searchQ.trim().length < 2) return setResults([]);
    const h = setTimeout(async () => {
      const r = (await searchMessages(searchQ.trim(), chatId)).sort((a, b) => b.ts - a.ts);
      setResults(r);
      setResultIdx(0);
      if (r[0]) void jumpTo(r[0].id);
    }, 300);
    return () => clearTimeout(h);
  }, [searchQ, searchOpen, chatId, jumpTo]);

  /* ── handlers (stable for memoized bubbles) ── */
  const toggleSelect = useCallback((id: string) => {
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }, []);
  const handlers = useMemo<BubbleHandlers>(
    () => ({
      onMenu: (m, pos) => setMenu({ ...pos, m }),
      onReply: (m) => {
        if (m.deletedForEveryone || m.type === 'undecryptable' || chat.me.left) return;
        setEditing(null);
        setReplyTo(m);
      },
      onJump: (id) => void jumpTo(id),
      onOpenMedia: (m) => setViewer({ id: m.id, once: !!m.viewOnce }),
      onToggleSelect: toggleSelect,
      onReactions: (m) => setReactionsOf(m),
      onShowVotes: (m) => setVotesOf(m),
      onFailed: async (m) => {
        const v = await choiceDialog('Nachricht nicht gesendet', [
          { value: 'retry', label: 'Erneut senden' },
          { value: 'delete', label: 'Löschen' },
        ], m.error);
        if (v === 'retry') {
          if (m.media?.id.startsWith('local:')) await retryUpload(m.id);
          else await resendFailed(m.id);
        } else if (v === 'delete') await deleteDialog([m], myId);
      },
      onProfile: (userId) => userId !== myId && setProfileOf(userId),
    }),
    [jumpTo, toggleSelect, chat.me.left, myId],
  );

  const menuCtx = {
    chat,
    me: myId,
    onReply: handlers.onReply,
    onForward: (l: LocalMessage[]) => setForward(l),
    onSelect: (m: LocalMessage) => {
      setSelecting(true);
      setSelected(new Set([m.id]));
    },
    onInfo: (m: LocalMessage) => setInfo(m),
    onEdit: (m: LocalMessage) => {
      setReplyTo(null);
      setEditing(m);
    },
    onTranslated: (m: LocalMessage, text: string) => setTranslated((t) => ({ ...t, [m.id]: text })),
  };

  /* ── derived ── */
  const typingUsers = Object.entries(typingMap ?? {}).filter(([u]) => u !== myId);
  const subtitle = (() => {
    if (typingUsers.length) {
      const rec = typingUsers.some(([, t]) => t.state === 'recording');
      if (chat.type === 'direct') return rec ? 'nimmt Sprachnachricht auf …' : 'schreibt …';
      return `${typingUsers.map(([u]) => senderName(u)).slice(0, 2).join(', ')} ${rec ? 'nimmt auf …' : 'schreibt …'}`;
    }
    if (chat.type === 'self') return 'Nachrichten an dich selbst';
    if (chat.type === 'direct') {
      if (chat.peer?.deleted) return 'Konto gelöscht';
      if (chat.peer?.isBusiness) return chat.peer.verified ? 'Verifiziertes Unternehmen' : 'Unternehmenskonto';
      return lastSeenText(presence ?? { online: chat.peer?.online, lastSeenAt: chat.peer?.lastSeenAt });
    }
    if (details) {
      const names = details.members.filter((m) => m.userId !== myId).map((m) => senderName(m.userId));
      return [...names.slice(0, 6), 'Du'].join(', ') + (names.length > 6 ? ' …' : '');
    }
    return `${chat.memberCount} Mitglieder`;
  })();
  const title = chatTitle(chatId);
  const avatar = chat.type === 'direct' ? (chat.peer?.avatarThumbUrl ?? chat.peer?.avatarUrl) : chat.type === 'self' ? me?.avatarThumbUrl : chat.avatarUrl;
  const mediaList = useMemo(() => msgs.filter(isMediaMsg), [msgs]);
  const unknownSender =
    chat.type === 'direct' && chat.peer && !chat.peer.isContact && !chat.peer.blocked && !chat.peer.isBusiness && msgs.length > 0 && !msgs.some((m) => m.senderId === myId);
  const muted = !!chat.me.mutedUntil && Date.parse(chat.me.mutedUntil) > Date.now();
  const isAdmin = chat.me.role !== 'member';
  const wallpaper = wallpaperStyle(chat.me.wallpaper ?? me?.settings?.wallpaper, chat.me.wallpaper ? chatId : 'default', !!me?.plus?.active);

  const readOnly: ReactNode = chat.me.left ? (
    'Du kannst keine Nachrichten senden, da du kein Mitglied mehr bist.'
  ) : chat.type === 'group' && (chat.settings?.onlyAdminsSend || chat.isAnnouncement) && !isAdmin ? (
    'Nur Admins können Nachrichten senden.'
  ) : chat.type === 'direct' && chat.peer?.deleted ? (
    'Dieses Konto existiert nicht mehr.'
  ) : chat.type === 'direct' && chat.peer?.blocked ? (
    <>
      Du hast diesen Kontakt blockiert.{' '}
      <button className="link-btn" onClick={() => void blockUser(chat.peer!.id, false)}>
        Blockierung aufheben
      </button>
    </>
  ) : null;

  const summarize = async () => {
    const recent = (await loadMessages(chatId, 150)).filter((m) => (m.type === 'text' || m.caption) && !m.deletedForEveryone);
    const unread = unreadAnchor.current !== null ? recent.filter((m) => (m.seq ?? 0) > unreadAnchor.current!) : [];
    const use = (unread.length >= 3 ? unread : recent.slice(-100)).map((m) => ({ from: senderName(m.senderId), text: textOf(m).slice(0, 2000), at: new Date(m.ts).toLocaleString() }));
    if (!use.length) return toast('Keine Textnachrichten zum Zusammenfassen');
    try {
      const r = await aiAssist('summarize', { messages: use });
      if (r) setSummary(r.text);
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };

  const headerItems: (MenuItem | 'sep')[] = [
    { label: chat.type === 'group' ? 'Gruppeninfo' : 'Kontaktinfo', onClick: () => showPanel({}) },
    { label: 'Suchen', onClick: () => setSearchOpen(true) },
    { label: 'Nachrichten auswählen', onClick: () => setSelecting(true) },
    { label: 'Medien, Links und Dokumente', onClick: () => showPanel({ section: 'media' }) },
    { label: muted ? 'Stummschaltung aufheben' : 'Stummschalten', onClick: () => (muted ? void setChatState(chatId, { mutedUntil: null }) : void muteDialog(chat)), hidden: chat.type === 'self' },
    { label: 'Selbstlöschende Nachrichten', onClick: () => void disappearingDialog(chat), hidden: chat.type === 'self' || (chat.type === 'group' && chat.settings?.onlyAdminsEditInfo && !isAdmin) },
    { label: 'Mit KI zusammenfassen', onClick: () => void summarize(), hidden: !aiOn || chat.type === 'self' || !!me?.restrictions?.aiDisabled },
    { label: 'Chat exportieren', onClick: () => void exportChat(chat) },
    'sep',
    { label: 'Chat leeren', onClick: () => void clearChat(chat) },
    { label: chat.peer?.blocked ? 'Blockierung aufheben' : 'Blockieren', onClick: () => void blockUser(chat.peer!.id, !chat.peer?.blocked), hidden: chat.type !== 'direct' || !chat.peer, danger: !chat.peer?.blocked },
    { label: 'Melden', onClick: () => void report(chat.type === 'group' ? 'group' : 'user', chat.type === 'group' ? chatId : chat.peer!.id, { chatId }), hidden: chat.type === 'self', danger: true },
    { label: 'Gruppe verlassen', onClick: () => void leaveGroup(chat), hidden: chat.type !== 'group' || chat.me.left, danger: true },
    {
      label: 'Chat löschen',
      onClick: async () => {
        if (await deleteChat(chat)) nav('/chats');
      },
      hidden: chat.type === 'group' && !chat.me.left,
      danger: true,
    },
  ];

  /* ── list rendering ── */
  const rows: ReactNode[] = [];
  if (!hasMore && !loading)
    rows.push(
      <div key="e2ee" className="sys-msg e2ee" style={{ cursor: 'pointer' }} onClick={() => showPanel({ section: 'safety' })}>
        <Lock size={12} /> Nachrichten und Anrufe sind Ende-zu-Ende-verschlüsselt. Niemand außerhalb dieses Chats – auch nicht Verda – kann sie lesen oder anhören.
      </div>,
    );
  let lastDay = '';
  let prev: LocalMessage | undefined;
  let unreadShown = false;
  for (const m of msgs) {
    const day = new Date(m.ts).toDateString();
    if (day !== lastDay) {
      rows.push(
        <div key={`d-${day}`} className="day-sep">
          {dayLabel(m.ts)}
        </div>,
      );
      lastDay = day;
      prev = undefined;
    }
    if (!unreadShown && unreadAnchor.current !== null && m.seq && m.seq > unreadAnchor.current && m.senderId !== myId) {
      unreadShown = true;
      rows.push(
        <div key="unread" className="unread-sep">
          Ungelesene Nachrichten
        </div>,
      );
    }
    if (m.type === 'system') {
      rows.push(
        <div key={m.id} id={`m-${m.id}`} className="sys-msg">
          {systemText(m.system, m.senderId)}
        </div>,
      );
      prev = undefined;
      continue;
    }
    if (m.type === 'notice') {
      const sec = m.notice?.kind === 'security_changed';
      rows.push(
        <div key={m.id} id={`m-${m.id}`} className={`sys-msg${sec ? ' security' : ''}`} onClick={sec ? () => showPanel({ section: 'safety' }) : undefined}>
          {sec ? <ShieldCheck size={13} /> : m.notice?.kind === 'decrypt_failed' ? <ShieldAlert size={13} /> : null} {m.notice?.text}
        </div>,
      );
      prev = undefined;
      continue;
    }
    const first = !prev || prev.senderId !== m.senderId || m.ts - prev.ts > 5 * 60_000;
    rows.push(
      <MessageBubble
        key={m.id}
        m={m}
        chat={chat}
        first={first}
        showSender={chat.type === 'group' && first}
        selected={selected.has(m.id)}
        selecting={selecting}
        h={handlers}
      />,
    );
    if (translated[m.id])
      rows.push(
        <div key={`tr-${m.id}`} className={`translation ${m.senderId === myId ? 'out' : 'in'}`}>
          <span className="tiny muted">Übersetzung (KI)</span>
          <div>{translated[m.id]}</div>
          <button className="link-btn tiny" onClick={() => setTranslated((t) => ({ ...t, [m.id]: '' }))}>
            Ausblenden
          </button>
        </div>,
      );
    prev = m;
  }

  const selectedMsgs = msgs.filter((m) => selected.has(m.id));
  const menuMsg = menu?.m;
  const curPinned = pinned[pinIdx % Math.max(1, pinned.length)];

  return (
    <div className="chat-view">
      <div
        className="chat-col"
        onDragOver={(e) => {
          if (readOnly || !e.dataTransfer.types.includes('Files')) return;
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={(e) => e.currentTarget === e.target && setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          const fs = [...e.dataTransfer.files];
          if (fs.length && !readOnly) setDropFiles(fs);
        }}
      >
        {selecting ? (
          <header className="pane-header">
            <button className="icon-btn" onClick={() => (setSelecting(false), setSelected(new Set()))} aria-label="Auswahl beenden">
              <X size={22} />
            </button>
            <h2 className="grow">{selected.size} ausgewählt</h2>
            <button className="icon-btn" disabled={!selected.size} title="Markieren" onClick={() => void setStarred(chatId, [...selected], !selectedMsgs.every((m) => m.starred)).then(() => setSelecting(false))}>
              <Star size={20} />
            </button>
            <button
              className="icon-btn"
              disabled={!selected.size}
              title="Kopieren"
              onClick={() => {
                const txt = selectedMsgs.map((m) => `[${new Date(m.ts).toLocaleString()}] ${senderName(m.senderId)}: ${textOf(m)}`).join('\n');
                void navigator.clipboard.writeText(txt).then(() => toast('Kopiert'));
              }}
            >
              <Copy size={20} />
            </button>
            <button className="icon-btn" disabled={!selected.size || selectedMsgs.some((m) => m.viewOnce || m.deletedForEveryone)} title="Weiterleiten" onClick={() => setForward(selectedMsgs)}>
              <Forward size={20} />
            </button>
            <button
              className="icon-btn"
              disabled={!selected.size}
              title="Löschen"
              onClick={async () => {
                if (await deleteDialog(selectedMsgs, myId)) {
                  setSelecting(false);
                  setSelected(new Set());
                }
              }}
            >
              <Trash2 size={20} />
            </button>
          </header>
        ) : (
          <header className="pane-header">
            <button className="icon-btn back-btn" onClick={() => nav('/chats')} aria-label="Zurück">
              <ArrowLeft size={22} />
            </button>
            <button className="row grow header-title" onClick={() => showPanel(panel ? null : {})} style={{ minWidth: 0 }}>
              <Avatar name={title} url={avatar} id={chat.peer?.id ?? chatId} size={40} online={chat.type === 'direct' && !!presence?.online} />
              <div style={{ minWidth: 0, textAlign: 'left' }}>
                <div className="name row" style={{ fontWeight: 600, gap: 5 }}>
                  <span className="ellipsis">{title}</span> {chat.peer?.verified && <ShieldCheck size={14} color="var(--brand)" />} {chat.type === 'direct' && chat.peer?.plus && <PlusCrown size={13} badge={chat.peer.plusBadge} />}
                </div>
                <div className={`tiny ellipsis ${typingUsers.length ? 'brand-text' : 'muted'}`}>{subtitle}</div>
              </div>
            </button>
            {chat.disappearingSeconds > 0 && (
              <span className="tag" title={`Selbstlöschend: ${disappearingLabel(chat.disappearingSeconds)}`}>
                <Timer size={12} /> {disappearingLabel(chat.disappearingSeconds)}
              </span>
            )}
            {chat.type !== 'self' && !chat.me.left && !(chat.type === 'direct' && (chat.peer?.blocked || chat.peer?.deleted)) && (chat.type !== 'group' || groupCalls) && (
              <>
                <button className="icon-btn" title="Videoanruf" onClick={() => void startCall({ chatId }, 'video')}>
                  <Video size={21} />
                </button>
                <button className="icon-btn" title="Sprachanruf" onClick={() => void startCall({ chatId }, 'audio')}>
                  <Phone size={20} />
                </button>
              </>
            )}
            {chat.type === 'direct' && chat.peer?.isBusiness && !chat.peer.deleted && (
              <button className="icon-btn" title="Katalog" aria-label="Katalog" onClick={() => setCatalogOpen(true)}>
                <ShoppingBag size={20} />
              </button>
            )}
            <button className="icon-btn head-search" title="Suchen" onClick={() => setSearchOpen(!searchOpen)}>
              <Search size={20} />
            </button>
            <button className="icon-btn" onClick={(e) => setHeaderMenu({ x: e.clientX - 220, y: e.clientY + 10 })} aria-label="Menü">
              <MoreVertical size={20} />
            </button>
          </header>
        )}
        {searchOpen && (
          <div className="chat-search">
            <Search size={16} />
            <input autoFocus placeholder="Im Chat suchen …" value={searchQ} onChange={(e) => setSearchQ(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setSearchOpen(false)} />
            {results.length > 0 && (
              <span className="tiny muted">
                {resultIdx + 1} von {results.length}
              </span>
            )}
            <button className="icon-btn" disabled={resultIdx >= results.length - 1} onClick={() => (setResultIdx(resultIdx + 1), void jumpTo(results[resultIdx + 1].id))} aria-label="Ältere">
              <ChevronUp size={18} />
            </button>
            <button className="icon-btn" disabled={resultIdx <= 0} onClick={() => (setResultIdx(resultIdx - 1), void jumpTo(results[resultIdx - 1].id))} aria-label="Neuere">
              <ChevronDown size={18} />
            </button>
            <button className="icon-btn" onClick={() => (setSearchOpen(false), setSearchQ(''))} aria-label="Suche schließen">
              <X size={18} />
            </button>
          </div>
        )}
        {curPinned && (
          <div className="pinned-bar" onClick={() => (void jumpTo(curPinned.id), setPinIdx((i) => i + 1))}>
            <Pin size={16} className="pin-ic" />
            <div className="grow ellipsis">
              <div className="tiny brand-text">{pinned.length > 1 ? `Angeheftete Nachricht ${(pinIdx % pinned.length) + 1}/${pinned.length}` : 'Angeheftete Nachricht'}</div>
              <div className="small ellipsis">{textOf(curPinned) || previewText(curPinned)}</div>
            </div>
          </div>
        )}
        {unknownSender && (
          <div className="banner warn" style={{ flexWrap: 'wrap' }}>
            <ShieldAlert size={16} />
            <span className="grow small">
              {chat.peer?.phone ?? 'Unbekannte Nummer'} ist nicht in deinen Kontakten. Sei vorsichtig bei Links, Geldforderungen und Bitten um Codes.
            </span>
            <button className="btn small secondary" onClick={() => void blockUser(chat.peer!.id, true)}>
              <Ban size={14} /> Blockieren
            </button>
            <button className="btn small secondary" onClick={() => void report('user', chat.peer!.id, { chatId, evidence: msgs.slice(-5) })}>
              <Flag size={14} /> Melden
            </button>
            {chat.peer?.phone && (
              <button className="btn small" onClick={() => setAddContact(true)}>
                <UserPlus size={14} /> Hinzufügen
              </button>
            )}
          </div>
        )}
        <div className="messages-wrap">
          <div className={`chat-bg${wallpaper ? ' custom' : ''}`} style={wallpaper} />
          <div className="messages scroll" ref={scroller} onScroll={onScroll} role="log" aria-live="polite">
            {loading && (
              <div className="center" style={{ padding: 30 }}>
                <Spinner late />
              </div>
            )}
            {hasMore && !loading && (
              <div className="center" style={{ padding: 8 }}>
                <Spinner size={16} />
              </div>
            )}
            {rows}
            {!loading && !msgs.length && chat.type === 'self' && (
              <div className="sys-msg">Notiere hier Gedanken, Links und Dateien – sie werden zwischen deinen Geräten synchronisiert.</div>
            )}
          </div>
          {!atBottom && (
            <button className="jump-btn" onClick={() => scrollToBottom(true)} aria-label="Nach unten">
              <ArrowDown size={20} />
              {newBelow > 0 && <span className="badge">{newBelow}</span>}
            </button>
          )}
          {dragOver && <div className="drop-zone">Dateien hier ablegen zum Senden</div>}
        </div>
        {readOnly ? (
          <div className="composer">
            <div className="readonly">{readOnly}</div>
          </div>
        ) : (
          <div style={{ position: 'relative' }}>
            <Composer
              chat={chat}
              replyTo={replyTo}
              editing={editing}
              onClearReply={() => setReplyTo(null)}
              onClearEdit={() => setEditing(null)}
              onSent={() => {
                stickBottom.current = true;
                requestAnimationFrame(() => scrollToBottom());
              }}
              dropped={dropFiles}
              onDropHandled={() => setDropFiles(null)}
            />
          </div>
        )}
      </div>
      {panel && <ChatInfo chat={chat} section={panel.section} onClose={() => showPanel(null)} onJump={(id) => void jumpTo(id)} />}

      {menu && menuMsg && (
        <Menu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          header={
            !menuMsg.deletedForEveryone && menuMsg.type !== 'undecryptable' && !chat.me.left ? (
              <div className="emoji-row">
                {quickReactions.map((e) => (
                  <button
                    key={e}
                    className={menuMsg.reactions?.[myId]?.emoji === e ? 'active' : ''}
                    onClick={() => {
                      setMenu(null);
                      void react(menuMsg, menuMsg.reactions?.[myId]?.emoji === e ? null : e);
                    }}
                  >
                    {e}
                  </button>
                ))}
                <button onClick={() => (setMenu(null), setFullPicker(menuMsg))} aria-label="Weitere Reaktionen">
                  +
                </button>
              </div>
            ) : undefined
          }
          items={messageMenu(menuMsg, menuCtx)}
        />
      )}
      {fullPicker && (
        <Modal title="Reagieren" onClose={() => setFullPicker(null)}>
          <EmojiPicker
            style={{ width: '100%', boxShadow: 'none' }}
            onPick={(e) => {
              void react(fullPicker, e);
              setFullPicker(null);
            }}
          />
        </Modal>
      )}
      {headerMenu && <Menu x={headerMenu.x} y={headerMenu.y} items={headerItems} onClose={() => setHeaderMenu(null)} />}
      {info && <MessageInfoModal m={info} onClose={() => setInfo(null)} />}
      {forward && (
        <ForwardModal
          messages={forward}
          onClose={() => setForward(null)}
          onDone={() => {
            setSelecting(false);
            setSelected(new Set());
          }}
        />
      )}
      {reactionsOf && <ReactionsModal m={msgs.find((x) => x.id === reactionsOf.id) ?? reactionsOf} onClose={() => setReactionsOf(null)} />}
      {votesOf && <PollVotesModal m={msgs.find((x) => x.id === votesOf.id) ?? votesOf} onClose={() => setVotesOf(null)} />}
      {viewer &&
        (viewer.once ? (
          <MediaViewer
            list={msgs.filter((m) => m.id === viewer.id)}
            startId={viewer.id}
            viewOnce
            onClose={() => {
              const m = msgs.find((x) => x.id === viewer.id);
              setViewer(null);
              if (m && m.senderId !== myId) void markViewed(m);
            }}
          />
        ) : (
          <MediaViewer
            list={mediaList}
            startId={viewer.id}
            onClose={() => setViewer(null)}
            onForward={(m) => (setViewer(null), setForward([m]))}
            onGoto={(m) => (setViewer(null), void jumpTo(m.id))}
          />
        ))}
      {profileOf && <UserProfileModal userId={profileOf} onClose={() => setProfileOf(null)} />}
      {summary !== null && (
        <Modal title="Zusammenfassung (KI)" onClose={() => setSummary(null)}>
          <div className="notice small" style={{ marginBottom: 10 }}>
            <Sparkles size={16} /> Automatisch erstellt – kann Fehler enthalten. Der Inhalt wurde nach deiner Bestätigung verarbeitet und nicht gespeichert.
          </div>
          <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.55 }}>{summary}</div>
        </Modal>
      )}
      {catalogOpen && chat.peer && <CatalogModal businessId={chat.peer.id} onClose={() => setCatalogOpen(false)} />}
      {addContact && chat.peer?.phone && <AddContactModal initialPhone={chat.peer.phone} initialName={chat.peer.displayName ?? ''} onClose={() => setAddContact(false)} />}
    </div>
  );
}

