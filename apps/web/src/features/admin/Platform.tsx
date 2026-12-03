import { useEffect, useState } from 'react';
import { BellRing, Megaphone, Plus, Send, Trash2, Wrench } from 'lucide-react';
import { api, errorText } from '../../lib/api';
import { fmtDateTime } from '../../lib/format';
import { toast } from '../../lib/store';
import { Spinner, Toggle, confirmDialog } from '../../components/ui';
import { ANNOUNCEMENT_KIND, Card, LoadError, Loading, useCan, useLoad } from './common';

/* ───────────── announcements + push ───────────── */

interface Announcement {
  id: string;
  kind: string;
  title: string;
  body: string;
  version: string | null;
  url: string | null;
  active: boolean;
  createdAt: string;
  expiresAt: string | null;
}

const isAbsUrl = (u: string) => /^https?:\/\/\S+\.\S+/.test(u);

export function Announcements() {
  const can = useCan();
  const list = useLoad(() => api<Announcement[]>('/admin/announcements'), []);
  const [kind, setKind] = useState('info');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [version, setVersion] = useState('');
  const [url, setUrl] = useState('');
  const [expires, setExpires] = useState('');
  const [push, setPush] = useState(false);
  const [busy, setBusy] = useState(false);
  const urlInvalid = !!url.trim() && !isAbsUrl(url.trim());

  const publish = async () => {
    if (push && !(await confirmDialog('Ankündigung mit Push senden?', 'Alle Nutzer mit aktivierten Benachrichtigungen erhalten eine Push-Nachricht.', { confirmLabel: 'Veröffentlichen' }))) return;
    setBusy(true);
    try {
      await api('/admin/announcements', {
        body: {
          kind,
          title: title.trim(),
          body: body.trim(),
          version: kind === 'update' && version.trim() ? version.trim() : undefined,
          url: url.trim() || undefined,
          expiresAt: expires ? new Date(expires).toISOString() : undefined,
          push,
        },
      });
      toast('Ankündigung veröffentlicht', 'success');
      setTitle('');
      setBody('');
      setVersion('');
      setUrl('');
      setExpires('');
      setPush(false);
      list.reload();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const toggle = async (a: Announcement) => {
    try {
      await api(`/admin/announcements/${a.id}`, { method: 'PATCH', body: { active: !a.active } });
      list.reload();
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  const remove = async (a: Announcement) => {
    if (!(await confirmDialog('Ankündigung löschen?', `„${a.title}“ wird entfernt.`, { danger: true, confirmLabel: 'Löschen' }))) return;
    try {
      await api(`/admin/announcements/${a.id}`, { method: 'DELETE' });
      list.reload();
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };

  return (
    <div className="admin-page">
      <Card title="Neue Ankündigung">
        <p className="small muted" style={{ marginTop: 0 }}>
          Aktive Ankündigungen erscheinen in allen Apps oberhalb der Chatliste. Eine Ankündigung vom Typ „App-Update“ mit Versionsnummer zeigt außerdem den Hinweis „Neue Version verfügbar“.
        </p>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="an-kind">Typ</label>
            <select id="an-kind" className="select" value={kind} onChange={(e) => setKind(e.target.value)}>
              {Object.entries(ANNOUNCEMENT_KIND).map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </select>
          </div>
          {kind === 'update' && (
            <div className="field">
              <label htmlFor="an-version">Neue Version</label>
              <input id="an-version" className="input" placeholder="z. B. 1.2.0" maxLength={30} value={version} onChange={(e) => setVersion(e.target.value)} />
            </div>
          )}
          <div className="field">
            <label htmlFor="an-exp">Sichtbar bis (optional)</label>
            <input id="an-exp" className="input" type="datetime-local" value={expires} onChange={(e) => setExpires(e.target.value)} />
          </div>
        </div>
        <div className="field">
          <label htmlFor="an-title">Titel</label>
          <input id="an-title" className="input" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="an-body">Text</label>
          <textarea id="an-body" className="textarea" rows={4} maxLength={4000} value={body} onChange={(e) => setBody(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="an-url">Link (optional)</label>
          <input id="an-url" className="input" type="url" placeholder="https://…" value={url} onChange={(e) => setUrl(e.target.value)} aria-invalid={urlInvalid} />
          {urlInvalid && <span className="hint danger-text">Bitte eine vollständige Adresse mit https:// angeben.</span>}
        </div>
        <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <label className="row small" style={{ cursor: 'pointer', gap: 8 }}>
            <Toggle on={push} onChange={setPush} label="Zusätzlich als Push-Benachrichtigung senden" /> Zusätzlich als Push-Benachrichtigung senden
          </label>
          <button className="btn" disabled={busy || !title.trim() || urlInvalid || (kind === 'update' && !version.trim())} onClick={() => void publish()}>
            {busy ? <Spinner size={16} /> : <Megaphone size={16} />} Veröffentlichen
          </button>
        </div>
      </Card>

      <Card title="Ankündigungen">
        {list.error && <LoadError error={list.error} retry={list.reload} />}
        {!list.data && !list.error && <Loading />}
        {list.data && !list.data.length && <p className="small muted">Noch keine Ankündigungen.</p>}
        <div className="col">
          {list.data?.map((a) => {
            const expired = !!a.expiresAt && Date.parse(a.expiresAt) < Date.now();
            return (
              <div key={a.id} className={`announcement-row${a.active && !expired ? '' : ' inactive'}`}>
                <div className="grow">
                  <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                    <span className={`tag${a.kind === 'warning' || a.kind === 'maintenance' ? ' warn' : ' brand'}`}>{ANNOUNCEMENT_KIND[a.kind] ?? a.kind}</span>
                    {a.version && <span className="tag">Version {a.version}</span>}
                    <b>{a.title}</b>
                  </div>
                  {a.body && <p className="small" style={{ margin: '6px 0 0', whiteSpace: 'pre-wrap' }}>{a.body}</p>}
                  <div className="tiny muted" style={{ marginTop: 4 }}>
                    {fmtDateTime(a.createdAt)}
                    {a.expiresAt ? ` · ${expired ? 'abgelaufen' : 'bis'} ${fmtDateTime(a.expiresAt)}` : ''}
                    {a.url ? ` · ${a.url}` : ''}
                  </div>
                </div>
                <Toggle on={a.active} onChange={() => void toggle(a)} label={a.active ? 'Deaktivieren' : 'Aktivieren'} />
                <button className="icon-btn" onClick={() => void remove(a)} aria-label="Löschen" title="Löschen">
                  <Trash2 size={17} />
                </button>
              </div>
            );
          })}
        </div>
      </Card>

      {can('push.broadcast') && <PushCard />}
    </div>
  );
}

function PushCard() {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async () => {
    if (!(await confirmDialog('Push an alle Nutzer senden?', `„${title.trim()}“ wird an alle Geräte mit aktivierten Benachrichtigungen gesendet und erscheint in den Mitteilungen. Das lässt sich nicht zurücknehmen.`, { confirmLabel: 'Senden', danger: true })))
      return;
    setBusy(true);
    try {
      await api('/admin/push', { body: { title: title.trim(), body: body.trim(), url: url.trim() || undefined } });
      toast('Push-Versand gestartet', 'success');
      setTitle('');
      setBody('');
      setUrl('');
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card
      title={
        <>
          <BellRing size={17} style={{ verticalAlign: -3 }} /> Systembenachrichtigung an alle
        </>
      }
    >
      <p className="small muted" style={{ marginTop: 0 }}>
        Nur für wichtige Hinweise (Sicherheit, Störungen). Höchstens ein Versand pro Minute.
      </p>
      <div className="field">
        <label htmlFor="push-title">Titel</label>
        <input id="push-title" className="input" maxLength={100} value={title} onChange={(e) => setTitle(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="push-body">Text</label>
        <textarea id="push-body" className="textarea" rows={2} maxLength={300} value={body} onChange={(e) => setBody(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="push-url">Ziel in der App (optional)</label>
        <input id="push-url" className="input" placeholder="/settings/inbox" maxLength={300} value={url} onChange={(e) => setUrl(e.target.value)} />
      </div>
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <button className="btn danger" disabled={busy || !title.trim()} onClick={() => void send()}>
          {busy ? <Spinner size={16} /> : <Send size={16} />} An alle senden
        </button>
      </div>
    </Card>
  );
}

/* ───────────── feature flags ───────────── */

interface Flag {
  key: string;
  enabled: boolean;
  description: string;
  rollout: number;
  updatedAt?: string;
}

export function Flags() {
  const list = useLoad(() => api<Flag[]>('/admin/flags'), []);
  const [flags, setFlags] = useState<Flag[]>([]);
  const [newKey, setNewKey] = useState('');
  const [newDesc, setNewDesc] = useState('');
  useEffect(() => {
    if (list.data) setFlags(list.data);
  }, [list.data]);

  const save = async (key: string, patch: Partial<Flag>) => {
    const cur = flags.find((f) => f.key === key);
    const next = { enabled: patch.enabled ?? cur?.enabled ?? true, description: patch.description ?? cur?.description, rollout: patch.rollout ?? cur?.rollout };
    setFlags((fs) => fs.map((f) => (f.key === key ? { ...f, ...patch } : f)));
    try {
      const f = await api<Flag>(`/admin/flags/${encodeURIComponent(key)}`, { method: 'PUT', body: next });
      setFlags((fs) => (fs.some((x) => x.key === key) ? fs.map((x) => (x.key === key ? { ...x, ...f } : x)) : [...fs, f].sort((a, b) => a.key.localeCompare(b.key))));
    } catch (e) {
      toast(errorText(e), 'error');
      list.reload();
    }
  };

  const keyValid = /^[a-z0-9_.-]{2,50}$/.test(newKey);
  return (
    <div className="admin-page">
      <p className="small muted" style={{ margin: 0 }}>
        Schaltet Funktionen für alle Apps ein oder aus. Mit einem Rollout unter 100 % bekommt nur dieser Anteil der Nutzer die Funktion – immer dieselben Personen. Der Server setzt die Einstellung durch; verbundene Geräte aktualisieren sich innerhalb weniger Sekunden.
      </p>
      {list.error && <LoadError error={list.error} retry={list.reload} />}
      {!list.data && !list.error && <Loading />}
      {list.data && (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Funktion</th>
                <th>Schlüssel</th>
                <th>Rollout</th>
                <th>Aktiv</th>
              </tr>
            </thead>
            <tbody>
              {flags.map((f) => (
                <tr key={f.key}>
                  <td>{f.description || <span className="muted">ohne Beschreibung</span>}</td>
                  <td className="mono small">{f.key}</td>
                  <td>
                    <span className="row" style={{ gap: 4 }}>
                      <input
                        className="input small-input"
                        type="number"
                        min={0}
                        max={100}
                        defaultValue={f.rollout}
                        aria-label={`Rollout ${f.key} in Prozent`}
                        onBlur={(e) => {
                          const v = Math.max(0, Math.min(100, Math.round(Number(e.target.value) || 0)));
                          if (v !== f.rollout) void save(f.key, { rollout: v });
                        }}
                      />
                      %
                    </span>
                  </td>
                  <td>
                    <Toggle on={f.enabled} onChange={(v) => void save(f.key, { enabled: v })} label={`${f.description || f.key} aktiv`} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Card title="Neues Flag">
        <div className="form-grid">
          <div className="field">
            <label htmlFor="flag-key">Schlüssel</label>
            <input id="flag-key" className="input mono" placeholder="z. B. new_composer" value={newKey} onChange={(e) => setNewKey(e.target.value.toLowerCase())} aria-invalid={!!newKey && !keyValid} />
            <span className="hint">Kleinbuchstaben, Ziffern, Punkt, Binde- und Unterstrich</span>
          </div>
          <div className="field">
            <label htmlFor="flag-desc">Beschreibung</label>
            <input id="flag-desc" className="input" maxLength={200} value={newDesc} onChange={(e) => setNewDesc(e.target.value)} />
          </div>
        </div>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button
            className="btn small"
            disabled={!keyValid || flags.some((f) => f.key === newKey)}
            onClick={() => {
              void save(newKey, { enabled: false, description: newDesc.trim(), rollout: 100 });
              setNewKey('');
              setNewDesc('');
            }}
          >
            <Plus size={15} /> Anlegen (deaktiviert)
          </button>
        </div>
      </Card>
    </div>
  );
}

/* ───────────── maintenance ───────────── */

export function Maintenance() {
  const state = useLoad(() => api<{ enabled: boolean; message: string }>('/admin/maintenance'), []);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (state.data) setMessage(state.data.message ?? '');
  }, [state.data]);

  const set = async (enabled: boolean) => {
    if (enabled && !(await confirmDialog('Wartungsmodus aktivieren?', 'Der Server lehnt danach Anfragen und neue Verbindungen aller Nutzer ab (Team-Konten ausgenommen); die Apps zeigen den Wartungshinweis. Nicht gesendete Nachrichten bleiben auf den Geräten und werden nach der Wartung zugestellt.', { danger: true, confirmLabel: 'Aktivieren' })))
      return;
    setBusy(true);
    try {
      await api('/admin/maintenance', { method: 'PUT', body: { enabled, message: message.trim() } });
      toast(enabled ? 'Wartungsmodus aktiv' : 'Wartungsmodus beendet', 'success');
      state.reload();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  if (!state.data) return state.error ? <LoadError error={state.error} retry={state.reload} /> : <Loading />;
  const on = state.data.enabled;
  return (
    <div className="admin-page">
      <Card
        title={
          <>
            <Wrench size={17} style={{ verticalAlign: -3 }} /> Wartungsmodus
          </>
        }
        actions={on ? <span className="tag warn">aktiv</span> : <span className="tag brand">aus</span>}
      >
        <p className="small muted" style={{ marginTop: 0 }}>
          Während der Wartung lehnt der Server Anfragen von Nutzern ab (Team-Konten sind ausgenommen). Die Apps zeigen den Hinweis unten an und verbinden sich automatisch neu, sobald die Wartung beendet ist.
        </p>
        <div className="field">
          <label htmlFor="mt-msg">Hinweis für Nutzer</label>
          <textarea id="mt-msg" className="textarea" rows={3} maxLength={500} placeholder="Wir führen Wartungsarbeiten durch und sind in etwa 30 Minuten wieder da." value={message} onChange={(e) => setMessage(e.target.value)} />
        </div>
        <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
          {on && (
            <button className="btn secondary" disabled={busy} onClick={() => void set(true)}>
              Hinweis aktualisieren
            </button>
          )}
          <button className={`btn${on ? '' : ' danger'}`} disabled={busy} onClick={() => void set(!on)}>
            {busy && <Spinner size={16} />} {on ? 'Wartung beenden' : 'Wartungsmodus aktivieren'}
          </button>
        </div>
      </Card>
    </div>
  );
}
