/**
 * Verda Business: company profile, opening hours, automatic messages, quick replies, catalog,
 * orders, customers (notes + labels), team and statistics. Chats with customers stay end-to-end
 * encrypted; the server only stores the business data the owner enters here.
 */
import { createContext, lazy, Suspense, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, BadgeCheck, Briefcase, PartyPopper, Store } from 'lucide-react';
import { api, errorText } from '../../lib/api';
import { on } from '../../lib/bus';
import { toast, useApp } from '../../lib/store';
import { EmptyState, Modal, confirmDialog } from '../../components/ui';
import { LoadError, Loading, useLoad } from '../admin/common';
import { profileBody, type BusinessFee, type BusinessProfile } from './types';
import { ActivationPage, BusinessLanding, LEGAL_FORMS, SetupWizard, SuspendedPage } from './Setup';

const Overview = lazy(() => import('./Overview'));
const Orders = lazy(() => import('./Orders'));
const Catalog = lazy(() => import('./Catalog'));
const Customers = lazy(() => import('./Customers'));
const ProfilePage = lazy(() => import('./Profile'));
const MessagesPage = lazy(() => import('./Profile').then((m) => ({ default: m.AutoMessages })));
const Verification = lazy(() => import('./Profile').then((m) => ({ default: m.Verification })));
const Team = lazy(() => import('./Team'));

export type BizRole = 'owner' | 'manager' | 'agent';

interface BizCtxValue {
  role: BizRole;
  businessId: string;
  businessName: string;
  profile: BusinessProfile | null;
  /** merges the patch into the profile and saves the whole profile (PUT /business/me) */
  saveProfile: (patch: Partial<BusinessProfile>) => Promise<boolean>;
  reload: () => void;
}

const BizCtx = createContext<BizCtxValue | null>(null);
export function useBiz(): BizCtxValue {
  const v = useContext(BizCtx);
  if (!v) throw new Error('useBiz outside BusinessApp');
  return v;
}

export { profileBody };

interface Page {
  path: string;
  label: string;
  roles: BizRole[];
  el: ReactNode;
}

const PAGES: Page[] = [
  { path: '', label: 'Übersicht', roles: ['owner', 'manager'], el: <Overview /> },
  { path: 'orders', label: 'Bestellungen', roles: ['owner', 'manager', 'agent'], el: <Orders /> },
  { path: 'catalog', label: 'Katalog', roles: ['owner', 'manager'], el: <Catalog /> },
  { path: 'customers', label: 'Kunden', roles: ['owner', 'manager', 'agent'], el: <Customers /> },
  { path: 'messages', label: 'Automatische Nachrichten', roles: ['owner'], el: <MessagesPage /> },
  { path: 'profile', label: 'Profil', roles: ['owner'], el: <ProfilePage /> },
  { path: 'team', label: 'Team', roles: ['owner', 'manager'], el: <Team /> },
  { path: 'verification', label: 'Verifizierung', roles: ['owner'], el: <Verification /> },
];

export default function BusinessApp() {
  const nav = useNavigate();
  const loc = useLocation();
  const features = useApp((s) => s.config?.features);
  const state = useLoad(
    () =>
      api<{ profile: BusinessProfile | null; staffOf: { businessId: string; role: 'manager' | 'agent'; name: string }[]; fee?: BusinessFee; legalForms?: string[] }>('/business/me'),
    [],
  );
  const [profile, setProfile] = useState<BusinessProfile | null>(null);
  const [setup, setSetup] = useState<null | 'new' | 'edit'>(null);
  const [paying, setPaying] = useState(false);
  const [welcome, setWelcome] = useState(false);
  const reload = state.reload;
  const lastStatus = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!state.data) return;
    const next = state.data.profile;
    // the fee has just been paid (or an admin confirmed it)
    if (lastStatus.current === 'pending_payment' && next?.status === 'active') setWelcome(true);
    lastStatus.current = next?.status;
    setProfile(next);
  }, [state.data]);
  useEffect(() => on('ws:me:update', reload), [reload]);
  const fee: BusinessFee = state.data?.fee ?? { required: false, cents: 0, label: '', payments: false, outdated: !!state.data };
  const legalForms = state.data?.legalForms ?? LEGAL_FORMS;

  const header = (
    <div className="pane-header">
      <button className="icon-btn back-btn" onClick={() => nav('/settings')} aria-label="Zurück">
        <ArrowLeft size={20} />
      </button>
      <h2>
        Verda Business
        {profile?.verified && <BadgeCheck size={17} className="brand-text" aria-label="verifiziert" style={{ marginLeft: 6, verticalAlign: -2 }} />}
      </h2>
    </div>
  );

  const wrap = (body: ReactNode) => (
    <div className="admin business">
      {header}
      <div className="pane-body scroll admin-body">{body}</div>
    </div>
  );

  if (features?.business === false && state.data && !state.data.profile && !state.data.staffOf.length) return wrap(<EmptyState icon={<Briefcase size={36} />} title="Nicht verfügbar" text="Business-Funktionen sind auf diesem Server derzeit deaktiviert." />);
  if (!state.data) return wrap(state.error ? <LoadError error={state.error} retry={state.reload} /> : <Loading />);
  const created = (p: BusinessProfile, nowPaying: boolean) => {
    lastStatus.current = p.status;
    setProfile(p);
    setSetup(null);
    setPaying(nowPaying);
    if (p.status === 'active') {
      if (fee.required) setWelcome(true);
      else toast('Unternehmensprofil erstellt', 'success');
      nav('/business/profile');
    }
  };
  if (setup)
    return wrap(<SetupWizard fee={fee} legalForms={legalForms} initial={setup === 'edit' ? profile : null} onDone={created} onCancel={() => setSetup(null)} />);
  if (!profile && !state.data.staffOf.length) return wrap(<BusinessLanding fee={fee} onStart={() => setSetup('new')} />);
  if (profile?.status === 'pending_payment')
    return wrap(<ActivationPage profile={profile} fee={fee} reload={reload} paying={paying} onEdit={() => setSetup('edit')} onRemoved={() => (setProfile(null), setPaying(false), reload())} />);
  if (profile?.status === 'suspended') return wrap(<SuspendedPage profile={profile} />);

  const staff = state.data.staffOf[0];
  const role: BizRole = profile ? 'owner' : staff.role;
  const businessId = profile?.userId ?? staff.businessId;
  const businessName = profile?.name ?? staff.name;
  const pages = PAGES.filter((p) => p.roles.includes(role));
  const current = loc.pathname.split('/')[2] ?? '';

  const leave = async () => {
    if (!(await confirmDialog(`Team von „${businessName}“ verlassen?`, 'Du hast danach keinen Zugriff mehr auf Bestellungen und Kunden. Deine Chats bleiben erhalten.', { danger: true, confirmLabel: 'Verlassen' }))) return;
    try {
      await api(`/business/staff/${useApp.getState().me?.id}`, { method: 'DELETE' });
      toast('Team verlassen', 'success');
      nav('/settings');
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };

  const saveProfile = async (patch: Partial<BusinessProfile>) => {
    if (!profile) return false;
    const next = { ...profile, ...patch };
    try {
      const saved = await api<BusinessProfile>('/business/me', { method: 'PUT', body: profileBody(next) });
      setProfile(saved);
      return true;
    } catch (e) {
      toast(errorText(e), 'error');
      return false;
    }
  };

  return (
    <BizCtx.Provider value={{ role, businessId, businessName, profile, saveProfile, reload }}>
      <div className="admin business">
        {header}
        {!profile && (
          <div className="banner info">
            <Store size={16} />
            <span className="grow">
              Du arbeitest im Team von „{businessName}“ ({role === 'manager' ? 'Manager' : 'Agent'}).
            </span>
            <button className="link-btn" onClick={() => void leave()}>
              Verlassen
            </button>
          </div>
        )}
        <nav className="chips admin-nav" aria-label="Bereiche von Verda Business">
          {pages.map((p) => {
            const path = p.path === '' && role === 'agent' ? 'orders' : p.path;
            return (
              <button key={p.path} className={`chip${current === path ? ' active' : ''}`} aria-current={current === path ? 'page' : undefined} onClick={() => nav(`/business${path ? `/${path}` : ''}`)}>
                {p.label}
              </button>
            );
          })}
        </nav>
        {welcome && profile && (
          <Modal onClose={() => setWelcome(false)}>
            <div className="biz-welcome">
              <span className="orb">
                <PartyPopper size={36} />
              </span>
              <h3>Willkommen bei Verda Business!</h3>
              <p>„{profile.name}“ ist freigeschaltet. Leg jetzt deinen Katalog an, stell Öffnungszeiten ein und lade dein Team ein.</p>
              <button className="btn large block" onClick={() => (setWelcome(false), nav('/business/catalog'))}>
                Katalog anlegen
              </button>
              <button className="btn ghost block" onClick={() => (setWelcome(false), nav('/business/profile'))}>
                Profil vervollständigen
              </button>
            </div>
          </Modal>
        )}
        <div className="pane-body scroll admin-body">
          <Suspense fallback={<Loading />}>
            <Routes>
              {pages.map((p) => (p.path ? <Route key={p.path} path={p.path} element={p.el} /> : <Route key="index" index element={p.el} />))}
              {role === 'agent' && <Route index element={<Navigate to="/business/orders" replace />} />}
              <Route path="*" element={<EmptyState icon={<Briefcase size={36} />} title="Nicht verfügbar" text="Diese Seite gibt es nicht oder deine Rolle hat keinen Zugriff darauf." />} />
            </Routes>
          </Suspense>
        </div>
      </div>
    </BizCtx.Provider>
  );
}
