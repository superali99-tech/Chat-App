import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Camera, Check, NotebookPen, QrCode, Search, UserPlus, Users, Users2, BookUser } from 'lucide-react';
import { Avatar, Modal, Spinner } from '../../components/ui';
import { importContacts, saveContact, searchUsers, useContacts, type Contact } from '../../lib/contacts';
import { openDirectChat, openSelfChat } from '../../lib/chatActions';
import { api, errorText } from '../../lib/api';
import { profileName, disappearingLabel } from '../../lib/format';
import { useApp, useChats, toast } from '../../lib/store';
import type { ChatSummary, PublicProfile } from '../../lib/types';
import { COUNTRIES, flag, guessCountry } from '../../lib/countries';
import { QrScanner } from '../../components/QrScanner';
import { useT } from '../../i18n';

/** People you can pick: contacts on Verda + people you chatted with + search results. */
function usePeople(query: string) {
  const contacts = useContacts((s) => s.list);
  const loaded = useContacts((s) => s.loaded);
  const chats = useChats((s) => s.chats);
  const myId = useApp((s) => s.userId);
  const [found, setFound] = useState<PublicProfile[]>([]);
  const [searching, setSearching] = useState(false);
  useEffect(() => {
    if (!loaded) void useContacts.getState().load().catch(() => {});
  }, [loaded]);
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setFound([]);
      return;
    }
    setSearching(true);
    const h = setTimeout(() => {
      searchUsers(q)
        .then(setFound)
        .catch(() => setFound([]))
        .finally(() => setSearching(false));
    }, 300);
    return () => clearTimeout(h);
  }, [query]);
  const people = useMemo(() => {
    const map = new Map<string, PublicProfile>();
    for (const c of contacts) if (c.profile && c.userId !== myId) map.set(c.profile.id, c.profile);
    for (const ch of Object.values(chats)) if (ch.peer && ch.peer.id !== myId && !ch.peer.deleted) map.set(ch.peer.id, map.get(ch.peer.id) ?? ch.peer);
    for (const p of found) if (p.id !== myId) map.set(p.id, p);
    const q = query.trim().toLowerCase();
    return [...map.values()]
      .filter((p) => !q || profileName(p).toLowerCase().includes(q) || (p.phone ?? '').includes(q.replace(/\s/g, '')) || (p.username ?? '').toLowerCase().includes(q.replace(/^@/, '')) || found.some((f) => f.id === p.id))
      .sort((a, b) => profileName(a).localeCompare(profileName(b)));
  }, [contacts, chats, found, query, myId]);
  const invitable = contacts.filter((c) => !c.userId && (!query || c.name.toLowerCase().includes(query.toLowerCase())));
  return { people, invitable, searching };
}

export function NewChatModal({ onClose, onNewGroup }: { onClose: () => void; onNewGroup: () => void }) {
  const t = useT();
  const nav = useNavigate();
  const [query, setQuery] = useState('');
  const [addContact, setAddContact] = useState(false);
  const [scan, setScan] = useState(false);
  const { people, invitable, searching } = usePeople(query);
  const open = async (userId: string) => {
    const id = await openDirectChat(userId);
    if (id) {
      onClose();
      nav(`/chats/${id}`);
    }
  };
  return (
    <Modal title={t('Neuer Chat')} onClose={onClose}>
      <div className="search" style={{ margin: '0 0 10px' }}>
        <Search size={17} />
        <input autoFocus placeholder="Name, Nummer oder @Benutzername" value={query} onChange={(e) => setQuery(e.target.value)} />
        {searching && <Spinner size={16} />}
      </div>
      {!query && (
        <>
          <button className="list-item" onClick={onNewGroup}>
            <div className="avatar" style={{ width: 42, height: 42 }}>
              <Users size={20} />
            </div>
            <div className="body name">{t('Neue Gruppe')}</div>
          </button>
          <button className="list-item" onClick={() => { onClose(); nav('/communities?new=1'); }}>
            <div className="avatar" style={{ width: 42, height: 42 }}>
              <Users2 size={20} />
            </div>
            <div className="body name">{t('Neue Community')}</div>
          </button>
          <button className="list-item" onClick={() => setAddContact(true)}>
            <div className="avatar" style={{ width: 42, height: 42 }}>
              <UserPlus size={20} />
            </div>
            <div className="body name">{t('Neuer Kontakt')}</div>
          </button>
          <button className="list-item" onClick={() => setScan(true)}>
            <div className="avatar" style={{ width: 42, height: 42 }}>
              <QrCode size={20} />
            </div>
            <div className="body name">QR-Code scannen</div>
          </button>
          <button
            className="list-item"
            onClick={async () => {
              const n = await importContacts().catch((e) => {
                toast(errorText(e), 'error');
                return 0;
              });
              if (n) toast(`${n} Kontakte synchronisiert`, 'success');
            }}
          >
            <div className="avatar" style={{ width: 42, height: 42 }}>
              <BookUser size={20} />
            </div>
            <div className="body">
              <div className="name">Kontakte importieren</div>
              <div className="tiny muted">Adressbuch oder vCard-Datei (.vcf)</div>
            </div>
          </button>
          <button
            className="list-item"
            onClick={async () => {
              const id = await openSelfChat();
              onClose();
              nav(`/chats/${id}`);
            }}
          >
            <div className="avatar" style={{ width: 42, height: 42 }}>
              <NotebookPen size={20} />
            </div>
            <div className="body">
              <div className="name">Notizen an mich</div>
              <div className="tiny muted">Nachrichten an dich selbst</div>
            </div>
          </button>
          <div className="section-title">Kontakte auf Verda</div>
        </>
      )}
      {people.map((p) => (
        <button key={p.id} className="list-item" onClick={() => open(p.id)}>
          <Avatar name={profileName(p)} url={p.avatarThumbUrl ?? p.avatarUrl} id={p.id} size={42} />
          <div className="body">
            <div className="name">{profileName(p)}</div>
            <div className="tiny muted ellipsis">{p.about ?? (p.username ? `@${p.username}` : p.phone)}</div>
          </div>
        </button>
      ))}
      {query.trim().length >= 2 && !people.length && !searching && <p className="muted small">Niemand gefunden. Suche nach der vollständigen Telefonnummer (mit Vorwahl) oder einem Benutzernamen.</p>}
      {invitable.length > 0 && (
        <>
          <div className="section-title">Zu Verda einladen</div>
          {invitable.slice(0, 50).map((c) => (
            <InviteRow key={c.phone} c={c} />
          ))}
        </>
      )}
      {addContact && <AddContactModal onClose={() => setAddContact(false)} onDone={(uid) => uid && open(uid)} />}
      {scan && (
        <QrScanner
          onClose={() => setScan(false)}
          onResult={(text) => {
            setScan(false);
            const m = text.match(/\/u\/([a-f0-9]+)/) ?? text.match(/^verda-contact:([a-f0-9]+)/);
            if (m) {
              onClose();
              nav(`/u/${m[1]}`);
            } else if (/\/(join|community|c|call)\//.test(text)) {
              onClose();
              nav(new URL(text).pathname);
            } else toast('Unbekannter QR-Code', 'error');
          }}
        />
      )}
    </Modal>
  );
}

function InviteRow({ c }: { c: Contact }) {
  return (
    <div className="list-item">
      <Avatar name={c.name} id={c.phone} size={42} />
      <div className="body">
        <div className="name">{c.name}</div>
        <div className="tiny muted">{c.phone}</div>
      </div>
      <button
        className="btn small ghost"
        onClick={async () => {
          const { text } = await api<{ text: string }>('/contacts/invite-text');
          if (navigator.share) await navigator.share({ text }).catch(() => {});
          else {
            window.open(`sms:${c.phone}?body=${encodeURIComponent(text)}`);
          }
        }}
      >
        Einladen
      </button>
    </div>
  );
}

export function AddContactModal({ onClose, onDone, initialPhone = '', initialName = '' }: { onClose: () => void; onDone?: (userId: string | null) => void; initialPhone?: string; initialName?: string }) {
  const [name, setName] = useState(initialName);
  const [country, setCountry] = useState(guessCountry());
  const [phone, setPhone] = useState(initialPhone);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const dial = COUNTRIES.find((c) => c.iso === country)?.dial;
      const full = phone.trim().startsWith('+') ? phone.trim() : `+${dial}${phone.replace(/^0+/, '').replace(/\D/g, '')}`;
      const r = await saveContact(full, name.trim(), { country });
      toast(r.userId ? `${name} ist auf Verda` : `${name} gespeichert – noch nicht auf Verda`, 'success');
      onClose();
      onDone?.(r.userId);
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title="Neuer Kontakt" onClose={onClose} footer={<button className="btn" disabled={busy || !name.trim() || phone.replace(/\D/g, '').length < 4} onClick={save}>Speichern</button>}>
      <div className="field">
        <label>Name</label>
        <input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="field">
        <label>Telefonnummer</label>
        <div className="phone-row">
          <select className="select" value={country} onChange={(e) => setCountry(e.target.value)}>
            {COUNTRIES.map((c) => (
              <option key={c.iso} value={c.iso}>
                {flag(c.iso)} +{c.dial}
              </option>
            ))}
          </select>
          <input className="input" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Nummer" />
        </div>
      </div>
      <p className="tiny muted">Kontakte werden mit deinem Konto synchronisiert, damit sie auf allen deinen Geräten verfügbar sind.</p>
    </Modal>
  );
}

export function PeoplePicker({ selected, onChange, exclude = [] }: { selected: string[]; onChange: (ids: string[]) => void; exclude?: string[] }) {
  const [query, setQuery] = useState('');
  const { people, searching } = usePeople(query);
  const profiles = useChats((s) => s.profiles);
  const toggle = (id: string) => onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  return (
    <div>
      {selected.length > 0 && (
        <div className="chips" style={{ padding: '0 0 8px', flexWrap: 'wrap' }}>
          {selected.map((id) => (
            <button key={id} className="chip active" onClick={() => toggle(id)}>
              {profileName(profiles[id])} ✕
            </button>
          ))}
        </div>
      )}
      <div className="search" style={{ margin: '0 0 8px' }}>
        <Search size={17} />
        <input autoFocus placeholder="Name, Nummer oder @Benutzername" value={query} onChange={(e) => setQuery(e.target.value)} />
        {searching && <Spinner size={16} />}
      </div>
      {people
        .filter((p) => !exclude.includes(p.id))
        .map((p) => (
          <button
            key={p.id}
            className="list-item"
            onClick={() => {
              useChats.getState().setProfiles([p]);
              toggle(p.id);
            }}
          >
            <Avatar name={profileName(p)} url={p.avatarThumbUrl ?? p.avatarUrl} id={p.id} size={40} />
            <div className="body">
              <div className="name">{profileName(p)}</div>
              <div className="tiny muted ellipsis">{p.about ?? p.phone ?? ''}</div>
            </div>
            <span className={`check${selected.includes(p.id) ? ' on' : ''}`}>{selected.includes(p.id) && <Check size={14} />}</span>
          </button>
        ))}
    </div>
  );
}

export function NewGroupModal({ onClose, communityId, onCreated }: { onClose: () => void; communityId?: string; onCreated?: (chatId: string) => void }) {
  const nav = useNavigate();
  const [step, setStep] = useState<'members' | 'details'>('members');
  const [members, setMembers] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [disappearing, setDisappearing] = useState(0);
  const [avatar, setAvatar] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const create = async () => {
    setBusy(true);
    try {
      const r = await api<{ chat: ChatSummary; notAdded: string[] }>('/chats/group', { body: { name: name.trim(), description, memberIds: members, disappearingSeconds: disappearing, communityId } });
      useChats.getState().upsertChat(r.chat);
      if (avatar) {
        const fd = new FormData();
        fd.append('file', avatar);
        await api(`/chats/${r.chat.id}/avatar`, { method: 'POST', form: fd }).catch(() => {});
      }
      if (r.notAdded.length) toast(`${r.notAdded.length} Person(en) konnten wegen ihrer Datenschutzeinstellungen nicht hinzugefügt werden. Sende ihnen den Einladungslink.`);
      onClose();
      onCreated?.(r.chat.id);
      nav(`/chats/${r.chat.id}`);
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={step === 'members' ? 'Mitglieder hinzufügen' : 'Neue Gruppe'}
      onClose={onClose}
      footer={
        step === 'members' ? (
          <button className="btn" onClick={() => setStep('details')}>
            Weiter ({members.length})
          </button>
        ) : (
          <>
            <button className="btn secondary" onClick={() => setStep('members')}>
              Zurück
            </button>
            <button className="btn" disabled={!name.trim() || busy} onClick={create}>
              {busy ? <Spinner size={18} /> : 'Erstellen'}
            </button>
          </>
        )
      }
    >
      {step === 'members' ? (
        <PeoplePicker selected={members} onChange={setMembers} />
      ) : (
        <>
          <div className="row" style={{ marginBottom: 14 }}>
            <button className="icon-btn" style={{ width: 64, height: 64, background: 'var(--bg-input)' }} onClick={() => file.current?.click()} aria-label="Gruppenbild">
              {avatar ? <img src={URL.createObjectURL(avatar)} style={{ width: 64, height: 64, borderRadius: '50%', objectFit: 'cover' }} alt="" /> : <Camera size={24} />}
            </button>
            <input ref={file} type="file" accept="image/*" hidden onChange={(e) => setAvatar(e.target.files?.[0] ?? null)} />
            <input className="input" autoFocus placeholder="Gruppenname" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="field">
            <label>Beschreibung (optional)</label>
            <textarea className="textarea" value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
          <div className="field">
            <label>Selbstlöschende Nachrichten</label>
            <select className="select" value={disappearing} onChange={(e) => setDisappearing(Number(e.target.value))}>
              {[0, 86400, 7 * 86400, 90 * 86400].map((s) => (
                <option key={s} value={s}>
                  {disappearingLabel(s)}
                </option>
              ))}
            </select>
          </div>
          <p className="tiny muted">Gruppen können bis zu 1024 Mitglieder haben. Nachrichten sind Ende-zu-Ende-verschlüsselt (Sender Keys).</p>
        </>
      )}
    </Modal>
  );
}
