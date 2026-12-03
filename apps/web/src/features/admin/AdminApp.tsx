/**
 * Admin dashboard. Staff see aggregated statistics, metadata, reports and support tickets.
 * Private messages are end-to-end encrypted: nothing here can (or tries to) read them.
 */
import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { NavLink, Route, Routes, useNavigate } from 'react-router-dom';
import { ArrowLeft, Ban, Check, LogOut, RefreshCw, Search, ShieldCheck, Trash2, UserCheck, X } from 'lucide-react';
import { api, errorText } from '../../lib/api';
import { listTime } from '../../lib/format';
import { toast, useApp } from '../../lib/store';
import { Avatar, Modal, Spinner, confirmDialog, promptDialog } from '../../components/ui';
import { BarList, ColumnChart, Meter, StatTile, fmtBytes, fmtNumber } from './charts';

const More = lazy(() => import('./AdminMore'));

export interface AdminMe {
  role: string;
  permissions: string[];
}
export const can = (me: AdminMe | null, p: string) => !!me && (me.permissions.includes('*') || me.permissions.includes(p));

const TABS: { path: string; label: string; perm: string }[] = [
  { path: '', label: 'Übersicht', perm: 'stats.view' },
  { path: 'users', label: 'Nutzer', perm: 'users.view' },
  { path: 'reports', label: 'Meldungen', perm: 'reports' },
  { path: 'channels', label: 'Kanäle', perm: 'channels.moderate' },
  { path: 'verifications', label: 'Verifizierung', perm: 'verification' },
  { path: 'tickets', label: 'Support', perm: 'tickets' },
  { path: 'announcements', label: 'Ankündigungen', perm: 'announcements' },
  { path: 'flags', label: 'Funktionen & Wartung', perm: 'flags' },
  { path: 'security', label: 'Sicherheit', perm: 'security.view' },
  { path: 'audit', label: 'Protokoll', perm: 'audit.view' },
];

export default function AdminApp() {
  const nav = useNavigate();
  const [me, setMe] = useState<AdminMe | null>(null);
  const [denied, setDenied] = useState(false);
  useEffect(() => {
    api<AdminMe>('/admin/me')
      .then(setMe)
      .catch(() => setDenied(true));
  }, []);

  if (denied)
    return (
      <div className="settings-main">
        <div className="pane-header">
          <button className="icon-btn back-btn" onClick={() => nav('/settings')} aria-label="Zurück">
            <ArrowLeft size={20} />
          </button>
          <h2>Administration</h2>
        </div>
        <p className="muted center" style={{ padding: 40 }}>
          Kein Zugriff. Diese Seite ist nur für Mitarbeitende mit einer Admin-Rolle.
        </p>
      </div>
    );
  if (!me)
    return (
      <div className="center" style={{ height: '100%' }}>
        <Spinner />
      </div>
    );
  return (
    <div className="settings-main admin">
      <div className="pane-header">
        <button className="icon-btn back-btn" onClick={() => nav('/settings')} aria-label="Zurück">
          <ArrowLeft size={20} />
        </button>
        <h2>Administration</h2>
        <span className="chip">{me.role}</span>
      </div>
      <nav className="admin-tabs" aria-label="Admin-Bereiche">
        {TABS.filter((t) => can(me, t.perm)).map((t) => (
          <NavLink key={t.path} to={`/admin${t.path ? `/${t.path}` : ''}`} end={!t.path} className={({ isActive }) => (isActive ? 'on' : '')}>
            {t.label}
          </NavLink>
        ))}
      </nav>
      <div className="pane-body scroll admin-body">
        <div className="privacy-strip">
          <ShieldCheck size={15} /> Private Nachrichten und Anrufe sind Ende-zu-Ende-verschlüsselt und für Administratoren nicht lesbar. Alle Aktionen werden protokolliert.
        </div>
        <Suspense fallback={<Spinner />}>
          <Routes>
            <Route index element={<Overview />} />
            <Route path="users" element={<Users me={me} />} />
            <Route path="reports" element={<Reports />} />
            <Route path="*" element={<More me={me} />} />
          </Routes>
        </Suspense>
      </div>
    </div>
  );
}

/* ───────────── Übersicht ───────────── */

interface Stats {
  totals: Record<string, number>;
  daily: { day: string; messages: number; mediaBytes: number; calls: number; signups: number }[];
  storage: { kind: string; files: number; bytes: number }[];
  platforms: { platform: string; n: number }[];
  ai: { requests: number; input: number; output: number };
}
interface SystemInfo {
  version: string;
  node: string;
  uptimeSec: number;
  loadAvg: number[];
  cpus: number;
  memory: { rss: number; heapUsed: number; systemFree: number; systemTotal: number };
  db: { sizeBytes: number; connections: number; poolTotal: number; poolIdle: number; poolWaiting: number };
  redis: { usedMemory: number };
  sockets: number;
  integrations: Record<string, string | boolean>;
}

const day = (d: string) => new Date(d).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });
const INTEGRATION: Record<string, string> = { sms: 'SMS', ai: 'KI (Anthropic)', turn: 'TURN-Relay', storage: 'Speicher', mail: 'E-Mail', fcm: 'Push Android (FCM)', apns: 'Push iOS (APNs)', gifs: 'GIF-Suche', payments: 'Zahlungen' };

function Overview() {
  const [s, setS] = useState<Stats | null>(null);
  const [sys, setSys] = useState<SystemInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [a, b] = await Promise.all([api<Stats>('/admin/stats'), api<SystemInfo>('/admin/system')]);
      setS(a);
      setSys(b);
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 30_000);
    return () => clearInterval(t);
  }, [load]);
  if (!s) return <Spinner />;
  const t = s.totals;
  return (
    <div className={`admin-overview${loading ? ' refreshing' : ''}`}>
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <button className="btn secondary small" onClick={() => void load()}>
          <RefreshCw size={15} /> Aktualisieren
        </button>
      </div>
      <div className="stat-grid">
        <StatTile label="Nutzer" value={t.users} sub={`${fmtNumber(t.banned)} gesperrt`} />
        <StatTile label="Jetzt online" value={t.online} />
        <StatTile label="Aktiv (24 h)" value={t.dau} />
        <StatTile label="Aktiv (30 Tage)" value={t.mau} />
        <StatTile label="Geräte" value={t.devices} />
        <StatTile label="Gruppen" value={t.groups} />
        <StatTile label="Communitys" value={t.communities} />
        <StatTile label="Kanäle" value={t.channels} />
        <StatTile label="Unternehmen" value={t.businesses} />
        <StatTile label="Laufende Anrufe" value={t.active_calls} />
        <StatTile label="Offene Meldungen" value={t.open_reports} />
        <StatTile label="Offene Tickets" value={t.open_tickets} />
        <StatTile label="Verifizierungen offen" value={t.pending_verifications} />
        <StatTile label="Wartende Zustellungen" value={t.queued_deliveries} sub="verschlüsselt, noch nicht abgeholt" />
        <StatTile label="KI-Anfragen heute" value={s.ai.requests} sub={`${fmtNumber(Number(s.ai.input) + Number(s.ai.output))} Tokens`} />
      </div>
      <div className="chart-grid">
        <ColumnChart title="Nachrichten pro Tag" data={s.daily.map((d) => ({ label: day(d.day), value: Number(d.messages) }))} />
        <ColumnChart title="Neue Nutzer pro Tag" data={s.daily.map((d) => ({ label: day(d.day), value: Number(d.signups) }))} />
        <ColumnChart title="Anrufe pro Tag" data={s.daily.map((d) => ({ label: day(d.day), value: Number(d.calls) }))} />
        <ColumnChart title="Medien-Uploads pro Tag" data={s.daily.map((d) => ({ label: day(d.day), value: Number(d.mediaBytes) }))} format={fmtBytes} />
      </div>
      <div className="chart-grid">
        <BarList title="Geräte nach Plattform" rows={s.platforms.map((p) => ({ label: p.platform, value: p.n }))} />
        <BarList title="Speicher nach Art" rows={s.storage.map((x) => ({ label: `${x.kind} (${fmtNumber(x.files)} Dateien)`, value: Number(x.bytes) }))} format={fmtBytes} />
      </div>
      {sys && (
        <div className="chart-grid">
          <figure className="chart-card">
            <figcaption className="chart-head">
              <span className="chart-title">Server</span>
              <span className="chart-sum">
                v{sys.version} · Node {sys.node} · läuft seit {Math.floor(sys.uptimeSec / 3600)} h
              </span>
            </figcaption>
            <Meter label="Arbeitsspeicher (System)" value={sys.memory.systemTotal - sys.memory.systemFree} max={sys.memory.systemTotal} format={fmtBytes} />
            <Meter label={`CPU-Last (1 min, ${sys.cpus} Kerne)`} value={Math.round(sys.loadAvg[0] * 100) / 100} max={sys.cpus} format={(n) => n.toLocaleString('de-DE')} />
            <Meter label="Datenbank-Verbindungen (Pool)" value={sys.db.poolTotal - sys.db.poolIdle} max={Math.max(sys.db.poolTotal, 1)} />
            <div className="small muted" style={{ marginTop: 8, lineHeight: 1.6 }}>
              Prozess-RSS {fmtBytes(sys.memory.rss)} · Datenbank {fmtBytes(sys.db.sizeBytes)} ({sys.db.connections} Verbindungen, {sys.db.poolWaiting} wartend) · Redis {fmtBytes(sys.redis.usedMemory)} · {sys.sockets} Echtzeit-Verbindungen
            </div>
          </figure>
          <figure className="chart-card">
            <figcaption className="chart-head">
              <span className="chart-title">Integrationen</span>
            </figcaption>
            <div className="integration-list">
              {Object.entries(sys.integrations).map(([k, v]) => (
                <div key={k} className="row" style={{ justifyContent: 'space-between' }}>
                  <span>{INTEGRATION[k] ?? k}</span>
                  <span className={`status-pill ${v && v !== 'console' ? 'ok' : 'off'}`}>
                    {v && v !== 'console' ? <Check size={13} /> : <X size={13} />} {typeof v === 'string' ? v : v ? 'eingerichtet' : 'nicht eingerichtet'}
                  </span>
                </div>
              ))}
            </div>
            <p className="tiny muted">Nicht eingerichtete Integrationen werden in der .env-Datei des Servers konfiguriert (siehe docs/INSTALL.md).</p>
          </figure>
        </div>
      )}
    </div>
  );
}

/* ───────────── Nutzer ───────────── */

interface AdminUser {
  id: string;
  phone: string;
  username: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  role: string;
  status: string;
  statusReason: string | null;
  restrictedUntil: string | null;
  isBusiness: boolean;
  verified: boolean;
  createdAt: string;
  lastSeenAt: string | null;
  reports: number;
}

const STATUS_LABEL: Record<string, string> = { active: 'Aktiv', restricted: 'Eingeschränkt', banned: 'Gesperrt', deleting: 'Wird gelöscht' };

function Users({ me }: { me: AdminMe }) {
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [data, setData] = useState<{ items: AdminUser[]; total: number } | null>(null);
  const [offset, setOffset] = useState(0);
  const [detail, setDetail] = useState<string | null>(null);
  const load = useCallback(() => {
    api<{ items: AdminUser[]; total: number }>('/admin/users', { query: { q: q.trim() || undefined, status: status || undefined, limit: 50, offset } })
      .then(setData)
      .catch((e) => toast(errorText(e), 'error'));
  }, [q, status, offset]);
  useEffect(() => {
    const h = setTimeout(load, 250);
    return () => clearTimeout(h);
  }, [load]);
  return (
    <div>
      <div className="admin-filters">
        <div className="search" style={{ flex: 1, margin: 0 }}>
          <Search size={16} />
          <input placeholder="Name, Nummer, @Benutzername oder ID" value={q} onChange={(e) => (setOffset(0), setQ(e.target.value))} />
        </div>
        <select className="input small-select" value={status} onChange={(e) => (setOffset(0), setStatus(e.target.value))} aria-label="Status">
          <option value="">Alle</option>
          {Object.entries(STATUS_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </div>
      {!data ? (
        <Spinner />
      ) : (
        <>
          <div className="admin-table scroll">
            <table>
              <thead>
                <tr>
                  <th>Nutzer</th>
                  <th>Telefon</th>
                  <th>Status</th>
                  <th>Rolle</th>
                  <th className="num">Meldungen</th>
                  <th>Zuletzt aktiv</th>
                  <th>Registriert</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((u) => (
                  <tr key={u.id} tabIndex={0} onClick={() => setDetail(u.id)} onKeyDown={(e) => e.key === 'Enter' && setDetail(u.id)}>
                    <td>
                      <span className="row" style={{ gap: 8 }}>
                        <Avatar name={u.displayName ?? u.phone} url={u.avatarUrl} id={u.id} size={28} />
                        <span>
                          {u.displayName ?? '–'} {u.verified && <ShieldCheck size={13} color="var(--brand)" />}
                          {u.username && <span className="tiny muted"> @{u.username}</span>}
                        </span>
                      </span>
                    </td>
                    <td>{u.phone}</td>
                    <td>
                      <span className={`status-pill ${u.status === 'active' ? 'ok' : u.status === 'banned' ? 'bad' : 'warn'}`}>{STATUS_LABEL[u.status] ?? u.status}</span>
                    </td>
                    <td>{u.role}</td>
                    <td className="num">{u.reports}</td>
                    <td>{listTime(u.lastSeenAt)}</td>
                    <td>{listTime(u.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="row" style={{ justifyContent: 'space-between', marginTop: 8 }}>
            <span className="small muted">{fmtNumber(data.total)} Nutzer insgesamt</span>
            <span className="row">
              <button className="btn secondary small" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 50))}>
                Zurück
              </button>
              <button className="btn secondary small" disabled={data.items.length < 50} onClick={() => setOffset(offset + 50)}>
                Weiter
              </button>
            </span>
          </div>
        </>
      )}
      {detail && <UserDetail id={detail} me={me} onClose={() => setDetail(null)} onChanged={load} />}
    </div>
  );
}

function UserDetail({ id, me, onClose, onChanged }: { id: string; me: AdminMe; onClose: () => void; onChanged: () => void }) {
  const myId = useApp((s) => s.userId);
  const [u, setU] = useState<any>(null);
  const load = useCallback(() => {
    api(`/admin/users/${id}`)
      .then(setU)
      .catch((e) => toast(errorText(e), 'error'));
  }, [id]);
  useEffect(load, [load]);
  const done = () => {
    load();
    onChanged();
  };
  const setStatus = async (status: 'active' | 'restricted' | 'banned') => {
    const reason = status === 'active' ? '' : await promptDialog(status === 'banned' ? 'Konto sperren' : 'Konto einschränken', { placeholder: 'Begründung (wird dem Nutzer angezeigt)' });
    if (reason === null) return;
    let hours: number | undefined;
    if (status === 'restricted') {
      const h = await promptDialog('Dauer in Stunden', { initial: '24', inputType: 'number' });
      if (h === null) return;
      hours = Math.max(1, Math.min(8760, Number(h) || 24));
    }
    await api(`/admin/users/${id}/status`, { body: { status, reason, hours } }).then(() => toast('Gespeichert', 'success'), (e) => toast(errorText(e), 'error'));
    done();
  };
  const action = async (path: string, body: unknown, confirmText?: string, method = 'POST') => {
    if (confirmText && !(await confirmDialog(confirmText, undefined, { danger: true, confirmLabel: 'Bestätigen' }))) return;
    await api(`/admin/users/${id}${path}`, { method, body }).then(() => toast('Erledigt', 'success'), (e) => toast(errorText(e), 'error'));
    done();
  };
  const changeRole = async (role: string) => {
    if (!(await confirmDialog(`Rolle auf „${role}“ setzen?`, undefined, { confirmLabel: 'Ändern' }))) return;
    await action('/role', { role });
  };

  return (
    <Modal title={u?.displayName ?? 'Nutzer'} onClose={onClose} wide>
      {!u ? (
        <Spinner />
      ) : (
        <div className="col">
          <div className="row" style={{ gap: 14 }}>
            <Avatar name={u.displayName ?? u.phone} url={u.avatarUrl} id={u.id} size={56} />
            <div>
              <div>
                <b>{u.displayName ?? '–'}</b> {u.username && <span className="muted">@{u.username}</span>}
              </div>
              <div className="small muted">
                {u.phone} · {u.role} · {STATUS_LABEL[u.status] ?? u.status}
                {u.statusReason ? ` (${u.statusReason})` : ''}
                {u.restrictedUntil ? ` bis ${new Date(u.restrictedUntil).toLocaleString('de-DE')}` : ''}
              </div>
              <div className="tiny muted">
                ID {u.id} · registriert {new Date(u.createdAt).toLocaleDateString('de-DE')} · 2FA {u.twoStepEnabled ? 'an' : 'aus'} · {u.counts.passkeys} Passkeys · {u.counts.chats} Chats · von {u.counts.blockedBy} blockiert
              </div>
            </div>
          </div>
          {u.about && <p className="small" style={{ margin: 0 }}>Info: {u.about}</p>}
          {u.id !== myId && (
            <div className="row wrap">
              {can(me, 'users.ban') && u.status !== 'active' && (
                <button className="btn small" onClick={() => void setStatus('active')}>
                  <UserCheck size={15} /> Reaktivieren
                </button>
              )}
              {can(me, 'users.ban') && u.status !== 'restricted' && (
                <button className="btn secondary small" onClick={() => void setStatus('restricted')}>
                  Einschränken
                </button>
              )}
              {can(me, 'users.ban') && u.status !== 'banned' && (
                <button className="btn danger small" onClick={() => void setStatus('banned')}>
                  <Ban size={15} /> Sperren
                </button>
              )}
              {can(me, 'users.ban') && (
                <button className="btn secondary small" onClick={() => void action('/logout', {}, 'Alle Sitzungen dieses Nutzers beenden?')}>
                  <LogOut size={15} /> Abmelden
                </button>
              )}
              {can(me, 'verification') && (
                <button className="btn secondary small" onClick={() => void action('/verify', { verified: !u.verified })}>
                  <ShieldCheck size={15} /> {u.verified ? 'Verifizierung entfernen' : 'Verifizieren'}
                </button>
              )}
              {can(me, 'roles') && (
                <select className="input small-select" value={u.role} onChange={(e) => void changeRole(e.target.value)} aria-label="Rolle">
                  {['user', 'support', 'moderator', 'admin', 'superadmin'].map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              )}
              {can(me, 'users.delete') && (
                <button className="btn danger small" onClick={() => void action('', { reason: 'admin' }, 'Konto zur Löschung vormerken (30 Tage Frist)?', 'DELETE')}>
                  <Trash2 size={15} /> Löschen
                </button>
              )}
            </div>
          )}
          <div className="section-title" style={{ padding: '8px 0 0' }}>
            Geräte
          </div>
          <div className="admin-table">
            <table>
              <tbody>
                {u.devices.map((d: any) => (
                  <tr key={d.id}>
                    <td>{d.name || d.platform}</td>
                    <td>{d.platform}</td>
                    <td>seit {listTime(d.createdAt)}</td>
                    <td>{d.revokedAt ? `abgemeldet ${listTime(d.revokedAt)}` : `aktiv ${listTime(d.lastActiveAt)}`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!!u.reports.length && (
            <>
              <div className="section-title" style={{ padding: '8px 0 0' }}>
                Meldungen ({u.counts.reports})
              </div>
              {u.reports.map((r: any) => (
                <div key={r.id} className="small">
                  {listTime(r.createdAt)} · {r.reason} · {r.status}
                  {r.details ? ` – ${r.details}` : ''}
                </div>
              ))}
            </>
          )}
          <div className="section-title" style={{ padding: '8px 0 0' }}>
            Sicherheitsereignisse
          </div>
          <div className="admin-table scroll" style={{ maxHeight: 220 }}>
            <table>
              <tbody>
                {u.security.map((e: any, i: number) => (
                  <tr key={i}>
                    <td>{new Date(e.createdAt).toLocaleString('de-DE')}</td>
                    <td>{e.type}</td>
                    <td>{e.ip}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="tiny muted">Es werden nur Metadaten angezeigt. Nachrichteninhalte sind Ende-zu-Ende-verschlüsselt und auf dem Server nicht vorhanden.</p>
        </div>
      )}
    </Modal>
  );
}

/* ───────────── Meldungen ───────────── */

interface Report {
  id: string;
  targetType: string;
  targetId: string;
  targetLabel: string | null;
  reason: string;
  details: string;
  evidence: { senderId?: string; text?: string; type?: string; at?: string }[];
  status: string;
  resolution: string | null;
  createdAt: string;
  targetReportCount: number;
}

const REASON: Record<string, string> = {
  spam: 'Spam',
  scam: 'Betrug',
  harassment: 'Belästigung',
  hate: 'Hassrede',
  violence: 'Gewalt',
  sexual: 'Sexuelle Inhalte',
  child_safety: 'Kinderschutz',
  impersonation: 'Identitätsmissbrauch',
  illegal: 'Illegale Inhalte',
  other: 'Sonstiges',
};
const ACTIONS: Record<string, { label: string; types: string[] }> = {
  none: { label: 'Keine Maßnahme', types: ['*'] },
  warn: { label: 'Verwarnen', types: ['user', 'business', 'channel', 'group', 'community', 'channel_post', 'status'] },
  restrict_user: { label: 'Nutzer einschränken (7 Tage)', types: ['user', 'business'] },
  ban_user: { label: 'Nutzer sperren', types: ['user', 'business'] },
  suspend_channel: { label: 'Kanal sperren', types: ['channel'] },
  delete_channel_post: { label: 'Kanalbeitrag löschen', types: ['channel_post'] },
  delete_status: { label: 'Status löschen', types: ['status'] },
};

function Reports() {
  const [status, setStatus] = useState('open');
  const [list, setList] = useState<Report[] | null>(null);
  const [open, setOpen] = useState<Report | null>(null);
  const load = useCallback(() => {
    api<Report[]>('/admin/reports', { query: { status: status || undefined, limit: 100 } })
      .then(setList)
      .catch((e) => toast(errorText(e), 'error'));
  }, [status]);
  useEffect(load, [load]);
  return (
    <div>
      <div className="admin-filters">
        {[
          ['open', 'Offen'],
          ['in_review', 'In Prüfung'],
          ['resolved', 'Erledigt'],
          ['rejected', 'Abgelehnt'],
          ['', 'Alle'],
        ].map(([v, l]) => (
          <button key={v} className={`chip${status === v ? ' active' : ''}`} onClick={() => setStatus(v)}>
            {l}
          </button>
        ))}
      </div>
      {!list && <Spinner />}
      {list && !list.length && <p className="muted center">Keine Meldungen.</p>}
      <div className="admin-cards">
        {list?.map((r) => (
          <button key={r.id} className="admin-card" onClick={() => setOpen(r)}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <b>
                {REASON[r.reason] ?? r.reason} · {r.targetType}
              </b>
              <span className="tiny muted">{listTime(r.createdAt)}</span>
            </div>
            <div className="small ellipsis">{r.targetLabel ?? r.targetId}</div>
            <div className="tiny muted">
              {r.targetReportCount} Meldungen zu diesem Ziel · {r.evidence?.length ?? 0} weitergeleitete Nachrichten · {r.status}
            </div>
          </button>
        ))}
      </div>
      {open && <ReportModal r={open} onClose={() => setOpen(null)} onDone={load} />}
    </div>
  );
}

function ReportModal({ r, onClose, onDone }: { r: Report; onClose: () => void; onDone: () => void }) {
  const [action, setAction] = useState('none');
  const [resolution, setResolution] = useState(r.resolution ?? '');
  const [busy, setBusy] = useState(false);
  const submit = async (status: 'in_review' | 'resolved' | 'rejected') => {
    setBusy(true);
    try {
      await api(`/admin/reports/${r.id}`, { body: { status, resolution, action: status === 'resolved' ? action : 'none' } });
      toast('Meldung aktualisiert', 'success');
      onDone();
      onClose();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title={`Meldung: ${REASON[r.reason] ?? r.reason}`} onClose={onClose} wide>
      <div className="col">
        <div className="small">
          Ziel: <b>{r.targetType}</b> – {r.targetLabel ?? '–'} <span className="tiny muted">({r.targetId})</span>
        </div>
        {r.details && <div className="small">Details: {r.details}</div>}
        <div className="section-title" style={{ padding: 0 }}>
          Vom Meldenden freiwillig weitergeleitete Nachrichten
        </div>
        {!r.evidence?.length && <p className="small muted">Keine. Private Inhalte sind ohne Mitwirkung des Meldenden nicht einsehbar.</p>}
        {r.evidence?.map((e, i) => (
          <div key={i} className="evidence">
            <div className="tiny muted">
              {e.at ? new Date(e.at).toLocaleString('de-DE') : ''} · {e.type}
            </div>
            <div style={{ whiteSpace: 'pre-wrap' }}>{e.text}</div>
          </div>
        ))}
        <label className="col" style={{ gap: 4 }}>
          <span className="small">Maßnahme (bei „Erledigt“)</span>
          <select className="input" value={action} onChange={(e) => setAction(e.target.value)}>
            {Object.entries(ACTIONS)
              .filter(([, a]) => a.types.includes('*') || a.types.includes(r.targetType))
              .map(([k, a]) => (
                <option key={k} value={k}>
                  {a.label}
                </option>
              ))}
          </select>
        </label>
        <textarea className="textarea" rows={3} placeholder="Begründung / interne Notiz" value={resolution} onChange={(e) => setResolution(e.target.value)} maxLength={1000} />
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button className="btn secondary small" disabled={busy} onClick={() => void submit('in_review')}>
            In Prüfung
          </button>
          <button className="btn secondary small" disabled={busy} onClick={() => void submit('rejected')}>
            Ablehnen
          </button>
          <button className="btn small" disabled={busy} onClick={() => void submit('resolved')}>
            Erledigt
          </button>
        </div>
      </div>
    </Modal>
  );
}
