/** Verda Plus: who has it, and what it unlocks on the server. */
import { config } from '../config.js';
import { one, q } from '../db.js';
import { toUser } from '../realtime/io.js';

export interface PlusRow {
  plus_until: Date | string | null;
  plus_source: string | null;
  plus_trial_used: boolean;
  plus_cancel_at_period_end: boolean;
}

export const PLUS_COLUMNS = 'plus_until, plus_source, plus_trial_used, plus_cancel_at_period_end';

/** chats a user can pin to the top of the list */
export const PIN_LIMIT = { free: 5, plus: 20 };

export function plusState(r: PlusRow | undefined) {
  const until = r?.plus_until ? new Date(r.plus_until) : null;
  const active = config.plus.enabled && !!until && until.getTime() > Date.now();
  return {
    active,
    until: until ? until.toISOString() : null,
    /** trial | stripe | admin */
    source: active ? r?.plus_source ?? null : null,
    cancelAtPeriodEnd: active && !!r?.plus_cancel_at_period_end,
    trialAvailable: config.plus.enabled && config.plus.trialDays > 0 && !r?.plus_trial_used && !active,
  };
}

export async function hasPlus(userId: string): Promise<boolean> {
  if (!config.plus.enabled) return false;
  const r = await one<{ ok: boolean }>(`SELECT coalesce(plus_until > now(), false) AS ok FROM users WHERE id=$1`, [userId]);
  return !!r?.ok;
}

/** Sets until when a user has Plus, and tells the user's devices. */
export async function setPlus(userId: string, until: Date | null, source: string, extra: { cancelAtPeriodEnd?: boolean; trial?: boolean } = {}) {
  await q(
    `UPDATE users SET plus_until=$2, plus_source=$3, plus_cancel_at_period_end=$4, plus_trial_used = plus_trial_used OR $5 WHERE id=$1`,
    [userId, until, source, !!extra.cancelAtPeriodEnd, !!extra.trial],
  );
  toUser(userId, 'me:update', {});
}
