import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  BadgeCheck,
  BarChart3,
  Bell,
  BellOff,
  Copy,
  EllipsisVertical,
  Eye,
  FileText,
  Flag,
  HelpCircle,
  ImagePlus,
  Info,
  ListChecks,
  Pencil,
  Send,
  Share2,
  ShieldCheck,
  SmilePlus,
  Trash2,
  UserCog,
  X,
  Forward,
  Camera,
} from 'lucide-react';
import { absMedia, api, errorText, upload, cachedGet } from '../../lib/api';
import { on } from '../../lib/bus';
import { dayLabel, timeShort } from '../../lib/format';
import { toast, useApp, useChats } from '../../lib/store';
import { report } from '../../lib/chatActions';
import { sendContent } from '../../lib/messaging';
import { Avatar, EmptyState, Menu, Modal, Spinner, Toggle, confirmDialog, promptDialog, useMenu, SkeletonList } from '../../components/ui';
import { EmojiPicker } from '../../components/EmojiPicker';
import { useQuickReactions } from '../../lib/plus';
import { RichText } from '../chats/MessageBubble';
import { PeoplePicker } from '../chats/NewChat';
import { CHANNEL_PRIVACY, type Channel } from '../status/StatusTab';

interface Post {
  id: string;
  channelId: string;
  type: 'text' | 'image' | 'video' | 'poll' | 'question' | 'file' | 'voice';
  text: string;
  mediaUrl: string | null;
  mediaMime: string | null;
  poll: { question: string; options: string[]; multiple: boolean; votes: number[]; myVotes: number[] } | null;
  views: number;
  shares: number;
  createdAt: string;
  editedAt: string | null;
  reactions: Record<string, number>;
  myReaction: string | null;
}

function compact(n: number) {
  return n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)} Mio.` : n >= 10_000 ? `${Math.round(n / 1000)} Tsd.` : n.toLocaleString('de-DE');
}

/* ───────────── admin modals ───────────── */

function EditChannelModal({ c, onClose, onSaved }: { c: Channel; onClose: () => void; onSaved: (c: Channel) => void }) {
  const [name, setName] = useState(c.name);
  const [description, setDescription] = useState(c.description);
  const [handle, setHandle] = useState(c.handle ?? '');
  const [isPublic, setIsPublic] = useState(c.isPublic);
  const [reactions, setReactions] = useState(c.reactions);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const save = async () => {
    setBusy(true);
    try {
      const r = await api<Channel>(`/channels/${c.id}`, { method: 'PATCH', body: { name: name.trim(), description, isPublic, reactions, handle: handle.trim() || null } });
      onSaved({ ...c, ...r });
      onClose();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  const avatar = async (f?: File) => {
    if (!f) return;
    const fd = new FormData();
    fd.append('file', f);
    try {
      const r = await upload<{ avatarUrl: string }>(`/channels/${c.id}/avatar`, fd);
      onSaved({ ...c, avatarUrl: r.avatarUrl });
      toast('Kanalbild aktualisiert', 'success');
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  return (
    <Modal
      title="Kanal bearbeiten"
      onClose={onClose}
      footer={
        <button className="btn" disabled={busy || !name.trim()} onClick={() => void save()}>
          Speichern
        </button>
      }
    >
      <div className="col">
        <div className="row">
          <Avatar name={c.name} url={c.avatarUrl} id={c.id} size={64} />
          <button className="btn secondary small" onClick={() => fileRef.current?.click()}>
            <Camera size={15} /> Bild ändern
          </button>
          <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => void avatar(e.target.files?.[0])} />
        </div>
        <input className="input" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} placeholder="Name" />
        <textarea className="textarea" rows={3} value={description} maxLength={2000} onChange={(e) => setDescription(e.target.value)} placeholder="Beschreibung" />
        <input className="input" value={handle} maxLength={40} onChange={(e) => setHandle(e.target.value.replace(/\s/g, ''))} placeholder="Handle (optional)" />
        <label className="row" style={{ justifyContent: 'space-between' }}>
          <span>Öffentlich auffindbar</span>
          <Toggle on={isPublic} onChange={setIsPublic} />
        </label>
        <select className="select" value={reactions} onChange={(e) => setReactions(e.target.value as Channel['reactions'])}>
          <option value="any">Reaktionen: alle Emojis</option>
          <option value="default">Reaktionen: nur Standard-Emojis</option>
          <option value="none">Keine Reaktionen</option>
        </select>
      </div>
    </Modal>
  );
}

function StatsModal({ c, onClose }: { c: Channel; onClose: () => void }) {
  const [s, setS] = useState<{ followerCount: number; newFollowers: { day: string; n: number }[]; posts: { id: string; text: string; type: string; views: number; shares: number; reactions: number; createdAt: string }[] } | null>(() => cachedGet(`/channels/${c.id}/stats`) ?? null);
  useEffect(() => {
    api(`/channels/${c.id}/stats`, { cache: true })
      .then(setS)
      .catch((e) => toast(errorText(e), 'error'));
  }, [c.id]);
  const max = Math.max(1, ...(s?.newFollowers.map((f) => f.n) ?? [1]));
  return (
    <Modal title="Kanalstatistik" onClose={onClose} wide>
      {!s ? (
        <SkeletonList rows={3} avatar={false} />
      ) : (
        <div className="col">
          <div className="stat-cards">
            <div className="stat">
              <div className="v">{compact(s.followerCount)}</div>
              <div className="l">Follower</div>
            </div>
            <div className="stat">
              <div className="v">{s.newFollowers.reduce((a, b) => a + b.n, 0)}</div>
              <div className="l">Neue Follower (30 Tage)</div>
            </div>
            <div className="stat">
              <div className="v">{compact(s.posts.reduce((a, b) => a + b.views, 0))}</div>
              <div className="l">Aufrufe (letzte 30 Beiträge)</div>
            </div>
          </div>
          <div className="small muted">Neue Follower pro Tag</div>
          <div className="bar-chart" role="img" aria-label="Neue Follower pro Tag">
            {s.newFollowers.map((f) => (
              <div key={f.day} title={`${new Date(f.day).toLocaleDateString('de-DE')}: ${f.n}`} style={{ height: `${(f.n / max) * 100}%` }} />
            ))}
            {!s.newFollowers.length && <span className="small muted">Keine Daten</span>}
          </div>
          <table className="table">
            <thead>
              <tr>
                <th>Beitrag</th>
                <th>Aufrufe</th>
                <th>Reaktionen</th>
                <th>Geteilt</th>
              </tr>
            </thead>
            <tbody>
              {s.posts.map((p) => (
                <tr key={p.id}>
                  <td>{p.text ? p.text.slice(0, 60) : p.type}</td>
                  <td>{p.views}</td>
                  <td>{p.reactions}</td>
                  <td>{p.shares}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="small muted">Statistiken sind aggregiert. Admins sehen keine Identitäten von Followern.</p>
        </div>
      )}
    </Modal>
  );
}

function AdminsModal({ c, onClose }: { c: Channel; onClose: () => void }) {
  const [list, setList] = useState<{ userId: string; role: string; displayName: string | null; avatarUrl: string | null }[] | null>(() => cachedGet(`/channels/${c.id}/admins`) ?? null);
  const [adding, setAdding] = useState<string[]>([]);
  const load = useCallback(() => {
    api(`/channels/${c.id}/admins`, { cache: true })
      .then(setList)
      .catch((e) => toast(errorText(e), 'error'));
  }, [c.id]);
  useEffect(load, [load]);
  const add = async () => {
    for (const userId of adding) await api(`/channels/${c.id}/admins`, { body: { userId } }).catch((e) => toast(errorText(e), 'error'));
    setAdding([]);
    load();
  };
  const remove = async (userId: string) => {
    await api(`/channels/${c.id}/admins/${userId}`, { method: 'DELETE' }).catch((e) => toast(errorText(e), 'error'));
    load();
  };
  return (
    <Modal title="Kanal-Admins" onClose={onClose}>
      {!list && <SkeletonList rows={2} />}
      {list?.map((a) => (
        <div key={a.userId} className="list-item" style={{ cursor: 'default' }}>
          <Avatar name={a.displayName ?? '?'} url={a.avatarUrl} id={a.userId} size={40} />
          <div className="body">
            <div className="name">{a.displayName ?? 'Unbekannt'}</div>
            <div className="preview">{a.role === 'owner' ? 'Eigentümer' : 'Admin'}</div>
          </div>
          {a.role !== 'owner' && c.role === 'owner' && (
            <button className="icon-btn" onClick={() => void remove(a.userId)} aria-label="Entfernen">
              <X size={18} />
            </button>
          )}
        </div>
      ))}
      {c.role === 'owner' && (
        <>
          <div className="section-title" style={{ paddingLeft: 0 }}>
            Admin hinzufügen (max. 16)
          </div>
          <PeoplePicker selected={adding} onChange={setAdding} exclude={list?.map((a) => a.userId) ?? []} />
          <button className="btn" disabled={!adding.length} onClick={() => void add()}>
            Hinzufügen
          </button>
        </>
      )}
    </Modal>
  );
}

function VerificationModal({ c, onClose }: { c: Channel; onClose: () => void }) {
  const [legalName, setLegalName] = useState('');
  const [website, setWebsite] = useState('');
  const [email, setEmail] = useState('');
  const [evidence, setEvidence] = useState('');
  const send = async () => {
    try {
      await api(`/channels/${c.id}/verification`, { body: { legalName, website: website || undefined, contactEmail: email || undefined, evidence } });
      toast('Antrag eingereicht. Das Moderationsteam prüft ihn.', 'success');
      onClose();
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  return (
    <Modal
      title="Verifizierung beantragen"
      onClose={onClose}
      footer={
        <button className="btn" disabled={legalName.trim().length < 2} onClick={() => void send()}>
          Einreichen
        </button>
      }
    >
      <div className="col">
        <p className="muted small" style={{ margin: 0 }}>
          Das Verifizierungsabzeichen bestätigt, dass der Kanal zu der angegebenen Person oder Organisation gehört. Anträge werden manuell geprüft.
        </p>
        <input className="input" placeholder="Offizieller Name (Person/Organisation)" value={legalName} onChange={(e) => setLegalName(e.target.value)} />
        <input className="input" placeholder="Website (optional)" value={website} onChange={(e) => setWebsite(e.target.value)} />
        <input className="input" type="email" placeholder="Kontakt-E-Mail (optional)" value={email} onChange={(e) => setEmail(e.target.value)} />
        <textarea className="textarea" rows={4} placeholder="Nachweise (z. B. Link zu offiziellem Profil, Impressum)" value={evidence} onChange={(e) => setEvidence(e.target.value)} />
      </div>
    </Modal>
  );
}

function ShareToChatModal({ c, post, onClose }: { c: Channel; post?: Post; onClose: () => void }) {
  const chats = useChats((s) => s.chats);
  const [sel, setSel] = useState<string[]>([]);
  const list = Object.values(chats)
    .filter((x) => !x.me.left)
    .sort((a, b) => Date.parse(b.lastMessageAt ?? b.createdAt) - Date.parse(a.lastMessageAt ?? a.createdAt))
    .slice(0, 60);
  const send = async () => {
    const text = post ? `${post.text ? `${post.text.slice(0, 500)}\n\n` : ''}📢 ${c.name}: ${c.link}` : `📢 Folge dem Kanal „${c.name}“ auf Verda: ${c.link}`;
    for (const id of sel) await sendContent(id, { type: 'text', text, forwarded: 1 });
    if (post) void api(`/channels/${c.id}/posts/${post.id}/share`, { method: 'POST' }).catch(() => {});
    toast('Gesendet', 'success');
    onClose();
  };
  return (
    <Modal
      title="In Chat teilen"
      onClose={onClose}
      footer={
        <button className="btn" disabled={!sel.length} onClick={() => void send()}>
          <Send size={16} /> Senden ({sel.length})
        </button>
      }
    >
      {list.map((x) => (
        <label key={x.id} className="list-item">
          <input type="checkbox" checked={sel.includes(x.id)} disabled={!sel.includes(x.id) && sel.length >= 5} onChange={() => setSel((s) => (s.includes(x.id) ? s.filter((i) => i !== x.id) : [...s, x.id]))} />
          <Avatar name={x.type === 'group' ? (x.name ?? 'Gruppe') : (x.peer?.displayName ?? 'Chat')} url={x.type === 'group' ? x.avatarUrl : x.peer?.avatarThumbUrl} id={x.id} size={38} />
          <div className="body">
            <div className="name">{x.type === 'self' ? 'Notizen an mich' : x.type === 'group' ? x.name : (x.peer?.contactName ?? x.peer?.displayName)}</div>
          </div>
        </label>
      ))}
    </Modal>
  );
}

/* ───────────── posts ───────────── */

function PostCard({ c, p, onChange, onShare }: { c: Channel; p: Post; onChange: (p: Post | null) => void; onShare: (p: Post) => void }) {
  const quickReactions = useQuickReactions();
  const isAdmin = !!c.role;
  const [picker, setPicker] = useState(false);
  const [answer, setAnswer] = useState('');
  const [answers, setAnswers] = useState<{ text: string; createdAt: string }[] | null>(null);
  const menu = useMenu();
  const media = absMedia(p.mediaUrl);

  const react = async (emoji: string | null) => {
    setPicker(false);
    const prev = p.myReaction;
    const reactions = { ...p.reactions };
    if (prev) reactions[prev] = Math.max(0, (reactions[prev] ?? 1) - 1);
    if (prev && !reactions[prev]) delete reactions[prev];
    const next = emoji === prev ? null : emoji;
    if (next) reactions[next] = (reactions[next] ?? 0) + 1;
    onChange({ ...p, reactions, myReaction: next });
    await api(`/channels/${c.id}/posts/${p.id}/react`, { body: { emoji: next } }).catch((e) => {
      toast(errorText(e), 'error');
      onChange(p);
    });
  };
  const vote = async (i: number) => {
    if (!p.poll) return;
    const mine = p.poll.myVotes.includes(i) ? p.poll.myVotes.filter((x) => x !== i) : p.poll.multiple ? [...p.poll.myVotes, i] : [i];
    const votes = p.poll.votes.map((v, idx) => v - (p.poll!.myVotes.includes(idx) ? 1 : 0) + (mine.includes(idx) ? 1 : 0));
    onChange({ ...p, poll: { ...p.poll, myVotes: mine, votes } });
    await api(`/channels/${c.id}/posts/${p.id}/vote`, { body: { options: mine } }).catch((e) => toast(errorText(e), 'error'));
  };
  const sendAnswer = async () => {
    try {
      await api(`/channels/${c.id}/posts/${p.id}/answer`, { body: { text: answer.trim() } });
      setAnswer('');
      toast('Antwort gesendet – nur die Admins sehen sie, ohne deinen Namen.', 'success');
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  const edit = async () => {
    const text = await promptDialog('Beitrag bearbeiten', { initial: p.text, confirmLabel: 'Speichern' });
    if (text === null) return;
    try {
      onChange(await api<Post>(`/channels/${c.id}/posts/${p.id}`, { method: 'PATCH', body: { text } }));
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  const remove = async () => {
    if (!(await confirmDialog('Beitrag löschen?', 'Der Beitrag wird für alle Follower gelöscht.', { danger: true, confirmLabel: 'Löschen' }))) return;
    await api(`/channels/${c.id}/posts/${p.id}`, { method: 'DELETE' }).catch((e) => toast(errorText(e), 'error'));
    onChange(null);
  };
  const totalVotes = p.poll ? p.poll.votes.reduce((a, b) => a + b, 0) : 0;
  const reactionList = Object.entries(p.reactions).filter(([, n]) => n > 0);

  return (
    <div className="channel-post" onContextMenu={(e) => menu.open(e, undefined)}>
      {media && p.mediaMime?.startsWith('image/') && <img src={media} alt="" loading="lazy" className="post-media" />}
      {media && p.mediaMime?.startsWith('video/') && <video src={media} controls playsInline preload="metadata" className="post-media" />}
      {media && p.mediaMime?.startsWith('audio/') && <audio src={media} controls style={{ width: '100%' }} />}
      {media && p.type === 'file' && (
        <a className="link-btn" href={media} target="_blank" rel="noreferrer noopener">
          <FileText size={18} /> Datei öffnen
        </a>
      )}
      {p.poll && (
        <div className="poll">
          <div style={{ fontWeight: 600, marginBottom: 8 }}>{p.poll.question}</div>
          {p.poll.options.map((o, i) => {
            const pct = totalVotes ? Math.round((p.poll!.votes[i] / totalVotes) * 100) : 0;
            const mine = p.poll!.myVotes.includes(i);
            return (
              <button key={i} className={`poll-opt${mine ? ' mine' : ''}`} onClick={() => void vote(i)}>
                <span className="fill" style={{ width: `${pct}%` }} />
                <span className="lbl">
                  {mine ? '◉' : '○'} {o}
                </span>
                <span className="pct">{pct}%</span>
              </button>
            );
          })}
          <div className="small muted">
            {totalVotes} Stimmen · {p.poll.multiple ? 'Mehrfachauswahl' : 'Einfachauswahl'} · anonym
          </div>
        </div>
      )}
      {p.type === 'question' && <div className="tag brand" style={{ marginBottom: 6 }}><HelpCircle size={13} /> Frage an die Follower</div>}
      {p.text && (
        <div className="post-text">
          <RichText text={p.text} />
        </div>
      )}
      {p.type === 'question' && !isAdmin && (
        <div className="row" style={{ marginTop: 8 }}>
          <input className="input" placeholder="Anonym antworten …" maxLength={1000} value={answer} onChange={(e) => setAnswer(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && answer.trim() && void sendAnswer()} />
          <button className="icon-btn solid" disabled={!answer.trim()} onClick={() => void sendAnswer()} aria-label="Antwort senden">
            <Send size={17} />
          </button>
        </div>
      )}
      {p.type === 'question' && isAdmin && (
        <button
          className="btn ghost small"
          onClick={() =>
            api(`/channels/${c.id}/posts/${p.id}/answers`)
              .then(setAnswers)
              .catch((e) => toast(errorText(e), 'error'))
          }
        >
          Antworten anzeigen
        </button>
      )}
      {answers && (
        <div className="col" style={{ gap: 4, marginTop: 6 }}>
          {!answers.length && <span className="small muted">Noch keine Antworten.</span>}
          {answers.map((a, i) => (
            <div key={i} className="small" style={{ padding: '6px 10px', background: 'var(--bg-input)', borderRadius: 8 }}>
              {a.text}
            </div>
          ))}
        </div>
      )}
      <div className="post-meta">
        {reactionList.length > 0 && (
          <div className="post-reactions">
            {reactionList.map(([e, n]) => (
              <button key={e} className={p.myReaction === e ? 'mine' : ''} onClick={() => c.reactions !== 'none' && void react(e)}>
                {e} {compact(n)}
              </button>
            ))}
          </div>
        )}
        <span style={{ flex: 1 }} />
        <span className="small muted row" style={{ gap: 4 }}>
          <Eye size={13} /> {compact(p.views)}
        </span>
        <span className="small muted">
          {p.editedAt ? 'bearbeitet · ' : ''}
          {timeShort(p.createdAt)}
        </span>
      </div>
      <div className="post-actions">
        {c.reactions !== 'none' && (
          <div style={{ position: 'relative' }}>
            <button className="icon-btn" onClick={() => setPicker((x) => !x)} aria-label="Reagieren">
              <SmilePlus size={18} />
            </button>
            {picker && (
              <div className="react-pop">
                <div className="row" style={{ gap: 2 }}>
                  {quickReactions.map((e) => (
                    <button key={e} onClick={() => void react(e)} className={p.myReaction === e ? 'mine' : ''}>
                      {e}
                    </button>
                  ))}
                </div>
                {c.reactions === 'any' && <EmojiPicker onPick={(e) => void react(e)} style={{ position: 'static', boxShadow: 'none' }} />}
              </div>
            )}
          </div>
        )}
        <button className="icon-btn" onClick={() => onShare(p)} aria-label="Teilen">
          <Forward size={18} />
        </button>
        <button className="icon-btn" onClick={(e) => menu.openAt(e.currentTarget, undefined)} aria-label="Mehr">
          <EllipsisVertical size={18} />
        </button>
      </div>
      {menu.menu && (
        <Menu
          x={menu.menu.x}
          y={menu.menu.y}
          onClose={menu.close}
          items={[
            { label: 'Text kopieren', icon: <Copy size={18} />, onClick: () => void navigator.clipboard.writeText(p.text).then(() => toast('Kopiert')), hidden: !p.text },
            { label: 'Teilen', icon: <Share2 size={18} />, onClick: () => onShare(p) },
            { label: 'Bearbeiten', icon: <Pencil size={18} />, onClick: () => void edit(), hidden: !isAdmin },
            { label: 'Löschen', icon: <Trash2 size={18} />, danger: true, onClick: () => void remove(), hidden: !isAdmin },
            { label: 'Melden', icon: <Flag size={18} />, danger: true, onClick: () => void report('channel_post', p.id, { evidence: [] }), hidden: isAdmin },
          ]}
        />
      )}
    </div>
  );
}

function PostComposer({ c, onPosted }: { c: Channel; onPosted: (p: Post) => void }) {
  const [text, setText] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [poll, setPoll] = useState<{ question: string; options: string[]; multiple: boolean } | null>(null);
  const [question, setQuestion] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const preview = file && file.type.startsWith('image/') ? URL.createObjectURL(file) : null;
  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);

  const post = async () => {
    setProgress(0);
    try {
      let p: Post;
      if (file) {
        const fd = new FormData();
        const type = file.type.startsWith('image/') ? 'image' : file.type.startsWith('video/') ? 'video' : file.type.startsWith('audio/') ? 'voice' : 'file';
        fd.append('type', type);
        fd.append('text', text);
        fd.append('file', file);
        p = await upload<Post>(`/channels/${c.id}/posts`, fd, { onProgress: setProgress });
      } else if (poll) {
        p = await api<Post>(`/channels/${c.id}/posts`, { body: { type: 'poll', text, poll: { ...poll, options: poll.options.map((o) => o.trim()).filter(Boolean) } } });
      } else p = await api<Post>(`/channels/${c.id}/posts`, { body: { type: question ? 'question' : 'text', text } });
      onPosted(p);
      setText('');
      setFile(null);
      setPoll(null);
      setQuestion(false);
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setProgress(null);
    }
  };
  const pollValid = !poll || (poll.question.trim() && poll.options.filter((o) => o.trim()).length >= 2);
  return (
    <div className="channel-composer">
      {(file || poll) && (
        <div className="row" style={{ alignItems: 'flex-start', marginBottom: 8 }}>
          {file && (preview ? <img src={preview} alt="" style={{ height: 70, borderRadius: 8 }} /> : <span className="tag">{file.name}</span>)}
          {poll && (
            <div className="col" style={{ flex: 1, gap: 6 }}>
              <input className="input" placeholder="Frage der Umfrage" maxLength={300} value={poll.question} onChange={(e) => setPoll({ ...poll, question: e.target.value })} />
              {poll.options.map((o, i) => (
                <input
                  key={i}
                  className="input"
                  placeholder={`Option ${i + 1}`}
                  maxLength={100}
                  value={o}
                  onChange={(e) => {
                    const options = [...poll.options];
                    options[i] = e.target.value;
                    if (i === options.length - 1 && e.target.value && options.length < 12) options.push('');
                    setPoll({ ...poll, options });
                  }}
                />
              ))}
              <label className="row small">
                <Toggle on={poll.multiple} onChange={(v) => setPoll({ ...poll, multiple: v })} /> Mehrfachauswahl erlauben
              </label>
            </div>
          )}
          <button className="icon-btn" onClick={() => (setFile(null), setPoll(null))} aria-label="Entfernen">
            <X size={18} />
          </button>
        </div>
      )}
      <div className="row" style={{ alignItems: 'flex-end' }}>
        <button className="icon-btn" onClick={() => fileRef.current?.click()} aria-label="Medien anhängen" title="Foto, Video, Audio oder Datei">
          <ImagePlus size={20} />
        </button>
        <button className="icon-btn" onClick={() => setPoll(poll ? null : { question: '', options: ['', ''], multiple: false })} aria-label="Umfrage" title="Umfrage">
          <ListChecks size={20} />
        </button>
        <button className="icon-btn" style={{ color: question ? 'var(--brand)' : undefined }} onClick={() => setQuestion((q) => !q)} aria-label="Frage an Follower" title="Frage an Follower (anonyme Antworten)">
          <HelpCircle size={20} />
        </button>
        <textarea className="textarea" rows={1} style={{ resize: 'none', maxHeight: 160 }} placeholder={question ? 'Frage stellen …' : 'Beitrag …'} aria-label={question ? 'Frage an deine Follower' : 'Beitrag schreiben'} maxLength={4096} value={text} onChange={(e) => setText(e.target.value)} />
        <button className="icon-btn solid" disabled={progress !== null || !pollValid || (!text.trim() && !file && !poll)} onClick={() => void post()} aria-label="Veröffentlichen">
          {progress !== null ? <Spinner size={16} /> : <Send size={18} />}
        </button>
      </div>
      <input ref={fileRef} type="file" hidden accept="image/*,video/*,audio/*,application/pdf" onChange={(e) => (setFile(e.target.files?.[0] ?? null), setPoll(null), (e.target.value = ''))} />
    </div>
  );
}

/* ───────────── view ───────────── */

function cachedChannel(channelId: string | undefined): Channel | null {
  if (!channelId) return null;
  return cachedGet<Channel>(`/channels/${encodeURIComponent(channelId)}`) ?? cachedGet<Channel[]>('/channels')?.find((x) => x.id === channelId || x.handle === channelId) ?? null;
}

function cachedPosts(c: Channel | null): Post[] | null {
  return c ? cachedGet<Post[]>(`/channels/${c.id}/posts`) ?? null : null;
}

export default function ChannelView() {
  const { channelId = '' } = useParams();
  const nav = useNavigate();
  // the last known channel and posts at once, then fresh ones from the server
  const [c, setC] = useState<Channel | null>(() => cachedChannel(channelId));
  const [error, setError] = useState('');
  const [posts, setPosts] = useState<Post[] | null>(() => cachedPosts(cachedChannel(channelId)));
  const [more, setMore] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [modal, setModal] = useState<null | 'info' | 'edit' | 'stats' | 'admins' | 'verify' | { share: Post | null }>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const menu = useMenu();
  const restricted = useApp((s) => !!s.me?.restrictions?.channelsDisabled);

  const loadPosts = useCallback(async (id: string) => {
    const list = await api<Post[]>(`/channels/${id}/posts`, { cache: true });
    setPosts(list);
    setMore(list.length >= 50);
    requestAnimationFrame(() => listRef.current?.scrollTo({ top: listRef.current.scrollHeight }));
  }, []);

  useEffect(() => {
    const known = cachedChannel(channelId);
    setC(known);
    setPosts(cachedPosts(known));
    if (known) requestAnimationFrame(() => listRef.current?.scrollTo({ top: listRef.current.scrollHeight }));
    setError('');
    api<Channel>(`/channels/${encodeURIComponent(channelId)}`, { cache: true })
      .then(async (ch) => {
        setC(ch);
        await loadPosts(ch.id).catch(() => setPosts((p) => p ?? []));
        if (ch.following) void api(`/channels/${ch.id}/follow`, { method: 'PATCH', body: { read: true } }).catch(() => {});
      })
      .catch((e) => setError(errorText(e)));
  }, [channelId, loadPosts]);

  useEffect(() => {
    if (!c) return;
    return on('ws:channel:post', (d: { channelId: string }) => {
      if (d.channelId !== c.id) return;
      void loadPosts(c.id);
      if (c.following) void api(`/channels/${c.id}/follow`, { method: 'PATCH', body: { read: true } }).catch(() => {});
    });
  }, [c?.id, c?.following, loadPosts]);

  const older = async () => {
    if (!c || !posts?.length || loadingOlder) return;
    setLoadingOlder(true);
    const el = listRef.current!;
    const h = el.scrollHeight;
    try {
      const list = await api<Post[]>(`/channels/${c.id}/posts`, { query: { before: posts[0].createdAt } });
      setMore(list.length >= 50);
      setPosts([...list, ...posts]);
      requestAnimationFrame(() => (el.scrollTop = el.scrollHeight - h));
    } finally {
      setLoadingOlder(false);
    }
  };

  const follow = async () => {
    if (!c) return;
    try {
      if (c.following) {
        if (!(await confirmDialog(`„${c.name}“ entfolgen?`, undefined, { confirmLabel: 'Entfolgen' }))) return;
        await api(`/channels/${c.id}/follow`, { method: 'DELETE' });
      } else await api(`/channels/${c.id}/follow`, { method: 'POST' });
      setC({ ...c, following: !c.following, followerCount: c.followerCount + (c.following ? -1 : 1) });
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  const mute = async () => {
    if (!c) return;
    await api(`/channels/${c.id}/follow`, { method: 'PATCH', body: { muted: !c.muted } }).catch((e) => toast(errorText(e), 'error'));
    setC({ ...c, muted: !c.muted });
  };
  const del = async () => {
    if (!c) return;
    if (!(await confirmDialog('Kanal löschen?', 'Der Kanal und alle Beiträge werden dauerhaft gelöscht. Follower können ihn nicht mehr sehen.', { danger: true, confirmLabel: 'Endgültig löschen' }))) return;
    await api(`/channels/${c.id}`, { method: 'DELETE' }).catch((e) => toast(errorText(e), 'error'));
    nav('/status');
  };

  if (restricted) return <EmptyState title="Kanäle sind deaktiviert" text="Für dein Konto wurden Kanäle über die Elternkontrolle deaktiviert." />;
  if (error)
    return (
      <div className="welcome">
        <h2>Kanal nicht gefunden</h2>
        <p>{error}</p>
        <button className="btn secondary" onClick={() => nav('/status')}>
          Zurück
        </button>
      </div>
    );
  if (!c)
    return (
      <div style={{ flex: 1, paddingTop: 70 }}>
        <SkeletonList rows={4} />
      </div>
    );

  let lastDay = '';
  return (
    <div className="chat-view" style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div className="pane-header">
        <button className="icon-btn back-btn" onClick={() => nav('/status')} aria-label="Zurück">
          <ArrowLeft size={20} />
        </button>
        <Avatar name={c.name} url={c.avatarUrl} id={c.id} size={40} onClick={() => setModal('info')} />
        <div className="titles" onClick={() => setModal('info')}>
          <div className="t row" style={{ gap: 4 }}>
            <span className="ellipsis">{c.name}</span> {c.verified && <BadgeCheck size={16} color="var(--brand)" />}
          </div>
          <div className="s">
            Kanal · {compact(c.followerCount)} Follower
          </div>
        </div>
        {!c.role && (
          <button className={`btn small${c.following ? ' secondary' : ''}`} onClick={() => void follow()}>
            {c.following ? 'Gefolgt' : 'Folgen'}
          </button>
        )}
        <button className="icon-btn" onClick={(e) => menu.openAt(e.currentTarget, undefined)} aria-label="Menü">
          <EllipsisVertical size={20} />
        </button>
      </div>
      {c.suspended && <div className="banner error">Dieser Kanal wurde wegen eines Verstoßes gegen die Richtlinien gesperrt.</div>}
      <div className="messages-wrap scroll channel-feed" ref={listRef} onScroll={(e) => e.currentTarget.scrollTop < 80 && more && void older()}>
        <div className="e2e-notice" style={{ alignSelf: 'center', maxWidth: 520 }} onClick={() => setModal('info')}>
          <Info size={14} /> Kanäle sind öffentlich und nicht Ende-zu-Ende-verschlüsselt. Tippe für Details.
        </div>
        {loadingOlder && <Spinner size={18} />}
        {!posts && <SkeletonList rows={3} avatar={false} />}
        {posts && !posts.length && <EmptyState title="Noch keine Beiträge" text={c.role ? 'Schreibe den ersten Beitrag für deine Follower.' : undefined} />}
        {posts?.map((p) => {
          const day = dayLabel(Date.parse(p.createdAt));
          const sep = day !== lastDay;
          lastDay = day;
          return (
            <div key={p.id} className="col" style={{ gap: 0 }}>
              {sep && <div className="day-sep">{day}</div>}
              <PostCard c={c} p={p} onShare={(x) => setModal({ share: x })} onChange={(np) => setPosts((l) => (np ? l!.map((x) => (x.id === p.id ? np : x)) : l!.filter((x) => x.id !== p.id)))} />
            </div>
          );
        })}
      </div>
      {c.role && !c.suspended ? (
        <PostComposer
          c={c}
          onPosted={(p) => {
            setPosts((l) => [...(l ?? []), p]);
            requestAnimationFrame(() => listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' }));
          }}
        />
      ) : (
        !c.following && (
          <div className="read-only-bar">
            <button className="btn block" onClick={() => void follow()}>
              Folgen
            </button>
          </div>
        )
      )}
      {menu.menu && (
        <Menu
          x={menu.menu.x}
          y={menu.menu.y}
          onClose={menu.close}
          items={[
            { label: 'Kanalinfo', icon: <Info size={18} />, onClick: () => setModal('info') },
            { label: c.muted ? 'Benachrichtigungen an' : 'Stummschalten', icon: c.muted ? <Bell size={18} /> : <BellOff size={18} />, onClick: () => void mute(), hidden: !c.following },
            { label: 'Link kopieren', icon: <Copy size={18} />, onClick: () => void navigator.clipboard.writeText(c.link).then(() => toast('Link kopiert', 'success')) },
            { label: 'In Chat teilen', icon: <Share2 size={18} />, onClick: () => setModal({ share: null }) },
            { label: 'Bearbeiten', icon: <Pencil size={18} />, onClick: () => setModal('edit'), hidden: !c.role },
            { label: 'Statistik', icon: <BarChart3 size={18} />, onClick: () => setModal('stats'), hidden: !c.role },
            { label: 'Admins', icon: <UserCog size={18} />, onClick: () => setModal('admins'), hidden: !c.role },
            { label: 'Verifizierung beantragen', icon: <ShieldCheck size={18} />, onClick: () => setModal('verify'), hidden: c.role !== 'owner' || c.verified },
            { label: 'Entfolgen', icon: <X size={18} />, onClick: () => void follow(), hidden: !c.following || !!c.role },
            { label: 'Melden', icon: <Flag size={18} />, danger: true, onClick: () => void report('channel', c.id, { evidence: [] }), hidden: !!c.role },
            { label: 'Kanal löschen', icon: <Trash2 size={18} />, danger: true, onClick: () => void del(), hidden: c.role !== 'owner' },
          ]}
        />
      )}
      {modal === 'info' && (
        <Modal title="Kanalinfo" onClose={() => setModal(null)}>
          <div className="col" style={{ alignItems: 'center', textAlign: 'center' }}>
            <Avatar name={c.name} url={c.avatarUrl} id={c.id} size={96} />
            <h2 style={{ margin: 0 }}>
              {c.name} {c.verified && <BadgeCheck size={18} color="var(--brand)" />}
            </h2>
            <div className="muted">
              {c.handle ? `@${c.handle} · ` : ''}
              {compact(c.followerCount)} Follower · {c.isPublic ? 'öffentlich' : 'privat'}
            </div>
            {c.description && <p style={{ whiteSpace: 'pre-wrap' }}>{c.description}</p>}
            <code className="small" style={{ wordBreak: 'break-all' }}>{c.link}</code>
          </div>
          <div className="banner info" style={{ borderRadius: 10, marginTop: 12, alignItems: 'flex-start' }}>
            <Info size={18} style={{ flex: 'none', marginTop: 2 }} />
            <span className="small">{CHANNEL_PRIVACY}</span>
          </div>
        </Modal>
      )}
      {modal === 'edit' && <EditChannelModal c={c} onClose={() => setModal(null)} onSaved={setC} />}
      {modal === 'stats' && <StatsModal c={c} onClose={() => setModal(null)} />}
      {modal === 'admins' && <AdminsModal c={c} onClose={() => setModal(null)} />}
      {modal === 'verify' && <VerificationModal c={c} onClose={() => setModal(null)} />}
      {modal && typeof modal === 'object' && <ShareToChatModal c={c} post={modal.share ?? undefined} onClose={() => setModal(null)} />}
    </div>
  );
}
