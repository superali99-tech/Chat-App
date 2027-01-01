import { useEffect, useState } from 'react';
import { EyeOff, Fingerprint, KeyRound, Lock, LockKeyhole, ShieldAlert, ShieldCheck, Timer } from 'lucide-react';
import { toHex } from '@verda/crypto';
import { biometricsAvailable, getLockConfig, hashSecret, registerBiometric, setLockConfig, verifySecret, type AppLockConfig } from '../../../lib/applock';
import { myIdentity } from '../../../lib/e2ee';
import { toast, useApp } from '../../../lib/store';
import { Modal, SettingRow, Toggle, confirmDialog, promptDialog } from '../../../components/ui';
import { OtpInput } from '../../auth/AuthFlow';
import { lockNow } from '../AppLock';
import { Note, RadioList, saveSettings } from './common';

const TIMEOUTS = [
  { value: 0, label: 'Sofort' },
  { value: 60, label: 'Nach 1 Minute' },
  { value: 900, label: 'Nach 15 Minuten' },
  { value: 3600, label: 'Nach 1 Stunde' },
];

function PinModal({ title, onDone, onClose }: { title: string; onDone: (pin: string) => void; onClose: () => void }) {
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [step, setStep] = useState<1 | 2>(1);
  const [err, setErr] = useState('');
  return (
    <Modal title={title} onClose={onClose}>
      <div className="col" style={{ alignItems: 'center' }}>
        <p className="center">{step === 1 ? 'Gib eine sechsstellige PIN ein.' : 'PIN bestätigen'}</p>
        {step === 1 ? (
          <OtpInput
            secret
            value={a}
            onChange={(v) => {
              setA(v);
              setErr('');
              if (v.length === 6) setStep(2);
            }}
          />
        ) : (
          <OtpInput
            secret
            value={b}
            onChange={(v) => {
              setB(v);
              if (v.length === 6) {
                if (v === a) onDone(v);
                else {
                  setErr('Die PINs stimmen nicht überein.');
                  setA('');
                  setB('');
                  setStep(1);
                }
              }
            }}
          />
        )}
        {err && <p className="error-text">{err}</p>}
      </div>
    </Modal>
  );
}

export default function SecuritySection() {
  const me = useApp((s) => s.me);
  const deviceId = useApp((s) => s.deviceId);
  const [cfg, setCfg] = useState<AppLockConfig | null>(null);
  const [bio, setBio] = useState(false);
  const [pinFor, setPinFor] = useState<null | 'lock' | 'change'>(null);
  const [timeout, setTimeoutModal] = useState(false);

  useEffect(() => {
    void getLockConfig().then(setCfg);
    void biometricsAvailable().then(setBio);
  }, []);

  const update = async (c: AppLockConfig) => {
    await setLockConfig(c);
    setCfg(c);
  };

  const toggleLock = async (on: boolean) => {
    if (!cfg) return;
    if (!on) {
      if (cfg.pin) {
        const p = await promptDialog('App-Sperre deaktivieren', { inputType: 'password', placeholder: 'Aktuelle PIN', text: 'Bestätige mit deiner PIN.' });
        if (!p) return;
        if (!(await verifySecret(p, cfg.pin))) return toast('Falsche PIN', 'error');
      }
      await update({ enabled: false, timeout: cfg.timeout });
      if (me?.settings?.lockedChats?.secret || me?.settings?.lockedChats?.hideEntry) toast('Hinweis: Gesperrte Chats sind ohne App-Sperre nicht zugänglich.');
      return;
    }
    setPinFor('lock');
  };

  const setPin = async (pin: string) => {
    if (!cfg) return;
    const hashed = await hashSecret(pin);
    const wasEnabled = cfg.enabled;
    let biometricId = cfg.biometricId;
    setPinFor(null);
    if (!wasEnabled && bio) {
      const ok = await confirmDialog('Biometrie verwenden?', 'Mit Fingerabdruck oder Gesichtserkennung entsperren (die PIN bleibt als Alternative).', { confirmLabel: 'Aktivieren' });
      if (ok) biometricId = await registerBiometric().catch(() => undefined);
    }
    await update({ ...cfg, enabled: true, pin: hashed, biometricId });
    sessionStorage.setItem(`verda.unlocked.${useApp.getState().userId}`, '1');
    toast(wasEnabled ? 'PIN geändert' : 'App-Sperre aktiviert', 'success');
  };

  const toggleBio = async (on: boolean) => {
    if (!cfg) return;
    if (on) {
      try {
        const id = await registerBiometric();
        await update({ ...cfg, biometricId: id });
      } catch (e) {
        toast(`Biometrie konnte nicht eingerichtet werden: ${(e as Error).message}`, 'error');
      }
    } else await update({ ...cfg, biometricId: undefined });
  };

  const setSecret = async () => {
    const code = await promptDialog('Geheimcode für gesperrte Chats', {
      text: 'Wenn du den Geheimcode in die Chatsuche eingibst, erscheinen deine gesperrten Chats. Mindestens 4 Zeichen. Leer lassen zum Entfernen.',
      inputType: 'password',
    });
    if (code === null) return;
    if (code && code.length < 4) return toast('Mindestens 4 Zeichen', 'error');
    await saveSettings({ lockedChats: { ...(me?.settings?.lockedChats ?? {}), secret: code ? await hashSecret(code) : null, hideEntry: code ? me?.settings?.lockedChats?.hideEntry ?? false : false } });
    toast(code ? 'Geheimcode gespeichert' : 'Geheimcode entfernt', 'success');
  };

  const identity = myIdentity();
  const fp = identity ? toHex(identity.sign.pub).toUpperCase().match(/.{1,4}/g)!.join(' ') : null;

  if (!cfg || !me) return null; // read from this device in a moment
  return (
    <div className="settings-page">
      <div className="settings-group">
        <div className="section-title">App-Sperre (dieses Gerät)</div>
        <SettingRow icon={<Lock size={20} />} title="App-Sperre" sub="PIN oder Biometrie beim Öffnen von Verda verlangen" right={<Toggle on={cfg.enabled} onChange={(v) => void toggleLock(v)} label="App-Sperre" />} />
        {cfg.enabled && (
          <>
            <SettingRow icon={<KeyRound size={20} />} title="PIN ändern" onClick={() => setPinFor('change')} />
            {bio && <SettingRow icon={<Fingerprint size={20} />} title="Mit Biometrie entsperren" right={<Toggle on={!!cfg.biometricId} onChange={(v) => void toggleBio(v)} label="Biometrie" />} />}
            <SettingRow icon={<Timer size={20} />} title="Automatisch sperren" sub={TIMEOUTS.find((t) => t.value === cfg.timeout)?.label ?? `${cfg.timeout} s`} onClick={() => setTimeoutModal(true)} />
            <SettingRow icon={<LockKeyhole size={20} />} title="Jetzt sperren" onClick={() => (sessionStorage.removeItem(`verda.unlocked.${useApp.getState().userId}`), lockNow())} />
          </>
        )}
        {!bio && <Note>Biometrische Entsperrung ist in diesem Browser bzw. auf diesem Gerät nicht verfügbar.</Note>}
      </div>

      <div className="settings-group">
        <div className="section-title">Gesperrte Chats</div>
        <Note>Sperre einzelne Chats über das Chatmenü („Chat sperren“). Gesperrte Chats erscheinen in einem eigenen Ordner und öffnen sich nur mit App-Sperre (PIN/Biometrie).</Note>
        <SettingRow icon={<KeyRound size={20} />} title="Geheimcode" sub={me.settings?.lockedChats?.secret ? 'Festgelegt – ändern oder entfernen' : 'Nicht festgelegt'} onClick={() => void setSecret()} />
        <SettingRow
          icon={<EyeOff size={20} />}
          title="Ordner „Gesperrte Chats“ ausblenden"
          sub={me.settings?.lockedChats?.secret ? 'Nur über den Geheimcode in der Suche erreichbar' : 'Lege zuerst einen Geheimcode fest'}
          right={
            <Toggle
              on={!!me.settings?.lockedChats?.hideEntry}
              disabled={!me.settings?.lockedChats?.secret}
              onChange={(v) => void saveSettings({ lockedChats: { ...(me.settings?.lockedChats ?? {}), hideEntry: v } })}
              label="Ordner ausblenden"
            />
          }
        />
      </div>

      <div className="settings-group">
        <div className="section-title">Verschlüsselung</div>
        <SettingRow
          icon={<ShieldAlert size={20} />}
          title={'Sicherheits\u00adbenachrichtigungen'}
          sub="Hinweis im Chat anzeigen, wenn sich die Sicherheitsnummer eines Kontakts ändert (z. B. neues Gerät)"
          right={<Toggle on={me.settings?.securityNotifications !== false} onChange={(v) => void saveSettings({ securityNotifications: v })} label="Sicherheitsbenachrichtigungen" />}
        />
        <div className="setting">
          <span className="ic">
            <ShieldCheck size={20} />
          </span>
          <span className="txt">
            <div>Ende-zu-Ende-Verschlüsselung</div>
            <div className="sub">
              Nachrichten, Medien, Sprachnachrichten und Anrufe werden mit dem Signal-Protokoll (X3DH, Double Ratchet, Sender Keys) auf deinem Gerät verschlüsselt. Nur die Empfänger besitzen die Schlüssel. Sicherheitsnummern kannst du im Kontaktprofil
              vergleichen.
            </div>
          </span>
        </div>
        {fp && (
          <div className="setting">
            <span className="ic">
              <Fingerprint size={20} />
            </span>
            <span className="txt">
              <div>Schlüssel dieses Geräts</div>
              <div className="sub mono-block">{fp}</div>
              <div className="sub">Geräte-ID: {deviceId}</div>
            </span>
          </div>
        )}
      </div>

      {pinFor && <PinModal title={pinFor === 'lock' ? 'App-Sperre einrichten' : 'Neue PIN'} onClose={() => setPinFor(null)} onDone={(p) => void setPin(p)} />}
      {timeout && (
        <Modal title="Automatisch sperren" onClose={() => setTimeoutModal(false)}>
          <RadioList
            name="timeout"
            value={cfg.timeout}
            options={TIMEOUTS}
            onChange={(v) => {
              void update({ ...cfg, timeout: v });
              setTimeoutModal(false);
            }}
          />
        </Modal>
      )}
    </div>
  );
}
