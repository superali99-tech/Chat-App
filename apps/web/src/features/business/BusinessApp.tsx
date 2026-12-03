/**
 * Verda Business: company profile, opening hours, automatic messages, quick replies, catalog,
 * orders, customers (notes + labels), team and statistics. Chats with customers stay end-to-end
 * encrypted; the server only stores the business data the owner enters here.
 */
import { createContext, lazy, Suspense, useContext, useEffect, useState, type ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, BadgeCheck, Briefcase, Clock, MessageSquareText, ShoppingBag, Store, Tag } from 'lucide-react';
import { api, errorText } from '../../lib/api';
import { on } from '../../lib/bus';
import { toast, useApp } from '../../lib/store';
import { EmptyState, Spinner, confirmDialog } from '../../components/ui';
import { LoadError, Loading, useLoad } from '../admin/common';
import { CATEGORIES, type BusinessProfile } from './types';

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

export function profileBody(p: BusinessProfile) {
  return {
    name: p.name.trim(),
    category: p.category,
    description: p.description,
    address: p.address,
    latitude: p.latitude ?? null,
    longitude: p.longitude ?? null,
    hours: p.hours ?? {},
    website: p.website?.trim() || null,
    email: p.email?.trim() || null,
    greeting: p.greeting,
    away: p.away,
    quickReplies: p.quickReplies,
  };
}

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
  const state = useLoad(() => api<{ profile: BusinessProfile | null; staffOf: { businessId: string; role: 'manager' | 'agent'; name: string }[] }>('/business/me'), []);
  const [profile, setProfile] = useState<BusinessProfile | null>(null);
  const reload = state.reload;
  useEffect(() => {
    if (state.data) setProfile(state.data.profile);
  }, [state.data]);
  useEffect(() => on('ws:me:update', reload), [reload]);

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
  if (!profile && !state.data.staffOf.length) return wrap(<Onboarding onCreated={(p) => (setProfile(p), nav('/business/profile'))} />);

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

function Onboarding({ onCreated }: { onCreated: (p: BusinessProfile) => void }) {
  const me = useApp((s) => s.me);
  const [name, setName] = useState(me?.displayName ?? '');
  const [category, setCategory] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  const create = async () => {
    setBusy(true);
    try {
      const p = await api<BusinessProfile>('/business/me', { method: 'PUT', body: { name: name.trim(), category, description: description.trim(), address: '', hours: {} } });
      toast('Unternehmensprofil erstellt', 'success');
      onCreated(p);
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  const perks: [ReactNode, string, string][] = [
    [<Store size={20} />, 'Unternehmensprofil', 'Adresse, Öffnungszeiten, Website und Beschreibung für deine Kundschaft.'],
    [<ShoppingBag size={20} />, 'Katalog und Bestellungen', 'Produkte mit Bildern, Varianten und Preisen – Bestellungen kommen direkt im Chat an.'],
    [<MessageSquareText size={20} />, 'Automatische Nachrichten', 'Begrüßung, Abwesenheitsnotiz außerhalb der Öffnungszeiten und Schnellantworten mit „/“.'],
    [<Tag size={20} />, 'Kunden und Labels', 'Notizen und Labels für deine Kundschaft, Statistiken über Nachrichten und Umsatz.'],
    [<Clock size={20} />, 'Team', 'Manager und Agents helfen bei Bestellungen und Kunden.'],
  ];
  return (
    <div className="admin-page" style={{ maxWidth: 640 }}>
      <div className="biz-hero">
        <Briefcase size={34} />
        <h2>Verda für dein Unternehmen</h2>
        <p className="muted">Ein Unternehmenskonto bleibt dein normales Verda-Konto: deine Chats bleiben Ende-zu-Ende-verschlüsselt. Kundschaft sieht zusätzlich dein Unternehmensprofil.</p>
      </div>
      <ul className="perk-list">
        {perks.map(([icon, title, text]) => (
          <li key={title}>
            <span className="ic">{icon}</span>
            <span>
              <b>{title}</b>
              <br />
              <span className="small muted">{text}</span>
            </span>
          </li>
        ))}
      </ul>
      <section className="admin-card">
        <div className="field">
          <label htmlFor="biz-name">Name des Unternehmens</label>
          <input id="biz-name" className="input" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="biz-cat">Kategorie</label>
          <select id="biz-cat" className="select" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">Bitte wählen</option>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="biz-desc">Kurzbeschreibung</label>
          <textarea id="biz-desc" className="textarea" rows={3} maxLength={1000} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Was bietest du an?" />
        </div>
        <button className="btn block" disabled={busy || !name.trim()} onClick={() => void create()}>
          {busy && <Spinner size={16} />} Unternehmensprofil erstellen
        </button>
      </section>
    </div>
  );
}
