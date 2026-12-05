/**
 * The Advent calendar (lib/advent.ts). The server decides which doors may be opened, by the date in Germany, so
 * nobody gets ahead by changing the date on their phone. A door's gift is given once, the first time it is opened.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { one, q } from '../db.js';
import { forbidden, parse } from '../lib/http.js';
import { requireAuth } from '../lib/auth.js';
import { adventNow, DOORS, plusGiftsPossible, type Door } from '../lib/advent.js';
import { toUser } from '../realtime/io.js';

/** What a Plus gift did: given (until when), or not, because the account pays for Plus already or Plus is off. */
type PlusGift = { given: true; until: string } | { given: false; reason: 'subscribed' | 'off' };

function doorOut(d: Door, openedAt: Date | string, gift: PlusGift | null) {
  return { day: d.day, sticker: d.sticker, emoji: d.emoji, title: d.title, text: d.text, gift: d.gift ?? null, plusGift: gift, openedAt: new Date(openedAt).toISOString() };
}

/** Days of Verda Plus as a present: added to the Plus the account has, or starting now. Not for a paid subscription. */
async function givePlus(userId: string, days: number): Promise<PlusGift> {
  if (!plusGiftsPossible()) return { given: false, reason: 'off' };
  const r = await one<{ plus_until: Date }>(
    `UPDATE users SET
       plus_until = greatest(coalesce(plus_until, now()), now()) + make_interval(days => $2::int),
       plus_source = CASE WHEN plus_until > now() THEN plus_source ELSE 'advent' END,
       plus_cancel_at_period_end = CASE WHEN plus_until > now() THEN plus_cancel_at_period_end ELSE false END
     WHERE id=$1 AND NOT coalesce(plus_until > now() AND plus_source = 'stripe', false)
     RETURNING plus_until`,
    [userId, days],
  );
  return r ? { given: true, until: new Date(r.plus_until).toISOString() } : { given: false, reason: 'subscribed' };
}

/** The calendar of this season for one account: which doors are open, and what was behind them. */
export async function calendarFor(userId: string) {
  const now = adventNow();
  if (!now) return { season: null, today: null, openUpTo: 0, startsAt: '1. Dezember', until: null, plus: plusGiftsPossible(), opened: [] };
  const rows = await q<{ day: number; opened_at: Date; gift: PlusGift | null }>(
    `SELECT day, opened_at, gift FROM advent_doors WHERE user_id=$1 AND year=$2 ORDER BY day`,
    [userId, now.season],
  );
  return {
    season: now.season,
    /** today's door, or null after Christmas Eve */
    today: now.today,
    /** the last door that may be opened */
    openUpTo: now.openUpTo,
    startsAt: null,
    /** missed doors can be opened until then */
    until: '6. Januar',
    /** whether Plus can be a gift on this server */
    plus: plusGiftsPossible(),
    opened: rows.map((r) => doorOut(DOORS[r.day - 1], r.opened_at, r.gift)),
  };
}

export default async function adventRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireAuth);

  app.get('/advent', { config: { summary: 'The Advent calendar: which doors may be opened today and what was behind the opened ones' } }, async (req) =>
    calendarFor(req.auth!.sub),
  );

  app.post('/advent/:day/open', { config: { summary: "Open a door of the Advent calendar (today's or a missed one); its gift comes once" } }, async (req) => {
    const me = req.auth!.sub;
    const { day } = parse(z.object({ day: z.coerce.number().int().min(1).max(24) }), req.params);
    const now = adventNow();
    if (!now) throw forbidden('advent_closed', 'Der Adventskalender öffnet wieder am 1. Dezember.');
    if (day > now.openUpTo) {
      const wait = day - (now.today ?? 24);
      throw forbidden('door_locked', `Türchen ${day} öffnet erst am ${day}. Dezember – ${wait === 1 ? 'also morgen' : `noch ${wait} Tage`}. Nicht schummeln! 😉`);
    }
    const door = DOORS[day - 1];
    const fresh = await one<{ opened_at: Date }>(
      `INSERT INTO advent_doors (user_id, year, day) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING opened_at`,
      [me, now.season, day],
    );
    let opened: { opened_at: Date; gift: PlusGift | null };
    if (fresh) {
      opened = { opened_at: fresh.opened_at, gift: null };
      if (door.gift?.kind === 'plus') {
        opened.gift = await givePlus(me, door.gift.days);
        await q(`UPDATE advent_doors SET gift=$4 WHERE user_id=$1 AND year=$2 AND day=$3`, [me, now.season, day, JSON.stringify(opened.gift)]);
      }
      // the new sticker, a gift and Plus show up on all the account's devices
      toUser(me, 'me:update', {});
    } else {
      // opened before: shown again, without a second gift
      opened = (await one<{ opened_at: Date; gift: PlusGift | null }>(`SELECT opened_at, gift FROM advent_doors WHERE user_id=$1 AND year=$2 AND day=$3`, [me, now.season, day]))!;
    }
    return { door: doorOut(door, opened.opened_at, opened.gift), first: !!fresh, calendar: await calendarFor(me) };
  });
}
