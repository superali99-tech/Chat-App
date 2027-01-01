import { useEffect, useMemo, useState } from 'react';
import {
  Bookmark,
  BookmarkX,
  CheckSquare,
  Copy,
  Download,
  Flag,
  Forward,
  Info,
  Languages,
  Pencil,
  Pin,
  PinOff,
  Reply,
  Search,
  Star,
  StarOff,
  Trash2,
  Check,
} from 'lucide-react';
import { Avatar, Modal, Spinner, choiceDialog, type MenuItem, SkeletonList } from '../../components/ui';
import { api, errorText } from '../../lib/api';
import {
  EDIT_WINDOW_MS,
  REVOKE_WINDOW_MS,
  contentOf,
  deleteForEveryone,
  deleteForMe,
  keepMessage,
  pinMessage,
  react,
  sendContent,
  setStarred,
} from '../../lib/messaging';
import { chatTitle, mentionText, previewText, profileName, senderName, timeShort, listTime } from '../../lib/format';
import { useApp, useChats, toast } from '../../lib/store';
import { getMedia, putMedia } from '../../lib/db';
import { saveBlob, extFor, uploadEncrypted, downloadMedia } from '../../lib/media';
import { aiAssist, aiInChatsAllowed } from '../../lib/ai';
import { report } from '../../lib/chatActions';
import type { ChatSummary, LocalMessage } from '../../lib/types';

export function canEdit(m: LocalMessage, me: string | null) {
  return (
    m.senderId === me &&
    !m.system &&
    !m.deletedForEveryone &&
    !m.forwarded &&
    !m.viewOnce &&
    (m.type === 'text' || (!!m.media && ['image', 'video', 'file', 'gif'].includes(m.type))) &&
    Date.now() - m.ts < EDIT_WINDOW_MS &&
    m.status !== 'failed'
  );
}

export function textOf(m: LocalMessage) {
  return mentionText(m.type === 'text' ? m.text : m.caption ?? m.text ?? '');
}

/** Forward a message as a new, separately encrypted message. */
export async function forwardTo(chatId: string, m: LocalMessage) {
  const c = contentOf(m);
  delete c.effect;
  delete c.replyTo;
  delete c.mentions;
  delete c.album;
  if (c.text) c.text = mentionText(c.text);
  if (c.caption) c.caption = mentionText(c.caption);
  c.forwarded = (m.forwarded ?? 0) + 1;
  if (c.location?.liveUntil) c.location = { lat: m.live?.lat ?? c.location.lat, lng: m.live?.lng ?? c.location.lng, name: 'Standort' };
  if (c.media) {
    const local = c.media.id.startsWith('local:');
    let blob = await getMedia(c.media.id);
    // media that is older than ~3 weeks may already be deleted on the server → upload a fresh encrypted copy
    if (local || Date.now() - m.ts > 20 * 86400_000) {
      if (!blob) blob = await downloadMedia(c.media, m.chatId);
      const up = await uploadEncrypted(blob);
      c.media = { ...c.media, id: up.id, key: up.key, sha256: up.sha256, size: up.size };
    }
    if (blob) await putMedia(c.media.id, blob, chatId);
  }
  return sendContent(chatId, c);
}

export async function deleteDialog(list: LocalMessage[], me: string | null) {
  const canAll = list.every((m) => m.senderId === me && !m.deletedForEveryone && Date.now() - m.ts < REVOKE_WINDOW_MS && m.type !== 'system' && m.type !== 'notice');
  const choices = [
    ...(canAll ? [{ value: 'all', label: 'Für alle löschen' }] : []),
    { value: 'me', label: 'Für mich löschen' },
  ];
  const v = await choiceDialog(list.length > 1 ? `${list.length} Nachrichten löschen?` : 'Nachricht löschen?', choices, canAll ? 'Für alle löschen entfernt die Nachricht auch bei allen Empfängern.' : undefined);
  if (!v) return false;
  try {
    if (v === 'all') for (const m of list) await deleteForEveryone(m);
    else await deleteForMe(list[0].chatId, list.map((m) => m.id));
    return true;
  } catch (e) {
    toast(errorText(e), 'error');
    return false;
  }
}

export interface MessageMenuContext {
  chat: ChatSummary;
  me: string | null;
  onReply: (m: LocalMessage) => void;
  onForward: (list: LocalMessage[]) => void;
  onSelect: (m: LocalMessage) => void;
  onInfo: (m: LocalMessage) => void;
  onEdit: (m: LocalMessage) => void;
  onTranslated: (m: LocalMessage, text: string) => void;
}

export function messageMenu(m: LocalMessage, ctx: MessageMenuContext): (MenuItem | 'sep')[] {
  const mine = m.senderId === ctx.me;
  const deleted = !!m.deletedForEveryone || m.type === 'deleted';
  const special = deleted || m.type === 'undecryptable';
  const text = textOf(m);
  const pinned = !!m.pinned && m.pinned.until > Date.now();
  const isGroupAdmin = ctx.chat.me.role !== 'member';
  const canPin = ctx.chat.type !== 'group' || !ctx.chat.settings?.onlyAdminsEditInfo || isGroupAdmin;
  return [
    { label: 'Antworten', icon: <Reply size={18} />, onClick: () => ctx.onReply(m), hidden: special || ctx.chat.me.left },
    { label: 'Kopieren', icon: <Copy size={18} />, onClick: () => void navigator.clipboard.writeText(text).then(() => toast('Kopiert')), hidden: special || !text },
    { label: 'Weiterleiten', icon: <Forward size={18} />, onClick: () => ctx.onForward([m]), hidden: special || !!m.viewOnce || m.type === 'order' },
    {
      label: m.starred ? 'Markierung entfernen' : 'Markieren',
      icon: m.starred ? <StarOff size={18} /> : <Star size={18} />,
      onClick: () => void setStarred(m.chatId, [m.id], !m.starred),
      hidden: special,
    },
    {
      label: pinned ? 'Loslösen' : 'Anheften',
      icon: pinned ? <PinOff size={18} /> : <Pin size={18} />,
      onClick: async () => {
        if (pinned) return void pinMessage(m, false);
        const d = await choiceDialog('Wie lange anheften?', [
          { value: '1', label: '24 Stunden' },
          { value: '7', label: '7 Tage' },
          { value: '30', label: '30 Tage' },
        ]);
        if (d) await pinMessage(m, true, Number(d));
      },
      hidden: special || !canPin || !m.seq,
    },
    {
      label: m.keep ? 'Nicht mehr behalten' : 'Im Chat behalten',
      icon: m.keep ? <BookmarkX size={18} /> : <Bookmark size={18} />,
      onClick: () => void keepMessage(m, !m.keep),
      hidden: special || (!m.expiresAt && !m.keep),
    },
    { label: 'Bearbeiten', icon: <Pencil size={18} />, onClick: () => ctx.onEdit(m), hidden: !canEdit(m, ctx.me) },
    {
      label: 'Übersetzen (KI)',
      icon: <Languages size={18} />,
      onClick: async () => {
        try {
          const lang = navigator.language?.startsWith('de') ? 'Deutsch' : 'Englisch';
          const r = await aiAssist('translate', { text, targetLanguage: lang });
          if (r) ctx.onTranslated(m, r.text);
        } catch (e) {
          toast(errorText(e), 'error');
        }
      },
      hidden: special || !text || !aiInChatsAllowed(),
    },
    {
      label: 'Speichern',
      icon: <Download size={18} />,
      onClick: async () => {
        try {
          const blob = await downloadMedia(m.media!, m.chatId);
          saveBlob(blob, m.media!.name ?? `verda-${new Date(m.ts).toISOString().slice(0, 19).replace(/[:T]/g, '-')}.${extFor(m.media!.mime)}`);
        } catch (e) {
          toast(errorText(e), 'error');
        }
      },
      hidden: special || !m.media || !!m.viewOnce,
    },
    { label: 'Info', icon: <Info size={18} />, onClick: () => ctx.onInfo(m), hidden: !mine || special || ctx.chat.type === 'self' },
    { label: 'Auswählen', icon: <CheckSquare size={18} />, onClick: () => ctx.onSelect(m) },
    'sep',
    {
      label: 'Melden',
      icon: <Flag size={18} />,
      danger: true,
      onClick: () => void report(ctx.chat.type === 'group' ? 'group' : 'user', ctx.chat.type === 'group' ? ctx.chat.id : m.senderId, { chatId: ctx.chat.id, evidence: [m] }),
      hidden: mine || ctx.chat.type === 'self',
    },
    { label: 'Löschen', icon: <Trash2 size={18} />, danger: true, onClick: () => void deleteDialog([m], ctx.me) },
  ];
}

/* ───────────── modals ───────────── */

interface Receipt {
  userId: string;
  deliveredAt: string | null;
  readAt: string | null;
  playedAt: string | null;
}

export function MessageInfoModal({ m, onClose }: { m: LocalMessage; onClose: () => void }) {
  const [info, setInfo] = useState<{ sentAt: string; recipients: Receipt[]; memberCount: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const profiles = useChats((s) => s.profiles);
  useEffect(() => {
    if (!m.seq) return setErr('Die Nachricht wurde noch nicht an den Server gesendet.');
    api(`/chats/${m.chatId}/messages/${m.id}/info`)
      .then(setInfo)
      .catch((e) => setErr(errorText(e)));
  }, [m]);
  const section = (title: string, list: Receipt[], key: 'readAt' | 'deliveredAt' | 'playedAt') =>
    list.length > 0 && (
      <>
        <div className="section-title">{title}</div>
        {list.map((r) => (
          <div key={r.userId + key} className="list-item" style={{ cursor: 'default' }}>
            <Avatar name={profileName(profiles[r.userId])} url={profiles[r.userId]?.avatarThumbUrl} id={r.userId} size={36} />
            <div className="body name">{senderName(r.userId)}</div>
            <span className="tiny muted">{r[key] ? listTime(r[key]) + ' ' + timeShort(r[key]!) : ''}</span>
          </div>
        ))}
      </>
    );
  const played = info?.recipients.filter((r) => r.playedAt) ?? [];
  const read = info?.recipients.filter((r) => r.readAt && !r.playedAt) ?? [];
  const delivered = info?.recipients.filter((r) => r.deliveredAt && !r.readAt && !r.playedAt) ?? [];
  const pending = info ? info.memberCount - (played.length + read.length + delivered.length) : 0;
  return (
    <Modal title="Nachrichteninfo" onClose={onClose}>
      <div className="quote" style={{ cursor: 'default' }}>
        <div className="q-text" style={{ whiteSpace: 'normal' }}>{previewText(m)}</div>
      </div>
      {err && <p className="muted small">{err}</p>}
      {!info && !err && <SkeletonList rows={2} />}
      {info && (
        <>
          <p className="tiny muted">Gesendet: {new Date(info.sentAt).toLocaleString()}</p>
          {section(m.type === 'voice' || m.type === 'videonote' ? 'Abgespielt' : 'Geöffnet', played, 'playedAt')}
          {section('Gelesen', read, 'readAt')}
          {section('Zugestellt', delivered, 'deliveredAt')}
          {pending > 0 && <p className="tiny muted">Noch nicht zugestellt: {pending}</p>}
          <p className="tiny muted">Lesebestätigungen werden nur angezeigt, wenn Empfänger sie aktiviert haben.</p>
        </>
      )}
    </Modal>
  );
}

export function ForwardModal({ messages, onClose, onDone }: { messages: LocalMessage[]; onClose: () => void; onDone?: (chatIds: string[]) => void }) {
  const chats = useChats((s) => s.chats);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const frequent = messages.some((m) => (m.forwarded ?? 0) >= 5);
  const max = frequent ? 1 : 5;
  const list = useMemo(
    () =>
      Object.values(chats)
        .filter((c) => !c.me.left && (!q || chatTitle(c.id).toLowerCase().includes(q.toLowerCase())))
        .sort((a, b) => (b.lastMessageAt ?? b.createdAt).localeCompare(a.lastMessageAt ?? a.createdAt)),
    [chats, q],
  );
  const send = async () => {
    setBusy(true);
    try {
      for (const chatId of sel) for (const m of [...messages].sort((a, b) => a.ts - b.ts)) await forwardTo(chatId, m);
      toast(sel.length === 1 ? 'Weitergeleitet' : `An ${sel.length} Chats weitergeleitet`, 'success');
      onDone?.(sel);
      onClose();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={`Weiterleiten an …`}
      onClose={onClose}
      footer={
        <button className="btn" disabled={!sel.length || busy} onClick={send}>
          {busy ? <Spinner size={18} /> : <Forward size={18} />} Senden ({sel.length})
        </button>
      }
    >
      {frequent && <div className="notice warn small" style={{ marginBottom: 10 }}>Häufig weitergeleitete Nachrichten können nur an einen Chat gleichzeitig weitergeleitet werden.</div>}
      <div className="search" style={{ margin: '0 0 8px' }}>
        <Search size={17} />
        <input autoFocus placeholder="Suchen" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {list.map((c) => {
        const on = sel.includes(c.id);
        return (
          <button
            key={c.id}
            className="list-item"
            onClick={() => setSel(on ? sel.filter((x) => x !== c.id) : sel.length >= max ? (max === 1 ? [c.id] : sel) : [...sel, c.id])}
          >
            <Avatar name={chatTitle(c.id)} url={c.type === 'direct' ? (c.peer?.avatarThumbUrl ?? c.peer?.avatarUrl) : c.avatarUrl} id={c.peer?.id ?? c.id} size={40} />
            <div className="body name">{chatTitle(c.id)}</div>
            <span className={`check${on ? ' on' : ''}`}>{on && <Check size={14} />}</span>
          </button>
        );
      })}
    </Modal>
  );
}

export function ReactionsModal({ m, onClose }: { m: LocalMessage; onClose: () => void }) {
  const me = useApp((s) => s.userId);
  const profiles = useChats((s) => s.profiles);
  const entries = Object.entries(m.reactions ?? {}).sort((a, b) => b[1].at - a[1].at);
  const emojis = [...new Set(entries.map(([, r]) => r.emoji))];
  const [tab, setTab] = useState<string>('all');
  const shown = entries.filter(([, r]) => tab === 'all' || r.emoji === tab);
  return (
    <Modal title={`${entries.length} Reaktionen`} onClose={onClose}>
      <div className="chips" style={{ padding: '0 0 8px' }}>
        <button className={`chip${tab === 'all' ? ' active' : ''}`} onClick={() => setTab('all')}>
          Alle {entries.length}
        </button>
        {emojis.map((e) => (
          <button key={e} className={`chip${tab === e ? ' active' : ''}`} onClick={() => setTab(e)}>
            {e} {entries.filter(([, r]) => r.emoji === e).length}
          </button>
        ))}
      </div>
      {shown.map(([uid, r]) => (
        <button
          key={uid}
          className="list-item"
          onClick={() => {
            if (uid === me) {
              void react(m, null);
              onClose();
            }
          }}
        >
          <Avatar name={profileName(profiles[uid])} url={profiles[uid]?.avatarThumbUrl} id={uid} size={38} />
          <div className="body">
            <div className="name">{uid === me ? 'Du' : senderName(uid)}</div>
            {uid === me && <div className="tiny muted">Tippe, um zu entfernen</div>}
          </div>
          <span style={{ fontSize: 22 }}>{r.emoji}</span>
        </button>
      ))}
    </Modal>
  );
}

export function PollVotesModal({ m, onClose }: { m: LocalMessage; onClose: () => void }) {
  const profiles = useChats((s) => s.profiles);
  const votes = m.votes ?? {};
  return (
    <Modal title="Umfrageergebnisse" onClose={onClose}>
      <h4 style={{ marginTop: 0 }}>{m.poll?.question}</h4>
      {m.poll?.options.map((o, i) => {
        const who = Object.entries(votes)
          .filter(([, v]) => v.includes(i))
          .map(([u]) => u);
        return (
          <div key={i} style={{ marginBottom: 12 }}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <b>{o}</b>
              <span className="tiny muted">{who.length} Stimme(n)</span>
            </div>
            {who.map((u) => (
              <div key={u} className="row small" style={{ padding: '4px 0' }}>
                <Avatar name={profileName(profiles[u])} url={profiles[u]?.avatarThumbUrl} id={u} size={26} /> {senderName(u)}
              </div>
            ))}
          </div>
        );
      })}
    </Modal>
  );
}
