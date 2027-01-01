import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useLocation } from 'react-router-dom';
import {
  Archive, ArchiveRestore, BellOff, Check, CheckCheck, Clock, EllipsisVertical, Lock, MessageSquarePlus, Pin, PinOff, Search, Star, Trash2, X, Users, UsersRound, Mail, MailOpen, ArrowLeft, AlertCircle, ListPlus, Megaphone, MonitorSmartphone, Leaf, Settings, Sparkles,
} from 'lucide-react';
import { useApp, useChats, useLive, toast } from '../../lib/store';
import { softly } from '../../lib/motion';
import { Avatar, EmptyState, Menu, useLongPress, useMenu, promptDialog, choiceDialog } from '../../components/ui';
import { chatTitle, listTime, previewText, senderName } from '../../lib/format';
import { deleteChat, markChatUnread, muteDialog, setChatState } from '../../lib/chatActions';
import { searchMessages } from '../../lib/db';
import type { ChatSummary, LocalMessage } from '../../lib/types';
import { useT } from '../../i18n';
import { NewChatModal, NewGroupModal } from './NewChat';
import { api } from '../../lib/api';
import { verifySecret } from '../../lib/applock';
import { lockedAccessGranted, requestLockedAccess } from './lockedChats';
import { UpdateCard } from '../../components/UpdateCard';
import { NewYearCard } from '../../components/NewYear';
import { useFeature } from '../../lib/features';

export function Ticks({ status, size = 16 }: { status?: string; size?: number }) {
  if (!status) return null;
  if (status === 'pending') return <span className="tick" title="Wird gesendet"><Clock size={size - 3} /></span>;
  if (status === 'failed') return <span className="tick failed" title="Nicht gesendet"><AlertCircle size={size - 2} /></span>;
  if (status === 'sent') return <span className="tick" title="Gesendet"><Check size={size} /></span>;
  return <span className={`tick ${status}`} title={status === 'delivered' ? 'Zugestellt' : status === 'played' ? 'Abgespielt' : 'Gelesen'}><CheckCheck size={size} /></span>;
}

interface ChatListProps {
  archivedView?: boolean;
}

export default function ChatList({ archivedView: initialArchived = false }: ChatListProps) {
  const t = useT();
  const nav = useNavigate();
  const loc = useLocation();
  const { chatId: activeId } = useParams();
  const activeChatId = activeId ?? loc.pathname.match(/^\/chats\/([^/]+)/)?.[1];
  const chats = useChats((s) => s.chats);
  const previews = useChats((s) => s.previews);
  const loaded = useChats((s) => s.loaded);
  const me = useApp((s) => s.me);
  const ai = useFeature('ai');
  const communities = useFeature('communities');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<string>('all');
  const [archived, setArchived] = useState(initialArchived);
  const [lockedView, setLockedView] = useState(false);
  const [msgHits, setMsgHits] = useState<LocalMessage[]>([]);
  const [newChat, setNewChat] = useState(false);
  const [newGroup, setNewGroup] = useState(false);
  const [lists, setLists] = useState<{ id: string; name: string; chatIds: string[] }[]>([]);
  const menu = useMenu<ChatSummary>();
  const headerMenu = useMenu<void>();

  useEffect(() => {
    api('/chat-lists').then(setLists).catch(() => {});
  }, []);

  useEffect(() => {
    if (new URLSearchParams(loc.search).get('new') === 'chat') setNewChat(true);
  }, [loc.search]);

  // secret code typed into the search reveals locked chats
  useEffect(() => {
    const code = me?.settings?.lockedChats?.secret;
    if (!code || query.length < 4) return;
    void verifySecret(query, code).then((ok) => {
      if (ok) {
        setQuery('');
        setLockedView(true);
      }
    });
  }, [query, me?.settings?.lockedChats?.secret]);

  useEffect(() => {
    if (query.trim().length < 2) {
      setMsgHits([]);
      return;
    }
    const h = setTimeout(() => void searchMessages(query.trim(), undefined, 30).then(setMsgHits), 250);
    return () => clearTimeout(h);
  }, [query]);

  const sorted = useMemo(() => {
    const all = Object.values(chats).filter((c) => !(c.type !== 'group' && c.me.hiddenBeforeSeq > 0 && c.lastSeq <= c.me.hiddenBeforeSeq));
    return all.sort((a, b) => {
      const pa = a.me.pinnedAt ? Date.parse(a.me.pinnedAt) : 0;
      const pb = b.me.pinnedAt ? Date.parse(b.me.pinnedAt) : 0;
      if (pa !== pb) return pb - pa;
      const ta = Math.max(Date.parse(a.lastMessageAt ?? a.createdAt), previews[a.id]?.ts ?? 0);
      const tb = Math.max(Date.parse(b.lastMessageAt ?? b.createdAt), previews[b.id]?.ts ?? 0);
      return tb - ta;
    });
  }, [chats, previews]);

  const locked = sorted.filter((c) => c.me.locked);
  const visible = sorted.filter((c) => {
    if (lockedView) return c.me.locked;
    if (c.me.locked) return false;
    if (archived !== c.me.archived) return false;
    if (query) {
      const q = query.toLowerCase();
      return chatTitle(c.id).toLowerCase().includes(q) || (c.peer?.phone ?? '').includes(q) || (c.peer?.username ?? '').toLowerCase().includes(q);
    }
    if (filter === 'unread') return c.unread > 0 || c.me.markedUnread;
    if (filter === 'favorites') return c.me.isFavorite;
    if (filter === 'groups') return c.type === 'group';
    if (filter.startsWith('list:')) return lists.find((l) => l.id === filter.slice(5))?.chatIds.includes(c.id);
    return true;
  });
  const archivedCount = sorted.filter((c) => c.me.archived && !c.me.locked).length;
  const archivedUnread = sorted.filter((c) => c.me.archived && !c.me.locked && (c.unread > 0 || c.me.markedUnread)).length;
  const hideLockedEntry = !!me?.settings?.lockedChats?.hideEntry;

  const addToList = async (chat: ChatSummary) => {
    const choice = await choiceDialog('Zu Liste hinzufügen', [...lists.map((l) => ({ value: l.id, label: l.name })), { value: '__new', label: '+ Neue Liste' }]);
    if (!choice) return;
    if (choice === '__new') {
      const name = await promptDialog('Neue Liste', { placeholder: 'z. B. Familie, Arbeit' });
      if (!name) return;
      await api('/chat-lists', { body: { name, chatIds: [chat.id] } });
    } else {
      const l = lists.find((x) => x.id === choice)!;
      await api(`/chat-lists/${l.id}`, { method: 'PATCH', body: { chatIds: [...new Set([...l.chatIds, chat.id])] } });
    }
    setLists(await api('/chat-lists'));
    toast('Zur Liste hinzugefügt', 'success');
  };

  return (
    <>
      <div className="pane-header">
        {archived || lockedView ? (
          <>
            <button className="icon-btn" onClick={() => softly('back', () => (lockedView ? setLockedView(false) : setArchived(false)))} aria-label={t('Zurück')}>
              <ArrowLeft size={20} />
            </button>
            <h1>{lockedView ? 'Gesperrte Chats' : t('Archiviert')}</h1>
          </>
        ) : (
          <>
            <h1 className="app-name">Verda</h1>
            <button className="icon-btn wide-only" onClick={() => setNewChat(true)} title={t('Neuer Chat')} aria-label={t('Neuer Chat')}>
              <MessageSquarePlus size={21} />
            </button>
            <button className="icon-btn" onClick={(e) => headerMenu.openAt(e.currentTarget, undefined)} aria-label="Menü">
              <EllipsisVertical size={23} />
            </button>
          </>
        )}
      </div>
      <div className="search">
        <Search size={21} />
        <input placeholder={t('Suchen …')} value={query} onChange={(e) => setQuery(e.target.value)} aria-label={t('Suchen')} />
        {query && (
          <button className="icon-btn" style={{ width: 28, height: 28 }} onClick={() => setQuery('')} aria-label="Suche leeren">
            <X size={16} />
          </button>
        )}
      </div>
      {!archived && !lockedView && !query && (
        <div className="chips" role="tablist">
          {[
            ['all', t('Alle')],
            ['unread', t('Ungelesen')],
            ['favorites', t('Favoriten')],
            ['groups', t('Gruppen')],
            ...lists.map((l) => [`list:${l.id}`, l.name]),
          ].map(([k, label]) => (
            <button key={k} role="tab" aria-selected={filter === k} className={`chip${filter === k ? ' active' : ''}`} onClick={() => setFilter(k)}>
              {label}
            </button>
          ))}
          <button
            className="chip"
            aria-label="Neue Liste"
            onClick={async () => {
              const name = await promptDialog('Neue Chatliste', { placeholder: 'z. B. Familie, Arbeit' });
              if (name) {
                await api('/chat-lists', { body: { name, chatIds: [] } });
                setLists(await api('/chat-lists'));
              }
            }}
          >
            <ListPlus size={16} />
          </button>
        </div>
      )}
      <div className="pane-body scroll">
        {!archived && !lockedView && !query && <UpdateCard place="home" />}
        {!archived && !lockedView && !query && <NewYearCard />}
        {!archived && !lockedView && !query && locked.length > 0 && !hideLockedEntry && (
          <button
            className="list-item"
            onClick={async () => {
              if (lockedAccessGranted() || (await requestLockedAccess())) softly('forward', () => setLockedView(true));
            }}
          >
            <div className="avatar" style={{ width: 50, height: 50, background: 'var(--bg-input)', color: 'var(--text-2)' }}>
              <Lock size={20} />
            </div>
            <div className="body">
              <div className="name">Gesperrte Chats</div>
            </div>
            <span className="meta">{locked.length}</span>
          </button>
        )}
        {!archived && !lockedView && !query && archivedCount > 0 && (
          <button className="list-item" onClick={() => softly('forward', () => setArchived(true))}>
            <div className="avatar" style={{ width: 50, height: 50, background: 'var(--bg-input)', color: 'var(--brand)' }}>
              <Archive size={20} />
            </div>
            <div className="body">
              <div className="name">{t('Archiviert')}</div>
            </div>
            {archivedUnread > 0 ? <span className="badge">{archivedUnread}</span> : <span className="meta">{archivedCount}</span>}
          </button>
        )}
        {visible.map((c) => (
          <ChatRow key={c.id} chat={c} active={c.id === activeChatId} preview={previews[c.id]} onMenu={(e) => menu.open(e, c)} onClick={() => nav(`/chats/${c.id}`)} />
        ))}
        {loaded && !visible.length && !query && (
          <EmptyState
            icon={<MessageSquarePlus size={40} />}
            title={archived ? 'Keine archivierten Chats' : filter === 'all' ? t('Keine Chats') : 'Keine Chats in diesem Filter'}
            text={filter === 'all' && !archived ? 'Tippe auf das Sprechblasen-Symbol, um einen Chat mit einem Kontakt zu beginnen.' : undefined}
            action={!archived && filter === 'all' ? <button className="btn" onClick={() => setNewChat(true)}>{t('Starte einen Chat')}</button> : undefined}
          />
        )}
        {query && msgHits.length > 0 && (
          <>
            <div className="section-title">Nachrichten</div>
            {msgHits.map((m) => (
              <button key={m.id} className="list-item" onClick={() => nav(`/chats/${m.chatId}?m=${m.id}`)}>
                <div className="body">
                  <div className="line1">
                    <span className="name">{chatTitle(m.chatId)}</span>
                    <span className="time">{listTime(m.ts)}</span>
                  </div>
                  <div className="line2">
                    <span className="preview">
                      {senderName(m.senderId)}: {previewText(m)}
                    </span>
                  </div>
                </div>
              </button>
            ))}
          </>
        )}
      </div>
      {!archived && !lockedView && (
        <div className="fabs">
          {ai && (
            <button className="fab-ai" onClick={() => nav('/ai')}>
              <Sparkles size={19} /> {t('KI fragen')}
            </button>
          )}
          <button className="fab" onClick={() => setNewChat(true)} aria-label={t('Neuer Chat')} title={t('Neuer Chat')}>
            <MessageSquarePlus size={25} />
          </button>
        </div>
      )}
      {menu.menu && (
        <Menu
          x={menu.menu.x}
          y={menu.menu.y}
          onClose={menu.close}
          items={chatMenuItems(menu.menu.data, { addToList })}
        />
      )}
      {headerMenu.menu && (
        <Menu
          x={headerMenu.menu.x}
          y={headerMenu.menu.y}
          onClose={headerMenu.close}
          items={[
            { label: t('Neue Gruppe'), icon: <Users size={18} />, onClick: () => setNewGroup(true) },
            { label: t('Neue Community'), icon: <UsersRound size={18} />, onClick: () => nav('/communities?new=1'), hidden: !communities },
            { label: 'Neue Broadcast-Liste', icon: <Megaphone size={18} />, onClick: () => nav('/settings/broadcasts') },
            'sep',
            { label: 'Server', icon: <Leaf size={18} />, onClick: () => nav('/server') },
            { label: t('KI-Assistent'), icon: <Sparkles size={18} />, onClick: () => nav('/ai'), hidden: !ai },
            { label: t('Verknüpfte Geräte'), icon: <MonitorSmartphone size={18} />, onClick: () => nav('/settings/devices') },
            'sep',
            { label: t('Markierte Nachrichten'), icon: <Star size={18} />, onClick: () => nav('/settings/starred') },
            { label: 'Alles als gelesen', icon: <MailOpen size={18} />, onClick: () => markAllRead() },
            { label: t('Einstellungen'), icon: <Settings size={18} />, onClick: () => nav('/settings') },
          ]}
        />
      )}
      {newChat && (
        <NewChatModal
          onClose={() => setNewChat(false)}
          onNewGroup={() => {
            setNewChat(false);
            setNewGroup(true);
          }}
        />
      )}
      {newGroup && <NewGroupModal onClose={() => setNewGroup(false)} />}
    </>
  );
}

function markAllRead() {
  const { chats } = useChats.getState();
  for (const c of Object.values(chats)) {
    if (c.unread || c.me.markedUnread) void import('../../lib/chatActions').then((m) => m.markChatRead(c.id));
  }
}

export function chatMenuItems(c: ChatSummary, opts: { addToList?: (c: ChatSummary) => void } = {}) {
  const muted = !!c.me.mutedUntil && Date.parse(c.me.mutedUntil) > Date.now();
  return [
    { label: c.me.archived ? 'Archivierung aufheben' : 'Archivieren', icon: c.me.archived ? <ArchiveRestore size={18} /> : <Archive size={18} />, onClick: () => setChatState(c.id, { archived: !c.me.archived }) },
    { label: c.me.pinnedAt ? 'Loslösen' : 'Anheften', icon: c.me.pinnedAt ? <PinOff size={18} /> : <Pin size={18} />, onClick: () => setChatState(c.id, { pinned: !c.me.pinnedAt }), hidden: c.me.archived },
    { label: muted ? 'Stummschaltung aufheben' : 'Stummschalten', icon: <BellOff size={18} />, onClick: () => muteDialog(c) },
    { label: c.unread || c.me.markedUnread ? 'Als gelesen markieren' : 'Als ungelesen markieren', icon: c.unread || c.me.markedUnread ? <MailOpen size={18} /> : <Mail size={18} />, onClick: () => markChatUnread(c) },
    { label: c.me.isFavorite ? 'Aus Favoriten entfernen' : 'Zu Favoriten hinzufügen', icon: <Star size={18} />, onClick: () => setChatState(c.id, { isFavorite: !c.me.isFavorite }) },
    { label: 'Zu Liste hinzufügen', icon: <ListPlus size={18} />, onClick: () => opts.addToList?.(c), hidden: !opts.addToList },
    { label: c.me.locked ? 'Chat entsperren' : 'Chat sperren', icon: <Lock size={18} />, onClick: () => toggleLock(c) },
    'sep' as const,
    { label: c.type === 'group' && !c.me.left ? 'Gruppe verlassen und löschen' : 'Chat löschen', icon: <Trash2 size={18} />, danger: true, onClick: () => deleteChat(c) },
  ];
}

async function toggleLock(c: ChatSummary) {
  if (!c.me.locked) {
    const { getLockConfig } = await import('../../lib/applock');
    const cfg = await getLockConfig();
    if (!cfg.pin && !cfg.biometricId) {
      toast('Richte zuerst eine App-Sperre (PIN oder Biometrie) unter Du → Datenschutz ein.', 'error');
      return;
    }
  } else if (!lockedAccessGranted() && !(await requestLockedAccess())) return;
  await setChatState(c.id, { locked: !c.me.locked });
  toast(c.me.locked ? 'Chat entsperrt' : 'Chat gesperrt – er erscheint jetzt unter „Gesperrte Chats“.', 'success');
}

function ChatRow({ chat, preview, active, onClick, onMenu }: { chat: ChatSummary; preview?: LocalMessage; active: boolean; onClick: () => void; onMenu: (e: { clientX: number; clientY: number }) => void }) {
  const t = useT();
  const myId = useApp((s) => s.userId);
  const me = useApp((s) => s.me);
  const typing = useLive((s) => s.typing[chat.id]);
  const presence = useLive((s) => (chat.peer ? s.presence[chat.peer.id] : undefined));
  const draft = useChats((s) => s.drafts[chat.id]);
  const lp = useLongPress(onMenu);
  const title = chatTitle(chat.id);
  const muted = !!chat.me.mutedUntil && Date.parse(chat.me.mutedUntil) > Date.now();
  const unread = chat.unread > 0 || chat.me.markedUnread;
  const typers = Object.entries(typing ?? {}).filter(([u]) => u !== myId);
  const avatarUrl = chat.type === 'group' ? chat.avatarUrl : chat.type === 'self' ? me?.avatarThumbUrl ?? me?.avatarUrl : chat.peer?.avatarThumbUrl ?? chat.peer?.avatarUrl;
  const time = preview?.ts ?? (chat.lastMessageAt ? Date.parse(chat.lastMessageAt) : null);
  let line: React.ReactNode;
  if (typers.length) {
    const [uid, st] = typers[0];
    const who = chat.type === 'group' ? `${senderName(uid)} ` : '';
    line = <span className="preview live">{who}{st.state === 'recording' ? t('nimmt Audio auf …') : t('schreibt …')}</span>;
  } else if (draft && !active) {
    line = (
      <span className="preview">
        <span className="brand-text">Entwurf:</span> {draft}
      </span>
    );
  } else if (preview) {
    const own = preview.senderId === myId && preview.type !== 'system' && preview.type !== 'notice';
    line = (
      <span className="preview">
        {own && <Ticks status={preview.status} size={15} />}
        {chat.type === 'group' && !own && preview.type !== 'system' && preview.type !== 'notice' && <span>{senderName(preview.senderId)}:</span>}
        <span className="ellipsis">{previewText(preview)}</span>
      </span>
    );
  } else if (chat.lastMessage?.system) {
    line = <span className="preview">{previewText({ type: 'system', system: chat.lastMessage.system, senderId: chat.lastMessage.senderId ?? '' } as LocalMessage)}</span>;
  } else line = <span className="preview">{chat.type === 'group' ? `${chat.memberCount} Mitglieder` : chat.type === 'self' ? 'Nachrichten an dich selbst' : chat.peer?.about ?? ''}</span>;

  return (
    <button className={`list-item${active ? ' active' : ''}`} onClick={onClick} {...lp} aria-label={`${title}${unread ? `, ${chat.unread} ungelesen` : ''}`}>
      <Avatar name={title} url={avatarUrl} id={chat.type === 'group' ? chat.id : chat.peer?.id ?? chat.id} size={50} online={chat.type === 'direct' && !!presence?.online} />
      <div className="body">
        <div className="line1">
          <span className="name">
            {title}
            {chat.type === 'group' && chat.communityName && <span className="tiny muted"> · {chat.communityName}</span>}
          </span>
          <span className={`time${unread && !muted ? ' unread' : ''}`}>{listTime(time)}</span>
        </div>
        <div className="line2">
          {line}
          <span className="meta">
            {muted && <BellOff size={15} />}
            {chat.me.pinnedAt && <Pin size={15} />}
            {chat.unreadMentions > 0 && <span className="badge">@</span>}
            {chat.unread > 0 ? <span className={`badge${muted ? ' muted' : ''}`}>{chat.unread}</span> : chat.me.markedUnread ? <span className="badge dot" /> : null}
          </span>
        </div>
      </div>
    </button>
  );
}
