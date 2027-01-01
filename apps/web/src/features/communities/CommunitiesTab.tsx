import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Camera, ChevronRight, Leaf, Megaphone, Plus, Users } from 'lucide-react';
import { api, errorText, upload, cachedGet, ApiError } from '../../lib/api';
import { on } from '../../lib/bus';
import { listTime } from '../../lib/format';
import { toast, useChats } from '../../lib/store';
import { Avatar, EmptyState, Modal, Spinner, Toggle, SkeletonList } from '../../components/ui';
import { useT } from '../../i18n';
import { useFeature } from '../../lib/features';

export interface CommunityGroup {
  chatId: string;
  name: string | null;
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
  settings: { membersCanSuggestGroups?: boolean } | null;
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
  const [suggest, setSuggest] = useState(true);
  const [groupIds, setGroupIds] = useState<string[]>([]);
  const [avatar, setAvatar] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const linkable = Object.values(chats).filter((c) => c.type === 'group' && !c.communityId && !c.isAnnouncement && !c.me.left && (c.me.role === 'admin' || c.me.role === 'owner'));
  const preview = avatar ? URL.createObjectURL(avatar) : null;
  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);

  const create = async () => {
    setBusy(true);
    try {
      const c = await api<Community>('/communities', { body: { name: name.trim(), description, groupIds, membersCanSuggestGroups: suggest } });
      if (avatar) {
        const fd = new FormData();
        fd.append('file', avatar);
        await upload(`/communities/${c.id}/avatar`, fd).catch(() => {});
      }
      toast('Community erstellt', 'success');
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
      title={step === 'info' ? 'Neue Community' : 'Gruppen hinzufügen'}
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
            <button className="btn" disabled={busy} onClick={() => void create()}>
              {busy && <Spinner size={16} />} Community erstellen
            </button>
          </>
        )
      }
    >
      {step === 'info' ? (
        <div className="col">
          <div className="row" style={{ justifyContent: 'center' }}>
            <button className="avatar-edit" onClick={() => fileRef.current?.click()} aria-label="Bild auswählen">
              {preview ? <img src={preview} alt="" /> : <Camera size={28} />}
            </button>
            <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => setAvatar(e.target.files?.[0] ?? null)} />
          </div>
          <input className="input" placeholder="Name der Community" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
          <textarea className="textarea" rows={3} maxLength={2000} placeholder="Beschreibung: Worum geht es in der Community?" value={description} onChange={(e) => setDescription(e.target.value)} />
          <label className="row" style={{ justifyContent: 'space-between' }}>
            <span>
              Mitglieder dürfen Gruppen vorschlagen
              <div className="small muted">Admins entscheiden über die Aufnahme.</div>
            </span>
            <Toggle on={suggest} onChange={setSuggest} />
          </label>
          <p className="small muted" style={{ margin: 0 }}>
            Eine Community verbindet mehrere Gruppen. Es wird automatisch eine Ankündigungsgruppe erstellt, in der nur Admins schreiben. Mitglieder sehen nur Admins und die Mitgliederzahl, nicht alle Profile.
          </p>
        </div>
      ) : (
        <div>
          <p className="small muted" style={{ marginTop: 0 }}>
            Wähle bestehende Gruppen, in denen du Admin bist. Du kannst später weitere Gruppen erstellen oder hinzufügen.
          </p>
          {!linkable.length && <p className="muted">Keine passenden Gruppen vorhanden.</p>}
          {linkable.map((g) => (
            <label key={g.id} className="list-item">
              <input type="checkbox" checked={groupIds.includes(g.id)} onChange={() => setGroupIds((s) => (s.includes(g.id) ? s.filter((x) => x !== g.id) : [...s, g.id]))} />
              <Avatar name={g.name ?? 'Gruppe'} url={g.avatarUrl} id={g.id} size={40} />
              <div className="body">
                <div className="name">{g.name}</div>
                <div className="preview">{g.memberCount} Mitglieder</div>
              </div>
            </label>
          ))}
        </div>
      )}
    </Modal>
  );
}

export default function CommunitiesTab() {
  const t = useT();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const [list, setList] = useState<Community[] | null>(() => cachedGet<Community[]>('/communities') ?? null);
  const [create, setCreate] = useState(false);
  const canCreate = useFeature('communities');

  const load = useCallback(async () => {
    try {
      setList(await api<Community[]>('/communities', { cache: true }));
    } catch (e) {
      setList((l) => l ?? []);
      if (!(e instanceof ApiError && e.status === 0)) toast(errorText(e), 'error');
    }
  }, []);
  useEffect(() => {
    void load();
    const offs = [on('ws:community:update', () => void load()), on('ws:chat:update', () => void load())];
    return () => offs.forEach((f) => f());
  }, [load]);
  useEffect(() => {
    if (params.get('new') === '1') {
      setCreate(true);
      setParams({}, { replace: true });
    }
  }, [params, setParams]);

  return (
    <>
      <div className="pane-header">
        <h1>{t('Communitys')}</h1>
        {canCreate && (
          <button className="icon-btn" onClick={() => setCreate(true)} title="Neue Community" aria-label="Neue Community">
            <Plus size={21} />
          </button>
        )}
      </div>
      <div className="pane-body scroll">
        <button className="list-item" onClick={() => nav('/server')}>
          <div className="avatar center" style={{ width: 46, height: 46, borderRadius: 14, background: 'var(--brand-soft)', color: 'var(--brand)' }}>
            <Leaf size={22} />
          </div>
          <div className="body">
            <div className="name">Server</div>
            <div className="preview">Text- und Sprachkanäle</div>
          </div>
          <ChevronRight size={18} color="var(--text-3)" />
        </button>
        <button className="list-item" onClick={() => setCreate(true)}>
          <div className="avatar center" style={{ width: 46, height: 46, borderRadius: 14, background: 'var(--grad)', color: '#fff' }}>
            <Users size={22} />
          </div>
          <div className="body">
            <div className="name">Neue Community</div>
            <div className="preview">Gruppen zu einem Thema bündeln</div>
          </div>
        </button>
        {!list && <SkeletonList rows={3} />}
        {list && !list.length && <EmptyState icon={<Users size={40} />} title="Bleib mit deiner Community in Verbindung" text="Communitys bringen Mitglieder in themenbezogenen Gruppen zusammen und erleichtern Ankündigungen an alle." />}
        {list?.map((c) => (
          <div key={c.id} className="community-block">
            <button className="list-item" onClick={() => nav(`/communities/${c.id}`)}>
              <Avatar name={c.name} url={c.avatarUrl} id={c.id} />
              <div className="body">
                <div className="name">{c.name}</div>
                <div className="preview">
                  {c.memberCount} Mitglieder · {c.groups.filter((g) => !g.isAnnouncement).length} Gruppen
                </div>
              </div>
              <ChevronRight size={18} color="var(--text-3)" />
            </button>
            {c.groups
              .filter((g) => g.joined)
              .slice(0, 4)
              .map((g) => (
                <button key={g.chatId} className="list-item sub" onClick={() => nav(`/chats/${g.chatId}`)}>
                  <div className="avatar center" style={{ width: 36, height: 36, borderRadius: 10, background: 'var(--brand-soft)', color: 'var(--brand)' }}>
                    {g.isAnnouncement ? <Megaphone size={18} /> : <Users size={18} />}
                  </div>
                  <div className="body">
                    <div className="line1">
                      <span className="name">{g.isAnnouncement ? 'Ankündigungen' : g.name}</span>
                      <span className="time">{listTime(g.lastMessageAt)}</span>
                    </div>
                  </div>
                </button>
              ))}
          </div>
        ))}
      </div>
      {create && <CreateCommunityModal onClose={() => setCreate(false)} />}
    </>
  );
}
