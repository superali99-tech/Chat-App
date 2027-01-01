import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Ban,
  BookmarkCheck,
  CalendarDays,
  Check,
  ChevronDown,
  Clock,
  Download,
  Eye,
  FileText,
  Forward,
  MapPin,
  Mic,
  Pause,
  Pin,
  Play,
  RotateCcw,
  Star,
  Timer,
  UserRound,
  Video,
  Image as ImageIcon,
  Navigation,
} from 'lucide-react';
import type { ChatSummary, LocalMessage, MediaRef } from '../../lib/types';
import { useApp } from '../../lib/store';
import { colorFor, duration, fileSize, mentionName, mentionText, senderName, timeShort } from '../../lib/format';
import { autoDownloadAllowed, objectUrlFor, useMediaUrl } from '../../components/useMedia';
import { Ticks } from './ChatList';
import { computeStatus, markViewed, rsvp, sendControl, vote } from '../../lib/messaging';
import { emit, on } from '../../lib/bus';
import { effectName, playEffect } from '../../lib/effects';
import { isEmojiOnly } from '../../components/EmojiPicker';
import { Spinner, confirmDialog, useLongPress } from '../../components/ui';
import { downloadMedia, extFor, saveBlob } from '../../lib/media';
import { openDirectChat } from '../../lib/chatActions';
import { updateMessage } from '../../lib/db';
import { isSharing, stopLiveShare } from '../../lib/live';
import { AddContactModal } from './NewChat';
import { toast } from '../../lib/store';
import { OrderBlock } from '../business/shop';

/* ───────────── rich text (formatting, links, mentions) ───────────── */

const TOKEN_RE =
  /(@\[[0-9a-f-]{36}\])|(\bhttps?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]])|(\b[\w.+-]+@[\w-]+\.[a-z]{2,}\b)|((?<!\w)\*[^*\n]+\*(?!\w))|((?<!\w)_[^_\n]+_(?!\w))|((?<!\w)~[^~\n]+~(?!\w))|(`[^`\n]+`)/gi;

export async function openLink(url: string) {
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch {
    return;
  }
  const suspicious = host.includes('xn--') || /^\d+\.\d+\.\d+\.\d+$/.test(host) || /@/.test(url.split('?')[0].replace(/^https?:\/\//, ''));
  if (suspicious) {
    const ok = await confirmDialog('Möglicherweise gefährlicher Link', `Dieser Link führt zu „${host}“. Die Adresse ähnelt evtl. einer bekannten Website (Phishing). Nur öffnen, wenn du dem Absender vertraust.`, {
      confirmLabel: 'Trotzdem öffnen',
      danger: true,
    });
    if (!ok) return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

export function RichText({ text, onMention }: { text: string; onMention?: (userId: string) => void }) {
  const parts = useMemo(() => {
    const out: ReactNode[] = [];
    text.split(/```([\s\S]*?)```/g).forEach((block, bi) => {
      if (bi % 2 === 1) {
        out.push(
          <code key={`c${bi}`} className="mono-block">
            {block}
          </code>,
        );
        return;
      }
      let last = 0;
      let k = 0;
      for (const m of block.matchAll(TOKEN_RE)) {
        const idx = m.index ?? 0;
        if (idx > last) out.push(block.slice(last, idx));
        const s = m[0];
        const key = `${bi}-${k++}`;
        if (m[1]) {
          const id = s.slice(2, -1);
          out.push(
            <span key={key} className="mention" onClick={(e) => (e.stopPropagation(), onMention?.(id))}>
              @{mentionName(id)}
            </span>,
          );
        } else if (m[2])
          out.push(
            <a
              key={key}
              href={s}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                void openLink(s);
              }}
            >
              {s}
            </a>,
          );
        else if (m[3])
          out.push(
            <a key={key} href={`mailto:${s}`} onClick={(e) => e.stopPropagation()}>
              {s}
            </a>,
          );
        else if (m[4]) out.push(<b key={key}>{s.slice(1, -1)}</b>);
        else if (m[5]) out.push(<i key={key}>{s.slice(1, -1)}</i>);
        else if (m[6]) out.push(<s key={key}>{s.slice(1, -1)}</s>);
        else if (m[7]) out.push(<code key={key}>{s.slice(1, -1)}</code>);
        last = idx + s.length;
      }
      if (last < block.length) out.push(block.slice(last));
    });
    return out;
  }, [text, onMention]);
  return <>{parts}</>;
}

/* ───────────── helpers ───────────── */

function useUploadProgress(id: string, active: boolean) {
  const [p, setP] = useState<number | null>(null);
  useEffect(() => {
    if (!active) return setP(null);
    return on('upload:progress', (d: { id: string; p: number }) => d.id === id && setP(d.p));
  }, [id, active]);
  return active ? p : null;
}

function UploadOverlay({ p }: { p: number | null }) {
  if (p === null || p >= 1) return null;
  return (
    <span className="dl upload">
      <Spinner size={14} /> {Math.round(p * 100)} %
    </span>
  );
}

function displaySize(ref: MediaRef, maxW = 300, maxH = 360) {
  const w = ref.width || 320;
  const h = ref.height || 240;
  const scale = Math.min(1, maxW / w, maxH / h);
  return { width: Math.max(140, Math.round(w * scale)), height: Math.max(90, Math.round(h * scale)) };
}

/* ───────────── media blocks ───────────── */

function ImageBlock({ m, onOpen, mine }: { m: LocalMessage; onOpen: (m: LocalMessage) => void; mine: boolean }) {
  const ref = m.media!;
  const { url, progress, error, load } = useMediaUrl(ref, m.chatId, autoDownloadAllowed(m.type, ref.size));
  const up = useUploadProgress(m.id, mine && m.status === 'pending');
  const size = m.type === 'sticker' ? { width: 160, height: 160 } : displaySize(ref);
  if (!url)
    return (
      <div className="media-blur" style={size} onClick={(e) => (e.stopPropagation(), void load())}>
        {ref.thumb && <img src={ref.thumb} alt="" />}
        <span className="dl">
          {progress !== null ? (
            <>
              <Spinner size={14} /> {Math.round(progress * 100)} %
            </>
          ) : error ? (
            <>⚠ {error}</>
          ) : (
            <>
              <Download size={16} /> {fileSize(ref.size)}
            </>
          )}
        </span>
      </div>
    );
  return (
    <div style={{ position: 'relative' }}>
      <img
        className="media-img"
        src={url}
        style={m.type === 'sticker' ? { ...size, objectFit: 'contain', background: 'transparent', minWidth: 0, minHeight: 0 } : size}
        onClick={(e) => (e.stopPropagation(), onOpen(m))}
        alt={m.caption ?? (m.type === 'sticker' ? 'Sticker' : 'Foto')}
        draggable={false}
      />
      <div className="center" style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
        <UploadOverlay p={up} />
      </div>
    </div>
  );
}

function VideoBlock({ m, onOpen, mine }: { m: LocalMessage; onOpen: (m: LocalMessage) => void; mine: boolean }) {
  const ref = m.media!;
  const { url, progress, error, load } = useMediaUrl(ref, m.chatId, autoDownloadAllowed('video', ref.size));
  const up = useUploadProgress(m.id, mine && m.status === 'pending');
  const size = displaySize(ref);
  return (
    <div
      className="media-blur"
      style={size}
      onClick={async (e) => {
        e.stopPropagation();
        if (url) onOpen(m);
        else await load();
      }}
    >
      {url ? <video src={url} muted playsInline preload="metadata" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }} /> : ref.thumb && <img src={ref.thumb} alt="" />}
      <span className="dl">
        {up !== null && up < 1 ? (
          <>
            <Spinner size={14} /> {Math.round(up * 100)} %
          </>
        ) : progress !== null ? (
          <>
            <Spinner size={14} /> {Math.round(progress * 100)} %
          </>
        ) : error ? (
          <>⚠ {error}</>
        ) : url ? (
          <>
            <Play size={16} /> {duration(ref.duration)}
          </>
        ) : (
          <>
            <Download size={16} /> {fileSize(ref.size)} · {duration(ref.duration)}
          </>
        )}
      </span>
    </div>
  );
}

function GifBlock({ m, onOpen }: { m: LocalMessage; onOpen: (m: LocalMessage) => void }) {
  if (m.media) return <ImageBlock m={m} onOpen={onOpen} mine={false} />;
  const g = m.gif!;
  const scale = Math.min(1, 280 / (g.width || 200));
  return (
    <video
      className="media-img"
      src={g.mp4 ?? g.url}
      autoPlay
      loop
      muted
      playsInline
      style={{ width: Math.round((g.width || 200) * scale), height: Math.round((g.height || 200) * scale) }}
    />
  );
}

/* voice messages: one shared player so playback continues while scrolling / switching chats */
const players = new Map<string, HTMLAudioElement>();
let current: HTMLAudioElement | null = null;
const SPEEDS = [1, 1.5, 2];

function pseudoWave(seed: string, n = 40) {
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return Array.from({ length: n }, (_, i) => {
    h = (h * 1103515245 + 12345) >>> 0;
    return 0.25 + ((h >>> 8) % 1000) / 1000 * 0.75 * (0.6 + 0.4 * Math.sin(i / 3));
  });
}

function VoicePlayer({ m, mine }: { m: LocalMessage; mine: boolean }) {
  const ref = m.media!;
  const [audio, setAudio] = useState<HTMLAudioElement | null>(players.get(m.id) ?? null);
  const [playing, setPlaying] = useState(!!audio && !audio.paused);
  const [pos, setPos] = useState(audio?.currentTime ?? 0);
  const [loading, setLoading] = useState(false);
  const [speed, setSpeed] = useState(Number(localStorage.getItem('verda.voiceSpeed')) || 1);
  const [showText, setShowText] = useState(false);
  const up = useUploadProgress(m.id, mine && m.status === 'pending');
  const dur = ref.duration || audio?.duration || 0;
  const bars = useMemo(() => {
    const src = ref.waveform?.length ? ref.waveform : pseudoWave(m.id);
    const n = 40;
    return Array.from({ length: n }, (_, i) => src[Math.floor((i / n) * src.length)] ?? 0.3);
  }, [ref.waveform, m.id]);

  useEffect(() => {
    if (!audio) return;
    const upd = () => setPos(audio.currentTime);
    const pl = () => setPlaying(true);
    const pa = () => setPlaying(false);
    const end = () => {
      setPlaying(false);
      setPos(0);
      audio.currentTime = 0;
      emit('voice:ended', { id: m.id, chatId: m.chatId });
    };
    audio.addEventListener('timeupdate', upd);
    audio.addEventListener('play', pl);
    audio.addEventListener('pause', pa);
    audio.addEventListener('ended', end);
    return () => {
      audio.removeEventListener('timeupdate', upd);
      audio.removeEventListener('play', pl);
      audio.removeEventListener('pause', pa);
      audio.removeEventListener('ended', end);
    };
  }, [audio, m.id, m.chatId]);

  const ensure = async () => {
    let a = players.get(m.id);
    if (!a) {
      setLoading(true);
      try {
        const blob = await downloadMedia(ref, m.chatId);
        a = new Audio(objectUrlFor(ref.id, blob));
        a.preload = 'auto';
        players.set(m.id, a);
      } finally {
        setLoading(false);
      }
    }
    setAudio(a);
    return a;
  };

  const toggle = async () => {
    try {
      const a = await ensure();
      if (a.paused) {
        if (current && current !== a) current.pause();
        current = a;
        a.playbackRate = speed;
        await a.play();
        if ('mediaSession' in navigator)
          navigator.mediaSession.metadata = new MediaMetadata({ title: 'Sprachnachricht', artist: senderName(m.senderId), album: 'Verda' });
        if (!mine && !m.viewed) void markViewed(m);
      } else a.pause();
    } catch (e) {
      toast((e as Error).message || 'Wiedergabe nicht möglich', 'error');
    }
  };
  const toggleRef = useRef(toggle);
  toggleRef.current = toggle;
  useEffect(() => on('voice:play', (id: string) => id === m.id && void toggleRef.current()), [m.id]);

  const seek = async (e: React.MouseEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const a = await ensure();
    const d = a.duration && isFinite(a.duration) ? a.duration : dur;
    a.currentTime = ratio * d;
    setPos(a.currentTime);
  };
  const progress = dur ? pos / dur : 0;
  const played = mine ? computeStatus(m) === 'played' : m.viewed;
  return (
    <div>
      <div className="voice" onClick={(e) => e.stopPropagation()}>
        <button className="play" onClick={toggle} aria-label={playing ? 'Pause' : 'Abspielen'}>
          {loading ? <Spinner size={18} /> : playing ? <Pause size={18} /> : <Play size={18} />}
        </button>
        <div className="wave" onClick={seek} role="slider" aria-label="Position" aria-valuenow={Math.round(progress * 100)}>
          {bars.map((v, i) => (
            <span key={i} className={i / bars.length < progress ? 'on' : ''} style={{ height: `${Math.max(10, v * 100)}%` }} />
          ))}
        </div>
        <button
          className="speed"
          onClick={() => {
            const next = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
            setSpeed(next);
            localStorage.setItem('verda.voiceSpeed', String(next));
            if (audio) audio.playbackRate = next;
          }}
        >
          {speed}×
        </button>
      </div>
      <div className="row tiny muted" style={{ gap: 6, marginTop: 2 }}>
        <Mic size={13} style={{ color: played ? 'var(--tick-read)' : 'var(--brand)' }} />
        {playing || pos ? duration(pos) : duration(dur)}
        {up !== null && up < 1 && <span>· {Math.round(up * 100)} %</span>}
        {m.transcript && (
          <button className="link-btn" onClick={(e) => (e.stopPropagation(), setShowText(!showText))}>
            {showText ? 'Transkript ausblenden' : 'Transkript'}
          </button>
        )}
      </div>
      {showText && m.transcript && <div className="small" style={{ marginTop: 4, fontStyle: 'italic' }}>„{m.transcript}“</div>}
    </div>
  );
}

function VideoNoteBlock({ m, mine }: { m: LocalMessage; mine: boolean }) {
  const ref = m.media!;
  const { url, progress, load } = useMediaUrl(ref, m.chatId, autoDownloadAllowed('videonote', ref.size));
  const v = useRef<HTMLVideoElement>(null);
  const [active, setActive] = useState(false);
  const click = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!url) return void load();
    const el = v.current!;
    if (!active) {
      if (current) current.pause();
      el.muted = false;
      el.loop = false;
      el.currentTime = 0;
      await el.play().catch(() => {});
      setActive(true);
      if (!mine && !m.viewed) void markViewed(m);
    } else {
      el.muted = true;
      el.loop = true;
      setActive(false);
    }
  };
  return (
    <div className={`vnote${active ? ' active' : ''}`} onClick={click}>
      {url ? (
        <video
          ref={v}
          src={url}
          playsInline
          muted
          loop
          autoPlay
          onEnded={() => {
            if (v.current) {
              v.current.muted = true;
              v.current.loop = true;
              void v.current.play().catch(() => {});
            }
            setActive(false);
          }}
        />
      ) : (
        <>
          {ref.thumb && <img src={ref.thumb} alt="" />}
          <span className="dl">{progress !== null ? <Spinner size={16} /> : <Download size={18} />}</span>
        </>
      )}
      {!active && url && (
        <span className="vnote-dur">
          <Video size={12} /> {duration(ref.duration)}
        </span>
      )}
    </div>
  );
}

const SAFE_INLINE = ['application/pdf', 'text/plain'];

function FileBlock({ m }: { m: LocalMessage }) {
  const ref = m.media!;
  const [p, setP] = useState<number | null>(null);
  const name = ref.name || `Datei.${extFor(ref.mime)}`;
  const ext = (name.includes('.') ? name.split('.').pop()! : extFor(ref.mime)).slice(0, 4);
  const open = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      setP(0);
      const blob = await downloadMedia(ref, m.chatId, setP);
      if (SAFE_INLINE.includes(ref.mime)) window.open(objectUrlFor(ref.id, blob), '_blank', 'noopener');
      else saveBlob(blob, name);
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setP(null);
    }
  };
  return (
    <div className="file-card" onClick={open} title="Öffnen / speichern">
      <div className="ext">{ext}</div>
      <div style={{ minWidth: 0, flex: 1 }}>
        <div className="ellipsis" style={{ fontWeight: 600, fontSize: 14 }}>
          {name}
        </div>
        <div className="tiny muted">
          {fileSize(ref.size)} · {ext.toUpperCase()}
        </div>
      </div>
      {p !== null ? <Spinner size={18} /> : <Download size={18} className="muted" />}
    </div>
  );
}

function AudioBlock({ m }: { m: LocalMessage }) {
  const ref = m.media!;
  const { url, progress, load } = useMediaUrl(ref, m.chatId, autoDownloadAllowed('audio', ref.size));
  return (
    <div style={{ minWidth: 240 }} onClick={(e) => e.stopPropagation()}>
      <div className="row small" style={{ marginBottom: 6 }}>
        <FileText size={16} /> <span className="ellipsis">{ref.name ?? 'Audio'}</span>
      </div>
      {url ? (
        <audio controls src={url} style={{ width: '100%' }} />
      ) : (
        <button className="btn small secondary" onClick={() => void load()}>
          {progress !== null ? <Spinner size={14} /> : <Download size={14} />} {fileSize(ref.size)}
        </button>
      )}
    </div>
  );
}

/* ───────────── structured content ───────────── */

function ContactBlock({ m }: { m: LocalMessage }) {
  const c = m.contact!;
  const nav = useNavigate();
  const [add, setAdd] = useState(false);
  return (
    <div className="contact-card" onClick={(e) => e.stopPropagation()}>
      <div className="row">
        <div className="avatar" style={{ width: 42, height: 42, background: colorFor(c.phones[0] ?? c.name) }}>
          <UserRound size={20} />
        </div>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 600 }}>{c.name}</div>
          <div className="tiny muted">{c.phones.join(', ')}</div>
        </div>
      </div>
      <div className="row" style={{ marginTop: 8, gap: 6 }}>
        {c.userId && (
          <button
            className="btn small secondary grow"
            onClick={async () => {
              const id = await openDirectChat(c.userId!);
              if (id) nav(`/chats/${id}`);
            }}
          >
            Nachricht
          </button>
        )}
        {c.phones[0] && (
          <button className="btn small secondary grow" onClick={() => setAdd(true)}>
            Speichern
          </button>
        )}
      </div>
      {add && <AddContactModal initialPhone={c.phones[0]} initialName={c.name} onClose={() => setAdd(false)} />}
    </div>
  );
}

function LocationBlock({ m, mine }: { m: LocalMessage; mine: boolean }) {
  const loc = m.location!;
  const lat = m.live?.lat ?? loc.lat;
  const lng = m.live?.lng ?? loc.lng;
  const [, force] = useState(0);
  const isLive = !!loc.liveUntil;
  const active = isLive && loc.liveUntil! > Date.now() && !m.live?.stopped;
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => force((x) => x + 1), 30_000);
    return () => clearInterval(t);
  }, [active]);
  const osm = `https://www.openstreetmap.org/?mlat=${lat.toFixed(6)}&mlon=${lng.toFixed(6)}#map=16/${lat.toFixed(6)}/${lng.toFixed(6)}`;
  return (
    <div className="loc-card" onClick={(e) => e.stopPropagation()}>
      <a className="loc-map" href={osm} target="_blank" rel="noopener noreferrer" title="In OpenStreetMap öffnen">
        <MapPin size={34} />
        {active && <span className="live-dot" />}
      </a>
      <div style={{ padding: '6px 4px 0' }}>
        <div style={{ fontWeight: 600, fontSize: 14 }}>{isLive ? (active ? 'Live-Standort' : 'Live-Standort beendet') : (loc.name ?? 'Standort')}</div>
        {loc.address && <div className="tiny muted">{loc.address}</div>}
        <div className="tiny muted">
          {lat.toFixed(5)}, {lng.toFixed(5)}
          {loc.accuracy ? ` · ±${Math.round(loc.accuracy)} m` : ''}
        </div>
        {isLive && (
          <div className="tiny muted">
            {active ? `Aktualisiert ${timeShort(m.live?.at ?? m.ts)} · bis ${timeShort(loc.liveUntil!)}` : `Zuletzt ${timeShort(m.live?.at ?? m.ts)}`}
          </div>
        )}
        <div className="row" style={{ gap: 6, marginTop: 6 }}>
          <a className="btn small secondary grow" href={osm} target="_blank" rel="noopener noreferrer">
            <Navigation size={14} /> Karte
          </a>
          {mine && active && isSharing(m.id) && (
            <button className="btn small danger grow" onClick={() => void stopLiveShare(m.id)}>
              Teilen beenden
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function PollBlock({ m, onShowVotes }: { m: LocalMessage; onShowVotes: (m: LocalMessage) => void }) {
  const me = useApp((s) => s.userId)!;
  const poll = m.poll!;
  const votes = m.votes ?? {};
  const counts = poll.options.map((_, i) => Object.values(votes).filter((v) => v.includes(i)).length);
  const voters = Object.values(votes).filter((v) => v.length).length;
  const my = votes[me] ?? [];
  const choose = (i: number) => {
    const next = poll.multiple ? (my.includes(i) ? my.filter((x) => x !== i) : [...my, i]) : my.includes(i) ? [] : [i];
    void vote(m, next);
  };
  return (
    <div className="poll" onClick={(e) => e.stopPropagation()}>
      <h4>{poll.question}</h4>
      <div className="tiny muted" style={{ marginBottom: 4 }}>
        {poll.multiple ? 'Mehrere Antworten möglich' : 'Eine Antwort wählen'}
      </div>
      {poll.options.map((o, i) => (
        <div key={i} className="opt" onClick={() => choose(i)} role="button">
          <div className="opt-row">
            <span className={`check${poll.multiple ? ' square' : ''}${my.includes(i) ? ' on' : ''}`}>{my.includes(i) && <Check size={12} />}</span>
            <span className="grow">{o}</span>
            <b className="small">{counts[i]}</b>
          </div>
          <div className="bar">
            <div style={{ width: `${voters ? (counts[i] / voters) * 100 : 0}%` }} />
          </div>
        </div>
      ))}
      <button className="btn ghost small" style={{ width: '100%', marginTop: 4 }} onClick={() => onShowVotes(m)}>
        Stimmen ansehen ({voters})
      </button>
    </div>
  );
}

function icsDate(d: Date) {
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

export function downloadIcs(m: LocalMessage) {
  const ev = m.event!;
  const start = new Date(ev.start);
  const end = ev.end ? new Date(ev.end) : new Date(start.getTime() + 3600_000);
  const esc = (s: string) => s.replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\n/g, '\\n');
  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Verda//Messenger//DE',
    'BEGIN:VEVENT',
    `UID:${m.id}@verda`,
    `DTSTAMP:${icsDate(new Date())}`,
    `DTSTART:${icsDate(start)}`,
    `DTEND:${icsDate(end)}`,
    `SUMMARY:${esc(ev.title)}`,
    ev.description ? `DESCRIPTION:${esc(ev.description + (ev.callLink ? `\n${ev.callLink}` : ''))}` : ev.callLink ? `DESCRIPTION:${esc(ev.callLink)}` : '',
    ev.location ? `LOCATION:${esc(ev.location)}` : '',
    ev.cancelled ? 'STATUS:CANCELLED' : 'STATUS:CONFIRMED',
    'END:VEVENT',
    'END:VCALENDAR',
  ]
    .filter(Boolean)
    .join('\r\n');
  saveBlob(new Blob([ics], { type: 'text/calendar' }), `${ev.title.replace(/[^\w\- äöüÄÖÜß]/g, '').slice(0, 40) || 'event'}.ics`);
}

async function cancelEvent(m: LocalMessage) {
  const ok = await confirmDialog('Veranstaltung absagen?', 'Alle Teilnehmenden sehen, dass die Veranstaltung abgesagt wurde.', { confirmLabel: 'Absagen', danger: true });
  if (!ok) return;
  const u = await updateMessage(m.id, (x) => {
    if (x.event) x.event = { ...x.event, cancelled: true };
  });
  if (u) emit('message', u);
  await sendControl(m.chatId, { type: 'event_cancel', target: m.id });
}

function EventBlock({ m, mine }: { m: LocalMessage; mine: boolean }) {
  const me = useApp((s) => s.userId)!;
  const ev = m.event!;
  const r = m.rsvps ?? {};
  const count = (a: string) => Object.values(r).filter((x) => x === a).length;
  const start = new Date(ev.start);
  const end = ev.end ? new Date(ev.end) : null;
  const fmt = (d: Date) => d.toLocaleString(undefined, { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  const past = (end ?? start).getTime() < Date.now();
  return (
    <div className="event-card" onClick={(e) => e.stopPropagation()}>
      <div className="row" style={{ alignItems: 'flex-start' }}>
        <div className="event-date">
          <span>{start.toLocaleDateString(undefined, { month: 'short' })}</span>
          <b>{start.getDate()}</b>
        </div>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 600, textDecoration: ev.cancelled ? 'line-through' : undefined }}>{ev.title}</div>
          <div className="tiny muted">
            <CalendarDays size={12} /> {fmt(start)}
            {end ? ` – ${end.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}` : ''}
          </div>
          {ev.location && (
            <div className="tiny muted">
              <MapPin size={12} /> {ev.location}
            </div>
          )}
          {ev.cancelled && <span className="tag danger">Abgesagt</span>}
        </div>
      </div>
      {ev.description && <div className="small" style={{ marginTop: 6, whiteSpace: 'pre-wrap' }}>{ev.description}</div>}
      {ev.callLink && !ev.cancelled && (
        <a className="btn small secondary" style={{ marginTop: 6, width: '100%' }} href={ev.callLink}>
          <Video size={14} /> Anruf beitreten
        </a>
      )}
      {!ev.cancelled && !past && (
        <div className="row" style={{ gap: 4, marginTop: 8 }}>
          {(['yes', 'maybe', 'no'] as const).map((a) => (
            <button key={a} className={`chip${r[me] === a ? ' active' : ''}`} style={{ flex: 1, justifyContent: 'center' }} onClick={() => void rsvp(m, a)}>
              {a === 'yes' ? 'Zusage' : a === 'maybe' ? 'Vielleicht' : 'Absage'} {count(a) || ''}
            </button>
          ))}
        </div>
      )}
      <div className="row" style={{ gap: 6, marginTop: 6 }}>
        <button className="btn ghost small grow" onClick={() => downloadIcs(m)}>
          Zum Kalender
        </button>
        {mine && !ev.cancelled && !past && (
          <button className="btn ghost small grow danger-text" onClick={() => void cancelEvent(m)}>
            Absagen
          </button>
        )}
      </div>
    </div>
  );
}

/* ───────────── bubble ───────────── */

export interface BubbleHandlers {
  onMenu: (m: LocalMessage, pos: { x: number; y: number }) => void;
  onReply: (m: LocalMessage) => void;
  onJump: (id: string) => void;
  onOpenMedia: (m: LocalMessage) => void;
  onToggleSelect: (id: string) => void;
  onReactions: (m: LocalMessage) => void;
  onShowVotes: (m: LocalMessage) => void;
  onFailed: (m: LocalMessage) => void;
  onProfile: (userId: string) => void;
}

interface BubbleProps {
  m: LocalMessage;
  chat: ChatSummary;
  first: boolean;
  showSender: boolean;
  selected: boolean;
  selecting: boolean;
  h: BubbleHandlers;
}

function useSwipeReply(cb: () => void) {
  const start = useRef<{ x: number; y: number } | null>(null);
  const [dx, setDx] = useState(0);
  return {
    style: dx ? { transform: `translateX(${dx}px)`, transition: 'none' } : undefined,
    onTouchStart: (e: React.TouchEvent) => {
      start.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    },
    onTouchMove: (e: React.TouchEvent) => {
      if (!start.current) return;
      const x = e.touches[0].clientX - start.current.x;
      const y = Math.abs(e.touches[0].clientY - start.current.y);
      if (y > 30) {
        start.current = null;
        return setDx(0);
      }
      if (x > 0) setDx(Math.min(80, x));
    },
    onTouchEnd: () => {
      if (dx > 60) {
        navigator.vibrate?.(10);
        cb();
      }
      start.current = null;
      setDx(0);
    },
  };
}

function ViewOnceBlock({ m, mine, onOpen }: { m: LocalMessage; mine: boolean; onOpen: (m: LocalMessage) => void }) {
  const label = m.type === 'video' ? 'Video' : m.type === 'voice' ? 'Sprachnachricht' : 'Foto';
  if (mine || m.viewed || !m.media)
    return (
      <div className="row small muted" style={{ padding: '4px 2px' }}>
        <Eye size={16} /> {m.viewed || (!mine && !m.media) ? 'Geöffnet' : `${label} · Einmalansicht`}
      </div>
    );
  if (m.type === 'voice') return <VoicePlayer m={m} mine={mine} />;
  return (
    <button className="btn small secondary" onClick={(e) => (e.stopPropagation(), onOpen(m))}>
      <span className="vo-badge">1</span> {label} ansehen
    </button>
  );
}

function Body({ m, chat, mine, h }: { m: LocalMessage; chat: ChatSummary; mine: boolean; h: BubbleHandlers }) {
  if (m.deletedForEveryone || m.type === 'deleted')
    return (
      <div className="text muted" style={{ fontStyle: 'italic' }}>
        <Ban size={14} style={{ verticalAlign: -2 }} /> {mine ? 'Du hast diese Nachricht gelöscht.' : 'Diese Nachricht wurde gelöscht.'}
      </div>
    );
  if (m.type === 'undecryptable')
    return (
      <div className="text muted" style={{ fontStyle: 'italic' }} title="Die Nachricht konnte noch nicht entschlüsselt werden. Das Gerät des Absenders wird automatisch gebeten, sie erneut zu senden.">
        <Clock size={14} style={{ verticalAlign: -2 }} /> Warte auf diese Nachricht. Das kann etwas dauern.
      </div>
    );
  if (m.viewOnce) return <ViewOnceBlock m={m} mine={mine} onOpen={h.onOpenMedia} />;
  switch (m.type) {
    case 'image':
    case 'sticker':
      return m.media ? <ImageBlock m={m} onOpen={h.onOpenMedia} mine={mine} /> : null;
    case 'gif':
      return <GifBlock m={m} onOpen={h.onOpenMedia} />;
    case 'video':
      return m.media ? <VideoBlock m={m} onOpen={h.onOpenMedia} mine={mine} /> : null;
    case 'videonote':
      return m.media ? <VideoNoteBlock m={m} mine={mine} /> : null;
    case 'voice':
      return m.media ? <VoicePlayer m={m} mine={mine} /> : null;
    case 'audio':
      return m.media ? <AudioBlock m={m} /> : null;
    case 'file':
      return m.media ? <FileBlock m={m} /> : null;
    case 'contact':
      return m.contact ? <ContactBlock m={m} /> : null;
    case 'location':
      return m.location ? <LocationBlock m={m} mine={mine} /> : null;
    case 'poll':
      return m.poll ? <PollBlock m={m} onShowVotes={h.onShowVotes} /> : null;
    case 'event':
      return m.event ? <EventBlock m={m} mine={mine} /> : null;
    case 'order':
      return <OrderBlock m={m} />;
    default:
      return (
        <>
          {m.system?.type === 'business_auto' && (
            <div className="auto-label tiny muted">{m.system.variant === 'away' ? 'Automatische Abwesenheitsnachricht' : 'Automatische Nachricht'}</div>
          )}
          {m.linkPreview && !m.linkPreview.url.startsWith('javascript') && (
            <a
              className="link-card"
              href={m.linkPreview.url}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                void openLink(m.linkPreview!.url);
              }}
            >
              {m.linkPreview.image?.startsWith('data:image/') && <img src={m.linkPreview.image} alt="" />}
              <div className="lc-body">
                <div className="lc-title">{m.linkPreview.title}</div>
                {m.linkPreview.description && <div className="lc-desc">{m.linkPreview.description}</div>}
                <div className="lc-site">{m.linkPreview.siteName ?? new URL(m.linkPreview.url).hostname}</div>
              </div>
            </a>
          )}
          <span className={`text${isEmojiOnly(m.text) && !m.replyTo ? ' big-emoji' : ''}`}>
            <RichText text={m.text ?? ''} onMention={h.onProfile} />
          </span>
          {m.effect && (
            <>
              <br />
              <button className="effect-again" onClick={(e) => (e.stopPropagation(), playEffect(m.effect, true))} aria-label={`Effekt ${effectName(m.effect)} noch einmal abspielen`}>
                <RotateCcw size={12} /> {effectName(m.effect)}
              </button>
            </>
          )}
        </>
      );
  }
}

function Meta({ m, mine, overlay }: { m: LocalMessage; mine: boolean; overlay?: boolean }) {
  const status = mine ? (m.status === 'failed' ? 'failed' : m.status === 'pending' ? 'pending' : computeStatus(m)) : undefined;
  return (
    <span className={`meta${overlay ? ' overlay' : ''}`}>
      {m.keep && <BookmarkCheck size={12} />}
      {m.expiresAt && !m.keep && <Timer size={12} />}
      {m.pinned && m.pinned.until > Date.now() && <Pin size={12} />}
      {m.starred && <Star size={12} />}
      {m.edited && <span>Bearbeitet</span>}
      <span>{timeShort(m.ts)}</span>
      {mine && <Ticks status={status} size={16} />}
    </span>
  );
}

function reactionSummary(r: LocalMessage['reactions']) {
  const counts = new Map<string, number>();
  for (const x of Object.values(r ?? {})) counts.set(x.emoji, (counts.get(x.emoji) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]);
}

export const MessageBubble = memo(function MessageBubble({ m, chat, first, showSender, selected, selecting, h }: BubbleProps) {
  const me = useApp((s) => s.userId);
  const mine = m.senderId === me;
  const lp = useLongPress((e) => h.onMenu(m, { x: e.clientX, y: e.clientY }));
  const swipe = useSwipeReply(() => h.onReply(m));
  const deleted = !!m.deletedForEveryone || m.type === 'deleted';
  const reactions = deleted ? [] : reactionSummary(m.reactions);
  const totalReactions = reactions.reduce((a, [, n]) => a + n, 0);
  const plainMedia = !deleted && !m.viewOnce && ['image', 'video', 'gif', 'sticker'].includes(m.type) && !m.caption && !m.replyTo && !m.forwarded;
  const isSticker = !deleted && !m.viewOnce && (m.type === 'sticker' || m.type === 'videonote');
  const mediaPad = !deleted && !m.viewOnce && ['image', 'video', 'gif', 'sticker', 'videonote'].includes(m.type);
  const cls = ['msg-row', mine ? 'out' : 'in', first ? 'first' : '', reactions.length ? 'has-reactions' : '', selected ? 'selected' : '', selecting ? 'selecting' : ''].filter(Boolean).join(' ');
  return (
    <div
      className={cls}
      id={`m-${m.id}`}
      onClick={selecting ? () => h.onToggleSelect(m.id) : undefined}
      onContextMenu={lp.onContextMenu}
      onTouchStart={(e) => {
        if (!selecting) {
          lp.onTouchStart(e);
          swipe.onTouchStart(e);
        }
      }}
      onTouchMove={(e) => {
        lp.onTouchMove(e);
        swipe.onTouchMove(e);
      }}
      onTouchEnd={() => {
        lp.onTouchEnd();
        swipe.onTouchEnd();
      }}
    >
      {selecting && <span className={`check sel-check${selected ? ' on' : ''}`}>{selected && <Check size={14} />}</span>}
      <div className={`bubble${mediaPad ? ' media' : ''}${isSticker ? ' sticker' : ''}`} style={swipe.style}>
        {showSender && !mine && (
          <div className="sender" style={{ color: colorFor(m.senderId), padding: mediaPad ? '2px 5px' : undefined }} onClick={(e) => (e.stopPropagation(), h.onProfile(m.senderId))}>
            {senderName(m.senderId)}
          </div>
        )}
        {!!m.forwarded && !deleted && (
          <div className="fwd">
            <Forward size={13} /> {m.forwarded >= 5 ? 'Häufig weitergeleitet' : 'Weitergeleitet'}
          </div>
        )}
        {m.replyTo && !deleted && (
          <div className="quote" onClick={(e) => (e.stopPropagation(), h.onJump(m.replyTo!.id))}>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div className="q-name" style={{ color: colorFor(m.replyTo.senderId) }}>
                {m.replyTo.senderId === me ? 'Du' : senderName(m.replyTo.senderId)}
              </div>
              <div className="q-text">
                {m.replyTo.type === 'image' && <ImageIcon size={13} />} {mentionText(m.replyTo.preview)}
              </div>
            </div>
          </div>
        )}
        <Body m={m} chat={chat} mine={mine} h={h} />
        {m.caption && !deleted && !m.viewOnce && (
          <div className="caption text">
            <RichText text={m.caption} onMention={h.onProfile} />
          </div>
        )}
        <Meta m={m} mine={mine} overlay={plainMedia} />
        {!selecting && (
          <button className="bubble-menu" aria-label="Nachrichtenmenü" onClick={(e) => (e.stopPropagation(), h.onMenu(m, { x: e.clientX, y: e.clientY }))}>
            <ChevronDown size={18} />
          </button>
        )}
      </div>
      {mine && m.status === 'failed' && (
        <button className="icon-btn danger-text" title={m.error ?? 'Nicht gesendet'} onClick={(e) => (e.stopPropagation(), h.onFailed(m))} style={{ alignSelf: 'center' }}>
          <RotateCcw size={18} />
        </button>
      )}
      {reactions.length > 0 && (
        <div className="reactions" onClick={(e) => (e.stopPropagation(), h.onReactions(m))}>
          {reactions.slice(0, 3).map(([e]) => (
            <span key={e}>{e}</span>
          ))}
          {totalReactions > 1 && <span className="tiny muted" style={{ alignSelf: 'center' }}>{totalReactions}</span>}
        </div>
      )}
    </div>
  );
});
