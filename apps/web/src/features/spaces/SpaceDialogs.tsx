import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowRight, Bell, BellOff, Check, Compass, Copy, Hash, Link2, Search, Shield, UserPlus } from 'lucide-react';
import { api, errorText } from '../../lib/api';
import { enablePush } from '../../lib/push';
import { isNativeApp } from '../../lib/config';
import { toast, useApp } from '../../lib/store';
import {
  channelApi, colors, rolePower, roles, useSpaceResource, type Channel, type ChannelKind, type Color, type Entry, type Member, type Message,
  type MessagePage, type NotificationMode, type Role, type Space, type SpaceSummary,
} from './model';
import { ChannelIcon, PersonAvatar, SpaceDialog, SpaceEmpty, SpaceMark } from './SpaceUI';

function FormError({ error }: { error: string }) {
  return error ? <p className="space-form-error" role="alert">{error}</p> : null;
}

function useOperation() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run(work: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try { await work(); } catch (reason) { setError(errorText(reason)); }
    finally { setBusy(false); }
  }
  return { busy, error, run };
}

function Submit({ children, busy, danger }: { children: ReactNode; busy: boolean; danger?: boolean }) {
  return <button type="submit" className={`space-button ${danger ? 'destructive' : 'primary'}`} disabled={busy}>{busy ? 'Bitte warten …' : children}</button>;
}

export function ServerForm({ space, onClose, saved, removed, me }: {
  space?: Space; onClose: () => void; saved: (id: string, channelId?: string) => void; removed: () => void; me: string;
}) {
  const [name, setName] = useState(space?.name ?? '');
  const [description, setDescription] = useState(space?.description ?? '');
  const [color, setColor] = useState<Color>(space?.color ?? 'mint');
  const [publicListing, setPublicListing] = useState(space?.discoverable ?? false);
  const [words, setWords] = useState(space?.filteredWords.join(', ') ?? '');
  const [confirm, setConfirm] = useState<null | 'delete' | 'leave'>(null);
  const { busy, error, run } = useOperation();
  const canEdit = !space || rolePower[space.role] >= rolePower.admin;

  async function submit(event: FormEvent) {
    event.preventDefault();
    await run(async () => {
      if (confirm && space) {
        await api(confirm === 'delete' ? `/spaces/${space.id}` : `/spaces/${space.id}/members/${me}`, { method: 'DELETE' });
        removed();
        return;
      }
      const body = { name, description, color, discoverable: publicListing, filteredWords: words.split(',').map((word) => word.trim()).filter(Boolean) };
      if (space) {
        await api(`/spaces/${space.id}`, { method: 'PATCH', body });
        saved(space.id);
      } else {
        const created = await api<{ id: string; channelId: string }>('/spaces', { body });
        saved(created.id, created.channelId);
      }
    });
  }

  return <SpaceDialog title={space ? 'Servereinstellungen' : 'Server erstellen'} onClose={onClose}>
    <form className="space-form" onSubmit={(event) => void submit(event)}>
      {confirm ? <>
        <p>{confirm === 'delete' ? `„${space?.name}“ und alle Kanäle mit ihren Nachrichten endgültig löschen?` : `Möchtest du „${space?.name}“ verlassen?`}</p>
        <FormError error={error} />
        <div className="space-form-footer"><button type="button" className="space-button secondary" onClick={() => setConfirm(null)}>Zurück</button><Submit busy={busy} danger>{confirm === 'delete' ? 'Endgültig löschen' : 'Server verlassen'}</Submit></div>
      </> : <>
        {canEdit && <>
          <label>Servername<input value={name} onChange={(event) => setName(event.target.value)} placeholder="z. B. Mein Studio" required maxLength={60} /></label>
          <label>Beschreibung<textarea value={description} onChange={(event) => setDescription(event.target.value)} rows={2} maxLength={280} placeholder="Worum geht es in diesem Server?" /></label>
          {!space && <p className="space-dialog-hint">Mitglieder mit Kanalzugriff können den dort gespeicherten Nachrichtenverlauf lesen.</p>}
          <fieldset><legend>Serverfarbe</legend><div className="space-colors">{Object.entries(colors).map(([key, label]) => <button key={key} type="button" aria-pressed={key === color} aria-label={label}
            title={label} className={`space-mark space-mark-${key}`} onClick={() => setColor(key as Color)}>{color === key && <Check size={18} />}</button>)}</div></fieldset>
          <label className="space-check"><input type="checkbox" checked={publicListing} onChange={(event) => setPublicListing(event.target.checked)} /><span>Im Serververzeichnis anzeigen</span></label>
          {space && <label>Wortfilter<input value={words} onChange={(event) => setWords(event.target.value)} placeholder="Begriffe durch Kommas trennen" maxLength={1040} /></label>}
        </>}
        {!canEdit && <p>{space?.description || space?.name}</p>}
        <FormError error={error} />
        <div className="space-form-footer">
          {space && <button className="space-link danger-text" type="button" onClick={() => setConfirm(space.role === 'owner' ? 'delete' : 'leave')}>
            {space.role === 'owner' ? 'Server löschen' : 'Server verlassen'}
          </button>}
          {canEdit && <Submit busy={busy}>{space ? 'Speichern' : 'Server erstellen'}</Submit>}
        </div>
      </>}
    </form>
  </SpaceDialog>;
}

export function ChannelForm({ space, channel, onClose, saved }: { space: Space; channel?: Channel; onClose: () => void; saved: (id?: string) => void }) {
  const [name, setName] = useState(channel?.name ?? '');
  const [topic, setTopic] = useState(channel?.topic ?? '');
  const [category, setCategory] = useState(channel?.category ?? 'Textkanäle');
  const [kind, setKind] = useState<ChannelKind>(channel?.kind ?? 'text');
  const [staffOnly, setStaffOnly] = useState(channel?.staffOnly ?? false);
  const [remove, setRemove] = useState(false);
  const { busy, error, run } = useOperation();
  const kinds: Record<ChannelKind, string> = { text: 'Textkanal', voice: 'Sprachkanal', announcement: 'Ankündigungen', forum: 'Forum' };
  const path = `/spaces/${space.id}/channels`;
  async function submit(event: FormEvent) {
    event.preventDefault();
    await run(async () => {
      if (remove && channel) {
        await api(`${path}/${channel.id}`, { method: 'DELETE' });
        saved();
        return;
      }
      const body = { name, topic, category, staffOnly };
      if (channel) {
        await api(`${path}/${channel.id}`, { method: 'PATCH', body });
        saved(channel.id);
      } else {
        const created = await api<{ id: string }>(path, { body: { ...body, kind } });
        saved(created.id);
      }
    });
  }
  return <SpaceDialog title={channel ? 'Kanal bearbeiten' : 'Kanal erstellen'} onClose={onClose}>
    <form className="space-form" onSubmit={(event) => void submit(event)}>
      {remove ? <>
        <p>„{channel?.name}“ mit dem gesamten Verlauf endgültig löschen?</p>
        <FormError error={error} />
        <div className="space-form-footer"><button type="button" className="space-button secondary" onClick={() => setRemove(false)}>Zurück</button><Submit busy={busy} danger>Endgültig löschen</Submit></div>
      </> : <>
        {!channel && <fieldset><legend>Kanaltyp</legend><div className="space-channel-types">{Object.entries(kinds).map(([value, label]) => <button key={value} type="button" aria-pressed={kind === value} onClick={() => {
          setKind(value as ChannelKind);
          setCategory(value === 'voice' ? 'Sprachkanäle' : value === 'forum' ? 'Foren' : 'Textkanäle');
        }}><ChannelIcon channel={{ kind: value as ChannelKind, staffOnly: false }} /> {label}</button>)}</div></fieldset>}
        <label>Kanalname<input value={name} onChange={(event) => setName(event.target.value)} placeholder="z. B. projekte" required maxLength={36} /></label>
        <label>Kategorie<input value={category} onChange={(event) => setCategory(event.target.value)} list="space-categories" required maxLength={32} />
          <datalist id="space-categories">{[...new Set(space.channels.map((ch) => ch.category))].map((item) => <option key={item} value={item} />)}</datalist></label>
        <label>Kanalthema<input value={topic} onChange={(event) => setTopic(event.target.value)} maxLength={160} /></label>
        <label className="space-check"><input type="checkbox" checked={staffOnly} onChange={(event) => setStaffOnly(event.target.checked)} /><span>Nur für das Moderationsteam sichtbar</span></label>
        <FormError error={error} />
        <div className="space-form-footer">{channel && <button type="button" className="space-link danger-text" onClick={() => setRemove(true)}>Kanal löschen</button>}<Submit busy={busy}>{channel ? 'Speichern' : 'Kanal erstellen'}</Submit></div>
      </>}
    </form>
  </SpaceDialog>;
}

export function InviteDialog({ space, onClose, onJoin, demo, login }: { space: Space; onClose: () => void; onJoin: () => void; demo: boolean; login: () => void }) {
  const { busy, error, run } = useOperation();
  const [copied, setCopied] = useState(false);
  const publicUrl = useApp((s) => s.config?.publicUrl);
  const origin = isNativeApp() && publicUrl ? publicUrl.replace(/\/$/, '') : window.location.origin;
  const link = space.inviteCode ? `${origin}/server/invite/${space.inviteCode}` : '';
  return <SpaceDialog title="Einladung teilen" onClose={onClose}>
    <div className="space-form">
      <div className="space-feature-line"><SpaceMark space={space} /><div><strong>{space.name}</strong><small>{space.memberCount} Mitglieder</small></div></div>
      {link ? <>
        <label>Einladungslink<input readOnly value={link} onFocus={(event) => event.target.select()} /></label>
        <div className="space-form-footer">
          {rolePower[space.role] >= rolePower.admin && <button type="button" className="space-link" disabled={busy} onClick={() => void run(async () => {
            await api(`/spaces/${space.id}/invite`, { method: 'POST' }); setCopied(false); toast('Der bisherige Link ist jetzt ungültig.');
          })}>Link zurücksetzen</button>}
          <button className="space-button primary" onClick={() => void run(async () => { await navigator.clipboard.writeText(link); setCopied(true); })}>{copied ? <Check size={17} /> : <Copy size={17} />}{copied ? 'Kopiert' : 'Link kopieren'}</button>
        </div>
      </> : <>
        <p>{demo ? 'Erstelle einen eigenen Server, um Einladungen zu teilen.' : 'Das Moderationsteam kann einen Einladungslink für diesen Server teilen.'}</p>
        <button className="space-button primary" onClick={demo ? login : onJoin}>{demo ? 'Anmelden' : 'Einem Server beitreten'}</button>
      </>}
      <FormError error={error} />
    </div>
  </SpaceDialog>;
}

export function JoinDialog({ onClose, navigateInvite }: { onClose: () => void; navigateInvite: (code: string) => void }) {
  const [input, setInput] = useState('');
  const [error, setError] = useState('');
  return <SpaceDialog title="Server beitreten" onClose={onClose}>
    <form className="space-form" onSubmit={(event) => {
      event.preventDefault();
      const code = input.trim().match(/(?:^|\/server\/invite\/)([a-f0-9]{32})(?:[/?#].*)?$/i)?.[1]?.toLowerCase();
      if (!code) { setError('Gib einen Verda-Einladungslink oder einen Einladungscode ein.'); return; }
      navigateInvite(code);
    }}>
      <label>Einladungslink oder Code<input required value={input} onChange={(event) => setInput(event.target.value)} placeholder="https://…/server/invite/…" /></label>
      <FormError error={error} />
      <button className="space-button primary" type="submit"><ArrowRight size={17} /> Einladung öffnen</button>
    </form>
  </SpaceDialog>;
}

export function DirectoryDialog({ demo, examples, onClose, enter, onJoin }: {
  demo: boolean; examples: SpaceSummary[]; onClose: () => void; enter: (id: string) => void; onJoin: () => void;
}) {
  const [term, setTerm] = useState('');
  const query = useDebounced(term);
  const resource = useSpaceResource<SpaceSummary[]>(demo ? null : `/spaces/discover?term=${encodeURIComponent(query)}`);
  const directory = demo ? examples.filter((s) => (s.name + ' ' + s.description).toLowerCase().includes(query.toLowerCase())) : resource.value ?? [];
  const { busy, error, run } = useOperation();
  return <SpaceDialog title="Server entdecken" onClose={onClose} wide>
    <div className="space-form">
      <label className="space-dialog-search"><Search size={18} /><input aria-label="Öffentliche Server suchen" value={term} onChange={(event) => setTerm(event.target.value)} placeholder="Öffentliche Server suchen" /></label>
      <div className="space-directory-list">
        {directory.map((space) => <article key={space.id}><SpaceMark space={space} size="large" /><div><h3>{space.name}</h3><p>{space.description}</p><small>{space.memberCount} Mitglieder</small></div>
          <button className="space-button secondary" disabled={busy} onClick={() => void run(async () => {
            if (!demo && !space.role) await api(`/spaces/${space.id}/join`, { method: 'POST' });
            enter(space.id);
          })}>{demo || space.role ? 'Öffnen' : 'Beitreten'} <ArrowRight size={15} /></button></article>)}
        {!directory.length && !resource.busy && !resource.error && <SpaceEmpty icon={<Compass size={23} />} title="Keine Server gefunden"><p>Probiere einen anderen Namen oder öffne eine Einladung.</p></SpaceEmpty>}
      </div>
      {resource.busy && <p className="space-loading">Server werden gesucht …</p>}
      <FormError error={resource.error || error} />
      <button className="space-link" onClick={onJoin}><Link2 size={16} /> Einladung eingeben</button>
    </div>
  </SpaceDialog>;
}

function useDebounced(value: string) {
  const [term, setTerm] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setTerm(value.trim()), 180);
    return () => clearTimeout(id);
  }, [value]);
  return term;
}

export function SearchDialog({ space, channel, demoMessages, demo, pins, onClose, open }: {
  space: Space; channel: Channel; demoMessages: Message[]; demo: boolean; pins: boolean; onClose: () => void; open: (message: Message) => void;
}) {
  const [term, setTerm] = useState('');
  const query = useDebounced(term);
  const path = pins ? `${channelApi(channel.id)}/messages?pinned=1` :
    query.length >= 2 ? `/spaces/${space.id}/search?term=${encodeURIComponent(query)}` : null;
  const results = useSpaceResource<MessagePage>(demo ? null : path);
  const visibleChannels = new Set(space.channels.map((ch) => ch.id));
  const messages = demo ? demoMessages.filter((m) => !m.deleted && (pins ? m.channelId === channel.id && !!m.pinnedAt :
    query.length >= 2 && visibleChannels.has(m.channelId) && m.body.toLowerCase().includes(query.toLowerCase()))) : results.value?.messages ?? [];

  return <SpaceDialog title={pins ? 'Angeheftete Nachrichten' : 'Server durchsuchen'} onClose={onClose} wide>
    <div className="space-form">
      {!pins && <label className="space-dialog-search"><Search size={18} /><input autoFocus aria-label="Nachrichten suchen" value={term} onChange={(event) => setTerm(event.target.value)} placeholder={`In ${space.name} suchen`} /></label>}
      {results.busy && <p className="space-loading">Nachrichten werden geladen …</p>}
      {messages.length > 0 && <div className="space-result-list">{messages.map((m) =>
        <button key={m.id} onClick={() => open(m)}><PersonAvatar person={{ name: m.author, avatar: m.avatar }} /><span>
          <strong>{m.author} <small>#{space.channels.find((ch) => ch.id === m.channelId)?.name}</small></strong><span>{m.body || m.attachment?.name}</span></span><ArrowRight size={16} /></button>)}</div>}
      {!messages.length && !results.error && !results.busy && <p className="space-dialog-hint">{pins ? 'In diesem Kanal ist noch nichts angeheftet.' :
        query.length < 2 ? 'Gib mindestens zwei Zeichen ein.' : 'Keine passenden Nachrichten gefunden.'}</p>}
      <FormError error={results.error ?? ''} />
    </div>
  </SpaceDialog>;
}

export function InboxDialog({ entries, onClose, read, open, demo, login, space }: {
  entries: Entry[]; onClose: () => void; read: (id?: string) => void; open: (entry: Entry) => void;
  demo: boolean; login: () => void; space?: Space;
}) {
  const [mentions, setMentions] = useState(false);
  const [push, setPush] = useState(false);
  const { busy, error, run } = useOperation();
  const visible = mentions ? entries.filter((entry) => entry.mentioned) : entries;
  const messages: Record<string, string> = { denied: 'Benachrichtigungen sind in den Browsereinstellungen blockiert.', unsupported: 'Dieses Gerät unterstützt Web-Push nicht.', not_configured: 'Web-Push ist auf diesem Server noch nicht eingerichtet.', error: 'Web-Push konnte gerade nicht aktiviert werden.' };

  return <SpaceDialog title="Posteingang" onClose={onClose} wide>
    <div className="space-form">
      <div className="space-inbox-bar">
        <div className="space-tabs"><button type="button" aria-pressed={!mentions} onClick={() => setMentions(false)}>Alle</button><button type="button" aria-pressed={mentions} onClick={() => setMentions(true)}>Erwähnungen</button></div>
        <button className="space-link" disabled={!entries.some((entry) => !entry.readAt)} onClick={() => read()}>Alle als gelesen</button>
      </div>
      {visible.length ? <div className="space-result-list inbox">{visible.map((entry) => <button key={entry.id} className={entry.readAt ? '' : 'unread'} onClick={() => open(entry)}>
        <span className="space-inbox-icon">{entry.mentioned ? '@' : <Hash size={17} />}</span>
        <span><strong>{entry.author} <small>{entry.spaceName} · #{entry.channelName}</small></strong><span>{entry.preview || 'Hat etwas geteilt'}</span></span><ArrowRight size={16} />
      </button>)}</div> : <SpaceEmpty title={mentions ? 'Keine Erwähnungen' : 'Dein Posteingang ist leer'} icon={<Bell size={24} />} />}
      {space && !demo && <label>Benachrichtigungen für {space.name}<select defaultValue={space.notifications}
        onChange={(event) => {
          const mode = event.target.value as NotificationMode;
          void run(() => api(`/spaces/${space.id}/notifications`, { method: 'PATCH', body: { mode } }));
        }}><option value="all">Alle Nachrichten</option><option value="mentions">Nur Erwähnungen und Antworten</option><option value="muted">Stummgeschaltet</option></select></label>}
      <div className="space-push-line">
        {push ? <Bell size={21} /> : <BellOff size={21} />}
        <div><strong>Gerätebenachrichtigungen</strong><small>Hinweise auch bei geschlossenem Tab</small></div>
        <button className="space-button secondary" disabled={busy || push} onClick={() => {
          if (demo) { login(); return; }
          void run(async () => {
            const result = await enablePush();
            if (result !== 'granted') throw new Error(messages[result]);
            setPush(true);
          });
        }}>{push ? 'Aktiviert' : 'Aktivieren'}</button>
      </div>
      <FormError error={error} />
    </div>
  </SpaceDialog>;
}

export function MemberDialog({ space, member, me, demo, onClose, direct, changed }: {
  space: Space; member: Member; me: string; demo: boolean; onClose: () => void; direct: () => void; changed: () => void;
}) {
  const [confirm, setConfirm] = useState<'kick' | 'ban' | 'owner' | null>(null);
  const { busy, error, run } = useOperation();
  const canManage = !demo && me !== member.id && rolePower[space.role] >= rolePower.moderator && rolePower[space.role] > rolePower[member.role];
  const choices = (Object.keys(roles) as Role[]).filter((role) => rolePower[role] < rolePower[space.role]);
  const path = `/spaces/${space.id}/members/${member.id}`;
  return <SpaceDialog title="Mitglied" onClose={onClose}>
    <div className="space-form">
      <div className="space-feature-line"><PersonAvatar person={member} status size={49} /><div><strong>{member.name}</strong><small>{member.username ? '@' + member.username + ' · ' : ''}{roles[member.role]}</small></div></div>
      {confirm ? <>
        <p>{confirm === 'owner' ? `Server an ${member.name} übertragen? Deine Rolle wird dabei Admin.` :
          confirm === 'ban' ? `${member.name} entfernen und weitere Beitritte sperren?` : `${member.name} vom Server entfernen?`}</p>
        <div className="space-form-footer"><button className="space-button secondary" onClick={() => setConfirm(null)}>Zurück</button>
          <button className="space-button destructive" disabled={busy} onClick={() => void run(async () => {
            if (confirm === 'owner') await api(path, { method: 'PATCH', body: { role: 'owner' } });
            else await api(path, { method: 'DELETE', query: { ban: confirm === 'ban' } });
            changed();
          })}>{confirm === 'owner' ? 'Übertragen' : confirm === 'ban' ? 'Sperren' : 'Entfernen'}</button></div>
      </> : <>
        {member.id !== me && <button className="space-button primary" disabled={busy} onClick={direct}>Direktnachricht <ArrowRight size={16} /></button>}
        {canManage && <>
          {rolePower[space.role] >= rolePower.admin && <label>Serverrolle<select value={member.role} onChange={(event) => {
            const role = event.target.value;
            void run(async () => { await api(path, { method: 'PATCH', body: { role } }); changed(); });
          }}>{choices.map((role) => <option key={role} value={role}>{roles[role]}</option>)}</select></label>}
          <div className="space-form-footer"><button className="space-link danger-text" onClick={() => setConfirm('kick')}>Entfernen</button>
            <button className="space-link danger-text" onClick={() => setConfirm('ban')}>Sperren</button>
            {space.role === 'owner' && <button className="space-link" onClick={() => setConfirm('owner')}>Server übertragen</button>}</div>
        </>}
      </>}
      <FormError error={error} />
    </div>
  </SpaceDialog>;
}

export function BansDialog({ space, onClose }: { space: Space; onClose: () => void }) {
  const { busy, error, run } = useOperation();
  return <SpaceDialog title="Sperrliste" onClose={onClose}><div className="space-form">
    {space.bans.length ? space.bans.map((ban) => <div key={ban.id} className="space-push-line"><Shield size={20} /><strong>{ban.name || 'Verda-Mitglied'}</strong>
      <button className="space-button secondary" disabled={busy} onClick={() => void run(() => api(`/spaces/${space.id}/bans/${ban.id}`, { method: 'DELETE' }))}>Entsperren</button></div>)
      : <p className="space-dialog-hint">Keine gesperrten Mitglieder.</p>}
    <FormError error={error} />
  </div></SpaceDialog>;
}

export function InviteLanding({ code, demo, login, enter, back }: { code: string; demo: boolean; login: () => void; enter: (id: string) => void; back: () => void }) {
  const invitation = useSpaceResource<SpaceSummary>(demo ? null : `/spaces/invites/${encodeURIComponent(code)}`);
  const { busy, error, run } = useOperation();
  return <div className="space-invite-landing">
    <article>
      {invitation.value ? <SpaceMark space={invitation.value} size="large" /> : <span className="space-empty-icon"><Link2 size={28} /></span>}
      <h1>{invitation.value?.name ?? 'Server-Einladung'}</h1>
      {demo ? <p>Melde dich bei Verda an, um die Einladung anzunehmen.</p> : invitation.value ? <p>{invitation.value.description || `${invitation.value.memberCount} Mitglieder`}</p> : invitation.busy ? <p>Einladung wird geladen …</p> : null}
      <FormError error={invitation.error || error} />
      {demo ? <button className="space-button primary" onClick={login}>Anmelden <ArrowRight size={17} /></button> : invitation.value && <button className="space-button primary" disabled={busy} onClick={() => void run(async () => {
        const result = await api<{ id: string }>(`/spaces/invites/${code}`, { method: 'POST' }); enter(result.id);
      })}>Server beitreten <UserPlus size={17} /></button>}
      <button className="space-link" onClick={back}>Zurück zur Serverübersicht</button>
    </article>
  </div>;
}
