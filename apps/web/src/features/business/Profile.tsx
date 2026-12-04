import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, BadgeCheck, Clock, Copy, LocateFixed, MapPin, Plus, Trash2, X } from 'lucide-react';
import { api, errorText } from '../../lib/api';
import { fmtDate } from '../../lib/format';
import { toast, useApp } from '../../lib/store';
import { Spinner, Toggle, confirmDialog } from '../../components/ui';
import { Card, LoadError, Loading, useLoad } from '../admin/common';
import { useBiz } from './BusinessApp';
import { CATEGORIES, DAYS, hasHours, slotsText, type Billing, type BusinessProfile, type DayKey, type Hours, type Slot } from './types';
import { AddressFields, LEGAL_FORMS, TaxFields, billingErrors, emptyBilling } from './Setup';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** "example.de" → "https://example.de"; "" → null */
function normalizeUrl(s: string | null | undefined): string | null {
  const t = (s ?? '').trim();
  if (!t) return null;
  return /^https?:\/\//i.test(t) ? t : `https://${t}`;
}

function validUrl(s: string | null): boolean {
  if (!s) return true;
  try {
    const u = new URL(s);
    return (u.protocol === 'https:' || u.protocol === 'http:') && u.hostname.includes('.');
  } catch {
    return false;
  }
}

function timeZones(): string[] {
  const list: string[] = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? [];
  return list.length ? list : ['Europe/Berlin', 'Europe/Vienna', 'Europe/Zurich', 'Europe/London', 'Europe/Istanbul', 'America/New_York', 'UTC'];
}

const browserTz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Berlin';

/** checks one day: every slot ends after it starts and slots do not overlap */
function dayError(slots: Slot[] | undefined): string | null {
  if (!slots?.length) return null;
  for (const [a, b] of slots) if (!(a < b)) return 'Das Ende muss nach dem Beginn liegen.';
  const sorted = [...slots].sort((x, y) => x[0].localeCompare(y[0]));
  for (let i = 1; i < sorted.length; i++) if (sorted[i][0] < sorted[i - 1][1]) return 'Die Zeiträume überschneiden sich.';
  return null;
}

/* ───────────────────────── Profile ───────────────────────── */

export default function ProfilePage() {
  const nav = useNavigate();
  const { profile, saveProfile } = useBiz();
  const [p, setP] = useState<BusinessProfile | null>(profile);
  const [busy, setBusy] = useState(false);
  const [locating, setLocating] = useState(false);
  useEffect(() => setP(profile), [profile]);
  const zones = useMemo(timeZones, []);
  if (!p || !profile) return <Loading />;

  const set = (patch: Partial<BusinessProfile>) => setP((x) => (x ? { ...x, ...patch } : x));
  const website = normalizeUrl(p.website);
  const errors = {
    name: !p.name.trim() ? 'Bitte gib einen Namen ein.' : null,
    website: validUrl(website) ? null : 'Bitte eine gültige Adresse eingeben, z. B. https://beispiel.de',
    email: p.email?.trim() && !EMAIL_RE.test(p.email.trim()) ? 'Bitte eine gültige E-Mail-Adresse eingeben.' : null,
    hours: DAYS.map(([k]) => dayError(p.hours[k])).find(Boolean) ?? null,
  };
  const billingErr = p.billing ? billingErrors(p.billing) : {};
  const invalid = Object.values(errors).some(Boolean) || Object.keys(billingErr).length > 0;
  const dirty = JSON.stringify(p) !== JSON.stringify(profile);
  const setBilling = (patch: Partial<Billing>) => setP((x) => (x?.billing ? { ...x, billing: { ...x.billing, ...patch } } : x));

  const save = async () => {
    setBusy(true);
    const hours: Hours = { timezone: p.hours.timezone || browserTz() };
    for (const [k] of DAYS) if (p.hours[k]?.length) hours[k] = [...p.hours[k]!].sort((x, y) => x[0].localeCompare(y[0]));
    const ok = await saveProfile({ ...p, website, email: p.email?.trim() || null, hours });
    setBusy(false);
    if (ok) toast('Profil gespeichert', 'success');
  };

  const locate = () => {
    if (!navigator.geolocation) return toast('Standortbestimmung wird von diesem Browser nicht unterstützt.', 'error');
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        set({ latitude: Math.round(pos.coords.latitude * 1e6) / 1e6, longitude: Math.round(pos.coords.longitude * 1e6) / 1e6 });
      },
      (e) => {
        setLocating(false);
        toast(e.code === e.PERMISSION_DENIED ? 'Zugriff auf den Standort wurde verweigert.' : 'Standort konnte nicht bestimmt werden.', 'error');
      },
      { enableHighAccuracy: true, timeout: 15000 },
    );
  };

  const endBusiness = async () => {
    const ok = await confirmDialog(
      'Business-Modus beenden?',
      'Dein Unternehmensprofil wird mit Katalog, Bestellhistorie, Kundennotizen, Labels, Team und Statistiken endgültig gelöscht. Auch deine Kundschaft sieht diese Bestellungen danach nicht mehr. Deine Chats bleiben erhalten.',
      { danger: true, confirmLabel: 'Endgültig beenden', checkbox: 'Ich habe verstanden, dass das nicht rückgängig gemacht werden kann.' },
    );
    if (!ok) return;
    if (!ok.checked) return toast('Bitte bestätige, dass du die Folgen verstanden hast.', 'error');
    try {
      await api('/business/me', { method: 'DELETE' });
      toast('Business-Modus beendet', 'success');
      nav('/settings');
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };

  return (
    <div className="admin-page form-page">
      <Card title="Unternehmen">
        <div className="field">
          <label htmlFor="bp-name">Name</label>
          <input id="bp-name" className="input" maxLength={100} value={p.name} onChange={(e) => set({ name: e.target.value })} aria-invalid={!!errors.name} />
          {errors.name && <span className="hint danger-text">{errors.name}</span>}
        </div>
        <div className="field">
          <label htmlFor="bp-cat">Kategorie</label>
          <select id="bp-cat" className="select" value={p.category} onChange={(e) => set({ category: e.target.value })}>
            <option value="">Keine Angabe</option>
            {[...CATEGORIES, ...(p.category && !CATEGORIES.includes(p.category) ? [p.category] : [])].map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="bp-desc">Beschreibung</label>
          <textarea id="bp-desc" className="textarea" rows={4} maxLength={1000} value={p.description} onChange={(e) => set({ description: e.target.value })} placeholder="Was bietest du an? Was macht dich aus?" />
          <span className="hint">{p.description.length}/1000</span>
        </div>
      </Card>

      <Card title="Kontakt und Standort">
        <div className="form-grid">
          <div className="field">
            <label htmlFor="bp-web">Website</label>
            <input id="bp-web" className="input" inputMode="url" placeholder="https://…" maxLength={300} value={p.website ?? ''} onChange={(e) => set({ website: e.target.value })} aria-invalid={!!errors.website} />
            {errors.website && <span className="hint danger-text">{errors.website}</span>}
          </div>
          <div className="field">
            <label htmlFor="bp-mail">E-Mail</label>
            <input id="bp-mail" className="input" type="email" maxLength={200} value={p.email ?? ''} onChange={(e) => set({ email: e.target.value })} aria-invalid={!!errors.email} />
            {errors.email && <span className="hint danger-text">{errors.email}</span>}
          </div>
        </div>
        <div className="field">
          <label htmlFor="bp-addr">Adresse</label>
          <textarea id="bp-addr" className="textarea" rows={2} maxLength={300} value={p.address} onChange={(e) => set({ address: e.target.value })} placeholder="Straße, PLZ Ort" />
        </div>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          {p.latitude != null && p.longitude != null ? (
            <>
              <span className="small">
                <MapPin size={15} style={{ verticalAlign: -2 }} /> Kartenposition: {p.latitude.toFixed(5)}, {p.longitude.toFixed(5)}
              </span>
              <a className="link-btn" href={`https://www.openstreetmap.org/?mlat=${p.latitude}&mlon=${p.longitude}#map=17/${p.latitude}/${p.longitude}`} target="_blank" rel="noreferrer noopener">
                Auf Karte ansehen
              </a>
              <button className="btn ghost small" onClick={() => set({ latitude: null, longitude: null })}>
                <X size={15} /> Entfernen
              </button>
            </>
          ) : (
            <button className="btn secondary small" disabled={locating} onClick={locate}>
              {locating ? <Spinner size={15} /> : <LocateFixed size={15} />} Aktuellen Standort als Kartenposition verwenden
            </button>
          )}
        </div>
        <p className="tiny muted" style={{ marginBottom: 0 }}>
          Die Kartenposition ist optional und für alle sichtbar, die dein Unternehmensprofil öffnen. Nutze sie nur, wenn du gerade am Geschäftsstandort bist.
        </p>
      </Card>

      <Card title="Öffnungszeiten">
        <HoursEditor hours={p.hours} zones={zones} onChange={(hours) => set({ hours })} />
      </Card>

      <div className="sticky-save">
        {errors.hours && (
          <span className="small danger-text grow">
            <AlertTriangle size={15} style={{ verticalAlign: -3 }} /> Öffnungszeiten prüfen: {errors.hours}
          </span>
        )}
        <button className="btn secondary" disabled={!dirty || busy} onClick={() => setP(profile)}>
          Verwerfen
        </button>
        <button className="btn" disabled={!dirty || invalid || busy} onClick={() => void save()}>
          {busy && <Spinner size={16} />} Speichern
        </button>
      </div>

      <Card title="Rechnungsdaten und Steuern">
        {p.billing ? (
          <>
            <TaxFields b={p.billing} set={setBilling} errors={billingErr} legalForms={LEGAL_FORMS} />
            <AddressFields b={p.billing} set={setBilling} errors={billingErr} />
          </>
        ) : (
          <>
            <p className="small muted" style={{ marginTop: 0 }}>
              Für Rechnungen und das Impressum: Name laut Gewerbeanmeldung, Anschrift und Steuernummer oder USt-IdNr.
            </p>
            <button className="btn secondary small" onClick={() => set({ billing: emptyBilling(useApp.getState().me?.displayName ?? '') })}>
              Angaben hinzufügen
            </button>
          </>
        )}
      </Card>

      <Card title="Business-Modus beenden">
        <p className="small muted" style={{ marginTop: 0 }}>
          Dein Konto wird wieder ein privates Konto. Das geht nur, wenn keine Bestellungen mehr offen sind.
        </p>
        <button className="btn danger small" onClick={() => void endBusiness()}>
          <Trash2 size={15} /> Business-Modus beenden
        </button>
      </Card>
    </div>
  );
}

function HoursEditor({ hours, zones, onChange }: { hours: Hours; zones: string[]; onChange: (h: Hours) => void }) {
  const tz = hours.timezone || browserTz();
  const setDay = (k: DayKey, slots: Slot[]) => {
    const next: Hours = { ...hours, timezone: tz };
    if (slots.length) next[k] = slots;
    else delete next[k];
    onChange(next);
  };
  const copyMonday = () => {
    const mon = hours.mon ?? [];
    const next: Hours = { ...hours, timezone: tz };
    for (const k of ['tue', 'wed', 'thu', 'fri'] as DayKey[]) {
      if (mon.length) next[k] = mon.map((s) => [...s] as Slot);
      else delete next[k];
    }
    onChange(next);
  };
  // <input type="time"> cannot show 24:00, so midnight is edited as 00:00 and stored as 24:00
  const shown = (t: string) => (t === '24:00' ? '00:00' : t);
  const stored = (t: string, isEnd: boolean) => (isEnd && t === '00:00' ? '24:00' : t);

  return (
    <>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
        <label htmlFor="bp-tz" className="small">
          Zeitzone
        </label>
        <select id="bp-tz" className="select small-select" value={tz} onChange={(e) => onChange({ ...hours, timezone: e.target.value })}>
          {(zones.includes(tz) ? zones : [tz, ...zones]).map((z) => (
            <option key={z} value={z}>
              {z.replace(/_/g, ' ')}
            </option>
          ))}
        </select>
        <span className="grow" />
        <button className="btn ghost small" onClick={copyMonday} disabled={!hours.mon?.length}>
          <Copy size={15} /> Montag auf Di–Fr übertragen
        </button>
      </div>
      {!hasHours(hours) && (
        <p className="small muted" style={{ marginTop: 0 }}>
          <Clock size={15} style={{ verticalAlign: -3 }} /> Ohne Öffnungszeiten gilt dein Unternehmen als jederzeit erreichbar; eine Abwesenheitsnotiz „außerhalb der Öffnungszeiten“ wird dann nie gesendet.
        </p>
      )}
      <ul className="hours-editor">
        {DAYS.map(([k, long]) => {
          const slots = hours[k] ?? [];
          const err = dayError(slots);
          return (
            <li key={k}>
              <div className="hours-day">
                <Toggle on={slots.length > 0} onChange={(on) => setDay(k, on ? [['09:00', '18:00']] : [])} label={`${long} geöffnet`} />
                <span>{long}</span>
              </div>
              <div className="hours-slots">
                {!slots.length && <span className="muted small">Geschlossen</span>}
                {slots.map(([a, b], i) => (
                  <div key={i} className="hours-slot">
                    <input type="time" className="input" value={shown(a)} onChange={(e) => setDay(k, slots.map((s, j) => (j === i ? [stored(e.target.value, false), s[1]] : s)))} aria-label={`${long}, Zeitraum ${i + 1}, von`} required />
                    <span aria-hidden>–</span>
                    <input type="time" className="input" value={shown(b)} onChange={(e) => setDay(k, slots.map((s, j) => (j === i ? [s[0], stored(e.target.value, true)] : s)))} aria-label={`${long}, Zeitraum ${i + 1}, bis`} required />
                    <button className="icon-btn" onClick={() => setDay(k, slots.filter((_, j) => j !== i))} aria-label={`${long}, Zeitraum ${i + 1} entfernen`}>
                      <X size={16} />
                    </button>
                  </div>
                ))}
                {slots.length > 0 && slots.length < 4 && (
                  <button className="link-btn small" onClick={() => setDay(k, [...slots, [slots[slots.length - 1][1] === '24:00' ? '23:00' : slots[slots.length - 1][1], '24:00']])}>
                    <Plus size={13} style={{ verticalAlign: -2 }} /> Zeitraum
                  </button>
                )}
                {err && (
                  <span className="hint danger-text" role="alert">
                    {err}
                  </span>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <p className="tiny muted" style={{ marginBottom: 0 }}>
        Für „bis Mitternacht“ trage 00:00 als Ende ein. Zeiträume über Mitternacht hinaus teilst du auf zwei Tage auf.
      </p>
    </>
  );
}

/* ───────────────────────── Automatic messages ───────────────────────── */

const SHORTCUT_RE = /^[a-z0-9_-]{1,25}$/i;

export function AutoMessages() {
  const nav = useNavigate();
  const { profile, saveProfile } = useBiz();
  const [greeting, setGreeting] = useState(profile?.greeting ?? { enabled: false, text: '' });
  const [away, setAway] = useState(profile?.away ?? { enabled: false, text: '', mode: 'outside_hours' as const });
  const [replies, setReplies] = useState(profile?.quickReplies ?? []);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!profile) return;
    setGreeting(profile.greeting);
    setAway(profile.away);
    setReplies(profile.quickReplies);
  }, [profile]);
  if (!profile) return <Loading />;

  const dup = (s: string, i: number) => replies.some((r, j) => j !== i && r.shortcut.toLowerCase() === s.toLowerCase());
  const replyError = replies.map((r, i) => (!SHORTCUT_RE.test(r.shortcut) ? 'Nur Buchstaben, Ziffern, „-“ und „_“ (max. 25 Zeichen).' : dup(r.shortcut, i) ? 'Dieses Kürzel gibt es schon.' : !r.text.trim() ? 'Bitte einen Text eingeben.' : null));
  const invalid = (greeting.enabled && !greeting.text.trim()) || (away.enabled && !away.text.trim()) || replyError.some(Boolean);
  const dirty = JSON.stringify({ greeting, away, replies }) !== JSON.stringify({ greeting: profile.greeting, away: profile.away, replies: profile.quickReplies });
  const save = async () => {
    setBusy(true);
    const ok = await saveProfile({ greeting, away, quickReplies: replies.map((r) => ({ shortcut: r.shortcut.trim(), text: r.text.trim() })) });
    setBusy(false);
    if (ok) toast('Gespeichert', 'success');
  };

  return (
    <div className="admin-page form-page">
      <div className="notice warn">
        <AlertTriangle size={18} />
        <span>
          Begrüßung und Abwesenheitsnotiz sendet der Server in deinem Namen. Sie sind als automatische Nachricht gekennzeichnet und <b>nicht Ende-zu-Ende-verschlüsselt</b> – schreibe nichts Vertrauliches hinein.
        </span>
      </div>

      <Card title="Begrüßung" actions={<Toggle on={greeting.enabled} onChange={(v) => setGreeting({ ...greeting, enabled: v })} label="Begrüßung aktivieren" />}>
        <p className="small muted" style={{ marginTop: 0 }}>
          Wird gesendet, wenn dir jemand zum ersten Mal schreibt oder sich 14 Tage nicht gemeldet hat.
        </p>
        <textarea
          className="textarea"
          rows={3}
          maxLength={1000}
          value={greeting.text}
          onChange={(e) => setGreeting({ ...greeting, text: e.target.value })}
          placeholder={`Hallo! Danke für deine Nachricht an ${profile.name}. Wir melden uns so schnell wie möglich.`}
          aria-label="Text der Begrüßung"
          aria-invalid={greeting.enabled && !greeting.text.trim()}
        />
        {greeting.enabled && !greeting.text.trim() && <span className="hint danger-text">Bitte einen Text eingeben oder die Begrüßung ausschalten.</span>}
        {greeting.text.trim() && <AutoPreview text={greeting.text} />}
      </Card>

      <Card title="Abwesenheitsnotiz" actions={<Toggle on={away.enabled} onChange={(v) => setAway({ ...away, enabled: v })} label="Abwesenheitsnotiz aktivieren" />}>
        <div className="segmented" role="radiogroup" aria-label="Wann senden?">
          {(
            [
              ['outside_hours', 'Außerhalb der Öffnungszeiten'],
              ['always', 'Immer'],
            ] as const
          ).map(([v, l]) => (
            <button key={v} role="radio" aria-checked={away.mode === v} className={away.mode === v ? 'active' : ''} onClick={() => setAway({ ...away, mode: v })}>
              {l}
            </button>
          ))}
        </div>
        {away.mode === 'outside_hours' && !hasHours(profile.hours) && (
          <p className="small" style={{ margin: '8px 0 0' }}>
            <AlertTriangle size={15} className="warn-ic" style={{ verticalAlign: -3 }} /> Du hast keine Öffnungszeiten eingetragen, daher wird die Notiz nie gesendet.{' '}
            <button className="link-btn" onClick={() => nav('/business/profile')}>
              Öffnungszeiten eintragen
            </button>
          </p>
        )}
        <p className="small muted">Höchstens einmal alle 6 Stunden pro Kunde.</p>
        <textarea
          className="textarea"
          rows={3}
          maxLength={1000}
          value={away.text}
          onChange={(e) => setAway({ ...away, text: e.target.value })}
          placeholder="Wir sind gerade nicht da. Wir antworten dir, sobald wir wieder geöffnet haben."
          aria-label="Text der Abwesenheitsnotiz"
          aria-invalid={away.enabled && !away.text.trim()}
        />
        {away.enabled && !away.text.trim() && <span className="hint danger-text">Bitte einen Text eingeben oder die Notiz ausschalten.</span>}
        {away.text.trim() && <AutoPreview text={away.text} />}
      </Card>

      <Card title={`Schnellantworten (${replies.length}/50)`}>
        <p className="small muted" style={{ marginTop: 0 }}>
          Tippe im Chat „/“ und das Kürzel, um eine Antwort einzufügen. Schnellantworten werden wie jede Nachricht Ende-zu-Ende-verschlüsselt gesendet; die Vorlagen selbst liegen in deinem Unternehmensprofil.
        </p>
        <ul className="plain-list quick-replies">
          {replies.map((r, i) => (
            <li key={i}>
              <div className="row" style={{ gap: 6 }}>
                <span className="qr-slash" aria-hidden>
                  /
                </span>
                <input
                  className="input small-input"
                  value={r.shortcut}
                  maxLength={25}
                  placeholder="kuerzel"
                  onChange={(e) => setReplies(replies.map((x, j) => (j === i ? { ...x, shortcut: e.target.value.replace(/\s/g, '') } : x)))}
                  aria-label={`Kürzel ${i + 1}`}
                  aria-invalid={!!replyError[i]}
                  style={{ width: 160 }}
                />
                <span className="grow" />
                <button className="icon-btn" onClick={() => setReplies(replies.filter((_, j) => j !== i))} aria-label={`Schnellantwort /${r.shortcut} löschen`}>
                  <Trash2 size={16} />
                </button>
              </div>
              <textarea
                className="textarea"
                rows={2}
                maxLength={2000}
                value={r.text}
                onChange={(e) => setReplies(replies.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))}
                aria-label={`Text für /${r.shortcut}`}
              />
              {replyError[i] && <span className="hint danger-text">{replyError[i]}</span>}
            </li>
          ))}
        </ul>
        {replies.length < 50 && (
          <button className="btn secondary small" onClick={() => setReplies([...replies, { shortcut: '', text: '' }])}>
            <Plus size={15} /> Schnellantwort
          </button>
        )}
      </Card>

      <div className="sticky-save">
        <span className="grow" />
        <button className="btn secondary" disabled={!dirty || busy} onClick={() => (setGreeting(profile.greeting), setAway(profile.away), setReplies(profile.quickReplies))}>
          Verwerfen
        </button>
        <button className="btn" disabled={!dirty || invalid || busy} onClick={() => void save()}>
          {busy && <Spinner size={16} />} Speichern
        </button>
      </div>
    </div>
  );
}

function AutoPreview({ text }: { text: string }) {
  return (
    <div className="auto-preview" aria-label="Vorschau">
      <div className="bubble in">
        <div className="tiny muted">Automatische Nachricht</div>
        <div style={{ whiteSpace: 'pre-wrap' }}>{text}</div>
      </div>
    </div>
  );
}

/* ───────────────────────── Verification ───────────────────────── */

interface VerificationState {
  status: 'pending' | 'approved' | 'rejected';
  legalName: string;
  reviewerNote: string | null;
  createdAt: string;
  decidedAt: string | null;
}

export function Verification() {
  const { profile, reload } = useBiz();
  const v = useLoad(() => api<VerificationState | null>('/business/verification'), []);
  const [legalName, setLegalName] = useState('');
  const [website, setWebsite] = useState(profile?.website ?? '');
  const [email, setEmail] = useState(profile?.email ?? '');
  const [evidence, setEvidence] = useState('');
  const [busy, setBusy] = useState(false);
  if (!profile) return <Loading />;
  if (v.error) return <LoadError error={v.error} retry={v.reload} />;
  if (v.loading && !v.data) return <Loading />;

  if (profile.verified)
    return (
      <div className="admin-page form-page">
        <div className="biz-hero">
          <BadgeCheck size={40} className="brand-text" />
          <h2>{profile.name} ist verifiziert</h2>
          <p className="muted">Kundschaft sieht das Abzeichen neben deinem Namen. Wenn sich Name oder Rechtsform ändern, wende dich an den Support.</p>
        </div>
      </div>
    );

  const web = normalizeUrl(website);
  const errors = {
    legalName: legalName.trim().length < 2 ? 'Bitte den vollständigen rechtlichen Namen angeben.' : null,
    website: validUrl(web) ? null : 'Bitte eine gültige Adresse eingeben.',
    email: email.trim() && !EMAIL_RE.test(email.trim()) ? 'Bitte eine gültige E-Mail-Adresse eingeben.' : null,
  };
  const submit = async () => {
    setBusy(true);
    try {
      await api('/business/verification', { body: { legalName: legalName.trim(), website: web ?? undefined, contactEmail: email.trim() || undefined, evidence: evidence.trim() } });
      toast('Antrag eingereicht', 'success');
      v.reload();
      reload();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const last = v.data;
  return (
    <div className="admin-page form-page">
      {last?.status === 'pending' ? (
        <div className="biz-hero">
          <Clock size={36} />
          <h2>Antrag in Prüfung</h2>
          <p className="muted">
            Eingereicht am {fmtDate(last.createdAt)} für „{last.legalName}“. Das Verda-Team prüft die Angaben und meldet sich, meist innerhalb weniger Werktage.
          </p>
        </div>
      ) : (
        <>
          {last?.status === 'rejected' && (
            <div className="notice error" role="status">
              <AlertTriangle size={18} />
              <span>
                Dein letzter Antrag vom {fmtDate(last.createdAt)} wurde abgelehnt{last.reviewerNote ? `: „${last.reviewerNote}“` : '.'} Du kannst einen neuen Antrag stellen.
              </span>
            </div>
          )}
          <Card title="Verifizierung beantragen">
            <p className="small muted" style={{ marginTop: 0 }}>
              Verifizierte Unternehmen erhalten ein Abzeichen, an dem Kundschaft echte Unternehmen erkennt. Deine Angaben sieht nur das Verda-Team zur Prüfung.
            </p>
            <div className="field">
              <label htmlFor="vf-legal">Rechtlicher Name (wie im Handelsregister oder Gewerbeschein)</label>
              <input id="vf-legal" className="input" maxLength={200} value={legalName} onChange={(e) => setLegalName(e.target.value)} placeholder="Muster GmbH" />
            </div>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="vf-web">Website mit Impressum</label>
                <input id="vf-web" className="input" inputMode="url" value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="https://…" aria-invalid={!!errors.website} />
                {errors.website && <span className="hint danger-text">{errors.website}</span>}
              </div>
              <div className="field">
                <label htmlFor="vf-mail">Geschäftliche E-Mail</label>
                <input id="vf-mail" className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={!!errors.email} />
                {errors.email && <span className="hint danger-text">{errors.email}</span>}
              </div>
            </div>
            <div className="field">
              <label htmlFor="vf-ev">Nachweise</label>
              <textarea
                id="vf-ev"
                className="textarea"
                rows={4}
                maxLength={4000}
                value={evidence}
                onChange={(e) => setEvidence(e.target.value)}
                placeholder="z. B. Handelsregisternummer, USt-IdNr., Link zum Impressum oder zu einem Branchenverzeichnis"
              />
            </div>
            <button className="btn" disabled={busy || !!errors.legalName || !!errors.website || !!errors.email} onClick={() => void submit()}>
              {busy && <Spinner size={16} />} Antrag einreichen
            </button>
          </Card>
        </>
      )}
      <Card title="Dein öffentliches Profil">
        <dl className="kv">
          <dt>Name</dt>
          <dd>{profile.name}</dd>
          <dt>Kategorie</dt>
          <dd>{profile.category || '–'}</dd>
          <dt>Adresse</dt>
          <dd>{profile.address || '–'}</dd>
          <dt>Öffnungszeiten</dt>
          <dd>{hasHours(profile.hours) ? DAYS.map(([k, , short]) => `${short} ${slotsText(profile.hours[k])}`).join(' · ') : 'Nicht angegeben'}</dd>
        </dl>
        <p className="tiny muted" style={{ marginBottom: 0 }}>
          Vollständige Angaben beschleunigen die Prüfung.
        </p>
      </Card>
    </div>
  );
}
