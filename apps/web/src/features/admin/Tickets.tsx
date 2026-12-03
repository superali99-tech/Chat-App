import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Inbox, Send, UserCheck } from 'lucide-react';
import { api, errorText } from '../../lib/api';
import { emit } from '../../lib/bus';
import { fmtDateTime, listTime } from '../../lib/format';
import { toast, useApp } from '../../lib/store';
import { EmptyState, Spinner } from '../../components/ui';
import { Card, Chips, KV, LoadError, Loading, Pager, PRIORITY, PriorityTag, TICKET_KIND, TICKET_STATUS, useCan, useLoad } from './common';

interface TicketRow {
  id: string;
  kind: string;
  subject: string;
  status: string;
  priority: string;
  meta: Record<string, string> | null;
  createdAt: string;
  updatedAt: string;
  userId: string | null;
  userName: string | null;
  assignedTo: string | null;
  assignedName: string | null;
  messages: number;
}

interface TicketDetails {
  id: string;
  kind: string;
  subject: string;
  status: string;
  priority: string;
  meta: Record<string, string> | null;
  userId: string | null;
  userName: string | null;
  userPhone: string | null;
  assignedTo: string | null;
  createdAt: string;
  messages: { id: string; body: string; isStaff: boolean; createdAt: string; authorName: string | null }[];
}

const LIMIT = 50;

export default function Tickets() {
  const nav = useNavigate();
  const myId = useApp((s) => s.userId);
  const [status, setStatus] = useState('open');
  const [kind, setKind] = useState('');
  const [mine, setMine] = useState(false);
  const [offset, setOffset] = useState(0);
  const list = useLoad(() => api<TicketRow[]>('/admin/tickets', { query: { status: status === 'all' ? undefined : status, kind, limit: LIMIT, offset } }), [status, kind, offset]);
  const rows = (list.data ?? []).filter((t) => !mine || t.assignedTo === myId);

  return (
    <div className="admin-page">
      <div className="admin-filters">
        <Chips
          label="Status"
          value={status}
          onChange={(v) => {
            setStatus(v);
            setOffset(0);
          }}
          options={[{ value: 'open', label: 'Offen' }, { value: 'pending', label: 'In Bearbeitung' }, { value: 'answered', label: 'Beantwortet' }, { value: 'closed', label: 'Geschlossen' }, { value: 'all', label: 'Alle' }]}
        />
        <select
          className="select small-select"
          value={kind}
          onChange={(e) => {
            setKind(e.target.value);
            setOffset(0);
          }}
          aria-label="Art der Anfrage"
        >
          <option value="">Alle Arten</option>
          {Object.entries(TICKET_KIND).map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
        <label className="row small" style={{ gap: 6, cursor: 'pointer' }}>
          <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> Nur mir zugewiesen
        </label>
      </div>
      {list.error && <LoadError error={list.error} retry={list.reload} />}
      {!list.data && !list.error && <Loading />}
      {list.data && !rows.length && <EmptyState icon={<Inbox size={36} />} title="Keine Anfragen" text={status === 'open' ? 'Alle Anfragen sind bearbeitet.' : undefined} />}
      {!!rows.length && (
        <div className={`table-wrap${list.loading ? ' refreshing' : ''}`}>
          <table className="table hover">
            <thead>
              <tr>
                <th>Priorität</th>
                <th>Betreff</th>
                <th>Von</th>
                <th>Status</th>
                <th>Zuständig</th>
                <th>Aktualisiert</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((t) => (
                <tr key={t.id} onClick={() => nav(`/admin/tickets/${t.id}`)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && nav(`/admin/tickets/${t.id}`)}>
                  <td>
                    <PriorityTag priority={t.priority} />
                  </td>
                  <td>
                    <div className="ellipsis" style={{ maxWidth: 360 }}>
                      {t.subject}
                    </div>
                    <div className="tiny muted">
                      {TICKET_KIND[t.kind] ?? t.kind} · {t.messages} {t.messages === 1 ? 'Nachricht' : 'Nachrichten'}
                    </div>
                  </td>
                  <td>{t.userName ?? <span className="muted">gelöschtes Konto</span>}</td>
                  <td>{TICKET_STATUS[t.status] ?? t.status}</td>
                  <td>{t.assignedName ?? <span className="muted">–</span>}</td>
                  <td>{listTime(t.updatedAt)}</td>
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

const SNIPPETS: [string, string][] = [
  ['Begrüßung', 'Hallo,\n\nvielen Dank für deine Nachricht. '],
  ['Wird geprüft', 'Wir haben dein Anliegen erhalten und prüfen es. Wir melden uns, sobald wir mehr wissen.'],
  ['App aktualisieren', 'Bitte aktualisiere Verda auf die neueste Version und starte die App neu. Tritt das Problem danach weiterhin auf, antworte gerne auf diese Nachricht.'],
  ['Mehr Details', 'Damit wir helfen können, beschreibe bitte genauer, was passiert ist: Welche Schritte hast du ausgeführt, was hast du erwartet und was ist stattdessen passiert?'],
  ['Verschlüsselung', 'Deine Chats sind Ende-zu-Ende-verschlüsselt. Wir können Nachrichteninhalte deshalb weder einsehen noch wiederherstellen.'],
  ['Erledigt', 'Das Problem sollte jetzt behoben sein. Wir schließen diese Anfrage – antworte einfach, falls noch etwas offen ist.\n\nViele Grüße\nDein Verda-Team'],
];

export function TicketDetail() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const can = useCan();
  const myId = useApp((s) => s.userId);
  const t = useLoad(() => api<TicketDetails>(`/admin/tickets/${id}`), [id]);
  const staff = useLoad(() => (can('users.view') ? api<{ id: string; displayName: string | null; role: string }[]>('/admin/staff') : Promise.resolve([])), [can]);
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const reload = t.reload;

  // the person may answer while the ticket is open here
  useEffect(() => {
    const timer = setInterval(() => document.visibilityState === 'visible' && reload(), 30_000);
    return () => clearInterval(timer);
  }, [reload]);

  if (!t.data) return t.error ? <LoadError error={t.error} retry={t.reload} /> : <Loading />;
  const d = t.data;

  const patch = async (body: { status?: string; priority?: string; assignedTo?: string | null }) => {
    try {
      await api(`/admin/tickets/${d.id}`, { method: 'PATCH', body });
      emit('admin:changed');
      t.reload();
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };

  const send = async (close: boolean) => {
    setBusy(true);
    try {
      await api(`/admin/tickets/${d.id}/reply`, { body: { body: reply.trim() } });
      if (close) await api(`/admin/tickets/${d.id}`, { method: 'PATCH', body: { status: 'closed' } });
      setReply('');
      toast(close ? 'Antwort gesendet, Anfrage geschlossen' : 'Antwort gesendet', 'success');
      emit('admin:changed');
      t.reload();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const meta = d.meta ?? {};
  return (
    <div className="admin-page">
      <button className="btn ghost small" onClick={() => nav('/admin/tickets')} style={{ alignSelf: 'flex-start' }}>
        <ArrowLeft size={16} /> Alle Anfragen
      </button>
      <Card title={d.subject} actions={<PriorityTag priority={d.priority} />}>
        <div className="ticket-controls">
          <label>
            <span className="tiny muted">Status</span>
            <select className="select small-select" value={d.status} onChange={(e) => void patch({ status: e.target.value })}>
              {Object.entries(TICKET_STATUS).map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="tiny muted">Priorität</span>
            <select className="select small-select" value={d.priority} onChange={(e) => void patch({ priority: e.target.value })}>
              {Object.entries(PRIORITY).map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="tiny muted">Zuständig</span>
            <select className="select small-select" value={d.assignedTo ?? ''} onChange={(e) => void patch({ assignedTo: e.target.value || null })}>
              <option value="">Niemand</option>
              {(staff.data ?? []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.displayName ?? s.id.slice(0, 8)}
                  {s.id === myId ? ' (ich)' : ''}
                </option>
              ))}
              {d.assignedTo && !(staff.data ?? []).some((s) => s.id === d.assignedTo) && <option value={d.assignedTo}>Teammitglied</option>}
            </select>
          </label>
          {d.assignedTo !== myId && (
            <button className="btn secondary small" onClick={() => void patch({ assignedTo: myId })}>
              <UserCheck size={15} /> Mir zuweisen
            </button>
          )}
        </div>
        <KV
          rows={[
            ['Art', TICKET_KIND[d.kind] ?? d.kind],
            ['Von', d.userId ? <button className="link-btn" onClick={() => nav(`/admin/users/${d.userId}`)}>{d.userName ?? 'Unbekannt'}</button> : 'gelöschtes Konto'],
            ['Telefon', d.userPhone ? <span className="mono">{d.userPhone}</span> : '–'],
            ['Erstellt', fmtDateTime(d.createdAt)],
            ['App-Version', meta.appVersion ?? '–'],
            ['Plattform', [meta.platform, meta.screen].filter(Boolean).join(' · ') || '–'],
          ]}
        />
        {meta.userAgent && <p className="tiny muted mono" style={{ wordBreak: 'break-all' }}>{meta.userAgent}</p>}
      </Card>

      <div className="ticket-thread">
        {d.messages.map((m) => (
          <div key={m.id} className={`ticket-msg${m.isStaff ? ' staff' : ''}`}>
            <div className="tiny muted">
              {m.isStaff ? `${m.authorName ?? 'Team'} (Support)` : (m.authorName ?? 'Nutzer')} · {fmtDateTime(m.createdAt)}
            </div>
            <div style={{ whiteSpace: 'pre-wrap' }}>{m.body}</div>
          </div>
        ))}
      </div>

      <Card title="Antworten">
        <div className="row" style={{ flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
          {SNIPPETS.map(([label, text]) => (
            <button key={label} type="button" className="chip" onClick={() => setReply((r) => (r ? `${r.trimEnd()}\n\n${text}` : text))}>
              {label}
            </button>
          ))}
        </div>
        <textarea className="textarea" rows={6} maxLength={8000} value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Antwort an die Person – sie erhält eine Mitteilung und eine Push-Benachrichtigung." aria-label="Antwort" />
        <div className="row" style={{ justifyContent: 'flex-end', marginTop: 10, flexWrap: 'wrap' }}>
          <button className="btn secondary small" disabled={busy || !reply.trim()} onClick={() => void send(true)}>
            Senden und schließen
          </button>
          <button className="btn small" disabled={busy || !reply.trim()} onClick={() => void send(false)}>
            {busy ? <Spinner size={15} /> : <Send size={15} />} Senden
          </button>
        </div>
      </Card>
    </div>
  );
}
