import { useState, type CSSProperties, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  BadgeCheck,
  Bell,
  CalendarClock,
  ChartColumn,
  Check,
  ChevronRight,
  Clover,
  Crown,
  Flame,
  Gem,
  Ghost,
  Heart,
  MessageCircle,
  Minus,
  Music,
  Palette,
  PartyPopper,
  Pin,
  Rocket,
  SmilePlus,
  Sparkles,
  Star,
  Sticker,
  Wallpaper,
  Zap,
} from 'lucide-react';
import { useApp, toast } from '../../lib/store';
import { fmtDate } from '../../lib/format';
import {
  ACCENTS,
  BUBBLES,
  DEFAULT_REACTIONS,
  PLUS_BADGES,
  PLUS_WALLPAPERS,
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
import { EFFECTS, playEffect } from '../../lib/effects';
import { PREMIUM_TONES } from '../../lib/sound';
import { BadgeModal, BubblesModal, GhostModal } from './Looks';
import { PREMIUM_STICKER_COUNT, SHOWCASE, STICKER_PACKS, stickerUrl } from './stickers';

const BADGE_ICONS: Record<string, typeof Crown> = { crown: Crown, star: Star, gem: Gem, heart: Heart, flame: Flame, bolt: Zap, clover: Clover, rocket: Rocket };

/** The small golden symbol next to the names of people with Verda Plus: a crown, or the one they chose. */
export function PlusCrown({ size, title = 'Verda Plus', badge }: { size?: number; title?: string; badge?: string | null }) {
  const Icon = BADGE_ICONS[badge ?? 'crown'] ?? Crown;
  return (
    <span className="plus-crown" style={size ? { fontSize: size } : undefined} title={title} aria-label={title} role="img">
      <Icon strokeWidth={2.6} />
    </span>
  );
}

const SOURCE: Record<string, string> = { trial: 'Testzeitraum', stripe: 'Abo', admin: 'Geschenk vom Verda-Team', advent: 'Geschenk' };

export function trialLabel(days: number) {
  if (days === 30 || days === 31) return '1 Monat kostenlos testen';
  if (days % 7 === 0 && days <= 28) return `${days / 7} ${days === 7 ? 'Woche' : 'Wochen'} kostenlos testen`;
  return `${days} Tage kostenlos testen`;
}

type FeatureWindow = 'accent' | 'reactions' | 'bubbles' | 'badge' | 'ghost';

interface Feature {
  key: string;
  icon: ReactNode;
  tint: string;
  title: string;
  text: string;
  extra?: ReactNode;
  /** large tiles at the top, the rest in a list */
  size?: 'wide' | 'half';
  /** where tapping the feature leads */
  open?: () => void;
}

const premiumPacks = STICKER_PACKS.filter((p) => p.premium);

function useFeatures(show: (w: FeatureWindow) => void): Feature[] {
  const nav = useNavigate();
  const config = useApp((s) => s.config);
  const aiOn = config?.features?.ai !== false;
  const aiReady = !!config?.integrations.ai;
  const pins = config?.plus?.pins ?? 20;
  return [
    ...(aiOn
      ? [
          {
            key: 'ai',
            size: 'wide' as const,
            icon: <Sparkles />,
            tint: 'linear-gradient(135deg, #8b5cf6, #5b21b6)',
            title: 'KI ohne API-Schlüssel',
            text: aiReady ? 'Der KI-Assistent ist inklusive: fragen, schreiben, übersetzen und zusammenfassen – sofort und ohne Einrichtung.' : 'Der KI-Assistent ist inklusive. Er startet, sobald dein Verda-Server den KI-Zugang eingerichtet hat.',
            open: () => nav('/ai'),
          },
        ]
      : []),
    {
      key: 'effects',
      size: 'half',
      icon: <PartyPopper />,
      tint: 'linear-gradient(135deg, #f43f5e, #be185d)',
      title: 'Nachrichten-Effekte',
      text: 'Konfetti, Feuerwerk, Herzen … Tippe zum Ansehen!',
      open: () => playEffect(EFFECTS[Math.floor(Math.random() * EFFECTS.length)].id, true),
    },
    {
      key: 'schedule',
      size: 'half',
      icon: <CalendarClock />,
      tint: 'linear-gradient(135deg, #f59e0b, #c2410c)',
      title: 'Später senden',
      text: 'Kommt pünktlich an – auch wenn dein Handy aus ist.',
      open: () => toast('Schreibe im Chat eine Nachricht und halte den Senden-Knopf gedrückt.'),
    },
    {
      key: 'stickers',
      size: 'wide',
      icon: <Sticker />,
      tint: 'linear-gradient(135deg, #10b981, #0f766e)',
      title: `${PREMIUM_STICKER_COUNT} Premium-Sticker`,
      text: `${premiumPacks.length} exklusive 3D-Pakete – von Tieren bis Sport & Spiel.`,
      extra: (
        <span className="peek">
          {SHOWCASE.map((src) => (
            <img key={src} src={src} alt="" loading="lazy" />
          ))}
        </span>
      ),
      open: () => toast('Öffne einen Chat und tippe auf die Büroklammer → Sticker.'),
    },
    {
      key: 'colors',
      size: 'half',
      icon: <Palette />,
      tint: 'linear-gradient(135deg, #3b82f6, #4338ca)',
      title: `${ACCENTS.length - 1} App-Farben`,
      text: 'Für Buttons, Sprechblasen und Navigation.',
      extra: (
        <span className="plus-swatches">
          {ACCENTS.slice(1).map((a) => (
            <i key={a.id} style={{ background: `linear-gradient(135deg, ${a.swatch[0]}, ${a.swatch[1]})` }} />
          ))}
        </span>
      ),
      open: () => show('accent'),
    },
    {
      key: 'wallpapers',
      size: 'half',
      icon: <Wallpaper />,
      tint: 'linear-gradient(135deg, #06b6d4, #0e7490)',
      title: `${PLUS_WALLPAPERS.length} Hintergründe`,
      text: 'Nordlicht, Galaxie, Abendrot und mehr.',
      extra: (
        <span className="plus-papers">
          {PLUS_WALLPAPERS.slice(0, 4).map((w) => (
            <i key={w.id} style={{ background: w.background }} />
          ))}
        </span>
      ),
      open: () => nav('/settings/design'),
    },
    { key: 'ghost', icon: <Ghost />, tint: '#64748b', title: 'Unsichtbar-Modus', text: 'Tippen verbergen und Status unerkannt ansehen.', open: () => show('ghost') },
    { key: 'bubbles', icon: <MessageCircle />, tint: '#0ea5e9', title: 'Sprechblasen', text: `${BUBBLES.length - 1} besondere Formen: ${BUBBLES.slice(1).map((b) => b.name).join(', ')}.`, open: () => show('bubbles') },
    { key: 'badge', icon: <BadgeCheck />, tint: '#d97706', title: 'Profil-Symbol', text: `Krone, Diamant, Rakete … ${PLUS_BADGES.length} goldene Symbole neben deinem Namen.`, open: () => show('badge') },
    { key: 'stats', icon: <ChartColumn />, tint: '#14b8a6', title: 'Chat-Statistik', text: 'Wer schreibt am meisten, wann ist am meisten los? Nur auf deinem Gerät gezählt.', open: () => toast('Öffne einen Chat und tippe oben auf den Namen → Chat-Statistik.') },
    { key: 'pins', icon: <Pin />, tint: '#6366f1', title: 'Mehr angeheftete Chats', text: `Hefte bis zu ${pins} statt 5 Chats oben in deiner Liste an.` },
    { key: 'reactions', icon: <SmilePlus />, tint: '#ec4899', title: 'Eigene Schnellreaktionen', text: 'Lege deine sechs Lieblings-Emojis für Reaktionen fest.', open: () => show('reactions') },
    { key: 'tones', icon: <Music />, tint: '#ef4444', title: 'Exklusive Töne', text: `${PREMIUM_TONES.length} besondere Töne: Kristall, Harfe, Marimba, Galaxie …`, open: () => nav('/settings/notifications') },
  ];
}

/** The large tiles and the list below them. */
function FeatureList({ features }: { features: Feature[] }) {
  const row = (f: Feature, cls: string) => {
    const Comp: any = f.open ? 'button' : 'div';
    return (
      <Comp key={f.key} className={cls} style={{ '--tile': f.tint } as CSSProperties} onClick={f.open}>
        <span className="ic">{f.icon}</span>
        <span className="tx">
          <b>{f.title}</b>
          <span className="d">{f.text}</span>
          {f.extra}
        </span>
        {!f.size && f.open && <ChevronRight size={18} className="go" />}
      </Comp>
    );
  };
  return (
    <>
      <div className="plus-tiles">{features.filter((f) => f.size).map((f) => row(f, `plus-tile ${f.size}`))}</div>
      <div className="plus-section-title">Und noch mehr</div>
      <div className="plus-more">{features.filter((f) => !f.size).map((f) => row(f, 'plus-feature'))}</div>
    </>
  );
}

/** What people have without Plus, next to what they get. */
function Compare() {
  const config = useApp((s) => s.config);
  const rows: [string, ReactNode, ReactNode][] = [
    ...(config?.features?.ai !== false ? ([['KI-Assistent', config?.integrations.aiOwnKey ? 'eigener Schlüssel' : <Minus key="n" size={17} />, 'inklusive']] as [string, ReactNode, ReactNode][]) : []),
    ['Sticker-Pakete', STICKER_PACKS.length - premiumPacks.length, STICKER_PACKS.length],
    ['App-Farben', 1, ACCENTS.length],
    ['Angeheftete Chats', 5, config?.plus?.pins ?? 20],
    ['Effekte & Später senden', <Minus key="n" size={17} />, <Check key="y" size={18} strokeWidth={3} />],
    ['Unsichtbar-Modus', <Minus key="n" size={17} />, <Check key="y" size={18} strokeWidth={3} />],
    ['Nachrichten, Anrufe, Gruppen', <Check key="f" size={18} strokeWidth={3} />, <Check key="y" size={18} strokeWidth={3} />],
  ];
  return (
    <div className="plus-compare" role="table" aria-label="Vergleich">
      <div role="row" className="h">
        <span role="columnheader" />
        <span role="columnheader">Gratis</span>
        <span role="columnheader">Plus</span>
      </div>
      {rows.map(([l, a, b]) => (
        <div role="row" key={l}>
          <span role="cell">{l}</span>
          <span role="cell">{a}</span>
          <span role="cell">{b}</span>
        </div>
      ))}
    </div>
  );
}

/** Settings → Verda Plus: the offer, or the membership with what it unlocks. */
export function PlusSection() {
  const me = useApp((s) => s.me);
  const { offered, active, state, offer, hidden } = usePlus();
  const [busy, setBusy] = useState<null | 'trial' | 'pay' | 'renew' | 'end'>(null);
  const [welcome, setWelcome] = useState(false);
  const { waiting, welcome: paid } = usePlusCheckout();
  const [modal, setModal] = useState<null | FeatureWindow>(null);
  const features = useFeatures(setModal);
  const [chosen, setPlan] = useState<'month' | 'year'>('year');
  const plan = offer?.year ? chosen : 'month';
  const [choose, setChoose] = useState(false);

  if (!me) return null;
  if (hidden)
    return (
      <div className="settings-page">
        <p className="setting-note">Verda Plus ist auf diesem Server nicht verfügbar.</p>
      </div>
    );
  if (!offered || !offer || !state)
    return (
      <>
        <PlusPreview features={features} />
        <FeatureWindows open={modal} onClose={() => setModal(null)} />
      </>
    );

  const trial = async () => {
    setBusy('trial');
    if (await startPlusTrial()) setWelcome(true);
    setBusy(null);
  };
  const pay = async (p: 'month' | 'year' = plan) => {
    setBusy('pay');
    // once the payment page is open, "Warte auf deine Zahlung …" shows under the buttons
    if ((await subscribePlus(p)) === 'active') setWelcome(true);
    setBusy(null);
  };
  const endTrial = async () => {
    if (
      !(await confirmDialog(
        'Testzeitraum beenden?',
        'Verda Plus endet sofort: KI ohne Schlüssel, Effekte, Premium-Sticker, App-Farben und alle anderen Vorteile sind dann wieder gesperrt. Einen zweiten Testzeitraum gibt es nicht – abonnieren kannst du jederzeit.',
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

      {!active && <PlusPrice offer={offer} plan={plan} onPlan={setPlan} />}

      <div className="plus-section-title">{active ? 'Deine Vorteile' : 'Das bekommst du'}</div>
      <FeatureList features={features} />

      {!active && (
        <>
          <div className="plus-section-title">Vergleich</div>
          <Compare />
        </>
      )}

      {active && (
        <div className="settings-group plus-manage">
          <div className="section-title">Mitgliedschaft</div>
          <div className="setting">
            <span className="txt">
              <div>{state.source === 'trial' ? 'Kostenloser Testzeitraum' : state.source === 'stripe' ? subName(state.plan) : state.source === 'advent' ? 'Geschenk' : 'Verda Plus'}</div>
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
                      `${state.until && new Date(state.until).getTime() > Date.now() + 49 * 3_600_000 ? `Ab ${fmtDate(state.until)} ` : ''}${offer.price} pro Monat${offer.year ? ` oder ${offer.year.price} im Jahr` : ''}`}
                </div>
              </span>
              <button className="btn small gold" disabled={!!busy} onClick={() => (offer.year ? setChoose(true) : void pay('month'))}>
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
                <div className="sub">{state.cancelAtPeriodEnd ? 'Dein Abo läuft dann einfach weiter.' : `Plus bleibt bis zum Ende des bezahlten ${state.plan === 'year' ? 'Jahres' : 'Monats'} aktiv.`}</div>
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
                ? `${offer.promo!.label}: Das Monatsabo kostet ${offer.price} statt ${offer.regularPrice} pro Monat – wer bis ${lastDay(offer.promo!.until)} abonniert, behält diesen Preis, solange das Abo läuft. `
                : `Das Monatsabo kostet ${offer.price} pro Monat${offer.year ? `, das Jahresabo ${offer.year.price} pro Jahr` : ''}. `
            }Das Abo verlängert sich automatisch um ${offer.year ? 'denselben Zeitraum' : 'einen Monat'}, bis du es kündigst. Du kannst jederzeit zum Ende des bezahlten Zeitraums kündigen. Bezahlt wird sicher über Stripe. `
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
                  ? plan === 'year'
                    ? `${offer.year!.price} für ein ganzes Jahr · jederzeit kündbar`
                    : `${promoOf(offer) ? `Nur ${offer.price} statt ${offer.regularPrice}` : offer.price} pro Monat · jederzeit kündbar`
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
      <FeatureWindows open={modal} onClose={() => setModal(null)} />
      {choose && (
        <Modal
          title="Abo wählen"
          onClose={() => setChoose(false)}
          footer={
            <button
              className="btn gold"
              disabled={!!busy}
              onClick={() => {
                setChoose(false);
                void pay();
              }}
            >
              Zahlungspflichtig abonnieren
            </button>
          }
        >
          <PlusPrice offer={offer} plan={plan} onPlan={setPlan} plain />
        </Modal>
      )}
    </div>
  );
}

/** What the features open from this page: to choose with Plus, to look around without. */
function FeatureWindows({ open, onClose }: { open: FeatureWindow | null; onClose: () => void }) {
  if (open === 'accent') return <AccentModal onClose={onClose} />;
  if (open === 'reactions') return <ReactionsModal onClose={onClose} />;
  if (open === 'bubbles') return <BubblesModal onClose={onClose} />;
  if (open === 'badge') return <BadgeModal onClose={onClose} />;
  if (open === 'ghost') return <GhostModal onClose={onClose} />;
  return null;
}

const PITCH = 'KI ohne Schlüssel, Effekte, Später senden und vieles mehr – und du unterstützt einen sicheren Messenger ohne Werbung.';

const subName = (plan: string | null | undefined) => (plan === 'year' ? 'Jahresabo' : 'Monatsabo');

type Offer = NonNullable<ReturnType<typeof usePlus>['offer']>;

/** The offer while it runs (and is cheaper than the regular price). */
const promoOf = (offer: Offer | null) => (offer?.promo && offer.regularPrice && offer.regularPrice !== offer.price ? offer.promo : null);

/** The last day of an offer that ends at `until` (e.g. midnight after 31 December): "31.12." */
const lastDay = (until: string) => new Date(Date.parse(until) - 1).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });

/** The price of Plus. With a yearly plan: the two to choose from; during an offer also the regular price crossed out. */
function PlusPrice({ offer, plan, onPlan, plain }: { offer: Offer; plan: 'month' | 'year'; onPlan: (p: 'month' | 'year') => void; plain?: boolean }) {
  const promo = promoOf(offer);
  const y = offer.year;
  if (!y)
    return (
      <div className={`plus-price${promo ? ' promo' : ''}`}>
        {promo && (
          <div className="tag">
            {promo.label} · nur bis {lastDay(promo.until)}
          </div>
        )}
        <div className="amount">
          <b>{offer.price}</b>
          {promo && <s aria-label={`statt ${offer.regularPrice}`}>{offer.regularPrice}</s>}
          <span>pro Monat</span>
        </div>
        <div className="note">{promo ? 'Wer jetzt abonniert, behält den Angebotspreis.' : 'Jederzeit kündbar.'}</div>
      </div>
    );
  return (
    <div className={`plus-plans${plain ? ' plain' : ''}`} role="radiogroup" aria-label="Abo wählen">
      <button role="radio" aria-checked={plan === 'year'} className={plan === 'year' ? 'on' : ''} onClick={() => onPlan('year')}>
        {y.savePercent > 0 && <span className="save">Spare {y.savePercent} %</span>}
        <span className="mark">{plan === 'year' && <Check size={14} strokeWidth={3.4} />}</span>
        <span className="nm">Ein Jahr</span>
        <span className="pr">{y.price}</span>
        <span className="per">nur {y.perMonth} im Monat</span>
      </button>
      <button role="radio" aria-checked={plan === 'month'} className={plan === 'month' ? 'on' : ''} onClick={() => onPlan('month')}>
        {promo && <span className="save">{promo.label}</span>}
        <span className="mark">{plan === 'month' && <Check size={14} strokeWidth={3.4} />}</span>
        <span className="nm">Ein Monat</span>
        <span className="pr">{offer.price}</span>
        <span className="per">{promo ? <s>{offer.regularPrice}</s> : 'jeden Monat kündbar'}</span>
      </button>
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
      <div className="rays" aria-hidden="true" />
      <div className="orb">
        <Crown size={42} strokeWidth={2.2} />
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
      <FeatureList features={features} />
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
        <p>Alle Premium-Funktionen sind jetzt freigeschaltet{until ? ` – bis ${fmtDate(until)}` : ''}. Halte im Chat den Senden-Knopf gedrückt und verschicke deine erste Nachricht mit Konfetti.</p>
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
                ? `${state.source === 'trial' ? 'Testzeitraum' : state.source === 'stripe' ? subName(state.plan) : 'Geschenk'} · ${state.cancelAtPeriodEnd ? 'endet' : 'aktiv bis'} ${fmtDate(state.until)}`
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
          <div className="s">KI ohne Schlüssel, Effekte, Sticker und mehr</div>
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
              ? `${offer.promo!.label}: ${offer.price} statt ${offer.regularPrice}`
              : 'KI ohne Schlüssel, Effekte, Sticker und mehr'}
        </div>
      </span>
      {!active && <span className="pill">{state.trialAvailable ? (offer.trialDays >= 28 && offer.trialDays <= 31 ? '1 Monat gratis' : `${offer.trialDays} Tage gratis`) : offer.year ? `ab ${offer.year.perMonth}` : offer.price}</span>}
      {active && <ChevronRight size={20} />}
    </button>
  );
}

const UPSELL: Record<PlusReason, { title: string; text: string; icon: ReactNode }> = {
  stickers: { title: 'Premium-Sticker', text: `Diese Sticker gibt es mit Verda Plus – insgesamt ${PREMIUM_STICKER_COUNT} in ${premiumPacks.length} exklusiven Paketen.`, icon: <Sticker size={34} /> },
  colors: { title: 'App-Farben', text: `Gib Verda deine Lieblingsfarbe: ${ACCENTS.length - 1} exklusive Farben für Buttons, Sprechblasen und Navigation.`, icon: <Palette size={34} /> },
  wallpapers: { title: 'Premium-Hintergründe', text: `Nordlicht, Galaxie, Abendrot und mehr: ${PLUS_WALLPAPERS.length} besondere Hintergründe für deine Chats.`, icon: <Wallpaper size={34} /> },
  bubbles: { title: 'Sprechblasen', text: 'Rund, klassisch, kantig oder aus Glas: Gib deinen Chats mit Verda Plus deine Form.', icon: <MessageCircle size={34} /> },
  effects: { title: 'Nachrichten-Effekte', text: 'Verschicke Nachrichten mit Konfetti, Feuerwerk, Herzen und mehr. Alle im Chat sehen den Effekt.', icon: <PartyPopper size={34} /> },
  schedule: { title: 'Später senden', text: 'Schreibe jetzt, sende später: Deine Nachricht kommt pünktlich an – auch wenn dein Handy aus ist.', icon: <CalendarClock size={34} /> },
  ghost: { title: 'Unsichtbar-Modus', text: 'Verbirg, dass du gerade tippst, und sieh dir Status an, ohne in der Liste zu erscheinen.', icon: <Ghost size={34} /> },
  badge: { title: 'Profil-Symbol', text: `Krone, Diamant oder Rakete: Mit Verda Plus steht eins von ${PLUS_BADGES.length} goldenen Symbolen neben deinem Namen.`, icon: <Crown size={34} /> },
  stats: { title: 'Chat-Statistik', text: 'Wer schreibt am meisten, und wann ist am meisten los? Gezählt wird nur auf deinem Gerät.', icon: <ChartColumn size={34} /> },
  pins: { title: 'Mehr angeheftete Chats', text: 'Ohne Plus kannst du 5 Chats anheften – mit Verda Plus noch viel mehr.', icon: <Pin size={34} /> },
  reactions: { title: 'Eigene Schnellreaktionen', text: 'Lege mit Verda Plus deine sechs Lieblings-Emojis für Reaktionen fest.', icon: <SmilePlus size={34} /> },
  tones: { title: 'Exklusive Töne', text: `Kristall, Harfe, Marimba, Galaxie: ${PREMIUM_TONES.length} besondere Benachrichtigungstöne mit Verda Plus.`, icon: <Bell size={34} /> },
  ai: { title: 'KI-Assistent inklusive', text: 'Mit Verda Plus nutzt du den KI-Assistenten ohne eigenen API-Schlüssel.', icon: <Sparkles size={34} /> },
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
  const pick = (id: string) => {
    if (id !== 'verda' && !active) {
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
        {ACCENTS.map((a) => (
          <button key={a.id} className={current === a.id ? 'on' : ''} onClick={() => pick(a.id)} aria-pressed={current === a.id}>
            <span className="dot" style={{ background: `linear-gradient(135deg, ${a.swatch[0]}, ${a.swatch[1]})` }}>
              {current === a.id && <Check size={20} strokeWidth={3} />}
            </span>
            {a.name}
            {a.id !== 'verda' && !active && <PlusCrown />}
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
    void saveSettings({ quickReactions: slots });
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
