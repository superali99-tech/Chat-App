import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { errorText } from '../../lib/api';
import { Spinner } from '../../components/ui';

/* ───────────── permissions ───────────── */

export interface AdminMe {
  role: string;
  permissions: string[];
}

export const AdminCtx = createContext<AdminMe>({ role: 'user', permissions: [] });

/** mirrors PERMISSIONS on the server (lib/auth.ts); the server re-checks every request */
export function useCan() {
  const me = useContext(AdminCtx);
  return useCallback((perm: string) => me.permissions.includes('*') || me.permissions.includes(perm), [me]);
}

/* ───────────── data loading ───────────── */

export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<{ data: T | null; error: string | null; loading: boolean }>({ data: null, error: null, loading: true });
  const seq = useRef(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const reload = useCallback(() => {
    const n = ++seq.current;
    setState((s) => ({ ...s, loading: true, error: null }));
    fn().then(
      (data) => {
        if (n === seq.current) setState({ data, error: null, loading: false });
      },
      (e) => {
        if (n === seq.current) setState((s) => ({ data: s.data, error: errorText(e), loading: false }));
      },
    );
  }, deps);
  useEffect(() => {
    reload();
  }, [reload]);
  return { ...state, reload };
}

/** value that follows `value` after `ms` without changes (search fields) */
export function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function Loading() {
  return (
    <div className="center" style={{ padding: 40 }}>
      <Spinner late />
    </div>
  );
}

export function LoadError({ error, retry }: { error: string; retry?: () => void }) {
  return (
    <div className="notice error" role="alert">
      <span className="grow">{error}</span>
      {retry && (
        <button className="btn secondary small" onClick={retry}>
          Erneut versuchen
        </button>
      )}
    </div>
  );
}

export function Pager({ offset, limit, count, total, onChange }: { offset: number; limit: number; count: number; total?: number; onChange: (offset: number) => void }) {
  if (offset === 0 && count < limit) return null;
  return (
    <div className="pager">
      <button className="icon-btn" disabled={offset === 0} onClick={() => onChange(Math.max(0, offset - limit))} aria-label="Vorherige Seite">
        <ChevronLeft size={18} />
      </button>
      <span className="small muted">
        {count ? `${offset + 1}–${offset + count}` : '0'}
        {total !== undefined ? ` von ${total}` : ''}
      </span>
      <button className="icon-btn" disabled={count < limit} onClick={() => onChange(offset + limit)} aria-label="Nächste Seite">
        <ChevronRight size={18} />
      </button>
    </div>
  );
}

/** horizontal filter chips */
export function Chips<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="chips flush" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} className={`chip${value === o.value ? ' active' : ''}`} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function KV({ rows }: { rows: [ReactNode, ReactNode][] }) {
  return (
    <dl className="kv">
      {rows.map(([k, v], i) => (
        <div key={i}>
          <dt>{k}</dt>
          <dd>{v ?? '–'}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Card({ title, actions, children }: { title?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="admin-card">
      {(title || actions) && (
        <header>
          {title && <h3>{title}</h3>}
          {actions}
        </header>
      )}
      {children}
    </section>
  );
}

/* ───────────── labels ───────────── */

export const ROLE_LABEL: Record<string, string> = { user: 'Nutzer', support: 'Support', moderator: 'Moderation', admin: 'Admin', superadmin: 'Superadmin' };
export const USER_STATUS: Record<string, string> = { active: 'Aktiv', restricted: 'Eingeschränkt', banned: 'Gesperrt', deleting: 'Wird gelöscht' };
export const REPORT_REASON: Record<string, string> = {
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
export const REPORT_STATUS: Record<string, string> = { open: 'Offen', in_review: 'In Prüfung', resolved: 'Erledigt', rejected: 'Abgelehnt' };
export const TARGET_TYPE: Record<string, string> = { user: 'Nutzer', business: 'Unternehmen', group: 'Gruppe', channel: 'Kanal', channel_post: 'Kanalbeitrag', status: 'Status', community: 'Community' };
export const TICKET_KIND: Record<string, string> = { support: 'Support', bug: 'Fehler', complaint: 'Beschwerde', feedback: 'Feedback' };
export const TICKET_STATUS: Record<string, string> = { open: 'Offen', pending: 'In Bearbeitung', answered: 'Beantwortet', closed: 'Geschlossen' };
export const PRIORITY: Record<string, string> = { low: 'Niedrig', normal: 'Normal', high: 'Hoch', urgent: 'Dringend' };
export const ANNOUNCEMENT_KIND: Record<string, string> = { info: 'Information', warning: 'Warnung', update: 'App-Update', maintenance: 'Wartung', feature: 'Neue Funktion' };
export const PLATFORM_LABEL: Record<string, string> = { web: 'Browser', pwa: 'Web-App (PWA)', desktop: 'Desktop', android: 'Android', ios: 'iOS' };
export const SECURITY_EVENT: Record<string, string> = {
  login: 'Anmeldung',
  otp_failed: 'SMS-Code falsch',
  pin_failed: 'PIN falsch',
  passkey_failed: 'Passkey fehlgeschlagen',
  passkey_added: 'Passkey hinzugefügt',
  passkey_removed: 'Passkey entfernt',
  device_linked: 'Gerät verknüpft',
  device_revoked: 'Gerät abgemeldet',
  device_keys_published: 'Geräteschlüssel veröffentlicht',
  phone_changed: 'Nummer geändert',
  two_step_enabled: 'Zwei-Schritt aktiviert',
  two_step_disabled: 'Zwei-Schritt deaktiviert',
  pin_reset_email: 'PIN-Reset per E-Mail',
  account_deletion_requested: 'Löschung beantragt',
  account_restored: 'Konto wiederhergestellt',
};
export const AUDIT_ACTION: Record<string, string> = {
  'admin.user.view': 'Nutzerdetails angesehen',
  'admin.user.active': 'Nutzer reaktiviert',
  'admin.user.restricted': 'Nutzer eingeschränkt',
  'admin.user.banned': 'Nutzer gesperrt',
  'admin.user.logout': 'Sitzungen beendet',
  'admin.user.role': 'Rolle geändert',
  'admin.user.verify': 'Verifizierung geändert',
  'admin.user.plus': 'Verda Plus vergeben',
  'admin.user.plus_revoke': 'Verda Plus entzogen',
  'admin.business.activate': 'Business-Konto freigeschaltet',
  'admin.business.suspend': 'Business-Konto gesperrt',
  'admin.user.delete': 'Konto gelöscht',
  'admin.report.handle': 'Meldung bearbeitet',
  'admin.channel.update': 'Kanal geändert',
  'admin.channel_post.delete': 'Kanalbeitrag gelöscht',
  'admin.verification.decide': 'Verifizierung entschieden',
  'admin.maintenance': 'Wartungsmodus geändert',
  'admin.announcement.create': 'Ankündigung veröffentlicht',
  'admin.announcement.update': 'Ankündigung geändert',
  'admin.announcement.delete': 'Ankündigung gelöscht',
  'admin.push.broadcast': 'Push an alle gesendet',
  'admin.push.fcm': 'Firebase (Push Android) eingerichtet',
  'admin.push.fcm.remove': 'Firebase (Push Android) entfernt',
  'admin.flag.update': 'Feature-Flag geändert',
  'admin.ticket.reply': 'Ticket beantwortet',
  'admin.ticket.update': 'Ticket geändert',
  'admin.domain.add': 'Domain gesperrt',
  'admin.domain.remove': 'Domain freigegeben',
};

export function StatusTag({ status }: { status: string }) {
  const cls = status === 'active' ? 'brand' : status === 'restricted' ? 'warn' : status === 'banned' || status === 'deleting' ? 'danger' : '';
  return <span className={`tag ${cls}`}>{USER_STATUS[status] ?? status}</span>;
}

export function PriorityTag({ priority }: { priority: string }) {
  const cls = priority === 'urgent' ? 'danger' : priority === 'high' ? 'warn' : '';
  return <span className={`tag ${cls}`}>{PRIORITY[priority] ?? priority}</span>;
}

export function uptime(sec: number): string {
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return d ? `${d} T ${h} Std.` : h ? `${h} Std. ${m} Min.` : `${m} Min.`;
}

/** details objects from audit/security logs as a short "k: v" line */
export function detailsText(d: unknown): string {
  if (!d || typeof d !== 'object') return '';
  return Object.entries(d as Record<string, unknown>)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
    .join(' · ');
}
