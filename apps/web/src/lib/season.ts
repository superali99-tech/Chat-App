/**
 * Christmas in Verda: from 1 December to 6 January the app dresses up (Santa hat on the logo, snow, a string of
 * lights, a greeting card and the intro on start, see index.html). "Weihnachts-Design" in the settings turns it off.
 * index.html sets data-season before the app loads, so the first frame already has it.
 */
import { create } from 'zustand';

const OFF_KEY = 'verda.xmas';

export function isXmasSeason(d = new Date()) {
  return d.getMonth() === 11 || (d.getMonth() === 0 && d.getDate() <= 6);
}

function wanted() {
  try {
    return isXmasSeason() && localStorage.getItem(OFF_KEY) !== 'off';
  } catch {
    return isXmasSeason();
  }
}

function apply(on: boolean) {
  if (on) document.documentElement.dataset.season = 'xmas';
  else delete document.documentElement.dataset.season;
}

export const useSeason = create<{ xmas: boolean }>(() => ({ xmas: wanted() }));
apply(useSeason.getState().xmas);

export function setXmasDesign(on: boolean) {
  if (on) localStorage.removeItem(OFF_KEY);
  else localStorage.setItem(OFF_KEY, 'off');
  useSeason.setState({ xmas: wanted() });
  apply(useSeason.getState().xmas);
}

/** The app keeps running across midnight: the season starts and ends without a restart. */
setInterval(() => {
  const on = wanted();
  if (on !== useSeason.getState().xmas) {
    useSeason.setState({ xmas: on });
    apply(on);
  }
}, 15 * 60_000);

/** The logo to show: with a Santa hat at Christmas. */
export function useLogo() {
  return useSeason((s) => (s.xmas ? '/logo-xmas.svg' : '/logo.svg'));
}

/** Last day of the season as text, e.g. "6. Januar". */
export const XMAS_UNTIL = '6. Januar';

const CARD_KEY = 'verda.xmas.card';

/** The Christmas card on Home, once closed, stays away for this season. */
export function xmasCardClosed() {
  return localStorage.getItem(CARD_KEY) === seasonId();
}

export function closeXmasCard() {
  localStorage.setItem(CARD_KEY, seasonId());
}

/** e.g. "2026" for December 2026 and January 2027 */
function seasonId(d = new Date()) {
  return String(d.getMonth() === 11 ? d.getFullYear() : d.getFullYear() - 1);
}
