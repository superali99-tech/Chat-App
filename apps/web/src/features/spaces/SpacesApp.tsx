import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowRight, Bell, ChevronDown, ChevronRight, Compass, Headphones, Leaf, Link2, Menu, MessageCircle,
  PanelRight, Pin, Plus, Search, Settings, Shield, UserPlus, Users, Volume2, X,
} from 'lucide-react';
import { api, errorText } from '../../lib/api';
import { on } from '../../lib/bus';
import { hangup, joinExisting, useCall, type CallInfo } from '../../lib/call';
import { request, send } from '../../lib/socket';
import { toast, useApp } from '../../lib/store';
import { CallLayer } from '../calls/CallLayer';
import { ErrorBoundary } from '../../components/ErrorBoundary';
import { Conversation } from './Conversation';
import {
  BansDialog, ChannelForm, DirectoryDialog, InboxDialog, InviteDialog, InviteLanding, JoinDialog, MemberDialog, SearchDialog, ServerForm,
} from './SpaceDialogs';
import { demoMe, demoSpaces, initialDemoInbox, initialDemoMessages } from './demo';
import {
  channelApi, messagePath, rolePower, roles, spacePath, useSpaceResource, type Channel, type Entry, type Member, type Message, type Space,
  type SpaceSummary,
} from './model';
import { ChannelIcon, IconButton, PersonAvatar, SpaceEmpty, SpaceMark } from './SpaceUI';
import '../../styles/spaces.css';

type Modal = 'new' | 'settings' | 'channel' | 'edit-channel' | 'discover' | 'invite' | 'join' | 'inbox' | 'pins' | 'search' | 'bans';

function Hero({ space, demo, action, browse }: { space?: Space; demo: boolean; action: () => void; browse: () => void }) {
  return <section className="space-hero">
    <div className="space-hero-content">
      <span className="space-hero-label"><span /> {space ? 'Willkommen im Server' : 'Dein Bereich auf Verda'}</span>
      <h1>{space ? space.name : 'Deine Server'}</h1>
      <p>{space?.description || (space ? 'Schön, dass du hier bist.' : 'Gründe eine Community oder entdecke öffentliche Server.')}</p>
      {demo ? <button className="space-button primary" onClick={browse}><Compass size={17} /> Server entdecken <ArrowRight size={16} /></button> :
        <button className="space-button primary" onClick={action}>{space ? <UserPlus size={17} /> : <Plus size={17} />}{space ? 'Mitglieder einladen' : 'Server erstellen'}</button>}
    </div>
  </section>;
}

function MemberPanel({ space, close, member, invite }: { space: Space; close: () => void; member: (person: Member) => void; invite: () => void }) {
  const online = space.members.filter((person) => person.online);
  const offline = space.members.filter((person) => !person.online);
  return <aside className="space-members" aria-label="Mitglieder">
    <div className="space-members-header"><div><Users size={17} /><h2>Mitglieder</h2><span>{space.memberCount}</span></div>
      <IconButton label="Mitgliederliste schließen" className="space-members-close" onClick={close}><X size={18} /></IconButton></div>
    <div className="space-members-list">
      {[['Online', online], ['Offline', offline]].map(([label, group]) => {
        const people = group as Member[];
        if (!people.length) return null;
        return <section key={String(label)} className="space-member-group"><h3>{String(label)} <span>· {people.length}</span></h3>
          {people.map((person) => <button key={person.id} className={`space-member${person.online ? '' : ' offline'}`} onClick={() => member(person)}>
            <PersonAvatar person={person} status /><span><strong>{person.name}</strong><small>{person.role !== 'member' ? roles[person.role] : person.username ? '@' + person.username : roles.member}</small></span>
            {person.role === 'owner' && <Shield size={14} className="space-member-owner" />}
          </button>)}</section>;
      })}
    </div>
    <button className="space-member-invite" onClick={invite}><UserPlus size={17} /> Mitglieder einladen</button>
  </aside>;
}

function VoiceRoom({ channel, space, demo, login }: { channel: Channel; space: Space; demo: boolean; login: () => void }) {
  const activeChannel = useCall((s) => s.call?.spaceChannelId);
  const [busy, setBusy] = useState(false);
  const people = space.members.filter((member) => channel.voice.includes(member.id));
  const joined = activeChannel === channel.id;
  async function connect() {
    if (demo) { login(); return; }
    if (joined) { useCall.setState({ minimized: false }); return; }
    setBusy(true);
    try {
      const call = await api<CallInfo>(`${channelApi(channel.id)}/voice`, { method: 'POST' });
      if (await joinExisting(call, { video: false, title: channel.name })) useCall.setState({ minimized: true });
    } catch (error) { toast(errorText(error), 'error'); }
    finally { setBusy(false); }
  }
  return <div className="space-voice-view">
    <div className="space-voice-card">
      <span className="space-empty-icon"><Volume2 size={29} /></span>
      <h1>{channel.name}</h1>
      <p>{channel.topic || 'Sprachraum für Audio, Video und Bildschirmfreigabe.'}</p>
      <div className="space-voice-people">{people.map((person) => <span key={person.id} title={person.name}><PersonAvatar person={person} status size={42} /></span>)}</div>
      <p className="space-dialog-hint">{people.length ? `${people.length} im Sprachkanal` : 'Der Sprachkanal ist frei.'}</p>
      <button className="space-button primary" disabled={busy} onClick={() => void connect()}><Headphones size={18} /> {busy ? 'Verbinden …' : joined ? 'Sprachraum öffnen' : 'Sprachkanal beitreten'}</button>
      {joined && <button className="space-link danger-text" onClick={() => void hangup()}>Verlassen</button>}
    </div>
  </div>;
}

export default function SpacesApp({ demo }: { demo: boolean }) {
  const { spaceId: routeSpace, channelId: routeChannel, code } = useParams();
  const loc = useLocation();
  const nav = useNavigate();
  const me = useApp((s) => s.me);
  const connected = useApp((s) => s.connected);
  const meId = demo ? demoMe.id : me?.id ?? '';
  const params = new URLSearchParams(loc.search);
  const target = params.get('message') ?? undefined;
  const thread = params.get('thread') ?? undefined;
  const [modal, setModal] = useState<Modal | null>(null);
  const [member, setMember] = useState<Member | null>(null);
  const [sidebar, setSidebar] = useState(false);
  const [membersShown, setMembersShown] = useState(() => window.matchMedia('(min-width: 1120px)').matches);
  const [spaceMenu, setSpaceMenu] = useState(false);
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const [demoMessages, setDemoMessages] = useState(initialDemoMessages);
  const [demoInbox, setDemoInbox] = useState(initialDemoInbox);
  const [seen, setSeen] = useState<string[]>([]);

  const spacesData = useSpaceResource<SpaceSummary[]>(demo ? null : '/spaces');
  const spaces = demo ? demoSpaces : spacesData.value ?? [];
  const spaceId = routeSpace || spaces[0]?.id;
  const detail = useSpaceResource<Space>(!demo && spaceId ? `/spaces/${spaceId}` : null);
  const space = demo ? demoSpaces.find((s) => s.id === spaceId) : detail.value;
  const defaultChannel = space?.channels.find((ch) => ch.id === 'general' || ch.name === 'allgemein')
    ?? space?.channels.find((ch) => ch.kind !== 'voice') ?? space?.channels[0];
  const channel = space?.channels.find((ch) => ch.id === routeChannel) ?? defaultChannel;
  const inboxData = useSpaceResource<{ entries: Entry[] }>(demo ? null : '/space-inbox');
  const entries = demo ? demoInbox : inboxData.value?.entries ?? [];
  const unread = entries.filter((entry) => !entry.readAt).length;
  const canAdmin = !!space && rolePower[space.role] >= rolePower.admin && !demo;
  const canModerate = !!space && rolePower[space.role] >= rolePower.moderator && !demo;
  const person = demo || !me ? demoMe : { name: me.displayName || 'Verda', avatar: me.avatarThumbUrl ?? me.avatarUrl ?? null, online: connected };
  const joinedVoice = useCall((s) => s.call?.spaceChannelId);
  const groups = useMemo(() => {
    const categories = new Map<string, Channel[]>();
    for (const ch of space?.channels ?? []) {
      if (!categories.has(ch.category)) categories.set(ch.category, []);
      categories.get(ch.category)!.push(ch);
    }
    return [...categories];
  }, [space?.channels]);

  useEffect(() => {
    if (demo) return;
    const subs = [
      on('ws:space:update', ({ spaceId: changed }: { spaceId: string }) => {
        spacesData.refresh();
        if (spaceId === changed) detail.refresh();
        inboxData.refresh();
      }),
      on('ws:space:activity', ({ spaceId: changed }: { spaceId: string }) => {
        spacesData.refresh();
        if (spaceId === changed) detail.refresh();
        inboxData.refresh();
      }),
      on('ws:space:read', () => { spacesData.refresh(); detail.refresh(); }),
      on('ws:space:notification', inboxData.refresh),
      on('ws:space:inbox', inboxData.refresh),
      on('ws:space:voice', ({ channelId, userIds }: { channelId: string; userIds: string[] }) => detail.update((data) => ({
        ...data, channels: data.channels.map((ch) => ch.id === channelId ? { ...ch, voice: userIds } : ch),
      }))),
      on('ws:connect', () => { spacesData.refresh(); detail.refresh(); inboxData.refresh(); }),
      on('ws:presence', ({ userId, online }: { userId: string; online: boolean }) => detail.update((data) => ({
        ...data, members: data.members.map((person) => person.id === userId ? { ...person, online } : person),
      }))),
    ];
    return () => subs.forEach((unsubscribe) => unsubscribe());
  }, [demo, spaceId, detail.refresh, detail.update, spacesData.refresh, inboxData.refresh]);

  const presenceKey = !demo && connected ? space?.members.map((person) => person.id).join(',') : '';
  useEffect(() => {
    if (!presenceKey) return;
    const ids = presenceKey.split(',');
    let stopped = false;
    for (let i = 0; i < ids.length; i += 200) {
      void request<{ presence: { userId: string; online: boolean | null }[] }>('presence:sub', { userIds: ids.slice(i, i + 200) }).then(({ presence }) => {
        if (stopped) return;
        const online = new Map(presence.map((p) => [p.userId, p.online]));
        detail.update((current) => ({ ...current, members: current.members.map((person) => online.has(person.id) ? { ...person, online: !!online.get(person.id) } : person) }));
      }).catch(() => {});
    }
    return () => { stopped = true; send('presence:unsub', { userIds: ids }); };
  }, [presenceKey, detail.update]);

  useEffect(() => {
    if (!spaceMenu) return;
    const dismiss = (event: PointerEvent) => { if (!(event.target as HTMLElement).closest('.space-server-heading')) setSpaceMenu(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setSpaceMenu(false); };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', dismiss); document.removeEventListener('keydown', escape); };
  }, [spaceMenu]);

  useEffect(() => {
    const search = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && space && channel && !code) {
        event.preventDefault();
        setModal('search');
      }
    };
    document.addEventListener('keydown', search);
    return () => document.removeEventListener('keydown', search);
  }, [space?.id, channel?.id, code]);

  const login = (next = '/server') => nav(`/login?next=${encodeURIComponent(next)}`);
  const exitModal = () => { setModal(null); setMember(null); };
  const open = (value: Modal) => { setSpaceMenu(false); setModal(value); };
  const accountPage = (path: string) => demo ? login(path) : nav(path);
  const create = () => demo ? login() : open('new');
  const changeSpace = (id: string, channelId?: string) => {
    exitModal(); setSidebar(false); setSpaceMenu(false); if (id !== spaceId) setCollapsed([]);
    nav(spacePath(id, channelId));
  };
  const changeChannel = (ch: Channel) => {
    if (demo) setSeen((values) => [...new Set([...values, ch.id])]);
    if (space) changeSpace(space.id, ch.id);
  };
  const namedChannel = (name: string) => {
    const matched = space?.channels.find((ch) => ch.name.toLowerCase() === name.toLowerCase());
    if (matched) changeChannel(matched);
    else toast('Dieser Kanal ist hier nicht verfügbar.');
  };
  const jump = (message: Message) => {
    if (!space) return;
    exitModal(); nav(messagePath(space.id, message));
  };
  const openThread = (id?: string) => {
    if (!space || !channel) return;
    nav(`${spacePath(space.id, channel.id)}${id ? '?thread=' + encodeURIComponent(id) : ''}`);
  };
  function readInbox(id?: string) {
    if (demo) setDemoInbox((items) => items.map((item) => (!id || item.id === id) ? { ...item, readAt: new Date().toISOString() } : item));
    else void api('/space-inbox/read', { body: { id } }).then(inboxData.refresh).catch((error) => toast(errorText(error), 'error'));
  }
  function openNotice(entry: Entry) {
    readInbox(entry.id);
    exitModal();
    nav(messagePath(entry.spaceId, { id: entry.messageId, channelId: entry.channelId, parentId: entry.threadId }));
  }
  async function direct(person: Member) {
    if (demo) { login('/chats'); return; }
    try {
      const chat = await api<{ id: string }>('/chats/direct', { body: { userId: person.id } });
      nav(`/chats/${chat.id}`);
    } catch (error) { toast(errorText(error), 'error'); }
  }

  if (code) return <div className="space-app invite-page"><InviteLanding code={code} demo={demo} login={() => login(loc.pathname)}
    enter={(id) => changeSpace(id)} back={() => nav('/server')} /></div>;

  const sideVisible = !!space && (!!thread && !!channel && channel.kind !== 'voice' || membersShown);
  const hero = !!space && channel?.id === defaultChannel?.id ? <Hero space={space} demo={demo} action={() => open('invite')} browse={() => open('discover')} /> : undefined;
  const activeMember = space?.members.find((person) => person.id === member?.id) ?? member;

  return <div className={`space-app${sideVisible ? ' with-members' : ''}${sidebar ? ' sidebar-open' : ''}${thread ? ' thread-open' : ''}`}>
    <nav className="space-rail" aria-label="Server und Apps">
      <button className="space-brand-mark" aria-label="Verda Start" title="Verda" onClick={() => { exitModal(); nav('/server'); }}>
        <Leaf size={24} strokeWidth={2.2} />
      </button>
      <IconButton label="Direktnachrichten" className="space-rail-button" onClick={() => accountPage('/chats')}><MessageCircle size={21} /></IconButton>
      <div className="space-rail-divider" />
      <div className="space-rail-servers">
        {spaces.map((item) => <button key={item.id} className={`space-rail-server${item.id === space?.id ? ' active' : ''}`} title={item.name} aria-label={item.name}
          aria-current={item.id === space?.id ? 'page' : undefined} onClick={() => changeSpace(item.id)}><SpaceMark space={item} />
          {!!item.unread && <i className="space-rail-dot" />}</button>)}
      </div>
      <IconButton label="Server erstellen" className="space-rail-button space-rail-add" onClick={create}><Plus size={22} /></IconButton>
      <IconButton label="Server entdecken" className="space-rail-button space-rail-explore" onClick={() => open('discover')}><Compass size={22} /></IconButton>
      <div className="space-rail-spacer" />
      <IconButton label="Einstellungen" className="space-rail-button" onClick={() => accountPage('/settings')}><Settings size={20} /></IconButton>
    </nav>

    <aside className="space-sidebar" aria-label="Kanalnavigation">
      <div className="space-server-heading">
        <button className="space-server-toggle" onClick={() => setSpaceMenu(!spaceMenu)} aria-expanded={spaceMenu}>
          {space && <SpaceMark space={space} size="small" />}
          <span><strong>{space?.name ?? 'Verda'}</strong><small>{space ? `${space.memberCount} Mitglieder` : 'Serverübersicht'}</small></span>
          <ChevronDown size={16} />
        </button>
        {spaceMenu && <div className="space-server-menu">
          <button onClick={create}><Plus size={17} /> Server erstellen</button>
          <button onClick={() => open('join')}><Link2 size={17} /> Server beitreten</button>
          {space && <button onClick={() => open('invite')}><UserPlus size={17} /> Einladung teilen</button>}
          {space && !demo && <button onClick={() => open('settings')}><Settings size={17} /> Servereinstellungen</button>}
          {canModerate && <button onClick={() => open('bans')}><Shield size={17} /> Sperrliste</button>}
          <button onClick={() => accountPage('/communities')}><Users size={17} /> Gruppen-Communitys</button>
        </div>}
      </div>

      <div className="space-side-scroll">
        <div className="space-channel-heading"><span>Kanäle</span>{canAdmin && <IconButton label="Kanal erstellen" onClick={() => open('channel')}><Plus size={17} /></IconButton>}</div>
        {groups.map(([category, channels]) => {
          const closed = collapsed.includes(category);
          return <section className="space-channel-group" key={category}>
            <button type="button" className="space-category" onClick={() => setCollapsed((values) => closed ? values.filter((value) => value !== category) : [...values, category])} aria-expanded={!closed}>
              {closed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}{category}</button>
            {!closed && channels.map((ch) => {
              const isSelected = ch.id === channel?.id;
              const isUnread = ch.unread && !isSelected && (!demo || !seen.includes(ch.id));
              const voicePeople = space?.members.filter((person) => ch.voice.includes(person.id)) ?? [];
              return <div className={`space-channel-row${isSelected ? ' active' : ''}${isUnread ? ' unread' : ''}`} key={ch.id}>
                <button type="button" className="space-channel" onClick={() => changeChannel(ch)} aria-current={isSelected ? 'page' : undefined}>
                  <ChannelIcon channel={ch} /><span>{ch.name}</span>
                  {isUnread && <i aria-label="Ungelesen" />}
                  {ch.kind === 'voice' && (voicePeople.length > 0 || joinedVoice === ch.id) && <span className="space-voice-count">{voicePeople.length || 1}</span>}
                </button>
                {canAdmin && <IconButton label={`Kanal ${ch.name} bearbeiten`} className="space-channel-edit" onClick={() => { changeChannel(ch); setModal('edit-channel'); }}><Settings size={14} /></IconButton>}
                {voicePeople.length > 0 && <div className="space-voice-roster">{voicePeople.slice(0, 3).map((person) => <button key={person.id} onClick={() => setMember(person)}><PersonAvatar person={person} size={19} />{person.name.split(' ')[0]}</button>)}</div>}
              </div>;
            })}
          </section>;
        })}
        {!groups.length && <div className="space-side-empty">
          <button className="space-button secondary" onClick={create}><Plus size={16} /> {space ? 'Server erstellen' : 'Neuer Server'}</button>
          <button className="space-link" onClick={() => open('join')}><Link2 size={16} /> Einladung eingeben</button>
        </div>}
      </div>
      {space && <button className="space-sidebar-invite" onClick={() => open('invite')}><span><UserPlus size={16} /></span><span>Einladung teilen</span><ArrowRight size={15} /></button>}
      <div className="space-profile">
        <PersonAvatar person={person} status size={36} />
        <div><strong>{demo ? 'Gastmodus' : person.name}</strong><small>{demo ? 'Demo-Server' : connected ? 'Online' : 'Verbindung wird aufgebaut'}</small></div>
        {demo ? <button className="space-signin" onClick={() => login()}>Anmelden</button> : <IconButton label="Profil" onClick={() => nav('/settings/profile')}><Settings size={18} /></IconButton>}
      </div>
    </aside>
    {sidebar && <button className="space-sidebar-scrim" aria-label="Navigation schließen" onClick={() => setSidebar(false)} />}

    <header className="space-top">
      <IconButton label="Kanalnavigation öffnen" className="space-hamburger" onClick={() => setSidebar(!sidebar)}><Menu size={22} /></IconButton>
      <div className="space-channel-title">
        <span className="space-channel-title-icon">{channel ? <ChannelIcon channel={channel} size={21} /> : <Leaf size={21} />}</span>
        <div><strong>{channel?.name ?? 'Verda'}</strong>{channel?.topic && <small>{channel.topic}</small>}</div>
      </div>
      <div className="space-top-tools">
        {space && channel && <button className="space-search-button" onClick={() => open('search')} title="Suchen (Strg+K)" aria-label="Suchen"><Search size={16} /><span>Suchen</span><kbd>Strg K</kbd></button>}
        <IconButton label={unread ? `Posteingang, ${unread} ungelesen` : 'Posteingang'} className="space-inbox-button" onClick={() => open('inbox')}>
          <Bell size={20} />{unread > 0 && <span>{unread > 99 ? '99+' : unread}</span>}
        </IconButton>
        {channel && channel.kind !== 'voice' && <IconButton label="Angeheftete Nachrichten" className="space-top-pin" onClick={() => open('pins')}><Pin size={19} /></IconButton>}
        {space && <IconButton label="Mitgliederliste" className={membersShown ? 'is-active space-top-members' : 'space-top-members'} aria-pressed={membersShown} onClick={() => {
          if (thread) { openThread(); setMembersShown(true); } else setMembersShown(!membersShown);
        }}><PanelRight size={20} /></IconButton>}
      </div>
    </header>

    <main className="space-main" aria-label="Kanal">
      {space && channel ? channel.kind === 'voice' ? <VoiceRoom key={channel.id} space={space} channel={channel} demo={demo} login={() => login()} /> :
        <Conversation key={channel.id} channel={channel} space={space} myId={meId} demo={demo} demoMessages={demoMessages} setDemoMessages={setDemoMessages}
          hero={hero} onThread={openThread} onJump={jump} onChannel={namedChannel} target={thread ? undefined : target} active={!thread} /> :
        <div className="space-main-empty">
          {!space && !detail.busy && !spacesData.busy && <Hero action={create} browse={() => open('discover')} demo={false} />}
          {spacesData.busy || detail.busy ? <p className="space-loading" role="status">Server werden geladen …</p> : (detail.error || spacesData.error) ?
            <SpaceEmpty icon={<Shield size={25} />} title="Server nicht verfügbar"><p>{detail.error || spacesData.error}</p><button className="space-button secondary" onClick={() => {
              spacesData.refresh(); detail.refresh(); if (routeSpace) nav('/server');
            }}>Zur Übersicht</button></SpaceEmpty> :
            <SpaceEmpty icon={space ? <MessageCircle size={26} /> : <Compass size={26} />} title={space ? 'Hier gibt es noch keine Kanäle' : 'Finde deinen nächsten Server'}>
              {canAdmin ? <button className="space-button secondary" onClick={() => open('channel')}><Plus size={17} /> Kanal erstellen</button> :
                <div className="space-empty-actions"><button className="space-button secondary" onClick={() => open('discover')}><Compass size={17} /> Server entdecken</button>
                  <button className="space-link" onClick={() => open('join')}><Link2 size={17} /> Einladung eingeben</button></div>}
            </SpaceEmpty>}
        </div>}
    </main>

    {sideVisible && space && (thread && channel && channel.kind !== 'voice' ? <aside className="space-thread-panel" aria-label="Thread">
      <div className="space-members-header"><div><MessageCircle size={17} /><h2>Thread</h2></div><IconButton label="Thread schließen" onClick={() => openThread()}><X size={20} /></IconButton></div>
      <Conversation key={`${channel.id}:${thread}`} channel={channel} space={space} myId={meId} demo={demo} demoMessages={demoMessages} setDemoMessages={setDemoMessages}
        parent={thread} target={target} onThread={openThread} onJump={jump} onChannel={namedChannel} active />
    </aside> : <MemberPanel space={space} close={() => setMembersShown(false)} member={setMember} invite={() => open('invite')} />)}

    {modal === 'new' && <ServerForm me={meId} onClose={exitModal} saved={(id, ch) => { spacesData.refresh(); changeSpace(id, ch); }} removed={exitModal} />}
    {modal === 'settings' && space && <ServerForm space={space} me={meId} onClose={exitModal} saved={() => { detail.refresh(); exitModal(); }}
      removed={() => { spacesData.refresh(); exitModal(); nav('/server'); }} />}
    {(modal === 'channel' || modal === 'edit-channel') && space && <ChannelForm space={space} channel={modal === 'edit-channel' ? channel : undefined}
      onClose={exitModal} saved={(id) => { detail.refresh(); changeSpace(space.id, id); }} />}
    {modal === 'discover' && <DirectoryDialog demo={demo} examples={demoSpaces} onClose={exitModal} enter={(id) => { spacesData.refresh(); changeSpace(id); }} onJoin={() => open('join')} />}
    {modal === 'invite' && space && <InviteDialog space={space} onClose={exitModal} onJoin={() => open('join')} demo={demo} login={() => login()} />}
    {modal === 'join' && <JoinDialog onClose={exitModal} navigateInvite={(code) => { exitModal(); nav(`/server/invite/${code}`); }} />}
    {modal === 'inbox' && <InboxDialog entries={entries} read={readInbox} open={openNotice} onClose={exitModal} demo={demo} login={() => login()} space={space} />}
    {(modal === 'search' || modal === 'pins') && space && channel && <SearchDialog space={space} channel={channel} demo={demo} demoMessages={demoMessages} pins={modal === 'pins'} onClose={exitModal} open={jump} />}
    {modal === 'bans' && space && <BansDialog space={space} onClose={exitModal} />}
    {activeMember && space && <MemberDialog space={space} member={activeMember} me={meId} demo={demo} onClose={exitModal} direct={() => void direct(activeMember)}
      changed={() => { detail.refresh(); exitModal(); }} />}
    {!demo && <ErrorBoundary variant="overlay"><CallLayer /></ErrorBoundary>}
  </div>;
}
