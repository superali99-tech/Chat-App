/** Verda Plus on the client: whether the account has it, what it unlocks, and the ways to get it. */
import { create } from 'zustand';
import { api, errorText } from './api';
import { toast, useApp, type ServerConfig } from './store';
import type { PlusState } from './types';

/**
 * A server from before the yearly plan still names the old price. Nobody can pay there yet, so the app already shows
 * what Plus costs from its update on. A server that takes payments always names its own prices.
 */
export function withCurrentPrices(cfg: ServerConfig): ServerConfig {
  const p = cfg.plus;
  if (!p?.enabled || 'year' in p || p.payments) return cfg;
  return { ...cfg, plus: { ...p, price: '20,99 €', regularPrice: '20,99 €', promo: null, year: { price: '69,99 €', perMonth: '5,84 €', savePercent: 72 } } };
}

/** What makes Plus show up at all: a server that offers it (older servers and PLUS_ENABLED=false don't). */
export function plusOffered(s = useApp.getState()) {
  return !!s.config?.plus?.enabled && !!s.me?.plus;
}

export function hasPlus(s = useApp.getState()) {
  return !!s.me?.plus?.active;
}

/**
 * Plus is bought without a card: active at once, nothing is charged, and it ends by itself. A server before its update
 * says nothing about it; one that already took cards goes on doing so.
 */
export const boughtDirectly = (offer: { payments: boolean; checkout?: 'direct' | 'card' }) => (offer.checkout ? offer.checkout === 'direct' : !offer.payments);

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
export type PlusReason = 'stickers' | 'colors' | 'wallpapers' | 'bubbles' | 'effects' | 'schedule' | 'ghost' | 'badge' | 'stats' | 'pins' | 'reactions' | 'tones' | 'ai';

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
  if (me) useApp.getState().set({ me: { ...me, plus: { active: r.active, until: r.until, source: r.source, cancelAtPeriodEnd: r.cancelAtPeriodEnd, trialAvailable: r.trialAvailable, plan: r.plan } } });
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

/** Who subscribes; handed to Stripe for the card and the invoices. */
export interface PlusBilling {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  street: string;
  zip: string;
  city: string;
  state: string;
  country: string;
}

/**
 * Buys Plus. Without a card it is active at once ('active'). By card: opens Stripe's payment page in the browser and
 * waits for the payment; the server looks it up at Stripe, so Plus is there as soon as the person comes back.
 * `billing` is for Stripe only.
 */
export async function subscribePlus(plan: 'month' | 'year', billing?: PlusBilling): Promise<'opened' | 'active' | false> {
  try {
    const r = await api<{ url: string | null; plus?: PlusState }>('/plus/checkout', { body: { plan, billing } });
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
  { id: 'sunset', name: 'Sonnen\u00aduntergang', swatch: ['#ea6a12', '#c2410c'] },
  { id: 'gold', name: 'Gold', swatch: ['#c9971a', '#946508'] },
  { id: 'graphite', name: 'Graphit', swatch: ['#5b6b82', '#1e293b'] },
  { id: 'turquoise', name: 'Türkis', swatch: ['#0e93a8', '#155e75'] },
  { id: 'cherry', name: 'Kirsche', swatch: ['#e11d48', '#9f1239'] },
  { id: 'indigo', name: 'Nachtblau', swatch: ['#5b5bea', '#3730a3'] },
  { id: 'lavender', name: 'Lavendel', swatch: ['#b04ad8', '#86198f'] },
  { id: 'olive', name: 'Olive', swatch: ['#6b8e1a', '#3f6212'] },
  { id: 'mocha', name: 'Mokka', swatch: ['#a0673f', '#6b3f22'] },
];

const ACCENT_KEY = 'verda.accent';

/** The colour in use: the chosen one while Plus is active, else the default. */
export function useAccent(): string {
  return useApp((s) => {
    const a = s.me?.settings?.accent as string | undefined;
    return a && s.me?.plus?.active && ACCENTS.some((x) => x.id === a) ? a : 'verda';
  });
}

/** e.g. "Ozean" for "ocean" */
export function accentName(id: string) {
  return ACCENTS.find((a) => a.id === id)?.name;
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

export function restoreLook() {
  const id = localStorage.getItem(ACCENT_KEY);
  if (id && ACCENTS.some((x) => x.id === id)) document.documentElement.dataset.accent = id;
  const bubbles = localStorage.getItem(BUBBLES_KEY);
  if (bubbles && BUBBLES.some((x) => x.id === bubbles)) document.documentElement.dataset.bubbles = bubbles;
}

/* Looks of the message bubbles (CSS: :root[data-bubbles]); the default is free. */
export const BUBBLES: { id: string; name: string }[] = [
  { id: 'verda', name: 'Verda' },
  { id: 'round', name: 'Rund' },
  { id: 'tail', name: 'Klassisch' },
  { id: 'edge', name: 'Kantig' },
  { id: 'glass', name: 'Glas' },
  { id: 'outline', name: 'Kontur' },
];

const BUBBLES_KEY = 'verda.bubbles';

export function useBubbles(): string {
  return useApp((s) => {
    const b = s.me?.settings?.bubbles as string | undefined;
    return b && s.me?.plus?.active && BUBBLES.some((x) => x.id === b) ? b : 'verda';
  });
}

export const bubblesName = (id: string) => BUBBLES.find((b) => b.id === id)?.name;

export function applyBubbles(id: string) {
  const root = document.documentElement;
  if (id === 'verda') {
    delete root.dataset.bubbles;
    localStorage.removeItem(BUBBLES_KEY);
  } else {
    root.dataset.bubbles = id;
    localStorage.setItem(BUBBLES_KEY, id);
  }
}

/** Chat backgrounds that come with Plus. Saved as "plus:<id>"; app versions that don't know one show the default. */
export const PLUS_WALLPAPERS: { id: string; name: string; background: string }[] = [
  {
    id: 'plus:aurora',
    name: 'Nordlicht',
    background:
      'radial-gradient(90% 45% at 18% 12%, rgba(52,211,153,.55), transparent 70%), radial-gradient(80% 50% at 88% 30%, rgba(56,189,248,.4), transparent 70%), radial-gradient(90% 45% at 40% 62%, rgba(139,92,246,.38), transparent 72%), linear-gradient(180deg,#04131c,#06231f 55%,#020a10)',
  },
  {
    id: 'plus:galaxy',
    name: 'Galaxie',
    background:
      'radial-gradient(1.4px 1.4px at 12% 18%,#fff,transparent), radial-gradient(1.2px 1.2px at 28% 64%,#dbeafe,transparent), radial-gradient(1.6px 1.6px at 44% 30%,#fff,transparent), radial-gradient(1.2px 1.2px at 58% 78%,#fde68a,transparent), radial-gradient(1.5px 1.5px at 72% 14%,#fff,transparent), radial-gradient(1.2px 1.2px at 84% 52%,#e9d5ff,transparent), radial-gradient(1.4px 1.4px at 92% 84%,#fff,transparent), radial-gradient(1.2px 1.2px at 20% 90%,#fff,transparent), radial-gradient(1.2px 1.2px at 66% 46%,#fff,transparent), radial-gradient(80% 50% at 75% 20%, rgba(217,70,239,.4), transparent 70%), radial-gradient(90% 55% at 15% 70%, rgba(59,130,246,.42), transparent 70%), linear-gradient(160deg,#0b0720,#1b0f3b 55%,#05030f)',
  },
  {
    id: 'plus:sunset',
    name: 'Abendrot',
    background: 'radial-gradient(70% 34% at 50% 74%, rgba(254,215,120,.85), transparent 72%), linear-gradient(180deg,#2b1055 0%,#7a2a6b 34%,#e0576a 62%,#f9a35c 82%,#fcd48a 100%)',
  },
  {
    id: 'plus:ocean',
    name: 'Tiefsee',
    background: 'radial-gradient(120% 40% at 50% -6%, rgba(165,243,252,.6), transparent 70%), radial-gradient(60% 30% at 80% 60%, rgba(34,211,238,.25), transparent 70%), linear-gradient(180deg,#0e7490,#075985 42%,#0c2f55 76%,#071a33)',
  },
  {
    id: 'plus:blossom',
    name: 'Kirschblüte',
    background:
      'radial-gradient(9px 7px at 14% 22%,rgba(244,114,182,.5) 60%,transparent 62%), radial-gradient(7px 9px at 78% 16%,rgba(251,113,133,.42) 60%,transparent 62%), radial-gradient(8px 6px at 62% 48%,rgba(244,114,182,.4) 60%,transparent 62%), radial-gradient(7px 8px at 26% 68%,rgba(251,113,133,.42) 60%,transparent 62%), radial-gradient(9px 7px at 88% 78%,rgba(244,114,182,.45) 60%,transparent 62%), linear-gradient(165deg,#fff1f5,#fbd5e3 55%,#f5c6dd)',
  },
  {
    id: 'plus:meadow',
    name: 'Frühling',
    background: 'radial-gradient(70% 36% at 84% 8%, rgba(255,250,205,.95), transparent 70%), linear-gradient(180deg,#cfeefb 0%,#e6f8ef 46%,#b9e6b6 78%,#8fd19a 100%)',
  },
  {
    id: 'plus:marble',
    name: 'Marmor',
    background:
      'linear-gradient(118deg, transparent 40%, rgba(120,130,145,.28) 41%, transparent 43%), linear-gradient(104deg, transparent 62%, rgba(212,175,55,.4) 62.6%, transparent 64%), linear-gradient(132deg, transparent 18%, rgba(120,130,145,.2) 19%, transparent 22%), linear-gradient(160deg,#fbfbfa,#eceff1 60%,#f7f5f0)',
  },
  {
    id: 'plus:gold',
    name: 'Schwarzgold',
    background:
      'radial-gradient(60% 30% at 85% 6%, rgba(251,191,36,.34), transparent 70%), radial-gradient(60% 34% at 8% 96%, rgba(217,119,6,.34), transparent 70%), repeating-linear-gradient(135deg, rgba(251,191,36,.07) 0 1px, transparent 1px 22px), linear-gradient(180deg,#12100b,#0a0907)',
  },
];

/** Symbols to show next to the name instead of the crown (the server keeps the same list). */
export const PLUS_BADGES: { id: string; name: string }[] = [
  { id: 'crown', name: 'Krone' },
  { id: 'star', name: 'Stern' },
  { id: 'gem', name: 'Diamant' },
  { id: 'heart', name: 'Herz' },
  { id: 'flame', name: 'Flamme' },
  { id: 'bolt', name: 'Blitz' },
  { id: 'clover', name: 'Kleeblatt' },
  { id: 'rocket', name: 'Rakete' },
];

/** Invisible mode: nobody sees you typing, or that you watched their status. */
export const ghostTyping = (s = useApp.getState()) => hasPlus(s) && s.me?.settings?.ghostTyping === true;
export const ghostStatus = (s = useApp.getState()) => hasPlus(s) && s.me?.settings?.ghostStatus === true;

export const DEFAULT_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

/** Quick reactions under a message: the person's own six with Plus, else the default ones. */
export function useQuickReactions(): string[] {
  const custom = useApp((s) => (s.me?.plus?.active ? (s.me.settings?.quickReactions as unknown) : undefined));
  return Array.isArray(custom) && custom.length === 6 && custom.every((e) => typeof e === 'string' && e.length <= 16) ? (custom as string[]) : DEFAULT_REACTIONS;
}
