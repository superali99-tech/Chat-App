import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Ban,
  Bell,
  BellOff,
  Camera,
  ChevronRight,
  Copy,
  Crown,
  FileText,
  Flag,
  Heart,
  Image as ImageIcon,
  Link2,
  Lock,
  LogOut,
  MessageSquare,
  Palette,
  ChartColumn,
  Pencil,
  Phone,
  QrCode,
  RefreshCw,
  Search,
  Share2,
  ShieldCheck,
  Star,
  Timer,
  Trash2,
  UserPlus,
  Users,
  Video,
  X,
  ScanLine,
  Check,
} from 'lucide-react';
import { Avatar, Menu, Modal, QR, Section, SettingRow, Spinner, Toggle, choiceDialog, confirmDialog, promptDialog, type MenuItem, SkeletonList } from '../../components/ui';
import { QrScanner } from '../../components/QrScanner';
import { api, errorText, cachedGet } from '../../lib/api';
import { useApp, useChats, toast } from '../../lib/store';
import { chatTitle, disappearingLabel, lastSeenText, listTime, mentionText, previewText, profileName, senderName, URL_RE } from '../../lib/format';
import { blockUser, deleteChat, leaveGroup, muteDialog, openDirectChat, report, setChatState } from '../../lib/chatActions';
import { computeSafetyNumber, identityInfo, setVerified } from '../../lib/e2ee';
import { mediaMessages, searchMessages, starredMessages } from '../../lib/db';
import { getLockConfig } from '../../lib/applock';
import { MediaViewer } from '../../components/MediaViewer';
import { useMediaUrl } from '../../components/useMedia';
import { PeoplePicker } from './NewChat';
import { startCall } from '../calls/CallLayer';
import type { ChatDetails, ChatSummary, DeviceKeyInfo, LocalMessage, PublicProfile } from '../../lib/types';
import { BusinessInfo, CatalogModal } from '../business/shop';
import { PlusCrown } from '../plus/Plus';
import { ChatStatsModal } from '../plus/ChatStats';
import { PLUS_WALLPAPERS, requirePlus, usePlus } from '../../lib/plus';

/* ───────────── shared dialogs ───────────── */

export async function disappearingDialog(chat: ChatSummary) {
  const v = await choiceDialog(
    'Selbstlöschende Nachrichten',
    [0, 86400, 7 * 86400, 90 * 86400].map((s) => ({ value: String(s), label: `${disappearingLabel(s)}${s === chat.disappearingSeconds ? ' ✓' : ''}` })),
    'Neue Nachrichten verschwinden nach der gewählten Zeit aus dem Chat. Empfänger können Nachrichten trotzdem kopieren oder Bildschirmfotos machen.',
  );
  if (v === null) return;
  try {
    await api(`/chats/${chat.id}`, { method: 'PATCH', body: { disappearingSeconds: Number(v) } });
    useChats.getState().patchChat(chat.id, { disappearingSeconds: Number(v) });
  } catch (e) {
    toast(errorText(e), 'error');
  }
}

export const WALLPAPERS = [
  '',
  '#e7f3ec',
  '#d9ecf7',
  '#f6ead7',
  '#efe3f6',
  '#1b2a24',
  '#10202a',
  'linear-gradient(160deg,#c8f0dc,#e6f7ff)',
  'linear-gradient(160deg,#ffe3d3,#fff6c9)',
  'linear-gradient(160deg,#283e51,#0a2342)',
  'linear-gradient(160deg,#0f8f5f,#22b77b)',
  'linear-gradient(160deg,#3a1c71,#d76d77,#ffaf7b)',
];

export function WallpaperPicker({ value, onChange, chatId }: { value: string | null | undefined; onChange: (v: string | null) => void; chatId?: string }) {
  const plus = usePlus();
  const file = useRef<HTMLInputElement>(null);
  const pickImage = async (f: File) => {
    const bmp = await createImageBitmap(f);
    const scale = Math.min(1, 1280 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale);
    c.height = Math.round(bmp.height * scale);
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
    const data = c.toDataURL('image/jpeg', 0.7);
    try {
      localStorage.setItem(`verda.wp.${chatId ?? 'default'}`, data);
    } catch {
      return toast('Bild ist zu groß', 'error');
    }
    onChange('local');
  };
  return (
    <div>
      <div className="wp-grid">
        {WALLPAPERS.map((w) => (
          <button
            key={w || 'none'}
            className={`wp${(value ?? '') === w ? ' on' : ''}`}
            style={{ background: w || 'var(--bg-chat)' }}
            onClick={() => onChange(w || null)}
          >
            {!w && <span className="tiny">Standard</span>}
          </button>
        ))}
        {plus.offered &&
          PLUS_WALLPAPERS.map((w) => (
            <button
              key={w.id}
              className={`wp named${value === w.id && plus.active ? ' on' : ''}`}
              style={{ background: w.background }}
              onClick={() => requirePlus('wallpapers') && onChange(w.id)}
              aria-label={`Hintergrund ${w.name}`}
            >
              <span>{w.name}</span>
              {!plus.active && <PlusCrown size={13} />}
            </button>
          ))}
        <button className={`wp${value === 'local' ? ' on' : ''}`} onClick={() => file.current?.click()} title="Eigenes Bild (nur auf diesem Gerät)">
          <ImageIcon size={20} />
        </button>
      </div>
      <input ref={file} type="file" accept="image/*" hidden onChange={(e) => e.target.files?.[0] && void pickImage(e.target.files[0])} />
      <p className="tiny muted">Farben werden mit deinen Geräten synchronisiert, eigene Bilder bleiben auf diesem Gerät.</p>
    </div>
  );
}

/* ───────────── safety numbers ───────────── */

export function SafetyNumberModal({ peerId, onClose }: { peerId: string; onClose: () => void }) {
  const myId = useApp((s) => s.userId)!;
  const [sn, setSn] = useState<{ digits: string; groups: string[]; qr: string } | null>(null);
  const [verified, setVer] = useState(false);
  const [scan, setScan] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    (async () => {
      try {
        const devices = await api<DeviceKeyInfo[]>('/keys/devices', { body: { userIds: [myId, peerId] } });
        const mine = devices.filter((d) => d.userId === myId);
        const theirs = devices.filter((d) => d.userId === peerId);
        if (!theirs.length) return setErr('Für diesen Kontakt sind keine Geräte registriert.');
        setSn(await computeSafetyNumber(myId, mine, peerId, theirs));
        setVer(!!(await identityInfo(peerId))?.verified);
      } catch (e) {
        setErr(errorText(e));
      }
    })();
  }, [myId, peerId]);
  const mark = async (v: boolean) => {
    await setVerified(peerId, v);
    setVer(v);
  };
  return (
    <Modal title="Verschlüsselung verifizieren" onClose={onClose}>
      {err && <p className="danger-text">{err}</p>}
      {!sn && !err && <SkeletonList rows={2} avatar={false} />}
      {sn && (
        <>
          <div className="qr-box">
            <QR value={sn.qr} size={200} />
          </div>
          <div className="safety-grid">
            {sn.groups.map((g, i) => (
              <span key={i}>{g}</span>
            ))}
          </div>
          <p className="small muted" style={{ lineHeight: 1.5 }}>
            Vergleiche diese Sicherheitsnummer mit {senderName(peerId)} – persönlich, per Anruf oder indem ihr gegenseitig den QR-Code scannt. Stimmen die Nummern überein, ist eure Kommunikation Ende-zu-Ende-verschlüsselt und niemand hat sich dazwischengeschaltet.
          </p>
          {verified ? (
            <div className="notice">
              <ShieldCheck size={18} /> Als verifiziert markiert.
              <button className="link-btn" style={{ marginLeft: 'auto' }} onClick={() => void mark(false)}>
                Aufheben
              </button>
            </div>
          ) : (
            <div style={{ display: 'grid', gap: 8 }}>
              <button className="btn secondary" onClick={() => setScan(true)}>
                <ScanLine size={16} /> Code scannen
              </button>
              <button className="btn" onClick={() => void mark(true)}>
                <Check size={16} /> Als verifiziert markieren
              </button>
            </div>
          )}
        </>
      )}
      {scan && sn && (
        <QrScanner
          title="Sicherheitscode scannen"
          onClose={() => setScan(false)}
          onResult={(text) => {
            setScan(false);
            if (text.trim() === sn.qr) {
              void mark(true);
              toast('Sicherheitsnummer stimmt überein – verifiziert', 'success');
            } else toast('Die Sicherheitsnummern stimmen NICHT überein. Prüft, ob ihr die richtige Person scannt.', 'error');
          }}
        />
      )}
    </Modal>
  );
}

/* ───────────── user profile (from group member lists, mentions, …) ───────────── */

export function UserProfileModal({ userId, onClose }: { userId: string; onClose: () => void }) {
  const nav = useNavigate();
  const [p, setP] = useState<PublicProfile | null>(useChats.getState().profiles[userId] ?? null);
  const [safety, setSafety] = useState(false);
  useEffect(() => {
    api<PublicProfile>(`/users/${userId}`)
      .then((x) => {
        setP(x);
        useChats.getState().setProfiles([x]);
      })
      .catch(() => {});
  }, [userId]);
  const open = async () => {
    const id = await openDirectChat(userId);
    if (id) {
      onClose();
      nav(`/chats/${id}`);
    }
  };
  return (
    <Modal title="Profil" onClose={onClose}>
      {!p ? (
        <SkeletonList rows={1} />
      ) : (
        <div className="col center" style={{ gap: 6, textAlign: 'center' }}>
          <Avatar name={profileName(p)} url={p.avatarUrl} id={p.id} size={110} />
          <h3 style={{ margin: '8px 0 0' }}>
            {profileName(p)} {p.verified && <ShieldCheck size={16} color="var(--brand)" />} {p.plus && <PlusCrown size={15} badge={p.plusBadge} />}
          </h3>
          {p.phone && <div className="muted">{p.phone}</div>}
          {p.username && <div className="muted small">@{p.username}</div>}
          {p.about && <p style={{ margin: '6px 0' }}>{p.about}</p>}
          <div className="tiny muted">{lastSeenText(p)}</div>
          <div className="row" style={{ gap: 8, marginTop: 12 }}>
            <button className="btn secondary" onClick={open}>
              <MessageSquare size={16} /> Nachricht
            </button>
            <button className="btn secondary" onClick={() => (onClose(), void startCall({ userIds: [userId] }, 'audio'))}>
              <Phone size={16} />
            </button>
            <button className="btn secondary" onClick={() => (onClose(), void startCall({ userIds: [userId] }, 'video'))}>
              <Video size={16} />
            </button>
            <button className="btn secondary" title="Sicherheitsnummer" onClick={() => setSafety(true)}>
              <ShieldCheck size={16} />
            </button>
          </div>
          {!!p.commonGroups?.length && (
            <div style={{ width: '100%', textAlign: 'left', marginTop: 10 }}>
              <div className="section-title">Gemeinsame Gruppen</div>
              {p.commonGroups.map((g) => (
                <button key={g.id} className="list-item" onClick={() => (onClose(), nav(`/chats/${g.id}`))}>
                  <Avatar name={g.name} url={g.avatarUrl} id={g.id} size={34} />
                  <div className="body name">{g.name}</div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {safety && <SafetyNumberModal peerId={userId} onClose={() => setSafety(false)} />}
    </Modal>
  );
}

/* ───────────── media / links / docs ───────────── */

function MediaThumb({ m, onClick }: { m: LocalMessage; onClick: () => void }) {
  const { url } = useMediaUrl(m.media, m.chatId, true);
  return (
    <div onClick={onClick}>
      {m.type === 'video' ? (
        url ? <video src={url} muted preload="metadata" /> : m.media?.thumb ? <img src={m.media.thumb} alt="" /> : <Video size={20} />
      ) : url ? (
        <img src={url} alt="" />
      ) : m.media?.thumb ? (
        <img src={m.media.thumb} alt="" />
      ) : (
        <ImageIcon size={20} />
      )}
    </div>
  );
}

export function MediaGallery({ chatId, onClose, onJump }: { chatId: string; onClose: () => void; onJump: (id: string) => void }) {
  const [tab, setTab] = useState<'media' | 'docs' | 'links'>('media');
  const [media, setMedia] = useState<LocalMessage[]>([]);
  const [docs, setDocs] = useState<LocalMessage[]>([]);
  const [links, setLinks] = useState<LocalMessage[]>([]);
  const [viewer, setViewer] = useState<string | null>(null);
  useEffect(() => {
    void mediaMessages(chatId, ['image', 'video', 'gif']).then((l) => setMedia(l.filter((m) => !m.viewOnce && m.media).sort((a, b) => b.ts - a.ts)));
    void mediaMessages(chatId, ['file', 'audio']).then((l) => setDocs(l.sort((a, b) => b.ts - a.ts)));
    void searchMessages('http', chatId, 500).then((l) => setLinks(l.filter((m) => URL_RE.test(m.text ?? m.caption ?? '')).sort((a, b) => b.ts - a.ts)));
  }, [chatId]);
  return (
    <Modal title="Medien, Links und Dokumente" onClose={onClose} wide>
      <div className="chips" style={{ padding: '0 0 10px' }}>
        <button className={`chip${tab === 'media' ? ' active' : ''}`} onClick={() => setTab('media')}>
          Medien ({media.length})
        </button>
        <button className={`chip${tab === 'docs' ? ' active' : ''}`} onClick={() => setTab('docs')}>
          Dokumente ({docs.length})
        </button>
        <button className={`chip${tab === 'links' ? ' active' : ''}`} onClick={() => setTab('links')}>
          Links ({links.length})
        </button>
      </div>
      {tab === 'media' && (
        <div className="grid-media">
          {media.map((m) => (
            <MediaThumb key={m.id} m={m} onClick={() => setViewer(m.id)} />
          ))}
        </div>
      )}
      {tab === 'docs' &&
        docs.map((m) => (
          <button key={m.id} className="list-item" onClick={() => (onClose(), onJump(m.id))}>
            <FileText size={22} />
            <div className="body">
              <div className="name ellipsis">{m.media?.name ?? 'Dokument'}</div>
              <div className="tiny muted">
                {senderName(m.senderId)} · {listTime(m.ts)}
              </div>
            </div>
          </button>
        ))}
      {tab === 'links' &&
        links.map((m) => (
          <button key={m.id} className="list-item" onClick={() => (onClose(), onJump(m.id))}>
            <Link2 size={20} />
            <div className="body">
              <div className="name ellipsis">{(mentionText(m.text ?? m.caption).match(URL_RE) ?? [''])[0]}</div>
              <div className="tiny muted">
                {senderName(m.senderId)} · {listTime(m.ts)}
              </div>
            </div>
          </button>
        ))}
      {((tab === 'media' && !media.length) || (tab === 'docs' && !docs.length) || (tab === 'links' && !links.length)) && <p className="muted small">Noch nichts geteilt.</p>}
      {viewer && <MediaViewer list={media} startId={viewer} onClose={() => setViewer(null)} onGoto={(m) => (setViewer(null), onClose(), onJump(m.id))} />}
    </Modal>
  );
}

function StarredModal({ chatId, onClose, onJump }: { chatId: string; onClose: () => void; onJump: (id: string) => void }) {
  const [list, setList] = useState<LocalMessage[] | null>(null);
  useEffect(() => {
    void starredMessages(chatId).then((l) => setList(l.sort((a, b) => b.ts - a.ts)));
  }, [chatId]);
  return (
    <Modal title="Markierte Nachrichten" onClose={onClose}>
      {!list && <SkeletonList rows={2} avatar={false} />}
      {list && !list.length && <p className="muted small">Markiere Nachrichten über das Nachrichtenmenü, um sie hier schnell wiederzufinden.</p>}
      {list?.map((m) => (
        <button key={m.id} className="list-item" onClick={() => (onClose(), onJump(m.id))}>
          <Star size={18} />
          <div className="body">
            <div className="tiny muted">
              {senderName(m.senderId)} · {listTime(m.ts)}
            </div>
            <div className="ellipsis">{previewText(m)}</div>
          </div>
        </button>
      ))}
    </Modal>
  );
}

/* ───────────── group management ───────────── */

function InviteModal({ chat, onClose }: { chat: ChatSummary; onClose: () => void }) {
  const [link, setLink] = useState<string | null>(() => cachedGet<{ link: string }>(`/chats/${chat.id}/invite`)?.link ?? null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    api<{ link: string }>(`/chats/${chat.id}/invite`, { cache: true })
      .then((r) => setLink(r.link))
      .catch((e) => setErr(errorText(e)));
  }, [chat.id]);
  const reset = async () => {
    if (!(await confirmDialog('Link zurücksetzen?', 'Der bisherige Link funktioniert danach nicht mehr.', { confirmLabel: 'Zurücksetzen', danger: true }))) return;
    const r = await api<{ link: string }>(`/chats/${chat.id}/invite/reset`, { method: 'POST' });
    setLink(r.link);
  };
  return (
    <Modal title="Per Link einladen" onClose={onClose}>
      {err && <p className="danger-text">{err}</p>}
      {!link && !err && <SkeletonList rows={2} avatar={false} />}
      {link && (
        <>
          <div className="qr-box">
            <QR value={link} size={200} />
          </div>
          <p style={{ wordBreak: 'break-all', textAlign: 'center' }} className="small">
            {link}
          </p>
          <p className="tiny muted">Jeder mit diesem Link kann der Gruppe beitreten{chat.settings?.approveNewMembers ? ' (nach Freigabe durch einen Admin)' : ''}. Teile ihn nur mit Personen, denen du vertraust.</p>
          <div className="row" style={{ gap: 8 }}>
            <button className="btn secondary grow" onClick={() => void navigator.clipboard.writeText(link).then(() => toast('Link kopiert'))}>
              <Copy size={16} /> Kopieren
            </button>
            {'share' in navigator && (
              <button className="btn secondary grow" onClick={() => void navigator.share({ title: chat.name ?? 'Verda-Gruppe', url: link }).catch(() => {})}>
                <Share2 size={16} /> Teilen
              </button>
            )}
            {chat.me.role !== 'member' && (
              <button className="btn secondary grow danger-text" onClick={reset}>
                <RefreshCw size={16} /> Zurücksetzen
              </button>
            )}
          </div>
        </>
      )}
    </Modal>
  );
}

function RequestsModal({ chat, onClose }: { chat: ChatSummary; onClose: () => void }) {
  const [list, setList] = useState<{ userId: string; requestedAt: string; profile?: PublicProfile }[] | null>(() => cachedGet(`/chats/${chat.id}/requests`) ?? null);
  const load = () => api(`/chats/${chat.id}/requests`, { cache: true }).then(setList).catch((e) => toast(errorText(e), 'error'));
  useEffect(() => {
    void load();
  }, [chat.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const decide = async (userId: string, approve: boolean) => {
    try {
      await api(`/chats/${chat.id}/requests/${userId}`, { body: { approve } });
      await load();
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  return (
    <Modal title="Beitrittsanfragen" onClose={onClose}>
      {!list && <SkeletonList rows={2} />}
      {list && !list.length && <p className="muted small">Keine offenen Anfragen.</p>}
      {list?.map((r) => (
        <div key={r.userId} className="list-item" style={{ cursor: 'default' }}>
          <Avatar name={profileName(r.profile)} url={r.profile?.avatarThumbUrl} id={r.userId} size={40} />
          <div className="body">
            <div className="name">{profileName(r.profile)}</div>
            <div className="tiny muted">{r.profile?.phone ?? ''} · {listTime(r.requestedAt)}</div>
          </div>
          <button className="icon-btn danger-text" onClick={() => void decide(r.userId, false)} aria-label="Ablehnen">
            <X size={18} />
          </button>
          <button className="icon-btn brand-text" onClick={() => void decide(r.userId, true)} aria-label="Annehmen">
            <Check size={18} />
          </button>
        </div>
      ))}
    </Modal>
  );
}

function AddMembersModal({ chat, details, onClose }: { chat: ChatSummary; details: ChatDetails; onClose: () => void }) {
  const [sel, setSel] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const add = async () => {
    setBusy(true);
    try {
      const r = await api<{ added: string[]; notAdded: string[]; inviteLink: string | null }>(`/chats/${chat.id}/members`, { body: { userIds: sel } });
      if (r.notAdded.length)
        toast(`${r.notAdded.length} Person(en) erlauben keine direkte Gruppeneinladung. Sende ihnen stattdessen den Einladungslink.`);
      else toast(`${r.added.length} hinzugefügt`, 'success');
      onClose();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Mitglieder hinzufügen"
      onClose={onClose}
      footer={
        <button className="btn" disabled={!sel.length || busy} onClick={add}>
          {busy ? <Spinner size={18} /> : <UserPlus size={18} />} Hinzufügen ({sel.length})
        </button>
      }
    >
      <PeoplePicker selected={sel} onChange={setSel} exclude={details.members.map((m) => m.userId)} />
    </Modal>
  );
}

function GroupSettingsModal({ chat, onClose }: { chat: ChatSummary; onClose: () => void }) {
  const [s, setS] = useState(chat.settings ?? {});
  const [rules, setRules] = useState(chat.rules ?? '');
  const save = async (patch: Partial<ChatSummary['settings']>) => {
    const next = { ...s, ...patch };
    setS(next);
    try {
      await api(`/chats/${chat.id}`, { method: 'PATCH', body: { settings: patch } });
      useChats.getState().patchChat(chat.id, { settings: next });
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  return (
    <Modal title="Gruppeneinstellungen" onClose={onClose}>
      <label className="setting-line">
        <div>
          <div>Nur Admins dürfen Nachrichten senden</div>
          <div className="tiny muted">Ankündigungsgruppe</div>
        </div>
        <Toggle on={!!s.onlyAdminsSend} onChange={(v) => void save({ onlyAdminsSend: v })} />
      </label>
      <label className="setting-line">
        <div>
          <div>Nur Admins dürfen Gruppeninfos bearbeiten</div>
          <div className="tiny muted">Name, Bild, Beschreibung, Selbstlöschung, Anheften</div>
        </div>
        <Toggle on={!!s.onlyAdminsEditInfo} onChange={(v) => void save({ onlyAdminsEditInfo: v })} />
      </label>
      <label className="setting-line">
        <div>
          <div>Neue Mitglieder freigeben</div>
          <div className="tiny muted">Admins müssen Beitritte über Einladungslinks bestätigen</div>
        </div>
        <Toggle on={!!s.approveNewMembers} onChange={(v) => void save({ approveNewMembers: v })} />
      </label>
      <label className="setting-line">
        <div>Mitglieder dürfen einladen</div>
        <Toggle on={!!s.membersCanInvite} onChange={(v) => void save({ membersCanInvite: v })} />
      </label>
      <label className="setting-line">
        <div>„@alle“ erwähnen dürfen</div>
        <select className="select" style={{ width: 'auto' }} value={s.mentionAll ?? 'everyone'} onChange={(e) => void save({ mentionAll: e.target.value as 'admins' | 'everyone' })}>
          <option value="everyone">Alle Mitglieder</option>
          <option value="admins">Nur Admins</option>
        </select>
      </label>
      <div className="field" style={{ marginTop: 10 }}>
        <label>Gruppenregeln</label>
        <textarea className="textarea" maxLength={4000} value={rules} onChange={(e) => setRules(e.target.value)} placeholder="Regeln, die alle Mitglieder sehen" />
        <button
          className="btn small"
          style={{ marginTop: 6 }}
          onClick={async () => {
            await api(`/chats/${chat.id}`, { method: 'PATCH', body: { rules } });
            useChats.getState().patchChat(chat.id, { rules });
            toast('Gespeichert', 'success');
          }}
        >
          Regeln speichern
        </button>
      </div>
    </Modal>
  );
}

/* ───────────── side panel ───────────── */

export default function ChatInfo({ chat, section, onClose, onJump }: { chat: ChatSummary; section?: string; onClose: () => void; onJump: (id: string) => void }) {
  const nav = useNavigate();
  const myId = useApp((s) => s.userId)!;
  const me = useApp((s) => s.me);
  const details = useChats((s) => s.details[chat.id]);
  const profiles = useChats((s) => s.profiles);
  const [modal, setModal] = useState<null | 'media' | 'starred' | 'invite' | 'requests' | 'add' | 'settings' | 'wallpaper' | 'safety' | 'catalog' | 'stats'>(section === 'media' ? 'media' : section === 'safety' && chat.type === 'direct' ? 'safety' : null);
  const [memberMenu, setMemberMenu] = useState<{ x: number; y: number; userId: string } | null>(null);
  const [safetyFor, setSafetyFor] = useState<string | null>(null);
  const [profileOf, setProfileOf] = useState<string | null>(null);
  const [memberQ, setMemberQ] = useState('');
  const [mediaPreview, setMediaPreview] = useState<LocalMessage[]>([]);
  const [verified, setVer] = useState(false);
  const avatarInput = useRef<HTMLInputElement>(null);
  const plusInfo = usePlus();
  // Escape and the phone's back button close the page, unless something is open on top of it
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || (e.target as HTMLElement | null)?.closest?.('input, textarea')) return;
      if (!document.querySelector('.overlay:not([data-leaving]), .menu:not([data-leaving]), .viewer:not([data-leaving])')) close.current();
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);
  const isGroup = chat.type === 'group';
  const isAdmin = chat.me.role !== 'member';
  const canEditInfo = isGroup && !chat.me.left && (isAdmin || !chat.settings?.onlyAdminsEditInfo);
  const muted = !!chat.me.mutedUntil && Date.parse(chat.me.mutedUntil) > Date.now();
  const peer = chat.peer;

  const loadDetails = () => api<ChatDetails>(`/chats/${chat.id}`).then((d) => useChats.getState().setDetails(d)).catch(() => {});
  useEffect(() => {
    void loadDetails();
    void mediaMessages(chat.id, ['image', 'video']).then((l) => setMediaPreview(l.filter((m) => !m.viewOnce && m.media).sort((a, b) => b.ts - a.ts).slice(0, 6)));
    if (peer) void identityInfo(peer.id).then((r) => setVer(!!r?.verified));
  }, [chat.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const members = useMemo(() => {
    const order = { owner: 0, admin: 1, member: 2 } as const;
    return [...(details?.members ?? [])]
      .filter((m) => !memberQ || senderName(m.userId).toLowerCase().includes(memberQ.toLowerCase()))
      .sort((a, b) => (a.userId === myId ? -1 : b.userId === myId ? 1 : order[a.role] - order[b.role] || senderName(a.userId).localeCompare(senderName(b.userId))));
  }, [details, memberQ, myId]);

  const editField = async (field: 'name' | 'description') => {
    const v = await promptDialog(field === 'name' ? 'Gruppenname' : 'Gruppenbeschreibung', { initial: (field === 'name' ? chat.name : chat.description) ?? '' });
    if (v === null) return;
    try {
      await api(`/chats/${chat.id}`, { method: 'PATCH', body: { [field]: v.trim() } });
      useChats.getState().patchChat(chat.id, { [field]: v.trim() } as Partial<ChatSummary>);
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  const changeAvatar = async (f: File) => {
    const fd = new FormData();
    fd.append('file', f);
    try {
      const r = await api<{ avatarUrl: string }>(`/chats/${chat.id}/avatar`, { method: 'POST', form: fd });
      useChats.getState().patchChat(chat.id, { avatarUrl: r.avatarUrl });
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  const memberItems = (userId: string): (MenuItem | 'sep')[] => {
    const m = details?.members.find((x) => x.userId === userId);
    const isSelf = userId === myId;
    return [
      { label: `Nachricht an ${senderName(userId)}`, icon: <MessageSquare size={18} />, onClick: async () => { const id = await openDirectChat(userId); if (id) nav(`/chats/${id}`); }, hidden: isSelf },
      { label: 'Profil ansehen', icon: <Users size={18} />, onClick: () => setProfileOf(userId), hidden: isSelf },
      { label: 'Sicherheitsnummer', icon: <ShieldCheck size={18} />, onClick: () => setSafetyFor(userId), hidden: isSelf },
      {
        label: m?.role === 'admin' ? 'Als Admin entfernen' : 'Zum Admin machen',
        icon: <Crown size={18} />,
        onClick: async () => {
          try {
            await api(`/chats/${chat.id}/members/${userId}/role`, { body: { role: m?.role === 'admin' ? 'member' : 'admin' } });
            await loadDetails();
          } catch (e) {
            toast(errorText(e), 'error');
          }
        },
        hidden: isSelf || !isAdmin || m?.role === 'owner',
      },
      {
        label: 'Aus Gruppe entfernen',
        icon: <Trash2 size={18} />,
        danger: true,
        onClick: async () => {
          if (!(await confirmDialog(`${senderName(userId)} entfernen?`, undefined, { confirmLabel: 'Entfernen', danger: true }))) return;
          try {
            await api(`/chats/${chat.id}/members/${userId}`, { method: 'DELETE' });
            await loadDetails();
          } catch (e) {
            toast(errorText(e), 'error');
          }
        },
        hidden: isSelf || !isAdmin || m?.role === 'owner' || (chat.me.role === 'admin' && m?.role === 'admin'),
      },
    ];
  };

  const title = chatTitle(chat.id);
  return (
    <aside className="side-panel" aria-label="Chatinfo">
      <header className="pane-header">
        <button className="icon-btn" onClick={onClose} aria-label="Schließen">
          <X size={22} />
        </button>
        <h2>{isGroup ? 'Gruppeninfo' : chat.type === 'self' ? 'Notizen' : 'Kontaktinfo'}</h2>
      </header>
      <div className="pane-body scroll">
        <div className="col center" style={{ gap: 4, padding: '20px 16px', textAlign: 'center' }}>
          <div style={{ position: 'relative' }}>
            <Avatar name={title} url={chat.type === 'direct' ? peer?.avatarUrl : chat.type === 'self' ? me?.avatarUrl : chat.avatarUrl} id={peer?.id ?? chat.id} size={120} />
            {canEditInfo && (
              <button className="icon-btn avatar-edit" onClick={() => avatarInput.current?.click()} aria-label="Gruppenbild ändern">
                <Camera size={18} />
              </button>
            )}
            <input ref={avatarInput} type="file" accept="image/*" hidden onChange={(e) => e.target.files?.[0] && void changeAvatar(e.target.files[0])} />
          </div>
          <h3 style={{ margin: '10px 0 0' }} className="row">
            {title}
            {peer?.verified && <ShieldCheck size={16} color="var(--brand)" />}
            {peer?.plus && <PlusCrown size={15} badge={peer.plusBadge} />}
            {canEditInfo && (
              <button className="icon-btn" onClick={() => void editField('name')} aria-label="Namen ändern">
                <Pencil size={15} />
              </button>
            )}
          </h3>
          {chat.type === 'direct' && <div className="muted">{peer?.phone}</div>}
          {peer?.username && <div className="muted small">@{peer.username}</div>}
          {isGroup && (
            <div className="muted small">
              Gruppe · {chat.memberCount} Mitglieder{chat.communityName ? ` · Community „${chat.communityName}“` : ''}
            </div>
          )}
          {chat.type !== 'self' && !chat.me.left && !(peer?.blocked || peer?.deleted) && (
            <div className="row" style={{ gap: 8, marginTop: 12 }}>
              <button className="btn secondary" onClick={() => void startCall({ chatId: chat.id }, 'audio')}>
                <Phone size={16} /> Audio
              </button>
              <button className="btn secondary" onClick={() => void startCall({ chatId: chat.id }, 'video')}>
                <Video size={16} /> Video
              </button>
              {isGroup && (isAdmin || chat.settings?.membersCanInvite) && (
                <button className="btn secondary" onClick={() => setModal('add')}>
                  <UserPlus size={16} />
                </button>
              )}
            </div>
          )}
        </div>

        {(chat.type === 'direct' && (peer?.about || peer?.business)) || (isGroup && (chat.description || canEditInfo)) ? (
          <Section>
            {chat.type === 'direct' && peer?.about && <SettingRow title={peer.about} sub="Info" />}
            {isGroup && (
              <SettingRow
                title={chat.description || <span className="muted">Gruppenbeschreibung hinzufügen</span>}
                sub={chat.description ? 'Beschreibung' : undefined}
                onClick={canEditInfo ? () => void editField('description') : undefined}
              />
            )}
            {isGroup && chat.rules && <SettingRow title="Gruppenregeln" sub={chat.rules} />}
            {chat.communityId && <SettingRow icon={<Users size={20} />} title={`Community: ${chat.communityName}`} onClick={() => nav(`/communities/${chat.communityId}`)} right={<ChevronRight size={18} />} />}
          </Section>
        ) : null}

        {chat.type === 'direct' && peer?.isBusiness && !peer.deleted && <BusinessInfo businessId={peer.id} onCatalog={() => setModal('catalog')} />}

        <Section>
          <SettingRow icon={<ImageIcon size={20} />} title="Medien, Links und Dokumente" onClick={() => setModal('media')} right={<ChevronRight size={18} />} />
          {mediaPreview.length > 0 && (
            <div className="grid-media" style={{ padding: '0 16px 10px', gridTemplateColumns: 'repeat(6, 1fr)' }}>
              {mediaPreview.map((m) => (
                <MediaThumb key={m.id} m={m} onClick={() => setModal('media')} />
              ))}
            </div>
          )}
          <SettingRow icon={<Star size={20} />} title="Markierte Nachrichten" onClick={() => setModal('starred')} right={<ChevronRight size={18} />} />
          {plusInfo.offered && (
            <SettingRow
              icon={<ChartColumn size={20} />}
              title={
                <span className="row" style={{ gap: 6 }}>
                  Chat-Statistik {!plusInfo.active && <PlusCrown size={13} />}
                </span>
              }
              onClick={() => requirePlus('stats') && setModal('stats')}
              right={<ChevronRight size={18} />}
            />
          )}
        </Section>

        <Section>
          {chat.type !== 'self' && (
            <SettingRow
              icon={muted ? <BellOff size={20} /> : <Bell size={20} />}
              title="Stummschalten"
              sub={muted ? (Date.parse(chat.me.mutedUntil!) > Date.now() + 365 * 86400_000 ? 'Immer' : `Bis ${new Date(chat.me.mutedUntil!).toLocaleString()}`) : undefined}
              right={<Toggle on={muted} onChange={(v) => (v ? void muteDialog(chat) : void setChatState(chat.id, { mutedUntil: null }))} />}
            />
          )}
          {chat.type !== 'self' && (
            <SettingRow
              icon={<Timer size={20} />}
              title="Selbstlöschende Nachrichten"
              sub={disappearingLabel(chat.disappearingSeconds)}
              onClick={!isGroup || canEditInfo ? () => void disappearingDialog(chat) : undefined}
              right={<ChevronRight size={18} />}
            />
          )}
          <SettingRow icon={<Palette size={20} />} title="Hintergrund" onClick={() => setModal('wallpaper')} right={<ChevronRight size={18} />} />
          <SettingRow
            icon={<Lock size={20} />}
            title="Chat sperren"
            sub="Nur mit App-Sperre (PIN/Biometrie) öffnen"
            right={
              <Toggle
                on={chat.me.locked}
                onChange={async (v) => {
                  if (v && !(await getLockConfig()).enabled) return toast('Richte zuerst die App-Sperre ein (Du → Datenschutz).', 'error');
                  await setChatState(chat.id, { locked: v });
                }}
              />
            }
          />
          <SettingRow icon={<Heart size={20} />} title="Favorit" right={<Toggle on={chat.me.isFavorite} onChange={(v) => void setChatState(chat.id, { isFavorite: v })} />} />
          {chat.type === 'direct' && peer && (
            <SettingRow
              icon={<ShieldCheck size={20} color={verified ? 'var(--brand)' : undefined} />}
              title="Verschlüsselung"
              sub={verified ? 'Verifiziert. Tippe, um die Sicherheitsnummer anzuzeigen.' : 'Nachrichten und Anrufe sind Ende-zu-Ende-verschlüsselt. Tippe, um zu verifizieren.'}
              onClick={() => setModal('safety')}
            />
          )}
          {isGroup && <SettingRow icon={<ShieldCheck size={20} />} title="Verschlüsselung" sub="Ende-zu-Ende-verschlüsselt (Signal-Protokoll, Sender Keys). Sicherheitsnummern pro Mitglied über die Mitgliederliste." />}
        </Section>

        {isGroup && details && (
          <Section title={`${details.members.length} Mitglieder`}>
            {isAdmin && (
              <>
                <SettingRow icon={<UserPlus size={20} />} title="Mitglieder hinzufügen" onClick={() => setModal('add')} />
                <SettingRow icon={<Link2 size={20} />} title="Per Link einladen" onClick={() => setModal('invite')} />
                {(details.pendingRequests > 0 || chat.settings?.approveNewMembers) && (
                  <SettingRow icon={<Users size={20} />} title="Beitrittsanfragen" right={details.pendingRequests ? <span className="badge">{details.pendingRequests}</span> : undefined} onClick={() => setModal('requests')} />
                )}
                <SettingRow icon={<QrCode size={20} />} title="Gruppeneinstellungen" onClick={() => setModal('settings')} right={<ChevronRight size={18} />} />
              </>
            )}
            {!isAdmin && chat.settings?.membersCanInvite && <SettingRow icon={<Link2 size={20} />} title="Per Link einladen" onClick={() => setModal('invite')} />}
            {details.members.length > 8 && (
              <div className="search" style={{ margin: '6px 16px' }}>
                <Search size={16} />
                <input placeholder="Mitglieder suchen" value={memberQ} onChange={(e) => setMemberQ(e.target.value)} />
              </div>
            )}
            {members.map((m) => (
              <button key={m.userId} className="list-item" onClick={(e) => setMemberMenu({ x: e.clientX, y: e.clientY, userId: m.userId })}>
                <Avatar name={senderName(m.userId)} url={(m.profile ?? profiles[m.userId])?.avatarThumbUrl} id={m.userId} size={40} />
                <div className="body">
                  <div className="name">{m.userId === myId ? 'Du' : senderName(m.userId)}</div>
                  <div className="tiny muted ellipsis">{(m.profile ?? profiles[m.userId])?.about ?? ''}</div>
                </div>
                {m.role !== 'member' && <span className="tag brand">{m.role === 'owner' ? 'Ersteller' : 'Admin'}</span>}
              </button>
            ))}
          </Section>
        )}

        <Section>
          {chat.type === 'direct' && peer && (
            <>
              <SettingRow icon={<Ban size={20} />} danger title={peer.blocked ? `${profileName(peer)} freigeben` : `${profileName(peer)} blockieren`} onClick={() => void blockUser(peer.id, !peer.blocked)} />
              <SettingRow icon={<Flag size={20} />} danger title={`${profileName(peer)} melden`} onClick={() => void report('user', peer.id, { chatId: chat.id })} />
            </>
          )}
          {isGroup && !chat.me.left && <SettingRow icon={<LogOut size={20} />} danger title="Gruppe verlassen" onClick={() => void leaveGroup(chat)} />}
          {isGroup && <SettingRow icon={<Flag size={20} />} danger title="Gruppe melden" onClick={() => void report('group', chat.id, { chatId: chat.id, leave: true })} />}
          {(!isGroup || chat.me.left) && (
            <SettingRow
              icon={<Trash2 size={20} />}
              danger
              title="Chat löschen"
              onClick={async () => {
                if (await deleteChat(chat)) nav('/chats');
              }}
            />
          )}
        </Section>
      </div>

      {memberMenu && <Menu x={memberMenu.x} y={memberMenu.y} flip={memberMenu.y} items={memberItems(memberMenu.userId)} onClose={() => setMemberMenu(null)} />}
      {modal === 'media' && <MediaGallery chatId={chat.id} onClose={() => setModal(null)} onJump={onJump} />}
      {modal === 'starred' && <StarredModal chatId={chat.id} onClose={() => setModal(null)} onJump={onJump} />}
      {modal === 'invite' && <InviteModal chat={chat} onClose={() => setModal(null)} />}
      {modal === 'requests' && <RequestsModal chat={chat} onClose={() => (setModal(null), void loadDetails())} />}
      {modal === 'add' && details && <AddMembersModal chat={chat} details={details} onClose={() => (setModal(null), void loadDetails())} />}
      {modal === 'settings' && <GroupSettingsModal chat={chat} onClose={() => setModal(null)} />}
      {modal === 'stats' && <ChatStatsModal chatId={chat.id} onClose={() => setModal(null)} />}
      {modal === 'wallpaper' && (
        <Modal title="Chat-Hintergrund" onClose={() => setModal(null)}>
          <WallpaperPicker value={chat.me.wallpaper} chatId={chat.id} onChange={(v) => void setChatState(chat.id, { wallpaper: v })} />
        </Modal>
      )}
      {modal === 'safety' && peer && <SafetyNumberModal peerId={peer.id} onClose={() => (setModal(null), void identityInfo(peer.id).then((r) => setVer(!!r?.verified)))} />}
      {safetyFor && <SafetyNumberModal peerId={safetyFor} onClose={() => setSafetyFor(null)} />}
      {modal === 'catalog' && peer && <CatalogModal businessId={peer.id} onClose={() => setModal(null)} />}
      {profileOf && <UserProfileModal userId={profileOf} onClose={() => setProfileOf(null)} />}
    </aside>
  );
}
