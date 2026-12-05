import { useRef, useState } from 'react';
import { BellRing, Check, Copy, FileUp, PhoneCall, Trash2, X } from 'lucide-react';
import { api, errorText } from '../../lib/api';
import { toast } from '../../lib/store';
import { Spinner, confirmDialog } from '../../components/ui';
import { Card, LoadError, Loading, useLoad } from './common';

/* ───────────── push in the Android app (Firebase) ───────────── */

interface FcmState {
  ready: boolean;
  serviceAccount: { projectId: string; email: string; source: 'env' | 'admin' } | null;
  client: { projectId: string; appId: string; source: 'env' | 'admin' } | null;
  mismatch: boolean;
  androidPackage: string;
  devices: number;
}

type FileKind = 'googleServices' | 'serviceAccount';

/**
 * Notifications while the Android app is closed, and the "Anruf von …" screen for calls: a free Firebase project sends
 * them. The two files from the Firebase console are uploaded here; the private key stays on the server.
 */
export default function PushSetup() {
  const state = useLoad(() => api<FcmState>('/admin/push/fcm'), []);
  const [s, setS] = useState<FcmState | null>(null);
  const [busy, setBusy] = useState<FileKind | 'remove' | null>(null);
  const cur = s ?? state.data;

  if (!cur) return state.error ? <LoadError error={state.error} retry={state.reload} /> : <Loading />;

  const upload = async (kind: FileKind, file: File) => {
    if (file.size > 100_000) return toast('Die Datei ist zu groß – bitte die JSON-Datei aus Firebase wählen.', 'error');
    setBusy(kind);
    try {
      const text = await file.text();
      const next = await api<FcmState>('/admin/push/fcm', { method: 'PUT', body: { [kind]: text } });
      setS(next);
      toast(next.ready ? 'Push ist eingerichtet – die Android-App meldet sich beim nächsten Öffnen an' : 'Datei gespeichert', 'success');
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!(await confirmDialog('Firebase entfernen?', 'Die Android-App bekommt dann keine Benachrichtigungen mehr, wenn sie geschlossen ist.', { confirmLabel: 'Entfernen', danger: true })))
      return;
    setBusy('remove');
    try {
      setS(await api<FcmState>('/admin/push/fcm', { method: 'DELETE' }));
      toast('Firebase entfernt');
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(null);
    }
  };

  const copyPackage = () =>
    void navigator.clipboard
      ?.writeText(cur.androidPackage)
      .then(() => toast('Paketname kopiert'))
      .catch(() => {});

  return (
    <div className="admin-page">
      <Card
        title={
          <>
            <BellRing size={17} style={{ verticalAlign: -3 }} /> Push für die Android-App
          </>
        }
      >
        <div className={`push-setup-status${cur.ready ? ' ok' : ''}`} role="status">
          {cur.ready ? <Check size={18} /> : <X size={18} />}
          <div>
            <b>{cur.ready ? 'Eingerichtet' : 'Noch nicht eingerichtet'}</b>
            <span>
              {cur.ready
                ? `Nachrichten und Anrufe kommen auch an, wenn Verda geschlossen ist. ${cur.devices === 1 ? '1 Handy ist' : `${cur.devices} Handys sind`} angemeldet.`
                : 'Ohne Firebase meldet die Android-App Nachrichten und Anrufe nur, solange sie im Hintergrund läuft.'}
            </span>
          </div>
        </div>
        {cur.mismatch && <p className="small error-text">Die beiden Dateien gehören zu verschiedenen Firebase-Projekten. Lade beide aus demselben Projekt hoch.</p>}

        <div className="push-setup-what">
          <PhoneCall size={18} />
          <span className="small">
            Damit klingelt ein Anruf mit dem Bildschirm <b>„Anruf von …“</b> (auch auf dem Sperrbildschirm), und neue Nachrichten erscheinen sofort – auch bei geschlossener App. Firebase ist kostenlos.
          </span>
        </div>

        <ol className="push-setup-steps">
          <li>
            Öffne <b>console.firebase.google.com</b>, melde dich mit einem Google-Konto an und lege ein Projekt an (z. B. „Verda“). Google Analytics brauchst du nicht.
          </li>
          <li>
            Im Projekt: <b>App hinzufügen → Android</b>. Als Paketname eintragen:{' '}
            <button type="button" className="push-setup-package" onClick={copyPackage} title="Kopieren">
              <code>{cur.androidPackage}</code> <Copy size={13} />
            </button>
            . Die anderen Felder leer lassen, <b>App registrieren</b>, dann <b>google-services.json herunterladen</b>. Die weiteren Schritte dort überspringen.
          </li>
          <li>
            Oben links auf das Zahnrad → <b>Projekteinstellungen → Dienstkonten</b> → <b>Neuen privaten Schlüssel generieren</b>. Eine JSON-Datei wird heruntergeladen.
          </li>
          <li>Beide Dateien hier hochladen – fertig. Die Android-App (ab Version 1.5.0) meldet sich beim nächsten Öffnen an.</li>
        </ol>

        <FileRow
          title="google-services.json"
          hint="Aus Schritt 2"
          done={cur.client ? `Projekt „${cur.client.projectId}“` : null}
          env={cur.client?.source === 'env'}
          busy={busy === 'googleServices'}
          onFile={(f) => void upload('googleServices', f)}
        />
        <FileRow
          title="Privater Schlüssel (Dienstkonto)"
          hint="Aus Schritt 3 – bleibt geheim auf dem Server"
          done={cur.serviceAccount ? `Projekt „${cur.serviceAccount.projectId}“ · ${cur.serviceAccount.email}` : null}
          env={cur.serviceAccount?.source === 'env'}
          busy={busy === 'serviceAccount'}
          onFile={(f) => void upload('serviceAccount', f)}
        />

        <p className="small muted">Der private Schlüssel wird nie angezeigt und nicht an die Apps gegeben. Die Android-App bekommt nur die öffentlichen Angaben aus der google-services.json.</p>
        {(cur.client?.source === 'admin' || cur.serviceAccount?.source === 'admin') && (
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button className="btn secondary small" disabled={busy !== null} onClick={() => void remove()}>
              {busy === 'remove' ? <Spinner size={14} /> : <Trash2 size={14} />} Entfernen
            </button>
          </div>
        )}
      </Card>
    </div>
  );
}

function FileRow({ title, hint, done, env, busy, onFile }: { title: string; hint: string; done: string | null; env?: boolean; busy: boolean; onFile: (f: File) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="push-setup-file">
      <div className={`push-setup-file-icon${done ? ' ok' : ''}`}>{done ? <Check size={16} /> : <FileUp size={16} />}</div>
      <div className="push-setup-file-text">
        <b>{title}</b>
        <span className="small muted">{done ? `${done}${env ? ' (aus den Server-Einstellungen)' : ''}` : hint}</span>
      </div>
      {env ? (
        <span className="tag">Server</span>
      ) : (
        <>
          <input
            ref={input}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) onFile(f);
            }}
          />
          <button className={`btn small${done ? ' secondary' : ''}`} disabled={busy} onClick={() => input.current?.click()}>
            {busy ? <Spinner size={14} /> : done ? 'Ersetzen' : 'Hochladen'}
          </button>
        </>
      )}
    </div>
  );
}
