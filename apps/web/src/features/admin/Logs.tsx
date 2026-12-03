import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Globe, Plus, Trash2 } from 'lucide-react';
import { api, errorText } from '../../lib/api';
import { fmtDateTime, fmtNum } from '../../lib/format';
import { toast } from '../../lib/store';
import { EmptyState, confirmDialog } from '../../components/ui';
import { AUDIT_ACTION, Card, LoadError, Loading, Pager, SECURITY_EVENT, TARGET_TYPE, detailsText, useLoad } from './common';

const LIMIT = 100;

/* ───────────── audit log ───────────── */

interface AuditRow {
  id: number;
  action: string;
  targetType: string | null;
  targetId: string | null;
  details: unknown;
  ip: string | null;
  createdAt: string;
  actorId: string | null;
  actorName: string | null;
}

const AUDIT_GROUPS: [string, string][] = [
  ['', 'Alle Aktionen'],
  ['admin.user', 'Nutzer'],
  ['admin.report', 'Meldungen'],
  ['admin.verification', 'Verifizierung'],
  ['admin.channel', 'Kanäle'],
  ['admin.ticket', 'Support'],
  ['admin.announcement', 'Ankündigungen'],
  ['admin.push', 'Push'],
  ['admin.flag', 'Feature-Flags'],
  ['admin.maintenance', 'Wartung'],
  ['admin.domain', 'Domain-Sperrliste'],
];

export function Audit() {
  const nav = useNavigate();
  const [action, setAction] = useState('');
  const [offset, setOffset] = useState(0);
  const list = useLoad(() => api<AuditRow[]>('/admin/audit', { query: { action, limit: LIMIT, offset } }), [action, offset]);

  return (
    <div className="admin-page">
      <div className="admin-filters">
        <select
          className="select small-select"
          value={action}
          onChange={(e) => {
            setAction(e.target.value);
            setOffset(0);
          }}
          aria-label="Bereich"
        >
          {AUDIT_GROUPS.map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
        <span className="small muted">Jede Aktion des Teams wird hier unveränderlich protokolliert.</span>
      </div>
      {list.error && <LoadError error={list.error} retry={list.reload} />}
      {!list.data && !list.error && <Loading />}
      {list.data && !list.data.length && <EmptyState title="Keine Einträge" />}
      {!!list.data?.length && (
        <div className={`table-wrap${list.loading ? ' refreshing' : ''}`}>
          <table className="table compact">
            <thead>
              <tr>
                <th>Zeit</th>
                <th>Wer</th>
                <th>Aktion</th>
                <th>Ziel</th>
                <th>Details</th>
                <th>IP-Adresse</th>
              </tr>
            </thead>
            <tbody>
              {list.data.map((r) => (
                <tr key={r.id}>
                  <td className="nowrap">{fmtDateTime(r.createdAt)}</td>
                  <td>{r.actorId ? <button className="link-btn" onClick={() => nav(`/admin/users/${r.actorId}`)}>{r.actorName ?? 'Unbekannt'}</button> : <span className="muted">System</span>}</td>
                  <td>{AUDIT_ACTION[r.action] ?? r.action}</td>
                  <td>
                    {r.targetType === 'user' && r.targetId ? (
                      <button className="link-btn" onClick={() => nav(`/admin/users/${r.targetId}`)}>
                        Nutzer
                      </button>
                    ) : r.targetType === 'ticket' && r.targetId ? (
                      <button className="link-btn" onClick={() => nav(`/admin/tickets/${r.targetId}`)}>
                        Ticket
                      </button>
                    ) : r.targetType ? (
                      <span title={r.targetId ?? ''}>
                        {TARGET_TYPE[r.targetType] ?? r.targetType}
                        {r.targetType === 'domain' || r.targetType === 'flag' ? `: ${r.targetId}` : ''}
                      </span>
                    ) : (
                      '–'
                    )}
                  </td>
                  <td className="wrap small">{detailsText(r.details) || '–'}</td>
                  <td className="mono small">{r.ip ?? '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {list.data && <Pager offset={offset} limit={LIMIT} count={list.data.length} onChange={setOffset} />}
    </div>
  );
}

/* ───────────── security events ───────────── */

interface SecurityRow {
  id: number;
  type: string;
  ip: string | null;
  userAgent: string | null;
  details: unknown;
  createdAt: string;
  userId: string | null;
  userName: string | null;
}

const ALERT_TYPES = new Set(['otp_failed', 'pin_failed', 'passkey_failed']);

export function Security() {
  const nav = useNavigate();
  const [type, setType] = useState('');
  const [offset, setOffset] = useState(0);
  const list = useLoad(() => api<{ events: SecurityRow[]; last24h: { type: string; n: number }[] }>('/admin/security', { query: { type, limit: LIMIT, offset } }), [type, offset]);
  const summary = list.data?.last24h ?? [];

  return (
    <div className="admin-page">
      <Card title="Letzte 24 Stunden">
        {!summary.length ? (
          <p className="small muted" style={{ margin: 0 }}>
            Keine Ereignisse.
          </p>
        ) : (
          <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
            {summary.map((s) => (
              <button
                key={s.type}
                className={`chip${type === s.type ? ' active' : ''}`}
                onClick={() => {
                  setType(type === s.type ? '' : s.type);
                  setOffset(0);
                }}
                aria-pressed={type === s.type}
              >
                {SECURITY_EVENT[s.type] ?? s.type}: <b>{fmtNum(s.n)}</b>
                {ALERT_TYPES.has(s.type) && s.n >= 20 && <span className="tag warn">auffällig</span>}
              </button>
            ))}
          </div>
        )}
      </Card>
      <div className="admin-filters">
        <select
          className="select small-select"
          value={type}
          onChange={(e) => {
            setType(e.target.value);
            setOffset(0);
          }}
          aria-label="Ereignistyp"
        >
          <option value="">Alle Ereignisse</option>
          {Object.entries(SECURITY_EVENT).map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
      </div>
      {list.error && <LoadError error={list.error} retry={list.reload} />}
      {!list.data && !list.error && <Loading />}
      {list.data && !list.data.events.length && <EmptyState title="Keine Ereignisse" />}
      {!!list.data?.events.length && (
        <div className={`table-wrap${list.loading ? ' refreshing' : ''}`}>
          <table className="table compact">
            <thead>
              <tr>
                <th>Zeit</th>
                <th>Ereignis</th>
                <th>Konto</th>
                <th>IP-Adresse</th>
                <th>Gerät / Details</th>
              </tr>
            </thead>
            <tbody>
              {list.data.events.map((e) => (
                <tr key={e.id}>
                  <td className="nowrap">{fmtDateTime(e.createdAt)}</td>
                  <td>{ALERT_TYPES.has(e.type) ? <span className="tag warn">{SECURITY_EVENT[e.type] ?? e.type}</span> : (SECURITY_EVENT[e.type] ?? e.type)}</td>
                  <td>{e.userId ? <button className="link-btn" onClick={() => nav(`/admin/users/${e.userId}`)}>{e.userName ?? 'Unbekannt'}</button> : <span className="muted">–</span>}</td>
                  <td className="mono small">{e.ip ?? '–'}</td>
                  <td className="wrap small" title={e.userAgent ?? ''}>
                    {[detailsText(e.details), e.userAgent].filter(Boolean).join(' · ') || '–'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {list.data && <Pager offset={offset} limit={LIMIT} count={list.data.events.length} onChange={setOffset} />}
    </div>
  );
}

/* ───────────── phishing / spam domain blocklist ───────────── */

export function Domains() {
  const list = useLoad(() => api<{ domain: string; reason: string; createdAt: string }[]>('/admin/domains'), []);
  const [domain, setDomain] = useState('');
  const [reason, setReason] = useState('');
  const [q, setQ] = useState('');
  const normalized = domain
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '');
  const valid = /^[a-z0-9.-]+\.[a-z]{2,}$/.test(normalized);

  const add = async () => {
    try {
      await api('/admin/domains', { body: { domain: normalized, reason: reason.trim() } });
      toast(`${normalized} gesperrt`, 'success');
      setDomain('');
      setReason('');
      list.reload();
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  const remove = async (d: string) => {
    if (!(await confirmDialog(`${d} freigeben?`, 'Links zu dieser Domain werden in den Apps nicht mehr als gefährlich markiert.', { confirmLabel: 'Freigeben' }))) return;
    try {
      await api(`/admin/domains/${encodeURIComponent(d)}`, { method: 'DELETE' });
      list.reload();
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };

  const rows = (list.data ?? []).filter((d) => !q.trim() || d.domain.includes(q.trim().toLowerCase()));
  return (
    <div className="admin-page">
      <Card
        title={
          <>
            <Globe size={17} style={{ verticalAlign: -3 }} /> Domain sperren
          </>
        }
      >
        <p className="small muted" style={{ marginTop: 0 }}>
          Die Apps prüfen Links lokal gegen diese Liste und warnen vor dem Öffnen. Nachrichteninhalte verlassen dabei nie das Gerät.
        </p>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="dom">Domain</label>
            <input id="dom" className="input mono" placeholder="phishing-beispiel.com" value={domain} onChange={(e) => setDomain(e.target.value)} aria-invalid={!!domain && !valid} />
          </div>
          <div className="field">
            <label htmlFor="dom-reason">Grund</label>
            <input id="dom-reason" className="input" maxLength={200} placeholder="z. B. Phishing (gefälschte Bank-Seite)" value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
        </div>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button className="btn small" disabled={!valid} onClick={() => void add()}>
            <Plus size={15} /> Sperren
          </button>
        </div>
      </Card>
      <Card title={`Gesperrte Domains${list.data ? ` (${list.data.length})` : ''}`} actions={<input className="input small-input" style={{ width: 200 }} placeholder="Filtern" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Domains filtern" />}>
        {list.error && <LoadError error={list.error} retry={list.reload} />}
        {!list.data && !list.error && <Loading />}
        {list.data && !rows.length && <p className="small muted">Keine Einträge.</p>}
        {!!rows.length && (
          <div className="table-wrap">
            <table className="table compact">
              <thead>
                <tr>
                  <th>Domain</th>
                  <th>Grund</th>
                  <th>Seit</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((d) => (
                  <tr key={d.domain}>
                    <td className="mono">{d.domain}</td>
                    <td>{d.reason || '–'}</td>
                    <td className="nowrap">{fmtDateTime(d.createdAt)}</td>
                    <td>
                      <button className="icon-btn" aria-label={`${d.domain} freigeben`} title="Freigeben" onClick={() => void remove(d.domain)}>
                        <Trash2 size={16} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
