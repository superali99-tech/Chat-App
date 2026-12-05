import { useState, type CSSProperties, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, Check, ChevronRight, Crown, Music, Palette, Pin, SmilePlus, Sparkles, Sticker } from 'lucide-react';
import { useApp, toast } from '../../lib/store';
import { fmtDate } from '../../lib/format';
import {
  ACCENTS,
  DEFAULT_REACTIONS,
  applyAccent,
  endPlusTrial,
  openPlusUpsell,
  requirePlus,
  setPlusRenewal,
  startPlusTrial,
  subscribePlus,
  useAccent,
  usePlus,
  usePlusCheckout,
  usePlusUpsell,
  useQuickReactions,
  type PlusReason,
} from '../../lib/plus';
import { Modal, Spinner, confirmDialog } from '../../components/ui';
import { EmojiPicker } from '../../components/EmojiPicker';
import { saveSettings } from '../settings/sections/common';
import { useUnlock, XMAS_ACCENT } from '../../lib/advent';
import { PREMIUM_STICKER_COUNT, SHOWCASE, STICKER_PACKS, stickerUrl } from './stickers';

/** The small golden crown next to the names of people with Verda Plus. */
export function PlusCrown({ size, title = 'Verda Plus' }: { size?: number; title?: string }) {
  return (
    <span className="plus-crown" style={size ? { fontSize: size } : undefined} title={title} aria-label={title} role="img">
      <Crown strokeWidth={2.6} />
    </span>
  );
}

const SOURCE: Record<string, string> = { trial: 'Testzeitraum', stripe: 'Abo', admin: 'Geschenk vom Verda-Team', advent: 'Geschenk aus dem Adventskalender' };

function trialLabel(days: number) {
  if (days === 30 || days === 31) return '1 Monat kostenlos testen';
  if (days % 7 === 0 && days <= 28) return `${days / 7} ${days === 7 ? 'Woche' : 'Wochen'} kostenlos testen`;
  return `${days} Tage kostenlos testen`;
}

interface Feature {
  key: string;
  icon: ReactNode;
  tint: string;
  title: string;
  text: string;
  extra?: ReactNode;
  /** with Plus: where tapping the feature leads */
  open?: () => void;
}

function useFeatures(open: { accent: () => void; reactions: () => void }): Feature[] {
  const nav = useNavigate();
  const ai = useApp((s) => !!s.config?.integrations.ai && s.config.features?.ai !== false);
  return [
    {
      key: 'stickers',
      icon: <Sticker />,
      tint: '#f59e0b',
      title: 'Premium-Sticker',
      text: `${STICKER_PACKS.filter((p) => p.premium).length} exklusive 3D-Pakete mit ${PREMIUM_STICKER_COUNT} Stickern: Tiere, Party, Liebe, Essen und Gefühle.`,
      extra: (
        <span className="peek">
          {SHOWCASE.map((src) => (
            <img key={src} src={src} alt="" loading="lazy" />
          ))}
        </span>
      ),
      open: () => toast('Öffne einen Chat und tippe auf ＋ → Sticker.'),
    },
    {
      key: 'colors',
      icon: <Palette />,
      tint: '#8b5cf6',
      title: 'App-Farben',
      text: `${ACCENTS.length - 1} exklusive Farben für Buttons, Sprechblasen und Navigation.`,
      extra: (
        <span className="plus-swatches">
          {ACCENTS.slice(1).map((a) => (
            <i key={a.id} style={{ background: `linear-gradient(135deg, ${a.swatch[0]}, ${a.swatch[1]})` }} />
          ))}
        </span>
      ),
      open: open.accent,
    },
    { key: 'pins', icon: <Pin />, tint: '#0ea5e9', title: 'Mehr angeheftete Chats', text: 'Hefte bis zu 20 statt 5 Chats oben in deiner Liste an.' },
    { key: 'reactions', icon: <SmilePlus />, tint: '#ec4899', title: 'Eigene Schnellreaktionen', text: 'Lege deine sechs Lieblings-Emojis für Reaktionen fest.', open: open.reactions },
    { key: 'tones', icon: <Music />, tint: '#ef4444', title: 'Exklusive Töne', text: 'Vier besondere Benachrichtigungstöne: Kristall, Aurora, Harfe und Blubb.', open: () => nav('/settings/notifications') },
    ...(ai ? [{ key: 'ai', icon: <Sparkles />, tint: '#a855f7', title: '3× mehr KI', text: 'Dreimal so viele Anfragen an den KI-Assistenten pro Tag.', open: () => nav('/ai') }] : []),
    { key: 'crown', icon: <Crown />, tint: '#d97706', title: 'Plus-Krone', text: 'Eine kleine Krone neben deinem Namen zeigt, dass du Verda unterstützt.', open: () => nav('/settings/profile') },
  ];
}

/** Settings → Verda Plus: the offer, or the membership with what it unlocks. */
export function PlusSection() {
  const me = useApp((s) => s.me);
  const { offered, active, state, offer, hidden } = usePlus();
  const [busy, setBusy] = useState<null | 'trial' | 'pay' | 'renew' | 'end'>(null);
  const [welcome, setWelcome] = useState(false);
  const { waiting, welcome: paid } = usePlusCheckout();
  const [modal, setModal] = useState<null | 'accent' | 'reactions'>(null);
  const features = useFeatures({ accent: () => setModal('accent'), reactions: () => setModal('reactions') });

  if (!me) return null;
  if (hidden)
    return (
      <div className="settings-page">
        <p className="setting-note">Verda Plus ist auf diesem Server nicht verfügbar.</p>
      </div>
    );
  if (!offered || !offer || !state) return <PlusPreview features={features} />;

  const trial = async () => {
    setBusy('trial');
    if (await startPlusTrial()) setWelcome(true);
    setBusy(null);
  };
  const pay = async () => {
    setBusy('pay');
    // once the payment page is open, "Warte auf deine Zahlung …" shows under the buttons
    if ((await subscribePlus()) === 'active') setWelcome(true);
    setBusy(null);
  };
  const endTrial = async () => {
    if (
      !(await confirmDialog(
        'Testzeitraum beenden?',
        'Verda Plus endet sofort: Premium-Sticker, App-Farben und deine eigenen Schnellreaktionen sind dann wieder gesperrt. Einen zweiten Testzeitraum gibt es nicht – abonnieren kannst du jederzeit.',
        { confirmLabel: 'Jetzt beenden', danger: true },
      ))
    )
      return;
    setBusy('end');
    if (await endPlusTrial()) toast('Testzeitraum beendet', 'success');
    setBusy(null);
  };
  const renewal = async (renew: boolean) => {
    if (!renew && !(await confirmDialog('Abo kündigen?', `Verda Plus bleibt bis ${fmtDate(state.until)} aktiv und endet dann. Bis dahin kannst du die Kündigung jederzeit zurücknehmen.`, { confirmLabel: 'Kündigen', danger: true }))) return;
    setBusy('renew');
    if (await setPlusRenewal(renew)) toast(renew ? 'Dein Abo läuft weiter' : 'Abo gekündigt', 'success');
    setBusy(null);
  };

  return (
    <div className="plus-page">
      <PlusHero text={active ? 'Danke, dass du Verda unterstützt! Alle Premium-Funktionen sind für dich freigeschaltet.' : PITCH}>
        {active && (
          <div className="status">
            <Check size={15} strokeWidth={3} /> Aktiv bis {fmtDate(state.until)}
            {state.source ? ` · ${SOURCE[state.source] ?? ''}` : ''}
          </div>
        )}
      </PlusHero>

      {!active && <PlusPrice offer={offer} />}

      <div className="plus-section-title">{active ? 'Deine Vorteile' : 'Das bekommst du'}</div>
      <div className="plus-features">
        {features.map((f) => (
          <button key={f.key} className="plus-feature" style={{ '--tile': f.tint } as CSSProperties} onClick={() => (active ? f.open?.() : undefined)} tabIndex={active && f.open ? 0 : -1}>
            <span className="ic">{f.icon}</span>
            <span style={{ flex: 1, minWidth: 0 }}>
              <b>{f.title}</b>
              <span className="d">{f.text}</span>
              {f.extra}
            </span>
            {active && f.open && <ChevronRight size={18} className="go" />}
          </button>
        ))}
      </div>

      {active && (
        <div className="settings-group plus-manage">
          <div className="section-title">Mitgliedschaft</div>
          <div className="setting">
            <span className="txt">
              <div>{state.source === 'trial' ? 'Kostenloser Testzeitraum' : state.source === 'stripe' ? 'Monatsabo' : state.source === 'advent' ? 'Geschenk aus dem Adventskalender' : 'Verda Plus'}</div>
              <div className="sub">
                {state.cancelAtPeriodEnd
                  ? `Gekündigt – endet am ${fmtDate(state.until)}`
                  : state.source === 'stripe'
                    ? `Verlängert sich am ${fmtDate(state.until)}`
                    : `Endet am ${fmtDate(state.until)} von selbst – es wird nichts berechnet`}
              </div>
            </span>
          </div>
          {(state.source === 'trial' || state.source === 'advent') && offer.payments && (
            <div className="setting">
              <span className="txt">
                <div>{state.source === 'trial' ? 'Plus nach dem Test behalten' : 'Plus danach behalten'}</div>
                <div className="sub">
                  {waiting
                    ? 'Warte auf deine Zahlung …'
                    : // the server lets the first payment wait for the end of the trial when that is two days or more away
                      `${state.until && new Date(state.until).getTime() > Date.now() + 49 * 3_600_000 ? `Ab ${fmtDate(state.until)} ` : ''}${offer.price} pro Monat · jederzeit kündbar`}
                </div>
              </span>
              <button className="btn small gold" disabled={!!busy} onClick={() => void pay()}>
                {busy === 'pay' ? <Spinner size={14} /> : 'Abonnieren'}
              </button>
            </div>
          )}
          {state.source === 'trial' && (
            <div className="setting">
              <span className="txt">
                <div>Testzeitraum beenden</div>
                <div className="sub">Plus endet sofort – es wird nichts berechnet.</div>
              </span>
              <button className="btn small secondary" disabled={!!busy} onClick={() => void endTrial()}>
                {busy === 'end' ? <Spinner size={14} /> : 'Beenden'}
              </button>
            </div>
          )}
          {state.source === 'stripe' && (
            <div className="setting">
              <span className="txt">
                <div>{state.cancelAtPeriodEnd ? 'Kündigung zurücknehmen' : 'Abo kündigen'}</div>
                <div className="sub">{state.cancelAtPeriodEnd ? 'Dein Abo läuft dann einfach weiter.' : 'Plus bleibt bis zum Ende des bezahlten Monats aktiv.'}</div>
              </span>
              <button className={`btn small ${state.cancelAtPeriodEnd ? '' : 'secondary'}`} disabled={!!busy} onClick={() => void renewal(state.cancelAtPeriodEnd)}>
                {busy === 'renew' ? <Spinner size={14} /> : state.cancelAtPeriodEnd ? 'Weiterlaufen lassen' : 'Kündigen'}
              </button>
            </div>
          )}
        </div>
      )}

      <p className="plus-legal">
        {offer.payments
          ? `${
              promoOf(offer)
                ? `Im ${offer.promo!.label} kostet das Abo ${offer.price} statt ${offer.regularPrice} pro Monat – wer bis ${lastDay(offer.promo!.until)} abonniert, behält diesen Preis, solange das Abo läuft. `
                : `Das Abo kostet ${offer.price} pro Monat. `
            }Es verlängert sich jeden Monat automatisch, bis du es kündigst. Du kannst jederzeit zum Ende des bezahlten Monats kündigen. Bezahlt wird sicher über Stripe. `
          : ''}
        {state.trialAvailable ? `Der kostenlose Testzeitraum (${offer.trialDays} Tage) endet von selbst – es wird nichts berechnet und kein Zahlungsmittel benötigt. ` : ''}
        Premium-Sticker: Fluent Emoji von Microsoft (MIT-Lizenz).
      </p>

      {!active && (
        <div className="plus-cta">
          {state.trialAvailable && (
            <button className="btn gold large block" disabled={!!busy} onClick={() => void trial()}>
              {busy === 'trial' ? <Spinner size={18} /> : <Crown size={19} strokeWidth={2.4} />} {trialLabel(offer.trialDays)}
            </button>
          )}
          {offer.payments && (
            <button className={`btn large block ${state.trialAvailable ? 'secondary' : 'gold'}`} disabled={!!busy} onClick={() => void pay()}>
              {busy === 'pay' ? <Spinner size={18} /> : null} Zahlungspflichtig abonnieren
            </button>
          )}
          {!state.trialAvailable && !offer.payments && (
            <button className="btn large block unavailable" disabled>
              <Crown size={19} strokeWidth={2.4} /> Abonnieren
            </button>
          )}
          {waiting ? (
            <div className="fine plus-waiting">
              <Spinner size={14} /> Warte auf deine Zahlung … Sobald sie da ist, ist Plus hier sofort aktiv.
            </div>
          ) : (
            <div className="fine">
              {state.trialAvailable
                ? 'Ohne Zahlungsmittel · endet automatisch'
                : offer.payments
                  ? `${promoOf(offer) ? `Nur ${offer.price} statt ${offer.regularPrice}` : offer.price} pro Monat · jederzeit kündbar`
                  : 'Bezahlen ist auf diesem Server noch nicht eingerichtet.'}
            </div>
          )}
        </div>
      )}

      {(welcome || paid) && (
        <PlusWelcome
          onClose={() => {
            setWelcome(false);
            usePlusCheckout.setState({ welcome: false });
          }}
        />
      )}
      {modal === 'accent' && <AccentModal onClose={() => setModal(null)} />}
      {modal === 'reactions' && <ReactionsModal onClose={() => setModal(null)} />}
    </div>
  );
}

const PITCH = 'Mehr Ausdruck, mehr Farbe, mehr Möglichkeiten – und du unterstützt einen sicheren Messenger ohne Werbung.';

type Offer = NonNullable<ReturnType<typeof usePlus>['offer']>;

/** The offer while it runs (and is cheaper than the regular price). */
const promoOf = (offer: Offer | null) => (offer?.promo && offer.regularPrice && offer.regularPrice !== offer.price ? offer.promo : null);

/** The last day of an offer that ends at `until` (e.g. midnight after 31 December): "31.12." */
const lastDay = (until: string) => new Date(Date.parse(until) - 1).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });

/** The price of Plus: during an offer the offer's price, the regular one crossed out, and until when it runs. */
function PlusPrice({ offer }: { offer: Offer }) {
  const promo = promoOf(offer);
  return (
    <div className={`plus-price${promo ? ' promo' : ''}`}>
      {promo && (
        <div className="tag">
          <span aria-hidden>🎄</span> {promo.label} · nur bis {lastDay(promo.until)}
        </div>
      )}
      <div className="amount">
        <b>{offer.price}</b>
        {promo && <s aria-label={`statt ${offer.regularPrice}`}>{offer.regularPrice}</s>}
        <span>pro Monat</span>
      </div>
      <div className="note">{promo ? `Wer jetzt abonniert, behält den ${/weihnacht/i.test(promo.label) ? 'Weihnachtspreis' : 'Angebotspreis'}.` : 'Jederzeit kündbar.'}</div>
    </div>
  );
}

function PlusHero({ text, children }: { text: string; children?: ReactNode }) {
  return (
    <div className="plus-hero">
      <img className="floater f1" src={stickerUrl('animals', 'unicorn')} alt="" />
      <img className="floater f2" src={stickerUrl('party', 'partying')} alt="" />
      <img className="floater f3" src={stickerUrl('love', 'heart-fire')} alt="" />
      <img className="floater f4" src={stickerUrl('food', 'donut')} alt="" />
      <div className="orb">
        <Crown size={44} strokeWidth={2.2} />
      </div>
      <h1>
        Verda <em>Plus</em>
      </h1>
      <p>{text}</p>
      {children}
    </div>
  );
}

/** While the server does not offer Plus yet (it still needs its update): what Plus brings, and what it waits for. */
function PlusPreview({ features }: { features: Feature[] }) {
  return (
    <div className="plus-page">
      <PlusHero text={PITCH} />
      <div className="plus-section-title">Das bekommst du</div>
      <div className="plus-features">
        {features.map((f) => (
          <div key={f.key} className="plus-feature" style={{ '--tile': f.tint } as CSSProperties}>
            <span className="ic">{f.icon}</span>
            <span style={{ flex: 1, minWidth: 0 }}>
              <b>{f.title}</b>
              <span className="d">{f.text}</span>
              {f.extra}
            </span>
          </div>
        ))}
      </div>
      <div className="plus-cta">
        <button className="btn large block unavailable" disabled>
          <Crown size={19} strokeWidth={2.4} /> Wartet auf das Server-Update
        </button>
        <div className="fine">Verda Plus ist fertig eingebaut. Sobald dein Verda-Server aktualisiert ist, kannst du es hier testen und abonnieren.</div>
      </div>
    </div>
  );
}

function PlusWelcome({ onClose }: { onClose: () => void }) {
  const until = useApp((s) => s.me?.plus?.until ?? null);
  return (
    <Modal onClose={onClose}>
      <div className="plus-upsell">
        <div className="orb">
          <Crown size={36} strokeWidth={2.2} />
        </div>
        <h3>Willkommen bei Verda Plus!</h3>
        <p>Alle Premium-Funktionen sind jetzt freigeschaltet{until ? ` – bis ${fmtDate(until)}` : ''}. Probier gleich die neuen Sticker und App-Farben aus.</p>
        <div className="peek">
          {SHOWCASE.slice(0, 4).map((src) => (
            <img key={src} src={src} alt="" />
          ))}
        </div>
        <div className="actions">
          <button className="btn gold large block" onClick={onClose}>
            Los geht's
          </button>
        </div>
      </div>
    </Modal>
  );
}

/** Settings → Abos: the subscriptions of this account (today: Verda Plus). */
export function SubscriptionsSection() {
  const nav = useNavigate();
  const { offered, active, state, offer, hidden } = usePlus();
  if (hidden)
    return (
      <div className="settings-page">
        <p className="setting-note">Du hast keine Abos.</p>
      </div>
    );
  if (!offered || !state || !offer)
    return (
      <div className="settings-page">
        <PlusPromo />
        <div className="settings-group">
          <div className="section-title">Deine Abos</div>
          <button className="setting" onClick={() => nav('/settings/plus')}>
            <span className="ic" style={{ '--tile': '#d97706', '--tile-fg': '#fff' } as CSSProperties}>
              <Crown size={20} />
            </span>
            <span className="txt">
              <div>Verda Plus</div>
              <div className="sub">Wartet auf das Server-Update</div>
            </span>
            <ChevronRight size={18} className="muted" />
          </button>
        </div>
        <p className="setting-note">Du hast noch keine Abos.</p>
      </div>
    );
  return (
    <div className="settings-page">
      <PlusPromo />
      <div className="settings-group">
        <div className="section-title">Deine Abos</div>
        <button className="setting" onClick={() => nav('/settings/plus')}>
          <span className="ic" style={{ '--tile': '#d97706', '--tile-fg': '#fff' } as CSSProperties}>
            <Crown size={20} />
          </span>
          <span className="txt">
            <div>Verda Plus</div>
            <div className="sub">
              {active
                ? `${state.source === 'trial' ? 'Testzeitraum' : state.source === 'stripe' ? 'Monatsabo' : 'Geschenk'} · ${state.cancelAtPeriodEnd ? 'endet' : 'aktiv bis'} ${fmtDate(state.until)}`
                : state.trialAvailable
                  ? `Nicht abonniert · ${offer.trialDays} Tage kostenlos testen`
                  : 'Nicht abonniert'}
            </div>
          </span>
          <ChevronRight size={18} className="muted" />
        </button>
      </div>
      <p className="setting-note">Abos verwaltest du hier in Verda. Bezahlte Abos laufen über Stripe; die Rechnungen kommen per E-Mail von Stripe.</p>
    </div>
  );
}

/** Card at the top of the settings: leads to the offer, or shows the membership. */
export function PlusPromo() {
  const nav = useNavigate();
  const { offered, active, state, offer, hidden } = usePlus();
  if (hidden) return null;
  if (!offered || !state || !offer)
    return (
      <button className="plus-promo" onClick={() => nav('/settings/plus')}>
        <span className="orb">
          <Crown size={24} strokeWidth={2.3} />
        </span>
        <span className="txt">
          <div className="t">Verda Plus</div>
          <div className="s">Premium-Sticker, App-Farben und mehr</div>
        </span>
        <span className="pill">Neu</span>
      </button>
    );
  return (
    <button className="plus-promo" onClick={() => nav('/settings/plus')}>
      <span className="orb">
        <Crown size={24} strokeWidth={2.3} />
      </span>
      <span className="txt">
        <div className="t">Verda Plus</div>
        <div className="s">
          {active
            ? `Aktiv bis ${fmtDate(state.until)} · Vorteile ansehen`
            : promoOf(offer)
              ? `🎄 ${offer.promo!.label}: ${offer.price} statt ${offer.regularPrice}`
              : 'Premium-Sticker, App-Farben und mehr'}
        </div>
      </span>
      {!active && <span className="pill">{state.trialAvailable ? (offer.trialDays >= 28 && offer.trialDays <= 31 ? '1 Monat gratis' : `${offer.trialDays} Tage gratis`) : offer.price}</span>}
      {active && <ChevronRight size={20} />}
    </button>
  );
}

const UPSELL: Record<PlusReason, { title: string; text: string; icon: ReactNode }> = {
  stickers: { title: 'Premium-Sticker', text: `Diese Sticker gibt es mit Verda Plus – zusammen mit ${PREMIUM_STICKER_COUNT} weiteren in 5 exklusiven Paketen.`, icon: <Sticker size={34} /> },
  colors: { title: 'App-Farben', text: 'Gib Verda deine Lieblingsfarbe: exklusive Farben für Buttons, Sprechblasen und Navigation.', icon: <Palette size={34} /> },
  pins: { title: 'Mehr angeheftete Chats', text: 'Ohne Plus kannst du 5 Chats anheften – mit Verda Plus bis zu 20.', icon: <Pin size={34} /> },
  reactions: { title: 'Eigene Schnellreaktionen', text: 'Lege mit Verda Plus deine sechs Lieblings-Emojis für Reaktionen fest.', icon: <SmilePlus size={34} /> },
  tones: { title: 'Exklusive Töne', text: 'Kristall, Aurora, Harfe und Blubb – besondere Benachrichtigungstöne mit Verda Plus.', icon: <Bell size={34} /> },
  ai: { title: 'Mehr KI', text: 'Mit Verda Plus hast du dreimal so viele Anfragen an den KI-Assistenten pro Tag.', icon: <Sparkles size={34} /> },
  crown: { title: 'Plus-Krone', text: 'Mit Verda Plus zeigt eine kleine Krone neben deinem Namen, dass du Verda unterstützt.', icon: <Crown size={34} /> },
};

/** "Mit Verda Plus freischalten": opened by openPlusUpsell when someone taps a premium feature. */
export function PlusUpsellHost() {
  const reason = usePlusUpsell((s) => s.reason);
  const nav = useNavigate();
  const { state, offer } = usePlus();
  const [busy, setBusy] = useState(false);
  if (!reason) return null;
  const close = () => usePlusUpsell.setState({ reason: null });
  const u = UPSELL[reason];
  const trial = async () => {
    setBusy(true);
    const ok = await startPlusTrial();
    setBusy(false);
    if (ok) {
      close();
      toast('Verda Plus ist aktiv – viel Spaß! 👑', 'success');
    }
  };
  return (
    <Modal onClose={close}>
      <div className="plus-upsell">
        <div className="orb">{u.icon}</div>
        <h3>{u.title}</h3>
        <p>{u.text}</p>
        {reason === 'stickers' && (
          <div className="peek">
            {SHOWCASE.slice(0, 4).map((src) => (
              <img key={src} src={src} alt="" />
            ))}
          </div>
        )}
        <div className="actions">
          {state?.trialAvailable && offer ? (
            <button className="btn gold large block" disabled={busy} onClick={() => void trial()}>
              {busy ? <Spinner size={18} /> : <Crown size={19} strokeWidth={2.4} />} {trialLabel(offer.trialDays)}
            </button>
          ) : (
            <button className="btn gold large block" onClick={() => (close(), nav('/settings/plus'))}>
              <Crown size={19} strokeWidth={2.4} /> Verda Plus ansehen
            </button>
          )}
          {state?.trialAvailable && (
            <button className="btn secondary block" onClick={() => (close(), nav('/settings/plus'))}>
              Alle Vorteile ansehen
            </button>
          )}
          <button className="btn ghost block" onClick={close}>
            Nicht jetzt
          </button>
        </div>
      </div>
    </Modal>
  );
}

/** Settings → Chats → App-Farbe */
export function AccentModal({ onClose }: { onClose: () => void }) {
  const current = useAccent();
  const { active } = usePlus();
  // Weihnachtsrot, a gift from the Advent calendar, comes without Plus
  const gift = useUnlock('accent:xmas');
  const list = gift ? [...ACCENTS, XMAS_ACCENT] : ACCENTS;
  const pick = (id: string) => {
    if (id !== 'verda' && id !== XMAS_ACCENT.id && !active) {
      onClose();
      openPlusUpsell('colors');
      return;
    }
    applyAccent(id);
    void saveSettings({ accent: id });
  };
  return (
    <Modal title="App-Farbe" onClose={onClose}>
      <div className="accent-grid">
        {list.map((a) => (
          <button key={a.id} className={current === a.id ? 'on' : ''} onClick={() => pick(a.id)} aria-pressed={current === a.id}>
            <span className="dot" style={{ background: `linear-gradient(135deg, ${a.swatch[0]}, ${a.swatch[1]})` }}>
              {current === a.id && <Check size={20} strokeWidth={3} />}
            </span>
            {a.name}
            {a.id === XMAS_ACCENT.id ? <span aria-label="Geschenk aus dem Adventskalender">🎁</span> : a.id !== 'verda' && !active && <PlusCrown />}
          </button>
        ))}
      </div>
      <p className="setting-note" style={{ padding: '12px 2px 0' }}>
        Die Farbe gilt für Buttons, deine Sprechblasen und die Navigation – auf allen deinen Geräten.
      </p>
    </Modal>
  );
}

/** Settings → Chats → Schnellreaktionen */
export function ReactionsModal({ onClose }: { onClose: () => void }) {
  const current = useQuickReactions();
  const [slots, setSlots] = useState(current);
  const [sel, setSel] = useState(0);
  const save = () => {
    if (!requirePlus('reactions')) return onClose();
    // own reactions replace the Christmas ones from the Advent calendar
    void saveSettings({ quickReactions: slots, xmasReactions: false });
    toast('Schnellreaktionen gespeichert', 'success');
    onClose();
  };
  return (
    <Modal
      title="Schnellreaktionen"
      onClose={onClose}
      footer={
        <>
          <button className="btn secondary" onClick={() => setSlots(DEFAULT_REACTIONS)}>
            Standard
          </button>
          <button className="btn" onClick={save}>
            Speichern
          </button>
        </>
      }
    >
      <p className="muted small" style={{ margin: '0 0 12px' }}>
        Tippe auf ein Feld und wähle dann ein Emoji dafür aus.
      </p>
      <div className="reaction-slots">
        {slots.map((e, i) => (
          <button key={i} className={i === sel ? 'on' : ''} onClick={() => setSel(i)} aria-label={`Reaktion ${i + 1}: ${e}`}>
            {e}
          </button>
        ))}
      </div>
      <EmojiPicker
        style={{ width: '100%', maxWidth: 'none', boxShadow: 'none' }}
        onPick={(e) => {
          setSlots((s) => s.map((x, i) => (i === sel ? e : x)));
          setSel((i) => (i + 1) % 6);
        }}
      />
    </Modal>
  );
}
