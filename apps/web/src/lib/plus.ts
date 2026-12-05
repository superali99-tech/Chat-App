/** Verda Plus on the client: whether the account has it, what it unlocks, and the ways to get it. */
import { create } from 'zustand';
import { api, errorText } from './api';
import { toast, useApp } from './store';
import type { PlusState } from './types';
import { hasUnlock, XMAS_ACCENT, XMAS_REACTIONS } from './advent';

/** What makes Plus show up at all: a server that offers it (older servers and PLUS_ENABLED=false don't). */
export function plusOffered(s = useApp.getState()) {
  return !!s.config?.plus?.enabled && !!s.me?.plus;
}

export function hasPlus(s = useApp.getState()) {
  return !!s.me?.plus?.active;
}

export function usePlus() {
  const me = useApp((s) => s.me);
  const config = useApp((s) => s.config);
  return {
    offered: !!config?.plus?.enabled && !!me?.plus,
    /** the operator turned Verda Plus off (PLUS_ENABLED=false): hide it everywhere. A server without Plus yet
     * (before its update) still shows it, with a note that it is coming. */
    hidden: config?.plus?.enabled === false,
    active: !!me?.plus?.active,
    state: me?.plus ?? null,
    offer: config?.plus ?? null,
  };
}

/** Why the upsell sheet is open: tells the person what they tried to use. */
export type PlusReason = 'stickers' | 'colors' | 'pins' | 'reactions' | 'tones' | 'ai' | 'crown';

export const usePlusUpsell = create<{ reason: PlusReason | null }>(() => ({ reason: null }));

/** Opens the "Mit Verda Plus freischalten" sheet. */
export function openPlusUpsell(reason: PlusReason) {
  usePlusUpsell.setState({ reason });
}

/** True if the account has Plus; otherwise shows what Plus would unlock and returns false. */
export function requirePlus(reason: PlusReason) {
  if (hasPlus()) return true;
  if (plusOffered()) openPlusUpsell(reason);
  return false;
}

function applyState(r: PlusState) {
  const me = useApp.getState().me;
  if (me) useApp.getState().set({ me: { ...me, plus: { active: r.active, until: r.until, source: r.source, cancelAtPeriodEnd: r.cancelAtPeriodEnd, trialAvailable: r.trialAvailable } } });
}

/** Ends the free trial now; a server before this update doesn't know it yet. */
export async function endPlusTrial(): Promise<boolean> {
  try {
    applyState(await api<PlusState>('/plus/trial/end', { method: 'POST' }));
    return true;
  } catch (e) {
    toast((e as { status?: number }).status === 404 ? 'Dafür braucht dein Verda-Server noch das Update.' : errorText(e), 'error');
    return false;
  }
}

export async function startPlusTrial(): Promise<boolean> {
  try {
    applyState(await api<PlusState>('/plus/trial', { method: 'POST' }));
    return true;
  } catch (e) {
    toast(errorText(e), 'error');
    return false;
  }
}

/** While Stripe's payment page is open in the browser: waiting for the payment, and the welcome once it is in. */
export const usePlusCheckout = create<{ waiting: boolean; welcome: boolean }>(() => ({ waiting: false, welcome: false }));

let stopWatching: (() => void) | null = null;

/** Asks the server every few seconds (and whenever the app comes back) until the subscription is in, for half an hour. */
function watchCheckout() {
  stopWatching?.();
  const started = Date.now();
  let checking = false;
  const check = async () => {
    if (checking || document.visibilityState === 'hidden') return;
    if (Date.now() - started > 30 * 60_000) return stop();
    checking = true;
    try {
      const s = await api<PlusState>('/plus');
      if (s.active && s.source === 'stripe') {
        applyState(s);
        stop();
        usePlusCheckout.setState({ welcome: true });
        if (location.pathname !== '/settings/plus') toast('Verda Plus ist aktiv – danke für dein Abo! 👑', 'success');
      }
    } catch {
      /* offline for a moment: the next round tries again */
    } finally {
      checking = false;
    }
  };
  const id = setInterval(() => void check(), 4000);
  const onShow = () => void check();
  document.addEventListener('visibilitychange', onShow);
  document.addEventListener('resume', onShow);
  window.addEventListener('focus', onShow);
  const stop = () => {
    clearInterval(id);
    document.removeEventListener('visibilitychange', onShow);
    document.removeEventListener('resume', onShow);
    window.removeEventListener('focus', onShow);
    stopWatching = null;
    usePlusCheckout.setState({ waiting: false });
  };
  stopWatching = stop;
  usePlusCheckout.setState({ waiting: true });
}

/**
 * Opens Stripe's payment page in the browser and waits for the payment: the server looks it up at Stripe, so Plus is
 * there as soon as the person comes back. 'active': a payment made earlier has just been found.
 */
export async function subscribePlus(): Promise<'opened' | 'active' | false> {
  try {
    const r = await api<{ url: string | null; plus?: PlusState }>('/plus/checkout', { method: 'POST' });
    if (!r.url) {
      if (r.plus) applyState(r.plus);
      return 'active';
    }
    window.open(r.url, '_blank', 'noopener');
    watchCheckout();
    return 'opened';
  } catch (e) {
    toast(errorText(e), 'error');
    return false;
  }
}

export async function setPlusRenewal(renew: boolean): Promise<boolean> {
  try {
    applyState(await api<PlusState>(renew ? '/plus/resume' : '/plus/cancel', { method: 'POST' }));
    return true;
  } catch (e) {
    toast(errorText(e), 'error');
    return false;
  }
}

/* ───────────── what Plus unlocks ───────────── */

/** App colours: the default green is free, the others come with Plus (CSS: :root[data-accent]). */
export const ACCENTS: { id: string; name: string; swatch: [string, string] }[] = [
  { id: 'verda', name: 'Verda-Grün', swatch: ['#12a072', '#0a6866'] },
  { id: 'ocean', name: 'Ozean', swatch: ['#2b7de9', '#1b4fb0'] },
  { id: 'violet', name: 'Violett', swatch: ['#8b5cf6', '#6528d6'] },
  { id: 'rose', name: 'Rosé', swatch: ['#ec4f8c', '#be1d62'] },
  { id: 'sunset', name: 'Sonnenuntergang', swatch: ['#ea6a12', '#c2410c'] },
  { id: 'gold', name: 'Gold', swatch: ['#c9971a', '#946508'] },
  { id: 'graphite', name: 'Graphit', swatch: ['#5b6b82', '#1e293b'] },
];

const ACCENT_KEY = 'verda.accent';

/** The colour in use: the chosen one while Plus is active, else the default. Weihnachtsrot, a gift from the Advent
 * calendar, needs no Plus. */
export function useAccent(): string {
  return useApp((s) => {
    const a = s.me?.settings?.accent as string | undefined;
    if (a === XMAS_ACCENT.id && hasUnlock(s.me, 'accent:xmas')) return a;
    return a && s.me?.plus?.active && ACCENTS.some((x) => x.id === a) ? a : 'verda';
  });
}

/** e.g. "Ozean" for "ocean" */
export function accentName(id: string) {
  return id === XMAS_ACCENT.id ? XMAS_ACCENT.name : ACCENTS.find((a) => a.id === id)?.name;
}

/** Sets the colour on the page and remembers it, so the next start shows it before the account has loaded. */
export function applyAccent(id: string) {
  const root = document.documentElement;
  if (id === 'verda') {
    delete root.dataset.accent;
    localStorage.removeItem(ACCENT_KEY);
  } else {
    root.dataset.accent = id;
    localStorage.setItem(ACCENT_KEY, id);
  }
}

export function restoreAccent() {
  const id = localStorage.getItem(ACCENT_KEY);
  if (id && (id === XMAS_ACCENT.id || ACCENTS.some((x) => x.id === id))) document.documentElement.dataset.accent = id;
}

export const DEFAULT_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

/** Quick reactions under a message: the Christmas ones when turned on (a gift from the Advent calendar), the person's
 * own six with Plus, else the default ones. */
export function useQuickReactions(): string[] {
  const xmas = useApp((s) => !!s.me?.settings?.xmasReactions && hasUnlock(s.me, 'reactions:xmas'));
  const custom = useApp((s) => (s.me?.plus?.active ? (s.me.settings?.quickReactions as unknown) : undefined));
  if (xmas) return XMAS_REACTIONS;
  return Array.isArray(custom) && custom.length === 6 && custom.every((e) => typeof e === 'string' && e.length <= 16) ? (custom as string[]) : DEFAULT_REACTIONS;
}
