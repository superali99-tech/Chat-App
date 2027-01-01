import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Ban, Clock, Eye, Ghost, Image as ImageIcon, Info, Lock, PhoneOff, CircleDashed, Users, CheckCheck, ShieldCheck, Sparkles, UserPlus } from 'lucide-react';
import { api, ApiError, cachedGet, errorText } from '../../../lib/api';
import { blockUser } from '../../../lib/chatActions';
import { disappearingLabel, listTime, profileName } from '../../../lib/format';
import { toast, useApp, useChats } from '../../../lib/store';
import type { Me, PublicProfile } from '../../../lib/types';
import { Avatar, Modal, SettingRow, SkeletonList, Spinner, Toggle } from '../../../components/ui';
import { PeoplePicker } from '../../chats/NewChat';
import { Note, RadioList, savePrivacy } from './common';
import { usePlus } from '../../../lib/plus';
import { PlusCrown } from '../../plus/Plus';
import { GhostModal } from '../../plus/Looks';

type Vis = 'everyone' | 'contacts' | 'contacts_except' | 'nobody';
type ListKey = 'last_seen' | 'profile_photo' | 'about' | 'groups_add' | 'status_except' | 'status_only';

const VIS_LABEL: Record<string, string> = {
  everyone: 'Jeder',
  contacts: 'Meine Kontakte',
  contacts_except: 'Meine Kontakte, außer …',
  nobody: 'Niemand',
  only_share_with: 'Nur teilen mit …',
};
const VIS_OPTIONS: { value: Vis; label: string }[] = (['everyone', 'contacts', 'contacts_except', 'nobody'] as Vis[]).map((v) => ({ value: v, label: VIS_LABEL[v] }));

function ListPickerModal({ title, listKey, onClose }: { title: string; listKey: ListKey; onClose: () => void }) {
  const me = useApp((s) => s.me);
  const [sel, setSel] = useState<string[]>(me?.privacy.lists?.[listKey] ?? []);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    // make sure names of already selected people are known
    const missing = sel.filter((id) => !useChats.getState().profiles[id]);
    if (missing.length) Promise.all(missing.slice(0, 50).map((id) => api<PublicProfile>(`/users/${id}`).catch(() => null))).then((l) => useChats.getState().setProfiles(l.filter(Boolean) as PublicProfile[]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const save = async () => {
    setBusy(true);
    await savePrivacy({ lists: { ...(me?.privacy.lists ?? {}), [listKey]: sel } });
    setBusy(false);
    onClose();
  };
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <button className="btn" disabled={busy} onClick={() => void save()}>
          {busy && <Spinner size={16} />} Fertig ({sel.length})
        </button>
      }
    >
      <PeoplePicker selected={sel} onChange={setSel} />
    </Modal>
  );
}

interface VisEditorProps {
  title: string;
  field: 'lastSeen' | 'profilePhoto' | 'about' | 'groupsAdd';
  listKey: ListKey;
  options: { value: string; label: string }[];
  note?: string;
  extra?: React.ReactNode;
  onClose: () => void;
}

function VisEditor({ title, field, listKey, options, note, extra, onClose }: VisEditorProps) {
  const me = useApp((s) => s.me)!;
  const value = me.privacy[field] as string;
  const [pick, setPick] = useState(false);
  const count = me.privacy.lists?.[listKey]?.length ?? 0;
  return (
    <Modal title={title} onClose={onClose}>
      <RadioList
        name={field}
        value={value}
        options={options.map((o) => ({ ...o, sub: o.value === 'contacts_except' && value === 'contacts_except' ? `${count} ausgeschlossen` : undefined }))}
        onChange={(v) => {
          void savePrivacy({ [field]: v } as Partial<Me['privacy']>);
          if (v === 'contacts_except') setPick(true);
        }}
      />
      {value === 'contacts_except' && (
        <button className="btn secondary small" style={{ margin: '6px 18px' }} onClick={() => setPick(true)}>
          Ausgeschlossene Kontakte bearbeiten
        </button>
      )}
      {extra}
      {note && <Note>{note}</Note>}
      {pick && <ListPickerModal title="Kontakte ausschließen" listKey={listKey} onClose={() => setPick(false)} />}
    </Modal>
  );
}

function StatusEditor({ onClose }: { onClose: () => void }) {
  const me = useApp((s) => s.me)!;
  const v = me.privacy.statusAudience;
  const [pick, setPick] = useState<null | 'status_except' | 'status_only'>(null);
  return (
    <Modal title="Status-Datenschutz" onClose={onClose}>
      <p className="small muted" style={{ marginTop: 0 }}>
        Wer kann deine Status-Updates sehen? Änderungen gelten nicht für bereits gesendete Status.
      </p>
      <RadioList
        name="status"
        value={v}
        options={[
          { value: 'contacts', label: 'Meine Kontakte' },
          { value: 'contacts_except', label: 'Meine Kontakte, außer …', sub: `${me.privacy.lists?.status_except?.length ?? 0} ausgeschlossen` },
          { value: 'only_share_with', label: 'Nur teilen mit …', sub: `${me.privacy.lists?.status_only?.length ?? 0} ausgewählt` },
        ]}
        onChange={(x) => {
          void savePrivacy({ statusAudience: x });
          if (x === 'contacts_except') setPick('status_except');
          if (x === 'only_share_with') setPick('status_only');
        }}
      />
      <Note>Status-Updates werden auf dem Server gespeichert (nicht Ende-zu-Ende-verschlüsselt) und nach 24 Stunden gelöscht. Nur die gewählten Personen können sie abrufen.</Note>
      {pick && <ListPickerModal title={pick === 'status_except' ? 'Kontakte ausschließen' : 'Teilen mit'} listKey={pick} onClose={() => setPick(null)} />}
    </Modal>
  );
}

function DisappearingEditor({ onClose }: { onClose: () => void }) {
  const me = useApp((s) => s.me)!;
  return (
    <Modal title="Standarddauer für neue Chats" onClose={onClose}>
      <p className="small muted" style={{ marginTop: 0 }}>
        Neue Einzelchats starten mit dieser Dauer für selbstlöschende Nachrichten. Bestehende Chats bleiben unverändert.
      </p>
      <RadioList
        name="disappearing"
        value={me.privacy.disappearingDefault}
        options={[0, 86400, 7 * 86400, 90 * 86400].map((s) => ({ value: s, label: disappearingLabel(s) }))}
        onChange={(s) => void savePrivacy({ disappearingDefault: s })}
      />
    </Modal>
  );
}

function BlockedModal({ onClose }: { onClose: () => void }) {
  const [list, setList] = useState<{ userId: string; blockedAt: string; profile?: PublicProfile }[] | null>(() => cachedGet('/blocks') ?? null);
  const [adding, setAdding] = useState(false);
  const [sel, setSel] = useState<string[]>([]);
  const load = useCallback(() => {
    api('/blocks', { cache: true })
      .then(setList)
      .catch((e) => {
        if (!(e instanceof ApiError && e.status === 0)) toast(errorText(e), 'error');
        setList((l) => l ?? []);
      });
  }, []);
  useEffect(load, [load]);
  const unblock = async (id: string) => {
    await blockUser(id, false).catch((e) => toast(errorText(e), 'error'));
    load();
  };
  const block = async () => {
    for (const id of sel) await api(`/blocks/${id}`, { method: 'POST' }).catch(() => {});
    setSel([]);
    setAdding(false);
    toast('Blockiert', 'success');
    load();
  };
  if (adding)
    return (
      <Modal
        title="Kontakt blockieren"
        onClose={() => setAdding(false)}
        footer={
          <button className="btn danger" disabled={!sel.length} onClick={() => void block()}>
            Blockieren ({sel.length})
          </button>
        }
      >
        <PeoplePicker selected={sel} onChange={setSel} exclude={list?.map((b) => b.userId)} />
      </Modal>
    );
  return (
    <Modal title="Blockierte Kontakte" onClose={onClose}>
      <button className="list-item" onClick={() => setAdding(true)}>
        <UserPlus size={20} color="var(--brand)" />
        <div className="body">
          <div className="name">Hinzufügen</div>
        </div>
      </button>
      {!list && <SkeletonList rows={2} />}
      {list && !list.length && <p className="muted small">Keine blockierten Kontakte.</p>}
      {list?.map((b) => (
        <div key={b.userId} className="list-item">
          <Avatar name={profileName(b.profile)} url={b.profile?.avatarThumbUrl ?? b.profile?.avatarUrl} id={b.userId} size={40} />
          <div className="body">
            <div className="name">{profileName(b.profile)}</div>
            <div className="tiny muted">Blockiert {listTime(b.blockedAt)}</div>
          </div>
          <button className="btn secondary small" onClick={() => void unblock(b.userId)}>
            Freigeben
          </button>
        </div>
      ))}
      <Note>Blockierte Kontakte können dich nicht anrufen, dir keine Nachrichten senden, deinen Status, „Zuletzt online“ und Profiländerungen nicht sehen.</Note>
    </Modal>
  );
}

export default function PrivacySection() {
  const me = useApp((s) => s.me);
  const nav = useNavigate();
  const [edit, setEdit] = useState<null | 'lastSeen' | 'profilePhoto' | 'about' | 'groupsAdd' | 'status' | 'disappearing' | 'blocked'>(null);
  const plus = usePlus();
  const settings = useApp((s) => s.me?.settings);
  const [ghost, setGhost] = useState(false);
  const [blockedCount, setBlockedCount] = useState<number | null>(() => cachedGet<unknown[]>('/blocks')?.length ?? null);
  useEffect(() => {
    if (edit === null)
      api<unknown[]>('/blocks', { cache: true })
        .then((l) => setBlockedCount(l.length))
        .catch(() => {});
  }, [edit]);
  if (!me) return null;
  const p = me.privacy;

  return (
    <div className="settings-page">
      <div className="settings-group">
        <div className="section-title">Wer kann meine persönlichen Informationen sehen?</div>
        <SettingRow icon={<Clock size={20} />} title="Zuletzt online und online" sub={`${VIS_LABEL[p.lastSeen]}${p.online === 'same_as_last_seen' ? ' · Online wie „Zuletzt online“' : ' · Online: Jeder'}`} onClick={() => setEdit('lastSeen')} />
        <SettingRow icon={<ImageIcon size={20} />} title="Profilbild" sub={VIS_LABEL[p.profilePhoto]} onClick={() => setEdit('profilePhoto')} />
        <SettingRow icon={<Info size={20} />} title="Info" sub={VIS_LABEL[p.about]} onClick={() => setEdit('about')} />
        <SettingRow icon={<CircleDashed size={20} />} title="Status" sub={VIS_LABEL[p.statusAudience]} onClick={() => setEdit('status')} />
        <SettingRow
          icon={<CheckCheck size={20} />}
          title="Lesebestätigungen"
          sub="Wenn deaktiviert, sendest und empfängst du keine Lesebestätigungen. In Gruppen werden sie immer gesendet."
          right={<Toggle on={p.readReceipts} onChange={(v) => void savePrivacy({ readReceipts: v })} label="Lesebestätigungen" />}
        />
      </div>

      {plus.offered && (
        <div className="settings-group">
          <SettingRow
            icon={<Ghost size={20} />}
            title={
              <span className="row" style={{ gap: 6 }}>
                Unsichtbar-Modus {!plus.active && <PlusCrown size={13} />}
              </span>
            }
            sub={plus.active && (settings?.ghostTyping || settings?.ghostStatus) ? [settings.ghostTyping && 'Tippen verborgen', settings.ghostStatus && 'Status unerkannt'].filter(Boolean).join(' · ') : 'Tippen verbergen, Status unerkannt ansehen'}
            onClick={() => setGhost(true)}
          />
        </div>
      )}
      {ghost && <GhostModal onClose={() => setGhost(false)} />}

      <div className="settings-group">
        <div className="section-title">Nachrichten und Gruppen</div>
        <SettingRow icon={<Eye size={20} />} title="Standarddauer für selbstlöschende Nachrichten" sub={disappearingLabel(p.disappearingDefault)} onClick={() => setEdit('disappearing')} />
        <SettingRow icon={<Users size={20} />} title="Gruppen" sub={`Wer kann mich hinzufügen: ${VIS_LABEL[p.groupsAdd]}`} onClick={() => setEdit('groupsAdd')} />
      </div>

      <div className="settings-group">
        <div className="section-title">Anrufe</div>
        <SettingRow
          icon={<PhoneOff size={20} />}
          title="Unbekannte Anrufer stummschalten"
          sub="Anrufe von Nummern, die nicht in deinen Kontakten sind, klingeln nicht, erscheinen aber in der Anrufliste."
          right={<Toggle on={p.silenceUnknownCallers} onChange={(v) => void savePrivacy({ silenceUnknownCallers: v })} label="Unbekannte Anrufer stummschalten" />}
        />
        <SettingRow
          icon={<ShieldCheck size={20} />}
          title="IP-Adresse in Anrufen schützen"
          sub="Alle Anrufe werden über den Relay-Server geleitet, damit Gesprächspartner deine IP-Adresse nicht sehen. Kann die Qualität leicht verringern. Erfordert einen TURN-Server des Betreibers."
          right={<Toggle on={p.protectIpInCalls} onChange={(v) => void savePrivacy({ protectIpInCalls: v })} label="IP-Adresse schützen" />}
        />
      </div>

      <div className="settings-group">
        <SettingRow icon={<Ban size={20} />} title="Blockierte Kontakte" sub={blockedCount === null ? '' : blockedCount ? String(blockedCount) : 'Keine'} onClick={() => setEdit('blocked')} />
        <SettingRow icon={<Lock size={20} />} title="App-Sperre und gesperrte Chats" sub="In „Sicherheit“" onClick={() => nav('/settings/security')} />
        <SettingRow icon={<Sparkles size={20} />} title="KI-Assistent" sub="Einwilligung und Datenschutzhinweise" onClick={() => nav('/settings/ai')} />
      </div>
      <Note>Persönliche Nachrichten und Anrufe sind Ende-zu-Ende-verschlüsselt. Weder der Betreiber noch Administratoren können sie lesen oder anhören.</Note>

      {edit === 'lastSeen' && (
        <VisEditor
          title="Zuletzt online und online"
          field="lastSeen"
          listKey="last_seen"
          options={VIS_OPTIONS}
          onClose={() => setEdit(null)}
          note="Wenn du nicht teilst, wann du zuletzt online warst, kannst du das auch bei anderen nicht sehen."
          extra={
            <>
              <div className="section-title">Wer kann sehen, wenn ich online bin?</div>
              <RadioList
                name="online"
                value={p.online}
                options={[
                  { value: 'everyone', label: 'Jeder' },
                  { value: 'same_as_last_seen', label: 'Wie „Zuletzt online“' },
                ]}
                onChange={(v) => void savePrivacy({ online: v })}
              />
            </>
          }
        />
      )}
      {edit === 'profilePhoto' && <VisEditor title="Profilbild" field="profilePhoto" listKey="profile_photo" options={VIS_OPTIONS} onClose={() => setEdit(null)} />}
      {edit === 'about' && <VisEditor title="Info" field="about" listKey="about" options={VIS_OPTIONS} onClose={() => setEdit(null)} />}
      {edit === 'groupsAdd' && (
        <VisEditor
          title="Wer kann mich zu Gruppen hinzufügen?"
          field="groupsAdd"
          listKey="groups_add"
          options={VIS_OPTIONS.filter((o) => o.value !== 'nobody')}
          note="Admins, die dich nicht direkt hinzufügen dürfen, können dir stattdessen eine Einladung schicken."
          onClose={() => setEdit(null)}
        />
      )}
      {edit === 'status' && <StatusEditor onClose={() => setEdit(null)} />}
      {edit === 'disappearing' && <DisappearingEditor onClose={() => setEdit(null)} />}
      {edit === 'blocked' && <BlockedModal onClose={() => setEdit(null)} />}
    </div>
  );
}
