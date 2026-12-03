/** Linked devices (QR linking with end-to-end encrypted history transfer) and encrypted chat backups. */
import { useEffect, useRef, useState } from 'react';
import { CloudUpload, Copy, Database, FileDown, FileUp, Globe, KeyRound, Laptop, LogOut, Monitor, Pencil, QrCode, RotateCcw, Smartphone, Tablet, Trash2 } from 'lucide-react';
import { decryptBackup, encryptBackup, generateRecoveryKey } from '@verda/crypto';
import { api, errorText } from '../../lib/api';
import { on } from '../../lib/bus';
import { kv } from '../../lib/db';
import { toast, useApp } from '../../lib/store';
import { fileSize } from '../../lib/format';
import { saveBlob } from '../../lib/media';
import { createBackup, exportHistory, importHistory, restoreBackup, sendHistoryToLinkedDevice } from '../../lib/history';
import { QrScanner } from '../../components/QrScanner';
import { Modal, Section, SettingRow, Spinner, confirmDialog, promptDialog } from '../../components/ui';
import { Page, relTime } from './common';

interface Device {
  id: string;
  name: string | null;
  platform: string;
  createdAt: string;
  lastActiveAt: string | null;
  current: boolean;
  ip: string | null;
}

const PLATFORM: Record<string, string> = { web: 'Browser', android: 'Android', ios: 'iPhone / iPad', windows: 'Windows', macos: 'macOS', linux: 'Linux', desktop: 'Desktop' };

function deviceIcon(p: string) {
  if (p === 'android' || p === 'ios') return <Smartphone size={22} />;
  if (p === 'tablet') return <Tablet size={22} />;
  if (p === 'web') return <Globe size={22} />;
  if (p === 'windows' || p === 'linux') return <Monitor size={22} />;
  return <Laptop size={22} />;
}

export function DeviceSettings() {
  const [list, setList] = useState<Device[] | null>(null);
  const [scan, setScan] = useState(false);
  const [transfer, setTransfer] = useState<{ token: string; key: string } | null>(null);
  const [progress, setProgress] = useState<number | null>(null);

  const load = () => api<Device[]>('/me/devices').then(setList, (e) => (toast(errorText(e), 'error'), setList([])));
  useEffect(() => {
    void load();
    return on('ws:devices:changed', () => void load());
  }, []);

  const approve = async (text: string) => {
    setScan(false);
    const token = text.trim().replace(/^verda-link:/, '');
    if (!text.startsWith('verda-link:') || token.length < 16) return toast('Das ist kein Verda-Geräte-QR-Code.', 'error');
    try {
      const r = await api<{ linkPublicKey: string; deviceId: string }>('/me/link/approve', { body: { token } });
      toast('Gerät verknüpft', 'success');
      void load();
      setTransfer({ token, key: r.linkPublicKey });
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  const sendHistory = async () => {
    if (!transfer) return;
    setProgress(0);
    try {
      await sendHistoryToLinkedDevice(transfer.token, transfer.key, setProgress);
      toast('Chatverlauf übertragen', 'success');
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setProgress(null);
      setTransfer(null);
    }
  };
  const rename = async (d: Device) => {
    const name = await promptDialog('Gerät umbenennen', { initial: d.name ?? '' });
    if (name === null) return;
    await api(`/me/devices/${d.id}`, { method: 'PATCH', body: { name } }).catch((e) => toast(errorText(e), 'error'));
    void load();
  };
  const remove = async (d: Device) => {
    if (!(await confirmDialog('Gerät abmelden?', `„${d.name || PLATFORM[d.platform] || d.platform}“ wird abgemeldet. Die Schlüssel des Geräts werden widerrufen.`, { danger: true, confirmLabel: 'Abmelden' }))) return;
    await api(`/me/devices/${d.id}`, { method: 'DELETE' }).catch((e) => toast(errorText(e), 'error'));
    void load();
  };
  const others = (list ?? []).filter((d) => !d.current);

  return (
    <Page title="Verknüpfte Geräte">
      <div className="col pad" style={{ alignItems: 'center', textAlign: 'center' }}>
        <div className="avatar" style={{ width: 84, height: 84, background: 'var(--brand-soft)', color: 'var(--brand)' }}>
          <Laptop size={38} />
        </div>
        <p className="small muted" style={{ maxWidth: 480, lineHeight: 1.5 }}>
          Nutze Verda im Browser, auf dem Computer oder einem Tablet. Jedes Gerät hat eigene Schlüssel – Nachrichten werden für jedes Gerät einzeln Ende-zu-Ende-verschlüsselt.
        </p>
        <button className="btn" onClick={() => setScan(true)}>
          <QrCode size={18} /> Gerät hinzufügen
        </button>
        <p className="tiny muted">Öffne Verda auf dem neuen Gerät, wähle „Mit QR-Code verknüpfen“ und scanne den angezeigten Code.</p>
      </div>
      <Section title="Geräte">
        {list === null ? (
          <div className="center pad">
            <Spinner />
          </div>
        ) : (
          list.map((d) => (
            <div key={d.id} className="setting">
              <span className="ic">{deviceIcon(d.platform)}</span>
              <span className="txt">
                <div>
                  {d.name || PLATFORM[d.platform] || d.platform} {d.current && <span className="tag">Dieses Gerät</span>}
                </div>
                <div className="sub">
                  {PLATFORM[d.platform] ?? d.platform} · {d.current ? 'Jetzt aktiv' : `Zuletzt aktiv ${relTime(d.lastActiveAt)}`}
                  {d.ip ? ` · ${d.ip}` : ''}
                </div>
              </span>
              <button className="icon-btn" aria-label="Umbenennen" onClick={() => void rename(d)}>
                <Pencil size={17} />
              </button>
              {!d.current && (
                <button className="icon-btn danger" aria-label="Abmelden" onClick={() => void remove(d)}>
                  <LogOut size={17} />
                </button>
              )}
            </div>
          ))
        )}
        {others.length > 0 && (
          <SettingRow
            icon={<LogOut size={20} />}
            title="Alle anderen Geräte abmelden"
            danger
            onClick={async () => {
              if (!(await confirmDialog('Alle anderen Geräte abmelden?', `${others.length} Gerät(e) werden abgemeldet.`, { danger: true, confirmLabel: 'Abmelden' }))) return;
              const r = await api<{ count: number }>('/me/devices/logout-others', { body: {} });
              toast(`${r.count} Gerät(e) abgemeldet`, 'success');
              void load();
            }}
          />
        )}
      </Section>
      {scan && <QrScanner title="Gerät verknüpfen" hint="Scanne den QR-Code auf dem neuen Gerät." onClose={() => setScan(false)} onResult={(t) => void approve(t)} />}
      {transfer && (
        <Modal title="Chatverlauf übertragen?" onClose={() => progress === null && setTransfer(null)}>
          <p>Möchtest du den Chatverlauf dieses Geräts auf das neue Gerät übertragen?</p>
          <p className="small muted">
            Der Verlauf wird auf diesem Gerät mit dem öffentlichen Schlüssel des neuen Geräts verschlüsselt. Der Server sieht nur unlesbare Daten. Neue Nachrichten erhält das neue Gerät ab jetzt automatisch.
          </p>
          {progress !== null && (
            <div className="progress" style={{ height: 6, background: 'var(--border)', borderRadius: 3, overflow: 'hidden', margin: '10px 0' }}>
              <div style={{ width: `${Math.round(progress * 100)}%`, height: '100%', background: 'var(--brand)' }} />
            </div>
          )}
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button className="btn ghost" disabled={progress !== null} onClick={() => setTransfer(null)}>
              Nicht übertragen
            </button>
            <button className="btn" disabled={progress !== null} onClick={() => void sendHistory()}>
              {progress !== null ? <Spinner size={18} /> : 'Übertragen'}
            </button>
          </div>
        </Modal>
      )}
    </Page>
  );
}

/* ───────────── Backups ───────────── */

export function BackupSettings() {
  const config = useApp((s) => s.config);
  const [info, setInfo] = useState<{ size: number; hint: string; createdAt: string } | null | undefined>(undefined);
  const [last, setLast] = useState<string | null>(null);
  const [create, setCreate] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);

  const load = () => {
    api('/backups').then(setInfo, () => setInfo(null));
    kv.get<string>('lastBackupAt').then((v) => setLast(v ?? null));
  };
  useEffect(load, []);

  const restore = async () => {
    const secret = await promptDialog('Backup wiederherstellen', { text: info?.hint === 'recovery_key' ? 'Gib deinen 64-stelligen Wiederherstellungsschlüssel ein.' : 'Gib das Passwort deines Backups ein.', inputType: 'password' });
    if (!secret) return;
    setBusy('restore');
    try {
      const n = await restoreBackup(secret);
      toast(`${n} Nachrichten wiederhergestellt`, 'success');
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(null);
    }
  };
  const removeBackup = async () => {
    if (!(await confirmDialog('Backup auf dem Server löschen?', 'Das verschlüsselte Backup wird endgültig gelöscht.', { danger: true, confirmLabel: 'Löschen' }))) return;
    await api('/backups', { method: 'DELETE' });
    load();
  };
  const exportFile = async () => {
    const pass = await promptDialog('Backup-Datei verschlüsseln', { text: 'Wähle ein Passwort (mindestens 8 Zeichen). Ohne dieses Passwort kann die Datei nicht geöffnet werden.', inputType: 'password' });
    if (!pass) return;
    if (pass.length < 8) return toast('Mindestens 8 Zeichen', 'error');
    setBusy('file');
    try {
      const enc = await encryptBackup(await exportHistory(), pass);
      saveBlob(new Blob([enc as BlobPart], { type: 'application/octet-stream' }), `verda-backup-${new Date().toISOString().slice(0, 10)}.verda`);
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(null);
    }
  };
  const importFile = async (f: File) => {
    const pass = await promptDialog('Backup-Datei öffnen', { text: 'Gib das Passwort der Backup-Datei ein.', inputType: 'password' });
    if (!pass) return;
    setBusy('file');
    try {
      let plain: Uint8Array;
      try {
        plain = await decryptBackup(new Uint8Array(await f.arrayBuffer()), pass);
      } catch {
        throw new Error('Falsches Passwort oder beschädigte Datei.');
      }
      const n = await importHistory(plain);
      toast(`${n} Nachrichten importiert`, 'success');
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Page title="Chat-Backup">
      <div className="col pad" style={{ alignItems: 'center', textAlign: 'center' }}>
        <div className="avatar" style={{ width: 84, height: 84, background: 'var(--brand-soft)', color: 'var(--brand)' }}>
          <Database size={38} />
        </div>
        <p className="small muted" style={{ maxWidth: 520, lineHeight: 1.5 }}>
          Nachrichten liegen nur auf deinen Geräten. Mit einem Backup sicherst du sie Ende-zu-Ende-verschlüsselt – mit einem Passwort oder einem Wiederherstellungsschlüssel, den nur du kennst. Weder Verda noch
          Administratoren können das Backup öffnen. Medien, die nicht mehr auf dem Server liegen, sind nicht enthalten.
        </p>
      </div>
      <Section title="Cloud-Backup (verschlüsselt auf dem Verda-Server)">
        {info === undefined ? (
          <div className="center pad">
            <Spinner />
          </div>
        ) : info ? (
          <SettingRow icon={<CloudUpload size={20} />} title="Letztes Backup" sub={`${relTime(info.createdAt)} · ${fileSize(info.size)} · ${info.hint === 'recovery_key' ? 'Wiederherstellungsschlüssel' : 'Passwort'}`} />
        ) : (
          <SettingRow icon={<CloudUpload size={20} />} title="Kein Backup vorhanden" sub={last ? `Lokal zuletzt erstellt: ${relTime(last)}` : 'Erstelle jetzt dein erstes Backup.'} />
        )}
        <SettingRow icon={<CloudUpload size={20} />} title="Jetzt sichern" sub={`Maximal ${Math.round((config?.limits.maxUploadBytes ?? 0) / 1024 / 1024) || '?'} MB`} onClick={() => setCreate(true)} />
        {info && <SettingRow icon={busy === 'restore' ? <Spinner size={20} /> : <RotateCcw size={20} />} title="Wiederherstellen" sub="Fehlende Nachrichten aus dem Backup auf dieses Gerät übernehmen" onClick={busy ? undefined : () => void restore()} />}
        {info && <SettingRow icon={<Trash2 size={20} />} title="Backup löschen" danger onClick={() => void removeBackup()} />}
      </Section>
      <Section title="Backup-Datei (lokal)">
        <SettingRow icon={busy === 'file' ? <Spinner size={20} /> : <FileDown size={20} />} title="Als verschlüsselte Datei speichern" sub="Zum Übertragen ohne Server, z. B. per USB-Stick" onClick={busy ? undefined : () => void exportFile()} />
        <SettingRow icon={<FileUp size={20} />} title="Aus Datei wiederherstellen" onClick={busy ? undefined : () => file.current?.click()} />
        <input
          ref={file}
          type="file"
          accept=".verda,application/octet-stream"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void importFile(f);
          }}
        />
      </Section>
      {create && (
        <CreateBackupModal
          onClose={() => setCreate(false)}
          onDone={() => {
            setCreate(false);
            load();
          }}
        />
      )}
    </Page>
  );
}

function CreateBackupModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [mode, setMode] = useState<'passphrase' | 'recovery_key' | null>(null);
  const [pass, setPass] = useState('');
  const [pass2, setPass2] = useState('');
  const [key] = useState(() => generateRecoveryKey());
  const [saved, setSaved] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState('');

  const run = async () => {
    setError('');
    setProgress(0);
    try {
      await createBackup(mode === 'recovery_key' ? key : pass, mode!, setProgress);
      toast('Backup erstellt', 'success');
      onDone();
    } catch (e) {
      setError(errorText(e));
      setProgress(null);
    }
  };

  return (
    <Modal title="Backup erstellen" onClose={() => progress === null && onClose()}>
      {!mode ? (
        <div className="col">
          <p className="small muted">Wie möchtest du dein Backup schützen?</p>
          <SettingRow icon={<KeyRound size={20} />} title="Passwort" sub="Mindestens 8 Zeichen, die du dir merken kannst" onClick={() => setMode('passphrase')} />
          <SettingRow icon={<KeyRound size={20} />} title="64-stelliger Schlüssel" sub="Zufällig erzeugt – sicherer, muss aber notiert werden" onClick={() => setMode('recovery_key')} />
        </div>
      ) : mode === 'passphrase' ? (
        <div className="col">
          <input className="input" type="password" placeholder="Passwort" value={pass} onChange={(e) => setPass(e.target.value)} autoFocus />
          <input className="input" type="password" placeholder="Passwort bestätigen" value={pass2} onChange={(e) => setPass2(e.target.value)} />
          <p className="tiny muted">Wenn du das Passwort vergisst, kann das Backup nicht wiederhergestellt werden – auch nicht vom Support.</p>
          {error && <div className="notice error">{error}</div>}
          {progress !== null && <Progress value={progress} />}
          <button className="btn block" disabled={pass.length < 8 || pass !== pass2 || progress !== null} onClick={() => void run()}>
            {progress !== null ? <Spinner size={18} /> : 'Backup erstellen'}
          </button>
        </div>
      ) : (
        <div className="col">
          <p className="small">Notiere diesen Schlüssel und bewahre ihn sicher auf:</p>
          <div className="card mono-block" style={{ fontFamily: 'monospace', fontSize: 15, letterSpacing: 1, wordBreak: 'break-all', textAlign: 'center', lineHeight: 1.7 }}>
            {key.match(/.{1,4}/g)!.join(' ')}
          </div>
          <button className="btn secondary small" onClick={() => void navigator.clipboard.writeText(key).then(() => toast('Schlüssel kopiert', 'success'))}>
            <Copy size={15} /> Kopieren
          </button>
          <label className="row small">
            <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} /> Ich habe den Schlüssel sicher notiert.
          </label>
          {error && <div className="notice error">{error}</div>}
          {progress !== null && <Progress value={progress} />}
          <button className="btn block" disabled={!saved || progress !== null} onClick={() => void run()}>
            {progress !== null ? <Spinner size={18} /> : 'Backup erstellen'}
          </button>
        </div>
      )}
    </Modal>
  );
}

function Progress({ value }: { value: number }) {
  return (
    <div style={{ height: 6, background: 'var(--border)', borderRadius: 3, overflow: 'hidden' }} role="progressbar" aria-valuenow={Math.round(value * 100)}>
      <div style={{ width: `${Math.round(value * 100)}%`, height: '100%', background: 'var(--brand)', transition: 'width .2s' }} />
    </div>
  );
}
