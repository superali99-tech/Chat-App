import { useCallback, useEffect, useRef, useState } from 'react';
import { CloudDownload, CloudUpload, Download, FileUp, KeyRound, Repeat, Trash2 } from 'lucide-react';
import { generateRecoveryKey } from '@verda/crypto';
import { api, errorText, cachedGet } from '../../../lib/api';
import {
  createBackup,
  exportBackupFile,
  formatRecoveryKey,
  getAutoBackup,
  importBackupFile,
  restoreBackup,
  setAutoBackup,
  type AutoBackupConfig,
  type BackupInfo,
} from '../../../lib/history';
import { fileSize, listTime } from '../../../lib/format';
import { saveBlob } from '../../../lib/media';
import { toast, useApp } from '../../../lib/store';
import { Modal, SettingRow, Spinner, Toggle, confirmDialog, SkeletonList } from '../../../components/ui';
import { Note, RadioList } from './common';

type Method = BackupInfo['hint'];

function SecretStep({ method, setMethod, secret, setSecret, confirm, setConfirm }: { method: Method; setMethod: (m: Method) => void; secret: string; setSecret: (s: string) => void; confirm: string; setConfirm: (s: string) => void }) {
  return (
    <>
      <RadioList
        name="method"
        value={method}
        options={[
          { value: 'passphrase', label: 'Passwort', sub: 'Mindestens 8 Zeichen' },
          { value: 'recovery_key', label: '64-stelliger Wiederherstellungsschlüssel', sub: 'Wird zufällig erzeugt – sicher aufbewahren' },
        ]}
        onChange={(m) => {
          setMethod(m);
          setSecret(m === 'recovery_key' ? generateRecoveryKey() : '');
          setConfirm('');
        }}
      />
      {method === 'passphrase' ? (
        <div className="col" style={{ padding: '0 4px' }}>
          <input className="input" type="password" autoComplete="new-password" placeholder="Passwort" value={secret} onChange={(e) => setSecret(e.target.value)} />
          <input className="input" type="password" autoComplete="new-password" placeholder="Passwort wiederholen" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          {secret && secret.length < 8 && <span className="tiny error-text">Mindestens 8 Zeichen</span>}
          {confirm && confirm !== secret && <span className="tiny error-text">Passwörter stimmen nicht überein</span>}
        </div>
      ) : (
        <div className="col" style={{ padding: '0 4px' }}>
          <div className="mono-block recovery-key">{formatRecoveryKey(secret)}</div>
          <div className="row">
            <button className="btn secondary small" onClick={() => void navigator.clipboard.writeText(secret).then(() => toast('Schlüssel kopiert', 'success'))}>
              Kopieren
            </button>
            <button className="btn secondary small" onClick={() => saveBlob(new Blob([`Verda-Wiederherstellungsschlüssel\n\n${formatRecoveryKey(secret)}\n`], { type: 'text/plain' }), 'verda-wiederherstellungsschluessel.txt')}>
              Als Datei speichern
            </button>
          </div>
          <label className="row small">
            <input type="checkbox" checked={confirm === 'ok'} onChange={(e) => setConfirm(e.target.checked ? 'ok' : '')} /> Ich habe den Schlüssel sicher aufbewahrt. Ohne ihn kann das Backup nicht wiederhergestellt werden.
          </label>
        </div>
      )}
    </>
  );
}

function CreateModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [method, setMethod] = useState<Method>('passphrase');
  const [secret, setSecret] = useState('');
  const [confirm, setConfirm] = useState('');
  const [media, setMedia] = useState(false);
  const [auto, setAuto] = useState<AutoBackupConfig['frequency']>('weekly');
  const [step, setStep] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | undefined>();
  const valid = method === 'passphrase' ? secret.length >= 8 && secret === confirm : confirm === 'ok';

  const run = async () => {
    try {
      const { stats } = await createBackup(secret, method, {
        includeMedia: media,
        onProgress: (s, p) => {
          setStep(s);
          setProgress(p);
        },
      });
      await setAutoBackup(auto === 'off' ? null : { frequency: auto, includeMedia: media, hint: method, secret, lastRun: Date.now() });
      toast(`Backup erstellt: ${stats.messages} Nachrichten${stats.media ? `, ${stats.media} Medien` : ''}`, 'success');
      onDone();
      onClose();
    } catch (e) {
      toast(errorText(e), 'error');
      setStep(null);
    }
  };

  return (
    <Modal
      title="Verschlüsseltes Backup erstellen"
      onClose={onClose}
      footer={
        <button className="btn" disabled={!valid || !!step} onClick={() => void run()}>
          {step && <Spinner size={16} />} Backup erstellen
        </button>
      }
    >
      {step ? (
        <div className="col" style={{ alignItems: 'center' }}>
          <p>{step}</p>
          {progress !== undefined && (
            <div className="meter" style={{ width: '100%' }}>
              <span style={{ width: `${Math.round(progress * 100)}%` }} />
            </div>
          )}
        </div>
      ) : (
        <div className="col">
          <p className="small" style={{ margin: 0 }}>
            Dein Chatverlauf wird auf diesem Gerät mit deinem Passwort bzw. Schlüssel verschlüsselt (PBKDF2 + AES-256-GCM) und dann hochgeladen. Weder der Betreiber noch Verda können ihn entschlüsseln. Geht das Passwort verloren, ist das Backup nicht wiederherstellbar.
          </p>
          <SecretStep method={method} setMethod={setMethod} secret={secret} setSecret={setSecret} confirm={confirm} setConfirm={setConfirm} />
          <label className="row" style={{ justifyContent: 'space-between' }}>
            <span>Medien einschließen</span>
            <Toggle on={media} onChange={setMedia} />
          </label>
          <div className="section-title" style={{ padding: '6px 0 0' }}>
            Automatisch sichern
          </div>
          <select className="input" value={auto} onChange={(e) => setAuto(e.target.value as AutoBackupConfig['frequency'])} aria-label="Automatisch sichern">
            <option value="off">Aus</option>
            <option value="daily">Täglich</option>
            <option value="weekly">Wöchentlich</option>
            <option value="monthly">Monatlich</option>
          </select>
          <p className="tiny muted" style={{ margin: 0 }}>
            Für automatische Backups wird das Passwort bzw. der Schlüssel nur auf diesem Gerät gespeichert (wie dein Chatverlauf). Backups mit Medien laufen nur im WLAN.
          </p>
        </div>
      )}
    </Modal>
  );
}

function RestoreModal({ info, file, onClose }: { info: BackupInfo | null; file?: File; onClose: () => void }) {
  const [secret, setSecret] = useState('');
  const [hint, setHint] = useState<Method>(info?.hint ?? 'passphrase');
  const [step, setStep] = useState<string | null>(null);
  const run = async () => {
    try {
      setStep('Wird wiederhergestellt …');
      const stats = file ? await importBackupFile(file, secret, hint) : await restoreBackup(secret, hint, setStep);
      toast(`Wiederhergestellt: ${stats.messages} neue Nachrichten${stats.media ? `, ${stats.media} Medien` : ''}`, 'success');
      onClose();
    } catch (e) {
      toast(errorText(e), 'error');
      setStep(null);
    }
  };
  return (
    <Modal
      title={file ? 'Aus Datei wiederherstellen' : 'Backup wiederherstellen'}
      onClose={onClose}
      footer={
        <button className="btn" disabled={!secret || !!step} onClick={() => void run()}>
          {step && <Spinner size={16} />} Wiederherstellen
        </button>
      }
    >
      {step ? (
        <p className="center">{step}</p>
      ) : (
        <div className="col">
          {file && (
            <RadioList
              name="hint"
              value={hint}
              options={[
                { value: 'passphrase', label: 'Passwort' },
                { value: 'recovery_key', label: 'Wiederherstellungsschlüssel' },
              ]}
              onChange={setHint}
            />
          )}
          <input
            className="input"
            type={hint === 'recovery_key' ? 'text' : 'password'}
            inputMode={hint === 'recovery_key' ? 'numeric' : undefined}
            placeholder={hint === 'recovery_key' ? '64-stelliger Schlüssel' : 'Passwort'}
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
            autoFocus
          />
          <p className="tiny muted" style={{ margin: 0 }}>
            Vorhandene Nachrichten auf diesem Gerät bleiben erhalten; fehlende Nachrichten und Medien werden ergänzt.
          </p>
        </div>
      )}
    </Modal>
  );
}

function ExportModal({ onClose }: { onClose: () => void }) {
  const [secret, setSecret] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const blob = await exportBackupFile(secret);
      saveBlob(blob, `verda-backup-${new Date().toISOString().slice(0, 10)}.vrdb`);
      onClose();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Backup als Datei exportieren"
      onClose={onClose}
      footer={
        <button className="btn" disabled={busy || secret.length < 8 || secret !== confirm} onClick={() => void run()}>
          {busy && <Spinner size={16} />} Exportieren
        </button>
      }
    >
      <div className="col">
        <p className="small" style={{ margin: 0 }}>
          Erstellt eine verschlüsselte Datei mit allen Nachrichten und heruntergeladenen Medien dieses Geräts – ohne Server. Du kannst sie auf einem anderen Gerät über „Aus Datei wiederherstellen“ importieren.
        </p>
        <input className="input" type="password" placeholder="Passwort (mind. 8 Zeichen)" value={secret} onChange={(e) => setSecret(e.target.value)} />
        <input className="input" type="password" placeholder="Passwort wiederholen" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
      </div>
    </Modal>
  );
}

export default function BackupsSection() {
  const config = useApp((s) => s.config);
  const [info, setInfo] = useState<BackupInfo | null | undefined>(() => cachedGet<BackupInfo | null>('/backups'));
  const [auto, setAutoState] = useState<AutoBackupConfig | null>(null);
  const [modal, setModal] = useState<null | 'create' | 'restore' | 'export'>(null);
  const [file, setFile] = useState<File | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const enabled = config?.features?.backups !== false;

  const load = useCallback(() => {
    api<BackupInfo | null>('/backups', { cache: true })
      .then(setInfo)
      .catch(() => setInfo((i) => (i === undefined ? null : i)));
    void getAutoBackup().then(setAutoState);
  }, []);
  useEffect(load, [load]);

  const remove = async () => {
    if (!(await confirmDialog('Backup löschen?', 'Das verschlüsselte Backup wird vom Server gelöscht. Automatische Backups werden deaktiviert.', { danger: true, confirmLabel: 'Löschen' }))) return;
    await api('/backups', { method: 'DELETE' }).catch((e) => toast(errorText(e), 'error'));
    await setAutoBackup(null);
    load();
  };
  const changeAuto = async (frequency: AutoBackupConfig['frequency']) => {
    if (!auto) return setModal('create');
    await setAutoBackup(frequency === 'off' ? null : { ...auto, frequency });
    load();
  };

  return (
    <div className="settings-page">
      <div className="link-hero">
        <CloudUpload size={60} strokeWidth={1.3} />
        <p>Sichere deinen Chatverlauf Ende-zu-Ende-verschlüsselt, um ihn bei Gerätewechsel oder Neuinstallation wiederherzustellen.</p>
      </div>
      {!enabled && <Note>Server-Backups sind auf diesem Server deaktiviert. Du kannst Backups weiterhin als Datei exportieren.</Note>}
      <div className="settings-group">
        <div className="section-title">Letztes Backup</div>
        {info === undefined ? (
          <SkeletonList rows={1} avatar={false} />
        ) : info ? (
          <SettingRow icon={<KeyRound size={20} />} title={`${listTime(info.createdAt)} · ${fileSize(info.size)}`} sub={info.hint === 'recovery_key' ? 'Geschützt mit Wiederherstellungsschlüssel' : 'Geschützt mit Passwort'} />
        ) : (
          <Note>Noch kein Backup auf dem Server.</Note>
        )}
        {auto?.lastError && <Note>Letztes automatisches Backup fehlgeschlagen: {auto.lastError}</Note>}
        {enabled && <SettingRow icon={<CloudUpload size={20} />} title={info ? 'Neues Backup erstellen' : 'Backup erstellen'} sub="Ersetzt das bisherige Backup" onClick={() => setModal('create')} />}
        {enabled && info && <SettingRow icon={<CloudDownload size={20} />} title="Backup wiederherstellen" sub="Nachrichten aus dem Backup auf dieses Gerät laden" onClick={() => setModal('restore')} />}
        {enabled && (
          <SettingRow
            icon={<Repeat size={20} />}
            title={'Auto\u00admatisch sichern'}
            sub={auto ? { daily: 'Täglich', weekly: 'Wöchentlich', monthly: 'Monatlich', off: 'Aus' }[auto.frequency] + (auto.lastRun ? ` · zuletzt ${listTime(auto.lastRun)}` : '') : 'Aus'}
            right={
              <select className="input small-select" value={auto?.frequency ?? 'off'} onChange={(e) => void changeAuto(e.target.value as AutoBackupConfig['frequency'])} aria-label="Automatisch sichern">
                <option value="off">Aus</option>
                <option value="daily">Täglich</option>
                <option value="weekly">Wöchentlich</option>
                <option value="monthly">Monatlich</option>
              </select>
            }
          />
        )}
        {info && <SettingRow icon={<Trash2 size={20} />} title="Backup vom Server löschen" danger onClick={() => void remove()} />}
      </div>
      <div className="settings-group">
        <div className="section-title">Datei (ohne Server)</div>
        <SettingRow icon={<Download size={20} />} title="Als verschlüsselte Datei exportieren" onClick={() => setModal('export')} />
        <SettingRow icon={<FileUp size={20} />} title="Aus Datei wiederherstellen" onClick={() => fileRef.current?.click()} />
        <input
          ref={fileRef}
          type="file"
          hidden
          accept=".vrdb,application/octet-stream"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) setFile(f);
          }}
        />
      </div>
      <Note>Für den Umzug auf ein zusätzliches Gerät ist kein Backup nötig: Beim Verknüpfen über „Verknüpfte Geräte“ kann der Verlauf direkt verschlüsselt übertragen werden.</Note>
      {modal === 'create' && <CreateModal onClose={() => setModal(null)} onDone={load} />}
      {modal === 'restore' && <RestoreModal info={info ?? null} onClose={() => setModal(null)} />}
      {modal === 'export' && <ExportModal onClose={() => setModal(null)} />}
      {file && <RestoreModal info={null} file={file} onClose={() => setFile(null)} />}
    </div>
  );
}
