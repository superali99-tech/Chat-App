import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BadgeCheck, Ban, Check, ExternalLink, Eye, FileText, Image as ImageIcon, Search, ShieldOff, Trash2, X } from 'lucide-react';
import { absMedia, api, errorText } from '../../lib/api';
import { emit } from '../../lib/bus';
import { fmtCompact, fmtDateTime, fmtNum } from '../../lib/format';
import { toast } from '../../lib/store';
import { EmptyState, Modal, Spinner, confirmDialog, promptDialog } from '../../components/ui';
import { Card, Chips, LoadError, Loading, Pager, REPORT_REASON, REPORT_STATUS, TARGET_TYPE, useDebounced, useLoad } from './common';

/* ───────────── reports ───────────── */

interface Report {
  id: string;
  targetType: string;
  targetId: string;
  reason: string;
  details: string;
  evidence: { senderId?: string; text?: string; type?: string; at?: string }[] | null;
  status: string;
  resolution: string | null;
  createdAt: string;
  resolvedAt: string | null;
  reporterId: string | null;
  assignedTo: string | null;
  targetReportCount: number;
  targetLabel: string | null;
}

type Action = 'none' | 'ban_user' | 'restrict_user' | 'suspend_channel' | 'delete_channel_post' | 'delete_status' | 'warn';

const ACTIONS: Record<string, { value: Action; label: string; sub: string; danger?: boolean }[]> = {
  user: [
    { value: 'warn', label: 'Verwarnen', sub: 'Die Person erhält einen Hinweis in ihren Mitteilungen.' },
    { value: 'restrict_user', label: '7 Tage einschränken', sub: 'Nur noch Nachrichten an Personen, die sie als Kontakt gespeichert haben.' },
    { value: 'ban_user', label: 'Konto sperren', sub: 'Sofortige Abmeldung auf allen Geräten, keine Anmeldung mehr möglich.', danger: true },
  ],
  business: [
    { value: 'restrict_user', label: '7 Tage einschränken', sub: 'Nur noch Nachrichten an Personen, die das Unternehmen als Kontakt gespeichert haben.' },
    { value: 'ban_user', label: 'Konto sperren', sub: 'Sofortige Abmeldung auf allen Geräten, keine Anmeldung mehr möglich.', danger: true },
  ],
  channel: [{ value: 'suspend_channel', label: 'Kanal sperren', sub: 'Der Kanal ist für Follower nicht mehr erreichbar.', danger: true }],
  channel_post: [{ value: 'delete_channel_post', label: 'Beitrag löschen', sub: 'Der Beitrag wird für alle Follower entfernt.', danger: true }],
  status: [{ value: 'delete_status', label: 'Status löschen', sub: 'Der Status wird sofort entfernt.', danger: true }],
};

const LIMIT = 30;

export function Reports() {
  const nav = useNavigate();
  const [status, setStatus] = useState('open');
  const [type, setType] = useState('');
  const [offset, setOffset] = useState(0);
  const [resolve, setResolve] = useState<Report | null>(null);
  const list = useLoad(() => api<Report[]>('/admin/reports', { query: { status: status === 'all' ? undefined : status, type, limit: LIMIT, offset } }), [status, type, offset]);

  const handle = async (r: Report, next: 'in_review' | 'rejected') => {
    let resolution = '';
    if (next === 'rejected') {
      const text = await promptDialog('Meldung ablehnen', { text: 'Kurze Begründung für das Team (wird nicht an die meldende Person gesendet):', placeholder: 'z. B. kein Verstoß erkennbar', confirmLabel: 'Ablehnen' });
      if (text === null) return;
      resolution = text;
    }
    try {
      await api(`/admin/reports/${r.id}`, { body: { status: next, resolution, action: 'none' } });
      toast(next === 'in_review' ? 'Als „In Prüfung“ markiert' : 'Meldung abgelehnt', 'success');
      emit('admin:changed');
      list.reload();
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };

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
          options={[{ value: 'open', label: 'Offen' }, { value: 'in_review', label: 'In Prüfung' }, { value: 'resolved', label: 'Erledigt' }, { value: 'rejected', label: 'Abgelehnt' }, { value: 'all', label: 'Alle' }]}
        />
        <select
          className="select small-select"
          value={type}
          onChange={(e) => {
            setType(e.target.value);
            setOffset(0);
          }}
          aria-label="Art des gemeldeten Inhalts"
        >
          <option value="">Alle Arten</option>
          {Object.entries(TARGET_TYPE).map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
      </div>
      <p className="tiny muted" style={{ margin: 0 }}>
        Private Inhalte sind verschlüsselt. Du siehst nur, was die meldende Person ausdrücklich von ihrem Gerät weitergeleitet hat.
      </p>
      {list.error && <LoadError error={list.error} retry={list.reload} />}
      {!list.data && !list.error && <Loading />}
      {list.data && !list.data.length && <EmptyState icon={<Check size={36} />} title="Keine Meldungen" text={status === 'open' ? 'Alles erledigt.' : 'In dieser Ansicht gibt es keine Meldungen.'} />}
      <div className={`col${list.loading ? ' refreshing' : ''}`}>
        {list.data?.map((r) => {
          const isAccount = r.targetType === 'user' || r.targetType === 'business';
          const open = r.status === 'open' || r.status === 'in_review';
          return (
            <article key={r.id} className="admin-card report">
              <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
                <span className="tag">{TARGET_TYPE[r.targetType] ?? r.targetType}</span>
                <span className={`tag${['child_safety', 'violence', 'illegal'].includes(r.reason) ? ' danger' : ' warn'}`}>{REPORT_REASON[r.reason] ?? r.reason}</span>
                <span className={`tag${open ? ' brand' : ''}`}>{REPORT_STATUS[r.status] ?? r.status}</span>
                <span className="tiny muted grow" style={{ textAlign: 'right' }}>
                  {fmtDateTime(r.createdAt)}
                </span>
              </div>
              <h3 className="report-target">
                {isAccount ? (
                  <button className="link-btn" onClick={() => nav(`/admin/users/${r.targetId}`)}>
                    {r.targetLabel || 'Unbekanntes Konto'}
                  </button>
                ) : (
                  <span>{r.targetLabel || <span className="muted">Inhalt nicht mehr vorhanden</span>}</span>
                )}
                {r.targetReportCount > 1 && <span className="tag warn">{r.targetReportCount} Meldungen zu diesem Ziel</span>}
              </h3>
              {r.details && <p className="report-details">{r.details}</p>}
              {!!r.evidence?.length && (
                <div className="evidence">
                  <div className="tiny muted">Weitergeleitete Nachrichten (vom Gerät der meldenden Person)</div>
                  {r.evidence.map((m, i) => (
                    <div key={i} className="evidence-msg">
                      <span className="tiny muted">{m.at ? fmtDateTime(m.at) : ''}</span>
                      <div>{m.text || <i className="muted">({m.type ?? 'Medium'})</i>}</div>
                    </div>
                  ))}
                </div>
              )}
              {r.resolution && <p className="small muted">Ergebnis: {r.resolution}</p>}
              {open && (
                <div className="admin-actions">
                  {r.status === 'open' && (
                    <button className="btn secondary small" onClick={() => void handle(r, 'in_review')}>
                      <Eye size={15} /> In Prüfung
                    </button>
                  )}
                  <button className="btn small" onClick={() => setResolve(r)}>
                    <Check size={15} /> Erledigen …
                  </button>
                  <button className="btn secondary small" onClick={() => void handle(r, 'rejected')}>
                    <X size={15} /> Ablehnen
                  </button>
                </div>
              )}
            </article>
          );
        })}
      </div>
      {list.data && <Pager offset={offset} limit={LIMIT} count={list.data.length} onChange={setOffset} />}
      {resolve && (
        <ResolveModal
          report={resolve}
          onClose={() => setResolve(null)}
          onDone={() => {
            setResolve(null);
            emit('admin:changed');
            list.reload();
          }}
        />
      )}
    </div>
  );
}

function ResolveModal({ report, onClose, onDone }: { report: Report; onClose: () => void; onDone: () => void }) {
  const options = [...(ACTIONS[report.targetType] ?? []), { value: 'none' as Action, label: 'Ohne Maßnahme erledigen', sub: 'Zum Beispiel, wenn der Inhalt bereits entfernt wurde.' }];
  const [action, setAction] = useState<Action>(options[0].value);
  const [resolution, setResolution] = useState('');
  const [busy, setBusy] = useState(false);
  const chosen = options.find((o) => o.value === action)!;
  const submit = async () => {
    setBusy(true);
    try {
      await api(`/admin/reports/${report.id}`, { body: { status: 'resolved', resolution: resolution.trim(), action } });
      toast('Meldung erledigt', 'success');
      onDone();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Meldung erledigen"
      onClose={onClose}
      footer={
        <>
          <button className="btn secondary" onClick={onClose}>
            Abbrechen
          </button>
          <button className={`btn${chosen.danger ? ' danger' : ''}`} disabled={busy} onClick={() => void submit()}>
            {busy && <Spinner size={16} />} {chosen.label}
          </button>
        </>
      }
    >
      <div className="col">
        <div role="radiogroup" aria-label="Maßnahme">
          {options.map((o) => (
            <label key={o.value} className="setting radio-row">
              <input type="radio" name="report-action" checked={action === o.value} onChange={() => setAction(o.value)} />
              <span className="txt">
                <div className={o.danger ? 'danger-text' : undefined}>{o.label}</div>
                <div className="sub">{o.sub}</div>
              </span>
            </label>
          ))}
        </div>
        <div className="field" style={{ margin: 0 }}>
          <label htmlFor="resolution">{action === 'warn' ? 'Text des Hinweises an die Person' : 'Notiz für das Team'}</label>
          <textarea
            id="resolution"
            className="textarea"
            rows={3}
            maxLength={1000}
            value={resolution}
            onChange={(e) => setResolution(e.target.value)}
            placeholder={action === 'warn' ? 'Dein Verhalten verstößt gegen unsere Nutzungsbedingungen.' : 'optional'}
          />
        </div>
        {action !== 'none' && report.targetReportCount > 1 && <p className="small muted" style={{ margin: 0 }}>Weitere offene Meldungen zu diesem Ziel werden automatisch mit erledigt.</p>}
      </div>
    </Modal>
  );
}

/* ───────────── channels ───────────── */

interface ChannelRow {
  id: string;
  handle: string | null;
  name: string;
  isPublic: boolean;
  verified: boolean;
  suspended: boolean;
  followerCount: number;
  createdAt: string;
  ownerName: string | null;
  ownerId: string | null;
  reports: number;
}

export function Channels() {
  const nav = useNavigate();
  const [term, setTerm] = useState('');
  const [offset, setOffset] = useState(0);
  const [posts, setPosts] = useState<ChannelRow | null>(null);
  const q = useDebounced(term.trim(), 350);
  const list = useLoad(() => api<ChannelRow[]>('/admin/channels', { query: { q, limit: LIMIT, offset } }), [q, offset]);

  const update = async (c: ChannelRow, patch: { suspended?: boolean; verified?: boolean }) => {
    let reason = '';
    if (patch.suspended) {
      const r = await promptDialog(`Kanal „${c.name}“ sperren?`, { text: 'Follower können den Kanal danach nicht mehr aufrufen. Begründung für das Audit-Log:', placeholder: 'z. B. wiederholte Verstöße', confirmLabel: 'Sperren' });
      if (r === null) return;
      reason = r;
    }
    try {
      await api(`/admin/channels/${c.id}`, { body: { ...patch, reason } });
      toast('Gespeichert', 'success');
      list.reload();
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };

  return (
    <div className="admin-page">
      <div className="search" style={{ margin: 0 }}>
        <Search size={17} />
        <input
          placeholder="Kanalname oder @handle"
          value={term}
          onChange={(e) => {
            setTerm(e.target.value);
            setOffset(0);
          }}
          aria-label="Kanäle suchen"
        />
      </div>
      {list.error && <LoadError error={list.error} retry={list.reload} />}
      {!list.data && !list.error && <Loading />}
      {list.data && (
        <div className={`table-wrap${list.loading ? ' refreshing' : ''}`}>
          <table className="table">
            <thead>
              <tr>
                <th>Kanal</th>
                <th>Inhaber</th>
                <th className="num">Follower</th>
                <th className="num">Meldungen</th>
                <th>Status</th>
                <th>Aktionen</th>
              </tr>
            </thead>
            <tbody>
              {list.data.map((c) => (
                <tr key={c.id}>
                  <td>
                    <div>
                      {c.name} {c.verified && <BadgeCheck size={14} className="brand-text" aria-label="verifiziert" />}
                    </div>
                    <div className="tiny muted">
                      {c.handle ? `@${c.handle}` : 'ohne Handle'} · {c.isPublic ? 'öffentlich' : 'privat'} · seit {fmtDateTime(c.createdAt).split(',')[0]}
                    </div>
                  </td>
                  <td>{c.ownerId ? <button className="link-btn" onClick={() => nav(`/admin/users/${c.ownerId}`)}>{c.ownerName ?? 'Unbekannt'}</button> : '–'}</td>
                  <td className="num">{fmtCompact(c.followerCount)}</td>
                  <td className="num">{c.reports ? <span className="tag warn">{c.reports}</span> : '0'}</td>
                  <td>{c.suspended ? <span className="tag danger">gesperrt</span> : <span className="tag brand">aktiv</span>}</td>
                  <td>
                    <div className="row" style={{ gap: 4 }}>
                      <button className="icon-btn" title="Beiträge ansehen" aria-label={`Beiträge von ${c.name} ansehen`} onClick={() => setPosts(c)}>
                        <FileText size={17} />
                      </button>
                      <button className="icon-btn" title={c.verified ? 'Verifizierung entfernen' : 'Verifizieren'} aria-label={c.verified ? 'Verifizierung entfernen' : 'Verifizieren'} onClick={() => void update(c, { verified: !c.verified })}>
                        <BadgeCheck size={17} />
                      </button>
                      <button className="icon-btn" title={c.suspended ? 'Sperre aufheben' : 'Sperren'} aria-label={c.suspended ? 'Sperre aufheben' : 'Kanal sperren'} onClick={() => void update(c, { suspended: !c.suspended })}>
                        {c.suspended ? <ShieldOff size={17} /> : <Ban size={17} />}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!list.data.length && <p className="muted center" style={{ padding: 24 }}>Keine Kanäle gefunden.</p>}
        </div>
      )}
      {list.data && <Pager offset={offset} limit={LIMIT} count={list.data.length} onChange={setOffset} />}
      {posts && <PostsModal channel={posts} onClose={() => setPosts(null)} />}
    </div>
  );
}

function PostsModal({ channel, onClose }: { channel: ChannelRow; onClose: () => void }) {
  const posts = useLoad(() => api<{ id: string; type: string; text: string | null; mediaUrl: string | null; views: number; createdAt: string; deletedAt: string | null }[]>(`/admin/channels/${channel.id}/posts`), [channel.id]);
  const remove = async (id: string) => {
    if (!(await confirmDialog('Beitrag löschen?', 'Der Beitrag wird für alle Follower entfernt. Die Aktion wird im Audit-Log protokolliert.', { danger: true, confirmLabel: 'Löschen' }))) return;
    try {
      await api(`/admin/channel-posts/${id}`, { method: 'DELETE' });
      posts.reload();
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  return (
    <Modal title={`Beiträge: ${channel.name}`} onClose={onClose} wide>
      {posts.error && <LoadError error={posts.error} retry={posts.reload} />}
      {!posts.data && !posts.error && <Loading />}
      {posts.data && !posts.data.length && <p className="muted">Noch keine Beiträge.</p>}
      <div className="col">
        {posts.data?.map((p) => (
          <div key={p.id} className={`admin-post${p.deletedAt ? ' deleted' : ''}`}>
            {p.mediaUrl && p.type === 'image' ? (
              <img src={absMedia(p.mediaUrl)} alt="" loading="lazy" />
            ) : p.mediaUrl && p.type === 'video' ? (
              <video src={absMedia(p.mediaUrl)} controls preload="none" />
            ) : p.mediaUrl ? (
              <a href={absMedia(p.mediaUrl)} target="_blank" rel="noopener noreferrer" aria-label="Datei öffnen">
                <ImageIcon size={20} className="muted" />
              </a>
            ) : null}
            <div className="grow">
              <div style={{ whiteSpace: 'pre-wrap' }}>{p.text || <span className="muted">({p.type})</span>}</div>
              <div className="tiny muted">
                {fmtDateTime(p.createdAt)} · {fmtNum(p.views)} Aufrufe{p.deletedAt ? ` · gelöscht ${fmtDateTime(p.deletedAt)}` : ''}
              </div>
            </div>
            {!p.deletedAt && (
              <button className="icon-btn" aria-label="Beitrag löschen" title="Beitrag löschen" onClick={() => void remove(p.id)}>
                <Trash2 size={17} />
              </button>
            )}
          </div>
        ))}
      </div>
    </Modal>
  );
}

/* ───────────── verification requests ───────────── */

interface Verification {
  id: string;
  targetType: 'channel' | 'business';
  targetId: string;
  legalName: string;
  website: string | null;
  contactEmail: string | null;
  evidence: string;
  status: string;
  reviewerNote: string | null;
  createdAt: string;
  decidedAt: string | null;
  submittedByName: string | null;
  submittedBy: string | null;
  targetName: string | null;
  followerCount: number | null;
}

export function Verifications() {
  const nav = useNavigate();
  const [status, setStatus] = useState<'pending' | 'approved' | 'rejected'>('pending');
  const list = useLoad(() => api<Verification[]>('/admin/verifications', { query: { status } }), [status]);

  const decide = async (v: Verification, approve: boolean) => {
    const note = await promptDialog(approve ? 'Verifizierung bestätigen' : 'Antrag ablehnen', {
      text: approve ? 'Optionale Nachricht an die antragstellende Person:' : 'Begründung (wird der antragstellenden Person mitgeteilt):',
      placeholder: approve ? 'Herzlichen Glückwunsch …' : 'z. B. Nachweis der Inhaberschaft fehlt',
      confirmLabel: approve ? 'Bestätigen' : 'Ablehnen',
    });
    if (note === null) return;
    try {
      await api(`/admin/verifications/${v.id}`, { body: { approve, note } });
      toast(approve ? 'Verifiziert' : 'Abgelehnt', 'success');
      emit('admin:changed');
      list.reload();
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };

  return (
    <div className="admin-page">
      <Chips
        label="Status"
        value={status}
        onChange={setStatus}
        options={[
          { value: 'pending', label: 'Offen' },
          { value: 'approved', label: 'Bestätigt' },
          { value: 'rejected', label: 'Abgelehnt' },
        ]}
      />
      <p className="tiny muted" style={{ margin: 0 }}>
        Prüfe Inhaberschaft (z. B. Website, Impressum, offizielle E-Mail-Domain) und Bekanntheit, bevor du ein Verifizierungsabzeichen vergibst.
      </p>
      {list.error && <LoadError error={list.error} retry={list.reload} />}
      {!list.data && !list.error && <Loading />}
      {list.data && !list.data.length && <EmptyState icon={<BadgeCheck size={36} />} title="Keine Anträge" />}
      {list.data?.map((v) => (
        <Card
          key={v.id}
          title={
            <>
              <span className="tag">{v.targetType === 'channel' ? 'Kanal' : 'Unternehmen'}</span> {v.targetName ?? 'Unbekannt'}
            </>
          }
          actions={<span className="tiny muted">{fmtDateTime(v.createdAt)}</span>}
        >
          <dl className="kv">
            <div>
              <dt>Rechtlicher Name</dt>
              <dd>{v.legalName}</dd>
            </div>
            {v.website && (
              <div>
                <dt>Website</dt>
                <dd>
                  <a href={v.website} target="_blank" rel="noopener noreferrer nofollow">
                    {v.website} <ExternalLink size={12} />
                  </a>
                </dd>
              </div>
            )}
            {v.contactEmail && (
              <div>
                <dt>Kontakt</dt>
                <dd>{v.contactEmail}</dd>
              </div>
            )}
            {v.followerCount !== null && (
              <div>
                <dt>Follower</dt>
                <dd>{fmtNum(v.followerCount)}</dd>
              </div>
            )}
            <div>
              <dt>Beantragt von</dt>
              <dd>{v.submittedBy ? <button className="link-btn" onClick={() => nav(`/admin/users/${v.submittedBy}`)}>{v.submittedByName ?? 'Unbekannt'}</button> : '–'}</dd>
            </div>
          </dl>
          {v.evidence && <p className="report-details">{v.evidence}</p>}
          {v.reviewerNote && <p className="small muted">Notiz: {v.reviewerNote}</p>}
          {v.status === 'pending' && (
            <div className="admin-actions">
              <button className="btn small" onClick={() => void decide(v, true)}>
                <BadgeCheck size={15} /> Verifizieren
              </button>
              <button className="btn secondary small" onClick={() => void decide(v, false)}>
                <X size={15} /> Ablehnen
              </button>
            </div>
          )}
        </Card>
      ))}
    </div>
  );
}
