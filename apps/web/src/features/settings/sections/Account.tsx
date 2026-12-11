import { useCallback, useEffect, useState } from 'react';
import { Download, Fingerprint, KeyRound, Mail, Phone, Plus, Trash2, UserX } from 'lucide-react';
import { api, cachedGet, errorText } from '../../../lib/api';
import { logout, refreshMe } from '../../../lib/session';
import { toast, useApp } from '../../../lib/store';
import { COUNTRIES, flag, guessCountry } from '../../../lib/countries';
import { createPasskey, getPasskey, passkeysSupported } from '../../../lib/webauthn';
import { listTime } from '../../../lib/format';
import { Modal, SettingRow, Spinner, Toggle, confirmDialog, promptDialog, SkeletonList } from '../../../components/ui';
import { OtpInput } from '../../auth/AuthFlow';
import { Note } from './common';

interface Passkey {
  id: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
}

function TwoStepModal({ mode, onClose }: { mode: 'enable' | 'change'; onClose: () => void }) {
  const me = useApp((s) => s.me);
  const [step, setStep] = useState<'pin' | 'confirm' | 'email'>('pin');
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [email, setEmail] = useState(me?.twoStep.email ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const save = async () => {
    setBusy(true);
    try {
      await api('/me/two-step', { method: 'PUT', body: { pin, email: email.trim() } });
      await refreshMe();
      toast(mode === 'enable' ? 'Zwei-Schritt-Verifizierung aktiviert' : 'PIN geändert', 'success');
      onClose();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Zwei-Schritt-Verifizierung"
      onClose={onClose}
      footer={
        step === 'email' ? (
          <button className="btn" disabled={busy || (!!email && !/^\S+@\S+\.\S+$/.test(email))} onClick={() => void save()}>
            {busy && <Spinner size={16} />} Fertig
          </button>
        ) : undefined
      }
    >
      {step === 'pin' && (
        <div className="col" style={{ alignItems: 'center' }}>
          <p className="center">Gib eine sechsstellige PIN ein. Sie wird abgefragt, wenn du deine Nummer auf einem neuen Gerät registrierst.</p>
          <OtpInput
            value={pin}
            secret
            onChange={(v) => {
              setPin(v);
              if (v.length === 6) setStep('confirm');
            }}
          />
        </div>
      )}
      {step === 'confirm' && (
        <div className="col" style={{ alignItems: 'center' }}>
          <p className="center">PIN bestätigen</p>
          <OtpInput
            value={pin2}
            secret
            onChange={(v) => {
              setPin2(v);
              setError('');
              if (v.length === 6) {
                if (v === pin) setStep('email');
                else {
                  setError('Die PINs stimmen nicht überein.');
                  setPin('');
                  setPin2('');
                  setStep('pin');
                }
              }
            }}
          />
        </div>
      )}
      {step === 'email' && (
        <div className="col">
          <p>Füge eine E-Mail-Adresse hinzu, damit du die Zwei-Schritt-Verifizierung zurücksetzen kannst, falls du die PIN vergisst (optional, aber empfohlen).</p>
          <input className="input" type="email" placeholder="E-Mail-Adresse" value={email} onChange={(e) => setEmail(e.target.value)} />
          <p className="tiny muted">Die Adresse wird nur für den Link zum Zurücksetzen verwendet und nicht bestätigt. Prüfe sie daher sorgfältig.</p>
        </div>
      )}
      {error && <p className="error-text center">{error}</p>}
    </Modal>
  );
}

function ChangeNumberModal({ onClose }: { onClose: () => void }) {
  const me = useApp((s) => s.me);
  const [country, setCountry] = useState(guessCountry());
  const [num, setNum] = useState('');
  const [phone, setPhone] = useState<string | null>(null);
  const [devCode, setDevCode] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [notify, setNotify] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dial = COUNTRIES.find((c) => c.iso === country)?.dial ?? '49';
  const full = num.trim().startsWith('+') ? num.trim() : `+${dial}${num.replace(/\D/g, '').replace(/^0+/, '')}`;

  const request = async () => {
    setBusy(true);
    setError('');
    try {
      const r = await api<{ phone: string; devCode?: string }>('/me/phone/request', { body: { newPhone: full, country } });
      setPhone(r.phone);
      setDevCode(r.devCode ?? null);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const verify = async (c: string) => {
    setBusy(true);
    setError('');
    try {
      const next = await api('/me/phone/verify', { body: { newPhone: phone, code: c, notifyContacts: notify } });
      useApp.getState().set({ me: next });
      toast('Telefonnummer geändert', 'success');
      onClose();
    } catch (e) {
      setError(errorText(e));
      setCode('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Nummer ändern" onClose={onClose}>
      {!phone ? (
        <div className="col">
          <p className="small">
            Deine Chats, Gruppen und Einstellungen werden auf die neue Nummer übertragen. Aktuelle Nummer: <b>{me?.phone}</b>
          </p>
          <select className="input" value={country} onChange={(e) => setCountry(e.target.value)} aria-label="Land">
            {COUNTRIES.map((c) => (
              <option key={c.iso} value={c.iso}>
                {flag(c.iso)} {c.name} (+{c.dial})
              </option>
            ))}
          </select>
          <input className="input" type="tel" inputMode="tel" placeholder="Neue Telefonnummer" value={num} onChange={(e) => setNum(e.target.value)} />
          <label className="row" style={{ justifyContent: 'space-between' }}>
            <span>Kontakte benachrichtigen</span>
            <Toggle on={notify} onChange={setNotify} />
          </label>
          <p className="tiny muted">Wenn aktiviert, werden Personen, die deine alte Nummer gespeichert haben, über die neue Nummer informiert.</p>
          <button className="btn" disabled={busy || num.replace(/\D/g, '').length < 5} onClick={() => void request()}>
            {busy && <Spinner size={16} />} Code an neue Nummer senden
          </button>
        </div>
      ) : (
        <div className="col" style={{ alignItems: 'center' }}>
          <p className="center">Gib den 6-stelligen Code ein, den wir per SMS an {phone} gesendet haben.</p>
          {devCode && <p className="tiny muted">Entwicklungsmodus (kein SMS-Anbieter konfiguriert): Code {devCode}</p>}
          <OtpInput
            value={code}
            onChange={(v) => {
              setCode(v);
              if (v.length === 6) void verify(v);
            }}
          />
          {busy && <Spinner />}
        </div>
      )}
      {error && <p className="error-text">{error}</p>}
    </Modal>
  );
}

function DeleteAccountModal({ onClose }: { onClose: () => void }) {
  const me = useApp((s) => s.me);
  const userId = useApp((s) => s.userId);
  const smsLogin = useApp((s) => s.config?.integrations.smsLogin !== false);
  const byPasskey = !me?.phone || !smsLogin;
  const [step, setStep] = useState<'info' | 'code'>('info');
  const [reason, setReason] = useState('');
  const [code, setCode] = useState('');
  const [devCode, setDevCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = async () => {
    setBusy(true);
    setError('');
    try {
      if (byPasskey) {
        const { challengeId, options } = await api('/me/delete/passkey/options', { method: 'POST' });
        const response = await getPasskey(options);
        await api('/me/delete/passkey/confirm', { body: { challengeId, response, reason: reason || undefined } });
        await signedOut();
        return;
      }
      const r = await api<{ devCode?: string }>('/me/delete/request', { method: 'POST' });
      setDevCode(r.devCode ?? null);
      setStep('code');
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const signedOut = async () => {
    toast('Konto wird gelöscht. Melde dich innerhalb von 30 Tagen wieder an, um es wiederherzustellen.');
    if (userId) await logout(userId, { remote: false });
  };
  const confirm = async (c: string) => {
    setBusy(true);
    setError('');
    try {
      await api('/me/delete/confirm', { body: { code: c, reason: reason || undefined } });
      await signedOut();
    } catch (e) {
      setError(errorText(e));
      setCode('');
      setBusy(false);
    }
  };
  return (
    <Modal title="Konto löschen" onClose={onClose}>
      {step === 'info' ? (
        <div className="col">
          <p>Wenn du dein Konto löschst:</p>
          <ul className="small" style={{ lineHeight: 1.6, margin: 0 }}>
            <li>wird dein Konto deaktiviert und nach 30 Tagen endgültig gelöscht,</li>
            <li>wirst du aus allen Gruppen entfernt und auf allen Geräten abgemeldet,</li>
            <li>wird der Chatverlauf auf deinen Geräten gelöscht,</li>
            <li>wird dein verschlüsseltes Backup auf dem Server gelöscht.</li>
          </ul>
          <p className="small muted">{byPasskey ? 'Innerhalb der 30 Tage kannst du die Löschung durch eine Anmeldung mit deinem Passkey abbrechen.' :
            `Innerhalb der 30 Tage kannst du die Löschung durch eine Anmeldung mit ${me?.phone} abbrechen.`}</p>
          <textarea className="textarea" rows={3} maxLength={500} placeholder="Grund (optional) – hilft uns, Verda zu verbessern" value={reason} onChange={(e) => setReason(e.target.value)} />
          <button className="btn danger" disabled={busy} onClick={() => void request()}>
            {busy && <Spinner size={16} />} {byPasskey ? 'Mit Passkey bestätigen' : 'Bestätigungscode senden'}
          </button>
        </div>
      ) : (
        <div className="col" style={{ alignItems: 'center' }}>
          <p className="center">Gib den Code ein, den wir per SMS an {me?.phone} gesendet haben, um die Löschung zu bestätigen.</p>
          {devCode && <p className="tiny muted">Entwicklungsmodus: Code {devCode}</p>}
          <OtpInput
            value={code}
            onChange={(v) => {
              setCode(v);
              if (v.length === 6) void confirm(v);
            }}
          />
          {busy && <Spinner />}
        </div>
      )}
      {error && <p className="error-text">{error}</p>}
    </Modal>
  );
}

export default function AccountSection() {
  const me = useApp((s) => s.me);
  const [twoStep, setTwoStep] = useState<null | 'enable' | 'change'>(null);
  const [changeNumber, setChangeNumber] = useState(() => location.hash === '#phone');
  const [del, setDel] = useState(false);
  const [passkeys, setPasskeys] = useState<Passkey[] | null>(() => cachedGet('/me/passkeys') ?? null);
  const [exporting, setExporting] = useState(false);

  const loadPasskeys = useCallback(() => {
    api<Passkey[]>('/me/passkeys', { cache: true })
      .then(setPasskeys)
      .catch(() => setPasskeys((l) => l ?? []));
  }, []);
  useEffect(loadPasskeys, [loadPasskeys]);

  const disableTwoStep = async () => {
    if (!(await confirmDialog('Zwei-Schritt-Verifizierung deaktivieren?', 'Dein Konto ist dann nur noch durch den SMS-Code geschützt.', { danger: true, confirmLabel: 'Deaktivieren' }))) return;
    await api('/me/two-step', { method: 'DELETE' }).catch((e) => toast(errorText(e), 'error'));
    await refreshMe();
  };
  const changeEmail = async () => {
    const email = await promptDialog('E-Mail-Adresse', { initial: me?.twoStep.email ?? '', inputType: 'email', text: 'Zum Zurücksetzen der PIN. Zum Ändern ist die aktuelle PIN erforderlich.' });
    if (email === null) return;
    const pin = await promptDialog('Aktuelle PIN', { inputType: 'password', placeholder: '6-stellige PIN' });
    if (!pin) return;
    const ok = await api<{ ok: boolean }>('/me/two-step/check', { body: { pin } }).catch(() => ({ ok: false }));
    if (!ok.ok) return toast('Falsche PIN', 'error');
    await api('/me/two-step', { method: 'PUT', body: { pin, email: email.trim() } }).catch((e) => toast(errorText(e), 'error'));
    await refreshMe();
    toast('E-Mail-Adresse gespeichert', 'success');
  };
  const addPasskey = async () => {
    try {
      const options = await api('/auth/passkey/register/options', { method: 'POST' });
      const response = await createPasskey(options);
      const name = (await promptDialog('Name des Passkeys', { initial: navigator.platform || 'Mein Gerät', confirmLabel: 'Speichern' })) || 'Passkey';
      await api('/auth/passkey/register/verify', { body: { response, name } });
      toast('Passkey hinzugefügt', 'success');
      loadPasskeys();
    } catch (e) {
      if ((e as Error)?.name === 'NotAllowedError') return;
      toast(errorText(e), 'error');
    }
  };
  const removePasskey = async (p: Passkey) => {
    if (!(await confirmDialog('Passkey entfernen?', `„${p.name}“ kann danach nicht mehr zur Anmeldung verwendet werden.`, { danger: true, confirmLabel: 'Entfernen' }))) return;
    await api(`/me/passkeys/${encodeURIComponent(p.id)}`, { method: 'DELETE' }).catch((e) => toast(errorText(e), 'error'));
    loadPasskeys();
  };
  const exportData = async () => {
    setExporting(true);
    try {
      const data = await api('/me/export');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `verda-kontodaten-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setExporting(false);
    }
  };

  if (!me) return null;
  return (
    <div className="settings-page">
      <div className="settings-group">
        <div className="section-title">Zwei-Schritt-Verifizierung</div>
        {me.twoStep.enabled ? (
          <>
            <SettingRow icon={<KeyRound size={20} />} title="PIN ändern" onClick={() => setTwoStep('change')} />
            <SettingRow icon={<Mail size={20} />} title="E-Mail-Adresse" sub={me.twoStep.email ?? 'Keine – PIN kann nicht per E-Mail zurückgesetzt werden'} onClick={() => void changeEmail()} />
            <SettingRow icon={<Trash2 size={20} />} title="Deaktivieren" danger onClick={() => void disableTwoStep()} />
          </>
        ) : (
          <SettingRow icon={<KeyRound size={20} />} title="Aktivieren" sub="Zusätzliche PIN beim Registrieren deiner Nummer auf einem neuen Gerät" onClick={() => setTwoStep('enable')} />
        )}
      </div>

      <div className="settings-group">
        <div className="section-title">Passkeys</div>
        {passkeys === null && <SkeletonList rows={1} />}
        {passkeys?.map((p) => (
          <SettingRow
            key={p.id}
            icon={<Fingerprint size={20} />}
            title={p.name}
            sub={`Erstellt ${listTime(p.createdAt)}${p.lastUsedAt ? ` · zuletzt verwendet ${listTime(p.lastUsedAt)}` : ''}`}
            right={
              <button className="icon-btn" onClick={() => void removePasskey(p)} aria-label="Passkey entfernen">
                <Trash2 size={18} />
              </button>
            }
          />
        ))}
        {passkeysSupported() ? (
          <SettingRow icon={<Plus size={20} />} title="Passkey erstellen" sub="Anmelden mit Fingerabdruck, Gesichtserkennung oder Bildschirmsperre – ohne SMS-Code" onClick={() => void addPasskey()} />
        ) : (
          <Note>Dieser Browser unterstützt keine Passkeys.</Note>
        )}
      </div>

      <div className="settings-group">
        <div className="section-title">Konto</div>
        <SettingRow icon={<Phone size={20} />} title="Nummer ändern" sub={me.phone} onClick={() => setChangeNumber(true)} />
        <SettingRow icon={exporting ? <Spinner size={18} /> : <Download size={20} />} title="Kontodaten anfordern" sub="Alle auf dem Server gespeicherten Daten als JSON herunterladen (DSGVO Art. 15/20). Nachrichteninhalte liegen nur verschlüsselt auf deinen Geräten." onClick={() => void exportData()} />
        <SettingRow icon={<UserX size={20} />} title="Konto löschen" danger onClick={() => setDel(true)} />
      </div>

      {twoStep && <TwoStepModal mode={twoStep} onClose={() => setTwoStep(null)} />}
      {changeNumber && <ChangeNumberModal onClose={() => setChangeNumber(false)} />}
      {del && <DeleteAccountModal onClose={() => setDel(false)} />}
    </div>
  );
}
