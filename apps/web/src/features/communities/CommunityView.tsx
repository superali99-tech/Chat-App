/** Community page: groups (join / request), announcements, members, invite link and admin tools. */
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Copy, Crown, Flag, Link2, LogOut, Megaphone, MoreVertical, Pencil, Plus, QrCode, RefreshCw, Share2, Trash2, UserMinus, UserPlus, Users, X } from 'lucide-react';
import { api, errorText, upload } from '../../lib/api';
import { on, emit } from '../../lib/bus';
import { refreshChats } from '../../lib/session';
import { toast, useApp, useChats } from '../../lib/store';
import { profileName } from '../../lib/format';
import { report } from '../../lib/chatActions';
import { Avatar, EmptyState, Menu, Modal, QR, Section, SettingRow, Spinner, Toggle, confirmDialog, useMenu } from '../../components/ui';
import { NewGroupModal, PeoplePicker } from '../chats/NewChat';
import type { Community, CommunityGroup } from './CommunitiesTab';
import type { PublicProfile } from '../../lib/types';

function MembersModal({ c, onClose, onChanged }: { c: Community; onClose: () => void; onChanged: () => void }) {
  const myId = useApp((s) => s.userId);
  const [list, setList] = useState<{ userId: string; role: string; profile?: PublicProfile }[] | null>(null);
  const [adding, setAdding] = useState<string[] | null>(null);
  const menu = useMenu<{ userId: string; role: string; profile?: PublicProfile }>();
  const isAdmin = c.role === 'owner' || c.role === 'admin';
  const load = () => api(`/communities/${c.id}/members`).then(setList, (e) => (toast(errorText(e), 'error'), setList([])));
  useEffect(() => void load(), [c.id]);
  return (
    <Modal title={`Mitglieder (${c.memberCount})`} onClose={onClose} wide>
      {isAdmin && (
        <button className="btn ghost small" style={{ marginBottom: 8 }} onClick={() => setAdding([])}>
          <UserPlus size={16} /> Mitglieder hinzufügen
        </button>
      )}
      {!list ? (
        <Spinner />
      ) : (
        list.map((m) => (
          <button key={m.userId} className="list-item" onClick={(e) => isAdmin && m.userId !== myId && m.role !== 'owner' && menu.open(e, m)}>
            <Avatar name={profileName(m.profile)} url={m.profile?.avatarThumbUrl ?? m.profile?.avatarUrl} id={m.userId} size={40} />
            <div className="body">
              <div className="line1">
                <span className="name">{m.userId === myId ? 'Du' : profileName(m.profile)}</span>
                {m.role !== 'member' && <span className="tag brand">{m.role === 'owner' ? 'Inhaber' : 'Admin'}</span>}
              </div>
              <div className="line2">
                <span className="preview">{m.profile?.about ?? ''}</span>
              </div>
            </div>
          </button>
        ))
      )}
      {!isAdmin && <p className="tiny muted">Als Mitglied siehst du nur Admins und Personen, die du kennst. Telefonnummern bleiben für andere Mitglieder verborgen.</p>}
      {menu.menu && (
        <Menu
          x={menu.menu.x}
          y={menu.menu.y}
          onClose={menu.close}
          items={[
            {
              label: menu.menu.data.role === 'admin' ? 'Als Admin entfernen' : 'Zum Admin machen',
              icon: <Crown size={18} />,
              onClick: async () => {
                const m = menu.menu!.data;
                await api(`/communities/${c.id}/members/${m.userId}/role`, { body: { role: m.role === 'admin' ? 'member' : 'admin' } }).catch((e) => toast(errorText(e), 'error'));
                void load();
                onChanged();
              },
            },
            {
              label: 'Aus Community entfernen',
              icon: <UserMinus size={18} />,
              danger: true,
              onClick: async () => {
                const m = menu.menu!.data;
                if (!(await confirmDialog(`${profileName(m.profile)} entfernen?`, 'Die Person wird aus der Community und allen ihren Gruppen entfernt.', { danger: true, confirmLabel: 'Entfernen' }))) return;
                await api(`/communities/${c.id}/members/${m.userId}`, { method: 'DELETE' }).catch((e) => toast(errorText(e), 'error'));
                void load();
                onChanged();
              },
            },
          ]}
        />
      )}
      {adding && (
        <Modal
          title="Mitglieder hinzufügen"
          onClose={() => setAdding(null)}
          footer={
            <button
              className="btn"
              disabled={!adding.length}
              onClick={async () => {
                try {
                  const r = await api<{ added: string[]; notAdded: string[]; inviteLink: string | null }>(`/communities/${c.id}/members`, { body: { userIds: adding } });
                  toast(r.notAdded.length ? `${r.added.length} hinzugefügt – ${r.notAdded.length} Person(en) erlauben das Hinzufügen nicht. Sende ihnen den Einladungslink.` : `${r.added.length} hinzugefügt`, r.notAdded.length ? 'info' : 'success');
                  setAdding(null);
                  void load();
                  onChanged();
                } catch (e) {
                  toast(errorText(e), 'error');
                }
              }}
            >
              Hinzufügen ({adding.length})
            </button>
          }
        >
          <PeoplePicker selected={adding} onChange={setAdding} exclude={list?.map((m) => m.userId) ?? []} />
        </Modal>
      )}
    </Modal>
  );
}

function EditModal({ c, onClose, onSaved }: { c: Community; onClose: () => void; onSaved: (c: Community) => void }) {
  const [name, setName] = useState(c.name);
  const [description, setDescription] = useState(c.description);
  const [suggest, setSuggest] = useState(c.settings?.membersCanSuggestGroups !== false);
  const fileRef = useRef<HTMLInputElement>(null);
  const [avatarUrl, setAvatarUrl] = useState(c.avatarUrl);
  return (
    <Modal
      title="Community bearbeiten"
      onClose={onClose}
      footer={
        <button
          className="btn"
          disabled={!name.trim()}
          onClick={async () => {
            try {
              const r = await api<Community>(`/communities/${c.id}`, { method: 'PATCH', body: { name: name.trim(), description, membersCanSuggestGroups: suggest } });
              onSaved(r);
              onClose();
            } catch (e) {
              toast(errorText(e), 'error');
            }
          }}
        >
          Speichern
        </button>
      }
    >
      <div className="row" style={{ marginBottom: 12 }}>
        <Avatar name={name} url={avatarUrl} id={c.id} size={64} onClick={() => fileRef.current?.click()} />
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
              const r = await upload<{ avatarUrl: string }>(`/communities/${c.id}/avatar`, form);
              setAvatarUrl(r.avatarUrl);
            } catch (err) {
              toast(errorText(err), 'error');
            }
          }}
        />
        <input className="input" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="field">
        <label>Beschreibung</label>
        <textarea className="textarea" value={description} maxLength={2000} onChange={(e) => setDescription(e.target.value)} />
      </div>
      <label className="row" style={{ cursor: 'pointer' }}>
        <Toggle on={suggest} onChange={setSuggest} label="Mitglieder dürfen Gruppen vorschlagen" /> Mitglieder dürfen Gruppen hinzufügen
      </label>
    </Modal>
  );
}

function LinkGroupsModal({ c, onClose, onDone }: { c: Community; onClose: () => void; onDone: () => void }) {
  const chats = useChats((s) => s.chats);
  const [sel, setSel] = useState<string[]>([]);
  const linkable = Object.values(chats).filter((x) => x.type === 'group' && !x.communityId && !x.isAnnouncement && !x.me.left && (x.me.role === 'admin' || x.me.role === 'owner'));
  return (
    <Modal
      title="Bestehende Gruppen hinzufügen"
      onClose={onClose}
      footer={
        <button
          className="btn"
          disabled={!sel.length}
          onClick={async () => {
            try {
              const r = await api<{ linked: string[] }>(`/communities/${c.id}/groups`, { body: { chatIds: sel } });
              toast(`${r.linked.length} Gruppe(n) hinzugefügt`, 'success');
              onDone();
              onClose();
            } catch (e) {
              toast(errorText(e), 'error');
            }
          }}
        >
          Hinzufügen
        </button>
      }
    >
      {linkable.length === 0 && <p className="muted">Du bist in keiner Gruppe Admin, die noch zu keiner Community gehört.</p>}
      {linkable.map((g) => (
        <label key={g.id} className="list-item" style={{ cursor: 'pointer' }}>
          <input type="checkbox" checked={sel.includes(g.id)} onChange={() => setSel(sel.includes(g.id) ? sel.filter((x) => x !== g.id) : [...sel, g.id])} />
          <Avatar name={g.name ?? 'Gruppe'} url={g.avatarUrl} id={g.id} size={38} />
          <span className="grow">{g.name}</span>
        </label>
      ))}
    </Modal>
  );
}

export default function CommunityView() {
  const { communityId = '' } = useParams();
  const nav = useNavigate();
  const [c, setC] = useState<Community | null>(null);
  const [error, setError] = useState('');
  const [members, setMembers] = useState(false);
  const [edit, setEdit] = useState(false);
  const [newGroup, setNewGroup] = useState(false);
  const [linkGroups, setLinkGroups] = useState(false);
  const [qr, setQr] = useState(false);
  const header = useMenu();
  const load = () =>
    api<Community>(`/communities/${communityId}`).then(
      (x) => (setC(x), setError('')),
      (e) => setError(errorText(e)),
    );
  useEffect(() => {
    setC(null);
    void load();
    const offs = [on('ws:community:update', (d: { communityId?: string }) => (!d?.communityId || d.communityId === communityId) && void load()), on('ws:chat:update', () => void load())];
    return () => offs.forEach((f) => f());
  }, [communityId]);

  if (error)
    return (
      <div className="center" style={{ flex: 1 }}>
        <EmptyState title="Community nicht verfügbar" text={error} action={<button className="btn" onClick={() => nav('/communities')}>Zurück</button>} />
      </div>
    );
  if (!c)
    return (
      <div className="center" style={{ flex: 1 }}>
        <Spinner />
      </div>
    );

  const isAdmin = c.role === 'owner' || c.role === 'admin';
  const canAddGroups = isAdmin || (c.role === 'member' && c.settings?.membersCanSuggestGroups !== false);
  const announcement = c.groups.find((g) => g.isAnnouncement);
  const joined = c.groups.filter((g) => !g.isAnnouncement && g.joined);
  const others = c.groups.filter((g) => !g.isAnnouncement && !g.joined);

  const joinGroup = async (g: CommunityGroup) => {
    try {
      const r = await api<{ status: 'joined' | 'requested' }>(`/communities/${c.id}/groups/${g.chatId}/join`, { method: 'POST', body: {} });
      if (r.status === 'joined') {
        await refreshChats().catch(() => {});
        nav(`/chats/${g.chatId}`);
      } else toast('Beitrittsanfrage gesendet – ein Admin muss sie bestätigen', 'success');
      void load();
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };

  const groupRow = (g: CommunityGroup) => (
    <div key={g.chatId} className="list-item" onClick={() => g.joined && nav(`/chats/${g.chatId}`)} style={{ cursor: g.joined ? 'pointer' : 'default' }}>
      {g.isAnnouncement ? (
        <div className="avatar" style={{ width: 46, height: 46, borderRadius: 12, background: 'var(--brand)', color: '#fff' }}>
          <Megaphone size={20} />
        </div>
      ) : (
        <Avatar name={g.name} url={g.avatarUrl} id={g.chatId} />
      )}
      <div className="body">
        <div className="line1">
          <span className="name">{g.isAnnouncement ? 'Ankündigungen' : g.name}</span>
        </div>
        <div className="line2">
          <span className="preview">{g.description || `${g.memberCount} Mitglieder`}</span>
        </div>
      </div>
      {!g.joined &&
        (g.requested ? (
          <span className="tag">Angefragt</span>
        ) : (
          <button className="btn small" onClick={(e) => (e.stopPropagation(), void joinGroup(g))}>
            {g.requiresApproval ? 'Anfragen' : 'Beitreten'}
          </button>
        ))}
      {isAdmin && !g.isAnnouncement && (
        <button
          className="icon-btn"
          aria-label="Gruppe aus Community entfernen"
          title="Aus Community entfernen"
          onClick={async (e) => {
            e.stopPropagation();
            if (!(await confirmDialog(`„${g.name}“ aus der Community entfernen?`, 'Die Gruppe bleibt bestehen, gehört aber nicht mehr zur Community.', { danger: true, confirmLabel: 'Entfernen' }))) return;
            await api(`/communities/${c.id}/groups/${g.chatId}`, { method: 'DELETE' }).catch((err) => toast(errorText(err), 'error'));
            void load();
          }}
        >
          <X size={16} />
        </button>
      )}
    </div>
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div className="pane-header">
        <button className="icon-btn back" onClick={() => nav('/communities')} aria-label="Zurück">
          <ArrowLeft size={20} />
        </button>
        <h2 className="grow ellipsis">{c.name}</h2>
        <button className="icon-btn" aria-label="Menü" onClick={(e) => header.openAt(e.currentTarget, undefined)}>
          <MoreVertical size={20} />
        </button>
      </div>
      <div className="pane-body scroll" style={{ background: 'var(--bg-pane)' }}>
        <div className="col" style={{ alignItems: 'center', gap: 8, padding: '20px 16px 8px', textAlign: 'center' }}>
          <Avatar name={c.name} url={c.avatarUrl} id={c.id} size={96} />
          <div style={{ fontSize: 22, fontWeight: 600 }}>{c.name}</div>
          <div className="muted small">
            Community · {c.memberCount} Mitglieder · {c.groups.filter((g) => !g.isAnnouncement).length} Gruppen
          </div>
          {c.description && <div style={{ maxWidth: 560, whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>{c.description}</div>}
          <div className="row" style={{ gap: 8, marginTop: 6, flexWrap: 'wrap', justifyContent: 'center' }}>
            {isAdmin && c.inviteLink && (
              <button
                className="btn secondary small"
                onClick={async () => {
                  if (navigator.share) await navigator.share({ title: c.name, text: `Tritt der Community „${c.name}“ auf Verda bei:`, url: c.inviteLink! }).catch(() => {});
                  else {
                    await navigator.clipboard.writeText(c.inviteLink!).catch(() => {});
                    toast('Einladungslink kopiert', 'success');
                  }
                }}
              >
                <Share2 size={16} /> Einladen
              </button>
            )}
            <button className="btn secondary small" onClick={() => setMembers(true)}>
              <Users size={16} /> Mitglieder
            </button>
          </div>
        </div>

        {announcement && (
          <Section title="Ankündigungen">
            {groupRow(announcement)}
            <p className="tiny muted" style={{ padding: '0 16px 8px' }}>Nur Admins können hier schreiben. Alle Mitglieder der Community erhalten die Ankündigungen.</p>
          </Section>
        )}

        <Section title={`Deine Gruppen (${joined.length})`}>
          {joined.length === 0 && <p className="small muted" style={{ padding: '0 16px' }}>Du bist noch keiner Gruppe dieser Community beigetreten.</p>}
          {joined.map(groupRow)}
        </Section>

        {others.length > 0 && <Section title="Weitere Gruppen">{others.map(groupRow)}</Section>}

        {canAddGroups && (
          <Section>
            <SettingRow icon={<Plus size={18} />} title="Neue Gruppe erstellen" onClick={() => setNewGroup(true)} />
            <SettingRow icon={<Link2 size={18} />} title="Bestehende Gruppe hinzufügen" onClick={() => setLinkGroups(true)} />
          </Section>
        )}

        {isAdmin && c.inviteLink && (
          <Section title="Einladungslink">
            <SettingRow icon={<Copy size={18} />} title="Link kopieren" sub={c.inviteLink} onClick={() => void navigator.clipboard.writeText(c.inviteLink!).then(() => toast('Kopiert', 'success'))} />
            <SettingRow icon={<QrCode size={18} />} title="QR-Code anzeigen" onClick={() => setQr(true)} />
            <SettingRow
              icon={<RefreshCw size={18} />}
              title="Link zurücksetzen"
              onClick={async () => {
                if (!(await confirmDialog('Link zurücksetzen?', 'Der bisherige Link funktioniert danach nicht mehr.', { confirmLabel: 'Zurücksetzen' }))) return;
                const r = await api<{ link: string }>(`/communities/${c.id}/invite/reset`, { method: 'POST', body: {} });
                setC({ ...c, inviteLink: r.link });
              }}
            />
          </Section>
        )}

        <Section>
          {isAdmin && <SettingRow icon={<Pencil size={18} />} title="Community bearbeiten" onClick={() => setEdit(true)} />}
          {!isAdmin && <SettingRow icon={<Flag size={18} />} title="Community melden" danger onClick={() => void report('community', c.id)} />}
          {c.role !== 'owner' && (
            <SettingRow
              icon={<LogOut size={18} />}
              title="Community verlassen"
              danger
              onClick={async () => {
                if (!(await confirmDialog('Community verlassen?', 'Du verlässt auch alle Gruppen dieser Community.', { danger: true, confirmLabel: 'Verlassen' }))) return;
                await api(`/communities/${c.id}/leave`, { method: 'POST', body: {} });
                emit('communities:changed');
                await refreshChats().catch(() => {});
                nav('/communities');
              }}
            />
          )}
          {c.role === 'owner' && (
            <SettingRow
              icon={<Trash2 size={18} />}
              title="Community deaktivieren"
              sub="Die Gruppen bleiben als eigenständige Gruppen bestehen."
              danger
              onClick={async () => {
                if (!(await confirmDialog('Community deaktivieren?', 'Die Community wird aufgelöst. Die Gruppen bleiben bestehen, die Ankündigungsgruppe wird geschlossen.', { danger: true, confirmLabel: 'Deaktivieren' }))) return;
                await api(`/communities/${c.id}`, { method: 'DELETE' }).catch((e) => toast(errorText(e), 'error'));
                emit('communities:changed');
                nav('/communities');
              }}
            />
          )}
        </Section>
      </div>
      {header.menu && (
        <Menu
          x={header.menu.x}
          y={header.menu.y}
          onClose={header.close}
          items={[
            { label: 'Mitglieder', icon: <Users size={18} />, onClick: () => setMembers(true) },
            { label: 'Bearbeiten', icon: <Pencil size={18} />, hidden: !isAdmin, onClick: () => setEdit(true) },
            { label: 'Neue Gruppe', icon: <Plus size={18} />, hidden: !canAddGroups, onClick: () => setNewGroup(true) },
            { label: 'Melden', icon: <Flag size={18} />, hidden: isAdmin, onClick: () => void report('community', c.id) },
          ]}
        />
      )}
      {members && <MembersModal c={c} onClose={() => setMembers(false)} onChanged={() => void load()} />}
      {edit && <EditModal c={c} onClose={() => setEdit(false)} onSaved={(x) => (setC(x), emit('communities:changed'))} />}
      {newGroup && (
        <NewGroupModal
          communityId={c.id}
          onClose={() => setNewGroup(false)}
          onCreated={(chatId) => {
            setNewGroup(false);
            void load();
            nav(`/chats/${chatId}`);
          }}
        />
      )}
      {linkGroups && <LinkGroupsModal c={c} onClose={() => setLinkGroups(false)} onDone={() => void load()} />}
      {qr && c.inviteLink && (
        <Modal title={c.name} onClose={() => setQr(false)}>
          <div className="center">
            <QR value={c.inviteLink} />
          </div>
        </Modal>
      )}
    </div>
  );
}
