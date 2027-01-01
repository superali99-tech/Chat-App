/** Verda Plus: who has it, and what it unlocks on the server. */
import { config, euro } from '../config.js';
import { one, q } from '../db.js';
import { toUser } from '../realtime/io.js';

export interface PlusRow {
  plus_until: Date | string | null;
  plus_source: string | null;
  plus_trial_used: boolean;
  plus_cancel_at_period_end: boolean;
  plus_plan?: string | null;
}

export type PlusPlan = 'month' | 'year';

export const PLUS_COLUMNS = 'plus_until, plus_source, plus_trial_used, plus_cancel_at_period_end, plus_plan';

/** What a new subscription costs now: the offer while it runs, else the regular price. */
export function plusOffer(now = Date.now()) {
  const p = config.plus.promo;
  const until = p.until ? Date.parse(p.until) : NaN;
  const promo = p.cents > 0 && p.cents < config.plus.priceCents && until > now;
  return {
    cents: promo ? p.cents : config.plus.priceCents,
    /** the price to pay a month, e.g. "6,99 €" */
    price: promo ? euro(p.cents) : config.plus.priceLabel,
    /** the price without the offer, e.g. "11,99 €" */
    regularPrice: config.plus.priceLabel,
    promo: promo ? { label: p.label, until: new Date(until).toISOString() } : null,
    year: yearOffer(),
  };
}

/** A whole year of Plus, paid at once: its price, what that is a month, and how much it saves against twelve months. */
function yearOffer() {
  const cents = config.plus.yearCents;
  if (cents <= 0) return null;
  return {
    price: euro(cents),
    perMonth: euro(Math.ceil(cents / 12)),
    savePercent: Math.max(0, Math.floor((1 - cents / (config.plus.priceCents * 12)) * 100)),
  };
}

/** chats a user can pin to the top of the list */
export const PIN_LIMIT = { free: 5, plus: 50 };

export function plusState(r: PlusRow | undefined) {
  const until = r?.plus_until ? new Date(r.plus_until) : null;
  const active = config.plus.enabled && !!until && until.getTime() > Date.now();
  return {
    active,
    until: until ? until.toISOString() : null,
    /** trial | order (bought in the app without a card) | stripe | admin | advent */
    source: active ? r?.plus_source ?? null : null,
    cancelAtPeriodEnd: active && !!r?.plus_cancel_at_period_end,
    /** what was bought: a month or a year */
    plan: active && (r?.plus_source === 'stripe' || r?.plus_source === 'order') ? ((r.plus_plan as PlusPlan | null | undefined) ?? 'month') : null,
    trialAvailable: config.plus.enabled && config.plus.trialDays > 0 && !r?.plus_trial_used && !active,
  };
}

export async function hasPlus(userId: string): Promise<boolean> {
  if (!config.plus.enabled) return false;
  const r = await one<{ ok: boolean }>(`SELECT coalesce(plus_until > now(), false) AS ok FROM users WHERE id=$1`, [userId]);
  return !!r?.ok;
}

/** Whether the app can sell something now, and how: without a card at once, or by card on Stripe's page. */
export const shop = () => ({
  payments: !config.payments.card || !!config.stripe.secretKey,
  checkout: config.payments.card ? ('card' as const) : ('direct' as const),
});

/**
 * Buys a month or a year of Plus without a card: it counts at once, after the days of a trial or gift that are left,
 * and ends by itself. False if Plus has been bought already and still runs (also for a second tap at the same moment).
 */
export async function buyPlus(userId: string, plan: PlusPlan): Promise<boolean> {
  const bought = await one(
    `UPDATE users SET plus_until = greatest(now(), coalesce(plus_until, now())) + $2::interval, plus_source='order', plus_plan=$3, plus_cancel_at_period_end=false
      WHERE id=$1 AND NOT (coalesce(plus_until > now(), false) AND coalesce(plus_source IN ('order', 'stripe'), false)) RETURNING 1`,
    [userId, plan === 'year' ? '1 year' : '1 month', plan],
  );
  if (bought) toUser(userId, 'me:update', {});
  return !!bought;
}

/** Sets until when a user has Plus, and tells the user's devices. */
export async function setPlus(userId: string, until: Date | null, source: string, extra: { cancelAtPeriodEnd?: boolean; trial?: boolean } = {}) {
  await q(
    `UPDATE users SET plus_until=$2, plus_source=$3, plus_cancel_at_period_end=$4, plus_trial_used = plus_trial_used OR $5 WHERE id=$1`,
    [userId, until, source, !!extra.cancelAtPeriodEnd, !!extra.trial],
  );
  toUser(userId, 'me:update', {});
}
