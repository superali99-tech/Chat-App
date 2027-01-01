/**
 * Getting Verda Plus: who (name, contact), where (address), and an overview. Without a card, buying there makes it
 * active at once; what was typed in stays on this device. By card, the details go to Stripe, and the card number is
 * typed in on Stripe's page only, never here: Verda neither sees nor keeps it.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { CalendarCheck, Check, CreditCard, Crown, Info, Lock, MapPin, RefreshCw, ShieldCheck, User } from 'lucide-react';
import { Modal, Spinner } from '../../components/ui';
import { api } from '../../lib/api';
import { COUNTRIES, guessCountry } from '../../lib/countries';
import { kv } from '../../lib/db';
import { boughtDirectly, subscribePlus, usePlus, type PlusBilling } from '../../lib/plus';
import { useApp } from '../../lib/store';
import type { PlusState } from '../../lib/types';
import { PlusPrice } from './PlusPrice';

/** What was typed in stays on this device, for the next time. */
const SAVED = 'plusBilling';

const REGIONS: Record<string, { label: string; names: string[] }> = {
  DE: {
    label: 'Bundesland',
    names: ['Baden-Württemberg', 'Bayern', 'Berlin', 'Brandenburg', 'Bremen', 'Hamburg', 'Hessen', 'Mecklenburg-Vorpommern', 'Niedersachsen', 'Nordrhein-Westfalen', 'Rheinland-Pfalz', 'Saarland', 'Sachsen', 'Sachsen-Anhalt', 'Schleswig-Holstein', 'Thüringen'],
  },
  AT: { label: 'Bundesland', names: ['Burgenland', 'Kärnten', 'Niederösterreich', 'Oberösterreich', 'Salzburg', 'Steiermark', 'Tirol', 'Vorarlberg', 'Wien'] },
  CH: {
    label: 'Kanton',
    names: ['Aargau', 'Appenzell Ausserrhoden', 'Appenzell Innerrhoden', 'Basel-Landschaft', 'Basel-Stadt', 'Bern', 'Freiburg', 'Genf', 'Glarus', 'Graubünden', 'Jura', 'Luzern', 'Neuenburg', 'Nidwalden', 'Obwalden', 'Schaffhausen', 'Schwyz', 'Solothurn', 'St. Gallen', 'Tessin', 'Thurgau', 'Uri', 'Waadt', 'Wallis', 'Zug', 'Zürich'],
  },
};
const ZIP_DIGITS: Record<string, number> = { DE: 5, AT: 4, CH: 4 };

type Errors = Partial<Record<keyof PlusBilling, string>>;

/** The same checks as the server, with a message for each field. */
function errorsOf(b: PlusBilling): Errors {
  const e: Errors = {};
  if (!b.firstName.trim()) e.firstName = 'Dein Vorname fehlt.';
  if (!b.lastName.trim()) e.lastName = 'Dein Nachname fehlt.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(b.email.trim())) e.email = 'Gib eine gültige E-Mail-Adresse an.';
  if (!/^\+?[\d\s()/-]{5,30}$/.test(b.phone.trim())) e.phone = 'Gib deine Telefonnummer an.';
  if (b.street.trim().length < 3) e.street = 'Straße und Hausnummer fehlen.';
  else if (!/\d/.test(b.street)) e.street = 'Die Hausnummer fehlt.';
  const digits = ZIP_DIGITS[b.country];
  if (digits ? !new RegExp(`^\\d{${digits}}$`).test(b.zip.trim()) : b.zip.trim().length < 3) e.zip = digits ? `${digits} Ziffern` : 'Die PLZ fehlt.';
  if (b.city.trim().length < 2) e.city = 'Die Stadt fehlt.';
  if (REGIONS[b.country] && !b.state) e.state = `Wähle ${b.country === 'CH' ? 'deinen Kanton' : 'dein Bundesland'}.`;
  return e;
}

const STEPS: { name: string; icon: ReactNode; fields: (keyof PlusBilling)[] }[] = [
  { name: 'Daten', icon: <User size={16} />, fields: ['firstName', 'lastName', 'email', 'phone'] },
  { name: 'Adresse', icon: <MapPin size={16} />, fields: ['country', 'street', 'zip', 'city', 'state'] },
  { name: 'Karte', icon: <CreditCard size={16} />, fields: [] },
];

const CONFIRM = { name: 'Kaufen', icon: <Crown size={16} /> };

/** The end of a month or a year that is bought now, after the days that are left (31 January + 1 month: 28 February). */
function endOf(plan: 'month' | 'year', until: string | null) {
  const from = new Date(Math.max(Date.now(), until ? Date.parse(until) : 0));
  const end = new Date(from);
  end.setMonth(from.getMonth() + (plan === 'year' ? 12 : 1));
  if (end.getDate() !== from.getDate()) end.setDate(0);
  return end;
}

const day = (d: Date | string) => new Date(d).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });

function Field({ id, label, error, hint, children }: { id: string; label: string; error?: string; hint?: string; children: ReactNode }) {
  return (
    <div className={`field${error ? ' invalid' : ''}`}>
      <label htmlFor={id}>{label}</label>
      {children}
      {error ? <span className="error-text">{error}</span> : hint ? <span className="hint">{hint}</span> : null}
    </div>
  );
}

export function SubscribeModal({ plan, onPlan, onClose, onActive }: { plan: 'month' | 'year'; onPlan: (p: 'month' | 'year') => void; onClose: () => void; onActive: () => void }) {
  const me = useApp((s) => s.me);
  const { offer, state } = usePlus();
  const [b, setB] = useState<PlusBilling>(() => {
    const names = (me?.displayName ?? '').trim().split(/\s+/);
    return { firstName: names[0] ?? '', lastName: names.slice(1).join(' '), email: '', phone: me?.phone ?? '', street: '', zip: '', city: '', state: '', country: guessCountry() };
  });
  const [step, setStep] = useState(0);
  const [tried, setTried] = useState(false);
  const [grownUp, setGrownUp] = useState(false);
  const [busy, setBusy] = useState(false);
  /** the day of the first payment; null: today. Servers before 1.8.1 do not say it. */
  const [charge, setCharge] = useState<string | null | undefined>(undefined);
  const edited = useRef(false);
  const body = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void kv.get<PlusBilling>(SAVED).then((saved) => saved && !edited.current && setB((x) => ({ ...x, ...saved })));
    void api<PlusState>('/plus')
      .then((s) => setCharge(s.firstCharge))
      .catch(() => {});
  }, []);

  if (!offer || !state) return null;
  const set = (patch: Partial<PlusBilling>) => {
    edited.current = true;
    setB((x) => ({ ...x, ...patch }));
  };
  const direct = boughtDirectly(offer);
  const errors = errorsOf(b);
  const wrong = STEPS[step].fields.some((f) => errors[f]);
  const shown: Errors = tried ? errors : {};
  const region = REGIONS[b.country];
  const due =
    charge !== undefined
      ? charge
      : state.trialAvailable
        ? new Date(Date.now() + offer.trialDays * 86_400_000).toISOString()
        : state.active && state.source !== 'stripe'
          ? state.until
          : null;
  const amount = plan === 'year' && offer.year ? offer.year.price : offer.price;
  const price = `${amount} ${plan === 'year' ? 'im Jahr' : 'im Monat'}`;
  const steps = direct ? [...STEPS.slice(0, 2), CONFIRM] : STEPS;

  const show = (n: number) => {
    setStep(n);
    setTried(false);
    body.current?.closest('.modal-body')?.scrollTo({ top: 0 });
  };
  const next = async () => {
    if (wrong) {
      setTried(true);
      // the first field with a mistake comes into view
      requestAnimationFrame(() => body.current?.querySelector<HTMLElement>('.invalid input, .invalid select')?.focus());
      return;
    }
    if (step < 2) {
      void kv.set(SAVED, b);
      return show(step + 1);
    }
    if (!grownUp) return setTried(true);
    setBusy(true);
    const r = await subscribePlus(plan, direct ? undefined : b);
    setBusy(false);
    if (!r) return;
    onClose();
    if (r === 'active') onActive();
  };

  const ageCheck = (
    <label className={`sub-check${tried && !grownUp ? ' invalid' : ''}`}>
      <input type="checkbox" checked={grownUp} onChange={(e) => setGrownUp(e.target.checked)} />
      <span>Ich bin mindestens 18 Jahre alt oder meine Eltern sind einverstanden.</span>
    </label>
  );

  return (
    <Modal
      title={direct ? 'Verda Plus kaufen' : 'Verda Plus abonnieren'}
      onClose={onClose}
      footer={
        <div className="sub-foot">
          {step > 0 && (
            <button className="btn secondary" disabled={busy} onClick={() => show(step - 1)}>
              Zurück
            </button>
          )}
          <button className="btn gold" disabled={busy || (step === 2 && !offer.payments)} onClick={() => void next()}>
            {busy && <Spinner size={16} />}
            {step < 2 ? 'Weiter' : !offer.payments ? 'Bald verfügbar' : direct ? 'Jetzt kaufen' : 'Zahlungspflichtig abonnieren'}
          </button>
        </div>
      }
    >
      <div className="subscribe" ref={body}>
        <ol className="sub-steps" aria-label={`Schritt ${step + 1} von 3`}>
          {steps.map((s, i) => (
            <li key={s.name} className={i < step ? 'done' : i === step ? 'on' : ''} aria-current={i === step ? 'step' : undefined}>
              <span>{i < step ? <Check size={16} strokeWidth={3} /> : s.icon}</span>
              {s.name}
            </li>
          ))}
        </ol>

        {!offer.payments && (
          <p className="sub-note">
            <Info size={18} />
            <span>{direct ? 'Dein Verda-Server braucht noch ein Update. Danach kannst du hier ohne Bankkarte kaufen.' : 'Kartenzahlung ist noch nicht freigeschaltet. Du kannst dir alles ansehen – es wird nichts gesendet und nichts abgebucht.'}</span>
          </p>
        )}

        {step === 0 && (
          <div key="who" className="sub-step">
            <div className="field-row">
              <Field id="p-first" label="Vorname" error={shown.firstName}>
                <input id="p-first" className="input" maxLength={80} autoComplete="given-name" value={b.firstName} onChange={(e) => set({ firstName: e.target.value })} />
              </Field>
              <Field id="p-last" label="Nachname" error={shown.lastName}>
                <input id="p-last" className="input" maxLength={80} autoComplete="family-name" value={b.lastName} onChange={(e) => set({ lastName: e.target.value })} />
              </Field>
            </div>
            <Field id="p-mail" label="E-Mail" error={shown.email} hint={direct ? undefined : 'Dorthin kommen deine Rechnungen.'}>
              <input id="p-mail" className="input" type="email" inputMode="email" maxLength={200} autoComplete="email" placeholder="name@beispiel.de" value={b.email} onChange={(e) => set({ email: e.target.value })} />
            </Field>
            <Field id="p-tel" label="Telefon" error={shown.phone}>
              <input id="p-tel" className="input" type="tel" inputMode="tel" maxLength={30} autoComplete="tel" value={b.phone} onChange={(e) => set({ phone: e.target.value })} />
            </Field>
          </div>
        )}

        {step === 1 && (
          <div key="where" className="sub-step">
            <Field id="p-country" label="Land">
              <select id="p-country" className="select" autoComplete="country" value={b.country} onChange={(e) => set({ country: e.target.value, state: '' })}>
                {COUNTRIES.map((c) => (
                  <option key={c.iso} value={c.iso}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field id="p-street" label="Straße und Hausnummer" error={shown.street}>
              <input id="p-street" className="input" maxLength={200} autoComplete="street-address" value={b.street} onChange={(e) => set({ street: e.target.value })} />
            </Field>
            <div className="field-row zip">
              <Field id="p-zip" label="Postleitzahl" error={shown.zip}>
                <input id="p-zip" className="input" inputMode={ZIP_DIGITS[b.country] ? 'numeric' : 'text'} maxLength={ZIP_DIGITS[b.country] ?? 12} autoComplete="postal-code" value={b.zip} onChange={(e) => set({ zip: e.target.value })} />
              </Field>
              <Field id="p-city" label="Stadt" error={shown.city}>
                <input id="p-city" className="input" maxLength={100} autoComplete="address-level2" value={b.city} onChange={(e) => set({ city: e.target.value })} />
              </Field>
            </div>
            <Field id="p-state" label={region?.label ?? 'Region (freiwillig)'} error={shown.state}>
              {region ? (
                <select id="p-state" className="select" autoComplete="address-level1" value={b.state} onChange={(e) => set({ state: e.target.value })}>
                  <option value="">Bitte wählen</option>
                  {region.names.map((n) => (
                    <option key={n}>{n}</option>
                  ))}
                </select>
              ) : (
                <input id="p-state" className="input" maxLength={100} autoComplete="address-level1" value={b.state} onChange={(e) => set({ state: e.target.value })} />
              )}
            </Field>
          </div>
        )}

        {step === 2 && direct && (
          <div key="buy" className="sub-step">
            {offer.year && <PlusPrice offer={offer} plan={plan} onPlan={onPlan} plain />}
            <ul className="sub-sum">
              <li className="now">
                <span>{plan === 'year' ? 'Ein Jahr' : 'Ein Monat'} Verda Plus</span>
                <b>{amount}</b>
              </li>
              <li>
                <span>
                  <CalendarCheck size={17} /> Aktiv bis
                </span>
                <b>{day(endOf(plan, state.active ? state.until : null))}</b>
              </li>
              <li>
                <span>
                  <CreditCard size={17} /> Bankkarte
                </span>
                <b>nicht nötig</b>
              </li>
            </ul>
            <p className="sub-fine">Es wird nichts abgebucht. Plus ist sofort aktiv und endet von selbst.</p>
            <p className="sub-safe">
              <ShieldCheck size={17} />
              <span>Deine Angaben bleiben auf diesem Gerät.</span>
            </p>
            {ageCheck}
          </div>
        )}

        {step === 2 && !direct && (
          <div key="card" className="sub-step">
            <div className="bank-card" aria-hidden="true">
              <span className="brand">
                Verda <em>Plus</em>
              </span>
              <span className="chip" />
              <span className="num">•••• •••• •••• ••••</span>
              <span className="who">
                {b.firstName} {b.lastName}
              </span>
            </div>
            <p className="sub-safe">
              <Lock size={17} />
              <span>Deine Kartennummer gibst du als Nächstes auf der sicheren Seite von Stripe ein. Verda sieht und speichert sie nicht.</span>
            </p>
            {offer.year && <PlusPrice offer={offer} plan={plan} onPlan={onPlan} plain />}
            <ul className="sub-sum">
              <li className="now">
                <span>Heute</span>
                <b>{due ? '0,00 €' : price}</b>
              </li>
              {due && (
                <li>
                  <span>
                    <CalendarCheck size={17} /> Ab {day(due)}
                  </span>
                  <b>{price}</b>
                </li>
              )}
              <li>
                <span>
                  <RefreshCw size={17} /> Verlängert sich
                </span>
                <b>{plan === 'year' ? 'jedes Jahr' : 'jeden Monat'}</b>
              </li>
            </ul>
            <p className="sub-fine">
              {due ? `Heute wird nichts abgebucht. Kündigst du vor dem ${day(due)}, zahlst du nichts.` : `Der Betrag wird heute abgebucht. Du kannst jederzeit zum Ende des bezahlten ${plan === 'year' ? 'Jahres' : 'Monats'} kündigen.`}
            </p>
            {ageCheck}
          </div>
        )}
      </div>
    </Modal>
  );
}
