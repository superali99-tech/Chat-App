import { useEffect, useMemo, useRef, useState } from 'react';
import { Camera, Check, Circle, FileText, Gift, Heart, Image as ImageIcon, Plus, RefreshCw, Search, Send, Sparkles, Square, Trash2, Upload, Video, Pencil, MapPin, Radio } from 'lucide-react';
import { Avatar, Modal, Spinner, Toggle } from '../../components/ui';
import { api, absMedia, errorText } from '../../lib/api';
import { sendMedia } from '../../lib/media';
import { sendContent } from '../../lib/messaging';
import { useApp, useChats, toast } from '../../lib/store';
import { useContacts } from '../../lib/contacts';
import { kv } from '../../lib/db';
import { aiInChatsAllowed, ensureAiConsent } from '../../lib/ai';
import { currentPosition, startLiveShare } from '../../lib/live';
import { duration, fileSize } from '../../lib/format';
import { ImageEditor } from '../media/ImageEditor';
import type { Content, ContactContent, EventContent, PollContent } from '../../lib/types';
import { openPlusUpsell, usePlus } from '../../lib/plus';
import { STICKER_PACKS, stickerUrl } from '../plus/stickers';
import { PlusCrown } from '../plus/Plus';
import { isXmasSeason } from '../../lib/season';
import { useNavigate } from 'react-router-dom';

/* ───────────── media preview & send ───────────── */

interface Item {
  id: string;
  blob: Blob;
  name: string;
  url: string;
  kind: 'image' | 'video' | 'file' | 'audio';
  caption: string;
}

function kindOf(f: Blob): Item['kind'] {
  if (/^image\/(jpeg|png|webp|gif|avif|bmp)/.test(f.type)) return 'image';
  if (f.type.startsWith('video/')) return 'video';
  if (f.type.startsWith('audio/')) return 'audio';
  return 'file';
}

export function MediaSendModal({
  chatId,
  files,
  onClose,
  replyTo,
  forceDocument,
  onSent,
}: {
  chatId: string;
  files: File[];
  onClose: () => void;
  replyTo?: Content['replyTo'];
  forceDocument?: boolean;
  onSent?: () => void;
}) {
  const [items, setItems] = useState<Item[]>(() =>
    files.map((f, i) => ({ id: `${Date.now()}-${i}`, blob: f, name: f.name, url: URL.createObjectURL(f), kind: forceDocument ? 'file' : kindOf(f), caption: '' })),
  );
  const [idx, setIdx] = useState(0);
  const [hd, setHd] = useState(() => useApp.getState().me?.settings?.mediaQuality === 'hd');
  const [viewOnce, setViewOnce] = useState(false);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const more = useRef<HTMLInputElement>(null);
  const cur = items[idx];
  const visual = items.every((i) => i.kind === 'image' || i.kind === 'video');
  useEffect(() => () => items.forEach((i) => URL.revokeObjectURL(i.url)), []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!cur) return null;
  const setCaption = (v: string) => setItems((l) => l.map((x, i) => (i === idx ? { ...x, caption: v } : x)));
  const remove = (i: number) => {
    const next = items.filter((_, j) => j !== i);
    if (!next.length) return onClose();
    setItems(next);
    setIdx(Math.min(idx, next.length - 1));
  };
  const send = async () => {
    setBusy(true);
    const album = items.length > 1 && visual ? crypto.randomUUID() : undefined;
    try {
      for (const [i, it] of items.entries()) {
        await sendMedia(chatId, it.blob, {
          caption: it.caption.trim() || undefined,
          hd,
          viewOnce: viewOnce && items.length === 1 && visual,
          asDocument: it.kind === 'file' || forceDocument,
          type: it.kind === 'file' ? 'file' : undefined,
          album,
          replyTo: i === 0 ? replyTo : undefined,
          name: it.name,
        });
      }
      onSent?.();
      onClose();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  if (editing && cur.kind === 'image')
    return (
      <div className="overlay" style={{ zIndex: 135 }}>
        <ImageEditor
          file={cur.blob}
          onCancel={() => setEditing(false)}
          onDone={(b) => {
            setItems((l) => l.map((x, i) => (i === idx ? { ...x, blob: b, url: URL.createObjectURL(b) } : x)));
            setEditing(false);
          }}
        />
      </div>
    );
  return (
    <Modal
      title={items.length > 1 ? `${items.length} Dateien senden` : cur.kind === 'file' ? 'Dokument senden' : cur.kind === 'video' ? 'Video senden' : 'Foto senden'}
      onClose={onClose}
      wide
      footer={
        <>
          {visual && (
            <label className="row small" style={{ marginRight: 'auto', gap: 12, flexWrap: 'wrap' }}>
              {items.some((i) => i.kind === 'image') && (
                <span className="row" style={{ gap: 6 }}>
                  <Toggle on={hd} onChange={setHd} label="HD-Qualität" /> HD
                </span>
              )}
              {items.length === 1 && (
                <span className="row" style={{ gap: 6 }} title="Der Empfänger kann das Foto/Video nur einmal öffnen">
                  <Toggle on={viewOnce} onChange={setViewOnce} label="Einmalansicht" /> Einmalansicht
                </span>
              )}
            </label>
          )}
          <button className="btn" disabled={busy} onClick={send}>
            {busy ? <Spinner size={18} /> : <Send size={18} />} Senden
          </button>
        </>
      }
    >
      <div className="media-preview">
        {cur.kind === 'image' && <img src={cur.url} alt="" />}
        {cur.kind === 'video' && <video src={cur.url} controls playsInline />}
        {cur.kind === 'audio' && <audio src={cur.url} controls />}
        {cur.kind === 'file' && (
          <div className="file-card" style={{ cursor: 'default' }}>
            <div className="ext">{cur.name.split('.').pop()?.slice(0, 4)}</div>
            <div>
              <div style={{ fontWeight: 600 }}>{cur.name}</div>
              <div className="tiny muted">{fileSize(cur.blob.size)}</div>
            </div>
          </div>
        )}
      </div>
      <div className="row" style={{ marginTop: 10 }}>
        <input className="input" placeholder="Bildunterschrift hinzufügen …" value={cur.caption} onChange={(e) => setCaption(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && void send()} autoFocus />
        {cur.kind === 'image' && cur.blob.type !== 'image/gif' && (
          <button className="icon-btn" title="Bearbeiten" onClick={() => setEditing(true)}>
            <Pencil size={20} />
          </button>
        )}
      </div>
      <div className="thumb-strip">
        {items.map((it, i) => (
          <div key={it.id} className={`thumb${i === idx ? ' on' : ''}`} onClick={() => setIdx(i)}>
            {it.kind === 'image' ? <img src={it.url} alt="" /> : it.kind === 'video' ? <Video size={20} /> : <FileText size={20} />}
            <button className="thumb-x" onClick={(e) => (e.stopPropagation(), remove(i))} aria-label="Entfernen">
              ×
            </button>
          </div>
        ))}
        <button className="thumb add" onClick={() => more.current?.click()} aria-label="Weitere hinzufügen">
          <Plus size={20} />
        </button>
        <input
          ref={more}
          type="file"
          multiple
          hidden
          accept={forceDocument ? undefined : 'image/*,video/*'}
          onChange={(e) => {
            const fs = [...(e.target.files ?? [])];
            setItems((l) => [...l, ...fs.map((f, i) => ({ id: `${Date.now()}-m${i}`, blob: f, name: f.name, url: URL.createObjectURL(f), kind: forceDocument ? ('file' as const) : kindOf(f), caption: '' }))]);
            e.target.value = '';
          }}
        />
      </div>
    </Modal>
  );
}

/* ───────────── polls & events ───────────── */

export function PollModal({ onClose, onSend }: { onClose: () => void; onSend: (p: PollContent) => void }) {
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState(['', '']);
  const [multiple, setMultiple] = useState(false);
  const valid = question.trim() && options.filter((o) => o.trim()).length >= 2;
  return (
    <Modal
      title="Umfrage erstellen"
      onClose={onClose}
      footer={
        <button className="btn" disabled={!valid} onClick={() => (onSend({ question: question.trim(), options: options.map((o) => o.trim()).filter(Boolean), multiple }), onClose())}>
          <Send size={18} /> Senden
        </button>
      }
    >
      <div className="field">
        <label>Frage</label>
        <input className="input" autoFocus maxLength={255} value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="Frage stellen" />
      </div>
      <label className="small muted">Optionen</label>
      {options.map((o, i) => (
        <div key={i} className="row" style={{ marginBottom: 6 }}>
          <input
            className="input"
            maxLength={100}
            value={o}
            placeholder={`Option ${i + 1}`}
            onChange={(e) => {
              const next = options.map((x, j) => (j === i ? e.target.value : x));
              if (i === options.length - 1 && e.target.value && options.length < 12) next.push('');
              setOptions(next);
            }}
          />
          {options.length > 2 && (
            <button className="icon-btn" onClick={() => setOptions(options.filter((_, j) => j !== i))} aria-label="Entfernen">
              <Trash2 size={16} />
            </button>
          )}
        </div>
      ))}
      <label className="row" style={{ marginTop: 10, justifyContent: 'space-between' }}>
        Mehrere Antworten erlauben <Toggle on={multiple} onChange={setMultiple} />
      </label>
    </Modal>
  );
}

function localInput(d: Date) {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function EventModal({ chatId, onClose, onSend }: { chatId: string; onClose: () => void; onSend: (e: EventContent) => void }) {
  const next = new Date(Date.now() + 86400_000);
  next.setMinutes(0, 0, 0);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [start, setStart] = useState(localInput(next));
  const [end, setEnd] = useState('');
  const [location, setLocation] = useState('');
  const [withCall, setWithCall] = useState(false);
  const [busy, setBusy] = useState(false);
  const create = async () => {
    setBusy(true);
    try {
      let callLink: string | undefined;
      if (withCall) {
        const hours = Math.min(24 * 30, Math.max(24, Math.ceil((Date.parse(start) - Date.now()) / 3600_000) + 24));
        const r = await api<{ link: string }>('/calls/link', { body: { media: 'video', chatId, expiresInHours: hours } });
        callLink = r.link;
      }
      onSend({
        title: title.trim(),
        description: description.trim() || undefined,
        start: new Date(start).toISOString(),
        end: end ? new Date(end).toISOString() : undefined,
        location: location.trim() || undefined,
        callLink,
      });
      onClose();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Veranstaltung erstellen"
      onClose={onClose}
      footer={
        <button className="btn" disabled={!title.trim() || !start || busy} onClick={create}>
          {busy ? <Spinner size={18} /> : <Send size={18} />} Senden
        </button>
      }
    >
      <div className="field">
        <label>Name der Veranstaltung</label>
        <input className="input" autoFocus maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} />
      </div>
      <div className="field">
        <label>Beschreibung (optional)</label>
        <textarea className="textarea" maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} />
      </div>
      <div className="row" style={{ gap: 10 }}>
        <div className="field grow">
          <label>Beginn</label>
          <input className="input" type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />
        </div>
        <div className="field grow">
          <label>Ende (optional)</label>
          <input className="input" type="datetime-local" value={end} min={start} onChange={(e) => setEnd(e.target.value)} />
        </div>
      </div>
      <div className="field">
        <label>Ort (optional)</label>
        <input className="input" maxLength={200} value={location} onChange={(e) => setLocation(e.target.value)} />
      </div>
      <label className="row" style={{ justifyContent: 'space-between' }}>
        Videoanruf-Link hinzufügen <Toggle on={withCall} onChange={setWithCall} />
      </label>
    </Modal>
  );
}

/* ───────────── location ───────────── */

export function LocationModal({ chatId, onClose }: { chatId: string; onClose: () => void }) {
  const [pos, setPos] = useState<{ lat: number; lng: number; accuracy: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    currentPosition()
      .then(setPos)
      .catch((e) => setErr(e.message));
  }, []);
  const sendStatic = async () => {
    if (!pos) return;
    setBusy(true);
    await sendContent(chatId, { type: 'location', location: { lat: pos.lat, lng: pos.lng, accuracy: pos.accuracy, name: name.trim() || undefined } });
    onClose();
  };
  const sendLive = async (minutes: number) => {
    if (!pos) return;
    setBusy(true);
    await startLiveShare(chatId, minutes, pos);
    toast('Live-Standort wird geteilt, solange Verda geöffnet ist', 'success');
    onClose();
  };
  return (
    <Modal title="Standort teilen" onClose={onClose}>
      {!pos && !err && (
        <div className="center" style={{ padding: 30 }}>
          <Spinner /> <span className="muted" style={{ marginLeft: 10 }}>Standort wird ermittelt …</span>
        </div>
      )}
      {err && <div className="notice error">{err}</div>}
      {pos && (
        <>
          <div className="loc-card" style={{ marginBottom: 12 }}>
            <div className="loc-map" style={{ height: 120 }}>
              <MapPin size={34} />
            </div>
            <div className="tiny muted" style={{ padding: 6 }}>
              {pos.lat.toFixed(5)}, {pos.lng.toFixed(5)} · Genauigkeit ±{Math.round(pos.accuracy)} m
            </div>
          </div>
          <div className="field">
            <label>Bezeichnung (optional)</label>
            <input className="input" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} placeholder="z. B. Treffpunkt" />
          </div>
          <button className="btn" style={{ width: '100%' }} disabled={busy} onClick={sendStatic}>
            <MapPin size={18} /> Aktuellen Standort senden
          </button>
          <div className="section-title">Live-Standort teilen</div>
          <div className="row" style={{ gap: 8 }}>
            {[
              [15, '15 Min.'],
              [60, '1 Std.'],
              [480, '8 Std.'],
            ].map(([m, l]) => (
              <button key={m} className="btn secondary grow" disabled={busy} onClick={() => sendLive(m as number)}>
                <Radio size={16} /> {l}
              </button>
            ))}
          </div>
          <p className="tiny muted">Der Standort ist Ende-zu-Ende-verschlüsselt. Karten werden erst beim Öffnen über OpenStreetMap geladen.</p>
        </>
      )}
    </Modal>
  );
}

/* ───────────── contacts ───────────── */

export function ContactPickModal({ onClose, onPick }: { onClose: () => void; onPick: (c: ContactContent) => void }) {
  const { list, loaded, load } = useContacts();
  const [q, setQ] = useState('');
  useEffect(() => {
    if (!loaded) void load().catch(() => {});
  }, [loaded, load]);
  const shown = list.filter((c) => !q || c.name.toLowerCase().includes(q.toLowerCase()) || c.phone.includes(q));
  return (
    <Modal title="Kontakt teilen" onClose={onClose}>
      <div className="search" style={{ margin: '0 0 8px' }}>
        <Search size={17} />
        <input autoFocus placeholder="Kontakte durchsuchen" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {!shown.length && <p className="muted small">Keine Kontakte. Importiere dein Adressbuch über „Neuer Chat → Kontakte importieren“.</p>}
      {shown.map((c) => (
        <button
          key={c.phone}
          className="list-item"
          onClick={() => {
            onPick({ name: c.name, phones: [c.phone], userId: c.userId ?? undefined });
            onClose();
          }}
        >
          <Avatar name={c.name} url={c.profile?.avatarThumbUrl} id={c.userId ?? c.phone} size={40} />
          <div className="body">
            <div className="name">{c.name}</div>
            <div className="tiny muted">{c.phone}</div>
          </div>
        </button>
      ))}
    </Modal>
  );
}

/* ───────────── GIFs ───────────── */

interface Gif {
  id: string;
  title: string;
  width: number;
  height: number;
  preview: string;
  mp4: string;
}

export function GifModal({ onClose, onPick }: { onClose: () => void; onPick: (g: { url: string; mp4: string; width: number; height: number }) => void }) {
  const [q, setQ] = useState('');
  const [list, setList] = useState<Gif[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const h = setTimeout(
      () => {
        setBusy(true);
        const lang = navigator.language?.slice(0, 2) || 'de';
        api<Gif[]>(q.trim() ? '/util/gifs/search' : '/util/gifs/trending', { query: q.trim() ? { q: q.trim(), lang } : { lang } })
          .then((l) => {
            setList(l);
            setErr(null);
          })
          .catch((e) => setErr(errorText(e)))
          .finally(() => setBusy(false));
      },
      q ? 350 : 0,
    );
    return () => clearTimeout(h);
  }, [q]);
  return (
    <Modal title="GIF senden" onClose={onClose} wide>
      <div className="search" style={{ margin: '0 0 8px' }}>
        <Search size={17} />
        <input autoFocus placeholder="GIFs suchen" value={q} onChange={(e) => setQ(e.target.value)} />
        {busy && <Spinner size={16} />}
      </div>
      {err && <div className="notice warn small">{err}</div>}
      <div className="gif-grid">
        {list.map((g) => (
          <button key={g.id} onClick={() => (onPick({ url: g.preview, mp4: g.mp4, width: g.width, height: g.height }), onClose())} title={g.title}>
            <img src={g.preview} alt={g.title} loading="lazy" />
          </button>
        ))}
      </div>
      <p className="tiny muted">GIFs werden über den Verda-Server geladen, damit deine IP-Adresse dem GIF-Anbieter verborgen bleibt.</p>
    </Modal>
  );
}

/* ───────────── stickers ───────────── */

interface SavedSticker {
  id: string;
  blob: Blob;
  at: number;
}

export async function saveSticker(blob: Blob) {
  const list = (await kv.get<SavedSticker[]>('stickers')) ?? [];
  list.unshift({ id: crypto.randomUUID(), blob, at: Date.now() });
  await kv.set('stickers', list.slice(0, 200));
}

async function toStickerWebp(file: Blob): Promise<Blob> {
  const bmp = await createImageBitmap(file);
  const s = Math.min(bmp.width, bmp.height);
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const ctx = c.getContext('2d')!;
  ctx.drawImage(bmp, (bmp.width - s) / 2, (bmp.height - s) / 2, s, s, 0, 0, 512, 512);
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Export fehlgeschlagen'))), 'image/webp', 0.9));
}

function StickerThumb({ s, onClick }: { s: SavedSticker; onClick: () => void }) {
  const url = useMemo(() => URL.createObjectURL(s.blob), [s.blob]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  return (
    <button onClick={onClick}>
      <img src={url} alt="Sticker" />
    </button>
  );
}

const STICKER_TAB_KEY = 'verda.stickers.tab';
const NO_STICKERS: string[] = [];

export function StickerModal({ chatId, onClose }: { chatId: string; onClose: () => void }) {
  const plus = usePlus();
  const nav = useNavigate();
  const packs = STICKER_PACKS.filter((p) => !p.premium || !plus.hidden);
  // the Advent pack: the stickers found behind the calendar's doors, free for everyone; the rest still wrapped
  const advent = useApp((s) => s.me?.advent?.stickers) ?? NO_STICKERS;
  const season = isXmasSeason();
  const adventTab = advent.length > 0 || season;
  const [tab, setTab] = useState<string>(() => {
    const t = localStorage.getItem(STICKER_TAB_KEY);
    return t && (t === 'mine' || t === 'ai' || (t === 'advent' && adventTab) || packs.some((p) => p.id === t)) ? t : 'basics';
  });
  const [list, setList] = useState<SavedSticker[]>([]);
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{ blob: Blob; url: string } | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const aiOn = useApp((s) => aiInChatsAllowed(s));
  useEffect(() => {
    void kv.get<SavedSticker[]>('stickers').then((l) => setList(l ?? []));
  }, []);
  const choose = (t: string) => {
    setTab(t);
    localStorage.setItem(STICKER_TAB_KEY, t);
  };
  const sendSticker = async (blob: Blob) => {
    onClose();
    try {
      await sendMedia(chatId, blob, { type: 'sticker' });
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  const sendPackSticker = async (packId: string, name: string, premium: boolean) => {
    if (premium && !plus.active) return openPlusUpsell('stickers');
    try {
      const res = await fetch(stickerUrl(packId, name));
      if (!res.ok) throw new Error('Sticker nicht gefunden');
      await sendSticker(await res.blob());
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  const generate = async () => {
    if (!(await ensureAiConsent())) return;
    setBusy(true);
    try {
      const r = await api<{ url: string }>('/ai/sticker', { body: { prompt: prompt.trim() } });
      const res = await fetch(absMedia(r.url)!);
      const blob = await res.blob();
      const webp = await toStickerWebp(blob);
      setPreview({ blob: webp, url: URL.createObjectURL(webp) });
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  const pack = packs.find((p) => p.id === tab);
  const locked = !!pack?.premium && !plus.active;
  return (
    <Modal title="Sticker" onClose={onClose} wide>
      <div className="sticker-picker">
        <div className="sticker-packs" role="tablist" aria-label="Stickerpakete">
          <button role="tab" aria-selected={tab === 'mine'} className={tab === 'mine' ? 'active' : ''} onClick={() => choose('mine')} title="Meine Sticker" aria-label="Meine Sticker">
            <Heart size={22} />
          </button>
          {adventTab && (
            <button role="tab" aria-selected={tab === 'advent'} className={tab === 'advent' ? 'active' : ''} onClick={() => choose('advent')} title="Advent" aria-label="Adventssticker">
              <Gift size={22} color={tab === 'advent' ? undefined : '#e5384b'} />
            </button>
          )}
          {packs.map((p) => (
            <button key={p.id} role="tab" aria-selected={tab === p.id} className={tab === p.id ? 'active' : ''} onClick={() => choose(p.id)} title={p.name} aria-label={p.name}>
              <img src={stickerUrl(p.id, p.stickers[0])} alt="" />
              {p.premium && !plus.active && <PlusCrown size={13} />}
            </button>
          ))}
          {aiOn && (
            <button role="tab" aria-selected={tab === 'ai'} className={tab === 'ai' ? 'active' : ''} onClick={() => choose('ai')} title="KI-Sticker" aria-label="KI-Sticker">
              <Sparkles size={22} />
            </button>
          )}
        </div>

        {pack && (
          <>
            <div className="sticker-pack-head">
              <div className="t">
                <b>
                  {pack.name} {pack.premium && <PlusCrown size={14} />}
                </b>
                <span>{locked ? 'Mit Verda Plus freischalten' : pack.description}</span>
              </div>
              {locked && (
                <button className="btn small gold" onClick={() => openPlusUpsell('stickers')}>
                  Freischalten
                </button>
              )}
            </div>
            <div className="sticker-grid packs">
              {pack.stickers.map((name) => (
                <button key={name} className={locked ? 'locked' : ''} onClick={() => void sendPackSticker(pack.id, name, pack.premium)} aria-label={`Sticker ${name}${locked ? ' (Verda Plus)' : ''}`}>
                  <img src={stickerUrl(pack.id, name)} alt="" loading="lazy" />
                  {locked && <PlusCrown size={14} />}
                </button>
              ))}
            </div>
            {pack.premium && <p className="sticker-credit">Fluent Emoji von Microsoft · MIT-Lizenz</p>}
          </>
        )}

        {tab === 'advent' && (
          <>
            <div className="sticker-pack-head">
              <div className="t">
                <b>Advent</b>
                <span>
                  {advent.length} von 24 gesammelt{season ? ' – jeden Tag ein neuer im Adventskalender' : ''}
                </span>
              </div>
              {season && (
                <button
                  className="btn small secondary"
                  onClick={() => {
                    onClose();
                    nav('/advent');
                  }}
                >
                  <Gift size={15} /> Kalender
                </button>
              )}
            </div>
            <div className="sticker-grid packs">
              {advent.map((name) => (
                <button key={name} onClick={() => void sendPackSticker('advent', name, false)} aria-label={`Sticker ${name}`}>
                  <img src={stickerUrl('advent', name)} alt="" loading="lazy" />
                </button>
              ))}
              {season &&
                Array.from({ length: Math.max(0, 24 - advent.length) }, (_, i) => (
                  <button
                    key={`wrapped-${i}`}
                    className="adv-slot"
                    onClick={() => {
                      onClose();
                      nav('/advent');
                    }}
                    aria-label="Noch verpackt – im Adventskalender öffnen"
                  >
                    <Gift size={22} />
                  </button>
                ))}
            </div>
            <p className="sticker-credit">Fluent Emoji von Microsoft · MIT-Lizenz</p>
          </>
        )}

        {tab === 'mine' && (
          <>
            <div className="sticker-pack-head">
              <div className="t">
                <b>Meine Sticker</b>
                <span>Aus deinen Fotos{aiOn ? ' oder mit der KI' : ''} erstellt</span>
              </div>
              <button className="btn small secondary" onClick={() => file.current?.click()}>
                <Upload size={15} /> Aus Bild
              </button>
            </div>
            {!list.length && <p className="muted small">Noch keine eigenen Sticker. Erstelle welche aus deinen Fotos{aiOn ? ' oder mit der KI' : ''}.</p>}
            <div className="sticker-grid">
              {list.map((s) => (
                <StickerThumb key={s.id} s={s} onClick={() => void sendSticker(s.blob)} />
              ))}
            </div>
          </>
        )}
        <input
          ref={file}
          type="file"
          accept="image/*"
          hidden
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            const webp = await toStickerWebp(f);
            await saveSticker(webp);
            setList((await kv.get<SavedSticker[]>('stickers')) ?? []);
            choose('mine');
          }}
        />

        {tab === 'ai' && (
          <>
            <div className="row">
              <input className="input" autoFocus placeholder="Motiv beschreiben, z. B. „fröhliche Katze mit Sonnenbrille“" value={prompt} maxLength={300} onChange={(e) => setPrompt(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && prompt.trim().length > 1 && void generate()} />
              <button className="btn" disabled={busy || prompt.trim().length < 2} onClick={generate}>
                {busy ? <Spinner size={18} /> : <Sparkles size={18} />}
              </button>
            </div>
            <p className="tiny muted">Nur deine Beschreibung wird an den KI-Dienst gesendet – keine Chatinhalte.</p>
            {preview && (
              <div className="center col" style={{ gap: 10 }}>
                <img src={preview.url} alt="Sticker-Vorschau" style={{ width: 180, height: 180, objectFit: 'contain' }} />
                <div className="row">
                  <button className="btn secondary" onClick={async () => (await saveSticker(preview.blob), setList((await kv.get<SavedSticker[]>('stickers')) ?? []), toast('Gespeichert', 'success'))}>
                    Speichern
                  </button>
                  <button className="btn" onClick={async () => (await saveSticker(preview.blob), void sendSticker(preview.blob))}>
                    <Send size={16} /> Senden
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

/* ───────────── camera ───────────── */

function pickVideoMime() {
  const opts = ['video/mp4;codecs=avc1,mp4a', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'];
  return opts.find((t) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported?.(t)) ?? '';
}

export function CameraModal({ onClose, onCapture }: { onClose: () => void; onCapture: (f: File) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [facing, setFacing] = useState<'user' | 'environment'>('environment');
  const [mode, setMode] = useState<'photo' | 'video'>('photo');
  const [rec, setRec] = useState<MediaRecorder | null>(null);
  const [secs, setSecs] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const stream = useRef<MediaStream | null>(null);
  useEffect(() => {
    let cancelled = false;
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: facing, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: mode === 'video' })
      .then((s) => {
        if (cancelled) return s.getTracks().forEach((t) => t.stop());
        stream.current = s;
        if (video.current) {
          video.current.srcObject = s;
          void video.current.play().catch(() => {});
        }
      })
      .catch(() => setErr('Kein Zugriff auf die Kamera.'));
    return () => {
      cancelled = true;
      stream.current?.getTracks().forEach((t) => t.stop());
    };
  }, [facing, mode]);
  useEffect(() => {
    if (!rec) return;
    const t = setInterval(() => setSecs((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [rec]);
  const shoot = () => {
    const v = video.current!;
    const c = document.createElement('canvas');
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    const ctx = c.getContext('2d')!;
    if (facing === 'user') {
      ctx.translate(c.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(v, 0, 0);
    c.toBlob((b) => b && onCapture(new File([b], `Foto-${Date.now()}.jpg`, { type: 'image/jpeg' })), 'image/jpeg', 0.92);
  };
  const toggleRec = () => {
    if (rec) return rec.stop();
    const mime = pickVideoMime();
    const r = new MediaRecorder(stream.current!, mime ? { mimeType: mime, videoBitsPerSecond: 2_500_000 } : undefined);
    const chunks: Blob[] = [];
    r.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    r.onstop = () => {
      const type = (r.mimeType || 'video/webm').split(';')[0];
      onCapture(new File(chunks, `Video-${Date.now()}.${type.includes('mp4') ? 'mp4' : 'webm'}`, { type }));
      setRec(null);
    };
    r.start(500);
    setSecs(0);
    setRec(r);
  };
  return (
    <div className="camera">
      <video ref={video} playsInline muted className={facing === 'user' ? 'mirror' : ''} />
      {err && <div className="notice error" style={{ position: 'absolute', top: 70, left: 16, right: 16 }}>{err}</div>}
      <div className="camera-top">
        <button className="icon-btn" onClick={onClose} aria-label="Schließen">
          ✕
        </button>
        {rec && <span className="tag danger">● {duration(secs)}</span>}
      </div>
      <div className="camera-controls">
        <div className="chips" style={{ justifyContent: 'center' }}>
          <button className={`chip${mode === 'photo' ? ' active' : ''}`} disabled={!!rec} onClick={() => setMode('photo')}>
            Foto
          </button>
          <button className={`chip${mode === 'video' ? ' active' : ''}`} disabled={!!rec} onClick={() => setMode('video')}>
            Video
          </button>
        </div>
        <div className="row" style={{ justifyContent: 'space-around', width: '100%' }}>
          <span style={{ width: 44 }} />
          <button className={`shutter${mode === 'video' ? ' video' : ''}${rec ? ' rec' : ''}`} onClick={mode === 'photo' ? shoot : toggleRec} aria-label={mode === 'photo' ? 'Foto aufnehmen' : rec ? 'Aufnahme stoppen' : 'Aufnahme starten'}>
            {mode === 'photo' ? <Camera size={26} /> : rec ? <Square size={22} /> : <Circle size={26} />}
          </button>
          <button className="icon-btn" disabled={!!rec} onClick={() => setFacing(facing === 'user' ? 'environment' : 'user')} aria-label="Kamera wechseln">
            <RefreshCw size={24} />
          </button>
        </div>
      </div>
    </div>
  );
}

/* ───────────── round video messages ───────────── */

export function VideoNoteModal({ chatId, onClose, replyTo }: { chatId: string; onClose: () => void; replyTo?: Content['replyTo'] }) {
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const [rec, setRec] = useState<MediaRecorder | null>(null);
  const [secs, setSecs] = useState(0);
  const [result, setResult] = useState<{ blob: Blob; url: string; secs: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const secsRef = useRef(0);
  useEffect(() => {
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: 'user', width: { ideal: 480 }, height: { ideal: 480 }, aspectRatio: 1 }, audio: { echoCancellation: true, noiseSuppression: true } })
      .then((s) => {
        stream.current = s;
        if (video.current) {
          video.current.srcObject = s;
          void video.current.play().catch(() => {});
        }
      })
      .catch(() => setErr('Kein Zugriff auf Kamera/Mikrofon.'));
    return () => stream.current?.getTracks().forEach((t) => t.stop());
  }, []);
  useEffect(() => {
    if (!rec) return;
    const t = setInterval(() => {
      secsRef.current += 1;
      setSecs(secsRef.current);
      if (secsRef.current >= 60) rec.stop();
    }, 1000);
    return () => clearInterval(t);
  }, [rec]);
  const start = () => {
    const mime = pickVideoMime();
    const r = new MediaRecorder(stream.current!, mime ? { mimeType: mime, videoBitsPerSecond: 1_000_000 } : undefined);
    const chunks: Blob[] = [];
    r.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    r.onstop = () => {
      const blob = new Blob(chunks, { type: (r.mimeType || 'video/webm').split(';')[0] });
      setResult({ blob, url: URL.createObjectURL(blob), secs: secsRef.current });
      setRec(null);
    };
    secsRef.current = 0;
    setSecs(0);
    r.start(500);
    setRec(r);
  };
  const send = async () => {
    if (!result) return;
    onClose();
    try {
      await sendMedia(chatId, result.blob, { type: 'videonote', duration: result.secs, replyTo });
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  return (
    <Modal title="Videonachricht" onClose={onClose}>
      <div className="vnote big">{result ? <video src={result.url} autoPlay loop playsInline /> : <video ref={video} muted playsInline className="mirror" />}</div>
      {err && <p className="danger-text small">{err}</p>}
      <div className="center" style={{ gap: 12, marginTop: 14 }}>
        {!result && (
          <button className={`shutter video${rec ? ' rec' : ''}`} onClick={() => (rec ? rec.stop() : start())} disabled={!!err}>
            {rec ? <Square size={22} /> : <Circle size={26} />}
          </button>
        )}
        {rec && <span className="tag danger">● {duration(secs)} / 1:00</span>}
        {result && (
          <>
            <button className="btn secondary" onClick={() => setResult(null)}>
              <Trash2 size={16} /> Neu aufnehmen
            </button>
            <button className="btn" onClick={send}>
              <Send size={16} /> Senden
            </button>
          </>
        )}
      </div>
    </Modal>
  );
}

