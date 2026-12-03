import { useEffect, useState } from 'react';
import { Search, UserPlus, Users, X } from 'lucide-react';
import { api, errorText } from '../../lib/api';
import { searchUsers } from '../../lib/contacts';
import { fmtDate, profileName } from '../../lib/format';
import { toast, useApp } from '../../lib/store';
import type { PublicProfile } from '../../lib/types';
import { Avatar, EmptyState, Modal, Spinner, confirmDialog } from '../../components/ui';
import { Card, LoadError, Loading, useDebounced, useLoad } from '../admin/common';
import { useBiz } from './BusinessApp';

type StaffRole = 'manager' | 'agent';
interface Member {
  userId: string;
  role: StaffRole;
  createdAt: string;
  profile?: PublicProfile;
}

const ROLE_INFO: Record<StaffRole, [string, string]> = {
  manager: ['Manager', 'Bestellungen, Katalog, Kunden, Labels und Statistiken'],
  agent: ['Agent', 'Bestellungen und Kunden (Notizen und Labels)'],
};

export default function Team() {
  const { role, businessName } = useBiz();
  const me = useApp((s) => s.me);
  const list = useLoad(() => api<Member[]>('/business/staff'), []);
  const [adding, setAdding] = useState(false);
  const owner = role === 'owner';
  const members = list.data ?? [];

  const setRole = async (m: Member, r: StaffRole) => {
    try {
      await api('/business/staff', { body: { userId: m.userId, role: r } });
      toast('Rolle geändert', 'success');
      list.reload();
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  const remove = async (m: Member) => {
    const name = profileName(m.profile, 'Dieses Mitglied');
    if (!(await confirmDialog(`${name} aus dem Team entfernen?`, `${name} hat danach keinen Zugriff mehr auf Bestellungen und Kunden von „${businessName}“.`, { danger: true, confirmLabel: 'Entfernen' }))) return;
    try {
      await api(`/business/staff/${m.userId}`, { method: 'DELETE' });
      list.reload();
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };

  return (
    <div className="admin-page form-page">
      <Card title="Rollen">
        <ul className="plain-list role-list">
          <li>
            <b>Inhaber</b> – alles, auch Profil, automatische Nachrichten, Verifizierung und Team
          </li>
          {(Object.keys(ROLE_INFO) as StaffRole[]).map((r) => (
            <li key={r}>
              <b>{ROLE_INFO[r][0]}</b> – {ROLE_INFO[r][1]}
            </li>
          ))}
        </ul>
        <p className="tiny muted" style={{ marginBottom: 0 }}>
          Chats bleiben Ende-zu-Ende-verschlüsselt: Teammitglieder lesen nicht die Chats des Inhabers mit, sondern schreiben Kundschaft aus ihrem eigenen Konto an.
        </p>
      </Card>

      <Card
        title={`Team (${members.length + 1})`}
        actions={
          owner && (
            <button className="btn small" onClick={() => setAdding(true)}>
              <UserPlus size={15} /> Mitglied hinzufügen
            </button>
          )
        }
      >
        {list.error && <LoadError error={list.error} retry={list.reload} />}
        {!list.data && !list.error && <Loading />}
        {list.data && (
          <ul className="plain-list member-list">
            {owner && me && (
              <li className="row">
                <Avatar name={me.displayName || 'Du'} url={me.avatarThumbUrl ?? me.avatarUrl} id={me.id} size={38} />
                <div className="grow" style={{ minWidth: 0 }}>
                  <div className="ellipsis">{me.displayName || 'Du'} (du)</div>
                  <div className="tiny muted">Inhaber</div>
                </div>
              </li>
            )}
            {members.map((m) => {
              const name = m.profile ? profileName(m.profile) : 'Unbekannt';
              const self = m.userId === me?.id;
              return (
                <li key={m.userId} className="row">
                  <Avatar name={name} url={m.profile?.avatarThumbUrl ?? m.profile?.avatarUrl} id={m.userId} size={38} />
                  <div className="grow" style={{ minWidth: 0 }}>
                    <div className="ellipsis">
                      {name}
                      {self && ' (du)'}
                    </div>
                    <div className="tiny muted">
                      {ROLE_INFO[m.role][0]} · seit {fmtDate(m.createdAt)}
                    </div>
                  </div>
                  {owner && (
                    <>
                      <select className="select small-select" value={m.role} onChange={(e) => void setRole(m, e.target.value as StaffRole)} aria-label={`Rolle von ${name}`}>
                        <option value="manager">Manager</option>
                        <option value="agent">Agent</option>
                      </select>
                      <button className="icon-btn" onClick={() => void remove(m)} aria-label={`${name} entfernen`} title="Entfernen">
                        <X size={17} />
                      </button>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {list.data && !members.length && owner && (
          <p className="small muted" style={{ marginBottom: 0 }}>
            Noch niemand im Team. Füge Personen hinzu, die bei Bestellungen und Kunden helfen.
          </p>
        )}
      </Card>
      {adding && (
        <AddMember
          existing={new Set(members.map((m) => m.userId))}
          onClose={() => setAdding(false)}
          onAdded={() => {
            setAdding(false);
            list.reload();
          }}
        />
      )}
    </div>
  );
}

function AddMember({ existing, onClose, onAdded }: { existing: Set<string>; onClose: () => void; onAdded: () => void }) {
  const me = useApp((s) => s.me);
  const [term, setTerm] = useState('');
  const q = useDebounced(term, 300);
  const [results, setResults] = useState<PublicProfile[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [picked, setPicked] = useState<PublicProfile | null>(null);
  const [role, setRole] = useState<StaffRole>('agent');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    if (q.trim().length < 2) {
      setResults(null);
      return;
    }
    setSearching(true);
    searchUsers(q)
      .then((r) => alive && setResults(r.filter((p) => p.id !== me?.id && !p.deleted)))
      .catch((e) => alive && (toast(errorText(e), 'error'), setResults([])))
      .finally(() => alive && setSearching(false));
    return () => {
      alive = false;
    };
  }, [q, me?.id]);

  const add = async () => {
    if (!picked) return;
    setBusy(true);
    try {
      await api('/business/staff', { body: { userId: picked.id, role } });
      toast(`${profileName(picked)} wurde hinzugefügt`, 'success');
      onAdded();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Mitglied hinzufügen"
      onClose={onClose}
      footer={
        <>
          <button className="btn secondary" onClick={onClose}>
            Abbrechen
          </button>
          <button className="btn" disabled={!picked || busy} onClick={() => void add()}>
            {busy && <Spinner size={16} />} Hinzufügen
          </button>
        </>
      }
    >
      {picked ? (
        <div className="row" style={{ gap: 10, marginBottom: 12 }}>
          <Avatar name={profileName(picked)} url={picked.avatarThumbUrl ?? picked.avatarUrl} id={picked.id} size={40} />
          <div className="grow" style={{ minWidth: 0 }}>
            <div className="ellipsis">{profileName(picked)}</div>
            <div className="tiny muted">{picked.username ? `@${picked.username}` : picked.phone}</div>
          </div>
          <button className="btn ghost small" onClick={() => setPicked(null)}>
            Ändern
          </button>
        </div>
      ) : (
        <>
          <div className="search" style={{ margin: '0 0 8px' }}>
            <Search size={17} />
            <input autoFocus placeholder="Name, @Benutzername oder Telefonnummer" value={term} onChange={(e) => setTerm(e.target.value)} aria-label="Person suchen" />
            {searching && <Spinner size={16} />}
          </div>
          {results && !results.length && !searching && <EmptyState icon={<Users size={30} />} title="Niemand gefunden" text="Suche nach dem genauen Benutzernamen oder der Telefonnummer." />}
          <ul className="plain-list pick-list">
            {results?.map((p) => (
              <li key={p.id}>
                <button className="row" disabled={existing.has(p.id)} onClick={() => setPicked(p)}>
                  <Avatar name={profileName(p)} url={p.avatarThumbUrl ?? p.avatarUrl} id={p.id} size={36} />
                  <span className="grow" style={{ minWidth: 0, textAlign: 'left' }}>
                    <span className="ellipsis" style={{ display: 'block' }}>
                      {profileName(p)}
                    </span>
                    <span className="tiny muted">{existing.has(p.id) ? 'Bereits im Team' : p.username ? `@${p.username}` : p.phone}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <fieldset className="field" style={{ border: 0, padding: 0, margin: '8px 0 0' }}>
        <legend className="small" style={{ marginBottom: 6 }}>
          Rolle
        </legend>
        {(Object.keys(ROLE_INFO) as StaffRole[]).map((r) => (
          <label key={r} className="radio-row">
            <input type="radio" name="staff-role" checked={role === r} onChange={() => setRole(r)} />
            <span>
              <b>{ROLE_INFO[r][0]}</b>
              <br />
              <span className="small muted">{ROLE_INFO[r][1]}</span>
            </span>
          </label>
        ))}
      </fieldset>
    </Modal>
  );
}
