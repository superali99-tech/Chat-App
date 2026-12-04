import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { MessageCircle, Phone, UserPlus, Users, Video, Link2 } from 'lucide-react';
import { api, errorText } from '../../lib/api';
import { openDirectChat } from '../../lib/chatActions';
import { profileName } from '../../lib/format';
import { toast, useChats } from '../../lib/store';
import type { ChatSummary, PublicProfile } from '../../lib/types';
import { Avatar, Spinner } from '../../components/ui';
import { AddContactModal } from './NewChat';
import { joinLinkCall } from '../calls/CallsTab';
import { startCall } from '../../lib/call';

type Kind = 'group' | 'community' | 'channel-invite' | 'channel' | 'contact' | 'call';

interface Preview {
  id: string;
  name: string;
  description?: string | null;
  avatarUrl?: string | null;
  sub: string;
  isMember?: boolean;
  requiresApproval?: boolean;
  profile?: PublicProfile & { phone: string | null };
  media?: 'audio' | 'video';
}

async function loadPreview(kind: Kind, code: string): Promise<Preview> {
  const c = encodeURIComponent(code);
  if (kind === 'group') {
    const r = await api(`/invite/${c}`);
    return { id: r.chatId, name: r.name, description: r.description, avatarUrl: r.avatarUrl, sub: `Gruppe · ${r.memberCount} Mitglieder`, isMember: r.isMember, requiresApproval: r.requiresApproval };
  }
  if (kind === 'community') {
    const r = await api(`/community-invite/${c}`);
    return { id: r.communityId, name: r.name, description: r.description, avatarUrl: r.avatarUrl, sub: `Community · ${r.memberCount} Mitglieder · ${r.groupCount} Gruppen`, isMember: r.isMember };
  }
  if (kind === 'contact') {
    const p = await api<PublicProfile & { phone: string | null }>(`/users/by-token/${c}`);
    useChats.getState().setProfiles([p]);
    return { id: p.id, name: profileName(p), description: p.about, avatarUrl: p.avatarUrl, sub: [p.phone, p.username ? `@${p.username}` : null].filter(Boolean).join(' · '), profile: p };
  }
  const r = await api(`/calls/link/${c}`);
  return { id: r.call.id, name: r.host ? `Anruf von ${r.host}` : 'Verda-Anruf', sub: r.call.media === 'video' ? 'Videoanruf über Link' : 'Sprachanruf über Link', media: r.call.media };
}

export default function JoinPage({ kind }: { kind: Kind }) {
  const { code = '' } = useParams();
  const nav = useNavigate();
  const [p, setP] = useState<Preview | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [requested, setRequested] = useState(false);
  const [addContact, setAddContact] = useState(false);

  useEffect(() => {
    if (kind === 'channel' || kind === 'channel-invite') return;
    setP(null);
    setError('');
    loadPreview(kind, code)
      .then(setP)
      .catch((e) => setError(errorText(e)));
  }, [kind, code]);

  if (kind === 'channel') return <Navigate to={`/channels/${encodeURIComponent(code)}`} replace />;
  if (kind === 'channel-invite') return <Navigate to={`/channels/${encodeURIComponent(`i:${code}`)}`} replace />;

  const join = async () => {
    if (!p) return;
    setBusy(true);
    try {
      if (kind === 'group') {
        if (p.isMember) return nav(`/chats/${p.id}`);
        const r = await api<{ status: 'joined' | 'requested'; chat?: ChatSummary }>(`/invite/${encodeURIComponent(code)}/join`, { method: 'POST' });
        if (r.status === 'requested') {
          setRequested(true);
          toast('Beitrittsanfrage gesendet', 'success');
        } else {
          if (r.chat) useChats.getState().upsertChat(r.chat);
          nav(`/chats/${p.id}`, { replace: true });
        }
      } else if (kind === 'community') {
        if (!p.isMember) await api(`/community-invite/${encodeURIComponent(code)}/join`, { method: 'POST' });
        nav(`/communities/${p.id}`, { replace: true });
      }
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const message = async () => {
    if (!p) return;
    const id = await openDirectChat(p.id);
    if (id) nav(`/chats/${id}`, { replace: true });
  };

  return (
    <div className="welcome" style={{ justifyContent: 'center' }}>
      {!p && !error && <Spinner late />}
      {error && (
        <div className="col" style={{ alignItems: 'center' }}>
          <Link2 size={44} />
          <h2>Link nicht verfügbar</h2>
          <p>{error}</p>
          <button className="btn secondary" onClick={() => nav('/')}>
            Zu den Chats
          </button>
        </div>
      )}
      {p && (
        <div className="col" style={{ alignItems: 'center', maxWidth: 420 }}>
          <Avatar name={p.name} url={p.avatarUrl} id={p.id} size={110} />
          <h2>{p.name}</h2>
          <div className="muted">{p.sub}</div>
          {p.description && <p style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{p.description}</p>}
          {(kind === 'group' || kind === 'community') && (
            <>
              {requested ? (
                <p className="muted">Deine Anfrage wurde an die Admins gesendet. Du wirst benachrichtigt, sobald sie angenommen wird.</p>
              ) : (
                <button className="btn" disabled={busy} onClick={() => void join()}>
                  {busy ? <Spinner size={16} /> : <Users size={17} />}
                  {p.isMember ? 'Öffnen' : kind === 'group' && p.requiresApproval ? 'Beitritt anfragen' : kind === 'group' ? 'Gruppe beitreten' : 'Community beitreten'}
                </button>
              )}
              {kind === 'group' && !p.isMember && (
                <p className="small muted">
                  Alle Mitglieder der Gruppe sehen deinen Namen und deine Nummer bzw. deinen Benutzernamen gemäß deinen Datenschutzeinstellungen. Ältere Nachrichten sind für neue Mitglieder nicht lesbar (Ende-zu-Ende-Verschlüsselung).
                </p>
              )}
            </>
          )}
          {kind === 'contact' && p.profile && (
            <div className="row" style={{ flexWrap: 'wrap', justifyContent: 'center' }}>
              <button className="btn" onClick={() => void message()}>
                <MessageCircle size={17} /> Nachricht
              </button>
              <button className="btn secondary" onClick={() => void startCall({ userIds: [p.id] }, 'audio')}>
                <Phone size={17} />
              </button>
              <button className="btn secondary" onClick={() => void startCall({ userIds: [p.id] }, 'video')}>
                <Video size={17} />
              </button>
              {!p.profile.isContact && p.profile.phone && (
                <button className="btn secondary" onClick={() => setAddContact(true)}>
                  <UserPlus size={17} /> Kontakt speichern
                </button>
              )}
            </div>
          )}
          {kind === 'call' && (
            <div className="row">
              <button className="btn secondary" onClick={() => void joinLinkCall(code, false)}>
                <Phone size={17} /> Nur Audio
              </button>
              <button className="btn" onClick={() => void joinLinkCall(code, true)}>
                <Video size={17} /> Beitreten
              </button>
            </div>
          )}
        </div>
      )}
      {addContact && p?.profile && (
        <AddContactModal
          initialPhone={p.profile.phone ?? ''}
          initialName={p.profile.displayName ?? ''}
          onClose={() => setAddContact(false)}
          onDone={() => {
            setAddContact(false);
            void loadPreview(kind, code).then(setP);
          }}
        />
      )}
    </div>
  );
}
