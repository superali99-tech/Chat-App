/** Channel page: posts, reactions, polls, questions; admin composer, settings and statistics. */
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  BadgeCheck,
  BarChart3,
  Bell,
  BellOff,
  Copy,
  Eye,
  FileText,
  Flag,
  HelpCircle,
  ImagePlus,
  Info,
  LogOut,
  MessageSquare,
  MoreVertical,
  Pencil,
  QrCode,
  Send,
  Share2,
  ShieldCheck,
  SmilePlus,
  Trash2,
  UserPlus,
  X,
  CheckSquare,
} from 'lucide-react';
import { api, absMedia, errorText, upload } from '../../lib/api';
import { on } from '../../lib/bus';
import { emit } from '../../lib/bus';
import { toast, useChats } from '../../lib/store';
import { dayLabel, fileSize, listTime, profileName, timeShort } from '../../lib/format';
import { Avatar, EmptyState, Menu, Modal, QR, Spinner, Toggle, confirmDialog, promptDialog, useMenu, type MenuItem } from '../../components/ui';
import { EmojiPicker, QUICK_REACTIONS } from '../../components/EmojiPicker';
import { RichText, openLink } from '../chats/MessageBubble';
import { PeoplePicker } from '../chats/NewChat';
import { report } from '../../lib/chatActions';
import { sendContent } from '../../lib/messaging';
import { followerText, type Channel } from '../status/StatusTab';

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

const DEFAULT_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

function PostCard({ p, ch, onChange, onDelete, onEdit }: { p: Post; ch: Channel; onChange: (p: Post) => void; onDelete: () => void; onEdit: () => void }) {
  const [picker, setPicker] = useState(false);
  const [answer, setAnswer] = useState('');
  const [answers, setAnswers] = useState<{ text: string; createdAt: string }[] | null>(null);
  const [forward, setForward] = useState(false);
  const menu = useMenu();
  const admin = !!ch.role;
  const media = absMedia(p.mediaUrl);

  const react = async (emoji: string | null) => {
    const prev = p.myReaction;
    const reactions = { ...p.reactions };
    if (prev) reactions[prev] = Math.max(0, (reactions[prev] ?? 1) - 1);
    if (emoji) reactions[emoji] = (reactions[emoji] ?? 0) + 1;
    for (const k of Object.keys(reactions)) if (!reactions[k]) delete reactions[k];
    onChange({ ...p, myReaction: emoji, reactions });
    await api(`/channels/${ch.id}/posts/${p.id}/react`, { body: { emoji } }).catch((e) => toast(errorText(e), 'error'));
  };

  const vote = async (i: number) => {
    if (!p.poll) return;
    const mine = p.poll.multiple ? (p.poll.myVotes.includes(i) ? p.poll.myVotes.filter((x) => x !== i) : [...p.poll.myVotes, i]) : p.poll.myVotes[0] === i ? [] : [i];
    const votes = p.poll.votes.map((v, idx) => v - (p.poll!.myVotes.includes(idx) ? 1 : 0) + (mine.includes(idx) ? 1 : 0));
    onChange({ ...p, poll: { ...p.poll, myVotes: mine, votes } });
    await api(`/channels/${ch.id}/posts/${p.id}/vote`, { body: { options: mine } }).catch((e) => toast(errorText(e), 'error'));
  };

  const share = async () => {
    const url = `${ch.link}?p=${p.id}`;
    void api(`/channels/${ch.id}/posts/${p.id}/share`, { method: 'POST', body: {} }).catch(() => {});
    if (navigator.share) await navigator.share({ title: ch.name, text: p.text.slice(0, 200), url }).catch(() => {});
    else {
      await navigator.clipboard.writeText(url).catch(() => {});
      toast('Link kopiert', 'success');
    }
  };

  const total = p.poll ? p.poll.votes.reduce((a, b) => a + b, 0) : 0;
  const items: (MenuItem | 'sep')[] = [
    { label: 'Teilen', icon: <Share2 size={18} />, onClick: share },
    { label: 'An Chat weiterleiten', icon: <MessageSquare size={18} />, onClick: () => setForward(true) },
    { label: 'Text kopieren', icon: <Copy size={18} />, hidden: !p.text, onClick: () => void navigator.clipboard.writeText(p.text) },
    { label: 'Bearbeiten', icon: <Pencil size={18} />, hidden: !admin || p.type === 'poll', onClick: onEdit },
    { label: 'Antworten ansehen', icon: <HelpCircle size={18} />, hidden: !admin || p.type !== 'question', onClick: () => api(`/channels/${ch.id}/posts/${p.id}/answers`).then(setAnswers) },
    { label: 'Melden', icon: <Flag size={18} />, hidden: admin, onClick: () => void report('channel_post', p.id) },
    { label: 'Löschen', icon: <Trash2 size={18} />, danger: true, hidden: !admin, onClick: onDelete },
  ];

  return (
    <div className="msg-row in first" style={{ justifyContent: 'center' }}>
      <div className="bubble" style={{ maxWidth: 'min(560px, 92%)', width: '100%' }} onContextMenu={(e) => menu.open(e, undefined)}>
        {media && p.mediaMime?.startsWith('image/') && <img className="media-img" src={media} alt="" style={{ width: '100%', borderRadius: 10, marginBottom: 6 }} loading="lazy" />}
        {media && p.mediaMime?.startsWith('video/') && <video src={media} controls playsInline style={{ width: '100%', borderRadius: 10, marginBottom: 6 }} preload="metadata" />}
        {media && p.mediaMime?.startsWith('audio/') && <audio src={media} controls style={{ width: '100%', marginBottom: 6 }} />}
        {media && p.type === 'file' && (
          <button className="file-card" style={{ width: '100%', border: 0 }} onClick={() => openLink(media)}>
            <FileText size={22} /> <span className="grow ellipsis">Datei öffnen</span>
          </button>
        )}
        {p.type === 'question' && <div className="tag brand" style={{ marginBottom: 6 }}>Frage an die Abonnenten</div>}
        {p.text && (
          <div className="text">
            <RichText text={p.text} />
          </div>
        )}
        {p.poll && (
          <div className="poll">
            <h4>{p.poll.question}</h4>
            <div className="tiny muted" style={{ marginBottom: 6 }}>{p.poll.multiple ? 'Mehrfachauswahl' : 'Eine Option wählen'}</div>
            {p.poll.options.map((o, i) => {
              const pct = total ? Math.round((p.poll!.votes[i] / total) * 100) : 0;
              const on = p.poll!.myVotes.includes(i);
              return (
                <button key={i} className="opt" onClick={() => void vote(i)} style={{ width: '100%', background: 'none', border: 0, textAlign: 'left', padding: '6px 0' }}>
                  <div className="opt-row">
                    <span className={`check${on ? ' on' : ''}${p.poll!.multiple ? ' square' : ''}`} />
                    <span className="grow">{o}</span>
                    <span className="small muted">{p.poll!.votes[i]}</span>
                  </div>
                  <div className="bar">
                    <div style={{ width: `${pct}%` }} />
                  </div>
                </button>
              );
            })}
            <div className="tiny muted">{total} Stimmen · anonym</div>
          </div>
        )}
        {p.type === 'question' && !admin && (
          <div className="row" style={{ gap: 6, marginTop: 6 }}>
            <input className="input" placeholder="Deine Antwort (nur für Admins sichtbar)" value={answer} maxLength={1000} onChange={(e) => setAnswer(e.target.value)} />
            <button
              className="icon-btn solid"
              disabled={!answer.trim()}
              aria-label="Antwort senden"
              onClick={async () => {
                await api(`/channels/${ch.id}/posts/${p.id}/answer`, { body: { text: answer.trim() } }).then(() => toast('Antwort gesendet', 'success'), (e) => toast(errorText(e), 'error'));
                setAnswer('');
              }}
            >
              <Send size={18} />
            </button>
          </div>
        )}
        <div className="meta" style={{ justifyContent: 'flex-end', gap: 8 }}>
          {p.editedAt && <span>bearbeitet</span>}
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
            <Eye size={12} /> {p.views}
          </span>
          <span>{timeShort(p.createdAt)}</span>
        </div>
        <div className="row" style={{ gap: 4, flexWrap: 'wrap', marginTop: 4 }}>
          {Object.entries(p.reactions).map(([e, n]) => (
            <button key={e} className={`chip${p.myReaction === e ? ' active' : ''}`} style={{ padding: '2px 8px' }} disabled={ch.reactions === 'none'} onClick={() => void react(p.myReaction === e ? null : e)}>
              {e} {n}
            </button>
          ))}
          {ch.reactions !== 'none' && (
            <button className="icon-btn" style={{ width: 30, height: 30 }} aria-label="Reagieren" onClick={() => setPicker(!picker)}>
              <SmilePlus size={17} />
            </button>
          )}
          <span className="grow" />
          <button className="icon-btn" style={{ width: 30, height: 30 }} aria-label="Teilen" onClick={share}>
            <Share2 size={16} />
          </button>
          <button className="icon-btn" style={{ width: 30, height: 30 }} aria-label="Mehr" onClick={(e) => menu.openAt(e.currentTarget, undefined)}>
            <MoreVertical size={16} />
          </button>
        </div>
        {picker && (
          <div style={{ marginTop: 6 }}>
            <div className="row" style={{ gap: 4 }}>
              {(ch.reactions === 'default' ? DEFAULT_REACTIONS : QUICK_REACTIONS).map((e) => (
                <button key={e} className="icon-btn" style={{ fontSize: 20 }} onClick={() => (setPicker(false), void react(p.myReaction === e ? null : e))}>
                  {e}
                </button>
              ))}
            </div>
            {ch.reactions === 'any' && <EmojiPicker onPick={(e) => (setPicker(false), void react(e))} />}
          </div>
        )}
      </div>
      {menu.menu && <Menu x={menu.menu.x} y={menu.menu.y} items={items} onClose={menu.close} />}
      {answers && (
        <Modal title={`Antworten (${answers.length})`} onClose={() => setAnswers(null)}>
          {answers.length === 0 ? (
            <p className="muted">Noch keine Antworten.</p>
          ) : (
            answers.map((a, i) => (
              <div key={i} className="card" style={{ marginBottom: 8 }}>
                <div>{a.text}</div>
                <div className="tiny muted">{listTime(a.createdAt)} · anonym</div>
              </div>
            ))
          )}
        </Modal>
      )}
      {forward && <ForwardPostModal ch={ch} p={p} onClose={() => setForward(false)} />}
    </div>
  );
}

function ForwardPostModal({ ch, p, onClose }: { ch: Channel; p: Post; onClose: () => void }) {
  const chats = useChats((s) => s.chats);
  const [sel, setSel] = useState<string[]>([]);
  const list = Object.values(chats).filter((c) => !c.me.left);
  return (
    <Modal
      title="Weiterleiten an"
      onClose={onClose}
      footer={
        <button
          className="btn"
          disabled={!sel.length}
          onClick={async () => {
            for (const id of sel) await sendContent(id, { type: 'text', text: `${p.text ? `${p.text}\n\n` : ''}📣 ${ch.name}: ${ch.link}?p=${p.id}`, forwarded: 1 }).catch(() => {});
            toast('Weitergeleitet', 'success');
            onClose();
          }}
        >
          <Send size={17} /> Senden
        </button>
      }
    >
      {list.map((c) => (
        <label key={c.id} className="list-item" style={{ cursor: 'pointer' }}>
          <input type="checkbox" checked={sel.includes(c.id)} onChange={() => setSel(sel.includes(c.id) ? sel.filter((x) => x !== c.id) : [...sel, c.id].slice(0, 5))} />
          <Avatar name={c.type === 'direct' ? profileName(c.peer) : (c.name ?? 'Gruppe')} url={c.type === 'direct' ? c.peer?.avatarThumbUrl : c.avatarUrl} id={c.id} size={36} />
          <span className="grow">{c.type === 'direct' ? profileName(c.peer) : c.type === 'self' ? 'Notizen an mich' : c.name}</span>
        </label>
      ))}
    </Modal>
  );
}

function Composer({ ch, onPosted }: { ch: Channel; onPosted: (p: Post) => void }) {
  const [text, setText] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [poll, setPoll] = useState<{ question: string; options: string[]; multiple: boolean } | null>(null);
  const [question, setQuestion] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const menu = useMenu();
  const reset = () => {
    setText('');
    setFile(null);
    setPoll(null);
    setQuestion(false);
    setProgress(null);
  };
  const post = async () => {
    try {
      let p: Post;
      if (file) {
        const f = new FormData();
        f.append('type', file.type.startsWith('image/') ? 'image' : file.type.startsWith('video/') ? 'video' : file.type.startsWith('audio/') ? 'voice' : 'file');
        f.append('text', text);
        f.append('file', file);
        setProgress(0);
        p = await upload(`/channels/${ch.id}/posts`, f, { onProgress: setProgress });
      } else if (poll) {
        p = await api(`/channels/${ch.id}/posts`, { body: { type: 'poll', text, poll: { ...poll, options: poll.options.map((o) => o.trim()).filter(Boolean) } } });
      } else p = await api(`/channels/${ch.id}/posts`, { body: { type: question ? 'question' : 'text', text } });
      onPosted(p);
      reset();
    } catch (e) {
      setProgress(null);
      toast(errorText(e), 'error');
    }
  };
  const pollValid = !poll || (poll.question.trim() && poll.options.filter((o) => o.trim()).length >= 2);
  const canSend = progress === null && pollValid && (text.trim() || file || poll);
  return (
    <div className="composer" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
      {(file || poll || question) && (
        <div className="card" style={{ marginBottom: 6 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <b>{file ? `📎 ${file.name} (${fileSize(file.size)})` : poll ? 'Umfrage' : 'Frage an Abonnenten'}</b>
            <button className="icon-btn" onClick={reset} aria-label="Entfernen">
              <X size={16} />
            </button>
          </div>
          {poll && (
            <div className="col" style={{ gap: 6 }}>
              <input className="input" placeholder="Frage" value={poll.question} maxLength={300} onChange={(e) => setPoll({ ...poll, question: e.target.value })} />
              {poll.options.map((o, i) => (
                <input
                  key={i}
                  className="input"
                  placeholder={`Option ${i + 1}`}
                  value={o}
                  maxLength={100}
                  onChange={(e) => {
                    const options = [...poll.options];
                    options[i] = e.target.value;
                    if (i === options.length - 1 && e.target.value && options.length < 12) options.push('');
                    setPoll({ ...poll, options });
                  }}
                />
              ))}
              <label className="row small" style={{ cursor: 'pointer' }}>
                <Toggle on={poll.multiple} onChange={(v) => setPoll({ ...poll, multiple: v })} label="Mehrfachauswahl" /> Mehrfachauswahl erlauben
              </label>
            </div>
          )}
        </div>
      )}
      <div className="row" style={{ gap: 6 }}>
        <button className="icon-btn" aria-label="Anhängen" onClick={(e) => menu.openAt(e.currentTarget, undefined)}>
          <ImagePlus size={21} />
        </button>
        <div className="box grow">
          <textarea rows={1} placeholder={poll ? 'Begleittext (optional)' : 'Beitrag an alle Abonnenten …'} value={text} maxLength={4096} onChange={(e) => setText(e.target.value)} style={{ width: '100%' }} />
        </div>
        <button className="send" disabled={!canSend} onClick={post} aria-label="Veröffentlichen">
          {progress !== null ? <Spinner size={18} /> : <Send size={20} />}
        </button>
      </div>
      <input ref={fileRef} type="file" hidden onChange={(e) => (setFile(e.target.files?.[0] ?? null), setPoll(null), (e.target.value = ''))} />
      {menu.menu && (
        <Menu
          x={menu.menu.x}
          y={menu.menu.y - 160}
          onClose={menu.close}
          items={[
            { label: 'Foto, Video oder Datei', icon: <ImagePlus size={18} />, onClick: () => fileRef.current?.click() },
            { label: 'Umfrage', icon: <CheckSquare size={18} />, onClick: () => (setFile(null), setQuestion(false), setPoll({ question: '', options: ['', ''], multiple: false })) },
            { label: 'Frage an Abonnenten', icon: <HelpCircle size={18} />, onClick: () => (setFile(null), setPoll(null), setQuestion(true)) },
          ]}
        />
      )}
    </div>
  );
}

function StatsModal({ ch, onClose }: { ch: Channel; onClose: () => void }) {
  const [s, setS] = useState<{ followerCount: number; newFollowers: { day: string; n: number }[]; posts: { id: string; text: string; type: string; views: number; shares: number; reactions: number; createdAt: string }[] } | null>(null);
  useEffect(() => {
    api(`/channels/${ch.id}/stats`).then(setS, (e) => toast(errorText(e), 'error'));
  }, [ch.id]);
  const max = Math.max(1, ...(s?.newFollowers.map((d) => d.n) ?? [1]));
  return (
    <Modal title="Statistiken" onClose={onClose} wide>
      {!s ? (
        <Spinner />
      ) : (
        <>
          <div className="stat-cards">
            <div className="stat">
              <div className="v">{s.followerCount}</div>
              <div className="l">Abonnenten</div>
            </div>
            <div className="stat">
              <div className="v">{s.newFollowers.reduce((a, d) => a + d.n, 0)}</div>
              <div className="l">Neu (30 Tage)</div>
            </div>
            <div className="stat">
              <div className="v">{s.posts.reduce((a, p) => a + p.views, 0)}</div>
              <div className="l">Aufrufe (letzte 30 Beiträge)</div>
            </div>
          </div>
          <div className="section-title" style={{ marginTop: 14 }}>Neue Abonnenten pro Tag</div>
          <div className="row" style={{ alignItems: 'flex-end', gap: 3, height: 90, padding: '6px 0' }} role="img" aria-label="Neue Abonnenten pro Tag">
            {s.newFollowers.map((d) => (
              <div key={d.day} title={`${d.day}: ${d.n}`} style={{ flex: 1, background: 'var(--brand)', borderRadius: 3, height: `${(d.n / max) * 100}%`, minHeight: 2 }} />
            ))}
            {!s.newFollowers.length && <span className="small muted">Keine Daten</span>}
          </div>
          <div className="section-title" style={{ marginTop: 10 }}>Beiträge</div>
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
                  <td className="ellipsis" style={{ maxWidth: 240 }}>{p.text || p.type}</td>
                  <td>{p.views}</td>
                  <td>{p.reactions}</td>
                  <td>{p.shares}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="tiny muted">Statistiken sind aggregiert. Verda zeigt Kanal-Admins keine Identitäten von Abonnenten.</p>
        </>
      )}
    </Modal>
  );
}

function ChannelInfoModal({ ch, onClose, onChanged }: { ch: Channel; onClose: () => void; onChanged: (c: Channel) => void }) {
  const nav = useNavigate();
  const [edit, setEdit] = useState({ name: ch.name, description: ch.description, handle: ch.handle ?? '', isPublic: ch.isPublic, reactions: ch.reactions });
  const [admins, setAdmins] = useState<{ userId: string; role: string; displayName: string | null; avatarUrl: string | null }[]>([]);
  const [addAdmin, setAddAdmin] = useState<string[] | null>(null);
  const [qr, setQr] = useState(false);
  const [stats, setStats] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const isAdmin = !!ch.role;
  const owner = ch.role === 'owner';
  useEffect(() => {
    if (isAdmin) api(`/channels/${ch.id}/admins`).then(setAdmins, () => {});
  }, [ch.id]);
  const save = async () => {
    try {
      const c = await api<Channel>(`/channels/${ch.id}`, { method: 'PATCH', body: { ...edit, handle: edit.handle.trim() || null } });
      onChanged({ ...ch, ...c });
      toast('Gespeichert', 'success');
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  return (
    <Modal title="Kanalinfo" onClose={onClose} wide>
      <div className="col" style={{ alignItems: 'center', gap: 8, marginBottom: 12 }}>
        <Avatar name={ch.name} url={ch.avatarUrl} id={ch.id} size={96} onClick={isAdmin ? () => fileRef.current?.click() : undefined} />
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          hidden
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            const form = new FormData();
            form.append('file', f);
            try {
              const r = await upload<{ avatarUrl: string }>(`/channels/${ch.id}/avatar`, form);
              onChanged({ ...ch, avatarUrl: r.avatarUrl });
            } catch (err) {
              toast(errorText(err), 'error');
            }
          }}
        />
        <div style={{ fontSize: 20, fontWeight: 600 }}>
          {ch.name} {ch.verified && <BadgeCheck size={18} color="var(--brand)" style={{ verticalAlign: -3 }} />}
        </div>
        <div className="muted small">
          Kanal · {followerText(ch.followerCount)} · {ch.isPublic ? 'öffentlich' : 'privat'}
        </div>
      </div>
      {isAdmin ? (
        <>
          <div className="field">
            <label>Name</label>
            <input className="input" value={edit.name} maxLength={100} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
          </div>
          <div className="field">
            <label>Beschreibung</label>
            <textarea className="textarea" value={edit.description} maxLength={2000} onChange={(e) => setEdit({ ...edit, description: e.target.value })} />
          </div>
          <div className="field">
            <label>Handle</label>
            <input className="input" value={edit.handle} onChange={(e) => setEdit({ ...edit, handle: e.target.value })} placeholder="ohne Handle: privater Einladungslink" />
          </div>
          <div className="field">
            <label>Reaktionen</label>
            <select className="select" value={edit.reactions} onChange={(e) => setEdit({ ...edit, reactions: e.target.value as Channel['reactions'] })}>
              <option value="any">Alle Emojis</option>
              <option value="default">Nur Standard-Reaktionen</option>
              <option value="none">Keine Reaktionen</option>
            </select>
          </div>
          <label className="row" style={{ cursor: 'pointer', marginBottom: 10 }}>
            <Toggle on={edit.isPublic} onChange={(v) => setEdit({ ...edit, isPublic: v })} label="Öffentlich" /> Im Verzeichnis auffindbar
          </label>
          <button className="btn block" onClick={save}>
            Speichern
          </button>
        </>
      ) : (
        ch.description && (
          <div className="card" style={{ whiteSpace: 'pre-wrap', marginBottom: 10 }}>
            <RichText text={ch.description} />
          </div>
        )
      )}
      <div className="settings-group" style={{ marginTop: 12 }}>
        <button className="setting" onClick={() => void navigator.clipboard.writeText(ch.link).then(() => toast('Link kopiert', 'success'))}>
          <span className="ic">
            <Copy size={18} />
          </span>
          <span className="txt">
            <div>Kanallink kopieren</div>
            <div className="sub">{ch.link}</div>
          </span>
        </button>
        <button className="setting" onClick={() => setQr(true)}>
          <span className="ic">
            <QrCode size={18} />
          </span>
          <span className="txt">QR-Code</span>
        </button>
        {isAdmin && (
          <button className="setting" onClick={() => setStats(true)}>
            <span className="ic">
              <BarChart3 size={18} />
            </span>
            <span className="txt">Statistiken</span>
          </button>
        )}
        {owner && !ch.verified && (
          <button
            className="setting"
            onClick={async () => {
              const legalName = await promptDialog('Verifizierung beantragen', { text: 'Vollständiger Name der Person oder Organisation hinter dem Kanal. Das Moderationsteam prüft den Antrag.', placeholder: 'z. B. Musterfirma GmbH' });
              if (!legalName) return;
              const website = await promptDialog('Website (optional)', { placeholder: 'https://…', initial: 'https://' });
              await api(`/channels/${ch.id}/verification`, { body: { legalName, website: website && website !== 'https://' ? website : undefined } }).then(
                () => toast('Antrag eingereicht', 'success'),
                (e) => toast(errorText(e), 'error'),
              );
            }}
          >
            <span className="ic">
              <ShieldCheck size={18} />
            </span>
            <span className="txt">Verifizierung beantragen</span>
          </button>
        )}
      </div>
      {isAdmin && (
        <>
          <div className="section-title" style={{ marginTop: 12 }}>Admins</div>
          {admins.map((a) => (
            <div key={a.userId} className="list-item" style={{ cursor: 'default' }}>
              <Avatar name={a.displayName ?? '?'} url={a.avatarUrl} id={a.userId} size={38} />
              <div className="body">
                <div className="line1">
                  <span className="name">{a.displayName}</span>
                  <span className="tag">{a.role === 'owner' ? 'Inhaber' : 'Admin'}</span>
                </div>
              </div>
              {owner && a.role !== 'owner' && (
                <button
                  className="icon-btn danger"
                  aria-label="Admin entfernen"
                  onClick={async () => {
                    await api(`/channels/${ch.id}/admins/${a.userId}`, { method: 'DELETE' });
                    setAdmins(admins.filter((x) => x.userId !== a.userId));
                  }}
                >
                  <X size={16} />
                </button>
              )}
            </div>
          ))}
          {owner && (
            <button className="btn ghost small" onClick={() => setAddAdmin([])}>
              <UserPlus size={16} /> Admin hinzufügen
            </button>
          )}
        </>
      )}
      <div className="settings-group" style={{ marginTop: 12 }}>
        <a className="setting" href="/privacy-channels.html" target="_blank" rel="noreferrer">
          <span className="ic">
            <Info size={18} />
          </span>
          <span className="txt">
            <div>Datenschutz bei Kanälen</div>
            <div className="sub">Kanäle sind nicht Ende-zu-Ende-verschlüsselt. Abonnenten bleiben für Admins und andere Abonnenten anonym.</div>
          </span>
        </a>
        {!isAdmin && (
          <button className="setting danger" onClick={() => void report('channel', ch.id)}>
            <span className="ic">
              <Flag size={18} />
            </span>
            <span className="txt">Kanal melden</span>
          </button>
        )}
        {owner && (
          <button
            className="setting danger"
            onClick={async () => {
              if (!(await confirmDialog('Kanal löschen?', 'Alle Beiträge werden dauerhaft gelöscht. Abonnenten können den Kanal nicht mehr sehen.', { danger: true, confirmLabel: 'Löschen' }))) return;
              await api(`/channels/${ch.id}`, { method: 'DELETE' });
              emit('channels:changed');
              onClose();
              nav('/status');
            }}
          >
            <span className="ic">
              <Trash2 size={18} />
            </span>
            <span className="txt">Kanal löschen</span>
          </button>
        )}
      </div>
      {qr && (
        <Modal title={ch.name} onClose={() => setQr(false)}>
          <div className="center">
            <QR value={ch.link} />
          </div>
        </Modal>
      )}
      {stats && <StatsModal ch={ch} onClose={() => setStats(false)} />}
      {addAdmin && (
        <Modal
          title="Admin hinzufügen"
          onClose={() => setAddAdmin(null)}
          footer={
            <button
              className="btn"
              disabled={!addAdmin.length}
              onClick={async () => {
                for (const userId of addAdmin) await api(`/channels/${ch.id}/admins`, { body: { userId } }).catch((e) => toast(errorText(e), 'error'));
                setAdmins(await api(`/channels/${ch.id}/admins`));
                setAddAdmin(null);
              }}
            >
              Hinzufügen
            </button>
          }
        >
          <PeoplePicker selected={addAdmin} onChange={setAddAdmin} exclude={admins.map((a) => a.userId)} />
        </Modal>
      )}
    </Modal>
  );
}

export default function ChannelView() {
  const { channelId = '' } = useParams();
  const nav = useNavigate();
  const [ch, setCh] = useState<Channel | null>(null);
  const [posts, setPosts] = useState<Post[] | null>(null);
  const [error, setError] = useState('');
  const [info, setInfo] = useState(false);
  const [more, setMore] = useState(true);
  const [editing, setEditing] = useState<Post | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const headerMenu = useMenu();

  const loadPosts = async (before?: string) => {
    const list = await api<Post[]>(`/channels/${channelId}/posts`, { query: { before } });
    if (list.length < 50) setMore(false);
    setPosts((p) => (before ? [...list, ...(p ?? [])] : list));
    return list;
  };

  useEffect(() => {
    setCh(null);
    setPosts(null);
    setError('');
    setMore(true);
    api<Channel>(`/channels/${channelId}`)
      .then(async (c) => {
        setCh(c);
        try {
          await loadPosts();
          if (c.following) {
            await api(`/channels/${c.id}/follow`, { method: 'PATCH', body: { read: true } }).catch(() => {});
            emit('channels:changed');
          }
        } catch {
          setPosts([]);
        }
        requestAnimationFrame(() => scroller.current && (scroller.current.scrollTop = scroller.current.scrollHeight));
      })
      .catch((e) => setError(errorText(e)));
    const off = on('ws:channel:post', async (d: { channelId: string }) => {
      if (d.channelId !== channelId) return;
      const list = await api<Post[]>(`/channels/${channelId}/posts`);
      setPosts((p) => {
        const ids = new Set((p ?? []).map((x) => x.id));
        return [...(p ?? []), ...list.filter((x) => !ids.has(x.id))];
      });
      void api(`/channels/${channelId}/follow`, { method: 'PATCH', body: { read: true } }).catch(() => {});
      requestAnimationFrame(() => scroller.current && (scroller.current.scrollTop = scroller.current.scrollHeight));
    });
    return off;
  }, [channelId]);

  if (error)
    return (
      <div className="center" style={{ flex: 1 }}>
        <EmptyState title="Kanal nicht verfügbar" text={error} action={<button className="btn" onClick={() => nav('/status')}>Zurück</button>} />
      </div>
    );
  if (!ch)
    return (
      <div className="center" style={{ flex: 1 }}>
        <Spinner />
      </div>
    );

  const follow = async () => {
    try {
      await api(`/channels/${ch.id}/follow`, { method: ch.following ? 'DELETE' : 'POST', body: ch.following ? undefined : {} });
      const following = !ch.following;
      setCh({ ...ch, following, followerCount: ch.followerCount + (following ? 1 : -1) });
      if (following && !posts?.length) await loadPosts().catch(() => {});
      emit('channels:changed');
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  const toggleMute = async () => {
    await api(`/channels/${ch.id}/follow`, { method: 'PATCH', body: { muted: !ch.muted } });
    setCh({ ...ch, muted: !ch.muted });
    emit('channels:changed');
  };

  let lastDay = '';
  return (
    <div className="chat-view" style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div className="pane-header">
        <button className="icon-btn back" onClick={() => nav('/status')} aria-label="Zurück">
          <ArrowLeft size={20} />
        </button>
        <button className="row grow" style={{ background: 'none', border: 0, textAlign: 'left', minWidth: 0, padding: 0 }} onClick={() => setInfo(true)}>
          <Avatar name={ch.name} url={ch.avatarUrl} id={ch.id} size={40} />
          <div className="titles" style={{ minWidth: 0 }}>
            <div className="t ellipsis">
              {ch.name} {ch.verified && <BadgeCheck size={15} color="var(--brand)" style={{ verticalAlign: -2 }} />}
            </div>
            <div className="s">{followerText(ch.followerCount)}</div>
          </div>
        </button>
        {!ch.role && (
          <button className={`btn small${ch.following ? ' secondary' : ''}`} onClick={follow}>
            {ch.following ? 'Abonniert' : 'Abonnieren'}
          </button>
        )}
        <button className="icon-btn" aria-label="Menü" onClick={(e) => headerMenu.openAt(e.currentTarget, undefined)}>
          <MoreVertical size={20} />
        </button>
      </div>
      <div className="messages scroll chat-bg" ref={scroller} style={{ flex: 1 }}>
        <div className="sys-msg e2ee" style={{ maxWidth: 520 }}>
          <Info size={13} /> Kanäle sind nicht Ende-zu-Ende-verschlüsselt. Admins sehen nicht, wer den Kanal abonniert hat.
        </div>
        {more && posts && posts.length >= 50 && (
          <div className="center">
            <button className="btn ghost small" onClick={() => posts[0] && void loadPosts(posts[0].createdAt)}>
              Ältere Beiträge laden
            </button>
          </div>
        )}
        {posts === null ? (
          <div className="center pad">
            <Spinner />
          </div>
        ) : posts.length === 0 ? (
          <EmptyState icon={<MessageSquare size={32} />} title={ch.following || ch.role || ch.isPublic ? 'Noch keine Beiträge' : 'Abonniere den Kanal, um Beiträge zu sehen'} />
        ) : (
          posts.map((p) => {
            const day = dayLabel(Date.parse(p.createdAt));
            const sep = day !== lastDay;
            lastDay = day;
            return (
              <div key={p.id}>
                {sep && <div className="day-sep">{day}</div>}
                <PostCard
                  p={p}
                  ch={ch}
                  onChange={(np) => setPosts((l) => l?.map((x) => (x.id === np.id ? np : x)) ?? null)}
                  onEdit={() => setEditing(p)}
                  onDelete={async () => {
                    if (!(await confirmDialog('Beitrag löschen?', 'Der Beitrag wird für alle Abonnenten gelöscht.', { danger: true, confirmLabel: 'Löschen' }))) return;
                    await api(`/channels/${ch.id}/posts/${p.id}`, { method: 'DELETE' });
                    setPosts((l) => l?.filter((x) => x.id !== p.id) ?? null);
                  }}
                />
              </div>
            );
          })
        )}
      </div>
      {ch.role ? (
        ch.suspended ? (
          <div className="composer">
            <div className="readonly">Dieser Kanal wurde vom Moderationsteam gesperrt.</div>
          </div>
        ) : (
          <Composer
            ch={ch}
            onPosted={(p) => {
              setPosts((l) => [...(l ?? []), p]);
              requestAnimationFrame(() => scroller.current && (scroller.current.scrollTop = scroller.current.scrollHeight));
            }}
          />
        )
      ) : (
        <div className="composer">
          <div className="readonly">
            {ch.following ? (
              <button className="btn ghost small" onClick={toggleMute}>
                {ch.muted ? <Bell size={16} /> : <BellOff size={16} />} {ch.muted ? 'Benachrichtigungen an' : 'Stummschalten'}
              </button>
            ) : (
              <button className="btn" onClick={follow}>
                Abonnieren
              </button>
            )}
          </div>
        </div>
      )}
      {headerMenu.menu && (
        <Menu
          x={headerMenu.menu.x}
          y={headerMenu.menu.y}
          onClose={headerMenu.close}
          items={[
            { label: 'Kanalinfo', icon: <Info size={18} />, onClick: () => setInfo(true) },
            { label: ch.muted ? 'Stummschaltung aufheben' : 'Stummschalten', icon: ch.muted ? <Bell size={18} /> : <BellOff size={18} />, hidden: !ch.following, onClick: toggleMute },
            { label: 'Link kopieren', icon: <Copy size={18} />, onClick: () => void navigator.clipboard.writeText(ch.link).then(() => toast('Link kopiert', 'success')) },
            { label: 'Kanal melden', icon: <Flag size={18} />, hidden: !!ch.role, onClick: () => void report('channel', ch.id) },
            { label: 'Deabonnieren', icon: <LogOut size={18} />, danger: true, hidden: !ch.following || !!ch.role, onClick: follow },
          ]}
        />
      )}
      {info && <ChannelInfoModal ch={ch} onClose={() => setInfo(false)} onChanged={(c) => (setCh(c), emit('channels:changed'))} />}
      {editing && (
        <EditPostModal
          post={editing}
          onClose={() => setEditing(null)}
          onSave={async (text) => {
            try {
              const p = await api<Post>(`/channels/${ch.id}/posts/${editing.id}`, { method: 'PATCH', body: { text } });
              setPosts((l) => l?.map((x) => (x.id === p.id ? p : x)) ?? null);
              setEditing(null);
            } catch (e) {
              toast(errorText(e), 'error');
            }
          }}
        />
      )}
    </div>
  );
}

function EditPostModal({ post, onClose, onSave }: { post: Post; onClose: () => void; onSave: (text: string) => void }) {
  const [text, setText] = useState(post.text);
  return (
    <Modal
      title="Beitrag bearbeiten"
      onClose={onClose}
      footer={
        <>
          <button className="btn secondary" onClick={onClose}>
            Abbrechen
          </button>
          <button className="btn" onClick={() => onSave(text)}>
            Speichern
          </button>
        </>
      }
    >
      <textarea className="textarea" style={{ minHeight: 140 }} value={text} maxLength={4096} onChange={(e) => setText(e.target.value)} autoFocus />
    </Modal>
  );
}
