/** Landing pages for links: group/community invites, channels, personal contact QR codes and call links. */
import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { BadgeCheck, Megaphone, MessageSquare, Phone, UserPlus, Users, Video } from 'lucide-react';
import { api, errorText } from '../../lib/api';
import { refreshChats } from '../../lib/session';
import { emit } from '../../lib/bus';
import { toast, useChats } from '../../lib/store';
import { profileName } from '../../lib/format';
import { openDirectChat } from '../../lib/chatActions';
import { joinCallLink, useCall, type CallInfo } from '../../lib/call';
import { Avatar, EmptyState, Spinner } from '../../components/ui';
import { AddContactModal } from './NewChat';
import { followerText, type Channel } from '../status/StatusTab';
import type { PublicProfile } from '../../lib/types';

type Kind = 'group' | 'community' | 'channel-invite' | 'channel' | 'contact' | 'call';

function Card({ children }: { children: React.ReactNode }) {
  return (
    <div className="center" style={{ flex: 1, padding: 20, overflow: 'auto' }}>
      <div className="card col" style={{ width: 'min(440px, 100%)', alignItems: 'center', textAlign: 'center', gap: 10, padding: 28 }}>
        {children}
      </div>
    </div>
  );
}

export default function JoinPage({ kind }: { kind: Kind }) {
  const { code = '' } = useParams();
  const nav = useNavigate();
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [addContact, setAddContact] = useState(false);
  const callPhase = useCall((s) => s.phase);

  useEffect(() => {
    setData(null);
    setError('');
    const path =
      kind === 'group'
        ? `/invite/${encodeURIComponent(code)}`
        : kind === 'community'
          ? `/community-invite/${encodeURIComponent(code)}`
          : kind === 'channel-invite'
            ? `/channels/${encodeURIComponent(`i:${code}`)}`
            : kind === 'channel'
              ? `/channels/${encodeURIComponent(code)}`
              : kind === 'contact'
                ? `/users/by-token/${encodeURIComponent(code)}`
                : `/calls/link/${encodeURIComponent(code)}`;
    api(path).then(setData, (e) => setError(errorText(e)));
  }, [kind, code]);

  if (error)
    return (
      <Card>
        <EmptyState title="Link ungültig" text={error} action={<button className="btn" onClick={() => nav('/')}>Zu den Chats</button>} />
      </Card>
    );
  if (!data)
    return (
      <div className="center" style={{ flex: 1 }}>
        <Spinner />
      </div>
    );

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  if (kind === 'group') {
    const g = data as { chatId: string; name: string; description: string | null; avatarUrl: string | null; memberCount: number; requiresApproval: boolean; isMember: boolean };
    return (
      <Card>
        <Avatar name={g.name} url={g.avatarUrl} id={g.chatId} size={96} />
        <h2 style={{ margin: '6px 0 0' }}>{g.name}</h2>
        <div className="muted small">Gruppe · {g.memberCount} Mitglieder</div>
        {g.description && <p style={{ whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>{g.description}</p>}
        {g.isMember ? (
          <button className="btn block" onClick={() => nav(`/chats/${g.chatId}`)}>
            <MessageSquare size={18} /> Gruppe öffnen
          </button>
        ) : (
          <button
            className="btn block"
            disabled={busy}
            onClick={() =>
              run(async () => {
                const r = await api<{ status: string }>(`/invite/${encodeURIComponent(code)}/join`, { method: 'POST', body: {} });
                if (r.status === 'joined') {
                  await refreshChats();
                  nav(`/chats/${g.chatId}`);
                } else {
                  toast('Beitrittsanfrage gesendet. Ein Admin muss sie bestätigen.', 'success');
                  setData({ ...g, requested: true });
                }
              })
            }
          >
            <Users size={18} /> {g.requiresApproval ? (data.requested ? 'Anfrage gesendet' : 'Beitritt anfragen') : 'Gruppe beitreten'}
          </button>
        )}
        <p className="tiny muted">Nachrichten in Gruppen sind Ende-zu-Ende-verschlüsselt. Andere Mitglieder sehen deinen Namen und dein Profilbild entsprechend deiner Datenschutzeinstellungen.</p>
      </Card>
    );
  }

  if (kind === 'community') {
    const c = data as { communityId: string; name: string; description: string; avatarUrl: string | null; memberCount: number; groupCount: number; isMember: boolean };
    return (
      <Card>
        <Avatar name={c.name} url={c.avatarUrl} id={c.communityId} size={96} />
        <h2 style={{ margin: '6px 0 0' }}>{c.name}</h2>
        <div className="muted small">
          Community · {c.memberCount} Mitglieder · {c.groupCount} Gruppen
        </div>
        {c.description && <p style={{ whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>{c.description}</p>}
        <button
          className="btn block"
          disabled={busy}
          onClick={() =>
            run(async () => {
              if (!c.isMember) await api(`/community-invite/${encodeURIComponent(code)}/join`, { method: 'POST', body: {} });
              await refreshChats().catch(() => {});
              emit('communities:changed');
              nav(`/communities/${c.communityId}`);
            })
          }
        >
          <Users size={18} /> {c.isMember ? 'Community öffnen' : 'Community beitreten'}
        </button>
        <p className="tiny muted">Du trittst der Ankündigungsgruppe bei. Weiteren Gruppen der Community kannst du anschließend selbst beitreten.</p>
      </Card>
    );
  }

  if (kind === 'channel' || kind === 'channel-invite') {
    const ch = data as Channel;
    return (
      <Card>
        <Avatar name={ch.name} url={ch.avatarUrl} id={ch.id} size={96} />
        <h2 style={{ margin: '6px 0 0' }}>
          {ch.name} {ch.verified && <BadgeCheck size={18} color="var(--brand)" style={{ verticalAlign: -3 }} />}
        </h2>
        <div className="muted small">Kanal · {followerText(ch.followerCount)}</div>
        {ch.description && <p style={{ whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>{ch.description}</p>}
        <button
          className="btn block"
          disabled={busy}
          onClick={() =>
            run(async () => {
              if (!ch.following && !ch.role) await api(`/channels/${ch.id}/follow`, { method: 'POST', body: {} });
              emit('channels:changed');
              nav(`/channels/${ch.id}`);
            })
          }
        >
          <Megaphone size={18} /> {ch.following || ch.role ? 'Kanal öffnen' : 'Abonnieren'}
        </button>
        <p className="tiny muted">Kanäle sind nicht Ende-zu-Ende-verschlüsselt. Kanal-Admins sehen nicht, wer abonniert hat.</p>
      </Card>
    );
  }

  if (kind === 'contact') {
    const p = data as PublicProfile & { phone: string };
    const name = profileName(p);
    return (
      <Card>
        <Avatar name={name} url={p.avatarUrl} id={p.id} size={96} />
        <h2 style={{ margin: '6px 0 0' }}>
          {name} {p.verified && <BadgeCheck size={18} color="var(--brand)" style={{ verticalAlign: -3 }} />}
        </h2>
        <div className="muted small">{p.phone}</div>
        {p.about && <p className="muted">{p.about}</p>}
        <div className="row" style={{ gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
          <button
            className="btn"
            disabled={busy}
            onClick={() =>
              run(async () => {
                useChats.getState().setProfiles([p]);
                const id = await openDirectChat(p.id);
                if (id) nav(`/chats/${id}`);
              })
            }
          >
            <MessageSquare size={18} /> Nachricht
          </button>
          {!p.isContact && (
            <button className="btn secondary" onClick={() => setAddContact(true)}>
              <UserPlus size={18} /> Als Kontakt speichern
            </button>
          )}
        </div>
        {addContact && (
          <AddContactModal
            initialPhone={p.phone}
            initialName={p.displayName ?? ''}
            onClose={() => setAddContact(false)}
            onDone={() => {
              setAddContact(false);
              setData({ ...p, isContact: true });
            }}
          />
        )}
      </Card>
    );
  }

  // call link
  const c = data as { call: CallInfo; host: string | null };
  return (
    <Card>
      <div className="avatar" style={{ width: 96, height: 96, background: 'var(--brand)', color: '#fff' }}>
        {c.call.media === 'video' ? <Video size={40} /> : <Phone size={40} />}
      </div>
      <h2 style={{ margin: '6px 0 0' }}>{c.host ? `Anruf von ${c.host}` : 'Verda-Anruf'}</h2>
      <div className="muted small">{c.call.media === 'video' ? 'Videoanruf' : 'Sprachanruf'} · Ende-zu-Ende-verschlüsselt</div>
      <div className="row" style={{ gap: 8 }}>
        <button className="btn secondary" disabled={busy || callPhase !== 'idle'} onClick={() => run(async () => void (await joinCallLink(code, false)))}>
          <Phone size={18} /> Nur Audio
        </button>
        <button className="btn" disabled={busy || callPhase !== 'idle'} onClick={() => run(async () => void (await joinCallLink(code, true)))}>
          <Video size={18} /> Beitreten
        </button>
      </div>
    </Card>
  );
}
