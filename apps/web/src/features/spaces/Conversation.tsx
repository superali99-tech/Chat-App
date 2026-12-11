import { useEffect, useLayoutEffect, useRef, useState, type Dispatch, type FormEvent, type SetStateAction } from 'react';
import { ArrowDownToLine, BarChart3, CornerUpLeft, File, Hash, MessageSquare, MoreHorizontal, Paperclip, Pin, Plus, Send, Smile, X } from 'lucide-react';
import { api, errorText } from '../../lib/api';
import { on } from '../../lib/bus';
import { send } from '../../lib/socket';
import { toast } from '../../lib/store';
import { confirmDialog, promptDialog } from '../../components/ui';
import { channelApi, messageApi, rolePower, roles, useSpaceResource, type Attachment, type Channel, type Member, type Message, type MessagePage, type Space } from './model';
import { IconButton, PersonAvatar, SpaceDialog, SpaceEmpty } from './SpaceUI';

const emojis = ['👍', '💚', '😂', '🔥', '🎉', '👀', '👋', '✨', '🙌', '☕', '❤️', '🚀'];
const clock = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' });
const dateFormat = new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'long', year: 'numeric' });
const dateKey = (date: string) => new Date(date).toDateString();

function MessageText({ body, openChannel }: { body: string; openChannel: (name: string) => void }) {
  const tokens = body.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`|https?:\/\/[^\s<>]+|[#@][\p{L}\d._-]+)/gu);
  return <span>{tokens.map((part, i) => {
    if (i % 2 === 0) return part;
    if (part.startsWith('**')) return <strong key={i}>{part.slice(2, -2)}</strong>;
    if (part.startsWith('`')) return <code key={i}>{part.slice(1, -1)}</code>;
    if (/^https?:\/\//.test(part)) return <a key={i} href={part} target="_blank" rel="noreferrer">{part}</a>;
    if (part.startsWith('#')) return <button key={i} className="space-mention" onClick={() => openChannel(part.slice(1))}>{part}</button>;
    return <span key={i} className="space-mention">{part}</span>;
  })}</span>;
}

function bytes(size: number) {
  return size < 1024 ? `${size} B` : size < 1024 * 1024 ? `${Math.round(size / 1024)} KB` : `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

async function download(channelId: string, file: Attachment) {
  const response = await api<Response>(`${channelApi(channelId)}/files/${file.id}`, { raw: true });
  const url = URL.createObjectURL(await response.blob());
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = file.name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type MessageAction = 'reply' | 'thread' | 'edit' | 'delete' | 'pin';

export function MessageRow({ message, member, myId, canModerate, highlighted, forum, openChannel, follow, act, react, vote }: {
  message: Message; member?: Member; myId: string; canModerate: boolean; highlighted?: boolean; forum?: boolean;
  openChannel: (name: string) => void; follow: (id: string) => void; act: (action: MessageAction, message: Message) => void;
  react: (message: Message, emoji: string) => void; vote: (message: Message, choice: number) => void;
}) {
  const [menu, setMenu] = useState<'react' | 'more' | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const own = message.authorId === myId;
  useEffect(() => {
    if (!menu) return;
    const dismiss = (event: PointerEvent) => { if (!ref.current?.contains(event.target as Node)) setMenu(null); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setMenu(null); };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', dismiss); document.removeEventListener('keydown', escape); };
  }, [menu]);
  if (message.deleted) return <div className="space-message deleted" id={`entry-${message.id}`}><span>Nachricht gelöscht</span>
    {!!message.replies && <button className="space-link" onClick={() => act('thread', message)}>Thread lesen</button>}</div>;

  const totalVotes = message.poll?.reduce((sum, option) => sum + option.count, 0) ?? 0;
  return <article className={`space-message${highlighted ? ' highlighted' : ''}${forum ? ' forum-post' : ''}`} id={`entry-${message.id}`}>
    <PersonAvatar person={{ name: message.author, avatar: message.avatar }} size={37} />
    <div className="space-message-main">
      {message.reply && <button className="space-quoted" onClick={() => follow(message.reply!.id)}><CornerUpLeft size={13} /><strong>{message.reply.author || 'Nachricht'}</strong> {message.reply.body || 'Anhang oder gelöschte Nachricht'}</button>}
      <div className="space-message-meta">
        <strong>{message.author}</strong>
        {member && member.role !== 'member' && <span className={`space-role ${member.role}`}>{roles[member.role]}</span>}
        <time dateTime={message.createdAt}>{clock.format(new Date(message.createdAt))}</time>
        {message.pinnedAt && <span className="space-pinned" title="Angeheftet"><Pin size={13} /></span>}
      </div>
      {!!message.body && <div className="space-message-text"><MessageText body={message.body} openChannel={openChannel} />{message.editedAt && <small> (bearbeitet)</small>}</div>}
      {message.attachment && <button className="space-file" onClick={() => {
        void download(message.channelId, message.attachment!).catch((e) => toast(errorText(e), 'error'));
      }}><File size={18} /><span><strong>{message.attachment.name}</strong><small>{bytes(message.attachment.size)}</small></span><ArrowDownToLine size={17} /></button>}
      {message.poll && <div className="space-poll">
        {message.poll.map((option, i) => <button key={i} className={option.mine ? 'mine' : ''} aria-pressed={option.mine} onClick={() => vote(message, i)}>
          <span className="space-poll-bar" style={{ width: `${totalVotes ? 100 * option.count / totalVotes : 0}%` }} /><span>{option.label}</span><small>{option.count}</small>
        </button>)}
        <small>{totalVotes} {totalVotes === 1 ? 'Stimme' : 'Stimmen'}</small>
      </div>}
      {(message.reactions.length > 0 || message.replies > 0 || forum) && <div className="space-message-reactions">
        {message.reactions.map((reaction) => <button key={reaction.emoji} className={reaction.mine ? 'mine' : ''} onClick={() => react(message, reaction.emoji)} aria-pressed={reaction.mine} aria-label={`${reaction.emoji}, ${reaction.count} Reaktionen`}>{reaction.emoji}<span>{reaction.count}</span></button>)}
        {(!!message.replies || forum) && <button className="space-thread-link" onClick={() => act('thread', message)}><MessageSquare size={13} /> {message.replies ? `${message.replies} ${message.replies === 1 ? 'Antwort' : 'Antworten'}` : 'Thema öffnen'}</button>}
      </div>}
    </div>
    <div ref={ref} className={`space-message-tools${menu ? ' open' : ''}`}>
      <IconButton label="Reaktion hinzufügen" aria-expanded={menu === 'react'} onClick={() => setMenu(menu === 'react' ? null : 'react')}><Smile size={17} /></IconButton>
      <IconButton label="Antworten" onClick={() => act('reply', message)}><CornerUpLeft size={16} /></IconButton>
      {!message.parentId && <IconButton label="Thread öffnen" onClick={() => act('thread', message)}><MessageSquare size={16} /></IconButton>}
      <IconButton label="Nachrichtenaktionen" className="space-message-more" aria-expanded={menu === 'more'} onClick={() => setMenu(menu === 'more' ? null : 'more')}><MoreHorizontal size={18} /></IconButton>
      {menu === 'react' && <div className="space-emoji-menu">{emojis.map((emoji) => <button key={emoji} onClick={() => { react(message, emoji); setMenu(null); }}>{emoji}</button>)}</div>}
      {menu === 'more' && <div className="space-action-menu">
        <button onClick={() => { act('reply', message); setMenu(null); }}>Antworten</button>
        {!message.parentId && <button onClick={() => { act('thread', message); setMenu(null); }}>Thread öffnen</button>}
        {own && <button onClick={() => { act('edit', message); setMenu(null); }}>Bearbeiten</button>}
        {canModerate && <button onClick={() => { act('pin', message); setMenu(null); }}>{message.pinnedAt ? 'Pin entfernen' : 'Anheften'}</button>}
        {(own || canModerate) && <button className="danger-text" onClick={() => { act('delete', message); setMenu(null); }}>Löschen</button>}
      </div>}
    </div>
  </article>;
}

interface ComposeInput { body: string; file?: File; poll?: string[] }

function Composer({ label, members, reply, removeReply, submit, typing, demo }: {
  label: string; members: Member[]; reply: Message | null; removeReply: () => void;
  submit: (input: ComposeInput) => Promise<void>; typing: () => void; demo: boolean;
}) {
  const [body, setBody] = useState('');
  const [file, setFile] = useState<File>();
  const [poll, setPoll] = useState<string[]>();
  const [options, setOptions] = useState<string[] | null>(null);
  const [emoji, setEmoji] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const mention = body.match(/(^|\s)@([\p{L}\d._-]*)$/u)?.[2];
  const suggestions = mention !== undefined ? members.filter((m) => m.username?.toLowerCase().startsWith(mention.toLowerCase())).slice(0, 5) : [];
  const canSend = !busy && (!!body.trim() || !!file) && (!poll || !!body.trim());

  useEffect(() => { if (reply) textarea.current?.focus(); }, [reply]);

  async function sendMessage(event?: FormEvent) {
    event?.preventDefault();
    if (!canSend) return;
    setBusy(true);
    setError('');
    try {
      await submit({ body: body.trim(), file, poll });
      setBody('');
      setFile(undefined);
      setPoll(undefined);
      setEmoji(false);
      removeReply();
      textarea.current?.focus();
    } catch (error) {
      setError(errorText(error));
    } finally {
      setBusy(false);
    }
  }

  return <div className="space-composer-wrap">
    {reply && <div className="space-compose-context"><CornerUpLeft size={14} /> Antwort an <strong>{reply.author}</strong><IconButton label="Antwort entfernen" onClick={removeReply}><X size={16} /></IconButton></div>}
    {(file || poll) && <div className="space-compose-context">
      {file ? <><File size={15} /> <strong>{file.name}</strong> <small>{bytes(file.size)}</small><IconButton label="Datei entfernen" onClick={() => setFile(undefined)}><X size={16} /></IconButton></> :
        <><BarChart3 size={15} /> {poll!.length} Antwortoptionen<IconButton label="Umfrage entfernen" onClick={() => setPoll(undefined)}><X size={16} /></IconButton></>}
    </div>}
    {error && <p className="space-form-error" role="alert">{error}</p>}
    <form className="space-composer" onSubmit={(event) => void sendMessage(event)}>
      <IconButton label="Datei anhängen" onClick={() => demo ? toast('Melde dich an, um Dateien zu teilen.') : fileInput.current?.click()}><Plus size={21} /></IconButton>
      <input type="file" ref={fileInput} hidden onChange={(event) => {
        const picked = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (!picked) return;
        if (picked.size > 8 * 1024 * 1024) setError('Dateien dürfen bis zu 8 MB groß sein.');
        else { setFile(picked); setPoll(undefined); setError(''); }
      }} />
      <textarea ref={textarea} aria-label={label} placeholder={poll ? 'Frage für deine Umfrage' : label} rows={1} maxLength={4000} value={body}
        onChange={(event) => { setBody(event.target.value); setError(''); typing(); }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void sendMessage(); }
          if (event.key === 'Escape') { setEmoji(false); removeReply(); }
        }} />
      <IconButton label="Umfrage erstellen" className="space-poll-button" onClick={() => setOptions(poll ?? ['', ''])}><BarChart3 size={19} /></IconButton>
      <IconButton label="Emoji einfügen" aria-expanded={emoji} onClick={() => setEmoji(!emoji)}><Smile size={20} /></IconButton>
      <button className="space-send" type="submit" disabled={!canSend} aria-label="Nachricht senden" title="Nachricht senden"><Send size={17} /></button>
      {emoji && <div className="space-emoji-menu composer-emojis">{emojis.map((value) => <button type="button" key={value} onClick={() => {
        setBody((draft) => draft + value); setEmoji(false); textarea.current?.focus();
      }}>{value}</button>)}</div>}
      {suggestions.length > 0 && <div className="space-mention-menu" aria-label="Erwähnungen">{suggestions.map((m) => <button key={m.id} type="button" onClick={() => {
        setBody((draft) => draft.slice(0, draft.length - (mention?.length ?? 0)) + m.username + ' ');
        textarea.current?.focus();
      }}><PersonAvatar person={m} size={23} /> {m.name} <small>@{m.username}</small></button>)}</div>}
    </form>
    {options && <SpaceDialog title="Umfrage erstellen" onClose={() => setOptions(null)}>
      <form className="space-form" onSubmit={(event) => {
        event.preventDefault(); setPoll(options.map((text) => text.trim()).filter(Boolean)); setFile(undefined); setOptions(null); textarea.current?.focus();
      }}>
        {options.map((option, i) => <label key={i}>Antwort {i + 1}<input required={i < 2} value={option} maxLength={100} onChange={(event) => setOptions(options.map((text, index) => index === i ? event.target.value : text))} /></label>)}
        {options.length < 6 && <button type="button" className="space-button secondary" onClick={() => setOptions([...options, ''])}><Plus size={16} /> Option hinzufügen</button>}
        <button className="space-button primary" type="submit" disabled={!options[0].trim() || !options[1].trim()}>Übernehmen</button>
      </form>
    </SpaceDialog>}
  </div>;
}

export function Conversation({ channel, space, myId, parent, target, active, demo, demoMessages, setDemoMessages, hero, onThread, onJump, onChannel }: {
  channel: Channel; space: Space; myId: string; parent?: string; target?: string; active: boolean; demo: boolean;
  demoMessages: Message[]; setDemoMessages: Dispatch<SetStateAction<Message[]>>;
  hero?: React.ReactNode; onThread: (id: string) => void; onJump: (message: Message) => void; onChannel: (name: string) => void;
}) {
  const base = `${channelApi(channel.id)}/messages`;
  const args = parent ? `?parent=${parent}` : '';
  const latest = useSpaceResource<MessagePage>(demo ? null : base + args);
  const { refresh, update } = latest;
  const focused = useSpaceResource<Message>(!demo && target ? `${base}/${target}` : null);
  const parentItem = useSpaceResource<Message>(!demo && parent ? `${base}/${parent}` : null);
  const [older, setOlder] = useState<Message[]>([]);
  const [cursor, setCursor] = useState<string | null>();
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState<Message | null>(null);
  const [typing, setTyping] = useState<Record<string, number>>({});
  const scroll = useRef<HTMLDivElement>(null);
  const bottom = useRef(true);
  const lastTyped = useRef(0);
  const restoredHeight = useRef(0);
  const retry = useRef<{ id: string; file?: File; attachment?: string; payload: string }>(null);
  const messages = demo ? demoMessages.filter((m) => m.channelId === channel.id && m.parentId === (parent ?? null))
    : [...new Map([...older, ...(latest.value?.messages ?? []), ...(focused.value?.parentId === (parent ?? null) ? [focused.value] : [])].map((m) => [m.id, m])).values()]
      .sort((a, b) => BigInt(a.seq) < BigInt(b.seq) ? -1 : BigInt(a.seq) > BigInt(b.seq) ? 1 : 0);
  const threadRoot = demo ? demoMessages.find((m) => m.id === parent) : parentItem.value;
  const end = messages.at(-1)?.seq;
  const typers = space.members.filter((member) => typing[member.id]).map((member) => member.name.split(' ')[0]);

  useEffect(() => {
    if (demo) return;
    const stop = on('ws:space:activity', ({ channelId, messageId, parentId }: { channelId: string; messageId: string; parentId: string | null }) => {
      if (channelId !== channel.id) return;
      refresh();
      if (parent) parentItem.refresh();
      if (messageId === target) focused.refresh();
      if (older.some((m) => m.id === messageId)) void api<Message>(`${base}/${messageId}`).then((value) => {
        setOlder((items) => items.map((item) => item.id === value.id ? value : item));
      }).catch(() => {});
      if (parentId === (parent ?? null)) setTyping({});
    });
    const restart = on('ws:connect', refresh);
    const typed = on('ws:space:typing', (event: { channelId: string; userId: string }) => {
      if (!parent && event.channelId === channel.id && event.userId !== myId) setTyping((value) => ({ ...value, [event.userId]: Date.now() }));
    });
    return () => { stop(); restart(); typed(); };
  }, [channel.id, base, demo, myId, parent, target, older, refresh, parentItem.refresh, focused.refresh]);

  useEffect(() => {
    if (!typers.length) return;
    const id = setInterval(() => setTyping((current) => Object.fromEntries(Object.entries(current).filter(([, last]) => Date.now() - last < 4500))), 1000);
    return () => clearInterval(id);
  }, [typers.length]);

  useEffect(() => {
    if (demo || !end || !active) return;
    const mark = () => {
      if (document.visibilityState === 'visible' && bottom.current) void api(`${channelApi(channel.id)}/read`, { body: { seq: end } }).catch(() => {});
    };
    mark();
    document.addEventListener('visibilitychange', mark);
    return () => document.removeEventListener('visibilitychange', mark);
  }, [channel.id, demo, end, active]);

  useLayoutEffect(() => {
    const el = scroll.current;
    if (!el) return;
    if (restoredHeight.current) {
      el.scrollTop += el.scrollHeight - restoredHeight.current;
      restoredHeight.current = 0;
    } else if (target) {
      const row = document.getElementById(`entry-${target}`);
      if (row && el.contains(row)) row.scrollIntoView({ block: 'center' });
    } else if (bottom.current && (!hero || el.scrollHeight - el.clientHeight > 30)) {
      el.scrollTop = el.scrollHeight;
    }
  }, [end, messages.length, target, hero]);

  function apply(message: Message) {
    update((result) => ({ ...result, messages: result.messages.map((m) => m.id === message.id ? message : m) }));
    setOlder((items) => items.map((m) => m.id === message.id ? message : m));
  }
  async function handleSubmit(input: ComposeInput) {
    if (demo) {
      const createdAt = new Date().toISOString();
      const item: Message = {
        id: crypto.randomUUID(), channelId: channel.id, seq: String(Date.now()), author: 'Gast', authorId: myId, avatar: null,
        body: input.body, parentId: parent ?? null, createdAt, editedAt: null, pinnedAt: null, deleted: false, replies: 0,
        reactions: [], attachment: null, poll: input.poll?.map((label) => ({ label, count: 0, mine: false })) ?? null,
        reply: reply ? { id: reply.id, author: reply.author, body: reply.body } : null,
      };
      bottom.current = true;
      setDemoMessages((items) => [...items.map((m) => m.id === parent ? { ...m, replies: m.replies + 1 } : m), item]);
      return;
    }
    const previous = retry.current;
    const payload = JSON.stringify([input.body, input.poll, reply?.id]);
    const draft = previous?.payload === payload && previous.file === input.file ? previous : { id: crypto.randomUUID(), file: input.file, payload };
    retry.current = draft;
    if (input.file && !draft.attachment) {
      const form = new FormData();
      form.set('file', input.file);
      const file = await api<Attachment>(`${channelApi(channel.id)}/files`, { form });
      draft.attachment = file.id;
    }
    const item = await api<Message>(base, { body: {
      clientId: draft.id, body: input.body, parentId: parent, replyId: reply?.id, fileId: draft.attachment, poll: input.poll,
    } });
    bottom.current = true;
    retry.current = null;
    update((result) => ({ ...result, messages: [...result.messages.filter((m) => m.id !== item.id), item] }));
    refresh();
  }

  function demoUpdate(id: string, fn: (item: Message) => Message) {
    setDemoMessages((items) => items.map((m) => m.id === id ? fn(m) : m));
  }
  async function act(action: MessageAction, message: Message) {
    if (action === 'reply') { setReply(message); return; }
    if (action === 'thread') { onThread(message.id); return; }
    try {
      const path = messageApi(channel.id, message.id);
      if (action === 'edit') {
        const body = await promptDialog('Nachricht bearbeiten', { initial: message.body, confirmLabel: 'Speichern' });
        if (!body?.trim() || body === message.body) return;
        if (demo) demoUpdate(message.id, (item) => ({ ...item, body, editedAt: new Date().toISOString() }));
        else apply(await api<Message>(path, { method: 'PATCH', body: { body } }));
      } else if (action === 'delete') {
        if (!await confirmDialog('Nachricht löschen?', undefined, { confirmLabel: 'Löschen', danger: true })) return;
        if (demo) demoUpdate(message.id, (item) => ({ ...item, deleted: true }));
        else {
          await api(path, { method: 'DELETE' });
          apply({ ...message, deleted: true });
          refresh();
        }
      } else {
        const pinned = !message.pinnedAt;
        if (demo) demoUpdate(message.id, (item) => ({ ...item, pinnedAt: pinned ? new Date().toISOString() : null }));
        else apply(await api<Message>(path + '/pin', { method: 'PUT', body: { pinned } }));
      }
    } catch (error) { toast(errorText(error), 'error'); }
  }

  function react(message: Message, emoji: string) {
    const current = message.reactions.find((item) => item.emoji === emoji);
    const active = !current?.mine;
    if (demo) {
      demoUpdate(message.id, (item) => ({ ...item, reactions: [...item.reactions.filter((r) => r.emoji !== emoji), {
        emoji, count: (current?.count ?? 0) + (active ? 1 : -1), mine: active,
      }].filter((r) => r.count > 0) }));
    } else void api<Message>(messageApi(channel.id, message.id) + '/reaction', { method: 'PUT', body: { emoji, active } }).then(apply).catch((e) => toast(errorText(e), 'error'));
  }
  function vote(message: Message, choice: number) {
    if (demo) demoUpdate(message.id, (item) => ({ ...item, poll: item.poll?.map((option, i) => ({
      ...option, count: option.count - Number(option.mine) + Number(i === choice), mine: i === choice,
    })) ?? null }));
    else void api<Message>(messageApi(channel.id, message.id) + '/vote', { method: 'PUT', body: { choice } }).then(apply).catch((e) => toast(errorText(e), 'error'));
  }

  function follow(id: string) {
    const found = messages.find((m) => m.id === id);
    if (found) onJump(found);
    else if (!demo) void api<Message>(`${base}/${id}`).then(onJump).catch((e) => toast(errorText(e), 'error'));
  }
  const next = cursor === undefined ? latest.value?.next : cursor;
  async function loadMore() {
    if (!next || busy) return;
    setBusy(true);
    try {
      const page = await api<MessagePage>(base, { query: { before: next, parent } });
      restoredHeight.current = scroll.current?.scrollHeight ?? 0;
      setOlder((items) => [...page.messages, ...items]);
      setCursor(page.next);
    } catch (error) { toast(errorText(error), 'error'); }
    finally { setBusy(false); }
  }

  const allowPost = (channel.kind !== 'announcement' || rolePower[space.role] >= rolePower.moderator) && !threadRoot?.deleted;
  const label = parent ? 'Im Thread antworten' : channel.kind === 'forum' ? 'Ein Thema eröffnen' : `Nachricht an #${channel.name}`;
  return <div className="space-conversation">
    <div className="space-transcript" ref={scroll} onScroll={() => {
      const el = scroll.current;
      if (!el) return;
      const nearEnd = el.scrollHeight - el.scrollTop - el.clientHeight <= 100;
      if (!bottom.current && nearEnd && !demo && active && end) void api(`${channelApi(channel.id)}/read`, { body: { seq: end } }).catch(() => {});
      bottom.current = nearEnd;
    }}>
      {hero}
      {threadRoot && <div className="space-thread-root">
        <PersonAvatar person={{ name: threadRoot.author, avatar: threadRoot.avatar }} /><div><strong>{threadRoot.author}</strong>
          <p>{threadRoot.deleted ? 'Nachricht gelöscht' : threadRoot.body}</p></div>
      </div>}
      {latest.error && <p className="space-form-error" role="alert">{latest.error} <button className="space-link" onClick={refresh}>Erneut versuchen</button></p>}
      {latest.busy && <p className="space-loading" role="status">Nachrichten werden geladen …</p>}
      {!!next && <button className="space-button secondary space-older" onClick={() => void loadMore()} disabled={busy}>{busy ? 'Lädt …' : 'Ältere Nachrichten laden'}</button>}
      {!latest.busy && !messages.length && !hero && !parent && !latest.error && <SpaceEmpty icon={<Hash size={27} />} title={`#${channel.name}`}>
        <p>{channel.topic || 'Hier beginnt der Nachrichtenverlauf.'}</p>
      </SpaceEmpty>}
      <div className="space-message-list">
        {messages.map((message, index) => {
          const day = dateKey(message.createdAt);
          const separator = !parent && (index === 0 || day !== dateKey(messages[index - 1].createdAt));
          const today = day === new Date().toDateString();
          return <div key={message.id}>
            {separator && <div className="space-day"><span>{today ? 'Heute, ' : ''}{dateFormat.format(new Date(message.createdAt))}</span></div>}
            <MessageRow message={message} member={space.members.find((member) => member.id === message.authorId)} myId={myId}
              canModerate={rolePower[space.role] >= rolePower.moderator} highlighted={message.id === target} forum={!parent && channel.kind === 'forum'}
              openChannel={onChannel} follow={follow} act={(action, item) => void act(action, item)} react={react} vote={vote} />
          </div>;
        })}
      </div>
    </div>
    {allowPost ? <Composer label={label} members={space.members} reply={reply} removeReply={() => setReply(null)} submit={handleSubmit}
      demo={demo} typing={() => {
        if (!demo && !parent && Date.now() - lastTyped.current > 3500) {
          lastTyped.current = Date.now();
          send('space:typing', { channelId: channel.id });
        }
      }} /> : <div className="space-readonly"><Paperclip size={15} /> {threadRoot?.deleted ? 'Dieses Thema ist geschlossen.' : 'In diesem Kanal veröffentlicht das Moderationsteam.'}</div>}
    <div className="space-typing" role="status">{typers.length > 0 && <><span className="space-typing-dots">•••</span> {typers.slice(0, 3).join(', ')} {typers.length === 1 ? 'schreibt' : 'schreiben'} …</>}</div>
  </div>;
}
