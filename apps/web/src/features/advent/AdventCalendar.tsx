/**
 * The Advent calendar (lib/advent.ts): 24 doors on a winter night. Which door may be opened is decided by the server,
 * by the date in Germany; tomorrow's door stays shut and shakes. Behind each door is a sticker for the chats, and on
 * some days a gift: Plus days, the colour Weihnachtsrot, the background Winternacht and Christmas reactions.
 */
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Check, Gift, Lock, RefreshCw, Sticker, X } from 'lucide-react';
import { Spinner } from '../../components/ui';
import { Snowfall } from '../../components/Xmas';
import { toast, useApp, useUi } from '../../lib/store';
import { fmtDate } from '../../lib/format';
import { applyAccent, useAccent } from '../../lib/plus';
import { loadAdvent, openAdventDoor, useAdvent, WINTER_WALLPAPER, XMAS_ACCENT, type AdventCalendar, type AdventDoor } from '../../lib/advent';
import { saveSettings } from '../settings/sections/common';
import { stickerUrl } from '../plus/stickers';

/** The doors' places on the board, mixed up as on a real calendar. 24 is the big present, 6 (Nicholas) a wide door. */
const ORDER = [13, 7, 21, 2, 18, 24, 10, 4, 15, 9, 1, 22, 17, 6, 3, 12, 20, 8, 14, 5, 19, 11, 23, 16];

/** each door's wrapping paper; no two neighbours share one */
const PAPER: Record<number, string> = {
  1: 'wine', 2: 'gold', 3: 'blue', 4: 'mint', 5: 'red', 6: 'santa', 7: 'green', 8: 'gold', 9: 'gold', 10: 'wine', 11: 'red', 12: 'green',
  13: 'red', 14: 'wine', 15: 'green', 16: 'gold', 17: 'mint', 18: 'blue', 19: 'green', 20: 'mint', 21: 'blue', 22: 'red', 23: 'blue', 24: 'present',
};

type DoorState = 'open' | 'due' | 'missed' | 'locked';

function stateOf(day: number, cal: AdventCalendar | null, opened: Map<number, AdventDoor>): DoorState {
  if (opened.has(day)) return 'open';
  if (!cal?.season || day > cal.openUpTo) return 'locked';
  return day === cal.today ? 'due' : 'missed';
}

function headline(cal: AdventCalendar | null, status: string, due: boolean, missed: number) {
  if (status === 'old-server') return 'Der Adventskalender startet, sobald dein Verda-Server das Update hat.';
  if (!cal) return status === 'error' ? 'Keine Verbindung – der Kalender lädt, sobald du wieder online bist.' : 'Der Kalender wird geladen …';
  if (!cal.season) return `Der Adventskalender öffnet wieder am ${cal.startsAt ?? '1. Dezember'}.`;
  const more = missed ? ` ${missed === 1 ? 'Ein verpasstes Türchen wartet' : `${missed} verpasste Türchen warten`} auch noch.` : '';
  if (cal.today && due) return `Heute ist Türchen ${cal.today} dran – tipp drauf!${more}`;
  if (cal.today === 24) return `Frohe Weihnachten! 🎄${more}`;
  if (cal.today) return `Türchen ${cal.today} ist offen – morgen wartet das nächste.${more}`;
  return missed ? `Weihnachten ist da! Verpasste Türchen kannst du bis ${cal.until ?? '6. Januar'} öffnen.` : 'Alle 24 Türchen sind offen – frohe Weihnachten! 🎄';
}

export default function AdventCalendarPage() {
  const nav = useNavigate();
  const cal = useAdvent((s) => s.cal);
  const status = useAdvent((s) => s.status);
  const still = useUi((s) => s.reduceMotion);
  const [shown, setShown] = useState<{ door: AdventDoor; fresh: boolean } | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [fresh, setFresh] = useState<number | null>(null);
  const [shake, setShake] = useState<number | null>(null);

  useEffect(() => {
    void loadAdvent();
  }, []);

  const opened = useMemo(() => new Map((cal?.opened ?? []).map((d) => [d.day, d])), [cal]);
  const states = useMemo(() => new Map(ORDER.map((d) => [d, status === 'old-server' ? ('locked' as DoorState) : stateOf(d, cal, opened)])), [cal, opened, status]);
  const missed = [...states.values()].filter((s) => s === 'missed').length;
  const due = [...states.values()].includes('due');
  const back = () => ((window.history.state?.idx ?? 0) > 0 ? nav(-1) : nav('/'));

  const tap = async (day: number) => {
    if (busy) return;
    const st = states.get(day)!;
    if (st === 'open') return setShown({ door: opened.get(day)!, fresh: false });
    if (st === 'locked') {
      setShake(day);
      setTimeout(() => setShake((d) => (d === day ? null : d)), 600);
      if (status === 'old-server') return toast('Der Adventskalender startet nach dem Update deines Verda-Servers.');
      if (!cal) return toast('Der Kalender lädt noch …');
      if (!cal.season) return toast(`Der Adventskalender öffnet am ${cal.startsAt ?? '1. Dezember'}.`);
      const wait = day - (cal.today ?? 24);
      return toast(`Türchen ${day} öffnet am ${day}. Dezember – ${wait === 1 ? 'also morgen' : `noch ${wait} Tage`}. Nicht schummeln! 😉`);
    }
    setBusy(day);
    const r = await openAdventDoor(day);
    setBusy(null);
    if (!r) return;
    setFresh(day);
    setTimeout(() => setShown({ door: r.door, fresh: r.first }), still ? 0 : 900);
  };

  return (
    <div className="advent">
      <Snowfall count={26} always />
      <div className="pane-header">
        <button className="icon-btn back-btn" onClick={back} aria-label="Zurück">
          <ArrowLeft size={20} />
        </button>
        <h2>Adventskalender</h2>
        {cal?.season && (
          <span className="adv-count" title="Geöffnete Türchen">
            <Gift size={14} /> {cal.opened.length}/24
          </span>
        )}
      </div>
      <div className="pane-body scroll">
        <header className="adv-hero">
          <div className="kicker">Verda · {cal?.season ?? new Date().getFullYear()}</div>
          <h1>Adventskalender</h1>
          <p>{headline(cal, status, due, missed)}</p>
          {status === 'error' && !cal && (
            <button className="btn small adv-retry" onClick={() => void loadAdvent()}>
              <RefreshCw size={15} /> Nochmal versuchen
            </button>
          )}
        </header>

        <div className="adv-board">
          <div className="adv-grid">
            {ORDER.map((day) => (
              <Door
                key={day}
                day={day}
                state={states.get(day)!}
                door={opened.get(day)}
                busy={busy === day}
                shaking={shake === day}
                fresh={fresh === day}
                onTap={() => void tap(day)}
              />
            ))}
          </div>
          {status === 'loading' && !cal && (
            <div className="adv-loading">
              <Spinner />
            </div>
          )}
        </div>

        <svg className="adv-hills" viewBox="0 0 400 60" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0 34 C 50 12 100 14 150 28 S 260 46 310 26 S 380 16 400 22 V60 H0Z" fill="rgba(232,241,251,.55)" />
          <path d="M0 46 C 70 30 140 30 210 44 S 330 52 400 38 V60 H0Z" fill="rgba(255,255,255,.85)" />
        </svg>
        <p className="adv-foot">
          Hinter jedem Türchen wartet ein Sticker für deine Chats – und an manchen Tagen ein Geschenk. Welches Türchen dran ist, richtet sich nach dem
          deutschen Datum{cal?.until ? `; verpasste kannst du bis ${cal.until} nachholen` : ''}.
        </p>
      </div>
      {shown && <DoorReveal door={shown.door} fresh={shown.fresh} onClose={() => setShown(null)} />}
    </div>
  );
}

function Door({ day, state, door, busy, shaking, fresh, onTap }: { day: number; state: DoorState; door?: AdventDoor; busy: boolean; shaking: boolean; fresh: boolean; onTap: () => void }) {
  const big = day === 24;
  const wide = day === 6;
  const label = `Türchen ${day}${state === 'open' ? `, geöffnet: ${door?.title ?? ''}` : state === 'due' ? ', heute dran' : state === 'missed' ? ', verpasst – jetzt öffnen' : ', noch zu'}`;
  return (
    <button
      className={`adv-door p-${PAPER[day]} ${state}${big ? ' big' : ''}${wide ? ' wide' : ''}${busy ? ' busy' : ''}${shaking ? ' shake' : ''}${fresh ? ' fresh' : ''}`}
      onClick={onTap}
      aria-label={label}
    >
      <span className="inside" aria-hidden="true">
        {door && <img src={stickerUrl('advent', door.sticker)} alt="" />}
        <span className="n">{day}</span>
      </span>
      {big || wide ? (
        <>
          <span className="leaf l" aria-hidden="true" />
          <span className="leaf r" aria-hidden="true" />
          {big && (
            <span className="bow" aria-hidden="true">
              🎀
            </span>
          )}
          <span className="seal" aria-hidden="true">
            {day}
          </span>
        </>
      ) : (
        <span className="leaf" aria-hidden="true">
          <b className="num">{day}</b>
        </span>
      )}
      {state === 'due' && <span className="today">Heute</span>}
      {state === 'locked' && <Lock className="lock" size={11} aria-hidden="true" />}
    </button>
  );
}

/** What was behind the door: the sticker, a few words and the gift. */
function DoorReveal({ door, fresh, onClose }: { door: AdventDoor; fresh: boolean; onClose: () => void }) {
  const still = useUi((s) => s.reduceMotion);
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  return createPortal(
    <div className="overlay adv-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`adv-reveal${fresh ? ' fresh' : ''}`} role="dialog" aria-modal="true" aria-label={`Türchen ${door.day}: ${door.title}`}>
        {fresh && !still && <Confetti />}
        <button className="icon-btn adv-x" onClick={onClose} aria-label="Schließen">
          <X size={20} />
        </button>
        <div className="adv-stage">
          <span className="rays" aria-hidden="true" />
          <img src={stickerUrl('advent', door.sticker)} alt={door.title} />
        </div>
        <div className="adv-day">Türchen {door.day}</div>
        <h3>{door.title}</h3>
        <p className="adv-text">{door.text}</p>
        <div className="adv-sticker-note">
          <Sticker size={15} /> {fresh ? 'Neu in deinen Stickern' : 'In deinen Stickern'} – unter „Advent“
        </div>
        {door.gift && <GiftBox door={door} onLeave={onClose} />}
        <button className="btn block adv-ok" onClick={onClose}>
          {fresh ? (door.day === 24 ? 'Frohe Weihnachten!' : 'Juhu, danke!') : 'Schließen'}
        </button>
      </div>
    </div>,
    document.body,
  );
}

function GiftBox({ door, onLeave }: { door: AdventDoor; onLeave: () => void }) {
  const nav = useNavigate();
  const accent = useAccent();
  const settings = useApp((s) => s.me?.settings);
  const g = door.gift!;
  if (g.kind === 'plus') {
    const pg = door.plusGift;
    if (pg && !pg.given && pg.reason === 'off') return null;
    if (pg && !pg.given)
      return (
        <div className="adv-gift">
          <span className="ic">👑</span>
          <div>
            <b className="t">Du hast Verda Plus schon im Abo</b>
            <span className="s">Danke, dass du dabei bist! 💚</span>
          </div>
        </div>
      );
    return (
      <div className="adv-gift">
        <span className="ic">👑</span>
        <div>
          <b className="t">{g.days} Tage Verda Plus</b>
          <span className="s">{pg?.given ? `Geschenkt – aktiv bis ${fmtDate(pg.until)}` : 'Geschenkt'}</span>
        </div>
        <button
          className="btn small gold"
          onClick={() => {
            onLeave();
            nav('/settings/plus');
          }}
        >
          Ansehen
        </button>
      </div>
    );
  }
  if (g.kind === 'accent') {
    const on = accent === XMAS_ACCENT.id;
    return (
      <div className="adv-gift">
        <span className="swatch" style={{ background: `linear-gradient(135deg, ${XMAS_ACCENT.swatch[0]}, ${XMAS_ACCENT.swatch[1]})` }} />
        <div>
          <b className="t">App-Farbe {g.name}</b>
          <span className="s">Gehört dir – auch ohne Verda Plus</span>
        </div>
        <button
          className="btn small"
          disabled={on}
          onClick={() => {
            applyAccent(XMAS_ACCENT.id);
            void saveSettings({ accent: XMAS_ACCENT.id });
            toast('Weihnachtsrot ist jetzt deine App-Farbe 🎄', 'success');
          }}
        >
          {on ? <Check size={15} strokeWidth={3} /> : 'Anwenden'}
        </button>
      </div>
    );
  }
  if (g.kind === 'wallpaper') {
    const on = settings?.wallpaper === WINTER_WALLPAPER;
    return (
      <div className="adv-gift">
        <span className="swatch" style={{ background: WINTER_WALLPAPER }} />
        <div>
          <b className="t">Chat-Hintergrund „{g.name}“</b>
          <span className="s">Für alle Chats – oder einzeln in den Chat-Infos</span>
        </div>
        <button
          className="btn small"
          disabled={on}
          onClick={() => {
            void saveSettings({ wallpaper: WINTER_WALLPAPER });
            toast('Winternacht ist jetzt dein Chat-Hintergrund ❄️', 'success');
          }}
        >
          {on ? <Check size={15} strokeWidth={3} /> : 'Anwenden'}
        </button>
      </div>
    );
  }
  const on = !!settings?.xmasReactions;
  return (
    <div className="adv-gift">
      <span className="ic">🎄</span>
      <div>
        <b className="t">Weihnachts-Reaktionen</b>
        <span className="s">{g.emojis.join(' ')}</span>
      </div>
      <button
        className="btn small"
        disabled={on}
        onClick={() => {
          void saveSettings({ xmasReactions: true });
          toast('Deine Schnellreaktionen sind jetzt weihnachtlich 🎅', 'success');
        }}
      >
        {on ? <Check size={15} strokeWidth={3} /> : 'Einschalten'}
      </button>
    </div>
  );
}

const CONFETTI = ['#ff4d5e', '#ffd56b', '#3ee08f', '#4ea8ff', '#ffffff', '#ff9ad5'];

function Confetti() {
  const bits = useMemo(
    () =>
      Array.from({ length: 28 }, (_, i) => ({
        left: `${(i * 37 + 11) % 100}%`,
        background: CONFETTI[i % CONFETTI.length],
        width: 6 + (i % 3) * 2,
        animationDelay: `${(i % 7) * 0.07}s`,
        animationDuration: `${1.5 + ((i * 13) % 10) / 10}s`,
        '--r': `${(i * 47) % 360}deg`,
        '--x': `${((i * 29) % 60) - 30}px`,
      })),
    [],
  );
  return (
    <div className="adv-confetti" aria-hidden="true">
      {bits.map((b, i) => (
        <i key={i} style={b as CSSProperties} />
      ))}
    </div>
  );
}
