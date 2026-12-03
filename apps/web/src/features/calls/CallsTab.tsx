/** Calls tab: call history, start new calls, call links, rejoin running group calls. */
import { useEffect, useState } from 'react';
import { EllipsisVertical, Link2, Phone, PhoneIncoming, PhoneMissed, PhoneOutgoing, Search, Trash2, Users, Video, X, Copy, Share2 } from 'lucide-react';
import { api, errorText } from '../../lib/api';
import { on } from '../../lib/bus';
import { toast, useChats } from '../../lib/store';
import { duration, listTime, profileName, chatTitle } from '../../lib/format';
import { Avatar, EmptyState, Menu, Modal, QR, Spinner, confirmDialog, useLongPress, useMenu } from '../../components/ui';
import { joinCallLink, joinExisting, startCall, useCall, type CallInfo } from '../../lib/call';
import { PeoplePicker } from '../chats/NewChat';
import type { PublicProfile } from '../../lib/types';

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

function entryTitle(e: HistoryEntry) {
  if (e.chatId && e.isGroup && useChats.getState().chats[e.chatId]) return chatTitle(e.chatId);
  if (e.participants.length) return e.participants.map((p) => profileName(p)).join(', ') + (e.guests ? ` + ${e.guests} Gast${e.guests > 1 ? 'e' : ''}` : '');
  if (e.link) return 'Anruflink';
  return 'Anruf';
}

function outcomeText(e: HistoryEntry) {
  const d = e.duration ? ` · ${duration(e.duration)}` : '';
  if (e.outcome === 'missed') return 'Verpasst';
  if (e.outcome === 'declined') return e.direction === 'incoming' ? 'Abgelehnt' : 'Abgelehnt von Empfänger';
  if (e.outcome === 'unanswered') return 'Nicht angenommen';
  if (e.status === 'active' || e.status === 'ringing') return 'Läuft gerade';
  return (e.direction === 'incoming' ? 'Eingehend' : 'Ausgehend') + d;
}

export function NewCallModal({ onClose }: { onClose: () => void }) {
  const [sel, setSel] = useState<string[]>([]);
  return (
    <Modal
      title="Neuer Anruf"
      onClose={onClose}
      footer={
        <>
          <button className="btn secondary" disabled={!sel.length} onClick={() => (onClose(), void startCall({ userIds: sel }, 'audio'))}>
            <Phone size={17} /> Sprachanruf
          </button>
          <button className="btn" disabled={!sel.length} onClick={() => (onClose(), void startCall({ userIds: sel }, 'video'))}>
            <Video size={17} /> Videoanruf
          </button>
        </>
      }
    >
      <p className="small muted" style={{ marginTop: 0 }}>Wähle bis zu 31 Personen. Ab drei Teilnehmenden wird ein Gruppenanruf gestartet.</p>
      <PeoplePicker selected={sel} onChange={(ids) => setSel(ids.slice(0, 31))} />
    </Modal>
  );
}

export function CallLinkModal({ onClose, chatId }: { onClose: () => void; chatId?: string }) {
  const [media, setMedia] = useState<'audio' | 'video'>('video');
  const [hours, setHours] = useState(24 * 7);
  const [link, setLink] = useState<CallInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const create = async () => {
    setBusy(true);
    try {
      setLink(await api<CallInfo>('/calls/link', { body: { media, chatId, expiresInHours: hours } }));
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title="Anruflink erstellen" onClose={onClose}>
      {!link ? (
        <>
          <p className="muted" style={{ marginTop: 0, lineHeight: 1.5 }}>
            Jeder mit dem Link kann dem Anruf beitreten – auch ohne Verda-Konto als Gast im Browser. Teile ihn nur mit Personen, denen du vertraust.
          </p>
          <div className="field">
            <label>Anrufart</label>
            <div className="chips" style={{ padding: 0 }}>
              <button className={`chip${media === 'video' ? ' active' : ''}`} onClick={() => setMedia('video')}>
                Video
              </button>
              <button className={`chip${media === 'audio' ? ' active' : ''}`} onClick={() => setMedia('audio')}>
                Sprache
              </button>
            </div>
          </div>
          <div className="field">
            <label>Gültig für</label>
            <select className="select" value={hours} onChange={(e) => setHours(Number(e.target.value))}>
              <option value={1}>1 Stunde</option>
              <option value={24}>1 Tag</option>
              <option value={24 * 7}>7 Tage</option>
              <option value={24 * 30}>30 Tage</option>
            </select>
          </div>
          <button className="btn block" onClick={create} disabled={busy}>
            {busy ? <Spinner size={18} /> : <Link2 size={18} />} Link erstellen
          </button>
        </>
      ) : (
        <div className="col" style={{ alignItems: 'center', gap: 14 }}>
          <QR value={link.link!} size={200} />
          <div className="card" style={{ width: '100%', wordBreak: 'break-all', fontSize: 14 }}>{link.link}</div>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
            <button
              className="btn secondary"
              onClick={async () => {
                await navigator.clipboard.writeText(link.link!).catch(() => {});
                toast('Link kopiert', 'success');
              }}
            >
              <Copy size={17} /> Kopieren
            </button>
            {'share' in navigator && (
              <button className="btn secondary" onClick={() => void navigator.share({ title: 'Verda-Anruf', url: link.link! }).catch(() => {})}>
                <Share2 size={17} /> Teilen
              </button>
            )}
            <button
              className="btn"
              onClick={async () => {
                onClose();
                await joinCallLink(link.link!.split('/call/')[1], link.media === 'video');
              }}
            >
              <Phone size={17} /> Jetzt beitreten
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}

export default function CallsTab() {
  const [list, setList] = useState<HistoryEntry[] | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'missed'>('all');
  const [newCall, setNewCall] = useState(false);
  const [linkModal, setLinkModal] = useState(false);
  const header = useMenu();
  const item = useMenu<HistoryEntry>();
  const phase = useCall((s) => s.phase);

  const load = async () => {
    try {
      const l = await api<HistoryEntry[]>('/calls');
      useChats.getState().setProfiles(l.flatMap((e) => e.participants));
      setList(l);
    } catch (e) {
      toast(errorText(e), 'error');
      setList((x) => x ?? []);
    }
  };
  useEffect(() => {
    void load();
    const offs = [on('ws:call:ended', () => setTimeout(load, 600)), on('ws:call:incoming', () => setTimeout(load, 600))];
    return () => offs.forEach((f) => f());
  }, []);
  useEffect(() => {
    if (phase === 'idle') void load();
  }, [phase]);

  const remove = async (e: HistoryEntry) => {
    await api(`/calls/${e.id}`, { method: 'DELETE' }).catch(() => {});
    setList((l) => l?.filter((x) => x.id !== e.id) ?? null);
  };

  const callBack = (e: HistoryEntry, media: 'audio' | 'video') => {
    if ((e.status === 'active' || e.status === 'ringing') && e.isGroup) return void joinExisting(e, { video: media === 'video' });
    if (e.link && !e.participants.length) return void joinCallLink(e.link.split('/call/')[1], media === 'video');
    if (e.chatId && e.isGroup) return void startCall({ chatId: e.chatId }, media);
    const ids = e.participants.map((p) => p.id);
    if (!ids.length) return toast('Für diesen Anruf ist kein Rückruf möglich');
    void startCall(e.chatId && !e.isGroup ? { chatId: e.chatId } : { userIds: ids }, media);
  };

  const shown = (list ?? []).filter((e) => (filter === 'missed' ? e.outcome === 'missed' : true)).filter((e) => !query || entryTitle(e).toLowerCase().includes(query.toLowerCase()));
  const running = shown.filter((e) => e.isGroup && (e.status === 'active' || e.status === 'ringing'));

  return (
    <>
      <div className="pane-header">
        <h1>Anrufe</h1>
        <button className="icon-btn" title="Neuer Anruf" aria-label="Neuer Anruf" onClick={() => setNewCall(true)}>
          <Phone size={20} />
        </button>
        <button className="icon-btn" aria-label="Menü" onClick={(e) => header.openAt(e.currentTarget, undefined)}>
          <EllipsisVertical size={20} />
        </button>
      </div>
      <div className="search">
        <Search size={17} />
        <input placeholder="Anrufe durchsuchen" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Anrufe durchsuchen" />
        {query && (
          <button className="icon-btn" style={{ width: 28, height: 28 }} onClick={() => setQuery('')} aria-label="Suche leeren">
            <X size={16} />
          </button>
        )}
      </div>
      <div className="chips">
        <button className={`chip${filter === 'all' ? ' active' : ''}`} onClick={() => setFilter('all')}>
          Alle
        </button>
        <button className={`chip${filter === 'missed' ? ' active' : ''}`} onClick={() => setFilter('missed')}>
          Verpasst
        </button>
      </div>
      <div className="pane-body scroll">
        <button className="list-item" onClick={() => setLinkModal(true)}>
          <div className="avatar" style={{ width: 46, height: 46, background: 'var(--brand)', color: '#fff' }}>
            <Link2 size={22} />
          </div>
          <div className="body">
            <div className="line1">
              <span className="name">Anruflink erstellen</span>
            </div>
            <div className="line2">
              <span className="preview">Teile einen Link für deinen Verda-Anruf</span>
            </div>
          </div>
        </button>
        {running.length > 0 && <div className="section-title" style={{ padding: '12px 16px 4px' }}>Laufende Anrufe</div>}
        {running.map((e) => (
          <div key={`run-${e.id}`} className="list-item" style={{ cursor: 'default' }}>
            <Avatar name={entryTitle(e)} id={e.chatId ?? e.id} />
            <div className="body">
              <div className="line1">
                <span className="name">{entryTitle(e)}</span>
              </div>
              <div className="line2">
                <span className="preview brand-text">{e.media === 'video' ? 'Videoanruf' : 'Sprachanruf'} läuft</span>
              </div>
            </div>
            <button className="btn small" onClick={() => void joinExisting(e, { video: e.media === 'video' })}>
              Beitreten
            </button>
          </div>
        ))}
        <div className="section-title" style={{ padding: '12px 16px 4px' }}>Zuletzt</div>
        {list === null ? (
          <div className="center pad">
            <Spinner />
          </div>
        ) : shown.length === 0 ? (
          <EmptyState icon={<Phone size={36} />} title={filter === 'missed' ? 'Keine verpassten Anrufe' : 'Noch keine Anrufe'} text="Starte einen Sprach- oder Videoanruf über das Telefon-Symbol oder direkt aus einem Chat." />
        ) : (
          shown.map((e) => <HistoryRow key={e.id} e={e} onCall={callBack} onMenu={(ev) => item.open(ev, e)} />)
        )}
      </div>
      {header.menu && (
        <Menu
          x={header.menu.x}
          y={header.menu.y}
          onClose={header.close}
          items={[
            { label: 'Neuer Anruf', icon: <Phone size={18} />, onClick: () => setNewCall(true) },
            { label: 'Anruflink erstellen', icon: <Link2 size={18} />, onClick: () => setLinkModal(true) },
            {
              label: 'Anrufliste leeren',
              icon: <Trash2 size={18} />,
              danger: true,
              onClick: async () => {
                if (!(await confirmDialog('Anrufliste leeren?', 'Alle Einträge werden aus deiner Anrufliste entfernt.', { danger: true, confirmLabel: 'Leeren' }))) return;
                await api('/calls', { method: 'DELETE' });
                setList([]);
              },
            },
          ]}
        />
      )}
      {item.menu && (
        <Menu
          x={item.menu.x}
          y={item.menu.y}
          onClose={item.close}
          items={[
            { label: 'Sprachanruf', icon: <Phone size={18} />, onClick: () => callBack(item.menu!.data, 'audio') },
            { label: 'Videoanruf', icon: <Video size={18} />, onClick: () => callBack(item.menu!.data, 'video') },
            {
              label: 'Link kopieren',
              icon: <Copy size={18} />,
              hidden: !item.menu.data.link,
              onClick: async () => {
                await navigator.clipboard.writeText(item.menu!.data.link!).catch(() => {});
                toast('Link kopiert', 'success');
              },
            },
            { label: 'Aus Anrufliste löschen', icon: <Trash2 size={18} />, danger: true, onClick: () => void remove(item.menu!.data) },
          ]}
        />
      )}
      {newCall && <NewCallModal onClose={() => setNewCall(false)} />}
      {linkModal && <CallLinkModal onClose={() => setLinkModal(false)} />}
    </>
  );
}

function HistoryRow({ e, onCall, onMenu }: { e: HistoryEntry; onCall: (e: HistoryEntry, media: 'audio' | 'video') => void; onMenu: (ev: { clientX: number; clientY: number }) => void }) {
  const lp = useLongPress(onMenu);
  const title = entryTitle(e);
  const missed = e.outcome === 'missed';
  const Icon = missed ? PhoneMissed : e.direction === 'incoming' ? PhoneIncoming : PhoneOutgoing;
  const first = e.participants[0];
  const avatar = e.isGroup && e.chatId ? useChats.getState().chats[e.chatId]?.avatarUrl : (first?.avatarThumbUrl ?? first?.avatarUrl);
  return (
    <div className="list-item" {...lp} role="listitem">
      <Avatar name={title} url={avatar} id={e.isGroup ? (e.chatId ?? e.id) : (first?.id ?? e.id)} />
      <div className="body">
        <div className="line1">
          <span className="name" style={missed ? { color: 'var(--danger)' } : undefined}>
            {title}
          </span>
          <span className="time">{listTime(e.createdAt)}</span>
        </div>
        <div className="line2">
          <span className="preview" style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
            <Icon size={14} color={missed ? 'var(--danger)' : 'var(--brand)'} />
            {e.isGroup && <Users size={14} />}
            {outcomeText(e)}
          </span>
        </div>
      </div>
      <button className="icon-btn brand" aria-label={e.media === 'video' ? 'Videoanruf' : 'Sprachanruf'} title="Zurückrufen" onClick={() => onCall(e, e.media)}>
        {e.media === 'video' ? <Video size={20} /> : <Phone size={20} />}
      </button>
    </div>
  );
}
