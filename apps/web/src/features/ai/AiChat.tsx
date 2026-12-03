/** AI conversation with streamed answers (SSE), images, web search sources. */
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Copy, Globe, ImagePlus, Send, Share2, ShieldCheck, Sparkles, Square, Trash2, X, MoreVertical, Pencil } from 'lucide-react';
import { accessToken, api, baseFor, errorText } from '../../lib/api';
import { emit } from '../../lib/bus';
import { toast, useApp, useChats } from '../../lib/store';
import { ensureAiConsent } from '../../lib/ai';
import { sendContent } from '../../lib/messaging';
import { chatTitle } from '../../lib/format';
import { Avatar, Menu, Modal, Spinner, confirmDialog, promptDialog, useMenu } from '../../components/ui';
import { openLink } from '../chats/MessageBubble';

interface AiMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  image: string | null;
  sources: { url: string; title?: string }[];
  searches: string[];
  truncated: boolean;
  model: string | null;
  createdAt: string;
  pending?: boolean;
}

/* ───────────── minimal, safe markdown → React ───────────── */

function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(`[^`]+`)|\*\*([^*]+)\*\*|\*([^*\s][^*]*)\*|_([^_\s][^_]*)_|\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?])/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const k = `${key}-${i++}`;
    if (m[1]) out.push(<code key={k}>{m[1].slice(1, -1)}</code>);
    else if (m[2]) out.push(<strong key={k}>{m[2]}</strong>);
    else if (m[3]) out.push(<em key={k}>{m[3]}</em>);
    else if (m[4]) out.push(<em key={k}>{m[4]}</em>);
    else if (m[5]) {
      const url = m[6];
      out.push(
        <a key={k} href={url} onClick={(e) => (e.preventDefault(), void openLink(url))}>
          {m[5]}
        </a>,
      );
    } else if (m[7]) {
      const url = m[7];
      out.push(
        <a key={k} href={url} onClick={(e) => (e.preventDefault(), void openLink(url))}>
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
  const parts = text.split(/```/);
  parts.forEach((part, pi) => {
    if (pi % 2 === 1) {
      const nl = part.indexOf('\n');
      const lang = nl > 0 ? part.slice(0, nl).trim() : '';
      const code = nl >= 0 ? part.slice(nl + 1) : part;
      blocks.push(
        <div key={`c${pi}`} style={{ position: 'relative' }}>
          <pre>
            <code>{code.replace(/\n$/, '')}</code>
          </pre>
          <button className="icon-btn" style={{ position: 'absolute', top: 4, right: 4, width: 28, height: 28 }} aria-label="Code kopieren" onClick={() => void navigator.clipboard.writeText(code).then(() => toast('Kopiert', 'success'))}>
            <Copy size={14} />
          </button>
          {lang && <span className="tiny muted" style={{ position: 'absolute', top: 6, right: 40 }}>{lang}</span>}
        </div>,
      );
      return;
    }
    const lines = part.split('\n');
    let list: { ordered: boolean; items: string[] } | null = null;
    let para: string[] = [];
    const flushPara = () => {
      if (para.length) blocks.push(<p key={`p${pi}-${blocks.length}`}>{para.flatMap((l, li) => [...(li ? [<br key={`br${li}`} />] : []), ...inline(l, `p${pi}-${blocks.length}-${li}`)])}</p>);
      para = [];
    };
    const flushList = () => {
      if (!list) return;
      const items = list.items.map((it, ii) => <li key={ii}>{inline(it, `l${pi}-${blocks.length}-${ii}`)}</li>);
      blocks.push(list.ordered ? <ol key={`o${pi}-${blocks.length}`}>{items}</ol> : <ul key={`u${pi}-${blocks.length}`}>{items}</ul>);
      list = null;
    };
    for (const raw of lines) {
      const line = raw.trimEnd();
      const h = line.match(/^(#{1,3})\s+(.*)$/);
      const ul = line.match(/^\s*[-*•]\s+(.*)$/);
      const ol = line.match(/^\s*\d+[.)]\s+(.*)$/);
      if (h) {
        flushPara();
        flushList();
        blocks.push(<div key={`h${pi}-${blocks.length}`} style={{ fontWeight: 700, fontSize: h[1].length === 1 ? '1.15em' : '1.05em', margin: '8px 0 4px' }}>{inline(h[2], `h${pi}-${blocks.length}`)}</div>);
      } else if (ul || ol) {
        flushPara();
        const ordered = !!ol;
        if (list && list.ordered !== ordered) flushList();
        if (!list) list = { ordered, items: [] };
        list.items.push((ul ?? ol)![1]);
      } else if (!line.trim()) {
        flushPara();
        flushList();
      } else {
        flushList();
        para.push(line);
      }
    }
    flushPara();
    flushList();
  });
  return <>{blocks}</>;
}

/* ───────────── SSE over fetch ───────────── */

async function streamAsk(
  convId: string,
  body: { text: string; image?: { mediaType: string; data: string } },
  handlers: { delta: (t: string) => void; tool: (t: string) => void; done: (d: any) => void; error: (msg: string) => void },
  signal: AbortSignal,
) {
  const tok = await accessToken();
  const res = await fetch(`${baseFor()}/ai/conversations/${convId}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data?.message ?? `Fehler ${res.status}`);
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let idx: number;
    while ((idx = buf.indexOf('\n\n')) >= 0) {
      const chunk = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      const ev = chunk.match(/^event: (.*)$/m)?.[1];
      const dataLine = chunk.match(/^data: (.*)$/m)?.[1];
      if (!ev || !dataLine) continue;
      const data = JSON.parse(dataLine);
      if (ev === 'delta') handlers.delta(data.text);
      else if (ev === 'tool') handlers.tool(data.type);
      else if (ev === 'done') handlers.done(data);
      else if (ev === 'error') handlers.error(data.message ?? 'Fehler');
    }
  }
}

function fileToBase64(f: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = reject;
    r.readAsDataURL(f);
  });
}

function ShareToChatModal({ text, onClose }: { text: string; onClose: () => void }) {
  const chats = useChats((s) => s.chats);
  const list = Object.values(chats).filter((c) => !c.me.left);
  return (
    <Modal title="In Chat teilen" onClose={onClose}>
      <p className="small muted" style={{ marginTop: 0 }}>Die Antwort wird als normale, Ende-zu-Ende-verschlüsselte Nachricht gesendet.</p>
      {list.map((c) => (
        <button
          key={c.id}
          className="list-item"
          onClick={async () => {
            await sendContent(c.id, { type: 'text', text }).then(() => toast(`An ${chatTitle(c.id)} gesendet`, 'success'), (e) => toast(errorText(e), 'error'));
            onClose();
          }}
        >
          <Avatar name={chatTitle(c.id)} url={c.type === 'direct' ? c.peer?.avatarThumbUrl : c.avatarUrl} id={c.id} size={38} />
          <span className="grow" style={{ textAlign: 'left' }}>{chatTitle(c.id)}</span>
        </button>
      ))}
    </Modal>
  );
}

export default function AiChat() {
  const { convId = '' } = useParams();
  const nav = useNavigate();
  const me = useApp((s) => s.me);
  const [title, setTitle] = useState('');
  const [messages, setMessages] = useState<AiMessage[] | null>(null);
  const [text, setText] = useState('');
  const [image, setImage] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [tool, setTool] = useState<string | null>(null);
  const [share, setShare] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const header = useMenu();

  const scrollDown = () => requestAnimationFrame(() => scroller.current && (scroller.current.scrollTop = scroller.current.scrollHeight));

  useEffect(() => {
    setMessages(null);
    api<{ title: string; messages: AiMessage[] }>(`/ai/conversations/${convId}`).then(
      (c) => {
        setTitle(c.title);
        setMessages(c.messages);
        scrollDown();
      },
      (e) => {
        toast(errorText(e), 'error');
        nav('/ai');
      },
    );
    return () => abort.current?.abort();
  }, [convId]);

  const send = async (preset?: string) => {
    const q = (preset ?? text).trim();
    if (!q || busy) return;
    if (!(await ensureAiConsent())) return;
    let img: { mediaType: string; data: string } | undefined;
    if (image) {
      if (image.size > 10_000_000) return toast('Bild zu groß (max. 10 MB)', 'error');
      img = { mediaType: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(image.type) ? image.type : 'image/jpeg', data: await fileToBase64(image) };
    }
    const tempUser: AiMessage = { id: `u-${Date.now()}`, role: 'user', text: q, image: image ? URL.createObjectURL(image) : null, sources: [], searches: [], truncated: false, model: null, createdAt: new Date().toISOString() };
    const tempAi: AiMessage = { id: `a-${Date.now()}`, role: 'assistant', text: '', image: null, sources: [], searches: [], truncated: false, model: null, createdAt: new Date().toISOString(), pending: true };
    setMessages((m) => [...(m ?? []), tempUser, tempAi]);
    setText('');
    setImage(null);
    setBusy(true);
    setTool(null);
    scrollDown();
    const ctrl = new AbortController();
    abort.current = ctrl;
    try {
      await streamAsk(
        convId,
        { text: q, image: img },
        {
          delta: (t) => {
            setTool(null);
            setMessages((m) => m?.map((x) => (x.id === tempAi.id ? { ...x, text: x.text + t } : x)) ?? null);
            const el = scroller.current;
            if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 160) scrollDown();
          },
          tool: (t) => setTool(t),
          done: (d) => {
            setMessages((m) => m?.map((x) => (x.id === tempUser.id ? { ...d.userMessage, image: d.userMessage.image ?? tempUser.image } : x.id === tempAi.id ? d.message : x)) ?? null);
            if (d.title) setTitle(d.title);
            emit('ai:changed');
          },
          error: (msg) => {
            toast(msg, 'error');
            setMessages((m) => m?.filter((x) => x.id !== tempAi.id && x.id !== tempUser.id) ?? null);
            setText(q);
          },
        },
        ctrl.signal,
      );
    } catch (e) {
      if ((e as Error).name !== 'AbortError') {
        toast(errorText(e), 'error');
        setText(q);
      }
      setMessages((m) => m?.filter((x) => x.id !== tempAi.id && x.id !== tempUser.id) ?? null);
    } finally {
      setBusy(false);
      setTool(null);
      abort.current = null;
      scrollDown();
    }
  };

  const suggestions = ['Erkläre mir einen Begriff einfach', 'Schreibe eine freundliche Geburtstagsnachricht', 'Übersetze einen Text ins Englische', 'Hilf mir, eine E-Mail zu formulieren'];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div className="pane-header">
        <button className="icon-btn back" onClick={() => nav('/ai')} aria-label="Zurück">
          <ArrowLeft size={20} />
        </button>
        <div className="avatar" style={{ width: 40, height: 40, background: 'linear-gradient(135deg,var(--brand),var(--accent))', color: '#fff', flex: 'none' }}>
          <Sparkles size={20} />
        </div>
        <div className="titles grow" style={{ minWidth: 0 }}>
          <div className="t ellipsis">{title || 'KI-Assistent'}</div>
          <div className="s">{busy ? (tool === 'web_search' ? 'Durchsucht das Web …' : 'Schreibt …') : 'KI-Antworten können Fehler enthalten'}</div>
        </div>
        <button className="icon-btn" aria-label="Menü" onClick={(e) => header.openAt(e.currentTarget, undefined)}>
          <MoreVertical size={20} />
        </button>
      </div>
      <div className="messages scroll" ref={scroller} style={{ flex: 1, padding: '16px 12px' }}>
        <div className="sys-msg e2ee" style={{ maxWidth: 560 }}>
          <ShieldCheck size={13} /> Die KI sieht keine Chats. Nur was du hier eingibst, wird an den KI-Dienst übermittelt.
        </div>
        {messages === null ? (
          <div className="center pad">
            <Spinner />
          </div>
        ) : messages.length === 0 ? (
          <div className="col" style={{ alignItems: 'center', gap: 10, padding: '30px 10px' }}>
            <Sparkles size={40} color="var(--brand)" />
            <div style={{ fontWeight: 600, fontSize: 18 }}>Wie kann ich helfen{me?.displayName ? `, ${me.displayName}` : ''}?</div>
            <div className="row" style={{ flexWrap: 'wrap', justifyContent: 'center', gap: 8, maxWidth: 560 }}>
              {suggestions.map((s) => (
                <button key={s} className="chip" onClick={() => setText(s)}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((m) => (
            <div key={m.id} className={`ai-msg ${m.role}`}>
              <div className="who">{m.role === 'user' ? 'Du' : 'KI-Assistent'}</div>
              <div className="content">
                {m.image && <img src={m.image} alt="" style={{ maxWidth: 240, borderRadius: 10, display: 'block', marginBottom: 6 }} />}
                {m.role === 'assistant' ? (
                  m.pending && !m.text ? (
                    <span className="typing-dots">
                      <i />
                      <i />
                      <i />
                    </span>
                  ) : (
                    <Markdown text={m.text} />
                  )
                ) : (
                  <div style={{ whiteSpace: 'pre-wrap' }}>{m.text}</div>
                )}
                {m.truncated && <div className="tiny muted">Antwort gekürzt (Längenlimit erreicht).</div>}
                {m.sources.length > 0 && (
                  <div className="sources">
                    <Globe size={13} />{' '}
                    {m.sources.slice(0, 8).map((s, i) => (
                      <Fragment key={s.url}>
                        {i > 0 && ' · '}
                        <a href={s.url} onClick={(e) => (e.preventDefault(), void openLink(s.url))}>
                          {s.title || new URL(s.url).hostname}
                        </a>
                      </Fragment>
                    ))}
                  </div>
                )}
              </div>
              {m.role === 'assistant' && !m.pending && m.text && (
                <div className="row" style={{ gap: 2 }}>
                  <button className="icon-btn" style={{ width: 30, height: 30 }} aria-label="Kopieren" title="Kopieren" onClick={() => void navigator.clipboard.writeText(m.text).then(() => toast('Kopiert', 'success'))}>
                    <Copy size={15} />
                  </button>
                  <button className="icon-btn" style={{ width: 30, height: 30 }} aria-label="In Chat teilen" title="In Chat teilen" onClick={() => setShare(m.text)}>
                    <Share2 size={15} />
                  </button>
                </div>
              )}
            </div>
          ))
        )}
      </div>
      <div className="composer">
        {image && (
          <div className="reply-bar" style={{ alignItems: 'center' }}>
            <img src={URL.createObjectURL(image)} alt="" style={{ width: 44, height: 44, objectFit: 'cover', borderRadius: 8 }} />
            <span className="grow small">{image.name}</span>
            <button className="icon-btn" onClick={() => setImage(null)} aria-label="Bild entfernen">
              <X size={16} />
            </button>
          </div>
        )}
        <div className="box-row" style={{ display: 'flex', gap: 6, alignItems: 'flex-end', width: '100%' }}>
          <button className="icon-btn" aria-label="Bild anhängen" title="Bild anhängen" onClick={() => fileRef.current?.click()} disabled={busy}>
            <ImagePlus size={21} />
          </button>
          <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => (setImage(e.target.files?.[0] ?? null), (e.target.value = ''))} />
          <div className="box grow">
            <textarea
              rows={1}
              placeholder="Frag den KI-Assistenten …"
              value={text}
              maxLength={20000}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !matchMedia('(pointer: coarse)').matches) {
                  e.preventDefault();
                  void send();
                }
              }}
              style={{ width: '100%', maxHeight: 180 }}
            />
          </div>
          {busy ? (
            <button className="send" onClick={() => abort.current?.abort()} aria-label="Stoppen" title="Stoppen">
              <Square size={18} />
            </button>
          ) : (
            <button className="send" disabled={!text.trim()} onClick={() => void send()} aria-label="Senden">
              <Send size={20} />
            </button>
          )}
        </div>
      </div>
      {header.menu && (
        <Menu
          x={header.menu.x}
          y={header.menu.y}
          onClose={header.close}
          items={[
            {
              label: 'Umbenennen',
              icon: <Pencil size={18} />,
              onClick: async () => {
                const t = await promptDialog('Unterhaltung umbenennen', { initial: title });
                if (!t) return;
                await api(`/ai/conversations/${convId}`, { method: 'PATCH', body: { title: t } });
                setTitle(t);
                emit('ai:changed');
              },
            },
            { label: 'Datenschutz KI-Assistent', icon: <ShieldCheck size={18} />, onClick: () => window.open('/privacy-ai.html', '_blank', 'noopener') },
            {
              label: 'Unterhaltung löschen',
              icon: <Trash2 size={18} />,
              danger: true,
              onClick: async () => {
                if (!(await confirmDialog('Unterhaltung löschen?', undefined, { danger: true, confirmLabel: 'Löschen' }))) return;
                await api(`/ai/conversations/${convId}`, { method: 'DELETE' });
                emit('ai:changed');
                nav('/ai');
              },
            },
          ]}
        />
      )}
      {share && <ShareToChatModal text={share} onClose={() => setShare(null)} />}
    </div>
  );
}
