/** Profile, account (number, two-step PIN, passkeys, data export, deletion) and security pages. */
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AtSign,
  Camera,
  Copy,
  Download,
  Fingerprint,
  Info,
  KeyRound,
  Link2,
  LogOut,
  Mail,
  Phone,
  Pencil,
  RefreshCw,
  Share2,
  ShieldCheck,
  ShieldOff,
  Smartphone,
  Trash2,
  UserX,
  Lock,
} from 'lucide-react';
import { toB64 } from '@verda/crypto';
import { api, errorText } from '../../lib/api';
import { logout, refreshMe } from '../../lib/session';
import { toast, useApp } from '../../lib/store';
import { createPasskey, passkeysSupported } from '../../lib/webauthn';
import { myIdentity } from '../../lib/e2ee';
import { COUNTRIES, flag, guessCountry } from '../../lib/countries';
import { saveBlob } from '../../lib/media';
import { Avatar, Modal, QR, Section, SettingRow, Spinner, Toggle, confirmDialog, promptDialog } from '../../components/ui';
import { OtpInput } from '../auth/AuthFlow';
import { Page, relTime, saveSettings } from './common';

/* ───────────── Profile ───────────── */

const ABOUT_PRESETS = ['Verfügbar', 'Beschäftigt', 'In der Schule', 'Im Kino', 'Bei der Arbeit', 'Akku fast leer', 'Kann gerade nicht sprechen', 'In einem Meeting', 'Im Fitnessstudio', 'Schläft', 'Nur dringende Anrufe'];

export function ProfileSettings() {
  const me = useApp((s) => s.me)!;
  const file = useRef<HTMLInputElement>(null);
  const [edit, setEdit] = useState<null | 'name' | 'about' | 'username'>(null);
  const [busy, setBusy] = useState(false);
  const [qr, setQr] = useState(false);

  const uploadAvatar = async (f: File) => {
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', f);
      await api('/me/avatar', { method: 'POST', form: fd });
      await refreshMe();
      toast('Profilbild aktualisiert', 'success');
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  const removeAvatar = async () => {
    if (!(await confirmDialog('Profilbild entfernen?'))) return;
    await api('/me/avatar', { method: 'DELETE' }).catch((e) => toast(errorText(e), 'error'));
    await refreshMe();
  };

  return (
    <Page title="Profil">
      <div className="col" style={{ alignItems: 'center', padding: '24px 16px 8px', gap: 8 }}>
        <div className="avatar-edit" style={{ position: 'relative' }}>
          <Avatar name={me.displayName ?? '?'} url={me.avatarUrl} id={me.id} size={140} onClick={() => file.current?.click()} />
          <button className="icon-btn brand solid" style={{ position: 'absolute', right: 4, bottom: 4 }} onClick={() => file.current?.click()} aria-label="Profilbild ändern" disabled={busy}>
            {busy ? <Spinner size={18} /> : <Camera size={20} />}
          </button>
        </div>
        {me.avatarUrl && (
          <button className="btn ghost small" onClick={removeAvatar}>
            <Trash2 size={15} /> Foto entfernen
          </button>
        )}
        <input ref={file} type="file" accept="image/*" hidden onChange={(e) => e.target.files?.[0] && void uploadAvatar(e.target.files[0])} />
      </div>
      <Section>
        <SettingRow icon={<Pencil size={20} />} title="Name" sub={me.displayName || '–'} onClick={() => setEdit('name')} />
        <SettingRow icon={<Info size={20} />} title="Info" sub={me.about || 'Keine Info'} onClick={() => setEdit('about')} />
        <SettingRow icon={<AtSign size={20} />} title="Benutzername" sub={me.username ? `@${me.username}` : 'Nicht festgelegt – andere finden dich dann nur über deine Nummer'} onClick={() => setEdit('username')} />
        <SettingRow icon={<Phone size={20} />} title="Telefonnummer" sub={me.phone} />
      </Section>
      <Section title="Mein QR-Code und Kontaktlink">
        <SettingRow icon={<Link2 size={20} />} title="QR-Code anzeigen" sub="Andere können dich per Scan als Kontakt hinzufügen" onClick={() => setQr(true)} />
      </Section>
      <p className="tiny muted" style={{ padding: '0 16px 16px' }}>
        Dein Name, deine Info und dein Profilbild sind entsprechend deiner Datenschutzeinstellungen sichtbar. Dein Name wird auch Personen angezeigt, die deine Nummer nicht gespeichert haben, wenn du ihnen schreibst.
      </p>
      {edit === 'name' && <TextEditModal title="Name" initial={me.displayName ?? ''} max={60} onClose={() => setEdit(null)} onSave={(v) => api('/me', { method: 'PATCH', body: { displayName: v } })} required />}
      {edit === 'about' && <TextEditModal title="Info" initial={me.about ?? ''} max={140} presets={ABOUT_PRESETS} onClose={() => setEdit(null)} onSave={(v) => api('/me', { method: 'PATCH', body: { about: v } })} />}
      {edit === 'username' && <UsernameModal onClose={() => setEdit(null)} />}
      {qr && <MyQrModal onClose={() => setQr(false)} />}
    </Page>
  );
}

function TextEditModal({ title, initial, max, presets, required, onClose, onSave }: { title: string; initial: string; max: number; presets?: string[]; required?: boolean; onClose: () => void; onSave: (v: string) => Promise<unknown> }) {
  const [v, setV] = useState(initial);
  const [busy, setBusy] = useState(false);
  const save = async (value = v) => {
    if (required && !value.trim()) return;
    setBusy(true);
    try {
      await onSave(value.trim());
      await refreshMe();
      onClose();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>
            Abbrechen
          </button>
          <button className="btn" disabled={busy || (required && !v.trim())} onClick={() => void save()}>
            Speichern
          </button>
        </>
      }
    >
      <div className="field">
        <input className="input" autoFocus value={v} maxLength={max} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void save()} />
        <span className="hint" style={{ textAlign: 'right' }}>
          {v.length}/{max}
        </span>
      </div>
      {presets && (
        <div className="col" style={{ gap: 0 }}>
          <div className="section-title" style={{ padding: '4px 0' }}>
            Info auswählen
          </div>
          {presets.map((p) => (
            <button key={p} className="setting" style={{ padding: '10px 4px' }} onClick={() => void save(p)}>
              <span className="txt">{p}</span>
            </button>
          ))}
        </div>
      )}
    </Modal>
  );
}

function UsernameModal({ onClose }: { onClose: () => void }) {
  const me = useApp((s) => s.me)!;
  const [v, setV] = useState(me.username ?? '');
  const [state, setState] = useState<'idle' | 'checking' | 'ok' | 'taken' | 'invalid'>('idle');
  const [busy, setBusy] = useState(false);
  const valid = /^[a-zA-Z][a-zA-Z0-9_.]{2,29}$/.test(v);
  useEffect(() => {
    if (!v || v === me.username) return setState('idle');
    if (!valid) return setState('invalid');
    setState('checking');
    const t = setTimeout(() => {
      api<{ available: boolean }>('/me/username-available', { query: { username: v } })
        .then((r) => setState(r.available ? 'ok' : 'taken'))
        .catch(() => setState('idle'));
    }, 350);
    return () => clearTimeout(t);
  }, [v]);
  const save = async (value: string | null) => {
    setBusy(true);
    try {
      await api('/me', { method: 'PATCH', body: { username: value } });
      await refreshMe();
      onClose();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Benutzername"
      onClose={onClose}
      footer={
        <>
          {me.username && (
            <button className="btn ghost danger" onClick={() => void save(null)} disabled={busy}>
              Entfernen
            </button>
          )}
          <button className="btn" disabled={busy || !valid || state === 'taken' || state === 'checking' || v === me.username} onClick={() => void save(v)}>
            Speichern
          </button>
        </>
      }
    >
      <div className="field">
        <div className="row" style={{ gap: 6 }}>
          <span className="muted">@</span>
          <input className="input" autoFocus value={v} maxLength={30} onChange={(e) => setV(e.target.value.trim())} placeholder="benutzername" />
        </div>
        <span className="hint" style={{ color: state === 'taken' || state === 'invalid' ? 'var(--danger)' : state === 'ok' ? 'var(--brand)' : undefined }}>
          {state === 'checking'
            ? 'Prüfe Verfügbarkeit …'
            : state === 'ok'
              ? 'Verfügbar'
              : state === 'taken'
                ? 'Bereits vergeben'
                : state === 'invalid'
                  ? '3–30 Zeichen, beginnt mit einem Buchstaben; erlaubt sind Buchstaben, Ziffern, „_“ und „.“'
                  : 'Mit einem Benutzernamen können dich andere finden, ohne deine Telefonnummer zu kennen.'}
        </span>
      </div>
    </Modal>
  );
}

export function MyQrModal({ onClose }: { onClose: () => void }) {
  const me = useApp((s) => s.me)!;
  const share = async () => {
    const data = { title: 'Verda', text: `Schreib mir auf Verda: ${me.contactLink}` };
    if (navigator.share) await navigator.share(data).catch(() => {});
    else {
      await navigator.clipboard.writeText(me.contactLink);
      toast('Link kopiert', 'success');
    }
  };
  const reset = async () => {
    if (!(await confirmDialog('QR-Code zurücksetzen?', 'Dein bisheriger QR-Code und Link funktionieren dann nicht mehr.', { confirmLabel: 'Zurücksetzen', danger: true }))) return;
    await api('/me/contact-token/reset', { method: 'POST', body: {} });
    await refreshMe();
    toast('Neuer QR-Code erstellt', 'success');
  };
  return (
    <Modal title="Mein QR-Code" onClose={onClose}>
      <div className="col" style={{ alignItems: 'center', gap: 10 }}>
        <Avatar name={me.displayName ?? ''} url={me.avatarThumbUrl ?? me.avatarUrl} id={me.id} size={64} />
        <b>{me.displayName}</b>
        <QR value={me.contactLink} />
        <div className="card small" style={{ wordBreak: 'break-all', width: '100%', textAlign: 'center' }}>
          {me.contactLink}
        </div>
        <div className="row" style={{ flexWrap: 'wrap', justifyContent: 'center' }}>
          <button className="btn secondary small" onClick={() => void navigator.clipboard.writeText(me.contactLink).then(() => toast('Link kopiert', 'success'))}>
            <Copy size={15} /> Kopieren
          </button>
          <button className="btn secondary small" onClick={() => void share()}>
            <Share2 size={15} /> Teilen
          </button>
          <button className="btn ghost small danger" onClick={() => void reset()}>
            <RefreshCw size={15} /> Zurücksetzen
          </button>
        </div>
        <p className="tiny muted" style={{ textAlign: 'center' }}>
          Wer diesen Code scannt oder den Link öffnet, sieht deine Telefonnummer und kann dich als Kontakt speichern.
        </p>
      </div>
    </Modal>
  );
}

/* ───────────── Account ───────────── */

interface Passkey {
  id: string;
  name: string | null;
  createdAt: string;
  lastUsedAt: string | null;
}

export function AccountSettings() {
  const me = useApp((s) => s.me)!;
  const userId = useApp((s) => s.userId)!;
  const nav = useNavigate();
  const [passkeys, setPasskeys] = useState<Passkey[] | null>(null);
  const [modal, setModal] = useState<null | 'pin' | 'phone' | 'delete'>(null);
  const [exporting, setExporting] = useState(false);

  const loadPasskeys = () =>
    api<Passkey[]>('/me/passkeys')
      .then(setPasskeys)
      .catch(() => setPasskeys([]));
  useEffect(() => void loadPasskeys(), []);

  const addPasskey = async () => {
    try {
      const options = await api('/auth/passkey/register/options', { body: {} });
      const response = await createPasskey(options);
      const name = (await promptDialog('Name für diesen Passkey', { initial: navigator.platform || 'Mein Gerät', confirmLabel: 'Speichern' })) ?? undefined;
      await api('/auth/passkey/register/verify', { body: { response, name: name || undefined } });
      toast('Passkey hinzugefügt', 'success');
      void loadPasskeys();
    } catch (e) {
      if ((e as Error)?.name === 'NotAllowedError') return;
      toast(errorText(e), 'error');
    }
  };
  const removePasskey = async (p: Passkey) => {
    if (!(await confirmDialog('Passkey entfernen?', `„${p.name || 'Passkey'}“ kann dann nicht mehr zur Anmeldung verwendet werden.`, { danger: true, confirmLabel: 'Entfernen' }))) return;
    await api(`/me/passkeys/${encodeURIComponent(p.id)}`, { method: 'DELETE' });
    void loadPasskeys();
  };
  const disablePin = async () => {
    if (!(await confirmDialog('Bestätigung in zwei Schritten deaktivieren?', 'Ohne PIN kann sich jeder mit Zugriff auf deine SIM-Karte bei deinem Konto anmelden.', { danger: true, confirmLabel: 'Deaktivieren' }))) return;
    await api('/me/two-step', { method: 'DELETE' });
    await refreshMe();
    toast('PIN deaktiviert');
  };
  const exportData = async () => {
    setExporting(true);
    try {
      const data = await api('/me/export');
      saveBlob(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), `verda-kontodaten-${new Date().toISOString().slice(0, 10)}.json`);
      toast('Kontoinformationen heruntergeladen', 'success');
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setExporting(false);
    }
  };

  return (
    <Page title="Konto">
      <Section title="Bestätigung in zwei Schritten">
        {me.twoStep.enabled ? (
          <>
            <SettingRow icon={<ShieldCheck size={20} color="var(--brand)" />} title="Aktiviert" sub={me.twoStep.email ? `Wiederherstellung per E-Mail: ${me.twoStep.email}` : 'Keine E-Mail-Adresse für die Wiederherstellung hinterlegt'} />
            <SettingRow icon={<KeyRound size={20} />} title="PIN oder E-Mail ändern" onClick={() => setModal('pin')} />
            <SettingRow icon={<ShieldOff size={20} />} title="Deaktivieren" danger onClick={() => void disablePin()} />
          </>
        ) : (
          <SettingRow icon={<KeyRound size={20} />} title="Aktivieren" sub="Eine 6-stellige PIN, die bei der Registrierung deiner Nummer auf einem neuen Gerät abgefragt wird" onClick={() => setModal('pin')} />
        )}
      </Section>
      <Section title="Passkeys">
        {!passkeysSupported() && <p className="small muted" style={{ padding: '4px 18px' }}>Dieser Browser unterstützt keine Passkeys.</p>}
        {passkeys === null ? (
          <div className="center pad">
            <Spinner />
          </div>
        ) : (
          passkeys.map((p) => (
            <SettingRow
              key={p.id}
              icon={<Fingerprint size={20} />}
              title={p.name || 'Passkey'}
              sub={`Erstellt ${relTime(p.createdAt)}${p.lastUsedAt ? ` · zuletzt verwendet ${relTime(p.lastUsedAt)}` : ''}`}
              right={
                <button className="icon-btn danger" aria-label="Passkey entfernen" onClick={() => void removePasskey(p)}>
                  <Trash2 size={18} />
                </button>
              }
            />
          ))
        )}
        {passkeysSupported() && <SettingRow icon={<Fingerprint size={20} />} title="Passkey erstellen" sub="Anmelden mit Fingerabdruck, Gesicht oder Geräte-PIN – ohne SMS-Code" onClick={() => void addPasskey()} />}
      </Section>
      <Section title="Konto">
        <SettingRow icon={<Smartphone size={20} />} title="Nummer ändern" sub={me.phone} onClick={() => setModal('phone')} />
        <SettingRow icon={exporting ? <Spinner size={20} /> : <Download size={20} />} title="Kontoinformationen anfordern" sub="Bericht über alle Daten, die der Server zu deinem Konto speichert (JSON)" onClick={exporting ? undefined : () => void exportData()} />
        <SettingRow icon={<Lock size={20} />} title="Sicherheit" sub="Verschlüsselung und Sicherheitsereignisse" onClick={() => nav('/settings/security')} />
      </Section>
      <Section>
        <SettingRow
          icon={<LogOut size={20} />}
          title="Abmelden"
          sub="Meldet nur dieses Gerät ab. Der Chatverlauf auf diesem Gerät wird gelöscht."
          danger
          onClick={async () => {
            if (await confirmDialog('Abmelden?', 'Der Chatverlauf auf diesem Gerät wird gelöscht. Erstelle vorher ein Backup, wenn du ihn behalten möchtest.', { danger: true, confirmLabel: 'Abmelden' })) await logout(userId);
          }}
        />
        <SettingRow icon={<UserX size={20} />} title="Konto löschen" danger onClick={() => setModal('delete')} />
      </Section>
      {modal === 'pin' && <TwoStepModal onClose={() => setModal(null)} />}
      {modal === 'phone' && <ChangeNumberModal onClose={() => setModal(null)} />}
      {modal === 'delete' && <DeleteAccountModal onClose={() => setModal(null)} />}
    </Page>
  );
}

function TwoStepModal({ onClose }: { onClose: () => void }) {
  const me = useApp((s) => s.me)!;
  const [step, setStep] = useState<'pin' | 'confirm' | 'email'>('pin');
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [email, setEmail] = useState(me.twoStep.email ?? '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await api('/me/two-step', { method: 'PUT', body: { pin, email: email.trim() } });
      await refreshMe();
      toast('Bestätigung in zwei Schritten ist aktiviert', 'success');
      onClose();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title="Bestätigung in zwei Schritten" onClose={onClose}>
      <div className="col" style={{ alignItems: 'center', textAlign: 'center' }}>
        {step === 'pin' && (
          <>
            <p>Gib eine 6-stellige PIN ein, an die du dich erinnern kannst.</p>
            <OtpInput value={pin} onChange={setPin} secret />
            <button className="btn block" disabled={pin.length !== 6} onClick={() => setStep('confirm')}>
              Weiter
            </button>
          </>
        )}
        {step === 'confirm' && (
          <>
            <p>PIN bestätigen</p>
            <OtpInput
              value={pin2}
              onChange={(v) => {
                setPin2(v);
                setError(v.length === 6 && v !== pin ? 'Die PINs stimmen nicht überein.' : '');
              }}
              secret
            />
            {error && <div className="notice error">{error}</div>}
            <button className="btn block" disabled={pin2 !== pin} onClick={() => setStep('email')}>
              Weiter
            </button>
          </>
        )}
        {step === 'email' && (
          <>
            <Mail size={32} color="var(--brand)" />
            <p>Gib eine E-Mail-Adresse ein, über die du deine PIN zurücksetzen kannst, falls du sie vergisst. (Optional, aber empfohlen.)</p>
            <input className="input" type="email" placeholder="E-Mail-Adresse" value={email} onChange={(e) => setEmail(e.target.value)} />
            {error && <div className="notice error">{error}</div>}
            <button className="btn block" disabled={busy} onClick={() => void save()}>
              {busy ? <Spinner size={18} /> : 'Fertig'}
            </button>
            <p className="tiny muted">Die E-Mail-Adresse wird nicht bestätigt und nur für das Zurücksetzen der PIN verwendet. Der Versand setzt einen konfigurierten E-Mail-Dienst auf dem Server voraus.</p>
          </>
        )}
      </div>
    </Modal>
  );
}

function ChangeNumberModal({ onClose }: { onClose: () => void }) {
  const [country, setCountry] = useState(guessCountry());
  const [phone, setPhone] = useState('');
  const [step, setStep] = useState<'info' | 'number' | 'code'>('info');
  const [code, setCode] = useState('');
  const [normalized, setNormalized] = useState('');
  const [notify, setNotify] = useState(true);
  const [devCode, setDevCode] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const dial = COUNTRIES.find((c) => c.iso === country)?.dial ?? '';

  const request = async () => {
    setBusy(true);
    setError('');
    try {
      const r = await api<{ phone: string; devCode?: string }>('/me/phone/request', { body: { newPhone: phone.startsWith('+') ? phone : `${dial}${phone.replace(/^0+/, '')}`, country } });
      setNormalized(r.phone);
      setDevCode(r.devCode ?? null);
      setStep('code');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const verify = async (c = code) => {
    setBusy(true);
    setError('');
    try {
      await api('/me/phone/verify', { body: { newPhone: normalized, code: c, notifyContacts: notify } });
      await refreshMe();
      toast('Deine Nummer wurde geändert', 'success');
      onClose();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Nummer ändern" onClose={onClose}>
      {step === 'info' && (
        <div className="col">
          <p>Wenn du deine Nummer änderst, werden deine Kontoinformationen, Gruppen und Einstellungen übernommen.</p>
          <p className="small muted">Stelle sicher, dass du unter der neuen Nummer SMS empfangen kannst.</p>
          <button className="btn block" onClick={() => setStep('number')}>
            Weiter
          </button>
        </div>
      )}
      {step === 'number' && (
        <div className="col">
          <div className="phone-row row">
            <select className="select" value={country} onChange={(e) => setCountry(e.target.value)} aria-label="Land">
              {COUNTRIES.map((c) => (
                <option key={c.iso} value={c.iso}>
                  {flag(c.iso)} {c.dial}
                </option>
              ))}
            </select>
            <input className="input" type="tel" inputMode="tel" placeholder="Neue Telefonnummer" value={phone} autoFocus onChange={(e) => setPhone(e.target.value)} />
          </div>
          <label className="row small" style={{ justifyContent: 'space-between' }}>
            Kontakte über die neue Nummer benachrichtigen
            <Toggle on={notify} onChange={setNotify} />
          </label>
          {error && <div className="notice error">{error}</div>}
          <button className="btn block" disabled={busy || phone.replace(/\D/g, '').length < 5} onClick={() => void request()}>
            {busy ? <Spinner size={18} /> : 'Code senden'}
          </button>
        </div>
      )}
      {step === 'code' && (
        <div className="col" style={{ alignItems: 'center', textAlign: 'center' }}>
          <p>Gib den 6-stelligen Code ein, den wir an {normalized} gesendet haben.</p>
          {devCode && <div className="notice warn small">Entwicklungsmodus (kein SMS-Anbieter konfiguriert): Code {devCode}</div>}
          <OtpInput
            value={code}
            onChange={(v) => {
              setCode(v);
              if (v.length === 6) void verify(v);
            }}
          />
          {error && <div className="notice error">{error}</div>}
          <button className="btn block" disabled={busy || code.length !== 6} onClick={() => void verify()}>
            {busy ? <Spinner size={18} /> : 'Bestätigen'}
          </button>
        </div>
      )}
    </Modal>
  );
}

function DeleteAccountModal({ onClose }: { onClose: () => void }) {
  const userId = useApp((s) => s.userId)!;
  const [step, setStep] = useState<'info' | 'code'>('info');
  const [reason, setReason] = useState('');
  const [code, setCode] = useState('');
  const [devCode, setDevCode] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const request = async () => {
    setBusy(true);
    setError('');
    try {
      const r = await api<{ devCode?: string }>('/me/delete/request', { body: {} });
      setDevCode(r.devCode ?? null);
      setStep('code');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const confirm = async () => {
    setBusy(true);
    setError('');
    try {
      await api('/me/delete/confirm', { body: { code, reason: reason || undefined } });
      toast('Dein Konto wird gelöscht. Melde dich innerhalb von 30 Tagen an, um es wiederherzustellen.');
      await logout(userId, { remote: false });
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };
  return (
    <Modal title="Konto löschen" onClose={onClose}>
      {step === 'info' ? (
        <div className="col">
          <div className="notice error">
            <b>Wenn du dein Konto löschst:</b>
            <ul style={{ margin: '6px 0 0', paddingLeft: 18, lineHeight: 1.6 }}>
              <li>wirst du auf allen Geräten abgemeldet,</li>
              <li>wirst du aus allen Gruppen und Communitys entfernt,</li>
              <li>werden dein Profil, Status, Kanäle und Server-Backup nach 30 Tagen endgültig gelöscht.</li>
            </ul>
          </div>
          <p className="small muted">Innerhalb von 30 Tagen kannst du die Löschung durch erneutes Anmelden rückgängig machen. Lade vorher deine Kontoinformationen herunter oder erstelle ein Backup, wenn du Daten behalten möchtest.</p>
          <div className="field">
            <label>Grund (optional)</label>
            <select className="select" value={reason} onChange={(e) => setReason(e.target.value)}>
              <option value="">Keine Angabe</option>
              <option>Ich wechsle zu einem anderen Gerät</option>
              <option>Ich nutze einen anderen Messenger</option>
              <option>Datenschutzbedenken</option>
              <option>Zu viele Nachrichten / Spam</option>
              <option>Etwas funktioniert nicht</option>
              <option>Sonstiges</option>
            </select>
          </div>
          {error && <div className="notice error">{error}</div>}
          <button className="btn block danger" disabled={busy} onClick={() => void request()}>
            {busy ? <Spinner size={18} /> : 'Bestätigungscode senden'}
          </button>
        </div>
      ) : (
        <div className="col" style={{ alignItems: 'center', textAlign: 'center' }}>
          <p>Gib den SMS-Code ein, um die Löschung zu bestätigen.</p>
          {devCode && <div className="notice warn small">Entwicklungsmodus: Code {devCode}</div>}
          <OtpInput value={code} onChange={setCode} />
          {error && <div className="notice error">{error}</div>}
          <button className="btn block danger" disabled={busy || code.length !== 6} onClick={() => void confirm()}>
            {busy ? <Spinner size={18} /> : 'Konto endgültig löschen'}
          </button>
        </div>
      )}
    </Modal>
  );
}

/* ───────────── Security ───────────── */

const EVENT_LABEL: Record<string, string> = {
  login: 'Anmeldung',
  otp_failed: 'Falscher Bestätigungscode',
  pin_failed: 'Falsche PIN',
  pin_reset_email: 'PIN-Zurücksetzung per E-Mail angefordert',
  device_linked: 'Gerät verknüpft',
  device_revoked: 'Gerät abgemeldet',
  device_keys_published: 'Geräteschlüssel erstellt',
  passkey_added: 'Passkey hinzugefügt',
  passkey_removed: 'Passkey entfernt',
  passkey_failed: 'Passkey-Anmeldung fehlgeschlagen',
  phone_changed: 'Telefonnummer geändert',
  two_step_enabled: 'PIN aktiviert/geändert',
  two_step_disabled: 'PIN deaktiviert',
  account_deletion_requested: 'Kontolöschung beantragt',
  account_restored: 'Konto wiederhergestellt',
};

function fingerprint(b: Uint8Array) {
  const hex = Array.from(b.slice(0, 20), (x) => x.toString(16).padStart(2, '0')).join('');
  return hex.match(/.{1,4}/g)!.join(' ');
}

export function SecuritySettings() {
  const me = useApp((s) => s.me)!;
  const [events, setEvents] = useState<{ type: string; ip: string | null; userAgent: string | null; createdAt: string }[] | null>(null);
  useEffect(() => {
    api('/me/security-events').then(setEvents, () => setEvents([]));
  }, []);
  const id = myIdentity();
  return (
    <Page title="Sicherheit">
      <div className="col pad" style={{ alignItems: 'center', textAlign: 'center' }}>
        <div className="avatar" style={{ width: 84, height: 84, background: 'var(--brand-soft)', color: 'var(--brand)' }}>
          <Lock size={38} />
        </div>
        <h3 style={{ margin: 0 }}>Deine Chats und Anrufe sind privat</h3>
        <p className="small muted" style={{ lineHeight: 1.55, maxWidth: 520 }}>
          Persönliche Nachrichten, Gruppen, Sprachnachrichten, Fotos, Videos, Dokumente, Standorte und Status-Antworten sind Ende-zu-Ende-verschlüsselt (X3DH + Double Ratchet, Gruppen mit Sender Keys). Anrufe sind per
          WebRTC (DTLS-SRTP) verschlüsselt. Weder Verda noch Administratoren können diese Inhalte lesen.
        </p>
        <p className="tiny muted" style={{ maxWidth: 520 }}>
          Nicht Ende-zu-Ende-verschlüsselt sind: öffentliche Kanäle, Status-Updates (transportverschlüsselt, nach 24 h gelöscht), Unterhaltungen mit dem KI-Assistenten, Unternehmenskatalog und Profilinformationen.
        </p>
      </div>
      <Section>
        <SettingRow
          icon={<ShieldCheck size={20} />}
          title="Sicherheitsbenachrichtigungen anzeigen"
          sub="Hinweis im Chat, wenn sich die Sicherheitsnummer eines Kontakts ändert (z. B. neues Gerät)"
          right={<Toggle on={me.settings?.securityNotifications !== false} onChange={(v) => void saveSettings({ securityNotifications: v })} />}
        />
        {id && <SettingRow icon={<Fingerprint size={20} />} title="Identitätsschlüssel dieses Geräts" sub={<span style={{ fontFamily: 'monospace' }}>{fingerprint(id.dh.pub)}</span>} />}
        <p className="tiny muted" style={{ padding: '0 18px 12px' }}>
          Die vollständige Sicherheitsnummer mit einem Kontakt vergleichst du in den Kontaktinfos unter „Verschlüsselung“ (Zahlen oder QR-Code). Kurzform zum Teilen: {id ? toB64(id.dh.pub).slice(0, 12) : '–'}
        </p>
      </Section>
      <Section title="Letzte Sicherheitsereignisse">
        {events === null ? (
          <div className="center pad">
            <Spinner />
          </div>
        ) : events.length === 0 ? (
          <p className="small muted" style={{ padding: '4px 18px 12px' }}>Keine Ereignisse.</p>
        ) : (
          events.map((e, i) => (
            <div key={i} className="setting">
              <span className="txt">
                <div>{EVENT_LABEL[e.type] ?? e.type}</div>
                <div className="sub">
                  {relTime(e.createdAt)}
                  {e.ip ? ` · ${e.ip}` : ''}
                </div>
              </span>
            </div>
          ))
        )}
      </Section>
    </Page>
  );
}
