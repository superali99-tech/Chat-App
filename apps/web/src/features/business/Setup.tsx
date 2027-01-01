/**
 * Becoming a Verda Business: what it offers, a short setup (company, tax details, address) and the one-time setup
 * fee that activates the account: bought at once without a card, or paid by card. Until then (or an admin confirms it) the business is not visible.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { softly } from '../../lib/motion';
import {
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  BarChart3,
  Briefcase,
  Building2,
  Check,
  Clock,
  CreditCard,
  FileText,
  Landmark,
  Mail,
  MapPin,
  MessageSquareText,
  PauseCircle,
  Pencil,
  RefreshCw,
  ShieldCheck,
  ShoppingBag,
  Tag,
  Users,
} from 'lucide-react';
import { api, errorText } from '../../lib/api';
import { toast, useApp } from '../../lib/store';
import { Spinner, Toggle, confirmDialog } from '../../components/ui';
import { CATEGORIES, profileBody, type Billing, type BusinessFee, type BusinessProfile } from './types';

export const LEGAL_FORMS = ['Einzelunternehmen', 'Freiberufler/in', 'GbR', 'e.K.', 'OHG', 'KG', 'GmbH', 'UG (haftungsbeschränkt)', 'GmbH & Co. KG', 'AG', 'eG', 'Verein (e. V.)', 'Sonstige'];
/** legal forms with an entry in a register (Handelsregister, Genossenschafts- or Vereinsregister) */
const REGISTERED = new Set(['e.K.', 'OHG', 'KG', 'GmbH', 'UG (haftungsbeschränkt)', 'GmbH & Co. KG', 'AG', 'eG', 'Verein (e. V.)']);

export const COUNTRIES: [string, string][] = [
  ['DE', 'Deutschland'],
  ['AT', 'Österreich'],
  ['CH', 'Schweiz'],
  ['LU', 'Luxemburg'],
  ['NL', 'Niederlande'],
  ['BE', 'Belgien'],
  ['FR', 'Frankreich'],
  ['IT', 'Italien'],
  ['ES', 'Spanien'],
  ['PL', 'Polen'],
  ['CZ', 'Tschechien'],
  ['DK', 'Dänemark'],
  ['TR', 'Türkei'],
  ['GB', 'Vereinigtes Königreich'],
  ['US', 'USA'],
];

export const emptyBilling = (name = ''): Billing => ({
  legalName: '',
  legalForm: 'Einzelunternehmen',
  representative: name,
  street: '',
  zip: '',
  city: '',
  country: 'DE',
  taxNumber: '',
  vatId: '',
  smallBusiness: false,
  registerNumber: '',
  billingEmail: '',
});

type Errors = Partial<Record<keyof Billing, string>>;

/** The same checks as the server, with a message for each field. */
export function billingErrors(b: Billing): Errors {
  const e: Errors = {};
  if (b.legalName.trim().length < 2) e.legalName = 'Gib den Namen laut Gewerbeanmeldung oder Handelsregister an.';
  if (b.representative.trim().length < 2) e.representative = 'Wer ist Inhaber/in oder Geschäftsführer/in?';
  if (b.street.trim().length < 3) e.street = 'Straße und Hausnummer fehlen.';
  if (b.zip.trim().length < 3) e.zip = 'Die PLZ fehlt.';
  else if (b.country === 'DE' && !/^\d{5}$/.test(b.zip.trim())) e.zip = 'Eine deutsche PLZ hat 5 Ziffern.';
  if (b.city.trim().length < 2) e.city = 'Der Ort fehlt.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.billingEmail.trim())) e.billingEmail = 'Gib eine gültige E-Mail-Adresse an.';
  const digits = b.taxNumber.replace(/[\s/]/g, '');
  const vat = b.vatId.replace(/[\s.-]/g, '').toUpperCase();
  if (!digits && !vat) e.taxNumber = 'Gib deine Steuernummer oder deine USt-IdNr. an.';
  else if (digits && b.country === 'DE' && !/^\d{10,13}$/.test(digits)) e.taxNumber = 'Die Steuernummer hat 10 bis 13 Ziffern, z. B. 12/345/67890.';
  else if (digits && !/^[\dA-Za-z]{5,20}$/.test(digits)) e.taxNumber = 'Die Steuernummer ist ungültig.';
  if (vat && !/^[A-Z]{2}[A-Z0-9]{2,13}$/.test(vat)) e.vatId = 'Die USt-IdNr. beginnt mit dem Ländercode, z. B. DE123456789.';
  else if (vat.startsWith('DE') && !/^DE\d{9}$/.test(vat)) e.vatId = 'Eine deutsche USt-IdNr. hat die Form DE123456789.';
  return e;
}

/** "Café Morgenrot GmbH" rather than "Café Morgenrot GmbH · GmbH": the form only when the name does not carry it. */
export function legalLine(b: Pick<Billing, 'legalName' | 'legalForm'>) {
  const name = b.legalName.trim();
  const form = b.legalForm.trim();
  const escaped = form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return !form || new RegExp(`(^|\\s)${escaped}($|[\\s,.;])`, 'i').test(name) ? name : `${name} · ${form}`;
}

const euro = (fee: BusinessFee) => fee.label || `${(fee.cents / 100).toLocaleString('de-DE', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} €`;

/** Buys the account: 'activated' at once without a card (or when a payment made earlier is found); by card, opens Stripe Checkout in the browser. */
export async function payBusinessFee(): Promise<'opened' | 'activated' | null> {
  const r = await api<{ url?: string; activated?: boolean }>('/business/activation/checkout', { method: 'POST' });
  if (r.activated) return 'activated';
  if (r.url) {
    window.open(r.url, '_blank', 'noopener');
    return 'opened';
  }
  return null;
}

/* ───────────── what it offers ───────────── */

const PERKS: [ReactNode, string, string, string][] = [
  [<ShoppingBag size={21} />, 'Katalog und Bestellungen', 'Produkte mit Bildern, Varianten und Preisen – Bestellungen kommen direkt im Chat an.', 'linear-gradient(135deg, #34d399, #059669)'],
  [<MessageSquareText size={21} />, 'Automatische Nachrichten', 'Begrüßung, Abwesenheitsnotiz außerhalb der Öffnungszeiten und Schnellantworten mit „/“.', 'linear-gradient(135deg, #60a5fa, #2563eb)'],
  [<Users size={21} />, 'Team-Zugänge', 'Manager und Agents beantworten Chats und bearbeiten Bestellungen.', 'linear-gradient(135deg, #a78bfa, #7c3aed)'],
  [<Tag size={21} />, 'Kunden und Labels', 'Notizen und Labels für deine Kundschaft – alles an einem Ort.', 'linear-gradient(135deg, #fb923c, #ea580c)'],
  [<BarChart3 size={21} />, 'Statistiken', 'Nachrichten, Katalogaufrufe und Umsatz der letzten 30 Tage.', 'linear-gradient(135deg, #f472b6, #db2777)'],
  [<BadgeCheck size={21} />, 'Verifizierter Haken', 'Lass dein Unternehmen prüfen – Kundschaft erkennt dich sofort.', 'linear-gradient(135deg, #22d3ee, #0891b2)'],
  [<Clock size={21} />, 'Profil mit Öffnungszeiten', 'Adresse, Karte, Website und „Jetzt geöffnet“ für deine Kundschaft.', 'linear-gradient(135deg, #fbbf24, #d97706)'],
];

export function BusinessLanding({ fee, onStart }: { fee: BusinessFee; onStart: () => void }) {
  return (
    <div className="biz-landing">
      <div className="biz-hero2">
        <span className="orb">
          <Briefcase size={40} strokeWidth={2.2} />
        </span>
        <h1>
          Verda <em>Business</em>
        </h1>
        <p>Alles, was dein Unternehmen im Chat braucht – Katalog, Bestellungen, Team und Statistiken.</p>
      </div>

      {fee.outdated && (
        <div className="biz-outdated" role="status">
          <RefreshCw size={20} />
          <span>
            <b>Wartet auf das Server-Update</b>
            Business mit Steuerdaten und der einmaligen Gebühr ist fertig eingebaut. Dein Verda-Server läuft aber noch mit einer älteren Version – nach seinem Update kannst du hier starten.
          </span>
        </div>
      )}

      <div className="biz-price">
        <div>
          <div className="amount">{fee.required ? euro(fee) : fee.outdated ? 'Einmalig' : 'Kostenlos'}</div>
          <div className="per">{fee.required ? 'einmalig · keine monatlichen Kosten' : fee.outdated ? 'keine monatlichen Kosten' : 'auf diesem Server'}</div>
        </div>
        <ul>
          <li>
            <Check size={15} strokeWidth={3} /> Alle Business-Funktionen
          </li>
          <li>
            <Check size={15} strokeWidth={3} /> Dein Konto und deine Chats bleiben
          </li>
          <li>
            <Check size={15} strokeWidth={3} /> {fee.checkout === 'direct' ? 'Ohne Bankkarte, sofort aktiv' : 'Rechnung per E-Mail'}
          </li>
        </ul>
      </div>

      <h3 className="biz-section-title">Das bekommst du</h3>
      <ul className="biz-perks">
        {PERKS.map(([icon, title, text, bg]) => (
          <li key={title}>
            <span className="ic" style={{ background: bg }}>
              {icon}
            </span>
            <span>
              <b>{title}</b>
              <span>{text}</span>
            </span>
          </li>
        ))}
      </ul>

      <h3 className="biz-section-title">So geht’s</h3>
      <ol className="biz-how">
        <li>
          <span>1</span> Unternehmen beschreiben
        </li>
        <li>
          <span>2</span> Steuernummer oder USt-IdNr. angeben
        </li>
        <li>
          <span>3</span> {fee.checkout === 'direct' ? 'Anschrift angeben' : 'Anschrift für die Rechnung'}
        </li>
        <li>
          <span>4</span> {fee.required ? `${euro(fee)} ${fee.checkout === 'direct' ? 'kaufen ohne Bankkarte' : 'bezahlen'} – fertig` : fee.outdated ? 'Einmalige Gebühr bezahlen – fertig' : 'Fertig'}
        </li>
      </ol>

      <div className="plus-cta">
        <button className={`btn large block${fee.outdated ? ' unavailable' : ''}`} onClick={onStart} disabled={fee.outdated}>
          <Briefcase size={19} /> {fee.outdated ? 'Wartet auf das Server-Update' : 'Business-Konto einrichten'}
        </button>
        <p className="fine">Dauert etwa 3 Minuten. Deine Chats bleiben Ende-zu-Ende-verschlüsselt.</p>
      </div>
    </div>
  );
}

/* ───────────── company and tax details ───────────── */

function Field({ id, label, hint, error, children }: { id: string; label: string; hint?: string; error?: string; children: ReactNode }) {
  return (
    <div className={`field${error ? ' invalid' : ''}`}>
      <label htmlFor={id}>{label}</label>
      {children}
      {error ? <span className="error-text">{error}</span> : hint ? <span className="hint">{hint}</span> : null}
    </div>
  );
}

/** Legal name and form, representative, register entry, tax number and VAT ID. */
export function TaxFields({ b, set, errors, legalForms }: { b: Billing; set: (patch: Partial<Billing>) => void; errors: Errors; legalForms: string[] }) {
  return (
    <>
      <Field id="b-legal" label="Name laut Gewerbeanmeldung bzw. Handelsregister" error={errors.legalName}>
        <input id="b-legal" className="input" maxLength={200} value={b.legalName} onChange={(e) => set({ legalName: e.target.value })} placeholder="z. B. Bäckerei Sonnenschein GmbH" autoComplete="organization" />
      </Field>
      <div className="field-row">
        <Field id="b-form" label="Rechtsform">
          <select id="b-form" className="select" value={b.legalForm} onChange={(e) => set({ legalForm: e.target.value })}>
            {legalForms.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
        </Field>
        <Field id="b-rep" label={b.legalForm === 'Einzelunternehmen' || b.legalForm === 'Freiberufler/in' ? 'Inhaber/in' : 'Geschäftsführer/in'} error={errors.representative}>
          <input id="b-rep" className="input" maxLength={120} value={b.representative} onChange={(e) => set({ representative: e.target.value })} autoComplete="name" />
        </Field>
      </div>
      {REGISTERED.has(b.legalForm) && (
        <Field id="b-reg" label="Registernummer (optional)" hint="z. B. HRB 12345, Amtsgericht Berlin">
          <input id="b-reg" className="input" maxLength={60} value={b.registerNumber} onChange={(e) => set({ registerNumber: e.target.value })} />
        </Field>
      )}
      <Field id="b-tax" label="Steuernummer" hint="Vom Finanzamt, z. B. 12/345/67890" error={errors.taxNumber}>
        <input id="b-tax" className="input" inputMode="numeric" maxLength={30} value={b.taxNumber} onChange={(e) => set({ taxNumber: e.target.value })} placeholder="12/345/67890" />
      </Field>
      <Field id="b-vat" label="USt-IdNr. (falls vorhanden)" hint="Beginnt mit dem Ländercode, z. B. DE123456789" error={errors.vatId}>
        <input id="b-vat" className="input" maxLength={20} value={b.vatId} onChange={(e) => set({ vatId: e.target.value.toUpperCase() })} placeholder="DE123456789" autoCapitalize="characters" />
      </Field>
      <label className="biz-check">
        <span>
          <b>Kleinunternehmen</b>
          <span className="small muted">Umsatzsteuer wird nach § 19 UStG nicht ausgewiesen.</span>
        </span>
        <Toggle on={b.smallBusiness} onChange={(v) => set({ smallBusiness: v })} label="Kleinunternehmen" />
      </label>
    </>
  );
}

/** Business address and the e-mail address for invoices. */
export function AddressFields({ b, set, errors }: { b: Billing; set: (patch: Partial<Billing>) => void; errors: Errors }) {
  return (
    <>
      <Field id="b-street" label="Straße und Hausnummer" error={errors.street}>
        <input id="b-street" className="input" maxLength={200} value={b.street} onChange={(e) => set({ street: e.target.value })} autoComplete="street-address" />
      </Field>
      <div className="field-row zip">
        <Field id="b-zip" label="PLZ" error={errors.zip}>
          <input id="b-zip" className="input" inputMode="numeric" maxLength={12} value={b.zip} onChange={(e) => set({ zip: e.target.value })} autoComplete="postal-code" />
        </Field>
        <Field id="b-city" label="Ort" error={errors.city}>
          <input id="b-city" className="input" maxLength={100} value={b.city} onChange={(e) => set({ city: e.target.value })} autoComplete="address-level2" />
        </Field>
      </div>
      <Field id="b-country" label="Land">
        <select id="b-country" className="select" value={b.country} onChange={(e) => set({ country: e.target.value })}>
          {COUNTRIES.map(([code, name]) => (
            <option key={code} value={code}>
              {name}
            </option>
          ))}
        </select>
      </Field>
      <Field id="b-mail" label="E-Mail des Unternehmens" hint="Für Rechnungen und Fragen zu deinem Konto." error={errors.billingEmail}>
        <input id="b-mail" className="input" type="email" inputMode="email" maxLength={200} value={b.billingEmail} onChange={(e) => set({ billingEmail: e.target.value })} autoComplete="email" />
      </Field>
    </>
  );
}

/* ───────────── the setup ───────────── */

const STEPS: { title: string; sub: string; /** without a card there is no invoice */ direct?: string; icon: ReactNode }[] = [
  { title: 'Dein Unternehmen', sub: 'So sieht dich deine Kundschaft.', icon: <Building2 size={22} /> },
  { title: 'Rechtliches und Steuern', sub: 'Für die Rechnung und das Impressum.', direct: 'Für dein Impressum.', icon: <Landmark size={22} /> },
  { title: 'Anschrift', sub: 'Wohin die Rechnung geht.', direct: 'Wo dein Unternehmen sitzt.', icon: <MapPin size={22} /> },
  { title: 'Prüfen und abschließen', sub: 'Stimmt alles?', icon: <ShieldCheck size={22} /> },
];
const STEP_FIELDS: (keyof Billing)[][] = [[], ['legalName', 'representative', 'taxNumber', 'vatId'], ['street', 'zip', 'city', 'billingEmail'], []];

export function SetupWizard({
  fee,
  legalForms,
  initial,
  onDone,
  onCancel,
}: {
  fee: BusinessFee;
  legalForms: string[];
  /** a pending account whose details are being corrected */
  initial?: BusinessProfile | null;
  onDone: (p: BusinessProfile, paying: boolean) => void;
  onCancel: () => void;
}) {
  const me = useApp((s) => s.me);
  const [step, showStep] = useState(0);
  const setStep = (n: number) => softly(n > step ? 'forward' : 'back', () => showStep(n));
  const [shop, setShop] = useState({ name: initial?.name ?? me?.displayName ?? '', category: initial?.category ?? '', description: initial?.description ?? '' });
  const [billing, setBilling] = useState<Billing>(initial?.billing ?? emptyBilling(me?.displayName ?? ''));
  const [shown, setShown] = useState<Errors>({});
  const [accepted, setAccepted] = useState(!!initial);
  const [busy, setBusy] = useState(false);
  const top = useRef<HTMLDivElement>(null);
  const errors = billingErrors(billing);
  const set = (patch: Partial<Billing>) => {
    setBilling((b) => ({ ...b, ...patch }));
    // a corrected field loses its message at once
    setShown((s) => Object.fromEntries(Object.entries(s).filter(([k]) => !(k in patch))));
  };

  useEffect(() => {
    top.current?.scrollIntoView({ block: 'start' });
  }, [step]);

  const stepOk = (i: number) => (i === 0 ? shop.name.trim().length > 0 && !!shop.category : STEP_FIELDS[i].every((k) => !errors[k]));
  const next = () => {
    if (!stepOk(step)) {
      if (step === 0) toast(shop.name.trim() ? 'Wähle eine Kategorie.' : 'Gib den Namen deines Unternehmens an.', 'error');
      setShown(Object.fromEntries(STEP_FIELDS[step].filter((k) => errors[k]).map((k) => [k, errors[k]])));
      return;
    }
    setShown({});
    setStep(step + 1);
  };

  const finish = async () => {
    setBusy(true);
    try {
      const address = `${billing.street.trim()}, ${billing.zip.trim()} ${billing.city.trim()}`;
      const body = initial
        ? { ...profileBody(initial), name: shop.name.trim(), category: shop.category, description: shop.description.trim(), billing }
        : { name: shop.name.trim(), category: shop.category, description: shop.description.trim(), address, hours: { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Berlin' }, billing };
      let p = await api<BusinessProfile>('/business/me', { method: 'PUT', body });
      let paying = false;
      if (p.status === 'pending_payment' && fee.payments) {
        try {
          const r = await payBusinessFee();
          paying = r === 'opened';
          if (r === 'activated') p = (await api<{ profile: BusinessProfile | null }>('/business/me')).profile ?? p;
        } catch (e) {
          toast(errorText(e), 'error');
        }
      }
      onDone(p, paying);
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const s = STEPS[step];
  const direct = fee.checkout === 'direct';
  const country = COUNTRIES.find(([c]) => c === billing.country)?.[1] ?? billing.country;
  return (
    <div className="biz-wizard" ref={top}>
      <div className="biz-steps" aria-label={`Schritt ${step + 1} von ${STEPS.length}`}>
        {STEPS.map((x, i) => (
          <span key={x.title} className={i < step ? 'done' : i === step ? 'current' : ''} />
        ))}
      </div>
      <div className="biz-step-head">
        <span className="ic">{s.icon}</span>
        <div>
          <div className="n">
            Schritt {step + 1} von {STEPS.length}
          </div>
          <h2>{s.title}</h2>
          <p>{(direct && s.direct) || s.sub}</p>
        </div>
      </div>

      <div className="biz-card">
        {step === 0 && (
          <>
            <Field id="biz-name" label="Name des Unternehmens" hint="So erscheint dein Unternehmen in Chats und im Profil.">
              <input id="biz-name" className="input" maxLength={100} value={shop.name} onChange={(e) => setShop({ ...shop, name: e.target.value })} />
            </Field>
            <Field id="biz-cat" label="Kategorie">
              <select id="biz-cat" className="select" value={shop.category} onChange={(e) => setShop({ ...shop, category: e.target.value })}>
                <option value="">Bitte wählen</option>
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </Field>
            <Field id="biz-desc" label="Kurzbeschreibung (optional)">
              <textarea id="biz-desc" className="textarea" rows={3} maxLength={1000} value={shop.description} onChange={(e) => setShop({ ...shop, description: e.target.value })} placeholder="Was bietest du an?" />
            </Field>
          </>
        )}
        {step === 1 && <TaxFields b={billing} set={set} errors={shown} legalForms={legalForms} />}
        {step === 2 && <AddressFields b={billing} set={set} errors={shown} />}
        {step === 3 && (
          <>
            <dl className="biz-summary">
              <div>
                <dt>
                  <Building2 size={16} /> Unternehmen
                </dt>
                <dd>
                  {shop.name.trim()}
                  <span>{shop.category}</span>
                </dd>
                <button className="icon-btn" aria-label="Unternehmen bearbeiten" onClick={() => setStep(0)}>
                  <Pencil size={16} />
                </button>
              </div>
              <div>
                <dt>
                  <Landmark size={16} /> Rechtliches
                </dt>
                <dd>
                  {legalLine(billing)}
                  <span>
                    {[billing.taxNumber.trim() && `St.-Nr. ${billing.taxNumber.trim()}`, billing.vatId.trim() && `USt-IdNr. ${billing.vatId.replace(/\s/g, '').toUpperCase()}`, billing.smallBusiness && 'Kleinunternehmen'].filter(Boolean).join(' · ')}
                  </span>
                </dd>
                <button className="icon-btn" aria-label="Steuerangaben bearbeiten" onClick={() => setStep(1)}>
                  <Pencil size={16} />
                </button>
              </div>
              <div>
                <dt>
                  <MapPin size={16} /> Anschrift
                </dt>
                <dd>
                  {billing.street.trim()}, {billing.zip.trim()} {billing.city.trim()}
                  <span>
                    {country} · {billing.billingEmail.trim()}
                  </span>
                </dd>
                <button className="icon-btn" aria-label="Anschrift bearbeiten" onClick={() => setStep(2)}>
                  <Pencil size={16} />
                </button>
              </div>
            </dl>
            {fee.required && (
              <div className="biz-fee-row">
                <span className="ic">
                  {direct ? <Briefcase size={20} /> : <CreditCard size={20} />}
                </span>
                <span className="grow">
                  <b>Einrichtungsgebühr</b>
                  <span className="small muted">{direct ? 'einmalig, ohne Bankkarte – es wird nichts abgebucht' : 'einmalig, Rechnung per E-Mail'}</span>
                </span>
                <b className="amount">{euro(fee)}</b>
              </div>
            )}
            <label className="biz-check">
              <span>
                <span className="small">Ich bestätige, dass die Angaben stimmen und ich das Unternehmen vertreten darf.</span>
              </span>
              <Toggle on={accepted} onChange={setAccepted} label="Angaben bestätigen" />
            </label>
          </>
        )}
      </div>

      <div className="plus-cta biz-cta">
        {step < 3 ? (
          <button className="btn large block" onClick={next}>
            Weiter <ArrowRight size={18} />
          </button>
        ) : (
          <button className="btn large block" disabled={busy || !accepted} onClick={() => void finish()}>
            {busy ? <Spinner size={18} /> : fee.required && fee.payments && !direct ? <CreditCard size={19} /> : <Check size={19} strokeWidth={2.6} />}
            {!busy && (fee.required ? (direct ? `Für ${euro(fee)} kaufen` : fee.payments ? `Weiter zur Zahlung (${euro(fee)})` : initial ? 'Angaben speichern' : 'Freischaltung beantragen') : 'Business-Konto erstellen')}
          </button>
        )}
        <button className="btn ghost block" onClick={() => (step === 0 ? onCancel() : setStep(step - 1))}>
          <ArrowLeft size={17} /> {step === 0 ? 'Abbrechen' : 'Zurück'}
        </button>
      </div>
    </div>
  );
}

/* ───────────── waiting for the fee ───────────── */

export function ActivationPage({
  profile,
  fee,
  reload,
  onEdit,
  onRemoved,
  paying,
}: {
  profile: BusinessProfile;
  fee: BusinessFee;
  reload: () => void;
  onEdit: () => void;
  onRemoved: () => void;
  /** the payment page was just opened in the browser */
  paying: boolean;
}) {
  const [busy, setBusy] = useState<null | 'pay' | 'check' | 'cancel'>(null);
  const [waiting, setWaiting] = useState(paying);
  const direct = fee.checkout === 'direct';

  // back from the payment page: look for the payment now and every few seconds for a while
  useEffect(() => {
    if (!waiting) return;
    const onShow = () => document.visibilityState === 'visible' && reload();
    document.addEventListener('visibilitychange', onShow);
    const id = setInterval(reload, 5000);
    const stop = setTimeout(() => setWaiting(false), 180_000);
    return () => {
      document.removeEventListener('visibilitychange', onShow);
      clearInterval(id);
      clearTimeout(stop);
    };
  }, [waiting, reload]);

  const pay = async () => {
    setBusy('pay');
    try {
      const r = await payBusinessFee();
      if (r === 'activated') reload();
      else if (r === 'opened') setWaiting(true);
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(null);
    }
  };
  const check = async () => {
    setBusy('check');
    reload();
    setTimeout(() => setBusy(null), 1200);
  };
  const cancel = async () => {
    if (!(await confirmDialog('Einrichtung abbrechen?', 'Deine Angaben werden gelöscht. Du kannst später jederzeit neu beginnen.', { danger: true, confirmLabel: 'Abbrechen und löschen' }))) return;
    setBusy('cancel');
    try {
      await api('/business/me', { method: 'DELETE' });
      onRemoved();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(null);
    }
  };

  const b = profile.billing;
  return (
    <div className="biz-landing">
      <div className="biz-hero2 small">
        <span className="orb">{waiting ? <Clock size={34} /> : direct ? <Briefcase size={34} /> : <CreditCard size={34} />}</span>
        <h1>{waiting ? 'Warte auf die Zahlung …' : 'Fast geschafft!'}</h1>
        <p>
          {waiting
            ? 'Schließe die Zahlung im Browser ab. Sobald sie da ist, wird „' + profile.name + '“ automatisch freigeschaltet.'
            : direct
              ? `Kaufe Verda Business einmalig für ${euro(fee)} – danach ist „${profile.name}“ sofort freigeschaltet. Ohne Bankkarte, es wird nichts abgebucht.`
              : fee.payments
              ? `Bezahle die einmalige Einrichtungsgebühr von ${euro(fee)} – danach ist „${profile.name}“ sofort freigeschaltet.`
              : `Wir prüfen deine Angaben. Die Rechnung über ${euro(fee)} kommt per E-Mail${b?.billingEmail ? ` an ${b.billingEmail}` : ''}. Nach dem Zahlungseingang schalten wir „${profile.name}“ frei.`}
        </p>
      </div>

      <ul className="biz-checklist">
        <li className="done">
          <Check size={16} strokeWidth={3} /> Unternehmen beschrieben
        </li>
        <li className="done">
          <Check size={16} strokeWidth={3} /> Steuerangaben und Anschrift
        </li>
        <li className={waiting ? 'busy' : ''}>
          {waiting ? <span className="dots" aria-hidden="true"><i /><i /><i /></span> : direct ? <Briefcase size={16} /> : <CreditCard size={16} />} Einrichtungsgebühr {euro(fee)}
        </li>
      </ul>

      {b && (
        <div className="biz-card compact">
          <div className="biz-kv">
            <FileText size={16} />
            <span>
              {legalLine(b)}
              <span className="small muted">
                {b.street}, {b.zip} {b.city}
              </span>
            </span>
          </div>
          <div className="biz-kv">
            <Mail size={16} />
            <span>{b.billingEmail}</span>
          </div>
        </div>
      )}

      <div className="plus-cta biz-cta">
        {fee.payments && (
          <button className="btn large block" disabled={!!busy} onClick={() => void pay()}>
            {busy === 'pay' ? <Spinner size={18} /> : direct ? <Check size={19} strokeWidth={2.6} /> : <CreditCard size={19} />} {waiting ? 'Zahlungsseite erneut öffnen' : direct ? `Für ${euro(fee)} kaufen` : `${euro(fee)} bezahlen`}
          </button>
        )}
        {(waiting || !fee.payments) && (
          <button className="btn secondary block" disabled={!!busy} onClick={() => void check()}>
            {busy === 'check' ? <Spinner size={16} /> : <RefreshCw size={16} />} Status prüfen
          </button>
        )}
        <div className="biz-cta-row">
          <button className="btn ghost" disabled={!!busy} onClick={onEdit}>
            <Pencil size={16} /> Angaben ändern
          </button>
          <button className="btn ghost danger-text" disabled={!!busy} onClick={() => void cancel()}>
            Abbrechen
          </button>
        </div>
      </div>
    </div>
  );
}

export function SuspendedPage({ profile }: { profile: BusinessProfile }) {
  return (
    <div className="biz-landing">
      <div className="biz-hero2 small muted-hero">
        <span className="orb">
          <PauseCircle size={34} />
        </span>
        <h1>Business-Konto pausiert</h1>
        <p>„{profile.name}“ ist im Moment nicht sichtbar, und die Business-Funktionen sind gesperrt. Wende dich an den Support, um die Sperre zu klären.</p>
      </div>
    </div>
  );
}
