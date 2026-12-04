import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Globe, Laptop, LogOut, Monitor, Pencil, QrCode, Smartphone, Tablet } from 'lucide-react';
import { api, errorText, cachedGet, ApiError } from '../../../lib/api';
import { sendLinkTransfer } from '../../../lib/history';
import { listTime } from '../../../lib/format';
import { toast } from '../../../lib/store';
import { Modal, SettingRow, Spinner, Toggle, confirmDialog, promptDialog, SkeletonList } from '../../../components/ui';
import { QrScanner } from '../../../components/QrScanner';
import { Note } from './common';

interface Device {
  id: string;
  name: string | null;
  platform: string;
  createdAt: string;
  lastActiveAt: string;
  current: boolean;
  ip: string | null;
}

const PLATFORM: Record<string, string> = { web: 'Browser', pwa: 'Web-App', android: 'Android', ios: 'iOS', windows: 'Windows', macos: 'macOS', linux: 'Linux', desktop: 'Desktop' };

function icon(p: string) {
  if (p === 'android' || p === 'ios') return <Smartphone size={22} />;
  if (p === 'windows' || p === 'macos' || p === 'linux' || p === 'desktop') return <Monitor size={22} />;
  if (p === 'tablet') return <Tablet size={22} />;
  return <Globe size={22} />;
}

/** Old device side: scan the QR code shown on the new device, approve, optionally send the chat history. */
function LinkFlow({ onClose, onLinked }: { onClose: () => void; onLinked: () => void }) {
  const [step, setStep] = useState<'intro' | 'scan' | 'approved' | 'sending' | 'done'>('intro');
  const [link, setLink] = useState<{ token: string; linkPublicKey: string; deviceId: string } | null>(null);
  const [withMedia, setWithMedia] = useState(false);
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState('');

  const onScan = async (text: string) => {
    const token = text.startsWith('verda-link:') ? text.slice('verda-link:'.length) : null;
    if (!token) {
      toast('Das ist kein Verda-Geräte-QR-Code. Öffne auf dem neuen Gerät „Mit QR-Code verknüpfen“.', 'error');
      return;
    }
    try {
      const r = await api<{ ok: boolean; linkPublicKey: string; deviceId: string }>('/me/link/approve', { body: { token } });
      setLink({ token, linkPublicKey: r.linkPublicKey, deviceId: r.deviceId });
      setStep('approved');
      onLinked();
    } catch (e) {
      toast(errorText(e), 'error');
      setStep('intro');
    }
  };
  const send = async () => {
    if (!link) return;
    setStep('sending');
    try {
      const s = await sendLinkTransfer(link.token, link.linkPublicKey, { includeMedia: withMedia, onProgress: setProgress });
      setResult(`${s.messages} Nachrichten${s.media ? ` und ${s.media} Medien` : ''} wurden verschlüsselt übertragen.`);
      setStep('done');
    } catch (e) {
      toast(errorText(e), 'error');
      setStep('approved');
    }
  };

  if (step === 'scan') return <QrScanner title="Gerät verknüpfen" hint="Scanne den QR-Code auf dem neuen Gerät." onClose={() => setStep('intro')} onResult={(t) => void onScan(t)} />;
  return (
    <Modal title="Gerät verknüpfen" onClose={onClose}>
      {step === 'intro' && (
        <div className="col">
          <ol className="small" style={{ lineHeight: 1.7, margin: 0, paddingLeft: 20 }}>
            <li>Öffne Verda auf dem neuen Gerät (Computer, Tablet, Browser).</li>
            <li>Wähle dort „Mit QR-Code verknüpfen“.</li>
            <li>Scanne den angezeigten QR-Code mit diesem Gerät.</li>
          </ol>
          <Note>Jedes verknüpfte Gerät erhält eigene Schlüssel. Nachrichten werden für jedes Gerät separat Ende-zu-Ende-verschlüsselt. Bis zu 4 weitere Geräte sind möglich.</Note>
          <button className="btn" onClick={() => setStep('scan')}>
            <QrCode size={18} /> QR-Code scannen
          </button>
          <button className="btn secondary small" onClick={async () => {
            const t = await promptDialog('Code manuell eingeben', { placeholder: 'verda-link:…', text: 'Falls die Kamera nicht verfügbar ist, kopiere den Text unter dem QR-Code des neuen Geräts.' });
            if (t) void onScan(t.trim().startsWith('verda-link:') ? t.trim() : `verda-link:${t.trim()}`);
          }}>
            Code manuell eingeben
          </button>
        </div>
      )}
      {step === 'approved' && (
        <div className="col">
          <p>
            <b>Gerät verknüpft.</b> Möchtest du deinen bisherigen Chatverlauf auf das neue Gerät übertragen?
          </p>
          <Note>Der Verlauf wird auf diesem Gerät verschlüsselt (nur das neue Gerät besitzt den Schlüssel) und über den Server übertragen. Die verschlüsselte Datei wird spätestens nach 24 Stunden gelöscht.</Note>
          <label className="row" style={{ justifyContent: 'space-between' }}>
            <span>Medien einschließen (bis 400 MB)</span>
            <Toggle on={withMedia} onChange={setWithMedia} />
          </label>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button className="btn secondary" onClick={onClose}>
              Nicht übertragen
            </button>
            <button className="btn" onClick={() => void send()}>
              Verlauf übertragen
            </button>
          </div>
        </div>
      )}
      {step === 'sending' && (
        <div className="col" style={{ alignItems: 'center' }}>
          <Spinner />
          <p>Verlauf wird verschlüsselt und übertragen … {progress ? `${Math.round(progress * 100)} %` : ''}</p>
          <div className="meter" style={{ width: '100%' }}>
            <span style={{ width: `${Math.round(progress * 100)}%` }} />
          </div>
        </div>
      )}
      {step === 'done' && (
        <div className="col">
          <p>{result}</p>
          <button className="btn" onClick={onClose}>
            Fertig
          </button>
        </div>
      )}
    </Modal>
  );
}

export default function DevicesSection() {
  const [list, setList] = useState<Device[] | null>(() => cachedGet('/me/devices') ?? null);
  const [params, setParams] = useSearchParams();
  const [linking, setLinking] = useState(params.get('scan') === '1');
  const load = useCallback(() => {
    api<Device[]>('/me/devices', { cache: true })
      .then(setList)
      .catch((e) => {
        if (!(e instanceof ApiError && e.status === 0)) toast(errorText(e), 'error');
        setList((l) => l ?? []);
      });
  }, []);
  useEffect(load, [load]);
  useEffect(() => {
    if (params.get('scan')) setParams({}, { replace: true });
  }, [params, setParams]);

  const rename = async (d: Device) => {
    const name = await promptDialog('Gerät umbenennen', { initial: d.name ?? '', confirmLabel: 'Speichern' });
    if (name === null) return;
    await api(`/me/devices/${d.id}`, { method: 'PATCH', body: { name: name.slice(0, 80) } }).catch((e) => toast(errorText(e), 'error'));
    load();
  };
  const remove = async (d: Device) => {
    if (!(await confirmDialog('Gerät abmelden?', `${d.name || PLATFORM[d.platform] || d.platform} wird abgemeldet. Seine Schlüssel und der lokale Verlauf werden ungültig.`, { danger: true, confirmLabel: 'Abmelden' }))) return;
    await api(`/me/devices/${d.id}`, { method: 'DELETE' }).catch((e) => toast(errorText(e), 'error'));
    load();
  };
  const logoutOthers = async () => {
    if (!(await confirmDialog('Alle anderen Geräte abmelden?', 'Alle Geräte außer diesem werden abgemeldet.', { danger: true, confirmLabel: 'Alle abmelden' }))) return;
    const r = await api<{ count: number }>('/me/devices/logout-others', { method: 'POST' }).catch((e) => (toast(errorText(e), 'error'), null));
    if (r) toast(`${r.count} Geräte abgemeldet`, 'success');
    load();
  };

  const others = list?.filter((d) => !d.current) ?? [];
  const current = list?.find((d) => d.current);
  return (
    <div className="settings-page">
      <div className="link-hero">
        <Laptop size={64} strokeWidth={1.3} />
        <p>Nutze Verda auf Computer, Tablet und im Browser – gleichzeitig mit deinem Telefon.</p>
        <button className="btn" onClick={() => setLinking(true)}>
          <QrCode size={18} /> Gerät verknüpfen
        </button>
      </div>
      {!list && <SkeletonList rows={2} />}
      {current && (
        <div className="settings-group">
          <div className="section-title">Dieses Gerät</div>
          <SettingRow icon={icon(current.platform)} title={current.name || PLATFORM[current.platform] || current.platform} sub={`${PLATFORM[current.platform] ?? current.platform} · verknüpft ${listTime(current.createdAt)}`} right={<button className="icon-btn" onClick={() => void rename(current)} aria-label="Umbenennen"><Pencil size={17} /></button>} />
        </div>
      )}
      {list && (
        <div className="settings-group">
          <div className="section-title">Weitere Geräte</div>
          {!others.length && <Note>Keine weiteren Geräte verknüpft.</Note>}
          {others.map((d) => (
            <SettingRow
              key={d.id}
              icon={icon(d.platform)}
              title={d.name || PLATFORM[d.platform] || d.platform}
              sub={`${PLATFORM[d.platform] ?? d.platform} · zuletzt aktiv ${listTime(d.lastActiveAt)}${d.ip ? ` · IP ${d.ip}` : ''}`}
              right={
                <span className="row" style={{ gap: 2 }}>
                  <button className="icon-btn" onClick={() => void rename(d)} aria-label="Umbenennen">
                    <Pencil size={17} />
                  </button>
                  <button className="icon-btn" onClick={() => void remove(d)} aria-label="Abmelden">
                    <LogOut size={17} />
                  </button>
                </span>
              }
            />
          ))}
          {others.length > 0 && <SettingRow icon={<LogOut size={20} />} title="Alle anderen Geräte abmelden" danger onClick={() => void logoutOthers()} />}
        </div>
      )}
      <Note>Deine persönlichen Nachrichten sind auf allen Geräten Ende-zu-Ende-verschlüsselt. Erkennst du ein Gerät nicht, melde es sofort ab und aktiviere die Zwei-Schritt-Verifizierung.</Note>
      {linking && <LinkFlow onClose={() => setLinking(false)} onLinked={load} />}
    </div>
  );
}
