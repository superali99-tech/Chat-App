/** "Aktuelles": status updates (24h) of contacts + followed channels. */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate, useLocation } from 'react-router-dom';
import { BadgeCheck, Camera, ChevronLeft, ChevronRight, Compass, Eye, Heart, Megaphone, MoreVertical, Pencil, Plus, Search, Send, Trash2, Type, VolumeX, Volume2, X, Lock, Info } from 'lucide-react';
import { api, absMedia, errorText, upload } from '../../lib/api';
import { on } from '../../lib/bus';
import { toast, useApp } from '../../lib/store';
import { listTime, profileName } from '../../lib/format';
import { Avatar, EmptyState, Menu, Modal, Spinner, confirmDialog, useMenu } from '../../components/ui';
import { openDirectChat } from '../../lib/chatActions';
import { sendContent } from '../../lib/messaging';
import type { PublicProfile } from '../../lib/types';

export interface StatusItem {
  id: string;
  userId: string;
  type: 'text' | 'image' | 'video' | 'voice' | 'music' | 'gif' | 'sticker' | 'question';
  text: string;
  background: string | null;
  font: string | null;
  mediaUrl: string | null;
  mediaMime: string | null;
  durationMs: number | null;
  music: { title: string; artist?: string } | null;
  question: string | null;
  createdAt: string;
  expiresAt: string;
  viewed: boolean;
  liked: boolean;
  viewCount?: number;
  likeCount?: number;
}
export interface StatusGroup {
  userId: string;
  profile?: PublicProfile;
  items: StatusItem[];
  allViewed: boolean;
  muted: boolean;
  lastAt: string;
}
export interface Channel {
  id: string;
  handle: string | null;
  name: string;
  description: string;
  avatarUrl: string | null;
  isPublic: boolean;
  verified: boolean;
  suspended: boolean;
  reactions: 'any' | 'default' | 'none';
  followerCount: number;
  link: string;
  following?: boolean;
  muted?: boolean;
  role: 'owner' | 'admin' | null;
  unread?: number;
  lastPostAt?: string | null;
}

export const STATUS_BACKGROUNDS = [
  '#0f8f5f',
  '#1b6ca8',
  '#7b3fb5',
  '#c2410c',
  '#be185d',
  '#334155',
  'linear-gradient(135deg,#0f8f5f,#34d99b)',
  'linear-gradient(135deg,#1e3a8a,#7c3aed)',
  'linear-gradient(135deg,#f97316,#db2777)',
  'linear-gradient(135deg,#0f172a,#334155)',
];
export const STATUS_FONTS: Record<string, string> = {
  sans: 'var(--font)',
  serif: 'Georgia, "Times New Roman", serif',
  mono: 'ui-monospace, Menlo, Consolas, monospace',
  hand: '"Comic Sans MS", "Segoe Print", cursive',
};

export function followerText(n: number) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace('.', ',')} Mio. Abonnenten`;
  if (n >= 10_000) return `${Math.round(n / 1000)}.000+ Abonnenten`;
  return `${n} ${n === 1 ? 'Abonnent' : 'Abonnenten'}`;
}

/* ───────────── composer ───────────── */

function TextStatusModal({ onClose, onPosted }: { onClose: () => void; onPosted: () => void }) {
  const [text, setText] = useState('');
  const [bg, setBg] = useState(STATUS_BACKGROUNDS[0]);
  const [font, setFont] = useState('sans');
  const [question, setQuestion] = useState(false);
  const [busy, setBusy] = useState(false);
  const post = async () => {
    setBusy(true);
    try {
      await api('/status', { body: question ? { type: 'question', text: '', question: text.trim(), background: bg, font } : { type: 'text', text: text.trim(), background: bg, font } });
      toast('Status gepostet', 'success');
      onPosted();
      onClose();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title={question ? 'Frage-Status' : 'Text-Status'} onClose={onClose} wide>
      <div style={{ background: bg, borderRadius: 16, minHeight: 280, display: 'grid', placeItems: 'center', padding: 24, color: '#fff' }}>
        <textarea
          autoFocus
          value={text}
          maxLength={question ? 200 : 700}
          onChange={(e) => setText(e.target.value)}
          placeholder={question ? 'Stelle deinen Kontakten eine Frage …' : 'Schreibe einen Status …'}
          aria-label="Statustext"
          style={{ background: 'transparent', border: 0, outline: 'none', color: '#fff', width: '100%', minHeight: 160, resize: 'none', textAlign: 'center', fontSize: 26, fontWeight: 600, fontFamily: STATUS_FONTS[font] }}
        />
      </div>
      <div className="row" style={{ gap: 6, flexWrap: 'wrap', margin: '12px 0' }}>
        {STATUS_BACKGROUNDS.map((b) => (
          <button key={b} aria-label="Hintergrund" onClick={() => setBg(b)} style={{ width: 30, height: 30, borderRadius: '50%', border: bg === b ? '3px solid var(--text)' : '2px solid var(--border)', background: b }} />
        ))}
      </div>
      <div className="chips" style={{ padding: 0 }}>
        {Object.keys(STATUS_FONTS).map((f) => (
          <button key={f} className={`chip${font === f ? ' active' : ''}`} style={{ fontFamily: STATUS_FONTS[f] }} onClick={() => setFont(f)}>
            Aa
          </button>
        ))}
        <button className={`chip${question ? ' active' : ''}`} onClick={() => setQuestion(!question)}>
          ? Frage
        </button>
      </div>
      <div className="row" style={{ justifyContent: 'space-between', marginTop: 14 }}>
        <PrivacyHint />
        <button className="btn" disabled={!text.trim() || busy} onClick={post}>
          {busy ? <Spinner size={18} /> : <Send size={18} />} Posten
        </button>
      </div>
    </Modal>
  );
}

function PrivacyHint() {
  const me = useApp((s) => s.me);
  const nav = useNavigate();
  const a = me?.privacy.statusAudience ?? 'contacts';
  const label = a === 'contacts_except' ? 'Meine Kontakte außer …' : a === 'only_share_with' ? 'Nur teilen mit …' : 'Meine Kontakte';
  return (
    <button className="btn ghost small" onClick={() => nav('/settings/privacy')} title="Wer meinen Status sehen kann">
      <Lock size={14} /> {label}
    </button>
  );
}

function MediaStatusModal({ file, onClose, onPosted }: { file: File; onClose: () => void; onPosted: () => void }) {
  const [caption, setCaption] = useState('');
  const [progress, setProgress] = useState<number | null>(null);
  const url = useRef(URL.createObjectURL(file)).current;
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  const isVideo = file.type.startsWith('video/');
  const post = async () => {
    const form = new FormData();
    form.append('type', isVideo ? 'video' : file.type === 'image/gif' ? 'gif' : 'image');
    form.append('text', caption.trim());
    if (isVideo) {
      const v = document.createElement('video');
      v.src = url;
      await new Promise((r) => ((v.onloadedmetadata = r), setTimeout(r, 1500)));
      if (v.duration && Number.isFinite(v.duration)) form.append('durationMs', String(Math.min(600_000, Math.round(v.duration * 1000))));
    }
    form.append('file', file);
    setProgress(0);
    try {
      await upload('/status', form, { onProgress: setProgress });
      toast('Status gepostet', 'success');
      onPosted();
      onClose();
    } catch (e) {
      toast(errorText(e), 'error');
      setProgress(null);
    }
  };
  return (
    <Modal title="Status posten" onClose={onClose} wide>
      <div style={{ background: '#000', borderRadius: 14, overflow: 'hidden', display: 'grid', placeItems: 'center', maxHeight: '55vh' }}>
        {isVideo ? <video src={url} controls style={{ maxHeight: '55vh', maxWidth: '100%' }} /> : <img src={url} alt="" style={{ maxHeight: '55vh', maxWidth: '100%' }} />}
      </div>
      <input className="input" style={{ marginTop: 12 }} placeholder="Bildunterschrift hinzufügen …" maxLength={700} value={caption} onChange={(e) => setCaption(e.target.value)} />
      <div className="row" style={{ justifyContent: 'space-between', marginTop: 14 }}>
        <PrivacyHint />
        <button className="btn" disabled={progress !== null} onClick={post}>
          {progress !== null ? `${Math.round(progress * 100)} %` : <Send size={18} />} Posten
        </button>
      </div>
    </Modal>
  );
}

/* ───────────── viewer ───────────── */

function ViewersModal({ item, onClose }: { item: StatusItem; onClose: () => void }) {
  const [list, setList] = useState<{ userId: string; viewedAt: string; liked: boolean; answer: string | null; profile?: PublicProfile }[] | null>(null);
  useEffect(() => {
    api(`/status/${item.id}/viewers`).then(setList, () => setList([]));
  }, [item.id]);
  return (
    <Modal title={`Gesehen von ${list?.length ?? '…'}`} onClose={onClose}>
      {!list ? (
        <Spinner />
      ) : list.length === 0 ? (
        <p className="muted">Noch niemand. Personen, die Lesebestätigungen deaktiviert haben, erscheinen hier nicht.</p>
      ) : (
        list.map((v) => (
          <div key={v.userId} className="list-item" style={{ cursor: 'default' }}>
            <Avatar name={profileName(v.profile)} url={v.profile?.avatarThumbUrl ?? v.profile?.avatarUrl} id={v.userId} size={40} />
            <div className="body">
              <div className="line1">
                <span className="name">{profileName(v.profile)}</span>
                {v.liked && <Heart size={15} fill="var(--danger)" color="var(--danger)" />}
              </div>
              <div className="line2">
                <span className="preview">{v.answer ? `Antwort: ${v.answer}` : listTime(v.viewedAt)}</span>
              </div>
            </div>
          </div>
        ))
      )}
    </Modal>
  );
}

export function StoryViewer({ groups, start, onClose, onChanged }: { groups: StatusGroup[]; start: number; onClose: () => void; onChanged: () => void }) {
  const myId = useApp((s) => s.userId);
  const [gi, setGi] = useState(start);
  const [ii, setIi] = useState(() => Math.max(0, groups[start]?.items.findIndex((i) => !i.viewed) ?? 0));
  const [progress, setProgress] = useState(0);
  const [paused, setPaused] = useState(false);
  const [reply, setReply] = useState('');
  const [viewers, setViewers] = useState<StatusItem | null>(null);
  const [liked, setLiked] = useState<Record<string, boolean>>({});
  const [muted, setMuted] = useState(true);
  const videoRef = useRef<HTMLVideoElement>(null);
  const g = groups[gi];
  const item = g?.items[ii];
  const own = g?.userId === myId;
  const name = own ? 'Mein Status' : profileName(g?.profile);
  const duration = item?.type === 'video' || item?.type === 'voice' ? Math.min(60_000, item.durationMs ?? 15_000) : 6000;

  const next = () => {
    if (!g) return onClose();
    if (ii + 1 < g.items.length) setIi(ii + 1);
    else if (gi + 1 < groups.length) {
      setGi(gi + 1);
      setIi(Math.max(0, groups[gi + 1].items.findIndex((i) => !i.viewed)));
    } else onClose();
  };
  const prev = () => {
    if (ii > 0) setIi(ii - 1);
    else if (gi > 0) {
      setGi(gi - 1);
      setIi(0);
    }
  };

  useEffect(() => {
    setProgress(0);
    if (item && !own && !item.viewed) {
      item.viewed = true;
      void api(`/status/${item.id}/view`, { method: 'POST', body: {} }).catch(() => {});
    }
  }, [item?.id]);

  useEffect(() => {
    if (!item || paused || reply) return;
    const startAt = Date.now() - progress * duration;
    const t = setInterval(() => {
      const p = (Date.now() - startAt) / duration;
      if (p >= 1) {
        clearInterval(t);
        next();
      } else setProgress(p);
    }, 50);
    return () => clearInterval(t);
  }, [item?.id, paused, reply, duration]);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (e.key === 'ArrowRight') next();
      else if (e.key === 'ArrowLeft') prev();
      else if (e.key === 'Escape') onClose();
      else if (e.key === ' ') setPaused((p) => !p);
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  });

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (paused || reply) v.pause();
    else void v.play().catch(() => {});
  }, [paused, reply, item?.id]);

  if (!g || !item) return null;

  const sendReply = async () => {
    const text = reply.trim();
    if (!text) return;
    setReply('');
    try {
      const chatId = await openDirectChat(g.userId);
      if (!chatId) return;
      const snippet = item.type === 'text' ? item.text.slice(0, 60) : item.type === 'question' ? (item.question ?? '') : item.type === 'video' ? '🎥 Video' : '📷 Foto';
      if (item.type === 'question') await api(`/status/${item.id}/answer`, { body: { answer: text } }).catch(() => {});
      await sendContent(chatId, { type: 'text', text: `↩︎ Status: „${snippet}“\n${text}` });
      toast('Antwort gesendet', 'success');
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };

  const like = async () => {
    const v = !(liked[item.id] ?? item.liked);
    setLiked({ ...liked, [item.id]: v });
    await api(`/status/${item.id}/like`, { body: { liked: v } }).catch(() => {});
  };

  const media = absMedia(item.mediaUrl);
  return createPortal(
    <div className="story" role="dialog" aria-label={`Status von ${name}`}>
      <div className="frame" onPointerDown={() => setPaused(true)} onPointerUp={() => setPaused(false)} onPointerLeave={() => setPaused(false)}>
        <div className="bars">
          {g.items.map((it, i) => (
            <div key={it.id}>
              <i style={{ width: `${i < ii ? 100 : i === ii ? progress * 100 : 0}%` }} />
            </div>
          ))}
        </div>
        <div className="head">
          <Avatar name={name} url={g.profile?.avatarThumbUrl ?? g.profile?.avatarUrl} id={g.userId} size={38} />
          <div className="grow" style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 600 }}>{name}</div>
            <div style={{ fontSize: 12, opacity: 0.8 }}>{listTime(item.createdAt)}</div>
          </div>
          {(item.type === 'video' || item.type === 'voice') && (
            <button className="icon-btn" style={{ color: '#fff' }} onPointerDown={(e) => e.stopPropagation()} onClick={() => setMuted(!muted)} aria-label={muted ? 'Ton an' : 'Ton aus'}>
              {muted ? <VolumeX size={20} /> : <Volume2 size={20} />}
            </button>
          )}
          {own && (
            <button
              className="icon-btn"
              style={{ color: '#fff' }}
              onPointerDown={(e) => e.stopPropagation()}
              aria-label="Status löschen"
              onClick={async () => {
                setPaused(true);
                if (await confirmDialog('Status löschen?', 'Der Status wird für alle gelöscht.', { danger: true, confirmLabel: 'Löschen' })) {
                  await api(`/status/${item.id}`, { method: 'DELETE' }).catch((e) => toast(errorText(e), 'error'));
                  onChanged();
                  onClose();
                } else setPaused(false);
              }}
            >
              <Trash2 size={20} />
            </button>
          )}
          <button className="icon-btn" style={{ color: '#fff' }} onPointerDown={(e) => e.stopPropagation()} onClick={onClose} aria-label="Schließen">
            <X size={22} />
          </button>
        </div>

        {item.type === 'text' || item.type === 'question' ? (
          <div className="text-status" style={{ background: item.background ?? STATUS_BACKGROUNDS[0], fontFamily: STATUS_FONTS[item.font ?? 'sans'] }}>
            <div>
              {item.type === 'question' && <div style={{ fontSize: 14, opacity: 0.85, marginBottom: 10 }}>Frage</div>}
              {item.type === 'question' ? item.question : item.text}
            </div>
          </div>
        ) : item.type === 'video' ? (
          <video ref={videoRef} key={item.id} src={media} autoPlay playsInline muted={muted} style={{ maxWidth: '100%', maxHeight: '100%' }} />
        ) : item.type === 'voice' ? (
          <div className="text-status" style={{ background: item.background ?? STATUS_BACKGROUNDS[5] }}>
            <audio key={item.id} src={media} autoPlay muted={muted} />
            🎙️
          </div>
        ) : (
          <img key={item.id} src={media} alt="" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
        )}
        {item.text && item.type !== 'text' && (
          <div style={{ position: 'absolute', bottom: 80, left: 16, right: 16, textAlign: 'center', background: 'rgba(0,0,0,.45)', padding: '8px 12px', borderRadius: 12, zIndex: 3 }}>{item.text}</div>
        )}

        <div className="tap" style={{ left: 0 }} onClick={prev} aria-label="Zurück" />
        <div className="tap" style={{ right: 0 }} onClick={next} aria-label="Weiter" />

        <div className="foot" onPointerDown={(e) => e.stopPropagation()}>
          {own ? (
            <button className="btn secondary" style={{ margin: '0 auto' }} onClick={() => (setPaused(true), setViewers(item))}>
              <Eye size={18} /> {item.viewCount ?? 0} · <Heart size={16} /> {item.likeCount ?? 0}
            </button>
          ) : (
            <>
              <input
                className="input grow"
                style={{ background: 'rgba(0,0,0,.45)', color: '#fff', border: '1px solid rgba(255,255,255,.3)' }}
                placeholder={item.type === 'question' ? 'Antworten …' : 'Antworten (privat) …'}
                value={reply}
                onChange={(e) => setReply(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void sendReply()}
              />
              {reply ? (
                <button className="icon-btn solid" onClick={() => void sendReply()} aria-label="Senden">
                  <Send size={20} />
                </button>
              ) : (
                <button className="icon-btn" style={{ color: '#fff' }} onClick={like} aria-label="Gefällt mir">
                  <Heart size={24} fill={(liked[item.id] ?? item.liked) ? '#ef4444' : 'none'} color={(liked[item.id] ?? item.liked) ? '#ef4444' : '#fff'} />
                </button>
              )}
            </>
          )}
        </div>
      </div>
      <button className="icon-btn" style={{ position: 'absolute', left: 12, top: '50%', color: '#fff' }} onClick={prev} aria-label="Vorheriger Status">
        <ChevronLeft size={30} />
      </button>
      <button className="icon-btn" style={{ position: 'absolute', right: 12, top: '50%', color: '#fff' }} onClick={next} aria-label="Nächster Status">
        <ChevronRight size={30} />
      </button>
      {viewers && <ViewersModal item={viewers} onClose={() => (setViewers(null), setPaused(false))} />}
    </div>,
    document.body,
  );
}

/* ───────────── channels: directory + create ───────────── */

export function ChannelDirectory({ onClose }: { onClose: () => void }) {
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<'popular' | 'new'>('popular');
  const [list, setList] = useState<Channel[] | null>(null);
  useEffect(() => {
    const t = setTimeout(() => {
      api<Channel[]>('/channels/directory', { query: { q: q.trim() || undefined, sort } }).then(setList, () => setList([]));
    }, 250);
    return () => clearTimeout(t);
  }, [q, sort]);
  const follow = async (c: Channel) => {
    try {
      await api(`/channels/${c.id}/follow`, { method: c.following ? 'DELETE' : 'POST', body: c.following ? undefined : {} });
      setList((l) => l?.map((x) => (x.id === c.id ? { ...x, following: !c.following, followerCount: x.followerCount + (c.following ? -1 : 1) } : x)) ?? null);
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  return (
    <Modal title="Kanäle entdecken" onClose={onClose} wide>
      <div className="search" style={{ margin: '0 0 8px' }}>
        <Search size={17} />
        <input autoFocus placeholder="Kanäle suchen" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="chips" style={{ padding: '0 0 8px' }}>
        <button className={`chip${sort === 'popular' ? ' active' : ''}`} onClick={() => setSort('popular')}>
          Beliebt
        </button>
        <button className={`chip${sort === 'new' ? ' active' : ''}`} onClick={() => setSort('new')}>
          Neu
        </button>
      </div>
      {!list ? (
        <Spinner />
      ) : list.length === 0 ? (
        <EmptyState icon={<Megaphone size={32} />} title="Keine Kanäle gefunden" />
      ) : (
        list.map((c) => (
          <div key={c.id} className="list-item">
            <Avatar name={c.name} url={c.avatarUrl} id={c.id} />
            <button className="body" style={{ background: 'none', border: 0, textAlign: 'left', padding: 0 }} onClick={() => (onClose(), nav(`/channels/${c.id}`))}>
              <div className="line1">
                <span className="name">
                  {c.name} {c.verified && <BadgeCheck size={15} color="var(--brand)" style={{ verticalAlign: -2 }} />}
                </span>
              </div>
              <div className="line2">
                <span className="preview">{followerText(c.followerCount)}</span>
              </div>
            </button>
            <button className={`btn small${c.following ? ' secondary' : ''}`} onClick={() => void follow(c)}>
              {c.following ? 'Abonniert' : 'Abonnieren'}
            </button>
          </div>
        ))
      )}
    </Modal>
  );
}

export function CreateChannelModal({ onClose }: { onClose: () => void }) {
  const nav = useNavigate();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [handle, setHandle] = useState('');
  const [isPublic, setPublic] = useState(true);
  const [avatar, setAvatar] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const create = async () => {
    setBusy(true);
    try {
      const c = await api<Channel>('/channels', { body: { name: name.trim(), description, isPublic, handle: handle.trim() || undefined } });
      if (avatar) {
        const f = new FormData();
        f.append('file', avatar);
        await upload(`/channels/${c.id}/avatar`, f).catch(() => {});
      }
      onClose();
      nav(`/channels/${c.id}`);
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Kanal erstellen"
      onClose={onClose}
      footer={
        <>
          <button className="btn secondary" onClick={onClose}>
            Abbrechen
          </button>
          <button className="btn" disabled={!name.trim() || busy || (!!handle && !/^[a-zA-Z0-9_.]{3,40}$/.test(handle))} onClick={create}>
            Erstellen
          </button>
        </>
      }
    >
      <div className="notice" style={{ marginBottom: 12 }}>
        <Info size={16} /> Kanäle sind öffentlich bzw. für alle Abonnenten sichtbar und daher <b>nicht</b> Ende-zu-Ende-verschlüsselt. Abonnenten sehen einander nicht; du siehst nur
        anonyme Statistiken. Es gelten die <a href="/privacy-channels.html" target="_blank" rel="noreferrer">Datenschutzhinweise für Kanäle</a>.
      </div>
      <div className="row" style={{ marginBottom: 12 }}>
        <button className="icon-btn" style={{ width: 64, height: 64, background: 'var(--bg-input)' }} onClick={() => fileRef.current?.click()} aria-label="Kanalbild">
          {avatar ? <img src={URL.createObjectURL(avatar)} alt="" style={{ width: 64, height: 64, borderRadius: '50%', objectFit: 'cover' }} /> : <Camera size={24} />}
        </button>
        <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => setAvatar(e.target.files?.[0] ?? null)} />
        <input className="input" autoFocus placeholder="Kanalname" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="field">
        <label>Beschreibung</label>
        <textarea className="textarea" maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} />
      </div>
      <div className="field">
        <label>Kanal-Handle (optional, für den Link)</label>
        <input className="input" placeholder="z. B. verda_news" value={handle} onChange={(e) => setHandle(e.target.value)} />
        <div className="hint">3–40 Zeichen: Buchstaben, Ziffern, _ und .</div>
      </div>
      <label className="row" style={{ cursor: 'pointer' }}>
        <input type="checkbox" checked={isPublic} onChange={(e) => setPublic(e.target.checked)} /> Im Kanalverzeichnis auffindbar
      </label>
    </Modal>
  );
}

/* ───────────── list pane ───────────── */

export default function StatusTab() {
  const nav = useNavigate();
  const loc = useLocation();
  const me = useApp((s) => s.me);
  const myId = useApp((s) => s.userId);
  const [groups, setGroups] = useState<StatusGroup[] | null>(null);
  const [channels, setChannels] = useState<Channel[] | null>(null);
  const [viewer, setViewer] = useState<{ list: StatusGroup[]; start: number } | null>(null);
  const [textModal, setTextModal] = useState(false);
  const [mediaFile, setMediaFile] = useState<File | null>(null);
  const [directory, setDirectory] = useState(false);
  const [createChannel, setCreateChannel] = useState(false);
  const [showMuted, setShowMuted] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const addMenu = useMenu();
  const rowMenu = useMenu<StatusGroup>();
  const activeChannel = loc.pathname.match(/^\/channels\/([^/]+)/)?.[1];

  const loadStatus = () => api<StatusGroup[]>('/status').then(setGroups, () => setGroups((g) => g ?? []));
  const loadChannels = () => api<Channel[]>('/channels').then(setChannels, () => setChannels((c) => c ?? []));
  useEffect(() => {
    void loadStatus();
    void loadChannels();
    const offs = [
      on('ws:status:new', () => void loadStatus()),
      on('ws:status:deleted', () => void loadStatus()),
      on('ws:status:viewed', () => void loadStatus()),
      on('ws:channel:post', () => void loadChannels()),
      on('ws:channel:update', () => void loadChannels()),
      on('channels:changed', () => void loadChannels()),
    ];
    return () => offs.forEach((f) => f());
  }, []);

  const mine = groups?.find((g) => g.userId === myId);
  const others = (groups ?? []).filter((g) => g.userId !== myId);
  const recent = others.filter((g) => !g.muted && !g.allViewed);
  const viewed = others.filter((g) => !g.muted && g.allViewed);
  const muted = others.filter((g) => g.muted);
  const open = (list: StatusGroup[], g: StatusGroup) => setViewer({ list, start: list.indexOf(g) });
  const restricted = !!me?.restrictions?.channelsDisabled;

  const row = (g: StatusGroup, list: StatusGroup[]) => (
    <button key={g.userId} className="list-item" onClick={() => open(list, g)} onContextMenu={(e) => rowMenu.open(e, g)}>
      <Avatar name={profileName(g.profile)} url={g.profile?.avatarThumbUrl ?? g.profile?.avatarUrl} id={g.userId} ring={g.allViewed ? 'seen' : 'new'} />
      <div className="body">
        <div className="line1">
          <span className="name">{profileName(g.profile)}</span>
        </div>
        <div className="line2">
          <span className="preview">{listTime(g.lastAt)}</span>
        </div>
      </div>
      <span
        className="icon-btn"
        role="button"
        aria-label="Optionen"
        onClick={(e) => {
          e.stopPropagation();
          rowMenu.openAt(e.currentTarget as HTMLElement, g);
        }}
      >
        <MoreVertical size={18} />
      </span>
    </button>
  );

  return (
    <>
      <div className="pane-header">
        <h1>Aktuelles</h1>
        <button className="icon-btn" aria-label="Status hinzufügen" title="Status hinzufügen" onClick={(e) => addMenu.openAt(e.currentTarget, undefined)}>
          <Plus size={21} />
        </button>
      </div>
      <div className="pane-body scroll">
        <div className="section-title" style={{ padding: '10px 16px 4px' }}>Status</div>
        <div className="list-item">
          <div style={{ position: 'relative' }} onClick={() => (mine ? open([mine], mine) : fileRef.current?.click())}>
            <Avatar name={me?.displayName ?? 'Ich'} url={me?.avatarThumbUrl ?? me?.avatarUrl} id={myId ?? undefined} ring={mine ? 'seen' : undefined} />
            {!mine && (
              <span style={{ position: 'absolute', right: -2, bottom: -2, width: 20, height: 20, borderRadius: '50%', background: 'var(--brand)', color: '#fff', display: 'grid', placeItems: 'center', border: '2px solid var(--bg-pane)' }}>
                <Plus size={13} />
              </span>
            )}
          </div>
          <button className="body" style={{ background: 'none', border: 0, textAlign: 'left', padding: 0 }} onClick={() => (mine ? open([mine], mine) : fileRef.current?.click())}>
            <div className="line1">
              <span className="name">Mein Status</span>
            </div>
            <div className="line2">
              <span className="preview">{mine ? `${mine.items.length} ${mine.items.length === 1 ? 'Update' : 'Updates'} · ${listTime(mine.lastAt)}` : 'Tippe, um einen Status hinzuzufügen'}</span>
            </div>
          </button>
          <button className="icon-btn" aria-label="Text-Status" title="Text-Status" onClick={() => setTextModal(true)}>
            <Pencil size={19} />
          </button>
          <button className="icon-btn" aria-label="Foto- oder Video-Status" title="Foto/Video" onClick={() => fileRef.current?.click()}>
            <Camera size={19} />
          </button>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept="image/*,video/*"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) setMediaFile(f);
          }}
        />
        {groups === null ? (
          <div className="center pad">
            <Spinner />
          </div>
        ) : (
          <>
            {recent.length > 0 && <div className="section-title" style={{ padding: '10px 16px 4px' }}>Neu</div>}
            {recent.map((g) => row(g, [...recent, ...viewed]))}
            {viewed.length > 0 && <div className="section-title" style={{ padding: '10px 16px 4px' }}>Angesehen</div>}
            {viewed.map((g) => row(g, viewed))}
            {muted.length > 0 && (
              <button className="section-title" style={{ padding: '10px 16px 4px', background: 'none', border: 0, width: '100%', textAlign: 'left' }} onClick={() => setShowMuted(!showMuted)}>
                Stummgeschaltet ({muted.length}) {showMuted ? '▴' : '▾'}
              </button>
            )}
            {showMuted && muted.map((g) => row(g, muted))}
            {others.length === 0 && <p className="small muted" style={{ padding: '4px 16px' }}>Status-Updates deiner Kontakte erscheinen hier. Du siehst nur Status von Personen, die dich als Kontakt gespeichert haben.</p>}
          </>
        )}
        <p className="tiny muted" style={{ padding: '2px 16px 8px', display: 'flex', gap: 6 }}>
          <Lock size={12} /> Status sind nur für die gewählte Zielgruppe sichtbar und verschwinden nach 24 Stunden. Sie werden verschlüsselt übertragen, aber (anders als Chats) auf dem Server lesbar gespeichert.
        </p>

        <div className="row" style={{ padding: '12px 16px 4px', justifyContent: 'space-between' }}>
          <div className="section-title" style={{ padding: 0 }}>Kanäle</div>
          {!restricted && (
            <button className="btn ghost small" onClick={() => setDirectory(true)}>
              <Compass size={16} /> Entdecken
            </button>
          )}
        </div>
        {restricted ? (
          <p className="small muted" style={{ padding: '0 16px' }}>Kanäle wurden durch die Elternkontrolle deaktiviert.</p>
        ) : channels === null ? (
          <div className="center pad">
            <Spinner />
          </div>
        ) : (
          <>
            {channels.map((c) => (
              <button key={c.id} className={`list-item${activeChannel === c.id ? ' active' : ''}`} onClick={() => nav(`/channels/${c.id}`)}>
                <Avatar name={c.name} url={c.avatarUrl} id={c.id} />
                <div className="body">
                  <div className="line1">
                    <span className="name">
                      {c.name} {c.verified && <BadgeCheck size={15} color="var(--brand)" style={{ verticalAlign: -2 }} />}
                    </span>
                    <span className={`time${c.unread ? ' unread' : ''}`}>{c.lastPostAt ? listTime(c.lastPostAt) : ''}</span>
                  </div>
                  <div className="line2">
                    <span className="preview">{c.role ? (c.role === 'owner' ? 'Inhaber · ' : 'Admin · ') : ''}{followerText(c.followerCount)}</span>
                    <span className="meta">{!!c.unread && <span className={`badge${c.muted ? ' muted' : ''}`}>{c.unread}</span>}</span>
                  </div>
                </div>
              </button>
            ))}
            {channels.length === 0 && <p className="small muted" style={{ padding: '0 16px' }}>Abonniere Kanäle zu Themen, die dich interessieren.</p>}
            <button className="list-item" onClick={() => setCreateChannel(true)}>
              <div className="avatar" style={{ width: 46, height: 46, background: 'var(--brand-soft)', color: 'var(--brand)' }}>
                <Plus size={22} />
              </div>
              <div className="body">
                <div className="line1">
                  <span className="name">Kanal erstellen</span>
                </div>
              </div>
            </button>
            <button className="list-item" onClick={() => setDirectory(true)}>
              <div className="avatar" style={{ width: 46, height: 46, background: 'var(--bg-input)', color: 'var(--text-2)' }}>
                <Megaphone size={20} />
              </div>
              <div className="body">
                <div className="line1">
                  <span className="name">Kanäle entdecken</span>
                </div>
              </div>
            </button>
          </>
        )}
      </div>
      {addMenu.menu && (
        <Menu
          x={addMenu.menu.x}
          y={addMenu.menu.y}
          onClose={addMenu.close}
          items={[
            { label: 'Text-Status', icon: <Type size={18} />, onClick: () => setTextModal(true) },
            { label: 'Foto oder Video', icon: <Camera size={18} />, onClick: () => fileRef.current?.click() },
            { label: 'Kanal erstellen', icon: <Megaphone size={18} />, hidden: restricted, onClick: () => setCreateChannel(true) },
            { label: 'Status-Datenschutz', icon: <Lock size={18} />, onClick: () => nav('/settings/privacy') },
          ]}
        />
      )}
      {rowMenu.menu && (
        <Menu
          x={rowMenu.menu.x}
          y={rowMenu.menu.y}
          onClose={rowMenu.close}
          items={[
            {
              label: rowMenu.menu.data.muted ? 'Stummschaltung aufheben' : 'Stummschalten',
              icon: <VolumeX size={18} />,
              onClick: async () => {
                const g = rowMenu.menu!.data;
                await api(`/status/mute/${g.userId}`, { body: { muted: !g.muted } }).catch(() => {});
                void loadStatus();
              },
            },
            {
              label: 'Nachricht senden',
              icon: <Send size={18} />,
              onClick: async () => {
                const id = await openDirectChat(rowMenu.menu!.data.userId);
                if (id) nav(`/chats/${id}`);
              },
            },
          ]}
        />
      )}
      {viewer && <StoryViewer groups={viewer.list} start={viewer.start} onClose={() => (setViewer(null), void loadStatus())} onChanged={() => void loadStatus()} />}
      {textModal && <TextStatusModal onClose={() => setTextModal(false)} onPosted={() => void loadStatus()} />}
      {mediaFile && <MediaStatusModal file={mediaFile} onClose={() => setMediaFile(null)} onPosted={() => void loadStatus()} />}
      {directory && <ChannelDirectory onClose={() => (setDirectory(false), void loadChannels())} />}
      {createChannel && <CreateChannelModal onClose={() => (setCreateChannel(false), void loadChannels())} />}
    </>
  );
}
