/**
 * Administration (support, moderation, operations). Role based: each page is only shown when the
 * role has the matching permission; the server enforces the same permissions on every request.
 * Staff never see private message content – the server only has ciphertext and routing metadata.
 */
import { lazy, Suspense, useEffect, type ReactNode } from 'react';
import { Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, Lock } from 'lucide-react';
import { api } from '../../lib/api';
import { on } from '../../lib/bus';
import { EmptyState } from '../../components/ui';
import { AdminCtx, LoadError, Loading, ROLE_LABEL, useLoad, type AdminMe } from './common';

const Dashboard = lazy(() => import('./Dashboard'));
const Users = lazy(() => import('./Users'));
const UserDetail = lazy(() => import('./Users').then((m) => ({ default: m.UserDetail })));
const Reports = lazy(() => import('./Moderation').then((m) => ({ default: m.Reports })));
const Channels = lazy(() => import('./Moderation').then((m) => ({ default: m.Channels })));
const Verifications = lazy(() => import('./Moderation').then((m) => ({ default: m.Verifications })));
const Tickets = lazy(() => import('./Tickets'));
const TicketDetail = lazy(() => import('./Tickets').then((m) => ({ default: m.TicketDetail })));
const Announcements = lazy(() => import('./Platform').then((m) => ({ default: m.Announcements })));
const Flags = lazy(() => import('./Platform').then((m) => ({ default: m.Flags })));
const Maintenance = lazy(() => import('./Platform').then((m) => ({ default: m.Maintenance })));
const PushSetup = lazy(() => import('./Push'));
const Audit = lazy(() => import('./Logs').then((m) => ({ default: m.Audit })));
const Security = lazy(() => import('./Logs').then((m) => ({ default: m.Security })));
const Domains = lazy(() => import('./Logs').then((m) => ({ default: m.Domains })));

export interface Totals {
  users: number;
  dau: number;
  mau: number;
  banned: number;
  devices: number;
  groups: number;
  communities: number;
  channels: number;
  businesses: number;
  live_statuses: number;
  active_calls: number;
  open_reports: number;
  open_tickets: number;
  pending_verifications: number;
  queued_deliveries: number;
  online: number;
}

interface Page {
  path: string;
  label: string;
  perm: string;
  badge?: (t: Totals) => number;
  routes: [string, ReactNode][];
}

const PAGES: Page[] = [
  { path: '', label: 'Übersicht', perm: 'stats.view', routes: [['', <Dashboard />]] },
  { path: 'users', label: 'Nutzer', perm: 'users.view', routes: [['users', <Users />], ['users/:id', <UserDetail />]] },
  { path: 'reports', label: 'Meldungen', perm: 'reports', badge: (t) => t.open_reports, routes: [['reports', <Reports />]] },
  { path: 'tickets', label: 'Support', perm: 'tickets', badge: (t) => t.open_tickets, routes: [['tickets', <Tickets />], ['tickets/:id', <TicketDetail />]] },
  { path: 'verifications', label: 'Verifizierung', perm: 'verification', badge: (t) => t.pending_verifications, routes: [['verifications', <Verifications />]] },
  { path: 'channels', label: 'Kanäle', perm: 'channels.moderate', routes: [['channels', <Channels />]] },
  { path: 'announcements', label: 'Ankündigungen', perm: 'announcements', routes: [['announcements', <Announcements />]] },
  { path: 'flags', label: 'Funktionen', perm: 'flags', routes: [['flags', <Flags />]] },
  { path: 'push', label: 'Push & Anrufe', perm: 'integrations', routes: [['push', <PushSetup />]] },
  { path: 'maintenance', label: 'Wartung', perm: 'maintenance', routes: [['maintenance', <Maintenance />]] },
  { path: 'audit', label: 'Audit-Log', perm: 'audit.view', routes: [['audit', <Audit />]] },
  { path: 'security', label: 'Sicherheit', perm: 'security.view', routes: [['security', <Security />]] },
  { path: 'domains', label: 'Domain-Sperrliste', perm: 'domains', routes: [['domains', <Domains />]] },
];

export default function AdminApp() {
  const nav = useNavigate();
  const loc = useLocation();
  const me = useLoad(() => api<AdminMe>('/admin/me'), []);
  const stats = useLoad(() => api<{ totals: Totals }>('/admin/stats'), []);
  const reloadStats = stats.reload;

  // keep the counters in the navigation fresh
  useEffect(() => {
    const t = setInterval(reloadStats, 60_000);
    const off = on('admin:changed', reloadStats);
    return () => {
      clearInterval(t);
      off();
    };
  }, [reloadStats]);

  const header = (
    <div className="pane-header">
      <button className="icon-btn back-btn" onClick={() => nav('/settings')} aria-label="Zurück">
        <ArrowLeft size={20} />
      </button>
      <h2>Administration</h2>
      {me.data && <span className="tag brand">{ROLE_LABEL[me.data.role] ?? me.data.role}</span>}
    </div>
  );

  if (!me.data)
    return (
      <div className="admin">
        {header}
        <div className="pane-body scroll admin-body">
          {me.error ? (
            /insufficient|forbidden|403/i.test(me.error) ? (
              <EmptyState icon={<Lock size={36} />} title="Kein Zugriff" text="Dieses Konto hat keine Berechtigung für die Administration." />
            ) : (
              <LoadError error={me.error} retry={me.reload} />
            )
          ) : (
            <Loading />
          )}
        </div>
      </div>
    );

  const allowed = (p: string) => me.data!.permissions.includes('*') || me.data!.permissions.includes(p);
  const pages = PAGES.filter((p) => allowed(p.perm));
  const current = loc.pathname.split('/')[2] ?? '';

  return (
    <AdminCtx.Provider value={me.data}>
      <div className="admin">
        {header}
        <nav className="chips admin-nav" aria-label="Bereiche der Administration">
          {pages.map((p) => {
            const n = stats.data && p.badge ? p.badge(stats.data.totals) : 0;
            return (
              <button key={p.path} className={`chip${current === p.path ? ' active' : ''}`} aria-current={current === p.path ? 'page' : undefined} onClick={() => nav(`/admin${p.path ? `/${p.path}` : ''}`)}>
                {p.label}
                {n > 0 && <span className="badge">{n > 99 ? '99+' : n}</span>}
              </button>
            );
          })}
        </nav>
        <div className="pane-body scroll admin-body">
          <Suspense fallback={<Loading />}>
            <Routes>
              {pages.flatMap((p) => p.routes.map(([path, el]) => (path ? <Route key={path} path={path} element={el} /> : <Route key="index" index element={el} />)))}
              <Route path="*" element={<EmptyState icon={<Lock size={36} />} title="Nicht verfügbar" text="Diese Seite gibt es nicht oder deine Rolle hat keinen Zugriff darauf." />} />
            </Routes>
          </Suspense>
        </div>
      </div>
    </AdminCtx.Provider>
  );
}
