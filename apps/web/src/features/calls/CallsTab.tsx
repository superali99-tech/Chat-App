import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowDownLeft, ArrowUpRight, Copy, EllipsisVertical, Link2, Phone, PhoneMissed, PhoneCall, Share2, Trash2, Video, Search } from 'lucide-react';
import { api, errorText, cachedGet, ApiError } from '../../lib/api';
import { on } from '../../lib/bus';
import { chatTitle, duration, listTime, profileName } from '../../lib/format';
import { toast, useApp, useChats } from '../../lib/store';
import { handleCallAction, joinExisting, startCall, useCall, type CallInfo } from '../../lib/call';
import type { PublicProfile } from '../../lib/types';
import { Avatar, EmptyState, Menu, Modal, QR, confirmDialog, useMenu, SkeletonList } from '../../components/ui';
import { PeoplePicker } from '../chats/NewChat';
import { useT } from '../../i18n';
import { useFeature } from '../../lib/features';

interface HistoryEntry extends CallInfo {
  createdAt: string;
  startedAt: string | null;
  endedAt: string | null;
  direction: 'incoming' | 'outgoing';
  outcome: 'missed' | 'declined' | 'unanswered' | 'completed';
  duration: number | null;
  participants: PublicProfile[];
  guests: number;
}

const OUTCOME: Record<string, string> = { missed: 'Verpasst', declined: 'Abgelehnt', unanswered: 'Nicht angenommen', completed: '' };

function entryTitle(e: HistoryEntry) {
  if (e.chatId && useChats.getState().chats[e.chatId]?.type === 'group') return chatTitle(e.chatId);
  if (e.participants.length) return e.participants.map((p) => profileName(p)).join(', ');
  if (e.link) return 'Anruflink';
  return 'Anruf';
}

export async function joinLinkCall(code: string, video: boolean) {
  try {
    const r = await api<{ call: CallInfo; host: string | null }>(`/calls/link/${encodeURIComponent(code)}`);
    return await joinExisting(r.call, { video, title: r.host ? `Anruf von ${r.host}` : 'Anruflink' });
  } catch (e) {
    toast(errorText(e), 'error');
    return false;
  }
}

function linkCode(link: string) {
  return link.split('/call/')[1] ?? '';
}

export function CallLinkModal({ link, onClose }: { link: string; onClose: () => void }) {
  return (
    <Modal title="Anruflink" onClose={onClose}>
      <div className="col" style={{ alignItems: 'center', textAlign: 'center' }}>
        <QR value={link} size={200} />
        <code style={{ wordBreak: 'break-all', fontSize: 13 }}>{link}</code>
        <p className="muted small" style={{ margin: 0 }}>
          Mit diesem Link können Personen dem Anruf beitreten – auch ohne Verda-Konto als Gast im Browser. Teile ihn nur mit Personen, denen du vertraust.
        </p>
        <div className="row" style={{ flexWrap: 'wrap', justifyContent: 'center' }}>
          <button className="btn secondary" onClick={() => void navigator.clipboard.writeText(link).then(() => toast('Link kopiert', 'success'))}>
            <Copy size={16} /> Kopieren
          </button>
          {'share' in navigator && (
            <button className="btn secondary" onClick={() => void navigator.share({ title: 'Verda-Anruf', text: 'Tritt meinem Verda-Anruf bei:', url: link }).catch(() => {})}>
              <Share2 size={16} /> Teilen
            </button>
          )}
          <button
            className="btn"
            onClick={() => {
              onClose();
              void joinLinkCall(linkCode(link), true);
            }}
          >
            <Video size={16} /> Jetzt beitreten
          </button>
        </div>
      </div>
    </Modal>
  );
}

function NewCallModal({ onClose }: { onClose: () => void }) {
  const [sel, setSel] = useState<string[]>([]);
  const max = useApp((s) => s.config?.limits.maxCallParticipants ?? 32);
  const go = (media: 'audio' | 'video') => {
    onClose();
    void startCall({ userIds: sel }, media);
  };
  return (
    <Modal
      title="Neuer Anruf"
      onClose={onClose}
      footer={
        <>
          <button className="btn secondary" disabled={!sel.length || sel.length >= max} onClick={() => go('audio')}>
            <Phone size={17} /> Sprachanruf
          </button>
          <button className="btn" disabled={!sel.length || sel.length >= max} onClick={() => go('video')}>
            <Video size={17} /> Videoanruf
          </button>
        </>
      }
    >
      <p className="muted small" style={{ marginTop: 0 }}>
        Wähle eine oder mehrere Personen (bis zu {max - 1}) aus. Gruppenanrufe sind wie Einzelanrufe Ende-zu-Ende-verschlüsselt.
      </p>
      <PeoplePicker selected={sel} onChange={setSel} />
    </Modal>
  );
}

export default function CallsTab() {
  const t = useT();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const [list, setList] = useState<HistoryEntry[] | null>(() => cachedGet<HistoryEntry[]>('/calls') ?? null);
  const [filter, setFilter] = useState<'all' | 'missed'>('all');
  const callLinks = useFeature('call_links');
  const [query, setQuery] = useState('');
  const [modal, setModal] = useState<null | 'new' | { link: string }>(null);
  const phase = useCall((s) => s.phase);
  const activeCallId = useCall((s) => s.call?.id);
  const myId = useApp((s) => s.userId);
  const rowMenu = useMenu<HistoryEntry>();
  const headMenu = useMenu();

  const load = useCallback(async () => {
    try {
      const r = await api<HistoryEntry[]>('/calls', { cache: true });
      useChats.getState().setProfiles(r.flatMap((e) => e.participants));
      setList(r);
    } catch (e) {
      setList((l) => l ?? []);
      if (!(e instanceof ApiError && e.status === 0)) toast(errorText(e), 'error');
    }
  }, []);

  useEffect(() => {
    void load();
    const offs = ['ws:call:ended', 'ws:call:incoming', 'ws:call:participant-joined'].map((ev) => on(ev, () => setTimeout(() => void load(), 600)));
    return () => offs.forEach((f) => f());
  }, [load]);
  useEffect(() => {
    if (phase === 'idle') void load();
  }, [phase, load]);

  // actions from notifications (/calls?accept=<id> / ?decline=<id>)
  useEffect(() => {
    const accept = params.get('accept');
    const decline = params.get('decline');
    if (!accept && !decline) return;
    setParams({}, { replace: true });
    void handleCallAction(accept ? 'accept' : 'decline', (accept ?? decline)!);
  }, [params, setParams]);

  const shown = useMemo(() => {
    if (!list) return [];
    const q = query.trim().toLowerCase();
    return list.filter((e) => (filter === 'missed' ? e.outcome === 'missed' : true) && (!q || entryTitle(e).toLowerCase().includes(q)));
  }, [list, filter, query]);

  const running = useMemo(
    () => (list ?? []).filter((e) => (e.status === 'active' || (e.status === 'ringing' && e.isGroup)) && e.id !== activeCallId && Date.now() - Date.parse(e.createdAt) < 12 * 3600_000),
    [list, activeCallId],
  );

  const createLink = async () => {
    try {
      const c = await api<CallInfo>('/calls/link', { body: { media: 'video' } });
      setModal({ link: c.link! });
      void load();
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };

  const callBack = (e: HistoryEntry, media: 'audio' | 'video') => {
    if (e.chatId) return void startCall({ chatId: e.chatId }, media);
    const ids = e.participants.map((p) => p.id).filter((id) => id !== myId);
    if (ids.length) return void startCall({ userIds: ids }, media);
    if (e.link) return void joinLinkCall(linkCode(e.link), media === 'video');
  };

  const remove = async (e: HistoryEntry) => {
    await api(`/calls/${e.id}`, { method: 'DELETE' }).catch((err) => toast(errorText(err), 'error'));
    setList((l) => l?.filter((x) => x.id !== e.id) ?? l);
  };

  const clearAll = async () => {
    if (!(await confirmDialog('Anrufliste leeren?', 'Alle Einträge werden auf allen deinen Geräten aus der Anrufliste entfernt.', { danger: true, confirmLabel: 'Leeren' }))) return;
    await api('/calls', { method: 'DELETE' }).catch((err) => toast(errorText(err), 'error'));
    setList([]);
  };

  return (
    <>
      <div className="pane-header">
        <h1>{t('Anrufe')}</h1>
        <button className="icon-btn" onClick={() => setModal('new')} title="Neuer Anruf" aria-label="Neuer Anruf">
          <PhoneCall size={20} />
        </button>
        <button className="icon-btn" onClick={(e) => headMenu.openAt(e.currentTarget, undefined)} aria-label="Menü">
          <EllipsisVertical size={20} />
        </button>
      </div>
      <div className="search">
        <Search size={17} />
        <input placeholder={t('Suchen …')} value={query} onChange={(e) => setQuery(e.target.value)} aria-label={t('Suchen')} />
      </div>
      <div className="chips" role="tablist">
        <button className={`chip${filter === 'all' ? ' active' : ''}`} onClick={() => setFilter('all')}>
          Alle
        </button>
        <button className={`chip${filter === 'missed' ? ' active' : ''}`} onClick={() => setFilter('missed')}>
          Verpasst
        </button>
      </div>
      <div className="pane-body scroll">
        {callLinks && (
          <button className="list-item" onClick={() => void createLink()}>
            <div className="avatar center" style={{ width: 46, height: 46, background: 'var(--grad)', color: '#fff', borderRadius: '50%' }}>
              <Link2 size={22} />
            </div>
            <div className="body">
              <div className="name">Anruflink erstellen</div>
              <div className="preview">Teile einen Link für deinen Verda-Anruf – auch für Gäste ohne Konto</div>
            </div>
          </button>
        )}

        {running.length > 0 && <div className="section-title">Laufende Anrufe</div>}
        {running.map((e) => (
          <div className="list-item" key={`r${e.id}`}>
            <Avatar name={entryTitle(e)} id={e.chatId ?? e.id} url={e.chatId ? useChats.getState().chats[e.chatId]?.avatarUrl : e.participants[0]?.avatarThumbUrl} />
            <div className="body">
              <div className="name">{entryTitle(e)}</div>
              <div className="preview live">{e.media === 'video' ? 'Videoanruf' : 'Sprachanruf'} läuft</div>
            </div>
            <button className="btn small" onClick={() => void (e.link ? joinLinkCall(linkCode(e.link), e.media === 'video') : joinExisting(e, { video: e.media === 'video' }))}>
              Beitreten
            </button>
          </div>
        ))}

        {list && <div className="section-title">{filter === 'missed' ? 'Verpasste Anrufe' : 'Zuletzt'}</div>}
        {!list && <SkeletonList rows={4} />}
        {list && !shown.length && <EmptyState icon={<Phone size={40} />} title={filter === 'missed' ? 'Keine verpassten Anrufe' : 'Noch keine Anrufe'} text="Starte einen Anruf über das Hörer-Symbol oben oder in einem Chat." />}
        {shown.map((e) => {
          const missed = e.outcome === 'missed';
          const name = entryTitle(e);
          const avatarUrl = e.chatId && useChats.getState().chats[e.chatId]?.type === 'group' ? useChats.getState().chats[e.chatId]?.avatarUrl : e.participants[0]?.avatarThumbUrl;
          return (
            <div
              key={e.id}
              className="list-item"
              role="button"
              tabIndex={0}
              onClick={() => (e.chatId ? nav(`/chats/${e.chatId}`) : e.link ? setModal({ link: e.link }) : undefined)}
              onContextMenu={(ev) => rowMenu.open(ev, e)}
            >
              <Avatar name={name} id={e.chatId ?? e.participants[0]?.id ?? e.id} url={avatarUrl} />
              <div className="body">
                <div className="line1">
                  <span className="name" style={missed ? { color: 'var(--danger)' } : undefined}>
                    {name}
                  </span>
                </div>
                <div className="line2">
                  <span className="preview">
                    {missed ? <PhoneMissed size={15} color="var(--danger)" /> : e.direction === 'incoming' ? <ArrowDownLeft size={15} color={e.outcome === 'completed' ? 'var(--brand)' : 'var(--danger)'} /> : <ArrowUpRight size={15} color={e.outcome === 'completed' ? 'var(--brand)' : 'var(--text-3)'} />}
                    {listTime(e.createdAt)}
                    {e.duration ? ` · ${duration(e.duration)}` : ''}
                    {OUTCOME[e.outcome] ? ` · ${OUTCOME[e.outcome]}` : ''}
                    {e.guests ? ` · ${e.guests} Gast${e.guests > 1 ? 'e' : ''}` : ''}
                  </span>
                </div>
              </div>
              <button
                className="icon-btn brand"
                onClick={(ev) => {
                  ev.stopPropagation();
                  callBack(e, e.media);
                }}
                aria-label={e.media === 'video' ? 'Videoanruf' : 'Sprachanruf'}
                title={e.media === 'video' ? 'Videoanruf' : 'Sprachanruf'}
              >
                {e.media === 'video' ? <Video size={20} /> : <Phone size={20} />}
              </button>
              <button
                className="icon-btn"
                onClick={(ev) => {
                  ev.stopPropagation();
                  rowMenu.openAt(ev.currentTarget, e);
                }}
                aria-label="Optionen"
              >
                <EllipsisVertical size={18} />
              </button>
            </div>
          );
        })}
        <p className="small muted" style={{ textAlign: 'center', padding: '12px 20px 24px' }}>
          🔒 Deine Anrufe sind Ende-zu-Ende-verschlüsselt.
        </p>
      </div>
      {rowMenu.menu && (
        <Menu
          x={rowMenu.menu.x}
          y={rowMenu.menu.y}
          onClose={rowMenu.close}
          items={[
            { label: 'Sprachanruf', icon: <Phone size={18} />, onClick: () => callBack(rowMenu.menu!.data, 'audio') },
            { label: 'Videoanruf', icon: <Video size={18} />, onClick: () => callBack(rowMenu.menu!.data, 'video') },
            { label: 'Anruflink anzeigen', icon: <Link2 size={18} />, onClick: () => setModal({ link: rowMenu.menu!.data.link! }), hidden: !rowMenu.menu.data.link },
            'sep',
            { label: 'Aus Anrufliste entfernen', icon: <Trash2 size={18} />, danger: true, onClick: () => void remove(rowMenu.menu!.data) },
          ]}
        />
      )}
      {headMenu.menu && (
        <Menu
          x={headMenu.menu.x}
          y={headMenu.menu.y}
          onClose={headMenu.close}
          items={[
            { label: 'Anruflink erstellen', icon: <Link2 size={18} />, onClick: () => void createLink() },
            { label: 'Anrufliste leeren', icon: <Trash2 size={18} />, danger: true, onClick: () => void clearAll() },
          ]}
        />
      )}
      {modal === 'new' && <NewCallModal onClose={() => setModal(null)} />}
      {modal && typeof modal === 'object' && <CallLinkModal link={modal.link} onClose={() => setModal(null)} />}
    </>
  );
}
