/** Christmas in Verda (lib/season.ts): snow, a string of lights and the greeting card on Home. */
import { useMemo, useState, type CSSProperties } from 'react';
import { useNavigate } from 'react-router-dom';
import { Gift, X } from 'lucide-react';
import { useUi } from '../lib/store';
import { usePlus } from '../lib/plus';
import { closeXmasCard, useSeason, xmasCardClosed } from '../lib/season';
import { PlusCrown } from '../features/plus/Plus';
import { useAdventDue, useAdventSeason } from '../lib/advent';

/** Small numbers that look random but stay the same on every render. */
function wobble(i: number, salt: number) {
  const x = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

/** Snow falling over the lists (not in chats or calls); none with "Animationen reduzieren". always: also without the
 * Christmas design (the Advent calendar). */
export function Snowfall({ count = 18, always = false }: { count?: number; always?: boolean }) {
  const xmas = useSeason((s) => s.xmas);
  const still = useUi((s) => s.reduceMotion);
  const flakes = useMemo(
    () =>
      Array.from({ length: count }, (_, i) => {
        const size = 3 + Math.round(wobble(i, 1) * 5);
        const fall = 9 + wobble(i, 2) * 9;
        return {
          crystal: i % 4 === 1,
          style: {
            left: `${(i * 100) / count + wobble(i, 3) * (90 / count)}%`,
            '--size': `${i % 4 === 1 ? size + 7 : size}px`,
            '--dx': `${Math.round(10 + wobble(i, 4) * 22) * (i % 2 ? 1 : -1)}px`,
            '--o': (0.55 + wobble(i, 5) * 0.4).toFixed(2),
            animationDuration: `${fall.toFixed(1)}s`,
            animationDelay: `${(-wobble(i, 6) * fall).toFixed(1)}s`,
          } as CSSProperties,
          sway: { animationDuration: `${(3 + wobble(i, 7) * 3).toFixed(1)}s` },
        };
      }),
    [count],
  );
  if ((!xmas && !always) || still) return null;
  return (
    <div className="snowfall" aria-hidden="true">
      {flakes.map((f, i) => (
        <i key={i} style={f.style}>
          <b className={f.crystal ? 'crystal' : undefined} style={f.sway} />
        </i>
      ))}
    </div>
  );
}

/** A string of twinkling lights along the top of the lists. */
export function XmasLights() {
  const xmas = useSeason((s) => s.xmas);
  if (!xmas) return null;
  return (
    <div className="xmas-lights" aria-hidden="true">
      {Array.from({ length: 40 }, (_, i) => (
        <i key={i}>
          <b />
        </i>
      ))}
    </div>
  );
}

/** "Frohe Weihnachten" on Home, with the Christmas offer of Verda Plus; closed, it stays away for the season. */
export function XmasCard() {
  const xmas = useSeason((s) => s.xmas);
  const [closed, setClosed] = useState(xmasCardClosed);
  const plus = usePlus();
  const nav = useNavigate();
  const advent = useAdventSeason();
  const due = useAdventDue();
  if (!xmas || closed) return null;
  const offer = plus.offered && !plus.active && plus.offer?.promo && plus.offer.regularPrice ? plus.offer : null;
  return (
    <div className="xmas-card" role="note">
      <span className="ornaments" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      <div className="head">
        <span className="orb" aria-hidden="true">
          🎄
        </span>
        <div className="titles">
          <div className="t">Frohe Weihnachten!</div>
          <div className="s">Schöne Feiertage wünscht dir dein Verda-Team.</div>
        </div>
        <button
          className="x"
          aria-label="Weihnachtsgruß schließen"
          onClick={() => {
            closeXmasCard();
            setClosed(true);
          }}
        >
          <X size={18} />
        </button>
      </div>
      {advent && (
        <button className="btn xmas-advent" onClick={() => nav('/advent')}>
          <Gift size={17} />
          {due ? `Adventskalender: Türchen ${due} öffnen` : 'Zum Adventskalender'}
        </button>
      )}
      {offer && (
        <button className="btn xmas-offer" onClick={() => nav('/settings/plus')}>
          <PlusCrown size={15} />
          <span>
            Verda Plus für <b>{offer.price}</b> statt <s>{offer.regularPrice}</s>
          </span>
        </button>
      )}
    </div>
  );
}

/** The gift on Chats: opens the Advent calendar, with a red dot while today's door is still shut. */
export function AdventButton() {
  const nav = useNavigate();
  const on = useAdventSeason();
  const due = useAdventDue();
  if (!on) return null;
  return (
    <button className="icon-btn adv-btn" onClick={() => nav('/advent')} title="Adventskalender" aria-label={due ? `Adventskalender – Türchen ${due} wartet` : 'Adventskalender'}>
      <Gift size={21} />
      {due && <span className="dot" />}
    </button>
  );
}
