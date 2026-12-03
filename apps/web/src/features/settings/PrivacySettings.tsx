/** Privacy page: visibility, read receipts, lists, blocked contacts, app lock, locked chats, AI consent. */
import { useEffect, useState } from 'react';
import { Ban, Fingerprint, Lock, ShieldCheck, Sparkles, Timer, UserX, Eye, PhoneOff, Globe, MessageSquareLock } from 'lucide-react';
import { api, errorText } from '../../lib/api';
import { on } from '../../lib/bus';
import { toast, useApp, useChats } from '../../lib/store';
import { profileName, disappearingLabel } from '../../lib/format';
import { blockUser } from '../../lib/chatActions';
import { aiStatus, setAiConsent, ensureAiConsent, type AiStatus } from '../../lib/ai';
import { biometricsAvailable, getLockConfig, hashSecret, registerBiometric, setLockConfig, type AppLockConfig } from '../../lib/applock';
import { Avatar, Modal, Section, SettingRow, Spinner, Toggle, confirmDialog, promptDialog } from '../../components/ui';
import { PeoplePicker } from '../chats/NewChat';
import { OtpInput } from '../auth/AuthFlow';
import { AUDIENCE_LABEL, Page, RadioList, saveSettings, savePrivacy, relTime } from './common';
import type { PublicProfile } from '../../lib/types';

type Field = 'lastSeen' | 'online' | 'profilePhoto' | 'about' | 'statusAudience' | 'groupsAdd';

const FIELDS: { key: Field; title: string; options: string[]; list?: Record<string, string> }[] = [
  { key: 'lastSeen', title: 'Zuletzt online', options: ['everyone', 'contacts', 'contacts_except', 'nobody'], list: { contacts_except: 'last_seen' } },
  { key: 'online', title: 'Wer sehen kann, wenn ich online bin', options: ['everyone', 'same_as_last_seen'] },
  { key: 'profilePhoto', title: 'Profilbild', options: ['everyone', 'contacts', 'contacts_except', 'nobody'], list: { contacts_except: 'profile_photo' } },
  { key: 'about', title: 'Info', options: ['everyone', 'contacts', 'contacts_except', 'nobody'], list: { contacts_except: 'about' } },
  { key: 'statusAudience', title: 'Status', options: ['contacts', 'contacts_except', 'only_share_with'], list: { contacts_except: 'status_except', only_share_with: 'status_only' } },
  { key: 'groupsAdd', title: 'Gruppen', options: ['everyone', 'contacts', 'contacts_except'], list: { contacts_except: 'groups_add' } },
];

const FIELD_HINT: Partial<Record<Field, string>> = {
  lastSeen: 'Wenn du „Zuletzt online“ nicht teilst, kannst du ihn bei anderen auch nicht sehen.',
  online: 'Wer deinen Online-Status sehen kann.',
  groupsAdd: 'Wer dich zu Gruppen hinzufügen darf. Alle anderen müssen dir eine Einladung senden.',
  statusAudience: 'Änderungen gelten nicht für Status-Updates, die du bereits gesendet hast.',
};

const TIMERS = [0, 86400, 7 * 86400, 90 * 86400];

export function PrivacySettings() {
  const me = useApp((s) => s.me)!;
  const [field, setField] = useState<Field | null>(null);
  const [timer, setTimer] = useState(false);
  const [blocked, setBlocked] = useState<{ userId: string; profile: PublicProfile }[] | null>(null);
  const [showBlocked, setShowBlocked] = useState(false);
  const [lock, setLock] = useState(false);
  const [ai, setAi] = useState<AiStatus | null>(null);
  const [lockCfg, setLockCfg] = useState<AppLockConfig | null>(null);
  const p = me.privacy;

  const loadBlocked = () => api('/blocks').then(setBlocked, () => setBlocked([]));
  useEffect(() => {
    void loadBlocked();
    aiStatus(true).then(setAi, () => {});
    getLockConfig().then(setLockCfg, () => {});
    const off = on('ws:blocks:update', () => void loadBlocked());
    const reload = () => void getLockConfig().then(setLockCfg);
    window.addEventListener('verda:applock', reload);
    return () => {
      off();
      window.removeEventListener('verda:applock', reload);
    };
  }, []);

  const toggle = (key: string, v: boolean) => savePrivacy({ [key]: v }).catch((e) => toast(errorText(e), 'error'));
  const summary = (f: (typeof FIELDS)[number]) => {
    const v = p[f.key] as string;
    const listKey = f.list?.[v];
    const n = listKey ? (p.lists[listKey]?.length ?? 0) : 0;
    return `${AUDIENCE_LABEL[v] ?? v}${listKey ? ` (${n})` : ''}`;
  };

  return (
    <Page title="Datenschutz">
      <Section title="Wer kann meine persönlichen Infos sehen?">
        {FIELDS.map((f) => (
          <SettingRow key={f.key} title={f.title} sub={summary(f)} onClick={() => setField(f.key)} />
        ))}
        <SettingRow
          icon={<Eye size={20} />}
          title="Lesebestätigungen"
          sub="Wenn deaktiviert, sendest und empfängst du keine Lesebestätigungen. In Gruppen werden sie immer gesendet."
          right={<Toggle on={p.readReceipts} onChange={(v) => void toggle('readReceipts', v)} />}
        />
      </Section>
      <Section title="Selbstlöschende Nachrichten">
        <SettingRow icon={<Timer size={20} />} title="Standard-Timer für neue Chats" sub={disappearingLabel(p.disappearingDefault)} onClick={() => setTimer(true)} />
      </Section>
      <Section title="Anrufe">
        <SettingRow
          icon={<PhoneOff size={20} />}
          title="Unbekannte Anrufer stummschalten"
          sub="Anrufe von Nummern, die nicht in deinen Kontakten sind, klingeln nicht, erscheinen aber in der Anrufliste."
          right={<Toggle on={p.silenceUnknownCallers} onChange={(v) => void toggle('silenceUnknownCallers', v)} />}
        />
        <SettingRow
          icon={<Globe size={20} />}
          title="IP-Adresse bei Anrufen schützen"
          sub="Leitet Anrufe über den Verda-Relayserver (TURN), damit Gesprächspartner deine IP-Adresse nicht sehen. Kann die Qualität verringern. Erfordert einen konfigurierten TURN-Server."
          right={<Toggle on={p.protectIpInCalls} onChange={(v) => void toggle('protectIpInCalls', v)} />}
        />
      </Section>
      <Section title="Kontakte">
        <SettingRow icon={<Ban size={20} />} title="Blockierte Kontakte" sub={blocked === null ? '…' : blocked.length ? `${blocked.length}` : 'Keine'} onClick={() => setShowBlocked(true)} />
      </Section>
      <Section title="App-Sperre und gesperrte Chats">
        <SettingRow icon={<Lock size={20} />} title="App-Sperre" sub={lockCfg?.enabled ? `Aktiviert · ${lockCfg.biometricId ? 'Biometrie' : ''}${lockCfg.biometricId && lockCfg.pin ? ' + ' : ''}${lockCfg.pin ? 'PIN' : ''}` : 'Deaktiviert'} onClick={() => setLock(true)} />
        <LockedChatsRows />
      </Section>
      <Section title="KI-Assistent">
        {!ai ? (
          <div className="center pad">
            <Spinner />
          </div>
        ) : !ai.available ? (
          <SettingRow icon={<Sparkles size={20} />} title="Nicht verfügbar" sub="Auf diesem Server ist kein KI-Dienst eingerichtet (ANTHROPIC_API_KEY fehlt)." />
        ) : ai.consent ? (
          <>
            <SettingRow icon={<Sparkles size={20} />} title="Einwilligung erteilt" sub={`Am ${relTime(ai.consent.at)} · Version ${ai.consent.version}`} />
            <SettingRow
              icon={<UserX size={20} />}
              title="Einwilligung widerrufen"
              danger
              sub="Der KI-Assistent und KI-Funktionen in Chats werden deaktiviert."
              onClick={async () => {
                const r = await confirmDialog('Einwilligung widerrufen?', 'Der KI-Assistent ist danach deaktiviert, bis du erneut zustimmst.', { checkbox: 'Zusätzlich alle KI-Unterhaltungen löschen', danger: true, confirmLabel: 'Widerrufen' });
                if (!r) return;
                if (r.checked) await api('/ai/conversations', { method: 'DELETE' }).catch(() => {});
                await setAiConsent(false);
                setAi(await aiStatus(true));
                toast('Einwilligung widerrufen');
              }}
            />
          </>
        ) : (
          <SettingRow icon={<Sparkles size={20} />} title="Keine Einwilligung" sub="Der KI-Assistent wird erst nach deiner Zustimmung genutzt." onClick={() => void ensureAiConsent().then(async () => setAi(await aiStatus(true)))} />
        )}
        <SettingRow icon={<ShieldCheck size={20} />} title="Datenschutzerklärung KI-Assistent" onClick={() => window.open('/privacy-ai.html', '_blank', 'noopener')} />
      </Section>
      <Section title="Erweitert">
        <SettingRow
          icon={<MessageSquareLock size={20} />}
          title="Linkvorschauen erstellen"
          sub="Vorschauen werden von deinem Gerät aus über den Verda-Server abgerufen; die Website sieht dann die IP des Servers, nicht deine."
          right={<Toggle on={me.settings?.linkPreviews !== false} onChange={(v) => void saveSettings({ linkPreviews: v })} />}
        />
      </Section>
      {field && <AudienceModal field={FIELDS.find((f) => f.key === field)!} onClose={() => setField(null)} />}
      {timer && (
        <Modal title="Standard-Timer" onClose={() => setTimer(false)}>
          <p className="small muted">Neue Einzelchats, die du beginnst, verwenden diesen Timer. Bestehende Chats sind nicht betroffen.</p>
          <RadioList
            name="Timer"
            value={p.disappearingDefault}
            options={TIMERS.map((t) => ({ value: t, label: disappearingLabel(t) }))}
            onChange={async (v) => {
              await savePrivacy({ disappearingDefault: v }).catch((e) => toast(errorText(e), 'error'));
              setTimer(false);
            }}
          />
        </Modal>
      )}
      {showBlocked && <BlockedModal list={blocked ?? []} onClose={() => setShowBlocked(false)} onChanged={() => void loadBlocked()} />}
      {lock && <AppLockModal onClose={() => setLock(false)} />}
    </Page>
  );
}

function AudienceModal({ field, onClose }: { field: (typeof FIELDS)[number]; onClose: () => void }) {
  const me = useApp((s) => s.me)!;
  const [value, setValue] = useState(me.privacy[field.key] as string);
  const [picking, setPicking] = useState<string | null>(null);
  const [ids, setIds] = useState<string[]>([]);

  const choose = async (v: string) => {
    setValue(v);
    const listKey = field.list?.[v];
    if (listKey) {
      setIds(me.privacy.lists[listKey] ?? []);
      setPicking(listKey);
      return;
    }
    await savePrivacy({ [field.key]: v }).catch((e) => toast(errorText(e), 'error'));
    onClose();
  };
  const saveList = async () => {
    await savePrivacy({ [field.key]: value, lists: { [picking!]: ids } }).catch((e) => toast(errorText(e), 'error'));
    onClose();
  };

  if (picking)
    return (
      <Modal
        title={value === 'only_share_with' ? 'Nur teilen mit …' : 'Ausnehmen …'}
        onClose={onClose}
        footer={
          <>
            <button className="btn ghost" onClick={() => setPicking(null)}>
              Zurück
            </button>
            <button className="btn" onClick={() => void saveList()}>
              Fertig ({ids.length})
            </button>
          </>
        }
      >
        <PeoplePicker selected={ids} onChange={setIds} />
      </Modal>
    );
  return (
    <Modal title={field.title} onClose={onClose}>
      {FIELD_HINT[field.key] && <p className="small muted" style={{ marginTop: 0 }}>{FIELD_HINT[field.key]}</p>}
      <RadioList name={field.title} value={value} options={field.options.map((o) => ({ value: o, label: AUDIENCE_LABEL[o] ?? o }))} onChange={(v) => void choose(v)} />
      {field.list?.[value] && (
        <button className="btn secondary block" onClick={() => void choose(value)}>
          Auswahl bearbeiten ({me.privacy.lists[field.list[value]]?.length ?? 0})
        </button>
      )}
    </Modal>
  );
}

function BlockedModal({ list, onClose, onChanged }: { list: { userId: string; profile: PublicProfile }[]; onClose: () => void; onChanged: () => void }) {
  const [adding, setAdding] = useState(false);
  const [sel, setSel] = useState<string[]>([]);
  if (adding)
    return (
      <Modal
        title="Kontakt blockieren"
        onClose={() => setAdding(false)}
        footer={
          <button
            className="btn danger"
            disabled={!sel.length}
            onClick={async () => {
              for (const id of sel) await api(`/blocks/${id}`, { method: 'POST' }).catch(() => {});
              toast('Blockiert', 'success');
              setSel([]);
              setAdding(false);
              onChanged();
            }}
          >
            Blockieren ({sel.length})
          </button>
        }
      >
        <PeoplePicker selected={sel} onChange={setSel} exclude={list.map((b) => b.userId)} />
      </Modal>
    );
  return (
    <Modal title="Blockierte Kontakte" onClose={onClose}>
      <button className="list-item" onClick={() => setAdding(true)}>
        <div className="avatar" style={{ width: 42, height: 42, background: 'var(--brand-soft)', color: 'var(--brand)' }}>
          <Ban size={20} />
        </div>
        <div className="body">
          <div className="line1">
            <span className="name">Hinzufügen …</span>
          </div>
        </div>
      </button>
      {list.length === 0 && <p className="small muted">Du hast niemanden blockiert.</p>}
      {list.map((b) => (
        <div key={b.userId} className="list-item">
          <Avatar name={profileName(b.profile)} url={b.profile?.avatarThumbUrl ?? b.profile?.avatarUrl} id={b.userId} size={42} />
          <div className="body">
            <div className="line1">
              <span className="name">{profileName(b.profile)}</span>
            </div>
            <div className="line2">
              <span className="preview">{b.profile?.phone ?? (b.profile?.username ? `@${b.profile.username}` : '')}</span>
            </div>
          </div>
          <button
            className="btn small secondary"
            onClick={async () => {
              useChats.getState().setProfiles([b.profile]);
              if (await blockUser(b.userId, false)) onChanged();
            }}
          >
            Aufheben
          </button>
        </div>
      ))}
      <p className="tiny muted">Blockierte Kontakte können dich nicht anrufen oder dir Nachrichten senden. Sie sehen deine Updates zu „Zuletzt online“, Online-Status und Profiländerungen nicht.</p>
    </Modal>
  );
}

const LOCK_TIMEOUTS = [
  { value: 0, label: 'Sofort' },
  { value: 60, label: 'Nach 1 Minute' },
  { value: 300, label: 'Nach 5 Minuten' },
  { value: 1800, label: 'Nach 30 Minuten' },
  { value: 3600, label: 'Nach 1 Stunde' },
];

function AppLockModal({ onClose }: { onClose: () => void }) {
  const [cfg, setCfg] = useState<AppLockConfig | null>(null);
  const [bio, setBio] = useState(false);
  const [pinStep, setPinStep] = useState<null | { first?: string }>(null);
  const [pin, setPin] = useState('');
  useEffect(() => {
    getLockConfig().then(setCfg);
    biometricsAvailable().then(setBio, () => {});
  }, []);
  if (!cfg)
    return (
      <Modal title="App-Sperre" onClose={onClose}>
        <Spinner />
      </Modal>
    );
  const save = async (c: AppLockConfig) => {
    if (c.enabled && !c.pin && !c.biometricId) c.enabled = false;
    await setLockConfig(c);
    setCfg({ ...c });
  };
  const enableBio = async () => {
    try {
      const id = await registerBiometric();
      await save({ ...cfg, biometricId: id, enabled: true });
      toast('Biometrische Sperre aktiviert', 'success');
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };

  if (pinStep)
    return (
      <Modal title={pinStep.first ? 'PIN bestätigen' : 'App-PIN festlegen'} onClose={() => setPinStep(null)}>
        <div className="col" style={{ alignItems: 'center' }}>
          <p className="small muted">{pinStep.first ? 'Gib die PIN erneut ein.' : 'Wähle eine 6-stellige PIN, um Verda auf diesem Gerät zu entsperren.'}</p>
          <OtpInput
            value={pin}
            secret
            onChange={async (v) => {
              setPin(v);
              if (v.length !== 6) return;
              if (!pinStep.first) {
                setPin('');
                setPinStep({ first: v });
              } else if (v === pinStep.first) {
                await save({ ...cfg, pin: await hashSecret(v), enabled: true });
                setPin('');
                setPinStep(null);
                toast('App-PIN festgelegt', 'success');
              } else {
                toast('Die PINs stimmen nicht überein', 'error');
                setPin('');
                setPinStep({});
              }
            }}
          />
        </div>
      </Modal>
    );

  return (
    <Modal title="App-Sperre" onClose={onClose}>
      <p className="small muted" style={{ marginTop: 0 }}>
        Schützt Verda auf diesem Gerät, wenn jemand anderes es benutzt. Gilt nur für dieses Gerät; die Schlüssel bleiben lokal gespeichert.
      </p>
      <SettingRow icon={<Lock size={20} />} title="App-Sperre aktiv" right={<Toggle on={cfg.enabled} onChange={(v) => (v && !cfg.pin && !cfg.biometricId ? setPinStep({}) : void save({ ...cfg, enabled: v }))} />} />
      <SettingRow icon={<Lock size={20} />} title={cfg.pin ? 'PIN ändern' : 'PIN festlegen'} onClick={() => setPinStep({})} />
      {cfg.pin && <SettingRow title="PIN entfernen" danger onClick={() => void save({ ...cfg, pin: undefined })} />}
      {bio ? (
        cfg.biometricId ? (
          <SettingRow icon={<Fingerprint size={20} />} title="Biometrie entfernen" danger onClick={() => void save({ ...cfg, biometricId: undefined })} />
        ) : (
          <SettingRow icon={<Fingerprint size={20} />} title="Mit Fingerabdruck / Gesicht entsperren" onClick={() => void enableBio()} />
        )
      ) : (
        <p className="tiny muted">Biometrische Entsperrung ist auf diesem Gerät nicht verfügbar.</p>
      )}
      <div className="section-title" style={{ padding: '12px 0 4px' }}>
        Automatisch sperren
      </div>
      <RadioList name="Automatisch sperren" value={cfg.timeout} options={LOCK_TIMEOUTS} onChange={(v) => void save({ ...cfg, timeout: v })} />
    </Modal>
  );
}

function LockedChatsRows() {
  const me = useApp((s) => s.me)!;
  const lc = (me.settings?.lockedChats ?? {}) as { secret?: string; hideEntry?: boolean };
  const lockedCount = useChats((s) => Object.values(s.chats).filter((c) => c.me.locked).length);
  return (
    <>
      <SettingRow
        icon={<MessageSquareLock size={20} />}
        title="Gesperrte Chats"
        sub={`${lockedCount} gesperrt · Chats sperrst du im Menü eines Chats. Zum Öffnen ist die App-Sperre (PIN oder Biometrie) nötig.`}
      />
      <SettingRow
        title="Geheimcode"
        sub={lc.secret ? 'Festgelegt – gib ihn in die Chat-Suche ein, um gesperrte Chats anzuzeigen' : 'Optional: gesperrte Chats nur über einen Code in der Suche anzeigen'}
        onClick={async () => {
          const v = await promptDialog('Geheimcode für gesperrte Chats', { initial: lc.secret ?? '', placeholder: 'Mindestens 4 Zeichen (leer = entfernen)', inputType: 'password' });
          if (v === null) return;
          if (v && v.length < 4) return toast('Mindestens 4 Zeichen', 'error');
          await saveSettings({ lockedChats: { ...lc, secret: v || undefined, hideEntry: v ? lc.hideEntry : false } });
        }}
      />
      <SettingRow
        title="Gesperrte Chats ausblenden"
        sub="Der Eintrag „Gesperrte Chats“ erscheint nicht in der Chatliste (nur mit Geheimcode möglich)"
        right={<Toggle on={!!lc.hideEntry} disabled={!lc.secret} onChange={(v) => void saveSettings({ lockedChats: { ...lc, hideEntry: v } })} />}
      />
    </>
  );
}
