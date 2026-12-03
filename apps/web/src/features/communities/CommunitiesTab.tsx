/** Communities list + create community. */
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Camera, ChevronRight, Megaphone, Plus, Users } from 'lucide-react';
import { api, errorText, upload } from '../../lib/api';
import { on, emit } from '../../lib/bus';
import { toast, useChats } from '../../lib/store';
import { Avatar, EmptyState, Modal, Spinner } from '../../components/ui';
import { previewText } from '../../lib/format';

export interface CommunityGroup {
  chatId: string;
  name: string;
  description: string | null;
  avatarUrl: string | null;
  isAnnouncement: boolean;
  memberCount: number;
  joined: boolean;
  requested: boolean;
  requiresApproval: boolean;
  lastMessageAt: string | null;
}
export interface Community {
  id: string;
  name: string;
  description: string;
  avatarUrl: string | null;
  settings: { membersCanSuggestGroups?: boolean };
  memberCount: number;
  role: 'owner' | 'admin' | 'member' | null;
  announcementChatId: string | null;
  inviteLink: string | null;
  createdAt: string;
  admins: { userId: string; role: string; profile?: any }[];
  groups: CommunityGroup[];
}

export function CreateCommunityModal({ onClose }: { onClose: () => void }) {
  const nav = useNavigate();
  const chats = useChats((s) => s.chats);
  const [step, setStep] = useState<'info' | 'groups'>('info');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [avatar, setAvatar] = useState<File | null>(null);
  const [groupIds, setGroupIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const linkable = Object.values(chats).filter((c) => c.type === 'group' && !c.communityId && !c.isAnnouncement && !c.me.left && (c.me.role === 'admin' || c.me.role === 'owner'));
  const create = async () => {
    setBusy(true);
    try {
      const c = await api<Community>('/communities', { body: { name: name.trim(), description, groupIds } });
      if (avatar) {
        const f = new FormData();
        f.append('file', avatar);
        await upload(`/communities/${c.id}/avatar`, f).catch(() => {});
      }
      emit('communities:changed');
      onClose();
      nav(`/communities/${c.id}`);
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={step === 'info' ? 'Neue Community' : 'Bestehende Gruppen hinzufügen'}
      onClose={onClose}
      footer={
        step === 'info' ? (
          <button className="btn" disabled={!name.trim()} onClick={() => setStep('groups')}>
            Weiter
          </button>
        ) : (
          <>
            <button className="btn secondary" onClick={() => setStep('info')}>
              Zurück
            </button>
            <button className="btn" disabled={busy} onClick={create}>
              {busy ? <Spinner size={18} /> : null} Community erstellen
            </button>
          </>
        )
      }
    >
      {step === 'info' ? (
        <>
          <p className="muted" style={{ marginTop: 0, lineHeight: 1.5 }}>
            Communitys bringen Mitglieder in themenbezogenen Gruppen zusammen. Über die Ankündigungsgruppe erreichst du alle Mitglieder. Telefonnummern sind nur für Admins sichtbar.
          </p>
          <div className="row" style={{ marginBottom: 12 }}>
            <button className="icon-btn" style={{ width: 64, height: 64, background: 'var(--bg-input)' }} onClick={() => fileRef.current?.click()} aria-label="Community-Bild">
              {avatar ? <img src={URL.createObjectURL(avatar)} alt="" style={{ width: 64, height: 64, borderRadius: 16, objectFit: 'cover' }} /> : <Camera size={24} />}
            </button>
            <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => setAvatar(e.target.files?.[0] ?? null)} />
            <input className="input" autoFocus placeholder="Name der Community" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="field">
            <label>Beschreibung</label>
            <textarea className="textarea" maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Worum geht es in dieser Community?" />
          </div>
        </>
      ) : (
        <>
          <p className="small muted" style={{ marginTop: 0 }}>Du kannst Gruppen hinzufügen, in denen du Admin bist. Weitere Gruppen kannst du später erstellen.</p>
          {linkable.length === 0 && <p className="muted">Keine passenden Gruppen vorhanden.</p>}
          {linkable.map((c) => (
            <label key={c.id} className="list-item" style={{ cursor: 'pointer' }}>
              <input type="checkbox" checked={groupIds.includes(c.id)} onChange={() => setGroupIds(groupIds.includes(c.id) ? groupIds.filter((x) => x !== c.id) : [...groupIds, c.id])} />
              <Avatar name={c.name ?? 'Gruppe'} url={c.avatarUrl} id={c.id} size={38} />
              <span className="grow">{c.name}</span>
              <span className="small muted">{c.memberCount}</span>
            </label>
          ))}
        </>
      )}
    </Modal>
  );
}

export default function CommunitiesTab() {
  const nav = useNavigate();
  const loc = useLocation();
  const previews = useChats((s) => s.previews);
  const [list, setList] = useState<Community[] | null>(null);
  const [create, setCreate] = useState(() => new URLSearchParams(loc.search).has('new'));
  const active = loc.pathname.match(/^\/communities\/([^/?]+)/)?.[1];
  const load = () => api<Community[]>('/communities').then(setList, (e) => (toast(errorText(e), 'error'), setList((l) => l ?? [])));
  useEffect(() => {
    void load();
    const offs = [on('ws:community:update', () => void load()), on('communities:changed', () => void load()), on('ws:chat:update', () => void load())];
    return () => offs.forEach((f) => f());
  }, []);
  useEffect(() => {
    if (new URLSearchParams(loc.search).has('new')) setCreate(true);
  }, [loc.search]);

  return (
    <>
      <div className="pane-header">
        <h1>Communitys</h1>
        <button className="icon-btn" title="Neue Community" aria-label="Neue Community" onClick={() => setCreate(true)}>
          <Plus size={21} />
        </button>
      </div>
      <div className="pane-body scroll">
        <button className="list-item" onClick={() => setCreate(true)}>
          <div className="avatar" style={{ width: 46, height: 46, borderRadius: 12, background: 'var(--brand-soft)', color: 'var(--brand)' }}>
            <Users size={22} />
          </div>
          <div className="body">
            <div className="line1">
              <span className="name">Neue Community</span>
            </div>
          </div>
        </button>
        {list === null ? (
          <div className="center pad">
            <Spinner />
          </div>
        ) : list.length === 0 ? (
          <EmptyState icon={<Users size={36} />} title="Bleib mit deiner Community in Verbindung" text="Communitys bündeln Gruppen zu einem Thema – etwa Schule, Verein oder Nachbarschaft – und ermöglichen Ankündigungen an alle." />
        ) : (
          list.map((c) => (
            <div key={c.id} className="settings-group" style={{ margin: '8px 0' }}>
              <button className={`list-item${active === c.id ? ' active' : ''}`} onClick={() => nav(`/communities/${c.id}`)}>
                <Avatar name={c.name} url={c.avatarUrl} id={c.id} size={46} />
                <div className="body">
                  <div className="line1">
                    <span className="name">{c.name}</span>
                  </div>
                  <div className="line2">
                    <span className="preview">
                      {c.memberCount} Mitglieder · {c.groups.filter((g) => !g.isAnnouncement).length} Gruppen
                    </span>
                  </div>
                </div>
                <ChevronRight size={18} className="muted" />
              </button>
              {c.groups
                .filter((g) => g.joined)
                .slice(0, 4)
                .map((g) => (
                  <button key={g.chatId} className="list-item" style={{ paddingLeft: 30 }} onClick={() => nav(`/chats/${g.chatId}`)}>
                    {g.isAnnouncement ? (
                      <div className="avatar" style={{ width: 36, height: 36, borderRadius: 10, background: 'var(--brand)', color: '#fff' }}>
                        <Megaphone size={17} />
                      </div>
                    ) : (
                      <Avatar name={g.name} url={g.avatarUrl} id={g.chatId} size={36} />
                    )}
                    <div className="body">
                      <div className="line1">
                        <span className="name">{g.isAnnouncement ? 'Ankündigungen' : g.name}</span>
                      </div>
                      <div className="line2">
                        <span className="preview">{previews[g.chatId] ? previewText(previews[g.chatId]) : `${g.memberCount} Mitglieder`}</span>
                      </div>
                    </div>
                  </button>
                ))}
              <button className="list-item" style={{ paddingLeft: 30 }} onClick={() => nav(`/communities/${c.id}`)}>
                <span className="small brand-text">Alle anzeigen</span>
              </button>
            </div>
          ))
        )}
      </div>
      {create && (
        <CreateCommunityModal
          onClose={() => {
            setCreate(false);
            if (loc.search) nav(loc.pathname, { replace: true });
          }}
        />
      )}
    </>
  );
}
