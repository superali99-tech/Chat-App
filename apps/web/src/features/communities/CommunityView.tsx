import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Camera, Copy, EllipsisVertical, Flag, Link2, LogOut, Megaphone, Pencil, Plus, RefreshCw, Share2, Trash2, UserPlus, Users, Shield, X } from 'lucide-react';
import { api, errorText, upload, cachedGet } from '../../lib/api';
import { on } from '../../lib/bus';
import { profileName } from '../../lib/format';
import { toast, useApp, useChats } from '../../lib/store';
import type { ChatSummary, PublicProfile } from '../../lib/types';
import { report } from '../../lib/chatActions';
import { Avatar, Menu, Modal, QR, Toggle, confirmDialog, useMenu, SkeletonList } from '../../components/ui';
import { NewGroupModal, PeoplePicker } from '../chats/NewChat';
import type { Community } from './CommunitiesTab';

function EditModal({ c, onClose, onSaved }: { c: Community; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(c.name);
  const [description, setDescription] = useState(c.description);
  const [suggest, setSuggest] = useState(c.settings?.membersCanSuggestGroups !== false);
  const fileRef = useRef<HTMLInputElement>(null);
  const save = async () => {
    try {
      await api(`/communities/${c.id}`, { method: 'PATCH', body: { name: name.trim(), description, membersCanSuggestGroups: suggest } });
      onSaved();
      onClose();
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  const avatar = async (f?: File) => {
    if (!f) return;
    const fd = new FormData();
    fd.append('file', f);
    await upload(`/communities/${c.id}/avatar`, fd)
      .then(() => (toast('Bild aktualisiert', 'success'), onSaved()))
      .catch((e) => toast(errorText(e), 'error'));
  };
  return (
    <Modal
      title="Community bearbeiten"
      onClose={onClose}
      footer={
        <button className="btn" disabled={!name.trim()} onClick={() => void save()}>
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
        <input className="input" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
        <textarea className="textarea" rows={4} value={description} maxLength={2000} onChange={(e) => setDescription(e.target.value)} placeholder="Beschreibung" />
        <label className="row" style={{ justifyContent: 'space-between' }}>
          <span>Mitglieder dürfen Gruppen vorschlagen</span>
          <Toggle on={suggest} onChange={setSuggest} />
        </label>
      </div>
    </Modal>
  );
}

function MembersModal({ c, onClose, onChanged }: { c: Community; onClose: () => void; onChanged: () => void }) {
  const myId = useApp((s) => s.userId);
  const [list, setList] = useState<{ userId: string; role: string; profile?: PublicProfile }[] | null>(() => cachedGet(`/communities/${c.id}/members`) ?? null);
  const [adding, setAdding] = useState<string[] | null>(null);
  const isAdmin = c.role === 'admin' || c.role === 'owner';
  const menu = useMenu<{ userId: string; role: string }>();
  const load = useCallback(() => {
    api(`/communities/${c.id}/members`, { cache: true })
      .then((l) => {
        useChats.getState().setProfiles(l.map((x: any) => x.profile).filter(Boolean));
        setList(l);
      })
      .catch((e) => toast(errorText(e), 'error'));
  }, [c.id]);
  useEffect(load, [load]);
  const add = async () => {
    try {
      const r = await api<{ added: string[]; notAdded: string[]; inviteLink: string | null }>(`/communities/${c.id}/members`, { body: { userIds: adding } });
      toast(`${r.added.length} hinzugefügt${r.notAdded.length ? ` · ${r.notAdded.length} konnten aufgrund ihrer Datenschutzeinstellungen nicht hinzugefügt werden – sende ihnen den Einladungslink` : ''}`, r.notAdded.length ? 'info' : 'success');
      setAdding(null);
      load();
      onChanged();
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  const setRole = async (userId: string, role: 'admin' | 'member') => {
    await api(`/communities/${c.id}/members/${userId}/role`, { body: { role } }).catch((e) => toast(errorText(e), 'error'));
    load();
    onChanged();
  };
  const remove = async (userId: string) => {
    if (!(await confirmDialog('Aus der Community entfernen?', 'Die Person wird auch aus allen Gruppen der Community entfernt.', { danger: true, confirmLabel: 'Entfernen' }))) return;
    await api(`/communities/${c.id}/members/${userId}`, { method: 'DELETE' }).catch((e) => toast(errorText(e), 'error'));
    load();
    onChanged();
  };
  return (
    <Modal title={isAdmin ? `Mitglieder (${c.memberCount})` : 'Admins'} onClose={onClose}>
      {adding ? (
        <>
          <PeoplePicker selected={adding} onChange={setAdding} exclude={list?.map((m) => m.userId) ?? []} />
          <div className="row" style={{ justifyContent: 'flex-end', marginTop: 8 }}>
            <button className="btn secondary" onClick={() => setAdding(null)}>
              Abbrechen
            </button>
            <button className="btn" disabled={!adding.length} onClick={() => void add()}>
              Hinzufügen ({adding.length})
            </button>
          </div>
        </>
      ) : (
        <>
          {isAdmin && (
            <button className="list-item" onClick={() => setAdding([])}>
              <div className="avatar center" style={{ width: 40, height: 40, borderRadius: '50%', background: 'var(--grad)', color: '#fff' }}>
                <UserPlus size={18} />
              </div>
              <div className="body">
                <div className="name">Mitglieder hinzufügen</div>
              </div>
            </button>
          )}
          {!isAdmin && <p className="small muted">Aus Datenschutzgründen sehen Mitglieder nur die Admins der Community.</p>}
          {!list && <SkeletonList rows={3} />}
          {list?.map((m) => (
            <div key={m.userId} className="list-item" onClick={(e) => isAdmin && m.userId !== myId && m.role !== 'owner' && menu.open(e, m)}>
              <Avatar name={profileName(m.profile)} url={m.profile?.avatarThumbUrl} id={m.userId} size={40} />
              <div className="body">
                <div className="name">{m.userId === myId ? 'Du' : profileName(m.profile)}</div>
                <div className="preview">{m.profile?.about ?? ''}</div>
              </div>
              {m.role !== 'member' && <span className="tag brand">{m.role === 'owner' ? 'Eigentümer' : 'Admin'}</span>}
            </div>
          ))}
        </>
      )}
      {menu.menu && (
        <Menu
          x={menu.menu.x}
          y={menu.menu.y}
          onClose={menu.close}
          items={[
            menu.menu.data.role === 'admin'
              ? { label: 'Als Admin entfernen', icon: <Shield size={18} />, onClick: () => void setRole(menu.menu!.data.userId, 'member') }
              : { label: 'Zum Admin machen', icon: <Shield size={18} />, onClick: () => void setRole(menu.menu!.data.userId, 'admin') },
            { label: 'Aus Community entfernen', icon: <X size={18} />, danger: true, onClick: () => void remove(menu.menu!.data.userId) },
          ]}
        />
      )}
    </Modal>
  );
}

function InviteModal({ c, onClose, onReset }: { c: Community; onClose: () => void; onReset: () => void }) {
  const [link, setLink] = useState(c.inviteLink);
  if (!link) return null;
  const reset = async () => {
    if (!(await confirmDialog('Link zurücksetzen?', 'Der alte Einladungslink funktioniert danach nicht mehr.', { confirmLabel: 'Zurücksetzen', danger: true }))) return;
    try {
      const r = await api<{ link: string }>(`/communities/${c.id}/invite/reset`, { method: 'POST' });
      setLink(r.link);
      onReset();
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  return (
    <Modal title="Zur Community einladen" onClose={onClose}>
      <div className="col" style={{ alignItems: 'center', textAlign: 'center' }}>
        <QR value={link} size={200} />
        <code style={{ wordBreak: 'break-all' }}>{link}</code>
        <div className="row" style={{ flexWrap: 'wrap', justifyContent: 'center' }}>
          <button className="btn secondary" onClick={() => void navigator.clipboard.writeText(link).then(() => toast('Link kopiert', 'success'))}>
            <Copy size={16} /> Kopieren
          </button>
          {'share' in navigator && (
            <button className="btn secondary" onClick={() => void navigator.share({ title: c.name, text: `Tritt der Community „${c.name}“ auf Verda bei:`, url: link }).catch(() => {})}>
              <Share2 size={16} /> Teilen
            </button>
          )}
          <button className="btn ghost" onClick={() => void reset()}>
            <RefreshCw size={16} /> Zurücksetzen
          </button>
        </div>
      </div>
    </Modal>
  );
}

function LinkGroupsModal({ c, onClose, onDone }: { c: Community; onClose: () => void; onDone: () => void }) {
  const chats = useChats((s) => s.chats);
  const [sel, setSel] = useState<string[]>([]);
  const list = Object.values(chats).filter((x) => x.type === 'group' && !x.communityId && !x.isAnnouncement && !x.me.left && (x.me.role === 'admin' || x.me.role === 'owner'));
  const go = async () => {
    try {
      const r = await api<{ linked: string[] }>(`/communities/${c.id}/groups`, { body: { chatIds: sel } });
      toast(`${r.linked.length} Gruppe(n) hinzugefügt`, 'success');
      onDone();
      onClose();
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  return (
    <Modal
      title="Bestehende Gruppen hinzufügen"
      onClose={onClose}
      footer={
        <button className="btn" disabled={!sel.length} onClick={() => void go()}>
          Hinzufügen ({sel.length})
        </button>
      }
    >
      {!list.length && <p className="muted">Keine Gruppen, in denen du Admin bist und die noch zu keiner Community gehören.</p>}
      {list.map((g) => (
        <label key={g.id} className="list-item">
          <input type="checkbox" checked={sel.includes(g.id)} onChange={() => setSel((s) => (s.includes(g.id) ? s.filter((x) => x !== g.id) : [...s, g.id]))} />
          <Avatar name={g.name ?? 'Gruppe'} url={g.avatarUrl} id={g.id} size={40} />
          <div className="body">
            <div className="name">{g.name}</div>
            <div className="preview">{g.memberCount} Mitglieder</div>
          </div>
        </label>
      ))}
    </Modal>
  );
}


function cachedCommunity(communityId: string | undefined): Community | null {
  if (!communityId) return null;
  return cachedGet<Community>(`/communities/${communityId}`) ?? cachedGet<Community[]>('/communities')?.find((x) => x.id === communityId) ?? null;
}

export default function CommunityView() {
  const { communityId = '' } = useParams();
  const nav = useNavigate();
  // the last known community at once, then a fresh one from the server
  const [c, setC] = useState<Community | null>(() => cachedCommunity(communityId));
  const [error, setError] = useState('');
  const [modal, setModal] = useState<null | 'edit' | 'members' | 'invite' | 'newGroup' | 'link'>(null);
  const menu = useMenu();
  const groupMenu = useMenu<string>();

  const load = useCallback(async () => {
    try {
      setC(await api<Community>(`/communities/${communityId}`, { cache: true }));
    } catch (e) {
      setError(errorText(e));
    }
  }, [communityId]);
  useEffect(() => {
    setC(cachedCommunity(communityId));
    setError('');
    void load();
    const offs = [on('ws:community:update', () => void load()), on('ws:chat:update', () => void load())];
    return () => offs.forEach((f) => f());
  }, [load]);

  if (error)
    return (
      <div className="welcome">
        <h2>Community nicht verfügbar</h2>
        <p>{error}</p>
        <button className="btn secondary" onClick={() => nav('/communities')}>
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

  const isAdmin = c.role === 'admin' || c.role === 'owner';
  const announcement = c.groups.find((g) => g.isAnnouncement);
  const joined = c.groups.filter((g) => !g.isAnnouncement && g.joined);
  const available = c.groups.filter((g) => !g.isAnnouncement && !g.joined);

  const joinGroup = async (chatId: string) => {
    try {
      const r = await api<{ status: 'joined' | 'requested'; chat?: ChatSummary }>(`/communities/${c.id}/groups/${chatId}/join`, { method: 'POST' });
      if (r.status === 'requested') toast('Beitrittsanfrage gesendet', 'success');
      else {
        if (r.chat) useChats.getState().upsertChat(r.chat);
        nav(`/chats/${chatId}`);
      }
      void load();
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  const unlink = async (chatId: string) => {
    if (!(await confirmDialog('Gruppe aus der Community entfernen?', 'Die Gruppe bleibt bestehen, gehört aber nicht mehr zur Community.', { confirmLabel: 'Entfernen', danger: true }))) return;
    await api(`/communities/${c.id}/groups/${chatId}`, { method: 'DELETE' }).catch((e) => toast(errorText(e), 'error'));
    void load();
  };
  const leave = async () => {
    if (!(await confirmDialog(`„${c.name}“ verlassen?`, 'Du verlässt die Community und alle ihre Gruppen.', { danger: true, confirmLabel: 'Verlassen' }))) return;
    try {
      await api(`/communities/${c.id}/leave`, { method: 'POST' });
      nav('/communities');
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  const deactivate = async () => {
    if (!(await confirmDialog('Community deaktivieren?', 'Die Gruppen werden von der Community getrennt, bleiben aber bestehen. Die Ankündigungsgruppe wird geschlossen.', { danger: true, confirmLabel: 'Deaktivieren' }))) return;
    try {
      await api(`/communities/${c.id}`, { method: 'DELETE' });
      nav('/communities');
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div className="pane-header">
        <button className="icon-btn back-btn" onClick={() => nav('/communities')} aria-label="Zurück">
          <ArrowLeft size={20} />
        </button>
        <h2>{c.name}</h2>
        <button className="icon-btn" onClick={(e) => menu.openAt(e.currentTarget, undefined)} aria-label="Menü">
          <EllipsisVertical size={20} />
        </button>
      </div>
      <div className="scroll" style={{ flex: 1, background: 'var(--bg-pane)' }}>
        <div className="col" style={{ alignItems: 'center', textAlign: 'center', padding: '24px 20px 12px' }}>
          <Avatar name={c.name} url={c.avatarUrl} id={c.id} size={96} />
          <h2 style={{ margin: 0 }}>{c.name}</h2>
          <div className="muted small">
            Community · {c.memberCount} Mitglieder · {c.groups.filter((g) => !g.isAnnouncement).length} Gruppen
          </div>
          {c.description && <p style={{ whiteSpace: 'pre-wrap', margin: 0, maxWidth: 560 }}>{c.description}</p>}
          <div className="row" style={{ flexWrap: 'wrap', justifyContent: 'center' }}>
            {isAdmin && (
              <button className="btn secondary small" onClick={() => setModal('invite')}>
                <Link2 size={15} /> Einladen
              </button>
            )}
            <button className="btn secondary small" onClick={() => setModal('members')}>
              <Users size={15} /> {isAdmin ? 'Mitglieder' : 'Admins'}
            </button>
          </div>
        </div>

        {announcement && (
          <>
            <div className="section-title">Ankündigungen</div>
            <button className="list-item" onClick={() => (announcement.joined ? nav(`/chats/${announcement.chatId}`) : void joinGroup(announcement.chatId))}>
              <div className="avatar center" style={{ width: 46, height: 46, borderRadius: 12, background: 'var(--grad)', color: '#fff' }}>
                <Megaphone size={22} />
              </div>
              <div className="body">
                <div className="name">Ankündigungen</div>
                <div className="preview">Nur Admins können hier Nachrichten senden</div>
              </div>
            </button>
          </>
        )}

        <div className="section-title">Deine Gruppen</div>
        {!joined.length && <p className="small muted" style={{ padding: '0 16px' }}>Du bist noch in keiner Gruppe dieser Community.</p>}
        {joined.map((g) => (
          <button key={g.chatId} className="list-item" onClick={() => nav(`/chats/${g.chatId}`)} onContextMenu={(e) => isAdmin && groupMenu.open(e, g.chatId)}>
            <Avatar name={g.name ?? 'Gruppe'} url={g.avatarUrl} id={g.chatId} />
            <div className="body">
              <div className="name">{g.name}</div>
              <div className="preview">{g.memberCount} Mitglieder</div>
            </div>
          </button>
        ))}

        {available.length > 0 && <div className="section-title">Weitere Gruppen</div>}
        {available.map((g) => (
          <div key={g.chatId} className="list-item" onContextMenu={(e) => isAdmin && groupMenu.open(e, g.chatId)}>
            <Avatar name={g.name ?? 'Gruppe'} url={g.avatarUrl} id={g.chatId} />
            <div className="body">
              <div className="name">{g.name}</div>
              <div className="preview">{g.description || `${g.memberCount} Mitglieder`}</div>
            </div>
            <button className="btn small secondary" disabled={g.requested} onClick={() => void joinGroup(g.chatId)}>
              {g.requested ? 'Angefragt' : g.requiresApproval ? 'Anfragen' : 'Beitreten'}
            </button>
          </div>
        ))}

        {(isAdmin || c.settings?.membersCanSuggestGroups !== false) && (
          <button className="list-item" onClick={() => setModal('newGroup')}>
            <div className="avatar center" style={{ width: 46, height: 46, borderRadius: '50%', background: 'var(--brand-soft)', color: 'var(--brand)' }}>
              <Plus size={22} />
            </div>
            <div className="body">
              <div className="name">Neue Gruppe in der Community</div>
            </div>
          </button>
        )}
        {isAdmin && (
          <button className="list-item" onClick={() => setModal('link')}>
            <div className="avatar center" style={{ width: 46, height: 46, borderRadius: '50%', background: 'var(--brand-soft)', color: 'var(--brand)' }}>
              <Users size={20} />
            </div>
            <div className="body">
              <div className="name">Bestehende Gruppen hinzufügen</div>
            </div>
          </button>
        )}
        <div style={{ height: 24 }} />
      </div>
      {menu.menu && (
        <Menu
          x={menu.menu.x}
          y={menu.menu.y}
          onClose={menu.close}
          items={[
            { label: 'Community bearbeiten', icon: <Pencil size={18} />, onClick: () => setModal('edit'), hidden: !isAdmin },
            { label: 'Einladungslink', icon: <Link2 size={18} />, onClick: () => setModal('invite'), hidden: !isAdmin },
            { label: isAdmin ? 'Mitglieder verwalten' : 'Admins anzeigen', icon: <Users size={18} />, onClick: () => setModal('members') },
            'sep',
            { label: 'Community melden', icon: <Flag size={18} />, danger: true, onClick: () => void report('community', c.id, { evidence: [] }), hidden: isAdmin },
            { label: 'Community verlassen', icon: <LogOut size={18} />, danger: true, onClick: () => void leave(), hidden: c.role === 'owner' },
            { label: 'Community deaktivieren', icon: <Trash2 size={18} />, danger: true, onClick: () => void deactivate(), hidden: c.role !== 'owner' },
          ]}
        />
      )}
      {groupMenu.menu && (
        <Menu x={groupMenu.menu.x} y={groupMenu.menu.y} flip={groupMenu.menu.flip} onClose={groupMenu.close} items={[{ label: 'Aus Community entfernen', icon: <X size={18} />, danger: true, onClick: () => void unlink(groupMenu.menu!.data) }]} />
      )}
      {modal === 'edit' && <EditModal c={c} onClose={() => setModal(null)} onSaved={() => void load()} />}
      {modal === 'members' && <MembersModal c={c} onClose={() => setModal(null)} onChanged={() => void load()} />}
      {modal === 'invite' && <InviteModal c={c} onClose={() => setModal(null)} onReset={() => void load()} />}
      {modal === 'link' && <LinkGroupsModal c={c} onClose={() => setModal(null)} onDone={() => void load()} />}
      {modal === 'newGroup' && <NewGroupModal communityId={c.id} onClose={() => setModal(null)} onCreated={() => void load()} />}
    </div>
  );
}
