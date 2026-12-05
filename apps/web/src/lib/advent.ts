/**
 * The Advent calendar in the app (server: modules/advent.ts). Which door may be opened is decided by the server, by
 * the date in Germany, so changing the phone's date does not open tomorrow's door. The app loads the calendar in the
 * Christmas season, and again when it comes back after a while: after midnight the next door is due.
 */
import { create } from 'zustand';
import { api, errorText } from './api';
import { toast, useApp } from './store';
import { isXmasSeason } from './season';
import type { Me } from './types';

export type AdventGift =
  | { kind: 'plus'; days: number }
  | { kind: 'accent'; id: 'xmas'; name: string }
  | { kind: 'wallpaper'; id: 'winter'; name: string }
  | { kind: 'reactions'; emojis: string[] };

/** What a gift of Plus days did: given, or not, because the account pays for Plus already or Plus is off. */
export type PlusGift = { given: true; until: string } | { given: false; reason: 'subscribed' | 'off' };

export interface AdventDoor {
  day: number;
  sticker: string;
  emoji: string;
  title: string;
  text: string;
  gift: AdventGift | null;
  plusGift: PlusGift | null;
  openedAt: string;
}

export interface AdventCalendar {
  /** the year of this calendar's December; null outside Advent and Christmas */
  season: number | null;
  /** today's door; null from 25 December */
  today: number | null;
  /** the last door that may be opened now */
  openUpTo: number;
  /** when it opens again, outside the season */
  startsAt: string | null;
  /** missed doors can be opened until then */
  until: string | null;
  /** whether Plus can be a gift on this server */
  plus: boolean;
  opened: AdventDoor[];
}

type Status = 'idle' | 'loading' | 'ready' | 'old-server' | 'error';

export const useAdvent = create<{ cal: AdventCalendar | null; status: Status; loadedAt: number; loadedOn: string }>(() => ({
  cal: null,
  status: 'idle',
  loadedAt: 0,
  loadedOn: '',
}));

const dayKey = () => new Date().toDateString();

function keep(cal: AdventCalendar) {
  useAdvent.setState({ cal, status: 'ready', loadedAt: Date.now(), loadedOn: dayKey() });
}

export async function loadAdvent() {
  if (useAdvent.getState().status === 'loading') return;
  useAdvent.setState({ status: 'loading' });
  try {
    keep(await api<AdventCalendar>('/advent'));
  } catch (e) {
    // an older Verda server has no calendar yet
    useAdvent.setState({ status: (e as { status?: number }).status === 404 ? 'old-server' : 'error', loadedAt: Date.now() });
  }
}

/** Loads the calendar in the season, and again when the app comes back on a new day or after a while. */
export function watchAdvent(): () => void {
  const check = () => {
    if (!isXmasSeason() || document.visibilityState === 'hidden') return;
    const s = useAdvent.getState();
    if (s.status === 'idle' || s.loadedOn !== dayKey() || Date.now() - s.loadedAt > 10 * 60_000) void loadAdvent();
  };
  check();
  const id = setInterval(check, 60_000);
  document.addEventListener('visibilitychange', check);
  document.addEventListener('resume', check);
  return () => {
    clearInterval(id);
    document.removeEventListener('visibilitychange', check);
    document.removeEventListener('resume', check);
  };
}

/** Whether the calendar is there: in the Christmas season, unless the server says it is closed (a phone's wrong date). */
export function useAdventSeason() {
  const closed = useAdvent((s) => s.status === 'ready' && s.cal?.season === null);
  return isXmasSeason() && !closed;
}

/** Today's door while it is still shut (for the dot on the gift button), else null. */
export function useAdventDue(): number | null {
  return useAdvent((s) => {
    const c = s.cal;
    if (!c?.today) return null;
    return c.opened.some((d) => d.day === c.today) ? null : c.today;
  });
}

/** What a gift unlocks for good, as the server lists it in the account (me.advent.unlocks). */
export function unlockOf(g: AdventGift | null | undefined): string | null {
  if (!g) return null;
  if (g.kind === 'accent') return `accent:${g.id}`;
  if (g.kind === 'wallpaper') return `wallpaper:${g.id}`;
  if (g.kind === 'reactions') return 'reactions:xmas';
  return null;
}

/** Opens a door. The server says no to a door that is not due yet; its words are shown then. */
export async function openAdventDoor(day: number): Promise<{ door: AdventDoor; first: boolean } | null> {
  try {
    const r = await api<{ door: AdventDoor; first: boolean; calendar: AdventCalendar }>(`/advent/${day}/open`, { method: 'POST' });
    keep(r.calendar);
    // the sticker, an unlocked gift and Plus count at once, before the account is loaded again
    const me = useApp.getState().me;
    if (r.first && me) {
      const a = me.advent ?? { stickers: [], unlocks: [] };
      const unlock = unlockOf(r.door.gift);
      const gift = r.door.plusGift;
      useApp.getState().set({
        me: {
          ...me,
          advent: {
            stickers: a.stickers.includes(r.door.sticker) ? a.stickers : [...a.stickers, r.door.sticker],
            unlocks: unlock && !a.unlocks.includes(unlock) ? [...a.unlocks, unlock] : a.unlocks,
          },
          ...(gift?.given && me.plus
            ? { plus: { ...me.plus, active: true, until: gift.until, source: me.plus.active ? me.plus.source : 'advent', trialAvailable: false } }
            : {}),
        },
      });
    }
    return r;
  } catch (e) {
    toast(errorText(e), 'error');
    void loadAdvent();
    return null;
  }
}

/* ───────────── what the gifts unlock ───────────── */

export function hasUnlock(me: Me | null | undefined, id: string) {
  return !!me?.advent?.unlocks?.includes(id);
}

export function useUnlock(id: string) {
  return useApp((s) => hasUnlock(s.me, id));
}

/** door 10: the app colour "Weihnachtsrot", without Verda Plus (CSS: :root[data-accent='xmas']) */
export const XMAS_ACCENT = { id: 'xmas', name: 'Weihnachtsrot', swatch: ['#d42a3c', '#9f1239'] as [string, string] };

/** door 13: the chat background "Winternacht": snow on a night sky */
export const WINTER_WALLPAPER =
  'radial-gradient(circle at 25% 20%, rgba(255,255,255,.9) 0 1.6px, transparent 2.4px) 0 0/70px 70px, ' +
  'radial-gradient(circle at 65% 65%, rgba(255,255,255,.6) 0 1.2px, transparent 2px) 0 0/46px 46px, ' +
  'radial-gradient(circle at 80% 30%, rgba(255,255,255,.4) 0 1px, transparent 1.6px) 0 0/31px 31px, ' +
  'linear-gradient(180deg,#0b1f3a 0%,#163a62 62%,#2a5884 100%)';

/** door 18: quick reactions for Christmas (settings.xmasReactions turns them on) */
export const XMAS_REACTIONS = ['🎄', '🎅', '⛄', '🎁', '❄️', '🔔'];
