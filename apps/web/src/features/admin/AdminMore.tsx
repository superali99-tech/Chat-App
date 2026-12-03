import { useCallback, useEffect, useState } from 'react';
import { Route, Routes } from 'react-router-dom';
import { Ban, Check, Megaphone, Plus, Search, Send, ShieldCheck, Trash2, X } from 'lucide-react';
import { absMedia, api, errorText } from '../../lib/api';
import { listTime } from '../../lib/format';
import { toast } from '../../lib/store';
import { Modal, Spinner, Toggle, confirmDialog, promptDialog } from '../../components/ui';
import { BarList } from './charts';
import { can, type AdminMe } from './AdminApp';

export default function AdminMore({ me }: { me: AdminMe }) {
  return (
    <Routes>
      <Route path="channels" element={<Channels />} />
      <Route path="verifications" element={<Verifications />} />
      <Route path="tickets" element={<Tickets />} />
      <Route path="announcements" element={<Announcements me={me} />} />
      <Route path="flags" element={<Flags me={me} />} />
      <Route path="security" element={<Security me={me} />} />
      <Route path="audit" element={<Audit />} />
      <Route path="*" element={<p className="muted">Unbekannter Bereich.</p>} />
    </Routes>
  );
}

function useList<T>(path: string, query?: Record<string, string | number | undefined>) {
  const [data, setData] = useState<T | null>(null);
  const key = JSON.stringify(query ?? {});
  const load = useCallback(() => {
    api<T>(path, { query: JSON.parse(key) })
      .then(setData)
      .catch((e) => toast(errorText(e), 'error'));
  }, [path, key]);
  useEffect(load, [load]);
  return [data, load] as const;
}

/* ───────────── Kanäle ───────────── */

interface AdminChannel {
  id: string;
  handle: string | null;
  name: string;
  isPublic: boolean;
  verified: boolean;
  suspended: boolean;
  followerCount: number;
  createdAt: string;
  ownerName: string | null;
  reports: number;
}

function Channels() {
  const [q, setQ] = useState('');
  const [list, load] = useList<AdminChannel[]>('/admin/channels', { q: q.trim() || undefined, limit: 100 });
  const [posts, setPosts] = useState<AdminChannel | null>(null);
  const update = async (c: AdminChannel, body: { suspended?: boolean; verified?: boolean }) => {
    const reason = body.suspended ? await promptDialog('Kanal sperren', { placeholder: 'Begründung' }) : '';
    if (reason === null) return;
    await api(`/admin/channels/${c.id}`, { body: { ...body, reason } }).then(() => toast('Gespeichert', 'success'), (e) => toast(errorText(e), 'error'));
    load();
  };
  return (
    <div>
      <div className="admin-filters">
        <div className="search" style={{ flex: 1, margin: 0 }}>
          <Search size={16} />
          <input placeholder="Kanal suchen" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </div>
      {!list ? (
        <Spinner />
      ) : (
        <div className="admin-table scroll">
          <table>
            <thead>
              <tr>
                <th>Kanal</th>
                <th>Inhaber</th>
                <th className="num">Follower</th>
                <th className="num">Meldungen</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.map((c) => (
                <tr key={c.id}>
                  <td>
                    {c.name} {c.verified && <ShieldCheck size={13} color="var(--brand)" />}
                    <div className="tiny muted">{c.handle ? `@${c.handle}` : c.isPublic ? 'öffentlich' : 'privat'}</div>
                  </td>
                  <td>{c.ownerName}</td>
                  <td className="num">{c.followerCount.toLocaleString('de-DE')}</td>
                  <td className="num">{c.reports}</td>
                  <td>{c.suspended ? <span className="status-pill bad">Gesperrt</span> : <span className="status-pill ok">Aktiv</span>}</td>
                  <td>
                    <span className="row" style={{ gap: 4 }}>
                      <button className="btn secondary small" onClick={() => setPosts(c)}>
                        Beiträge
                      </button>
                      <button className="btn secondary small" onClick={() => void update(c, { verified: !c.verified })}>
                        {c.verified ? 'Verif. entfernen' : 'Verifizieren'}
                      </button>
                      <button className={`btn small ${c.suspended ? '' : 'danger'}`} onClick={() => void update(c, { suspended: !c.suspended })}>
                        {c.suspended ? 'Entsperren' : 'Sperren'}
                      </button>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="tiny muted">Kanäle sind öffentlich und nicht Ende-zu-Ende-verschlüsselt; deshalb können Beiträge moderiert werden.</p>
      {posts && <ChannelPosts channel={posts} onClose={() => setPosts(null)} />}
    </div>
  );
}

function ChannelPosts({ channel, onClose }: { channel: AdminChannel; onClose: () => void }) {
  const [list, load] = useList<{ id: string; type: string; text: string | null; mediaUrl: string | null; views: number; createdAt: string; deletedAt: string | null }[]>(`/admin/channels/${channel.id}/posts`);
  const del = async (id: string) => {
    if (!(await confirmDialog('Beitrag löschen?', undefined, { danger: true, confirmLabel: 'Löschen' }))) return;
    await api(`/admin/channel-posts/${id}`, { method: 'DELETE' }).catch((e) => toast(errorText(e), 'error'));
    load();
  };
  return (
    <Modal title={`Beiträge: ${channel.name}`} onClose={onClose} wide>
      {!list && <Spinner />}
      {list?.map((p) => (
        <div key={p.id} className={`evidence${p.deletedAt ? ' deleted' : ''}`}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <span className="tiny muted">
              {listTime(p.createdAt)} · {p.type} · {p.views} Aufrufe {p.deletedAt && '· gelöscht'}
            </span>
            {!p.deletedAt && (
              <button className="icon-btn" onClick={() => void del(p.id)} aria-label="Löschen">
                <Trash2 size={16} />
              </button>
            )}
          </div>
          {p.mediaUrl && <img src={absMedia(p.mediaUrl)} alt="" style={{ maxWidth: 200, borderRadius: 8 }} />}
          <div style={{ whiteSpace: 'pre-wrap' }}>{p.text}</div>
        </div>
      ))}
    </Modal>
  );
}

/* ───────────── Verifizierungen ───────────── */

function Verifications() {
  const [status, setStatus] = useState('pending');
  const [list, load] = useList<any[]>('/admin/verifications', { status });
  const decide = async (id: string, approve: boolean) => {
    const note = await promptDialog(approve ? 'Verifizierung bestätigen' : 'Verifizierung ablehnen', { placeholder: 'Notiz an den Antragsteller (optional)' });
    if (note === null) return;
    await api(`/admin/verifications/${id}`, { body: { approve, note } }).then(() => toast('Gespeichert', 'success'), (e) => toast(errorText(e), 'error'));
    load();
  };
  return (
    <div>
      <div className="admin-filters">
        {[
          ['pending', 'Offen'],
          ['approved', 'Bestätigt'],
          ['rejected', 'Abgelehnt'],
        ].map(([v, l]) => (
          <button key={v} className={`chip${status === v ? ' active' : ''}`} onClick={() => setStatus(v)}>
            {l}
          </button>
        ))}
      </div>
      {!list && <Spinner />}
      {list && !list.length && <p className="muted center">Keine Anträge.</p>}
      <div className="admin-cards">
        {list?.map((v) => (
          <div key={v.id} className="admin-card">
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <b>
                {v.targetName ?? v.targetId} <span className="tiny muted">({v.targetType === 'channel' ? 'Kanal' : 'Unternehmen'})</span>
              </b>
              <span className="tiny muted">{listTime(v.createdAt)}</span>
            </div>
            <div className="small">
              Rechtlicher Name: {v.legalName}
              {v.website && (
                <>
                  {' '}
                  ·{' '}
                  <a href={v.website} target="_blank" rel="noreferrer noopener">
                    {v.website}
                  </a>
                </>
              )}
              {v.contactEmail && <> · {v.contactEmail}</>}
              {v.followerCount != null && <> · {v.followerCount} Follower</>}
            </div>
            {v.evidence && <div className="small" style={{ whiteSpace: 'pre-wrap' }}>{v.evidence}</div>}
            <div className="tiny muted">Eingereicht von {v.submittedByName}</div>
            {v.reviewerNote && <div className="tiny">Notiz: {v.reviewerNote}</div>}
            {v.status === 'pending' && (
              <div className="row">
                <button className="btn small" onClick={() => void decide(v.id, true)}>
                  <Check size={15} /> Bestätigen
                </button>
                <button className="btn secondary small" onClick={() => void decide(v.id, false)}>
                  <X size={15} /> Ablehnen
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

/* ───────────── Support ───────────── */

function Tickets() {
  const [status, setStatus] = useState('open');
  const [list, load] = useList<any[]>('/admin/tickets', { status: status || undefined, limit: 100 });
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div>
      <div className="admin-filters">
        {[
          ['open', 'Offen'],
          ['pending', 'In Bearbeitung'],
          ['answered', 'Beantwortet'],
          ['closed', 'Geschlossen'],
          ['', 'Alle'],
        ].map(([v, l]) => (
          <button key={v} className={`chip${status === v ? ' active' : ''}`} onClick={() => setStatus(v)}>
            {l}
          </button>
        ))}
      </div>
      {!list && <Spinner />}
      {list && !list.length && <p className="muted center">Keine Tickets.</p>}
      <div className="admin-cards">
        {list?.map((t) => (
          <button key={t.id} className="admin-card" onClick={() => setOpen(t.id)}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <b className="ellipsis">{t.subject}</b>
              <span className={`status-pill ${t.priority === 'urgent' || t.priority === 'high' ? 'bad' : 'off'}`}>{t.priority}</span>
            </div>
            <div className="tiny muted">
              {t.kind} · {t.userName ?? 'Unbekannt'} · {t.messages} Nachrichten · aktualisiert {listTime(t.updatedAt)}
              {t.assignedName ? ` · zugewiesen an ${t.assignedName}` : ''}
            </div>
          </button>
        ))}
      </div>
      {open && (
        <TicketModal
          id={open}
          onClose={() => {
            setOpen(null);
            load();
          }}
        />
      )}
    </div>
  );
}

function TicketModal({ id, onClose }: { id: string; onClose: () => void }) {
  const [t, setT] = useState<any>(null);
  const [reply, setReply] = useState('');
  const load = useCallback(() => {
    api(`/admin/tickets/${id}`)
      .then(setT)
      .catch((e) => toast(errorText(e), 'error'));
  }, [id]);
  useEffect(load, [load]);
  const send = async () => {
    await api(`/admin/tickets/${id}/reply`, { body: { body: reply.trim() } }).catch((e) => toast(errorText(e), 'error'));
    setReply('');
    load();
  };
  const patch = async (body: Record<string, unknown>) => {
    await api(`/admin/tickets/${id}`, { method: 'PATCH', body }).catch((e) => toast(errorText(e), 'error'));
    load();
  };
  return (
    <Modal title={t?.subject ?? 'Ticket'} onClose={onClose} wide>
      {!t ? (
        <Spinner />
      ) : (
        <div className="col">
          <div className="small muted">
            {t.kind} · {t.userName} ({t.userPhone}) · {new Date(t.createdAt).toLocaleString('de-DE')}
            {t.meta?.appVersion ? ` · App ${t.meta.appVersion} · ${t.meta.platform ?? ''} · ${t.meta.screen ?? ''}` : ''}
          </div>
          <div className="row wrap">
            <select className="input small-select" value={t.status} onChange={(e) => void patch({ status: e.target.value })} aria-label="Status">
              {['open', 'pending', 'answered', 'closed'].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
            <select className="input small-select" value={t.priority} onChange={(e) => void patch({ priority: e.target.value })} aria-label="Priorität">
              {['low', 'normal', 'high', 'urgent'].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </div>
          <div className="ticket-thread">
            {t.messages.map((m: any) => (
              <div key={m.id} className={`ticket-msg${m.isStaff ? ' staff' : ''}`}>
                <div className="tiny muted">
                  {m.authorName ?? (m.isStaff ? 'Support' : 'Nutzer')} · {new Date(m.createdAt).toLocaleString('de-DE')}
                </div>
                <div style={{ whiteSpace: 'pre-wrap' }}>{m.body}</div>
              </div>
            ))}
          </div>
          <textarea className="textarea" rows={4} placeholder="Antwort an den Nutzer" value={reply} onChange={(e) => setReply(e.target.value)} maxLength={8000} />
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button className="btn small" disabled={!reply.trim()} onClick={() => void send()}>
              <Send size={15} /> Antworten
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}

/* ───────────── Ankündigungen & Push ───────────── */

function Announcements({ me }: { me: AdminMe }) {
  const [list, load] = useList<any[]>('/admin/announcements');
  const [create, setCreate] = useState(false);
  const [push, setPush] = useState(false);
  const toggle = async (a: any) => {
    await api(`/admin/announcements/${a.id}`, { method: 'PATCH', body: { active: !a.active } }).catch((e) => toast(errorText(e), 'error'));
    load();
  };
  const del = async (a: any) => {
    if (!(await confirmDialog('Ankündigung löschen?', undefined, { danger: true, confirmLabel: 'Löschen' }))) return;
    await api(`/admin/announcements/${a.id}`, { method: 'DELETE' }).catch((e) => toast(errorText(e), 'error'));
    load();
  };
  return (
    <div>
      <div className="admin-filters">
        <button className="btn small" onClick={() => setCreate(true)}>
          <Plus size={15} /> Neue Ankündigung
        </button>
        {can(me, 'push.broadcast') && (
          <button className="btn secondary small" onClick={() => setPush(true)}>
            <Megaphone size={15} /> Push an alle
          </button>
        )}
      </div>
      {!list && <Spinner />}
      <div className="admin-cards">
        {list?.map((a) => (
          <div key={a.id} className="admin-card">
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <b>
                {a.title} <span className="tiny muted">({a.kind}{a.version ? ` ${a.version}` : ''})</span>
              </b>
              <span className="row" style={{ gap: 4 }}>
                <Toggle on={a.active} onChange={() => void toggle(a)} label="Aktiv" />
                <button className="icon-btn" onClick={() => void del(a)} aria-label="Löschen">
                  <Trash2 size={16} />
                </button>
              </span>
            </div>
            {a.body && <div className="small" style={{ whiteSpace: 'pre-wrap' }}>{a.body}</div>}
            <div className="tiny muted">
              {listTime(a.createdAt)}
              {a.expiresAt ? ` · läuft ab ${new Date(a.expiresAt).toLocaleString('de-DE')}` : ''}
              {a.url ? ` · ${a.url}` : ''}
            </div>
          </div>
        ))}
      </div>
      <p className="tiny muted">Ankündigungen vom Typ „update“ mit Versionsnummer zeigen allen Clients mit älterer Version einen Aktualisieren-Hinweis.</p>
      {create && <AnnouncementModal onClose={() => setCreate(false)} onDone={load} />}
      {push && <PushModal onClose={() => setPush(false)} />}
    </div>
  );
}

function AnnouncementModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ kind: 'info', title: '', body: '', version: '', url: '', expiresAt: '', push: false });
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      await api('/admin/announcements', {
        body: { kind: f.kind, title: f.title.trim(), body: f.body, version: f.version || undefined, url: f.url || undefined, expiresAt: f.expiresAt ? new Date(f.expiresAt).toISOString() : undefined, push: f.push },
      });
      toast('Veröffentlicht', 'success');
      onDone();
      onClose();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Neue Ankündigung"
      onClose={onClose}
      footer={
        <button className="btn" disabled={busy || !f.title.trim()} onClick={() => void submit()}>
          {busy && <Spinner size={16} />} Veröffentlichen
        </button>
      }
    >
      <div className="col">
        <select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })} aria-label="Typ">
          <option value="info">Information</option>
          <option value="feature">Neue Funktion</option>
          <option value="update">App-Update</option>
          <option value="warning">Warnung</option>
          <option value="maintenance">Wartung</option>
        </select>
        <input className="input" placeholder="Titel" maxLength={200} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
        <textarea className="textarea" rows={4} placeholder="Text" maxLength={4000} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} />
        {f.kind === 'update' && <input className="input" placeholder="Version (z. B. 1.2.0)" value={f.version} onChange={(e) => setF({ ...f, version: e.target.value })} />}
        <input className="input" placeholder="Link (optional, https://…)" value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} />
        <label className="small col" style={{ gap: 4 }}>
          Läuft ab (optional)
          <input className="input" type="datetime-local" value={f.expiresAt} onChange={(e) => setF({ ...f, expiresAt: e.target.value })} />
        </label>
        <label className="row" style={{ justifyContent: 'space-between' }}>
          <span>Zusätzlich als Push an alle senden</span>
          <Toggle on={f.push} onChange={(v) => setF({ ...f, push: v })} />
        </label>
      </div>
    </Modal>
  );
}

function PushModal({ onClose }: { onClose: () => void }) {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const send = async () => {
    if (!(await confirmDialog('Push an alle Nutzer senden?', 'Die Benachrichtigung geht an alle Geräte mit aktivierten Push-Benachrichtigungen.', { confirmLabel: 'Senden' }))) return;
    await api('/admin/push', { body: { title: title.trim(), body } }).then(() => toast('Wird gesendet', 'success'), (e) => toast(errorText(e), 'error'));
    onClose();
  };
  return (
    <Modal
      title="System-Push an alle"
      onClose={onClose}
      footer={
        <button className="btn" disabled={!title.trim()} onClick={() => void send()}>
          <Send size={15} /> Senden
        </button>
      }
    >
      <div className="col">
        <input className="input" placeholder="Titel" maxLength={100} value={title} onChange={(e) => setTitle(e.target.value)} />
        <textarea className="textarea" rows={3} placeholder="Text" maxLength={300} value={body} onChange={(e) => setBody(e.target.value)} />
      </div>
    </Modal>
  );
}

/* ───────────── Funktionen & Wartung ───────────── */

function Flags({ me }: { me: AdminMe }) {
  const [flags, load] = useList<{ key: string; enabled: boolean; description: string; rollout: number; updatedAt: string }[]>('/admin/flags');
  const [maint, setMaint] = useState<{ enabled: boolean; message: string } | null>(null);
  useEffect(() => {
    if (can(me, 'maintenance'))
      api('/admin/maintenance')
        .then(setMaint)
        .catch(() => {});
  }, [me]);
  const setFlag = async (key: string, enabled: boolean, extra: { description?: string; rollout?: number } = {}) => {
    await api(`/admin/flags/${key}`, { method: 'PUT', body: { enabled, ...extra } }).catch((e) => toast(errorText(e), 'error'));
    load();
  };
  const add = async () => {
    const key = await promptDialog('Neue Funktion (Schlüssel)', { placeholder: 'z. B. stickers_ai', text: 'Kleinbuchstaben, Ziffern, _ . -' });
    if (!key) return;
    const description = (await promptDialog('Beschreibung', { placeholder: 'Wofür ist der Schalter?' })) ?? '';
    await setFlag(key.trim().toLowerCase(), false, { description });
  };
  const saveMaint = async (m: { enabled: boolean; message: string }) => {
    if (m.enabled && !(await confirmDialog('Wartungsmodus aktivieren?', 'Nutzer sehen einen Hinweis; schreibende Aktionen werden vom Server abgelehnt (Staff ausgenommen).', { danger: true, confirmLabel: 'Aktivieren' }))) return;
    const r = await api('/admin/maintenance', { method: 'PUT', body: m }).catch((e) => (toast(errorText(e), 'error'), null));
    if (r) setMaint(r);
  };
  return (
    <div>
      {maint && (
        <div className="admin-card" style={{ marginBottom: 14 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <b>Wartungsmodus</b>
            <Toggle on={maint.enabled} onChange={(v) => void saveMaint({ ...maint, enabled: v })} label="Wartungsmodus" />
          </div>
          <div className="row">
            <input className="input" style={{ flex: 1 }} placeholder="Hinweistext für Nutzer" value={maint.message} onChange={(e) => setMaint({ ...maint, message: e.target.value })} maxLength={500} />
            <button className="btn secondary small" onClick={() => void saveMaint(maint)}>
              Speichern
            </button>
          </div>
        </div>
      )}
      <div className="admin-filters">
        <b style={{ flex: 1 }}>Funktionsschalter</b>
        <button className="btn small" onClick={() => void add()}>
          <Plus size={15} /> Neu
        </button>
      </div>
      {!flags && <Spinner />}
      <div className="admin-table">
        <table>
          <tbody>
            {flags?.map((f) => (
              <tr key={f.key}>
                <td>
                  <code>{f.key}</code>
                  <div className="tiny muted">{f.description}</div>
                </td>
                <td className="num">
                  <label className="tiny muted">
                    Rollout{' '}
                    <input
                      type="number"
                      min={0}
                      max={100}
                      defaultValue={f.rollout}
                      style={{ width: 56 }}
                      className="input small-select"
                      onBlur={(e) => Number(e.target.value) !== f.rollout && void setFlag(f.key, f.enabled, { rollout: Math.max(0, Math.min(100, Number(e.target.value) || 0)) })}
                    />{' '}
                    %
                  </label>
                </td>
                <td>{listTime(f.updatedAt)}</td>
                <td>
                  <Toggle on={f.enabled} onChange={(v) => void setFlag(f.key, v)} label={f.key} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="tiny muted">Schalter werden sofort an alle verbundenen Clients verteilt. Damit lassen sich neue Funktionen schrittweise freigeben oder im Störungsfall abschalten.</p>
    </div>
  );
}

/* ───────────── Sicherheit ───────────── */

function Security({ me }: { me: AdminMe }) {
  const [type, setType] = useState('');
  const [data] = useList<{ events: any[]; last24h: { type: string; n: number }[] }>('/admin/security', { type: type || undefined, limit: 200 });
  const [domains, setDomains] = useState<{ domain: string; reason: string; createdAt: string }[] | null>(null);
  const loadDomains = useCallback(() => {
    if (can(me, 'domains'))
      api('/admin/domains')
        .then(setDomains)
        .catch(() => {});
  }, [me]);
  useEffect(loadDomains, [loadDomains]);
  const addDomain = async () => {
    const domain = await promptDialog('Domain sperren', { placeholder: 'beispiel-phishing.com', text: 'Links zu dieser Domain werden in allen Clients als gefährlich markiert.' });
    if (!domain) return;
    const reason = (await promptDialog('Grund', { placeholder: 'z. B. Phishing' })) ?? '';
    await api('/admin/domains', { body: { domain: domain.trim(), reason } }).catch((e) => toast(errorText(e), 'error'));
    loadDomains();
  };
  const delDomain = async (d: string) => {
    await api(`/admin/domains/${encodeURIComponent(d)}`, { method: 'DELETE' }).catch((e) => toast(errorText(e), 'error'));
    loadDomains();
  };
  return (
    <div>
      {data && <BarList title="Sicherheitsereignisse (24 h)" rows={data.last24h.map((x) => ({ label: x.type, value: x.n }))} />}
      <div className="admin-filters">
        <select className="input small-select" value={type} onChange={(e) => setType(e.target.value)} aria-label="Ereignistyp">
          <option value="">Alle Ereignisse</option>
          {data?.last24h.map((x) => (
            <option key={x.type} value={x.type}>
              {x.type}
            </option>
          ))}
        </select>
      </div>
      {!data ? (
        <Spinner />
      ) : (
        <div className="admin-table scroll" style={{ maxHeight: 420 }}>
          <table>
            <thead>
              <tr>
                <th>Zeit</th>
                <th>Ereignis</th>
                <th>Nutzer</th>
                <th>IP</th>
              </tr>
            </thead>
            <tbody>
              {data.events.map((e) => (
                <tr key={e.id}>
                  <td>{new Date(e.createdAt).toLocaleString('de-DE')}</td>
                  <td>{e.type}</td>
                  <td>{e.userName ?? e.userId}</td>
                  <td>{e.ip}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {domains && (
        <>
          <div className="admin-filters" style={{ marginTop: 16 }}>
            <b style={{ flex: 1 }}>Gesperrte Domains (Phishing/Spam)</b>
            <button className="btn small" onClick={() => void addDomain()}>
              <Ban size={15} /> Domain sperren
            </button>
          </div>
          <div className="admin-table">
            <table>
              <tbody>
                {domains.map((d) => (
                  <tr key={d.domain}>
                    <td>
                      <code>{d.domain}</code>
                    </td>
                    <td>{d.reason}</td>
                    <td>{listTime(d.createdAt)}</td>
                    <td>
                      <button className="icon-btn" onClick={() => void delDomain(d.domain)} aria-label="Entfernen">
                        <Trash2 size={16} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="tiny muted">Die Liste wird von den Clients geladen und lokal geprüft – der Server sieht nicht, welche Links in Chats geteilt werden.</p>
        </>
      )}
    </div>
  );
}

/* ───────────── Protokoll ───────────── */

function Audit() {
  const [action, setAction] = useState('');
  const [list] = useList<any[]>('/admin/audit', { action: action || undefined, limit: 200 });
  return (
    <div>
      <div className="admin-filters">
        <div className="search" style={{ flex: 1, margin: 0 }}>
          <Search size={16} />
          <input placeholder="Aktion filtern, z. B. admin.user" value={action} onChange={(e) => setAction(e.target.value)} />
        </div>
      </div>
      {!list ? (
        <Spinner />
      ) : (
        <div className="admin-table scroll">
          <table>
            <thead>
              <tr>
                <th>Zeit</th>
                <th>Mitarbeiter</th>
                <th>Aktion</th>
                <th>Ziel</th>
                <th>Details</th>
              </tr>
            </thead>
            <tbody>
              {list.map((l) => (
                <tr key={l.id}>
                  <td>{new Date(l.createdAt).toLocaleString('de-DE')}</td>
                  <td>{l.actorName ?? l.actorId}</td>
                  <td>
                    <code>{l.action}</code>
                  </td>
                  <td>
                    {l.targetType} {l.targetId}
                  </td>
                  <td className="tiny">{l.details ? JSON.stringify(l.details).slice(0, 160) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
