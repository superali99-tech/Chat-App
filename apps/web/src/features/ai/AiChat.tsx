import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Copy, Forward, Globe, ImagePlus, Pencil, Send, Sparkles, Square, Trash2, User, X, EllipsisVertical } from 'lucide-react';
import { accessToken, api, baseFor, errorText, cachedGet } from '../../lib/api';
import { ensureAiConsent, needsAiAccess, openAiAccess } from '../../lib/ai';
import { aiKeyHeaders } from '../../lib/aiKey';
import { emit } from '../../lib/bus';
import { toast, useChats } from '../../lib/store';
import { sendContent } from '../../lib/messaging';
import { chatTitle } from '../../lib/format';
import { Avatar, Menu, Modal, confirmDialog, promptDialog, useMenu, SkeletonList } from '../../components/ui';
import { openLink } from '../chats/MessageBubble';

interface AiMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  image: string | null;
  sources: { url: string; title: string }[];
  searches: string[];
  truncated: boolean;
  model: string | null;
  createdAt: string;
  pending?: boolean;
  error?: string;
}

/* ───────────── minimal, safe markdown renderer (no HTML injection) ───────────── */

function inline(text: string, key = ''): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\*[^*\n]+\*|_[^_\n]+_)|(\[[^\]\n]+\]\((https?:\/\/[^)\s]+)\))|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?])/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const k = `${key}-${i++}`;
    if (m[1]) out.push(<code key={k}>{m[1].slice(1, -1)}</code>);
    else if (m[2]) out.push(<strong key={k}>{inline(m[2].slice(2, -2), k)}</strong>);
    else if (m[3]) out.push(<em key={k}>{inline(m[3].slice(1, -1), k)}</em>);
    else if (m[4]) {
      const label = m[4].slice(1, m[4].indexOf(']('));
      const url = m[5];
      out.push(
        <a key={k} href={url} onClick={(e) => (e.preventDefault(), openLink(url))}>
          {label}
        </a>,
      );
    } else if (m[6]) {
      const url = m[6];
      out.push(
        <a key={k} href={url} onClick={(e) => (e.preventDefault(), openLink(url))}>
          {url}
        </a>,
      );
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function Markdown({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  const lines = text.split('\n');
  let i = 0;
  let k = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.startsWith('```')) {
      const lang = line.slice(3).trim();
      const code: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith('```')) code.push(lines[i++]);
      i++;
      const src = code.join('\n');
      blocks.push(
        <div key={k++} className="code-block">
          <div className="code-head">
            <span>{lang || 'Code'}</span>
            <button onClick={() => void navigator.clipboard.writeText(src).then(() => toast('Code kopiert'))} aria-label="Code kopieren">
              <Copy size={13} />
            </button>
          </div>
          <pre>
            <code>{src}</code>
          </pre>
        </div>,
      );
      continue;
    }
    if (/^\s*([-*•]|\d+[.)])\s+/.test(line)) {
      const ordered = /^\s*\d+[.)]\s+/.test(line);
      const items: string[] = [];
      while (i < lines.length && /^\s*([-*•]|\d+[.)])\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*([-*•]|\d+[.)])\s+/, ''));
      const Tag = ordered ? 'ol' : 'ul';
      blocks.push(
        <Tag key={k++}>
          {items.map((it, j) => (
            <li key={j}>{inline(it, `${k}-${j}`)}</li>
          ))}
        </Tag>,
      );
      continue;
    }
    const h = line.match(/^(#{1,3})\s+(.*)$/);
    if (h) {
      blocks.push(
        <div key={k++} className={`md-h${h[1].length}`}>
          {inline(h[2], String(k))}
        </div>,
      );
      i++;
      continue;
    }
    if (line.startsWith('> ')) {
      const quote: string[] = [];
      while (i < lines.length && lines[i].startsWith('> ')) quote.push(lines[i++].slice(2));
      blocks.push(<blockquote key={k++}>{inline(quote.join('\n'), String(k))}</blockquote>);
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !lines[i].startsWith('```') && !/^\s*([-*•]|\d+[.)])\s+/.test(lines[i]) && !/^#{1,3}\s/.test(lines[i]) && !lines[i].startsWith('> ')) para.push(lines[i++]);
    blocks.push(
      <p key={k++}>
        {para.map((p, j) => (
          <Fragment key={j}>
            {j > 0 && <br />}
            {inline(p, `${k}-${j}`)}
          </Fragment>
        ))}
      </p>,
    );
  }
  return <div className="md">{blocks}</div>;
}

/* ───────────── SSE client ───────────── */

async function streamAsk(
  convId: string,
  body: { text: string; image?: { mediaType: string; data: string } },
  handlers: { delta: (t: string) => void; tool: (type: string) => void; done: (d: any) => void; error: (msg: string, code?: string) => void },
  signal: AbortSignal,
) {
  const tok = await accessToken();
  const res = await fetch(`${baseFor()}/ai/conversations/${convId}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}), ...aiKeyHeaders() },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok || !res.headers.get('content-type')?.includes('text/event-stream')) {
    const data = await res.json().catch(() => ({}));
    handlers.error(data?.message ?? `Fehler ${res.status}`, data?.error);
    return;
  }
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf('\n\n')) >= 0) {
      const chunk = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      let ev = 'message';
      let data = '';
      for (const l of chunk.split('\n')) {
        if (l.startsWith('event: ')) ev = l.slice(7);
        else if (l.startsWith('data: ')) data += l.slice(6);
      }
      const d = data ? JSON.parse(data) : {};
      if (ev === 'delta') handlers.delta(d.text);
      else if (ev === 'tool') handlers.tool(d.type);
      else if (ev === 'done') handlers.done(d);
      else if (ev === 'error') handlers.error(d.message, d.code);
    }
  }
}

function fileToImage(f: File): Promise<{ mediaType: string; data: string; preview: string }> {
  return new Promise((resolve, reject) => {
    if (f.size > 10 * 1024 * 1024) return reject(new Error('Bild zu groß (max. 10 MB)'));
    if (!/^image\/(jpeg|png|webp|gif)$/.test(f.type)) return reject(new Error('Nur JPEG, PNG, WebP oder GIF'));
    const r = new FileReader();
    r.onload = () => {
      const url = String(r.result);
      resolve({ mediaType: f.type, data: url.split(',')[1], preview: url });
    };
    r.onerror = () => reject(new Error('Bild konnte nicht gelesen werden'));
    r.readAsDataURL(f);
  });
}

function ShareModal({ text, onClose }: { text: string; onClose: () => void }) {
  const chats = useChats((s) => s.chats);
  const [sel, setSel] = useState<string[]>([]);
  const list = Object.values(chats)
    .filter((c) => !c.me.left)
    .sort((a, b) => Date.parse(b.lastMessageAt ?? b.createdAt) - Date.parse(a.lastMessageAt ?? a.createdAt))
    .slice(0, 50);
  const send = async () => {
    for (const id of sel) await sendContent(id, { type: 'text', text });
    toast('Gesendet', 'success');
    onClose();
  };
  return (
    <Modal
      title="Antwort in Chat senden"
      onClose={onClose}
      footer={
        <button className="btn" disabled={!sel.length} onClick={() => void send()}>
          <Send size={16} /> Senden ({sel.length})
        </button>
      }
    >
      {list.map((c) => (
        <label key={c.id} className="list-item">
          <input type="checkbox" checked={sel.includes(c.id)} disabled={!sel.includes(c.id) && sel.length >= 5} onChange={() => setSel((s) => (s.includes(c.id) ? s.filter((x) => x !== c.id) : [...s, c.id]))} />
          <Avatar name={chatTitle(c.id)} url={c.type === 'group' ? c.avatarUrl : c.peer?.avatarThumbUrl} id={c.id} size={36} />
          <div className="body">
            <div className="name">{chatTitle(c.id)}</div>
          </div>
        </label>
      ))}
    </Modal>
  );
}

const SUGGESTIONS = ['Schreibe eine freundliche Geburtstagsnachricht für meine Kollegin', 'Erkläre mir einfach, wie Ende-zu-Ende-Verschlüsselung funktioniert', 'Übersetze „Wir sehen uns morgen um acht“ ins Spanische', 'Gib mir 5 Ideen für ein Wochenende mit Kindern'];

export default function AiChat() {
  const { convId = '' } = useParams();
  const nav = useNavigate();
  const [title, setTitle] = useState('');
  const [messages, setMessages] = useState<AiMessage[] | null>(null);
  const [text, setText] = useState('');
  const [image, setImage] = useState<{ mediaType: string; data: string; preview: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [tool, setTool] = useState<string | null>(null);
  const [share, setShare] = useState<string | null>(null);
  const [error, setError] = useState('');
  const abortRef = useRef<AbortController | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const menu = useMenu();

  const scrollDown = (smooth = false) => requestAnimationFrame(() => listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: smooth ? 'smooth' : 'auto' }));

  useEffect(() => {
    // the last known conversation at once, then the current one from the server
    const known = cachedGet<{ title: string; messages: AiMessage[] }>(`/ai/conversations/${convId}`);
    setMessages(known?.messages ?? null);
    if (known) {
      setTitle(known.title);
      scrollDown();
    }
    setError('');
    abortRef.current?.abort();
    api<{ title: string; messages: AiMessage[] }>(`/ai/conversations/${convId}`, { cache: true })
      .then((c) => {
        setTitle(c.title);
        setMessages(c.messages);
        scrollDown();
      })
      .catch((e) => setError(errorText(e)));
    return () => abortRef.current?.abort();
  }, [convId]);

  const ask = async (q = text) => {
    const question = q.trim();
    if (!question || busy) return;
    if (!(await ensureAiConsent())) return;
    const img = image;
    setText('');
    setImage(null);
    setBusy(true);
    const tmpUser: AiMessage = { id: `u-${Date.now()}`, role: 'user', text: question, image: img?.preview ?? null, sources: [], searches: [], truncated: false, model: null, createdAt: new Date().toISOString(), pending: true };
    const tmpAi: AiMessage = { id: `a-${Date.now()}`, role: 'assistant', text: '', image: null, sources: [], searches: [], truncated: false, model: null, createdAt: new Date().toISOString(), pending: true };
    setMessages((m) => [...(m ?? []), tmpUser, tmpAi]);
    scrollDown(true);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const patchAi = (fn: (m: AiMessage) => AiMessage) => setMessages((list) => list?.map((m) => (m.id === tmpAi.id ? fn(m) : m)) ?? list);
    try {
      await streamAsk(
        convId,
        { text: question, image: img ? { mediaType: img.mediaType, data: img.data } : undefined },
        {
          delta: (t) => {
            setTool(null);
            patchAi((m) => ({ ...m, text: m.text + t }));
            const el = listRef.current;
            if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 160) scrollDown();
          },
          tool: (type) => setTool(type),
          done: (d) => {
            setMessages((list) => list?.map((m) => (m.id === tmpUser.id ? { ...d.userMessage, image: tmpUser.image ?? d.userMessage.image } : m.id === tmpAi.id ? d.message : m)) ?? list);
            if (d.title) setTitle(d.title);
            emit('ai:conversations');
          },
          error: (msg, code) => {
            patchAi((m) => ({ ...m, pending: false, error: msg }));
            if (needsAiAccess(code)) openAiAccess();
          },
        },
        ctrl.signal,
      );
    } catch (e) {
      if ((e as Error).name === 'AbortError') patchAi((m) => ({ ...m, pending: false, error: m.text ? 'Abgebrochen – diese Antwort wurde nicht gespeichert.' : 'Abgebrochen.' }));
      else patchAi((m) => ({ ...m, pending: false, error: errorText(e) }));
    } finally {
      setBusy(false);
      setTool(null);
      abortRef.current = null;
    }
  };

  const rename = async () => {
    const t = await promptDialog('Unterhaltung umbenennen', { initial: title, confirmLabel: 'Speichern' });
    if (!t?.trim()) return;
    await api(`/ai/conversations/${convId}`, { method: 'PATCH', body: { title: t.trim() } }).catch((e) => toast(errorText(e), 'error'));
    setTitle(t.trim());
    emit('ai:conversations');
  };
  const remove = async () => {
    if (!(await confirmDialog('Unterhaltung löschen?', undefined, { danger: true, confirmLabel: 'Löschen' }))) return;
    await api(`/ai/conversations/${convId}`, { method: 'DELETE' }).catch((e) => toast(errorText(e), 'error'));
    emit('ai:conversations');
    nav('/ai');
  };

  if (error)
    return (
      <div className="welcome">
        <h2>Unterhaltung nicht gefunden</h2>
        <p>{error}</p>
        <button className="btn secondary" onClick={() => nav('/ai')}>
          Zurück
        </button>
      </div>
    );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div className="pane-header">
        <button className="icon-btn back-btn" onClick={() => nav('/ai')} aria-label="Zurück">
          <ArrowLeft size={20} />
        </button>
        <div className="avatar center" style={{ width: 38, height: 38, borderRadius: '50%', background: 'linear-gradient(135deg,var(--brand),var(--accent))', color: '#fff', flex: 'none' }}>
          <Sparkles size={19} />
        </div>
        <div className="titles">
          <div className="t">{title || 'KI-Assistent'}</div>
          <div className="s">{busy ? (tool === 'web_search' ? 'durchsucht das Web …' : 'schreibt …') : 'KI-Antworten können Fehler enthalten'}</div>
        </div>
        <button className="icon-btn" onClick={(e) => menu.openAt(e.currentTarget, undefined)} aria-label="Menü">
          <EllipsisVertical size={20} />
        </button>
      </div>
      <div className="scroll ai-list" ref={listRef}>
        {!messages && <SkeletonList rows={3} avatar={false} />}
        {messages && !messages.length && (
          <div className="col" style={{ alignItems: 'center', textAlign: 'center', padding: '40px 20px', gap: 14 }}>
            <Sparkles size={44} color="var(--brand)" />
            <h2 style={{ margin: 0 }}>Wie kann ich helfen?</h2>
            <p className="muted" style={{ maxWidth: 460, margin: 0 }}>
              Ich habe keinen Zugriff auf deine Chats. Ich sehe nur, was du mir hier schreibst oder ausdrücklich teilst.
            </p>
            <div className="ai-suggestions">
              {SUGGESTIONS.map((s) => (
                <button key={s} onClick={() => void ask(s)}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages?.map((m) => (
          <div key={m.id} className={`ai-msg ${m.role}`}>
            {m.role === 'assistant' && (
              <div className="who">
                <Sparkles size={16} />
              </div>
            )}
            <div className="content">
              {m.image && <img src={m.image} alt="" style={{ maxWidth: 220, borderRadius: 10, display: 'block', marginBottom: 6 }} />}
              {m.role === 'user' ? <div style={{ whiteSpace: 'pre-wrap' }}>{m.text}</div> : m.text ? <Markdown text={m.text} /> : m.pending && !m.error ? <span className="typing-dots"><i /><i /><i /></span> : null}
              {m.error && <div className="banner error" style={{ borderRadius: 8, marginTop: 6 }}>{m.error}</div>}
              {m.truncated && <div className="small muted">Antwort wurde gekürzt (Längenlimit).</div>}
              {m.searches.length > 0 && (
                <div className="small muted row" style={{ gap: 4, marginTop: 6 }}>
                  <Globe size={13} /> Gesucht: {m.searches.join(' · ')}
                </div>
              )}
              {m.sources.length > 0 && (
                <div className="sources">
                  {m.sources.slice(0, 8).map((s) => (
                    <a key={s.url} href={s.url} onClick={(e) => (e.preventDefault(), openLink(s.url))} title={s.url}>
                      {s.title.slice(0, 50)}
                    </a>
                  ))}
                </div>
              )}
              {m.role === 'assistant' && !m.pending && m.text && (
                <div className="row" style={{ gap: 2, marginTop: 4 }}>
                  <button className="icon-btn" style={{ width: 30, height: 30 }} onClick={() => void navigator.clipboard.writeText(m.text).then(() => toast('Kopiert'))} aria-label="Kopieren" title="Kopieren">
                    <Copy size={15} />
                  </button>
                  <button className="icon-btn" style={{ width: 30, height: 30 }} onClick={() => setShare(m.text)} aria-label="In Chat senden" title="In Chat senden">
                    <Forward size={15} />
                  </button>
                </div>
              )}
            </div>
            {m.role === 'user' && (
              <div className="who">
                <User size={16} />
              </div>
            )}
          </div>
        ))}
      </div>
      <div className="composer" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
        {image && (
          <div className="row" style={{ padding: '4px 6px' }}>
            <img src={image.preview} alt="" style={{ height: 56, borderRadius: 8 }} />
            <button className="icon-btn" onClick={() => setImage(null)} aria-label="Bild entfernen">
              <X size={18} />
            </button>
          </div>
        )}
        <div className="row" style={{ alignItems: 'flex-end', gap: 6 }}>
          <button className="icon-btn" onClick={() => fileRef.current?.click()} aria-label="Bild anhängen" title="Bild anhängen">
            <ImagePlus size={21} />
          </button>
          <textarea
            ref={inputRef}
            className="textarea"
            rows={1}
            style={{ resize: 'none', maxHeight: 180 }}
            placeholder="Frag den KI-Assistenten …"
            value={text}
            maxLength={20000}
            onChange={(e) => {
              setText(e.target.value);
              e.target.style.height = 'auto';
              e.target.style.height = `${Math.min(180, e.target.scrollHeight)}px`;
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !matchMedia('(pointer: coarse)').matches) {
                e.preventDefault();
                void ask();
              }
            }}
          />
          {busy ? (
            <button className="icon-btn solid" onClick={() => abortRef.current?.abort()} aria-label="Stoppen" title="Stoppen">
              <Square size={16} />
            </button>
          ) : (
            <button className="icon-btn solid" disabled={!text.trim()} onClick={() => void ask()} aria-label="Senden">
              <Send size={18} />
            </button>
          )}
        </div>
        <input
          ref={fileRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/gif"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f)
              fileToImage(f)
                .then(setImage)
                .catch((err) => toast(err.message, 'error'));
          }}
        />
      </div>
      {menu.menu && (
        <Menu
          x={menu.menu.x}
          y={menu.menu.y}
          onClose={menu.close}
          items={[
            { label: 'Umbenennen', icon: <Pencil size={18} />, onClick: () => void rename() },
            { label: 'Löschen', icon: <Trash2 size={18} />, danger: true, onClick: () => void remove() },
          ]}
        />
      )}
      {share && <ShareModal text={share} onClose={() => setShare(null)} />}
    </div>
  );
}
