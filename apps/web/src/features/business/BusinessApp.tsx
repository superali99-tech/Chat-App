/**
 * Verda Business dashboard: business profile, opening hours, payment details, catalog, orders,
 * customers with labels and notes, automatic messages, quick replies, team, statistics, verification.
 * Customers' chats stay end-to-end encrypted; orders and statistics are processed by the server.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Navigate, NavLink, Route, Routes, useNavigate } from 'react-router-dom';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BadgeCheck,
  Eye,
  EyeOff,
  ImagePlus,
  MessageCircle,
  Package,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  ShoppingBag,
  Store,
  Tag,
  Trash2,
  UserPlus,
  Users,
  X,
  Zap,
} from 'lucide-react';
import { absMedia, api, errorText, upload } from '../../lib/api';
import { on } from '../../lib/bus';
import { listTime, profileName } from '../../lib/format';
import { toast, useApp, useChats } from '../../lib/store';
import { openDirectChat } from '../../lib/chatActions';
import {
  CATEGORIES,
  DAYS,
  ORDER_STATUS,
  PAYMENT_STATUS,
  centsToInput,
  hoursSummary,
  loadBusinessMe,
  money,
  orderItemsCount,
  parseMoney,
  saveBusinessProfile,
  variantText,
  type BusinessMe,
  type BusinessProfile,
  type DayKey,
  type Hours,
  type Order,
  type OrderStatus,
  type Product,
  type QuickReply,
  type Variant,
} from '../../lib/business';
import type { PublicProfile } from '../../lib/types';
import { Avatar, EmptyState, Modal, Spinner, Toggle, confirmDialog } from '../../components/ui';
import { PeoplePicker } from '../chats/NewChat';
import { ColumnChart, StatTile, fmtNumber } from '../admin/charts';
import { CatalogModal } from './Catalog';

type Role = 'owner' | 'manager' | 'agent';

const TABS: { path: string; label: string; roles: Role[] }[] = [
  { path: '', label: 'Profil', roles: ['owner'] },
  { path: 'orders', label: 'Bestellungen', roles: ['owner', 'manager', 'agent'] },
  { path: 'catalog', label: 'Katalog', roles: ['owner', 'manager'] },
  { path: 'customers', label: 'Kunden', roles: ['owner', 'manager', 'agent'] },
  { path: 'messages', label: 'Automatische Nachrichten', roles: ['owner'] },
  { path: 'team', label: 'Team', roles: ['owner'] },
  { path: 'stats', label: 'Statistik', roles: ['owner', 'manager'] },
  { path: 'verify', label: 'Verifizierung', roles: ['owner'] },
  { path: 'my-orders', label: 'Meine Einkäufe', roles: ['owner', 'manager', 'agent'] },
];

export default function BusinessApp() {
  const nav = useNavigate();
  const [state, setState] = useState<BusinessMe | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    try {
      setState(await loadBusinessMe());
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);

  const role: Role | null = state?.profile ? 'owner' : (state?.staffOf[0]?.role ?? null);
  const businessId = state?.profile?.userId ?? state?.staffOf[0]?.businessId ?? null;
  const name = state?.profile?.name ?? state?.staffOf[0]?.name ?? 'Verda Business';

  const header = (
    <div className="pane-header">
      <button className="icon-btn back-btn" onClick={() => nav('/settings')} aria-label="Zurück">
        <ArrowLeft size={20} />
      </button>
      <h2 className="ellipsis">
        {role ? name : 'Verda Business'} {state?.profile?.verified && <BadgeCheck size={16} color="var(--brand)" style={{ verticalAlign: -2 }} />}
      </h2>
      {role && role !== 'owner' && <span className="chip">{role === 'manager' ? 'Manager:in' : 'Mitarbeiter:in'}</span>}
    </div>
  );

  if (error && !state)
    return (
      <div className="settings-main">
        {header}
        <div className="pad">
          <div className="notice error">{error}</div>
          <button className="btn secondary" style={{ marginTop: 12 }} onClick={() => void reload()}>
            Erneut versuchen
          </button>
        </div>
      </div>
    );
  if (!state)
    return (
      <div className="center" style={{ height: '100%' }}>
        <Spinner />
      </div>
    );

  if (!role)
    return (
      <div className="settings-main">
        {header}
        <div className="pane-body scroll">
          <Routes>
            <Route path="my-orders" element={<MyOrders />} />
            <Route path="*" element={<Onboarding onCreated={reload} />} />
          </Routes>
        </div>
      </div>
    );

  return (
    <div className="settings-main business">
      {header}
      <nav className="admin-tabs" aria-label="Business-Bereiche">
        {TABS.filter((t) => t.roles.includes(role)).map((t) => (
          <NavLink key={t.path} to={`/business${t.path ? `/${t.path}` : ''}`} end={!t.path} className={({ isActive }) => (isActive ? 'on' : '')}>
            {t.label}
          </NavLink>
        ))}
      </nav>
      <div className="pane-body scroll admin-body">
        <Routes>
          <Route index element={role === 'owner' ? <ProfileTab profile={state.profile!} onSaved={(p) => setState({ ...state, profile: p })} onDeleted={reload} /> : <Navigate to="orders" replace />} />
          <Route path="orders" element={<OrdersTab />} />
          <Route path="catalog" element={role !== 'agent' ? <CatalogTab businessId={businessId!} /> : <Navigate to="/business/orders" replace />} />
          <Route path="customers" element={<CustomersTab canManageLabels={role !== 'agent'} />} />
          <Route path="messages" element={role === 'owner' ? <AutoTab profile={state.profile!} onSaved={(p) => setState({ ...state, profile: p })} /> : <Navigate to="/business/orders" replace />} />
          <Route path="team" element={role === 'owner' ? <TeamTab /> : <Navigate to="/business/orders" replace />} />
          <Route path="stats" element={role !== 'agent' ? <StatsTab /> : <Navigate to="/business/orders" replace />} />
          <Route path="verify" element={role === 'owner' ? <VerifyTab profile={state.profile!} /> : <Navigate to="/business/orders" replace />} />
          <Route path="my-orders" element={<MyOrders />} />
          <Route path="*" element={<Navigate to="/business" replace />} />
        </Routes>
      </div>
    </div>
  );
}

/* ───────────── shared bits ───────────── */

function Card({ title, children, actions }: { title?: ReactNode; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="biz-card">
      {(title || actions) && (
        <div className="biz-card-head">
          {title && <h3>{title}</h3>}
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="tiny muted">{hint}</span>}
    </label>
  );
}

const normUrl = (u: string) => {
  const t = u.trim();
  if (!t) return '';
  return /^https?:\/\//i.test(t) ? t : `https://${t}`;
};
const validUrl = (u: string) => {
  try {
    const x = new URL(u);
    return x.protocol === 'https:' || x.protocol === 'http:';
  } catch {
    return false;
  }
};

const emptyProfile = (userId: string): BusinessProfile => ({
  userId,
  name: '',
  category: '',
  description: '',
  address: '',
  latitude: null,
  longitude: null,
  hours: { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Berlin' },
  website: null,
  email: null,
  verified: false,
  greeting: { enabled: false, text: '' },
  away: { enabled: false, text: '', mode: 'outside_hours' },
  quickReplies: [],
  payments: { enabled: false, link: null, instructions: '' },
});

/* ───────────── onboarding ───────────── */

function Onboarding({ onCreated }: { onCreated: () => void }) {
  const nav = useNavigate();
  const myId = useApp((s) => s.userId)!;
  const [creating, setCreating] = useState(false);
  if (creating)
    return (
      <div className="biz-page">
        <ProfileForm
          initial={emptyProfile(myId)}
          submitLabel="Business-Profil erstellen"
          onSaved={() => {
            toast('Business-Profil erstellt', 'success');
            onCreated();
          }}
          onCancel={() => setCreating(false)}
        />
      </div>
    );
  return (
    <div className="biz-page">
      <div className="biz-hero">
        <Store size={44} />
        <h3>Verda Business</h3>
        <p className="muted">Zeige Kundinnen und Kunden dein Unternehmensprofil, Öffnungszeiten und deinen Produktkatalog. Nimm Bestellungen im Chat an, antworte schneller mit Schnellantworten und automatischen Nachrichten und behalte deine Kundschaft mit Labels und Notizen im Blick.</p>
        <ul className="biz-points">
          <li>Chats mit Kundinnen und Kunden bleiben Ende-zu-Ende-verschlüsselt.</li>
          <li>Begrüßungs- und Abwesenheitsnachrichten sendet der Server in deinem Namen – nur mit dem Text, den du festlegst, und als automatische Nachricht gekennzeichnet.</li>
          <li>Bestellungen, Katalog und Statistiken werden auf dem Server gespeichert.</li>
        </ul>
        <button className="btn" onClick={() => setCreating(true)}>
          <Store size={18} /> Business-Profil einrichten
        </button>
        <button className="btn ghost" onClick={() => nav('/business/my-orders')}>
          <ShoppingBag size={18} /> Meine Einkäufe ansehen
        </button>
      </div>
    </div>
  );
}

/* ───────────── profile ───────────── */

function ProfileTab({ profile, onSaved, onDeleted }: { profile: BusinessProfile; onSaved: (p: BusinessProfile) => void; onDeleted: () => void }) {
  const [preview, setPreview] = useState(false);
  const remove = async () => {
    const ok = await confirmDialog(
      'Business-Modus beenden?',
      'Dein Unternehmensprofil, der Katalog, Bestellungen, Kundendaten, Labels und Statistiken werden gelöscht. Deine Chats bleiben erhalten.',
      { confirmLabel: 'Endgültig löschen', danger: true },
    );
    if (!ok) return;
    try {
      await api('/business/me', { method: 'DELETE' });
      const me = useApp.getState().me;
      if (me) useApp.getState().set({ me: { ...me, isBusiness: false } });
      toast('Business-Modus beendet');
      onDeleted();
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  return (
    <div className="biz-page">
      <div className="biz-summary">
        <div className="grow">
          <div style={{ fontWeight: 700, fontSize: 18 }}>
            {profile.name} {profile.verified && <BadgeCheck size={16} color="var(--brand)" style={{ verticalAlign: -2 }} />}
          </div>
          <div className="small muted">{[profile.category, hoursSummary(profile.hours)].filter(Boolean).join(' · ')}</div>
        </div>
        <button className="btn secondary small" onClick={() => setPreview(true)}>
          <Eye size={16} /> Katalog-Vorschau
        </button>
      </div>
      <ProfileForm initial={profile} submitLabel="Speichern" onSaved={(p) => (onSaved(p), toast('Gespeichert', 'success'))} />
      <Card title="Business-Modus">
        <p className="small muted" style={{ marginTop: 0 }}>
          Beendet den Business-Modus und löscht alle Unternehmensdaten auf dem Server. Dein persönliches Konto und deine Chats bleiben bestehen.
        </p>
        <button className="btn danger small" onClick={() => void remove()}>
          <Trash2 size={16} /> Business-Modus beenden
        </button>
      </Card>
      {preview && <CatalogModal businessId={profile.userId} onClose={() => setPreview(false)} />}
    </div>
  );
}

function ProfileForm({ initial, submitLabel, onSaved, onCancel }: { initial: BusinessProfile; submitLabel: string; onSaved: (p: BusinessProfile) => void; onCancel?: () => void }) {
  const [p, setP] = useState<BusinessProfile>(initial);
  const [busy, setBusy] = useState(false);
  useEffect(() => setP(initial), [initial]);
  const set = (patch: Partial<BusinessProfile>) => setP((x) => ({ ...x, ...patch }));
  const website = p.website ? normUrl(p.website) : '';
  const payLink = p.payments.link ? normUrl(p.payments.link) : '';
  const errors: string[] = [];
  if (!p.name.trim()) errors.push('Name fehlt');
  if (website && !validUrl(website)) errors.push('Website ist keine gültige Adresse');
  if (p.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email.trim())) errors.push('E-Mail-Adresse ist ungültig');
  if (payLink && (!validUrl(payLink) || !payLink.startsWith('https://'))) errors.push('Zahlungslink muss mit https:// beginnen');
  for (const [k, label] of DAYS) for (const [a, b] of p.hours[k] ?? []) if (!a || !b || a >= b) errors.push(`Öffnungszeit am ${label} ist ungültig`);

  const save = async () => {
    if (errors.length) return toast(errors[0], 'error');
    setBusy(true);
    try {
      const saved = await saveBusinessProfile({ ...p, website: website || null, email: p.email?.trim() || null, payments: { ...p.payments, link: payLink || null } });
      onSaved(saved);
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Card title="Unternehmensprofil">
        <Field label="Name des Unternehmens *">
          <input className="input" maxLength={100} value={p.name} onChange={(e) => set({ name: e.target.value })} placeholder="z. B. Bäckerei Sonnenschein" />
        </Field>
        <Field label="Kategorie">
          <select className="select" value={CATEGORIES.includes(p.category) || !p.category ? p.category : '__custom'} onChange={(e) => set({ category: e.target.value === '__custom' ? ' ' : e.target.value })}>
            <option value="">Bitte wählen</option>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
            <option value="__custom">Eigene Kategorie …</option>
          </select>
          {p.category && !CATEGORIES.includes(p.category) && (
            <input className="input" style={{ marginTop: 6 }} maxLength={60} value={p.category.trimStart()} onChange={(e) => set({ category: e.target.value })} placeholder="Eigene Kategorie" />
          )}
        </Field>
        <Field label="Beschreibung" hint={`${1000 - p.description.length} Zeichen übrig`}>
          <textarea className="textarea" maxLength={1000} value={p.description} onChange={(e) => set({ description: e.target.value })} placeholder="Was bietest du an?" />
        </Field>
        <Field label="Adresse">
          <input className="input" maxLength={300} value={p.address} onChange={(e) => set({ address: e.target.value })} placeholder="Straße, PLZ Ort" />
        </Field>
        <div className="form-2">
          <Field label="Website">
            <input className="input" inputMode="url" maxLength={300} value={p.website ?? ''} onChange={(e) => set({ website: e.target.value })} placeholder="www.beispiel.de" />
          </Field>
          <Field label="E-Mail">
            <input className="input" type="email" maxLength={200} value={p.email ?? ''} onChange={(e) => set({ email: e.target.value })} placeholder="kontakt@beispiel.de" />
          </Field>
        </div>
      </Card>
      <Card title="Öffnungszeiten">
        <HoursEditor hours={p.hours} onChange={(hours) => set({ hours })} />
      </Card>
      <Card title="Bezahlung">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <span>Zahlungsinformationen bei Bestellungen anzeigen</span>
          <Toggle on={p.payments.enabled} onChange={(v) => set({ payments: { ...p.payments, enabled: v } })} label="Zahlungsinformationen anzeigen" />
        </div>
        {p.payments.enabled && (
          <>
            <Field label="Zahlungslink (optional)" hint="Z. B. dein Link von PayPal, Stripe Payment Links oder deiner Bank. Kunden sehen ihn nach der Bestellung.">
              <input className="input" inputMode="url" maxLength={500} value={p.payments.link ?? ''} onChange={(e) => set({ payments: { ...p.payments, link: e.target.value } })} placeholder="https://…" />
            </Field>
            <Field label="Zahlungshinweise" hint="Z. B. Bankverbindung, Barzahlung bei Abholung, Zahlungsfrist.">
              <textarea className="textarea" maxLength={1000} value={p.payments.instructions} onChange={(e) => set({ payments: { ...p.payments, instructions: e.target.value } })} />
            </Field>
          </>
        )}
        <p className="tiny muted" style={{ marginBottom: 0 }}>
          Verda wickelt keine Zahlungen ab: Das Geld geht direkt an dich. Den Zahlungseingang bestätigst du in der Bestellung („Bezahlt“) – die Kundin bzw. der Kunde wird im Chat informiert.
        </p>
      </Card>
      <div className="row" style={{ justifyContent: 'flex-end', gap: 8, padding: '0 4px 20px' }}>
        {onCancel && (
          <button className="btn secondary" onClick={onCancel}>
            Abbrechen
          </button>
        )}
        <button className="btn" disabled={busy} onClick={() => void save()}>
          {busy && <Spinner size={16} />} {submitLabel}
        </button>
      </div>
    </>
  );
}

function timezones(): string[] {
  try {
    return (Intl as any).supportedValuesOf('timeZone') as string[];
  } catch {
    return ['Europe/Berlin', 'Europe/Vienna', 'Europe/Zurich', 'Europe/London', 'Europe/Paris', 'Europe/Istanbul', 'America/New_York', 'Asia/Dubai', 'UTC'];
  }
}

function HoursEditor({ hours, onChange }: { hours: Hours; onChange: (h: Hours) => void }) {
  const tz = hours.timezone || 'Europe/Berlin';
  const zones = useMemo(timezones, []);
  const setDay = (k: DayKey, slots: [string, string][]) => {
    const next: Hours = { ...hours };
    if (slots.length) next[k] = slots;
    else delete next[k];
    onChange(next);
  };
  const copyToWeekdays = () => {
    const mon = hours.mon ?? [];
    onChange({ ...hours, tue: mon, wed: mon, thu: mon, fri: mon });
  };
  return (
    <div className="col" style={{ gap: 8 }}>
      {DAYS.map(([k, label]) => {
        const slots = hours[k] ?? [];
        return (
          <div key={k} className="hours-row">
            <label className="row" style={{ gap: 8, width: 130, flex: 'none' }}>
              <input type="checkbox" checked={slots.length > 0} onChange={(e) => setDay(k, e.target.checked ? [['09:00', '18:00']] : [])} />
              {label}
            </label>
            <div className="col grow" style={{ gap: 6 }}>
              {!slots.length && <span className="small muted">Geschlossen</span>}
              {slots.map(([a, b], i) => (
                <div key={i} className="row" style={{ gap: 6 }}>
                  <input className="input time" type="time" value={a} aria-label={`${label} von`} onChange={(e) => setDay(k, slots.map((s, j) => (j === i ? [e.target.value, s[1]] : s)) as [string, string][])} />
                  <span>–</span>
                  <input className="input time" type="time" value={b} aria-label={`${label} bis`} onChange={(e) => setDay(k, slots.map((s, j) => (j === i ? [s[0], e.target.value] : s)) as [string, string][])} />
                  {i > 0 ? (
                    <button className="icon-btn" onClick={() => setDay(k, slots.filter((_, j) => j !== i))} aria-label="Zeitraum entfernen">
                      <X size={16} />
                    </button>
                  ) : (
                    slots.length < 3 && (
                      <button className="icon-btn" onClick={() => setDay(k, [...slots, ['14:00', '18:00']])} aria-label="Zeitraum hinzufügen" title="Mittagspause: zweiten Zeitraum hinzufügen">
                        <Plus size={16} />
                      </button>
                    )
                  )}
                </div>
              ))}
            </div>
          </div>
        );
      })}
      <div className="row wrap" style={{ justifyContent: 'space-between' }}>
        <button className="link-btn small" onClick={copyToWeekdays} disabled={!hours.mon?.length}>
          Montag auf Di–Fr übertragen
        </button>
        <label className="row small" style={{ gap: 6 }}>
          Zeitzone
          <select className="select small-select" value={tz} onChange={(e) => onChange({ ...hours, timezone: e.target.value })}>
            {(zones.includes(tz) ? zones : [tz, ...zones]).map((z) => (
              <option key={z} value={z}>
                {z}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="tiny muted" style={{ margin: 0 }}>
        Ohne Öffnungszeiten gilt dein Unternehmen als durchgehend geöffnet.
      </p>
    </div>
  );
}

/* ───────────── catalog ───────────── */

const CURRENCIES = ['EUR', 'CHF', 'USD', 'GBP', 'PLN', 'CZK', 'SEK', 'DKK', 'NOK', 'TRY'];

function CatalogTab({ businessId }: { businessId: string }) {
  const [list, setList] = useState<Product[] | null>(null);
  const [edit, setEdit] = useState<Product | 'new' | null>(null);
  const [preview, setPreview] = useState(false);
  const [q, setQ] = useState('');
  const load = useCallback(() => {
    api<Product[]>(`/business/${businessId}/catalog`)
      .then(setList)
      .catch((e) => toast(errorText(e), 'error'));
  }, [businessId]);
  useEffect(load, [load]);
  const save = async (p: Product, patch: Partial<Product>) => {
    try {
      await api(`/business/products/${p.id}`, { method: 'PUT', body: productBody({ ...p, ...patch }) });
      load();
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  const move = async (i: number, dir: -1 | 1) => {
    if (!list) return;
    const arr = [...list];
    const j = i + dir;
    if (j < 0 || j >= arr.length) return;
    [arr[i], arr[j]] = [arr[j], arr[i]];
    setList(arr);
    try {
      await Promise.all(arr.map((p, idx) => (p.position !== idx ? api(`/business/products/${p.id}`, { method: 'PUT', body: productBody({ ...p, position: idx }) }) : null)));
    } catch (e) {
      toast(errorText(e), 'error');
    }
    load();
  };
  const remove = async (p: Product) => {
    if (!(await confirmDialog(`„${p.name}“ löschen?`, undefined, { confirmLabel: 'Löschen', danger: true }))) return;
    try {
      await api(`/business/products/${p.id}`, { method: 'DELETE' });
      load();
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  const shown = (list ?? []).filter((p) => !q.trim() || `${p.name} ${p.sku ?? ''}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div className="biz-page">
      <div className="row wrap" style={{ gap: 8 }}>
        <div className="search grow" style={{ margin: 0 }}>
          <Search size={17} />
          <input placeholder="Produkte suchen" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Produkte suchen" />
        </div>
        <button className="btn secondary small" onClick={() => setPreview(true)}>
          <Eye size={16} /> Vorschau
        </button>
        <button className="btn small" onClick={() => setEdit('new')}>
          <Plus size={16} /> Produkt
        </button>
      </div>
      {!list && <Spinner />}
      {list && !list.length && (
        <EmptyState
          icon={<Package size={36} />}
          title="Noch keine Produkte"
          text="Lege Produkte oder Dienstleistungen mit Bildern, Preisen und Varianten an. Kunden sehen den Katalog in deinem Chat-Profil."
          action={
            <button className="btn" onClick={() => setEdit('new')}>
              <Plus size={16} /> Erstes Produkt anlegen
            </button>
          }
        />
      )}
      <div className="biz-list">
        {shown.map((p) => {
          const i = list!.indexOf(p);
          return (
            <div key={p.id} className={`biz-row${p.hidden ? ' dim' : ''}`}>
              <div className="product-img small">{p.images[0] ? <img src={absMedia(p.images[0])} alt="" /> : <Package size={20} />}</div>
              <div className="grow" style={{ minWidth: 0 }}>
                <div className="ellipsis" style={{ fontWeight: 600 }}>
                  {p.name}
                </div>
                <div className="tiny muted">
                  {money(p.priceCents, p.currency)}
                  {p.variants.length > 0 && ` · ${p.variants.length} Variante${p.variants.length > 1 ? 'n' : ''}`}
                  {p.sku && ` · ${p.sku}`}
                </div>
                <div className="row" style={{ gap: 4, marginTop: 2 }}>
                  {!p.available && <span className="tag warn">Nicht verfügbar</span>}
                  {p.hidden && <span className="tag">Ausgeblendet</span>}
                </div>
              </div>
              <div className="row" style={{ gap: 0 }}>
                {!q && (
                  <>
                    <button className="icon-btn" disabled={i === 0} onClick={() => void move(i, -1)} aria-label="Nach oben">
                      <ArrowUp size={17} />
                    </button>
                    <button className="icon-btn" disabled={i === list!.length - 1} onClick={() => void move(i, 1)} aria-label="Nach unten">
                      <ArrowDown size={17} />
                    </button>
                  </>
                )}
                <button className="icon-btn" onClick={() => void save(p, { hidden: !p.hidden })} aria-label={p.hidden ? 'Einblenden' : 'Ausblenden'} title={p.hidden ? 'Einblenden' : 'Ausblenden'}>
                  {p.hidden ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
                <button className="icon-btn" onClick={() => setEdit(p)} aria-label="Bearbeiten">
                  <Pencil size={17} />
                </button>
                <button className="icon-btn" onClick={() => void remove(p)} aria-label="Löschen">
                  <Trash2 size={17} />
                </button>
              </div>
            </div>
          );
        })}
      </div>
      {edit && (
        <ProductModal
          product={edit === 'new' ? null : edit}
          position={list?.length ?? 0}
          onClose={() => setEdit(null)}
          onSaved={() => {
            setEdit(null);
            load();
          }}
        />
      )}
      {preview && <CatalogModal businessId={businessId} onClose={() => setPreview(false)} />}
    </div>
  );
}

function productBody(p: Omit<Product, 'id' | 'businessId'> & { id?: string }) {
  return {
    name: p.name.trim(),
    description: p.description,
    priceCents: p.priceCents,
    currency: p.currency,
    images: p.images,
    variants: p.variants.map((v) => ({ name: v.name.trim(), options: v.options.filter((o) => o.label.trim()).map((o) => ({ label: o.label.trim(), priceDeltaCents: o.priceDeltaCents })) })).filter((v) => v.name && v.options.length),
    sku: p.sku?.trim() || undefined,
    url: p.url?.trim() || undefined,
    available: p.available,
    hidden: p.hidden,
    position: p.position,
  };
}

function ProductModal({ product, position, onClose, onSaved }: { product: Product | null; position: number; onClose: () => void; onSaved: () => void }) {
  const [p, setP] = useState<Omit<Product, 'id' | 'businessId'>>(
    product ?? { name: '', description: '', priceCents: 0, currency: 'EUR', images: [], variants: [], sku: null, url: null, available: true, hidden: false, position },
  );
  const [price, setPrice] = useState(product ? centsToInput(product.priceCents) : '');
  const [uploading, setUploading] = useState(0);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<typeof p>) => setP((x) => ({ ...x, ...patch }));
  const cents = parseMoney(price);
  const url = p.url ? normUrl(p.url) : '';

  const addImages = async (files: FileList | null) => {
    if (!files?.length) return;
    const list = [...files].slice(0, 10 - p.images.length);
    setUploading(list.length);
    for (const f of list) {
      try {
        const fd = new FormData();
        fd.append('file', f);
        const r = await upload<{ url: string }>('/media/public', fd);
        setP((x) => ({ ...x, images: [...x.images, r.url].slice(0, 10) }));
      } catch (e) {
        toast(errorText(e), 'error');
      } finally {
        setUploading((n) => n - 1);
      }
    }
  };
  const setVariant = (i: number, v: Variant | null) => set({ variants: v ? p.variants.map((x, j) => (j === i ? v : x)) : p.variants.filter((_, j) => j !== i) });

  const save = async () => {
    if (!p.name.trim()) return toast('Name fehlt', 'error');
    if (cents === null) return toast('Preis ist ungültig (z. B. 12,90)', 'error');
    if (url && !validUrl(url)) return toast('Link ist ungültig', 'error');
    setBusy(true);
    try {
      const body = productBody({ ...p, priceCents: cents, url: url || null });
      if (product) await api(`/business/products/${product.id}`, { method: 'PUT', body });
      else await api('/business/products', { body });
      toast('Produkt gespeichert', 'success');
      onSaved();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      wide
      title={product ? 'Produkt bearbeiten' : 'Neues Produkt'}
      onClose={onClose}
      footer={
        <>
          <button className="btn secondary" onClick={onClose}>
            Abbrechen
          </button>
          <button className="btn" disabled={busy || uploading > 0} onClick={() => void save()}>
            {busy && <Spinner size={16} />} Speichern
          </button>
        </>
      }
    >
      <div className="product-images">
        {p.images.map((u, i) => (
          <div key={u} className="product-img editable">
            <img src={absMedia(u)} alt="" />
            <button className="icon-btn" onClick={() => set({ images: p.images.filter((_, j) => j !== i) })} aria-label="Bild entfernen">
              <X size={14} />
            </button>
            {i === 0 && <span className="tag brand">Titelbild</span>}
          </div>
        ))}
        {p.images.length < 10 && (
          <label className="product-img add" aria-label="Bilder hinzufügen">
            {uploading ? <Spinner size={20} /> : <ImagePlus size={24} />}
            <input type="file" accept="image/*" multiple hidden onChange={(e) => (void addImages(e.target.files), (e.target.value = ''))} />
          </label>
        )}
      </div>
      <Field label="Name *">
        <input className="input" autoFocus maxLength={120} value={p.name} onChange={(e) => set({ name: e.target.value })} />
      </Field>
      <div className="form-2">
        <Field label="Preis *" hint={cents !== null ? money(cents, p.currency) : 'z. B. 12,90'}>
          <input className="input" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="0,00" />
        </Field>
        <Field label="Währung">
          <select className="select" value={p.currency} onChange={(e) => set({ currency: e.target.value })}>
            {CURRENCIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </Field>
      </div>
      <Field label="Beschreibung">
        <textarea className="textarea" maxLength={2000} value={p.description} onChange={(e) => set({ description: e.target.value })} />
      </Field>
      <div className="form-2">
        <Field label="Artikelnummer (optional)">
          <input className="input" maxLength={60} value={p.sku ?? ''} onChange={(e) => set({ sku: e.target.value })} />
        </Field>
        <Field label="Link zur Website (optional)">
          <input className="input" inputMode="url" value={p.url ?? ''} onChange={(e) => set({ url: e.target.value })} placeholder="https://…" />
        </Field>
      </div>
      <div className="biz-card-head" style={{ padding: '6px 0' }}>
        <h3 style={{ fontSize: 15 }}>Varianten</h3>
        {p.variants.length < 5 && (
          <button className="link-btn small" onClick={() => set({ variants: [...p.variants, { name: '', options: [{ label: '', priceDeltaCents: 0 }] }] })}>
            <Plus size={14} /> Variante (z. B. Größe)
          </button>
        )}
      </div>
      {p.variants.map((v, i) => (
        <VariantEditor key={i} v={v} currency={p.currency} onChange={(nv) => setVariant(i, nv)} />
      ))}
      <div className="row" style={{ justifyContent: 'space-between', marginTop: 10 }}>
        <span>Verfügbar</span>
        <Toggle on={p.available} onChange={(v) => set({ available: v })} label="Verfügbar" />
      </div>
      <div className="row" style={{ justifyContent: 'space-between', marginTop: 10 }}>
        <span>
          Ausblenden <span className="tiny muted">(nur für dich und dein Team sichtbar)</span>
        </span>
        <Toggle on={p.hidden} onChange={(v) => set({ hidden: v })} label="Ausblenden" />
      </div>
    </Modal>
  );
}

function VariantEditor({ v, currency, onChange }: { v: Variant; currency: string; onChange: (v: Variant | null) => void }) {
  const [deltas, setDeltas] = useState(() => v.options.map((o) => (o.priceDeltaCents ? centsToInput(o.priceDeltaCents) : '')));
  const setOpt = (i: number, patch: Partial<Variant['options'][number]>) => onChange({ ...v, options: v.options.map((o, j) => (j === i ? { ...o, ...patch } : o)) });
  return (
    <div className="variant-box">
      <div className="row" style={{ gap: 6 }}>
        <input className="input" maxLength={40} placeholder="Name der Variante, z. B. Größe" value={v.name} onChange={(e) => onChange({ ...v, name: e.target.value })} />
        <button className="icon-btn" onClick={() => onChange(null)} aria-label="Variante entfernen">
          <Trash2 size={16} />
        </button>
      </div>
      {v.options.map((o, i) => (
        <div key={i} className="row" style={{ gap: 6, marginTop: 6 }}>
          <input className="input" maxLength={40} placeholder="Option, z. B. M" value={o.label} onChange={(e) => setOpt(i, { label: e.target.value })} />
          <input
            className="input"
            style={{ width: 130, flex: 'none' }}
            inputMode="decimal"
            placeholder={`± Preis (${currency})`}
            value={deltas[i] ?? ''}
            onChange={(e) => {
              const val = e.target.value;
              setDeltas((d) => d.map((x, j) => (j === i ? val : x)).concat(i >= d.length ? [val] : []));
              const neg = val.trim().startsWith('-');
              const c = parseMoney(val.replace('-', '').replace('+', ''));
              setOpt(i, { priceDeltaCents: c === null ? 0 : neg ? -c : c });
            }}
          />
          <button className="icon-btn" disabled={v.options.length === 1} onClick={() => (onChange({ ...v, options: v.options.filter((_, j) => j !== i) }), setDeltas((d) => d.filter((_, j) => j !== i)))} aria-label="Option entfernen">
            <X size={16} />
          </button>
        </div>
      ))}
      {v.options.length < 30 && (
        <button className="link-btn small" style={{ marginTop: 6 }} onClick={() => (onChange({ ...v, options: [...v.options, { label: '', priceDeltaCents: 0 }] }), setDeltas((d) => [...d, '']))}>
          <Plus size={14} /> Option
        </button>
      )}
    </div>
  );
}

/* ───────────── orders ───────────── */

const OPEN: OrderStatus[] = ['pending', 'accepted', 'preparing'];
const ORDER_FILTERS: { key: string; label: string; test: (o: Order) => boolean }[] = [
  { key: 'open', label: 'Offen', test: (o) => OPEN.includes(o.status) },
  { key: 'shipped', label: 'Versandt', test: (o) => o.status === 'shipped' },
  { key: 'completed', label: 'Abgeschlossen', test: (o) => o.status === 'completed' },
  { key: 'cancelled', label: 'Storniert', test: (o) => o.status === 'cancelled' },
  { key: 'unpaid', label: 'Unbezahlt', test: (o) => o.paymentStatus !== 'paid' && o.paymentStatus !== 'refunded' && o.status !== 'cancelled' },
  { key: 'all', label: 'Alle', test: () => true },
];

function OrdersTab() {
  const nav = useNavigate();
  const [list, setList] = useState<Order[] | null>(null);
  const [filter, setFilter] = useState('open');
  const [q, setQ] = useState('');
  const load = useCallback(() => {
    api<Order[]>('/business/orders')
      .then(setList)
      .catch((e) => toast(errorText(e), 'error'));
  }, []);
  useEffect(() => {
    load();
    return on('ws:order:update', load);
  }, [load]);
  const update = async (o: Order, patch: { status?: OrderStatus; paymentStatus?: Order['paymentStatus'] }) => {
    if (patch.status === 'cancelled' && !(await confirmDialog(`Bestellung #${o.number} stornieren?`, 'Die Kundin bzw. der Kunde wird im Chat benachrichtigt.', { confirmLabel: 'Stornieren', danger: true }))) return;
    setList((l) => l?.map((x) => (x.id === o.id ? { ...x, ...patch } : x)) ?? null);
    try {
      await api(`/business/orders/${o.id}`, { method: 'PATCH', body: patch });
    } catch (e) {
      toast(errorText(e), 'error');
      load();
    }
  };
  const chat = async (o: Order) => {
    if (!o.customerId) return;
    const id = await openDirectChat(o.customerId);
    if (id) nav(`/chats/${id}`);
  };
  const f = ORDER_FILTERS.find((x) => x.key === filter)!;
  const term = q.trim().toLowerCase();
  const shown = (list ?? []).filter((o) => f.test(o) && (!term || `#${o.number} ${profileName(o.customer ?? null)} ${o.items.map((i) => i.name).join(' ')}`.toLowerCase().includes(term)));
  return (
    <div className="biz-page">
      <div className="chips" style={{ padding: 0 }}>
        {ORDER_FILTERS.map((x) => (
          <button key={x.key} className={`chip${filter === x.key ? ' active' : ''}`} onClick={() => setFilter(x.key)}>
            {x.label}
            {list && x.key !== 'all' && <span className="tiny">{list.filter(x.test).length}</span>}
          </button>
        ))}
      </div>
      <div className="search" style={{ margin: 0 }}>
        <Search size={17} />
        <input placeholder="Bestellnummer, Kunde oder Produkt" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Bestellungen durchsuchen" />
      </div>
      {!list && <Spinner />}
      {list && !shown.length && <EmptyState icon={<ShoppingBag size={36} />} title="Keine Bestellungen" text={list.length ? 'Keine Bestellung passt zu diesem Filter.' : 'Sobald Kunden über deinen Katalog bestellen, erscheinen die Bestellungen hier.'} />}
      <div className="biz-list">
        {shown.map((o) => (
          <div key={o.id} className="order-admin">
            <div className="row" style={{ gap: 10 }}>
              <Avatar name={profileName(o.customer ?? null)} url={o.customer?.avatarThumbUrl} id={o.customerId ?? o.id} size={40} />
              <div className="grow" style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600 }}>
                  #{o.number} · {profileName(o.customer ?? null, 'Gelöschtes Konto')}
                </div>
                <div className="tiny muted">
                  {listTime(o.createdAt)} · {orderItemsCount(o.items)} Artikel · <b>{money(o.totalCents, o.currency)}</b>
                </div>
              </div>
              <span className={`status-pill ${ORDER_STATUS[o.status].tone}`}>{ORDER_STATUS[o.status].label}</span>
            </div>
            <ul className="order-items">
              {o.items.map((i, k) => (
                <li key={k}>
                  <span>
                    {i.qty}× {i.name}
                    {i.variant && <span className="muted"> ({variantText(i.variant)})</span>}
                  </span>
                  <span className="muted">{money(i.unitPriceCents * i.qty, o.currency)}</span>
                </li>
              ))}
            </ul>
            {o.note && <div className="order-note">„{o.note}“</div>}
            <div className="row wrap" style={{ gap: 8 }}>
              <select className="select small-select" value={o.status} onChange={(e) => void update(o, { status: e.target.value as OrderStatus })} aria-label="Bestellstatus">
                {(Object.keys(ORDER_STATUS) as OrderStatus[]).map((s) => (
                  <option key={s} value={s}>
                    {ORDER_STATUS[s].label}
                  </option>
                ))}
              </select>
              <select className="select small-select" value={o.paymentStatus} onChange={(e) => void update(o, { paymentStatus: e.target.value as Order['paymentStatus'] })} aria-label="Zahlungsstatus">
                {(Object.keys(PAYMENT_STATUS) as Order['paymentStatus'][]).map((s) => (
                  <option key={s} value={s}>
                    {PAYMENT_STATUS[s]}
                  </option>
                ))}
              </select>
              <span className="grow" />
              {o.customerId && (
                <button className="btn secondary small" onClick={() => void chat(o)}>
                  <MessageCircle size={16} /> Chat
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ───────────── customers ───────────── */

interface Customer {
  userId: string;
  note: string;
  firstContactAt: string;
  lastContactAt: string;
  labels: string[];
  orders: number;
  profile?: PublicProfile;
}
interface Label {
  id: string;
  name: string;
  color: string;
}
const LABEL_COLORS = ['#25a36f', '#2563eb', '#d97706', '#db2777', '#7c3aed', '#dc2626', '#0891b2', '#65a30d', '#6b7280'];

function CustomersTab({ canManageLabels }: { canManageLabels: boolean }) {
  const nav = useNavigate();
  const [list, setList] = useState<Customer[] | null>(null);
  const [labels, setLabels] = useState<Label[]>([]);
  const [filter, setFilter] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState<Customer | null>(null);
  const [manage, setManage] = useState(false);
  const load = useCallback(() => {
    Promise.all([api<Customer[]>('/business/customers'), api<Label[]>('/business/labels')])
      .then(([c, l]) => {
        setList(c);
        setLabels(l);
        useChats.getState().setProfiles(c.filter((x) => x.profile).map((x) => x.profile!));
      })
      .catch((e) => toast(errorText(e), 'error'));
  }, []);
  useEffect(load, [load]);
  const byId = new Map(labels.map((l) => [l.id, l]));
  const term = q.trim().toLowerCase();
  const shown = (list ?? []).filter((c) => (!filter || c.labels.includes(filter)) && (!term || `${profileName(c.profile ?? null)} ${c.profile?.phone ?? ''} ${c.note}`.toLowerCase().includes(term)));
  const chat = async (c: Customer) => {
    const id = await openDirectChat(c.userId);
    if (id) nav(`/chats/${id}`);
  };
  return (
    <div className="biz-page">
      <div className="row wrap" style={{ gap: 8 }}>
        <div className="search grow" style={{ margin: 0 }}>
          <Search size={17} />
          <input placeholder="Kunden suchen" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Kunden suchen" />
        </div>
        {canManageLabels && (
          <button className="btn secondary small" onClick={() => setManage(true)}>
            <Tag size={16} /> Labels
          </button>
        )}
      </div>
      {labels.length > 0 && (
        <div className="chips" style={{ padding: 0 }}>
          <button className={`chip${!filter ? ' active' : ''}`} onClick={() => setFilter(null)}>
            Alle
          </button>
          {labels.map((l) => (
            <button key={l.id} className={`chip${filter === l.id ? ' active' : ''}`} onClick={() => setFilter(filter === l.id ? null : l.id)}>
              <span className="label-dot" style={{ background: l.color }} /> {l.name}
            </button>
          ))}
        </div>
      )}
      {!list && <Spinner />}
      {list && !shown.length && <EmptyState icon={<Users size={36} />} title="Keine Kunden" text={list.length ? 'Niemand passt zu diesem Filter.' : 'Wer dir schreibt oder bestellt, erscheint hier automatisch.'} />}
      <div className="biz-list">
        {shown.map((c) => (
          <div key={c.userId} className="biz-row" role="button" tabIndex={0} onClick={() => setEdit(c)} onKeyDown={(e) => e.key === 'Enter' && setEdit(c)}>
            <Avatar name={profileName(c.profile ?? null)} url={c.profile?.avatarThumbUrl} id={c.userId} size={42} />
            <div className="grow" style={{ minWidth: 0 }}>
              <div className="ellipsis" style={{ fontWeight: 600 }}>
                {profileName(c.profile ?? null)}
              </div>
              <div className="tiny muted ellipsis">
                Zuletzt {listTime(c.lastContactAt)} · {c.orders} Bestellung{c.orders === 1 ? '' : 'en'}
                {c.note && ` · ${c.note}`}
              </div>
              {c.labels.length > 0 && (
                <div className="row wrap" style={{ gap: 4, marginTop: 3 }}>
                  {c.labels
                    .map((id) => byId.get(id))
                    .filter(Boolean)
                    .map((l) => (
                      <span key={l!.id} className="label-chip" style={{ background: `${l!.color}22`, color: l!.color }}>
                        {l!.name}
                      </span>
                    ))}
                </div>
              )}
            </div>
            <button className="icon-btn" onClick={(e) => (e.stopPropagation(), void chat(c))} aria-label="Chat öffnen">
              <MessageCircle size={18} />
            </button>
          </div>
        ))}
      </div>
      {edit && (
        <CustomerModal
          c={edit}
          labels={labels}
          onClose={() => setEdit(null)}
          onSaved={() => {
            setEdit(null);
            load();
          }}
        />
      )}
      {manage && <LabelsModal labels={labels} onClose={() => setManage(false)} onChanged={load} />}
    </div>
  );
}

function CustomerModal({ c, labels, onClose, onSaved }: { c: Customer; labels: Label[]; onClose: () => void; onSaved: () => void }) {
  const [note, setNote] = useState(c.note);
  const [sel, setSel] = useState<string[]>(c.labels);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await api(`/business/customers/${c.userId}`, { method: 'PATCH', body: { note, labels: sel } });
      onSaved();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={profileName(c.profile ?? null)}
      onClose={onClose}
      footer={
        <>
          <button className="btn secondary" onClick={onClose}>
            Abbrechen
          </button>
          <button className="btn" disabled={busy} onClick={() => void save()}>
            Speichern
          </button>
        </>
      }
    >
      <div className="small muted" style={{ marginBottom: 12 }}>
        Erster Kontakt {listTime(c.firstContactAt)} · zuletzt {listTime(c.lastContactAt)} · {c.orders} Bestellung{c.orders === 1 ? '' : 'en'}
        {c.profile?.phone && ` · ${c.profile.phone}`}
      </div>
      <Field label="Notiz (nur für dein Team sichtbar)">
        <textarea className="textarea" maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <div className="field-label" style={{ marginBottom: 6 }}>
        Labels
      </div>
      {!labels.length && <p className="small muted">Noch keine Labels angelegt.</p>}
      <div className="row wrap" style={{ gap: 6 }}>
        {labels.map((l) => {
          const on = sel.includes(l.id);
          return (
            <button key={l.id} className={`chip${on ? ' active' : ''}`} onClick={() => setSel(on ? sel.filter((x) => x !== l.id) : [...sel, l.id])} aria-pressed={on}>
              <span className="label-dot" style={{ background: l.color }} /> {l.name}
            </button>
          );
        })}
      </div>
    </Modal>
  );
}

function LabelsModal({ labels, onClose, onChanged }: { labels: Label[]; onClose: () => void; onChanged: () => void }) {
  const [name, setName] = useState('');
  const [color, setColor] = useState(LABEL_COLORS[0]);
  const add = async () => {
    if (!name.trim()) return;
    try {
      await api('/business/labels', { body: { name: name.trim(), color } });
      setName('');
      onChanged();
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  const remove = async (l: Label) => {
    if (!(await confirmDialog(`Label „${l.name}“ löschen?`, 'Es wird auch bei allen Kunden entfernt.', { confirmLabel: 'Löschen', danger: true }))) return;
    try {
      await api(`/business/labels/${l.id}`, { method: 'DELETE' });
      onChanged();
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  return (
    <Modal title="Labels" onClose={onClose}>
      {labels.map((l) => (
        <div key={l.id} className="row" style={{ padding: '6px 0' }}>
          <span className="label-dot big" style={{ background: l.color }} />
          <span className="grow">{l.name}</span>
          <button className="icon-btn" onClick={() => void remove(l)} aria-label="Löschen">
            <Trash2 size={16} />
          </button>
        </div>
      ))}
      <div className="row" style={{ marginTop: 12, gap: 6 }}>
        <input className="input" maxLength={30} placeholder="Neues Label, z. B. Stammkunde" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void add()} />
        <button className="btn small" disabled={!name.trim()} onClick={() => void add()}>
          <Plus size={16} />
        </button>
      </div>
      <div className="row wrap" style={{ gap: 6, marginTop: 10 }} role="radiogroup" aria-label="Farbe">
        {LABEL_COLORS.map((c) => (
          <button key={c} className={`color-dot${c === color ? ' on' : ''}`} style={{ background: c }} onClick={() => setColor(c)} role="radio" aria-checked={c === color} aria-label={c} />
        ))}
      </div>
    </Modal>
  );
}

/* ───────────── automatic messages & quick replies ───────────── */

function AutoTab({ profile, onSaved }: { profile: BusinessProfile; onSaved: (p: BusinessProfile) => void }) {
  const [greeting, setGreeting] = useState(profile.greeting);
  const [away, setAway] = useState(profile.away);
  const [replies, setReplies] = useState<QuickReply[]>(profile.quickReplies);
  const [edit, setEdit] = useState<{ i: number; r: QuickReply } | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty = JSON.stringify([greeting, away, replies]) !== JSON.stringify([profile.greeting, profile.away, profile.quickReplies]);
  const hasHours = DAYS.some(([k]) => profile.hours[k]?.length);
  const save = async () => {
    if (greeting.enabled && !greeting.text.trim()) return toast('Begrüßungstext fehlt', 'error');
    if (away.enabled && !away.text.trim()) return toast('Abwesenheitstext fehlt', 'error');
    setBusy(true);
    try {
      onSaved(await saveBusinessProfile({ ...profile, greeting, away, quickReplies: replies }));
      toast('Gespeichert', 'success');
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="biz-page">
      <div className="notice">
        <Zap size={18} style={{ flex: 'none' }} />
        <span>Automatische Nachrichten werden vom Server in deinem Namen gesendet und im Chat als „Automatische Nachricht“ gekennzeichnet. Sie enthalten nur den Text, den du hier festlegst.</span>
      </div>
      <Card title="Begrüßungsnachricht" actions={<Toggle on={greeting.enabled} onChange={(v) => setGreeting({ ...greeting, enabled: v })} label="Begrüßungsnachricht aktivieren" />}>
        <p className="small muted" style={{ marginTop: 0 }}>
          Wird gesendet, wenn dir jemand zum ersten Mal oder nach 14 Tagen Pause schreibt.
        </p>
        <textarea className="textarea" maxLength={1000} disabled={!greeting.enabled} value={greeting.text} onChange={(e) => setGreeting({ ...greeting, text: e.target.value })} placeholder="Hallo! Danke für deine Nachricht. Wie können wir helfen?" />
      </Card>
      <Card title="Abwesenheitsnachricht" actions={<Toggle on={away.enabled} onChange={(v) => setAway({ ...away, enabled: v })} label="Abwesenheitsnachricht aktivieren" />}>
        <div className="col" style={{ gap: 4, marginBottom: 8 }}>
          <label className="row small" style={{ gap: 8 }}>
            <input type="radio" name="away-mode" checked={away.mode === 'outside_hours'} disabled={!away.enabled} onChange={() => setAway({ ...away, mode: 'outside_hours' })} />
            Außerhalb der Öffnungszeiten {!hasHours && <span className="tag warn">keine Öffnungszeiten hinterlegt</span>}
          </label>
          <label className="row small" style={{ gap: 8 }}>
            <input type="radio" name="away-mode" checked={away.mode === 'always'} disabled={!away.enabled} onChange={() => setAway({ ...away, mode: 'always' })} />
            Immer (z. B. Urlaub)
          </label>
        </div>
        <textarea className="textarea" maxLength={1000} disabled={!away.enabled} value={away.text} onChange={(e) => setAway({ ...away, text: e.target.value })} placeholder="Wir sind gerade nicht erreichbar und melden uns schnellstmöglich." />
        <p className="tiny muted" style={{ marginBottom: 0 }}>
          Höchstens alle 6 Stunden pro Kunde.
        </p>
      </Card>
      <Card
        title="Schnellantworten"
        actions={
          replies.length < 50 && (
            <button className="btn secondary small" onClick={() => setEdit({ i: -1, r: { shortcut: '', text: '' } })}>
              <Plus size={15} /> Neu
            </button>
          )
        }
      >
        <p className="small muted" style={{ marginTop: 0 }}>
          Tippe im Chat <span className="kbd">/</span> und das Kürzel, um eine gespeicherte Antwort einzufügen. Schnellantworten werden wie normale Nachrichten Ende-zu-Ende-verschlüsselt gesendet.
        </p>
        {!replies.length && <p className="small muted">Noch keine Schnellantworten.</p>}
        {replies.map((r, i) => (
          <div key={r.shortcut + i} className="biz-row" role="button" tabIndex={0} onClick={() => setEdit({ i, r })} onKeyDown={(e) => e.key === 'Enter' && setEdit({ i, r })}>
            <span className="kbd">/{r.shortcut}</span>
            <span className="grow ellipsis small">{r.text}</span>
            <button className="icon-btn" onClick={(e) => (e.stopPropagation(), setReplies(replies.filter((_, j) => j !== i)))} aria-label="Löschen">
              <Trash2 size={16} />
            </button>
          </div>
        ))}
      </Card>
      <div className="row" style={{ justifyContent: 'flex-end', padding: '0 4px 20px' }}>
        <button className="btn" disabled={!dirty || busy} onClick={() => void save()}>
          {busy && <Spinner size={16} />} Speichern
        </button>
      </div>
      {edit && (
        <QuickReplyModal
          r={edit.r}
          taken={replies.filter((_, j) => j !== edit.i).map((x) => x.shortcut.toLowerCase())}
          onClose={() => setEdit(null)}
          onSave={(r) => {
            setReplies(edit.i < 0 ? [...replies, r] : replies.map((x, j) => (j === edit.i ? r : x)));
            setEdit(null);
          }}
        />
      )}
    </div>
  );
}

function QuickReplyModal({ r, taken, onClose, onSave }: { r: QuickReply; taken: string[]; onClose: () => void; onSave: (r: QuickReply) => void }) {
  const [shortcut, setShortcut] = useState(r.shortcut);
  const [text, setText] = useState(r.text);
  const valid = /^[a-z0-9_-]{1,25}$/i.test(shortcut);
  const dup = taken.includes(shortcut.toLowerCase());
  return (
    <Modal
      title="Schnellantwort"
      onClose={onClose}
      footer={
        <>
          <button className="btn secondary" onClick={onClose}>
            Abbrechen
          </button>
          <button className="btn" disabled={!valid || dup || !text.trim()} onClick={() => onSave({ shortcut, text: text.trim() })}>
            Übernehmen
          </button>
        </>
      }
    >
      <Field label="Kürzel" hint={dup ? 'Dieses Kürzel gibt es schon.' : 'Buchstaben, Ziffern, - und _ (max. 25 Zeichen)'}>
        <div className="row" style={{ gap: 4 }}>
          <span className="kbd">/</span>
          <input className="input" autoFocus maxLength={25} value={shortcut} onChange={(e) => setShortcut(e.target.value.replace(/[^a-z0-9_-]/gi, ''))} placeholder="danke" />
        </div>
      </Field>
      <Field label="Text">
        <textarea className="textarea" maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} placeholder="Vielen Dank für deine Bestellung! …" />
      </Field>
    </Modal>
  );
}

/* ───────────── team ───────────── */

interface Staff {
  userId: string;
  role: 'manager' | 'agent';
  createdAt: string;
  profile?: PublicProfile;
}

function TeamTab() {
  const [list, setList] = useState<Staff[] | null>(null);
  const [adding, setAdding] = useState(false);
  const load = useCallback(() => {
    api<Staff[]>('/business/staff')
      .then(setList)
      .catch((e) => toast(errorText(e), 'error'));
  }, []);
  useEffect(load, [load]);
  const setRole = async (userId: string, role: Staff['role']) => {
    try {
      await api('/business/staff', { body: { userId, role } });
      load();
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  const remove = async (s: Staff) => {
    if (!(await confirmDialog(`${profileName(s.profile ?? null)} aus dem Team entfernen?`, undefined, { confirmLabel: 'Entfernen', danger: true }))) return;
    try {
      await api(`/business/staff/${s.userId}`, { method: 'DELETE' });
      load();
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };
  return (
    <div className="biz-page">
      <div className="notice">
        <Users size={18} style={{ flex: 'none' }} />
        <span>
          <b>Manager:innen</b> verwalten Katalog, Bestellungen, Kunden und sehen Statistiken. <b>Mitarbeiter:innen</b> bearbeiten Bestellungen und Kunden. Chats mit Kunden sind Ende-zu-Ende-verschlüsselt und laufen über die Geräte des Business-Kontos – verknüpfe dafür bei Bedarf weitere Geräte (Einstellungen → Verknüpfte Geräte).
        </span>
      </div>
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        <button className="btn small" onClick={() => setAdding(true)}>
          <UserPlus size={16} /> Person hinzufügen
        </button>
      </div>
      {!list && <Spinner />}
      {list && !list.length && <EmptyState icon={<Users size={36} />} title="Noch kein Team" text="Füge Personen aus deinen Kontakten hinzu." />}
      <div className="biz-list">
        {list?.map((s) => (
          <div key={s.userId} className="biz-row">
            <Avatar name={profileName(s.profile ?? null)} url={s.profile?.avatarThumbUrl} id={s.userId} size={40} />
            <div className="grow" style={{ minWidth: 0 }}>
              <div className="ellipsis" style={{ fontWeight: 600 }}>
                {profileName(s.profile ?? null)}
              </div>
              <div className="tiny muted">Seit {listTime(s.createdAt)}</div>
            </div>
            <select className="select small-select" value={s.role} onChange={(e) => void setRole(s.userId, e.target.value as Staff['role'])} aria-label="Rolle">
              <option value="manager">Manager:in</option>
              <option value="agent">Mitarbeiter:in</option>
            </select>
            <button className="icon-btn" onClick={() => void remove(s)} aria-label="Entfernen">
              <Trash2 size={16} />
            </button>
          </div>
        ))}
      </div>
      {adding && <AddStaffModal exclude={list?.map((s) => s.userId) ?? []} onClose={() => setAdding(false)} onAdded={() => (setAdding(false), load())} />}
    </div>
  );
}

function AddStaffModal({ exclude, onClose, onAdded }: { exclude: string[]; onClose: () => void; onAdded: () => void }) {
  const myId = useApp((s) => s.userId)!;
  const [sel, setSel] = useState<string[]>([]);
  const [role, setRole] = useState<Staff['role']>('agent');
  const [busy, setBusy] = useState(false);
  const add = async () => {
    setBusy(true);
    try {
      for (const userId of sel) await api('/business/staff', { body: { userId, role } });
      toast('Team aktualisiert', 'success');
      onAdded();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Team erweitern"
      onClose={onClose}
      footer={
        <>
          <select className="select small-select" value={role} onChange={(e) => setRole(e.target.value as Staff['role'])} aria-label="Rolle">
            <option value="agent">Mitarbeiter:in</option>
            <option value="manager">Manager:in</option>
          </select>
          <button className="btn" disabled={!sel.length || busy} onClick={() => void add()}>
            Hinzufügen ({sel.length})
          </button>
        </>
      }
    >
      <PeoplePicker selected={sel} onChange={setSel} exclude={[myId, ...exclude]} />
    </Modal>
  );
}

/* ───────────── statistics ───────────── */

interface BizDay {
  day: string;
  messagesIn: number;
  messagesOut: number;
  catalogViews: number;
  orders: number;
  revenueCents: number;
}

function StatsTab() {
  const [data, setData] = useState<{ days: BizDay[]; customers: number } | null>(null);
  useEffect(() => {
    api<{ days: BizDay[]; customers: number }>('/business/stats')
      .then(setData)
      .catch((e) => toast(errorText(e), 'error'));
  }, []);
  const series = useMemo(() => {
    if (!data) return [];
    const map = new Map(data.days.map((d) => [new Date(d.day).toDateString(), d]));
    const out: (BizDay & { label: string })[] = [];
    for (let i = 29; i >= 0; i--) {
      const dt = new Date();
      dt.setHours(0, 0, 0, 0);
      dt.setDate(dt.getDate() - i);
      const d = map.get(dt.toDateString());
      out.push({
        day: dt.toISOString(),
        label: dt.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' }),
        messagesIn: d?.messagesIn ?? 0,
        messagesOut: d?.messagesOut ?? 0,
        catalogViews: d?.catalogViews ?? 0,
        orders: d?.orders ?? 0,
        revenueCents: Number(d?.revenueCents ?? 0),
      });
    }
    return out;
  }, [data]);
  if (!data) return <Spinner />;
  const sum = (k: keyof BizDay) => series.reduce((a, d) => a + Number(d[k] ?? 0), 0);
  const currencyFmt = (n: number) => money(n, 'EUR');
  return (
    <div className="biz-page">
      <div className="stat-grid">
        <StatTile label="Kunden gesamt" value={data.customers} />
        <StatTile label="Nachrichten erhalten" value={sum('messagesIn')} sub="letzte 30 Tage" />
        <StatTile label="Antworten gesendet" value={sum('messagesOut')} sub="letzte 30 Tage" />
        <StatTile label="Katalogaufrufe" value={sum('catalogViews')} sub="letzte 30 Tage" />
        <StatTile label="Bestellungen" value={sum('orders')} sub="letzte 30 Tage" />
        <StatTile label="Bestellwert" value={sum('revenueCents')} sub="letzte 30 Tage" format={currencyFmt} />
      </div>
      <div className="chart-grid">
        <ColumnChart title="Nachrichten erhalten" data={series.map((d) => ({ label: d.label, value: d.messagesIn }))} />
        <ColumnChart title="Antworten gesendet" data={series.map((d) => ({ label: d.label, value: d.messagesOut }))} />
        <ColumnChart title="Bestellungen" data={series.map((d) => ({ label: d.label, value: d.orders }))} />
        <ColumnChart title="Bestellwert" data={series.map((d) => ({ label: d.label, value: d.revenueCents }))} format={currencyFmt} />
        <ColumnChart title="Katalogaufrufe" data={series.map((d) => ({ label: d.label, value: d.catalogViews }))} format={fmtNumber} />
      </div>
      <p className="tiny muted">
        Gezählt werden nur Metadaten (Anzahl der Nachrichten, Aufrufe, Bestellungen). Nachrichteninhalte sind Ende-zu-Ende-verschlüsselt und fließen nicht in die Statistik ein. Bestellwert in der Katalogwährung (Summe ohne Umrechnung).
      </p>
    </div>
  );
}

/* ───────────── verification ───────────── */

function VerifyTab({ profile }: { profile: BusinessProfile }) {
  const sentKey = `verda.bizVerify.${profile.userId}`;
  const [sent, setSent] = useState<string | null>(() => localStorage.getItem(sentKey));
  const [legalName, setLegalName] = useState('');
  const [website, setWebsite] = useState(profile.website ?? '');
  const [email, setEmail] = useState(profile.email ?? '');
  const [evidence, setEvidence] = useState('');
  const [busy, setBusy] = useState(false);
  if (profile.verified)
    return (
      <div className="biz-page">
        <div className="biz-hero">
          <BadgeCheck size={44} color="var(--brand)" />
          <h3>Dein Unternehmen ist verifiziert</h3>
          <p className="muted">Kunden sehen das Verifizierungs-Abzeichen neben deinem Namen.</p>
        </div>
      </div>
    );
  const submit = async () => {
    const w = website ? normUrl(website) : '';
    if (legalName.trim().length < 2) return toast('Bitte den offiziellen Firmennamen angeben', 'error');
    if (w && !validUrl(w)) return toast('Website ist ungültig', 'error');
    setBusy(true);
    try {
      await api('/business/verification', { body: { legalName: legalName.trim(), website: w || undefined, contactEmail: email.trim() || undefined, evidence } });
      const at = new Date().toISOString();
      localStorage.setItem(sentKey, at);
      setSent(at);
      toast('Antrag gesendet', 'success');
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="biz-page">
      {sent && (
        <div className="notice">
          <ShieldCheck size={18} style={{ flex: 'none' }} /> Antrag eingereicht am {new Date(sent).toLocaleDateString('de-DE')}. Das Verda-Team prüft deine Angaben; du erhältst eine Benachrichtigung.
        </div>
      )}
      <Card title="Verifizierung beantragen">
        <p className="small muted" style={{ marginTop: 0 }}>
          Verifizierte Unternehmen erhalten ein Abzeichen. Das Verda-Team prüft, ob das Konto wirklich zu deinem Unternehmen gehört (z. B. über Impressum, Handelsregister oder eine E-Mail an die offizielle Domain).
        </p>
        <Field label="Offizieller Firmenname *">
          <input className="input" maxLength={200} value={legalName} onChange={(e) => setLegalName(e.target.value)} placeholder="z. B. Sonnenschein Backwaren GmbH" />
        </Field>
        <div className="form-2">
          <Field label="Website">
            <input className="input" inputMode="url" value={website} onChange={(e) => setWebsite(e.target.value)} />
          </Field>
          <Field label="Kontakt-E-Mail">
            <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
        </div>
        <Field label="Nachweise" hint="Z. B. Handelsregisternummer, Link zum Impressum, Umsatzsteuer-ID. Keine Ausweisdokumente hochladen.">
          <textarea className="textarea" maxLength={4000} value={evidence} onChange={(e) => setEvidence(e.target.value)} />
        </Field>
        <button className="btn" disabled={busy} onClick={() => void submit()}>
          {busy && <Spinner size={16} />} {sent ? 'Erneut einreichen' : 'Antrag senden'}
        </button>
      </Card>
    </div>
  );
}

/* ───────────── customer: my orders ───────────── */

function MyOrders() {
  const nav = useNavigate();
  const [list, setList] = useState<Order[] | null>(null);
  useEffect(() => {
    api<Order[]>('/orders')
      .then(setList)
      .catch((e) => toast(errorText(e), 'error'));
  }, []);
  const open = async (o: Order) => {
    const id = await openDirectChat(o.businessId);
    if (id) nav(`/chats/${id}`);
  };
  return (
    <div className="biz-page">
      <h3 style={{ margin: '4px 4px 0' }}>Meine Einkäufe</h3>
      {!list && <Spinner />}
      {list && !list.length && <EmptyState icon={<ShoppingBag size={36} />} title="Noch keine Bestellungen" text="Öffne das Profil eines Unternehmens im Chat und tippe auf „Katalog ansehen“, um zu bestellen." />}
      <div className="biz-list">
        {list?.map((o) => (
          <button key={o.id} className="biz-row" onClick={() => void open(o)}>
            <span className="order-ic">
              <ShoppingBag size={18} />
            </span>
            <div className="grow" style={{ minWidth: 0, textAlign: 'left' }}>
              <div className="ellipsis" style={{ fontWeight: 600 }}>
                {o.businessName} · #{o.number}
              </div>
              <div className="tiny muted ellipsis">
                {listTime(o.createdAt)} · {o.items.map((i) => `${i.qty}× ${i.name}`).join(', ')}
              </div>
            </div>
            <div className="col" style={{ gap: 2, alignItems: 'flex-end' }}>
              <b className="small">{money(o.totalCents, o.currency)}</b>
              <span className={`status-pill ${ORDER_STATUS[o.status].tone}`}>{ORDER_STATUS[o.status].label}</span>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}
