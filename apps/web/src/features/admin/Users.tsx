import { useState, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, BadgeCheck, Ban, Briefcase, Crown, KeyRound, LogOut, RotateCcw, Search, Shield, ShieldAlert, Trash2, UserCog } from 'lucide-react';
import { api, errorText } from '../../lib/api';
import { emit } from '../../lib/bus';
import { fmtDate, fmtDateTime, fmtNum, listTime } from '../../lib/format';
import { toast, useApp } from '../../lib/store';
import { Avatar, Modal, Spinner, choiceDialog, confirmDialog, promptDialog } from '../../components/ui';
import {
  Card,
  Chips,
  KV,
  LoadError,
  Loading,
  Pager,
  PLATFORM_LABEL,
  REPORT_REASON,
  REPORT_STATUS,
  ROLE_LABEL,
  SECURITY_EVENT,
  StatusTag,
  USER_STATUS,
  detailsText,
  useCan,
  useDebounced,
  useLoad,
} from './common';

interface UserRow {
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

type DetailsResponse = Omit<UserRow, 'reports'> & {
  about: string | null;
  locale: string | null;
  deletionRequestedAt: string | null;
  twoStepEnabled: boolean;
  plus: { active: boolean; until: string | null; source: string | null; cancelAtPeriodEnd: boolean; trialAvailable: boolean };
  business: {
    name: string;
    status: 'pending_payment' | 'active' | 'suspended';
    billing: Record<string, string | boolean> | null;
    activatedAt: string | null;
    activationSource: string | null;
    paymentId: string | null;
    createdAt: string;
  } | null;
  devices: { id: string; name: string; platform: string; createdAt: string; lastActiveAt: string | null; revokedAt: string | null }[];
  counts: { chats: number; blockedBy: number; reports: number; passkeys: number };
  reports: { id: string; reason: string; details: string; status: string; createdAt: string }[];
  security: { type: string; ip: string | null; userAgent: string | null; details: unknown; createdAt: string }[];
};

const LIMIT = 50;

const PLUS_SOURCE: Record<string, string> = { trial: 'Testzeitraum', order: 'gekauft', stripe: 'bezahltes Abo', admin: 'vom Team geschenkt', advent: 'Geschenk' };
const BUSINESS_STATUS: Record<string, string> = { pending_payment: 'wartet auf die Einrichtungsgebühr', active: 'aktiv', suspended: 'gesperrt' };
const BUSINESS_SOURCE: Record<string, string> = { order: 'in der App gekauft', stripe: 'per Karte bezahlt', admin: 'vom Team freigeschaltet', free: 'kostenlos', legacy: 'vor der Gebühr erstellt' };

export default function Users() {
  const nav = useNavigate();
  const [view, setView] = useState<'all' | 'staff'>('all');
  const [term, setTerm] = useState('');
  const [status, setStatus] = useState('');
  const [role, setRole] = useState('');
  const [offset, setOffset] = useState(0);
  const q = useDebounced(term.trim(), 350);
  const list = useLoad(() => api<{ items: UserRow[]; total: number }>('/admin/users', { query: { q, status, role, limit: LIMIT, offset } }), [q, status, role, offset]);
  const staff = useLoad(() => (view === 'staff' ? api<{ id: string; phone: string; displayName: string | null; role: string; lastSeenAt: string | null }[]>('/admin/staff') : Promise.resolve([])), [view]);

  const filter = (fn: () => void) => {
    fn();
    setOffset(0);
  };

  return (
    <div className="admin-page">
      <Chips
        label="Ansicht"
        value={view}
        onChange={setView}
        options={[
          { value: 'all', label: 'Alle Konten' },
          { value: 'staff', label: 'Team' },
        ]}
      />
      {view === 'staff' ? (
        staff.error ? (
          <LoadError error={staff.error} retry={staff.reload} />
        ) : !staff.data ? (
          <Loading />
        ) : (
          <div className="table-wrap">
            <table className="table hover">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Telefon</th>
                  <th>Rolle</th>
                  <th>Zuletzt aktiv</th>
                </tr>
              </thead>
              <tbody>
                {staff.data.map((u) => (
                  <tr key={u.id} onClick={() => nav(`/admin/users/${u.id}`)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && nav(`/admin/users/${u.id}`)}>
                    <td>{u.displayName ?? '–'}</td>
                    <td className="mono">{u.phone}</td>
                    <td>
                      <span className="tag brand">{ROLE_LABEL[u.role] ?? u.role}</span>
                    </td>
                    <td>{listTime(u.lastSeenAt) || '–'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : (
        <>
          <div className="admin-filters">
            <div className="search grow" style={{ margin: 0 }}>
              <Search size={17} />
              <input placeholder="Name, @Benutzername, Telefonnummer oder ID" value={term} onChange={(e) => filter(() => setTerm(e.target.value))} aria-label="Nutzer suchen" />
            </div>
            <select className="select small-select" value={status} onChange={(e) => filter(() => setStatus(e.target.value))} aria-label="Status">
              <option value="">Alle Status</option>
              {Object.entries(USER_STATUS).map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </select>
            <select className="select small-select" value={role} onChange={(e) => filter(() => setRole(e.target.value))} aria-label="Rolle">
              <option value="">Alle Rollen</option>
              {Object.entries(ROLE_LABEL).map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </select>
          </div>
          {list.error && <LoadError error={list.error} retry={list.reload} />}
          {!list.data && !list.error && <Loading />}
          {list.data && (
            <>
              <div className={`table-wrap${list.loading ? ' refreshing' : ''}`}>
                <table className="table hover">
                  <thead>
                    <tr>
                      <th>Konto</th>
                      <th>Telefon</th>
                      <th>Rolle</th>
                      <th>Status</th>
                      <th className="num">Meldungen</th>
                      <th>Registriert</th>
                      <th>Zuletzt aktiv</th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.data.items.map((u) => (
                      <tr key={u.id} onClick={() => nav(`/admin/users/${u.id}`)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && nav(`/admin/users/${u.id}`)}>
                        <td>
                          <div className="row" style={{ gap: 8 }}>
                            <Avatar name={u.displayName ?? u.phone} url={u.avatarUrl} id={u.id} size={30} />
                            <div style={{ minWidth: 0 }}>
                              <div className="ellipsis">
                                {u.displayName ?? '–'} {u.verified && <BadgeCheck size={14} className="brand-text" aria-label="verifiziert" />}
                                {u.isBusiness && <Briefcase size={13} className="muted" aria-label="Unternehmen" style={{ marginLeft: 4 }} />}
                              </div>
                              {u.username && <div className="tiny muted">@{u.username}</div>}
                            </div>
                          </div>
                        </td>
                        <td className="mono">{u.phone}</td>
                        <td>{u.role === 'user' ? <span className="muted">Nutzer</span> : <span className="tag brand">{ROLE_LABEL[u.role] ?? u.role}</span>}</td>
                        <td>
                          <StatusTag status={u.status} />
                        </td>
                        <td className="num">{u.reports ? <span className="tag warn">{u.reports}</span> : '0'}</td>
                        <td>{fmtDate(u.createdAt)}</td>
                        <td>{listTime(u.lastSeenAt) || '–'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!list.data.items.length && <p className="muted center" style={{ padding: 24 }}>Keine Konten gefunden.</p>}
              </div>
              <Pager offset={offset} limit={LIMIT} count={list.data.items.length} onChange={setOffset} />
              <p className="tiny muted">{fmtNum(list.data.total)} Konten insgesamt</p>
            </>
          )}
        </>
      )}
    </div>
  );
}

/* ───────────── details ───────────── */

export function UserDetail() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const can = useCan();
  const myId = useApp((s) => s.userId);
  const d = useLoad(() => api<DetailsResponse>(`/admin/users/${id}`), [id]);
  const [moderate, setModerate] = useState(false);
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      toast(ok, 'success');
      emit('admin:changed');
      d.reload();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  if (!d.data) return d.error ? <LoadError error={d.error} retry={d.reload} /> : <Loading />;
  const u = d.data;
  const self = u.id === myId;

  const changeRole = async () => {
    const role = await choiceDialog(
      'Rolle ändern',
      Object.entries(ROLE_LABEL).map(([value, label]) => ({ value, label: `${label}${value === u.role ? ' (aktuell)' : ''}` })),
      'Die Person wird auf allen Geräten abgemeldet und erhält beim nächsten Anmelden die neuen Berechtigungen.',
    );
    if (!role || role === u.role) return;
    await run(() => api(`/admin/users/${u.id}/role`, { body: { role } }), 'Rolle geändert');
  };

  const managePlus = async () => {
    const days = await choiceDialog(
      'Verda Plus',
      [
        { value: '30', label: u.plus.active ? 'Auf 1 Monat ab heute setzen' : '1 Monat schenken' },
        { value: '365', label: u.plus.active ? 'Auf 1 Jahr ab heute setzen' : '1 Jahr schenken' },
        ...(u.plus.active ? [{ value: '0', label: 'Verda Plus entziehen' }] : []),
      ],
      u.plus.active
        ? `Aktiv bis ${fmtDate(u.plus.until)} (${PLUS_SOURCE[u.plus.source ?? ''] ?? 'unbekannt'}).${u.plus.source === 'stripe' ? ' Ein bezahltes Abo läuft bei Stripe weiter, bis es dort gekündigt wird.' : ''}`
        : 'Die Person hat Verda Plus derzeit nicht. Ein Geschenk verlängert sich nicht von selbst.',
    );
    if (days === null) return;
    await run(() => api(`/admin/users/${u.id}/plus`, { body: { days: Number(days) } }), days === '0' ? 'Verda Plus entzogen' : 'Verda Plus vergeben');
  };

  const manageBusiness = async () => {
    const b = u.business!;
    const action = b.status === 'active' ? 'suspend' : 'activate';
    const ok = await confirmDialog(
      action === 'activate' ? `„${b.name}“ freischalten?` : `„${b.name}“ sperren?`,
      action === 'activate'
        ? 'Nur freischalten, wenn die Einrichtungsgebühr bezahlt ist (z. B. per Überweisung). Profil, Katalog und alle Business-Funktionen gehen sofort online.'
        : 'Profil und Katalog sind dann nicht mehr sichtbar, und die Business-Funktionen sind gesperrt, bis das Konto wieder freigeschaltet wird.',
      { danger: action === 'suspend', confirmLabel: action === 'activate' ? 'Freischalten' : 'Sperren' },
    );
    if (!ok) return;
    await run(() => api(`/admin/users/${u.id}/business`, { body: { action } }), action === 'activate' ? 'Business-Konto freigeschaltet' : 'Business-Konto gesperrt');
  };

  const remove = async () => {
    const reason = await promptDialog('Konto löschen?', {
      text: 'Das Konto wird gesperrt und nach 30 Tagen endgültig gelöscht. Die Person wird sofort auf allen Geräten abgemeldet.\n\nBegründung (wird im Audit-Log gespeichert):',
      placeholder: 'z. B. Betrugskonto, Löschanfrage per E-Mail',
      confirmLabel: 'Löschen',
    });
    if (reason === null) return;
    await run(() => api(`/admin/users/${u.id}`, { method: 'DELETE', body: { reason } }), 'Löschung eingeleitet');
  };

  return (
    <div className="admin-page">
      <button className="btn ghost small" onClick={() => nav('/admin/users')} style={{ alignSelf: 'flex-start' }}>
        <ArrowLeft size={16} /> Alle Konten
      </button>

      <Card>
        <div className="row" style={{ gap: 14, alignItems: 'flex-start' }}>
          <Avatar name={u.displayName ?? u.phone} url={u.avatarUrl} id={u.id} size={64} />
          <div className="grow">
            <h2 style={{ margin: '0 0 2px', fontSize: 20 }}>
              {u.displayName ?? 'Ohne Namen'} {u.verified && <BadgeCheck size={18} className="brand-text" aria-label="verifiziert" />}
            </h2>
            <div className="muted">
              <span className="mono">{u.phone}</span>
              {u.username && ` · @${u.username}`}
            </div>
            <div className="row" style={{ gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
              <StatusTag status={u.status} />
              {u.role !== 'user' && <span className="tag brand">{ROLE_LABEL[u.role] ?? u.role}</span>}
              {u.isBusiness && (
                <span className="tag">
                  <Briefcase size={12} /> Unternehmen
                </span>
              )}
              {u.twoStepEnabled && (
                <span className="tag">
                  <KeyRound size={12} /> Zwei-Schritt-Verifizierung
                </span>
              )}
              {u.plus.active && (
                <span className="tag plus-tag">
                  <Crown size={12} /> Verda Plus
                </span>
              )}
            </div>
            {u.about && <p style={{ margin: '10px 0 0' }}>{u.about}</p>}
          </div>
        </div>
        {u.status !== 'active' && (u.statusReason || u.restrictedUntil) && (
          <div className="notice warn" style={{ marginTop: 12 }}>
            <ShieldAlert size={18} />
            <div>
              {u.statusReason && <div>Grund: {u.statusReason}</div>}
              {u.restrictedUntil && <div>Eingeschränkt bis {fmtDateTime(u.restrictedUntil)}</div>}
              {u.deletionRequestedAt && <div>Löschung beantragt am {fmtDateTime(u.deletionRequestedAt)} (endgültig nach 30 Tagen)</div>}
            </div>
          </div>
        )}
        {!self && (
          <div className="admin-actions">
            {can('users.ban') && (
              <>
                <button className="btn secondary small" disabled={busy} onClick={() => setModerate(true)}>
                  {u.status === 'active' ? <Ban size={15} /> : <RotateCcw size={15} />} {u.status === 'active' ? 'Einschränken oder sperren' : 'Status ändern'}
                </button>
                <button
                  className="btn secondary small"
                  disabled={busy}
                  onClick={async () => {
                    if (await confirmDialog('Alle Sitzungen beenden?', 'Die Person wird auf allen Geräten abgemeldet und muss sich neu anmelden.', { confirmLabel: 'Abmelden' }))
                      await run(() => api(`/admin/users/${u.id}/logout`, { method: 'POST' }), 'Alle Sitzungen beendet');
                  }}
                >
                  <LogOut size={15} /> Abmelden
                </button>
              </>
            )}
            {can('verification') && (
              <button className="btn secondary small" disabled={busy} onClick={() => void run(() => api(`/admin/users/${u.id}/verify`, { body: { verified: !u.verified } }), u.verified ? 'Verifizierung entfernt' : 'Als verifiziert markiert')}>
                <BadgeCheck size={15} /> {u.verified ? 'Verifizierung entfernen' : 'Verifizieren'}
              </button>
            )}
            {can('billing') && u.business && (
              <button className={`btn small ${u.business.status === 'active' ? 'secondary' : 'primary'}`} disabled={busy} onClick={() => void manageBusiness()}>
                <Briefcase size={15} /> {u.business.status === 'active' ? 'Business sperren' : 'Business freischalten'}
              </button>
            )}
            {can('plus') && (
              <button className="btn secondary small" disabled={busy} onClick={() => void managePlus()}>
                <Crown size={15} /> Verda Plus
              </button>
            )}
            {can('roles') && (
              <button className="btn secondary small" disabled={busy} onClick={() => void changeRole()}>
                <UserCog size={15} /> Rolle ändern
              </button>
            )}
            {can('users.delete') && u.status !== 'deleting' && (
              <button className="btn danger small" disabled={busy} onClick={() => void remove()}>
                <Trash2 size={15} /> Konto löschen
              </button>
            )}
          </div>
        )}
        {self && <p className="small muted">Das ist dein eigenes Konto – Moderationsaktionen sind hier nicht möglich.</p>}
      </Card>

      <div className="chart-grid-2">
        <Card title="Konto">
          <KV
            rows={[
              ['ID', <span className="mono small">{u.id}</span>],
              ['Registriert', fmtDateTime(u.createdAt)],
              ['Zuletzt aktiv', fmtDateTime(u.lastSeenAt)],
              ['Sprache', u.locale ?? '–'],
              ['Chats', fmtNum(u.counts.chats)],
              ['Von anderen blockiert', fmtNum(u.counts.blockedBy)],
              ['Meldungen', fmtNum(u.counts.reports)],
              ['Passkeys', fmtNum(u.counts.passkeys)],
              ['Verda Plus', u.plus.active ? `bis ${fmtDate(u.plus.until)} · ${PLUS_SOURCE[u.plus.source ?? ''] ?? '–'}${u.plus.cancelAtPeriodEnd ? ' · gekündigt' : ''}` : 'nein'],
              ...(u.business
                ? ([
                    ['Business', `${u.business.name} · ${BUSINESS_STATUS[u.business.status] ?? u.business.status}`],
                    ...(u.business.activatedAt ? [['Freigeschaltet', `${fmtDate(u.business.activatedAt)} · ${BUSINESS_SOURCE[u.business.activationSource ?? ''] ?? '–'}`]] : []),
                  ] as [string, string][])
                : []),
            ]}
          />
          <p className="tiny muted" style={{ marginBottom: 0 }}>
            <Shield size={12} style={{ verticalAlign: -2 }} /> Nachrichten, Medien, Kontakte und Anrufe sind Ende-zu-Ende-verschlüsselt und hier nicht einsehbar. Der Aufruf dieser Seite wird im Audit-Log
            protokolliert.
          </p>
        </Card>
        {u.business?.billing && (
          <Card title="Rechnungsdaten (Business)">
            <KV
              rows={[
                ['Firma', String(u.business.billing.legalName ?? '–')],
                ['Rechtsform', String(u.business.billing.legalForm ?? '–')],
                ['Vertreten durch', String(u.business.billing.representative ?? '–')],
                ['Anschrift', `${u.business.billing.street}, ${u.business.billing.zip} ${u.business.billing.city} (${u.business.billing.country})`],
                ['Steuernummer', String(u.business.billing.taxNumber || '–')],
                ['USt-IdNr.', String(u.business.billing.vatId || '–')],
                ...(u.business.billing.registerNumber ? ([['Register', String(u.business.billing.registerNumber)]] as [string, string][]) : []),
                ['Kleinunternehmen', u.business.billing.smallBusiness ? 'ja (§ 19 UStG)' : 'nein'],
                ['E-Mail für Rechnungen', String(u.business.billing.billingEmail ?? '–')],
                ...(u.business.paymentId ? ([['Zahlung (Stripe)', <span className="mono small">{u.business.paymentId}</span>]] as [string, ReactNode][]) : []),
              ]}
            />
          </Card>
        )}
        <Card title={`Geräte (${u.devices.filter((x) => !x.revokedAt).length} aktiv)`}>
          <div className="table-wrap">
            <table className="table compact">
              <thead>
                <tr>
                  <th>Gerät</th>
                  <th>Zuletzt aktiv</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {u.devices.map((dev) => (
                  <tr key={dev.id}>
                    <td>
                      {dev.name}
                      <div className="tiny muted">
                        {PLATFORM_LABEL[dev.platform] ?? dev.platform} · seit {fmtDate(dev.createdAt)}
                      </div>
                    </td>
                    <td>{listTime(dev.lastActiveAt) || '–'}</td>
                    <td>{dev.revokedAt ? <span className="tag">abgemeldet</span> : <span className="tag brand">aktiv</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!u.devices.length && <p className="small muted">Keine Geräte.</p>}
          </div>
        </Card>
      </div>

      <Card title="Meldungen zu diesem Konto">
        {!u.reports.length ? (
          <p className="small muted">Keine Meldungen.</p>
        ) : (
          <div className="table-wrap">
            <table className="table compact">
              <thead>
                <tr>
                  <th>Datum</th>
                  <th>Grund</th>
                  <th>Details</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {u.reports.map((r) => (
                  <tr key={r.id}>
                    <td>{fmtDateTime(r.createdAt)}</td>
                    <td>{REPORT_REASON[r.reason] ?? r.reason}</td>
                    <td className="wrap">{r.details || '–'}</td>
                    <td>{REPORT_STATUS[r.status] ?? r.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="Sicherheitsereignisse">
        {!u.security.length ? (
          <p className="small muted">Keine Ereignisse.</p>
        ) : (
          <div className="table-wrap">
            <table className="table compact">
              <thead>
                <tr>
                  <th>Zeit</th>
                  <th>Ereignis</th>
                  <th>IP-Adresse</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {u.security.map((e, i) => (
                  <tr key={i}>
                    <td>{fmtDateTime(e.createdAt)}</td>
                    <td>{SECURITY_EVENT[e.type] ?? e.type}</td>
                    <td className="mono small">{e.ip ?? '–'}</td>
                    <td className="wrap small" title={e.userAgent ?? ''}>
                      {detailsText(e.details) || e.userAgent || '–'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {moderate && (
        <ModerateModal
          user={u}
          onClose={() => setModerate(false)}
          onDone={() => {
            setModerate(false);
            emit('admin:changed');
            d.reload();
          }}
        />
      )}
    </div>
  );
}

const DURATIONS: [number | 0, string][] = [
  [24, '24 Stunden'],
  [72, '3 Tage'],
  [168, '7 Tage'],
  [720, '30 Tage'],
  [0, 'Unbefristet'],
];

function ModerateModal({ user, onClose, onDone }: { user: { id: string; status: string; displayName: string | null; phone: string }; onClose: () => void; onDone: () => void }) {
  const [status, setStatus] = useState<'active' | 'restricted' | 'banned'>(user.status === 'active' ? 'restricted' : 'active');
  const [reason, setReason] = useState('');
  const [hours, setHours] = useState(72);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      await api(`/admin/users/${user.id}/status`, { body: { status, reason: reason.trim(), hours: status === 'restricted' && hours ? hours : undefined } });
      toast(status === 'active' ? 'Konto reaktiviert' : status === 'banned' ? 'Konto gesperrt' : 'Konto eingeschränkt', 'success');
      onDone();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={`Status von ${user.displayName ?? user.phone}`}
      onClose={onClose}
      footer={
        <>
          <button className="btn secondary" onClick={onClose}>
            Abbrechen
          </button>
          <button className={`btn${status === 'banned' ? ' danger' : ''}`} disabled={busy || (status !== 'active' && !reason.trim())} onClick={() => void submit()}>
            {busy && <Spinner size={16} />} Übernehmen
          </button>
        </>
      }
    >
      <div className="col">
        <div className="segmented" role="radiogroup" aria-label="Neuer Status">
          {(['active', 'restricted', 'banned'] as const).map((s) => (
            <button key={s} type="button" role="radio" aria-checked={status === s} className={status === s ? 'active' : ''} onClick={() => setStatus(s)}>
              {USER_STATUS[s]}
            </button>
          ))}
        </div>
        <p className="small muted" style={{ margin: 0 }}>
          {status === 'restricted'
            ? 'Eingeschränkte Konten können in Einzelchats nur noch Personen schreiben, die sie als Kontakt gespeichert haben, und nur wenige neue Chats pro Tag beginnen. Nach Ablauf der Dauer wird das Konto automatisch wieder freigegeben.'
            : status === 'banned'
              ? 'Gesperrte Konten werden sofort auf allen Geräten abgemeldet und können sich nicht mehr anmelden. Die Begründung wird beim Anmeldeversuch angezeigt.'
              : 'Hebt Einschränkungen und Sperren auf.'}
        </p>
        {status === 'restricted' && (
          <div className="field" style={{ margin: 0 }}>
            <label htmlFor="mod-hours">Dauer</label>
            <select id="mod-hours" className="select" value={hours} onChange={(e) => setHours(Number(e.target.value))}>
              {DURATIONS.map(([h, l]) => (
                <option key={h} value={h}>
                  {l}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="field" style={{ margin: 0 }}>
          <label htmlFor="mod-reason">Begründung{status !== 'active' ? ' (Pflicht, wird im Audit-Log gespeichert)' : ' (optional)'}</label>
          <textarea id="mod-reason" className="textarea" rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="z. B. Spam-Nachrichten an viele unbekannte Nummern" />
        </div>
      </div>
    </Modal>
  );
}
