import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  BadgeCheck,
  Camera,
  ChevronLeft,
  ChevronRight,
  Compass,
  Eye,
  Heart,
  HelpCircle,
  Mic,
  Music,
  Palette,
  Pencil,
  Plus,
  Radio,
  Send,
  Trash2,
  Type,
  X,
  EllipsisVertical,
  BellOff,
  Bell,
  Flag,
  Lock,
  Search,
} from 'lucide-react';
import { absMedia, api, errorText, upload, cachedGet, ApiError } from '../../lib/api';
import { on } from '../../lib/bus';
import { listTime, profileName, timeShort } from '../../lib/format';
import { ghostStatus } from '../../lib/plus';
import { toast, useApp, useChats } from '../../lib/store';
import type { PublicProfile } from '../../lib/types';
import { openDirectChat, report } from '../../lib/chatActions';
import { sendContent } from '../../lib/messaging';
import { Avatar, EmptyState, Menu, Modal, Spinner, Toggle, confirmDialog, useMenu, SkeletonList } from '../../components/ui';
import { VoiceRecorder, type VoiceResult } from '../chats/VoiceRecorder';
import { useT } from '../../i18n';
import { useFeature } from '../../lib/features';
import { useSoftExit } from '../../lib/motion';

/* ───────────── types ───────────── */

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
  music: { title: string; artist?: string; lyrics?: string } | null;
  question: string | null;
  createdAt: string;
  expiresAt: string;
  viewed: boolean;
  liked: boolean;
  viewCount?: number;
  likeCount?: number;
}
/** Status groups without the status that have expired. */
function unexpired(groups: StatusGroup[] | undefined): StatusGroup[] | null {
  if (!groups) return null;
  const now = Date.now();
  return groups.map((g) => ({ ...g, items: g.items.filter((i) => Date.parse(i.expiresAt) > now) })).filter((g) => g.items.length > 0);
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

export const BACKGROUNDS = ['#0f8f5f', '#1a6fb5', '#7b3fb5', '#c2410c', '#be185d', '#0f766e', '#334155', '#a16207', 'linear-gradient(135deg,#0f8f5f,#1a6fb5)', 'linear-gradient(135deg,#be185d,#7b3fb5)'];
export const FONTS: Record<string, string> = {
  sans: 'var(--font)',
  serif: 'Georgia, "Times New Roman", serif',
  mono: 'ui-monospace, SFMono-Regular, Menlo, monospace',
  hand: '"Comic Sans MS", "Segoe Print", "Bradley Hand", cursive',
  bold: 'Impact, "Arial Black", var(--font)',
};

export const CHANNEL_PRIVACY =
  'Kanäle sind öffentliche Einweg-Übertragungen und – anders als deine privaten Chats und Anrufe – nicht Ende-zu-Ende-verschlüsselt. Beiträge werden auf dem Server gespeichert, damit alle Follower sie lesen können. Follower sehen sich gegenseitig nicht; Admins sehen deine Telefonnummer, deinen Namen und dein Profilbild nicht. Admins erhalten nur zusammengefasste Statistiken (Aufrufe, Reaktionen, neue Follower). Antworten auf Fragen sind nur für Admins sichtbar und enthalten keine Profildaten. Kanäle, denen du folgst, werden über deine Geräte synchronisiert.';

/* ───────────── status composer ───────────── */

function TextComposer({ onClose, onPosted }: { onClose: () => void; onPosted: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useSoftExit(box);
  const [text, setText] = useState('');
  const [bg, setBg] = useState(0);
  const [font, setFont] = useState(0);
  const [question, setQuestion] = useState(false);
  const [music, setMusic] = useState<{ title: string; artist: string; lyrics: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const fonts = Object.keys(FONTS);
  const post = async () => {
    if (!text.trim() && !music) return;
    setBusy(true);
    try {
      const body: Record<string, unknown> = { type: question ? 'question' : music ? 'music' : 'text', text: text.trim(), background: BACKGROUNDS[bg], font: fonts[font] };
      if (question) body.question = text.trim().slice(0, 200);
      if (music && !question) body.music = { title: music.title.trim(), artist: music.artist.trim() || undefined, lyrics: music.lyrics.trim() || undefined };
      await api('/status', { body });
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
    <div className="story" ref={box} style={{ background: BACKGROUNDS[bg] }}>
      <div className="frame" style={{ flexDirection: 'column' }}>
        <div className="head" style={{ justifyContent: 'space-between' }}>
          <button className="icon-btn" style={{ color: '#fff' }} onClick={onClose} aria-label="Schließen">
            <X size={22} />
          </button>
          <div className="row" style={{ gap: 4 }}>
            <button className="icon-btn" style={{ color: '#fff' }} onClick={() => setFont((f) => (f + 1) % fonts.length)} title="Schriftart" aria-label="Schriftart">
              <Type size={20} />
            </button>
            <button className="icon-btn" style={{ color: '#fff' }} onClick={() => setBg((b) => (b + 1) % BACKGROUNDS.length)} title="Hintergrund" aria-label="Hintergrund">
              <Palette size={20} />
            </button>
            <button className={`icon-btn`} style={{ color: question ? '#ffd27a' : '#fff' }} onClick={() => setQuestion((q) => !q)} title="Als Frage stellen" aria-label="Als Frage stellen">
              <HelpCircle size={20} />
            </button>
            <button className="icon-btn" style={{ color: music ? '#ffd27a' : '#fff' }} onClick={() => setMusic((m) => (m ? null : { title: '', artist: '', lyrics: '' }))} title="Musik hinzufügen" aria-label="Musik hinzufügen">
              <Music size={20} />
            </button>
          </div>
        </div>
        <textarea
          autoFocus
          className="status-input"
          maxLength={question ? 200 : 700}
          placeholder={question ? 'Stelle deinen Kontakten eine Frage …' : 'Status schreiben …'}
          value={text}
          onChange={(e) => setText(e.target.value)}
          style={{ fontFamily: FONTS[fonts[font]] }}
        />
        {music && (
          <div className="music-card col" style={{ gap: 6 }}>
            <input className="input" placeholder="Titel" maxLength={120} value={music.title} onChange={(e) => setMusic({ ...music, title: e.target.value })} />
            <input className="input" placeholder="Interpret (optional)" maxLength={120} value={music.artist} onChange={(e) => setMusic({ ...music, artist: e.target.value })} />
            <textarea className="textarea" placeholder="Songtext-Auszug (optional)" maxLength={2000} rows={2} value={music.lyrics} onChange={(e) => setMusic({ ...music, lyrics: e.target.value })} />
          </div>
        )}
        <div className="foot" style={{ justifyContent: 'flex-end' }}>
          <StatusAudienceHint />
          <button className="icon-btn solid" style={{ width: 54, height: 54 }} disabled={busy || (!text.trim() && !music?.title.trim())} onClick={() => void post()} aria-label="Posten">
            {busy ? <Spinner size={18} /> : <Send size={22} />}
          </button>
        </div>
      </div>
    </div>
  );
}

function StatusAudienceHint() {
  const nav = useNavigate();
  const mode = useApp((s) => s.me?.privacy.statusAudience ?? 'contacts');
  const label = mode === 'contacts_except' ? 'Meine Kontakte außer …' : mode === 'only_share_with' ? 'Nur teilen mit …' : 'Meine Kontakte';
  return (
    <button className="chip" style={{ marginRight: 'auto', background: 'rgba(0,0,0,.35)', color: '#fff' }} onClick={() => nav('/settings/privacy')}>
      <Lock size={13} /> {label}
    </button>
  );
}

function MediaComposer({ file, voice, onClose, onPosted }: { file?: File; voice?: VoiceResult; onClose: () => void; onPosted: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useSoftExit(box);
  const [caption, setCaption] = useState('');
  const [progress, setProgress] = useState<number | null>(null);
  const [dur, setDur] = useState<number | null>(voice ? Math.round(voice.duration * 1000) : null);
  const url = useMemo(() => URL.createObjectURL(file ?? voice!.blob), [file, voice]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  const isVideo = file?.type.startsWith('video/');
  const isGif = file?.type === 'image/gif';
  const post = async () => {
    const fd = new FormData();
    fd.append('type', voice ? 'voice' : isVideo ? 'video' : isGif ? 'gif' : 'image');
    fd.append('text', caption.trim());
    if (dur) fd.append('durationMs', JSON.stringify(Math.min(dur, 10 * 60_000)));
    fd.append('file', file ?? new File([voice!.blob], 'voice.webm', { type: voice!.blob.type || 'audio/webm' }));
    setProgress(0);
    try {
      await upload('/status', fd, { onProgress: setProgress });
      toast('Status gepostet', 'success');
      onPosted();
      onClose();
    } catch (e) {
      toast(errorText(e), 'error');
      setProgress(null);
    }
  };
  return (
    <div className="story" ref={box}>
      <div className="frame">
        <div className="head">
          <button className="icon-btn" style={{ color: '#fff' }} onClick={onClose} aria-label="Schließen">
            <X size={22} />
          </button>
        </div>
        {voice ? (
          <div className="text-status" style={{ background: BACKGROUNDS[0], flexDirection: 'column', gap: 20 }}>
            <Mic size={64} />
            <audio src={url} controls />
          </div>
        ) : isVideo ? (
          <video src={url} controls autoPlay playsInline style={{ maxWidth: '100%', maxHeight: '100%' }} onLoadedMetadata={(e) => setDur(Math.round(e.currentTarget.duration * 1000))} />
        ) : (
          <img src={url} alt="" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
        )}
        <div className="foot">
          <input className="input" style={{ flex: 1, background: 'rgba(0,0,0,.5)', color: '#fff', border: 0 }} placeholder="Beschriftung hinzufügen …" maxLength={700} value={caption} onChange={(e) => setCaption(e.target.value)} />
          <button className="icon-btn solid" style={{ width: 48, height: 48 }} disabled={progress !== null} onClick={() => void post()} aria-label="Posten">
            {progress !== null ? <span className="small">{Math.round(progress * 100)}%</span> : <Send size={20} />}
          </button>
        </div>
        {dur && dur > 10 * 60_000 && <div className="banner error" style={{ position: 'absolute', top: 70, left: 12, right: 12 }}>Videos im Status dürfen höchstens 10 Minuten lang sein.</div>}
      </div>
    </div>
  );
}

/* ───────────── viewer ───────────── */

function ViewersModal({ statusId, onClose }: { statusId: string; onClose: () => void }) {
  const [list, setList] = useState<{ userId: string; viewedAt: string; liked: boolean; answer: string | null; profile?: PublicProfile }[] | null>(null);
  useEffect(() => {
    api(`/status/${statusId}/viewers`)
      .then(setList)
      .catch((e) => toast(errorText(e), 'error'));
  }, [statusId]);
  return (
    <Modal title={`Gesehen von ${list?.length ?? ''}`} onClose={onClose}>
      {!list && <SkeletonList rows={2} />}
      {list && !list.length && <p className="muted">Noch niemand. Personen, die Lesebestätigungen deaktiviert haben, erscheinen hier nicht.</p>}
      {list?.map((v) => (
        <div key={v.userId} className="list-item" style={{ cursor: 'default' }}>
          <Avatar name={profileName(v.profile)} url={v.profile?.avatarThumbUrl} id={v.userId} size={40} />
          <div className="body">
            <div className="name">{profileName(v.profile)}</div>
            <div className="preview">
              {listTime(v.viewedAt)}
              {v.answer && ` · Antwort: „${v.answer}“`}
            </div>
          </div>
          {v.liked && <Heart size={18} fill="#e04848" color="#e04848" />}
        </div>
      ))}
    </Modal>
  );
}

export function StatusViewer({ groups, startUserId, onClose, onChanged }: { groups: StatusGroup[]; startUserId: string; onClose: () => void; onChanged: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useSoftExit(box);
  const myId = useApp((s) => s.userId);
  const [gi, setGi] = useState(() => Math.max(0, groups.findIndex((g) => g.userId === startUserId)));
  const group = groups[gi];
  const [ii, setIi] = useState(() => {
    const g = groups[Math.max(0, groups.findIndex((x) => x.userId === startUserId))];
    const first = g?.items.findIndex((i) => !i.viewed);
    return g && g.userId !== myId && first !== undefined && first >= 0 ? first : 0;
  });
  const item = group?.items[ii];
  const [progress, setProgress] = useState(0);
  const [paused, setPaused] = useState(false);
  const [reply, setReply] = useState('');
  const [viewers, setViewers] = useState<string | null>(null);
  const [liked, setLiked] = useState<Record<string, boolean>>({});
  const mediaRef = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  const menu = useMenu();
  const mine = group?.userId === myId;
  const name = mine ? 'Mein Status' : profileName(group?.profile);

  const next = useCallback(() => {
    if (!group) return onClose();
    if (ii < group.items.length - 1) setIi(ii + 1);
    else if (gi < groups.length - 1) {
      setGi(gi + 1);
      setIi(0);
    } else onClose();
  }, [gi, ii, group, groups.length, onClose]);
  const prev = () => {
    if (ii > 0) setIi(ii - 1);
    else if (gi > 0) {
      setGi(gi - 1);
      setIi(0);
    }
  };

  // mark as viewed
  useEffect(() => {
    if (!item || mine || item.viewed) return;
    item.viewed = true;
    // invisible mode (Plus); an older server does not know it and then simply notes nothing
    void api(`/status/${item.id}/${ghostStatus() ? 'peek' : 'view'}`, { method: 'POST' }).then(onChanged).catch(() => {});
  }, [item?.id]);

  // progress timer (videos/voice use their real duration)
  useEffect(() => {
    setProgress(0);
    if (!item) return;
    const timed = item.type === 'video' || item.type === 'voice';
    if (timed) return;
    const total = item.type === 'text' || item.type === 'question' || item.type === 'music' ? Math.min(12000, Math.max(5000, item.text.length * 70)) : 6000;
    let last = performance.now();
    let acc = 0;
    let raf = 0;
    const tick = (now: number) => {
      if (!pausedRef.current) acc += now - last;
      last = now;
      const p = acc / total;
      setProgress(Math.min(1, p));
      if (p >= 1) next();
      else raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [item?.id]);
  const pausedRef = useRef(false);
  pausedRef.current = paused || !!viewers || !!menu.menu || reply.length > 0;
  useEffect(() => {
    const m = mediaRef.current;
    if (!m) return;
    if (pausedRef.current) m.pause();
    else void m.play().catch(() => {});
  }, [pausedRef.current, item?.id]);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (e.key === 'ArrowRight') next();
      if (e.key === 'ArrowLeft') prev();
      if (e.key === 'Escape') onClose();
      if (e.key === ' ') setPaused((p) => !p);
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  });

  if (!group || !item) return null;
  const isLiked = liked[item.id] ?? item.liked;

  const sendReply = async () => {
    const text = reply.trim();
    if (!text) return;
    try {
      if (item.type === 'question') {
        await api(`/status/${item.id}/answer`, { body: { answer: text } });
        toast('Antwort gesendet', 'success');
      } else {
        const chatId = await openDirectChat(group.userId);
        if (!chatId) return;
        const quote = item.text ? `„${item.text.slice(0, 80)}${item.text.length > 80 ? '…' : ''}“` : item.type === 'video' ? '🎥 Video' : item.type === 'voice' ? '🎤 Sprachstatus' : '📷 Foto';
        await sendContent(chatId, { type: 'text', text: `↩️ Antwort auf deinen Status ${quote}:\n${text}` });
        toast('Antwort gesendet', 'success');
      }
      setReply('');
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };

  const toggleLike = async () => {
    const v = !isLiked;
    setLiked((l) => ({ ...l, [item.id]: v }));
    await api(`/status/${item.id}/like`, { body: { liked: v } }).catch((e) => toast(errorText(e), 'error'));
  };

  const remove = async () => {
    if (!(await confirmDialog('Status löschen?', 'Der Status wird für alle gelöscht.', { danger: true, confirmLabel: 'Löschen' }))) return;
    await api(`/status/${item.id}`, { method: 'DELETE' }).catch((e) => toast(errorText(e), 'error'));
    onChanged();
    onClose();
  };

  const mute = async (muted: boolean) => {
    await api(`/status/mute/${group.userId}`, { body: { muted } }).catch((e) => toast(errorText(e), 'error'));
    toast(muted ? 'Status-Updates stummgeschaltet' : 'Stummschaltung aufgehoben');
    onChanged();
  };

  const media = absMedia(item.mediaUrl);
  return (
    <div className="story" ref={box} role="dialog" aria-label={`Status von ${name}`}>
      <div className="frame" onPointerDown={() => setPaused(true)} onPointerUp={() => setPaused(false)} onPointerLeave={() => setPaused(false)}>
        <div className="bars">
          {group.items.map((x, i) => (
            <div key={x.id}>
              <i style={{ width: `${i < ii ? 100 : i === ii ? progress * 100 : 0}%` }} />
            </div>
          ))}
        </div>
        <div className="head" onPointerDown={(e) => e.stopPropagation()}>
          <Avatar name={name} url={mine ? useApp.getState().me?.avatarThumbUrl : group.profile?.avatarThumbUrl} id={group.userId} size={38} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 600 }}>{name}</div>
            <div className="small" style={{ opacity: 0.8 }}>{listTime(item.createdAt) === timeShort(item.createdAt) ? timeShort(item.createdAt) : `${listTime(item.createdAt)}, ${timeShort(item.createdAt)}`}</div>
          </div>
          <button className="icon-btn" style={{ color: '#fff' }} onClick={(e) => menu.openAt(e.currentTarget, undefined)} aria-label="Menü">
            <EllipsisVertical size={20} />
          </button>
          <button className="icon-btn" style={{ color: '#fff' }} onClick={onClose} aria-label="Schließen">
            <X size={22} />
          </button>
        </div>
        {item.type === 'image' || item.type === 'gif' || item.type === 'sticker' ? (
          <img src={media} alt={item.text || 'Status'} style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
        ) : item.type === 'video' ? (
          <video
            key={item.id}
            ref={mediaRef}
            src={media}
            autoPlay
            playsInline
            style={{ maxWidth: '100%', maxHeight: '100%' }}
            onTimeUpdate={(e) => setProgress(e.currentTarget.currentTime / (e.currentTarget.duration || 1))}
            onEnded={next}
          />
        ) : item.type === 'voice' ? (
          <div className="text-status" style={{ background: item.background ?? BACKGROUNDS[0], flexDirection: 'column', gap: 16 }}>
            <Mic size={72} />
            <audio key={item.id} ref={mediaRef} src={media} autoPlay onTimeUpdate={(e) => setProgress(e.currentTarget.currentTime / (e.currentTarget.duration || 1))} onEnded={next} />
          </div>
        ) : (
          <div className="text-status" style={{ background: item.background ?? BACKGROUNDS[0], fontFamily: FONTS[item.font ?? 'sans'] ?? FONTS.sans, flexDirection: 'column', gap: 18 }}>
            {item.type === 'question' && <HelpCircle size={40} />}
            <div style={{ whiteSpace: 'pre-wrap' }}>{item.text}</div>
            {item.music && (
              <div className="music-card">
                <Music size={18} /> <b>{item.music.title}</b>
                {item.music.artist && <span> · {item.music.artist}</span>}
                {item.music.lyrics && <div className="small" style={{ marginTop: 6, whiteSpace: 'pre-wrap', fontWeight: 400 }}>{item.music.lyrics}</div>}
              </div>
            )}
          </div>
        )}
        {item.text && item.type !== 'text' && item.type !== 'question' && item.type !== 'music' && <div className="story-caption">{item.text}</div>}
        <button className="tap" style={{ left: 0, background: 'none', border: 0 }} onClick={prev} aria-label="Vorheriger Status">
          <ChevronLeft className="tap-ic" />
        </button>
        <button className="tap" style={{ right: 0, background: 'none', border: 0 }} onClick={next} aria-label="Nächster Status">
          <ChevronRight className="tap-ic" />
        </button>
        <div className="foot" onPointerDown={(e) => e.stopPropagation()}>
          {mine ? (
            <>
              <button className="btn secondary" onClick={() => setViewers(item.id)}>
                <Eye size={17} /> {item.viewCount ?? 0}
                {!!item.likeCount && (
                  <>
                    {' '}
                    · <Heart size={15} /> {item.likeCount}
                  </>
                )}
              </button>
              <div style={{ flex: 1 }} />
              <button className="icon-btn" style={{ color: '#fff' }} onClick={() => void remove()} aria-label="Status löschen">
                <Trash2 size={20} />
              </button>
            </>
          ) : (
            <>
              <input
                className="input"
                style={{ flex: 1, background: 'rgba(0,0,0,.5)', color: '#fff', border: 0 }}
                placeholder={item.type === 'question' ? 'Antworten (nur für die Person sichtbar) …' : 'Antworten …'}
                value={reply}
                onChange={(e) => setReply(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void sendReply()}
                maxLength={item.type === 'question' ? 300 : 4000}
              />
              {reply.trim() ? (
                <button className="icon-btn solid" onClick={() => void sendReply()} aria-label="Senden">
                  <Send size={18} />
                </button>
              ) : (
                <button className="icon-btn" style={{ color: isLiked ? '#e04848' : '#fff' }} onClick={() => void toggleLike()} aria-label={isLiked ? 'Gefällt mir nicht mehr' : 'Gefällt mir'}>
                  <Heart size={24} fill={isLiked ? '#e04848' : 'none'} />
                </button>
              )}
            </>
          )}
        </div>
      </div>
      {viewers && <ViewersModal statusId={viewers} onClose={() => setViewers(null)} />}
      {menu.menu && (
        <Menu
          x={menu.menu.x}
          y={menu.menu.y}
          onClose={menu.close}
          items={
            mine
              ? [{ label: 'Löschen', icon: <Trash2 size={18} />, danger: true, onClick: () => void remove() }]
              : [
                  group.muted
                    ? { label: 'Stummschaltung aufheben', icon: <Bell size={18} />, onClick: () => void mute(false) }
                    : { label: 'Stummschalten', icon: <BellOff size={18} />, onClick: () => void mute(true) },
                  { label: 'Melden', icon: <Flag size={18} />, danger: true, onClick: () => void report('status', item.id, { evidence: [] }) },
                ]
          }
        />
      )}
    </div>
  );
}

/* ───────────── channels: directory & creation ───────────── */

export function ChannelDirectoryModal({ onClose }: { onClose: () => void }) {
  const nav = useNavigate();
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<'popular' | 'new'>('popular');
  const [list, setList] = useState<Channel[] | null>(() => cachedGet<Channel[]>('/channels/directory', { sort: 'popular' }) ?? null);
  useEffect(() => {
    const id = setTimeout(() => {
      api<Channel[]>('/channels/directory', { query: { q: query.trim() || undefined, sort }, cache: !query.trim() })
        .then(setList)
        .catch((e) => toast(errorText(e), 'error'));
    }, 250);
    return () => clearTimeout(id);
  }, [query, sort]);
  const follow = async (c: Channel) => {
    try {
      if (c.following) await api(`/channels/${c.id}/follow`, { method: 'DELETE' });
      else await api(`/channels/${c.id}/follow`, { method: 'POST' });
      setList((l) => l?.map((x) => (x.id === c.id ? { ...x, following: !c.following, followerCount: x.followerCount + (c.following ? -1 : 1) } : x)) ?? l);
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  return (
    <Modal title="Kanäle entdecken" onClose={onClose} wide>
      <div className="search" style={{ margin: '0 0 8px' }}>
        <Search size={17} />
        <input autoFocus placeholder="Kanäle suchen" value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>
      <div className="chips" style={{ padding: '0 0 8px' }}>
        <button className={`chip${sort === 'popular' ? ' active' : ''}`} onClick={() => setSort('popular')}>
          Beliebt
        </button>
        <button className={`chip${sort === 'new' ? ' active' : ''}`} onClick={() => setSort('new')}>
          Neu
        </button>
      </div>
      {!list && <SkeletonList rows={3} />}
      {list && !list.length && <p className="muted">Keine Kanäle gefunden.</p>}
      {list?.map((c) => (
        <div key={c.id} className="list-item" onClick={() => (onClose(), nav(`/channels/${c.id}`))}>
          <Avatar name={c.name} url={c.avatarUrl} id={c.id} size={44} />
          <div className="body">
            <div className="line1">
              <span className="name">{c.name}</span>
              {c.verified && <BadgeCheck size={16} color="var(--brand)" />}
            </div>
            <div className="preview">{c.followerCount.toLocaleString('de-DE')} Follower{c.description ? ` · ${c.description}` : ''}</div>
          </div>
          <button
            className={`btn small${c.following ? ' secondary' : ''}`}
            onClick={(e) => {
              e.stopPropagation();
              void follow(c);
            }}
          >
            {c.following ? 'Gefolgt' : 'Folgen'}
          </button>
        </div>
      ))}
      <p className="small muted">{CHANNEL_PRIVACY}</p>
    </Modal>
  );
}

export function CreateChannelModal({ onClose }: { onClose: () => void }) {
  const nav = useNavigate();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [handle, setHandle] = useState('');
  const [isPublic, setIsPublic] = useState(true);
  const [reactions, setReactions] = useState<'any' | 'default' | 'none'>('any');
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const create = async () => {
    setBusy(true);
    try {
      const c = await api<Channel>('/channels', { body: { name: name.trim(), description, handle: handle.trim() || undefined, isPublic, reactions } });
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
        <button className="btn" disabled={!name.trim() || !accepted || busy || (!!handle && !/^[a-zA-Z0-9_.]{3,40}$/.test(handle))} onClick={() => void create()}>
          {busy && <Spinner size={16} />} Kanal erstellen
        </button>
      }
    >
      <div className="col">
        <input className="input" placeholder="Name des Kanals" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        <textarea className="textarea" placeholder="Beschreibung (optional)" maxLength={2000} rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
        <label className="col" style={{ gap: 4 }}>
          <span className="small muted">Kanal-Handle für den Link (optional, 3–40 Zeichen: a–z, 0–9, _ und .)</span>
          <input className="input" placeholder="z. B. verda_news" maxLength={40} value={handle} onChange={(e) => setHandle(e.target.value.replace(/\s/g, ''))} />
        </label>
        <label className="row" style={{ justifyContent: 'space-between' }}>
          <span>
            Öffentlich auffindbar
            <div className="small muted">Erscheint im Kanalverzeichnis. Private Kanäle sind nur per Einladungslink erreichbar.</div>
          </span>
          <Toggle on={isPublic} onChange={setIsPublic} />
        </label>
        <label className="col" style={{ gap: 4 }}>
          <span className="small muted">Reaktionen</span>
          <select className="select" value={reactions} onChange={(e) => setReactions(e.target.value as any)}>
            <option value="any">Alle Emojis</option>
            <option value="default">Nur Standard-Emojis</option>
            <option value="none">Keine Reaktionen</option>
          </select>
        </label>
        <div className="banner info" style={{ borderRadius: 10, alignItems: 'flex-start' }}>
          <Radio size={18} style={{ flex: 'none', marginTop: 2 }} />
          <span>{CHANNEL_PRIVACY}</span>
        </div>
        <label className="row" style={{ cursor: 'pointer' }}>
          <input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} />
          <span className="small">Ich habe die Kanal-Richtlinien gelesen und bin für die Inhalte meines Kanals verantwortlich.</span>
        </label>
      </div>
    </Modal>
  );
}

/* ───────────── list pane ───────────── */

export default function StatusTab() {
  const t = useT();
  const nav = useNavigate();
  const me = useApp((s) => s.me);
  const myId = useApp((s) => s.userId);
  const channelsFlag = useFeature('channels');
  const statusOn = useFeature('status');
  const channelsDisabled = useApp((s) => !!s.me?.restrictions?.channelsDisabled) || !channelsFlag;
  // last known lists at once (without status that expired since), then fresh ones from the server
  const [groups, setGroups] = useState<StatusGroup[] | null>(() => unexpired(cachedGet<StatusGroup[]>('/status')));
  const [channels, setChannels] = useState<Channel[] | null>(() => cachedGet<Channel[]>('/channels') ?? null);
  const [viewer, setViewer] = useState<{ userId: string; list: StatusGroup[] } | null>(null);
  const [compose, setCompose] = useState<null | { kind: 'text' } | { kind: 'media'; file: File } | { kind: 'voice'; voice?: VoiceResult }>(null);
  const [modal, setModal] = useState<null | 'directory' | 'create' | 'privacy'>(null);
  const [showMuted, setShowMuted] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const headMenu = useMenu();

  const load = useCallback(async () => {
    try {
      const g = await api<StatusGroup[]>('/status', { cache: true });
      useChats.getState().setProfiles(g.map((x) => x.profile).filter(Boolean) as PublicProfile[]);
      setGroups(g);
    } catch (e) {
      setGroups((x) => x ?? []);
      if (!(e instanceof ApiError && e.status === 0)) toast(errorText(e), 'error');
    }
  }, []);
  const loadChannels = useCallback(async () => {
    try {
      setChannels(await api<Channel[]>('/channels', { cache: true }));
    } catch {
      setChannels((x) => x ?? []);
    }
  }, []);

  useEffect(() => {
    void load();
    void loadChannels();
    const offs = [
      ...['ws:status:new', 'ws:status:viewed', 'ws:status:liked', 'ws:status:deleted'].map((e) => on(e, () => void load())),
      on('ws:channel:post', () => void loadChannels()),
      on('ws:channel:update', () => void loadChannels()),
    ];
    return () => offs.forEach((f) => f());
  }, [load, loadChannels]);

  const mine = groups?.find((g) => g.userId === myId);
  const others = (groups ?? []).filter((g) => g.userId !== myId);
  const recent = others.filter((g) => !g.muted && !g.allViewed);
  const viewed = others.filter((g) => !g.muted && g.allViewed);
  const muted = others.filter((g) => g.muted);

  const open = (userId: string, list: StatusGroup[]) => setViewer({ userId, list });
  const pick = (f: File | undefined) => {
    if (!f) return;
    if (!/^(image|video)\//.test(f.type)) return toast('Bitte ein Foto oder Video auswählen', 'error');
    setCompose({ kind: 'media', file: f });
  };

  const row = (g: StatusGroup, list: StatusGroup[]) => (
    <button key={g.userId} className="list-item" onClick={() => open(g.userId, list)}>
      <Avatar name={profileName(g.profile)} url={g.profile?.avatarThumbUrl} id={g.userId} ring={g.allViewed ? 'seen' : 'new'} />
      <div className="body">
        <div className="name">{profileName(g.profile)}</div>
        <div className="preview">{listTime(g.lastAt)}</div>
      </div>
    </button>
  );

  return (
    <>
      <div className="pane-header">
        <h1>{t('Aktuelles')}</h1>
        <button className="icon-btn" onClick={() => fileRef.current?.click()} title="Foto/Video-Status" aria-label="Foto- oder Video-Status">
          <Camera size={20} />
        </button>
        <button className="icon-btn" onClick={() => setCompose({ kind: 'text' })} title="Text-Status" aria-label="Text-Status">
          <Pencil size={19} />
        </button>
        <button className="icon-btn" onClick={(e) => headMenu.openAt(e.currentTarget, undefined)} aria-label="Menü">
          <EllipsisVertical size={20} />
        </button>
      </div>
      <input ref={fileRef} type="file" accept="image/*,video/*" hidden onChange={(e) => (pick(e.target.files?.[0]), (e.target.value = ''))} />
      <div className="pane-body scroll">
        <div className="section-title">Status</div>
        {!statusOn && <p className="small muted" style={{ padding: '4px 16px' }}>Status-Updates sind derzeit nicht verfügbar.</p>}
        {statusOn && (
        <div className="list-item" role="button" tabIndex={0} onClick={() => (mine ? open(myId!, [mine]) : fileRef.current?.click())}>
          <div style={{ position: 'relative' }}>
            <Avatar name={me?.displayName ?? 'Ich'} url={me?.avatarThumbUrl} id={myId ?? undefined} ring={mine ? 'seen' : undefined} />
            {!mine && (
              <span className="add-dot">
                <Plus size={14} />
              </span>
            )}
          </div>
          <div className="body">
            <div className="name">Mein Status</div>
            <div className="preview">{mine ? `${mine.items.length} ${mine.items.length === 1 ? 'Update' : 'Updates'} · ${listTime(mine.lastAt)}` : 'Tippe, um ein Status-Update hinzuzufügen'}</div>
          </div>
          <button
            className="icon-btn"
            onClick={(e) => {
              e.stopPropagation();
              setCompose({ kind: 'voice' });
            }}
            aria-label="Sprachstatus aufnehmen"
            title="Sprachstatus"
          >
            <Mic size={19} />
          </button>
        </div>
        )}
        {!groups && <SkeletonList rows={3} />}
        {recent.length > 0 && <div className="section-title">Neue Updates</div>}
        {recent.map((g) => row(g, recent))}
        {viewed.length > 0 && <div className="section-title">Angesehen</div>}
        {viewed.map((g) => row(g, viewed))}
        {muted.length > 0 && (
          <button className="section-title" style={{ border: 0, background: 'none', width: '100%', textAlign: 'left', cursor: 'pointer' }} onClick={() => setShowMuted((s) => !s)}>
            Stummgeschaltet ({muted.length}) {showMuted ? '▾' : '▸'}
          </button>
        )}
        {showMuted && muted.map((g) => row(g, muted))}
        {groups && !others.length && <p className="small muted" style={{ padding: '4px 16px' }}>Status-Updates deiner Kontakte erscheinen hier. Du siehst Updates von Personen, die deine Nummer gespeichert haben.</p>}

        {!channelsDisabled && (
          <>
            <div className="section-title row" style={{ justifyContent: 'space-between' }}>
              <span>Kanäle</span>
              <button className="btn ghost small" onClick={() => setModal('directory')}>
                <Compass size={15} /> Entdecken
              </button>
            </div>
            {channels?.map((c) => (
              <button key={c.id} className="list-item" onClick={() => nav(`/channels/${c.id}`)}>
                <Avatar name={c.name} url={c.avatarUrl} id={c.id} />
                <div className="body">
                  <div className="line1">
                    <span className="name">{c.name}</span>
                    {c.verified && <BadgeCheck size={16} color="var(--brand)" />}
                    <span className={`time${c.unread ? ' unread' : ''}`}>{listTime(c.lastPostAt)}</span>
                  </div>
                  <div className="line2">
                    <span className="preview">{c.role ? (c.role === 'owner' ? 'Eigentümer' : 'Admin') : `${c.followerCount.toLocaleString('de-DE')} Follower`}</span>
                    {c.muted && <BellOff size={14} color="var(--text-3)" />}
                    {!!c.unread && <span className={`badge${c.muted ? ' muted' : ''}`}>{c.unread}</span>}
                  </div>
                </div>
              </button>
            ))}
            {channels && !channels.length && (
              <EmptyState icon={<Radio size={34} />} title="Bleib auf dem Laufenden" text="Folge Kanälen zu Themen, die dich interessieren." action={<button className="btn small" onClick={() => setModal('directory')}>Kanäle entdecken</button>} />
            )}
            <button className="list-item" onClick={() => setModal('create')}>
              <div className="avatar center" style={{ width: 46, height: 46, borderRadius: '50%', background: 'var(--brand-soft)', color: 'var(--brand)' }}>
                <Plus size={22} />
              </div>
              <div className="body">
                <div className="name">Kanal erstellen</div>
              </div>
            </button>
          </>
        )}
      </div>
      {headMenu.menu && (
        <Menu
          x={headMenu.menu.x}
          y={headMenu.menu.y}
          onClose={headMenu.close}
          items={[
            { label: 'Status-Datenschutz', icon: <Lock size={18} />, onClick: () => nav('/settings/privacy') },
            { label: 'Kanäle entdecken', icon: <Compass size={18} />, onClick: () => setModal('directory'), hidden: channelsDisabled },
            { label: 'Kanal erstellen', icon: <Plus size={18} />, onClick: () => setModal('create'), hidden: channelsDisabled },
            { label: 'Datenschutz bei Kanälen', icon: <Radio size={18} />, onClick: () => setModal('privacy') },
          ]}
        />
      )}
      {viewer && <StatusViewer groups={viewer.list} startUserId={viewer.userId} onClose={() => setViewer(null)} onChanged={() => void load()} />}
      {compose?.kind === 'text' && <TextComposer onClose={() => setCompose(null)} onPosted={() => void load()} />}
      {compose?.kind === 'media' && <MediaComposer file={compose.file} onClose={() => setCompose(null)} onPosted={() => void load()} />}
      {compose?.kind === 'voice' && !compose.voice && (
        <Modal title="Sprachstatus" onClose={() => setCompose(null)}>
          <VoiceRecorder chatId="" onCancel={() => setCompose(null)} onSend={(v) => setCompose({ kind: 'voice', voice: v })} />
        </Modal>
      )}
      {compose?.kind === 'voice' && compose.voice && <MediaComposer voice={compose.voice} onClose={() => setCompose(null)} onPosted={() => void load()} />}
      {modal === 'directory' && <ChannelDirectoryModal onClose={() => setModal(null)} />}
      {modal === 'create' && <CreateChannelModal onClose={() => setModal(null)} />}
      {modal === 'privacy' && (
        <Modal title="Datenschutz bei Kanälen" onClose={() => setModal(null)}>
          <p style={{ lineHeight: 1.55, marginTop: 0 }}>{CHANNEL_PRIVACY}</p>
          <p className="small muted">Status-Updates werden nur den Kontakten angezeigt, die du in den Datenschutzeinstellungen auswählst, und nach 24 Stunden automatisch gelöscht. Sie werden in dieser Version serverseitig (transportverschlüsselt) gespeichert und nicht Ende-zu-Ende-verschlüsselt.</p>
        </Modal>
      )}
    </>
  );
}
