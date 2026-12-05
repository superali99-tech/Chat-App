/**
 * The Advent calendar: one door a day from 1 to 24 December. The date that counts is the German one, so the door
 * turns at midnight in Germany, wherever the server or the phone is and whatever date the phone shows. Doors that
 * were missed can still be opened until 6 January. Behind each door is a sticker; some also bring a gift.
 */
import { config } from '../config.js';
import { q } from '../db.js';

export type Gift =
  | { kind: 'plus'; days: number }
  | { kind: 'accent'; id: 'xmas'; name: string }
  | { kind: 'wallpaper'; id: 'winter'; name: string }
  | { kind: 'reactions'; emojis: string[] };

export interface Door {
  day: number;
  /** public/stickers/advent/<sticker>.webp in the app */
  sticker: string;
  emoji: string;
  title: string;
  text: string;
  gift?: Gift;
}

export const XMAS_REACTIONS = ['🎄', '🎅', '⛄', '🎁', '❄️', '🔔'];

export const DOORS: Door[] = [
  { day: 1, sticker: 'glowing-star', emoji: '🌟', title: 'Es geht los!', text: 'Das erste Türchen ist offen! Ab heute wartet jeden Tag eine kleine Überraschung auf dich – mal ein Sticker, mal ein Geschenk.' },
  { day: 2, sticker: 'candle', emoji: '🕯️', title: 'Kerzenschein', text: 'Draußen wird es früh dunkel, drinnen umso gemütlicher. Schick heute jemandem einen warmen Gruß.' },
  { day: 3, sticker: 'snowman', emoji: '☃️', title: 'Schneemann', text: 'Karotte, Kohlen, Schal – fertig ist der Schneemann. Und dieser hier schmilzt nie.' },
  { day: 4, sticker: 'deer', emoji: '🦌', title: 'Rentier', text: 'Wusstest du? Bei Rentieren tragen auch die Weibchen ein Geweih – als einzige Hirschart.' },
  { day: 5, sticker: 'socks', emoji: '🧦', title: 'Kuschelsocken', text: 'Warme Füße sind das halbe Glück. Und heute Abend: Stiefel putzen nicht vergessen!' },
  { day: 6, sticker: 'santa', emoji: '🎅', title: 'Nikolaustag!', text: 'Hoffentlich waren deine Stiefel geputzt – der Nikolaus hat dir etwas mitgebracht.', gift: { kind: 'plus', days: 3 } },
  { day: 7, sticker: 'gloves', emoji: '🧤', title: 'Handschuhe', text: 'Kalte Finger beim Tippen? Dann Handschuhe an – Sprachnachrichten gehen auch damit.' },
  { day: 8, sticker: 'hot-beverage', emoji: '☕', title: 'Heißer Kakao', text: 'Zeit für eine Pause: Kakao, Tee oder Punsch? Hauptsache heiß – und in guter Gesellschaft.' },
  { day: 9, sticker: 'polar-bear', emoji: '🐻‍❄️', title: 'Eisbär', text: 'Unter dem weißen Fell haben Eisbären schwarze Haut. So halten sie in der Kälte die Wärme fest.' },
  { day: 10, sticker: 'scarf', emoji: '🧣', title: 'Weihnachtsrot', text: 'Rot wie ein kuscheliger Weihnachtsschal: Heute bekommt deine App eine neue Farbe.', gift: { kind: 'accent', id: 'xmas', name: 'Weihnachtsrot' } },
  { day: 11, sticker: 'chocolate', emoji: '🍫', title: 'Schokolade', text: 'Ein Stück Schokolade am Tag – in der Adventszeit ist das quasi Pflicht.' },
  { day: 12, sticker: 'cold-face', emoji: '🥶', title: 'Halbzeit!', text: '12 Türchen geschafft, 12 kommen noch. Zieh dich warm an!' },
  { day: 13, sticker: 'snowflake', emoji: '❄️', title: 'Schneeflocke', text: 'Fast jede Schneeflocke hat sechs Arme. Damit es auch in deinen Chats schneit, gibt es heute einen neuen Hintergrund.', gift: { kind: 'wallpaper', id: 'winter', name: 'Winternacht' } },
  { day: 14, sticker: 'sled', emoji: '🛷', title: 'Schlittenfahrt', text: 'Auf die Plätze, fertig, los! Rodeln ist der schnellste Weg den Berg hinunter – und der lustigste.' },
  { day: 15, sticker: 'tangerine', emoji: '🍊', title: 'Mandarine', text: 'Mandarinen, Nüsse und Plätzchen – so duftet die Adventszeit.' },
  { day: 16, sticker: 'ice-skate', emoji: '⛸️', title: 'Schlittschuh', text: 'Eine Pirouette gefällig? Heute ist ein guter Tag für die Eisbahn – oder fürs Sofa.' },
  { day: 17, sticker: 'milk', emoji: '🥛', title: 'Milch & Kekse', text: 'In manchen Ländern stellt man dem Weihnachtsmann Milch und Kekse hin. Wir finden: gute Idee!' },
  { day: 18, sticker: 'bell', emoji: '🔔', title: 'Kling, Glöckchen!', text: 'Ab heute klingt es auch im Chat nach Weihnachten: neue Reaktionen für deine Nachrichten.', gift: { kind: 'reactions', emojis: XMAS_REACTIONS } },
  { day: 19, sticker: 'musical-notes', emoji: '🎶', title: 'Weihnachtslieder', text: 'Welches Weihnachtslied hast du schon den ganzen Tag im Ohr? Teile es mit deinen Freunden!' },
  { day: 20, sticker: 'skis', emoji: '🎿', title: 'Ab auf die Piste', text: 'Schnee, Sonne, Piste – oder Schnee, Sofa, Decke. Beides zählt als Wintersport.' },
  { day: 21, sticker: 'angel', emoji: '👼', title: 'Engelchen', text: 'Sei heute ein Engel für jemanden: Eine liebe Nachricht kann den ganzen Tag retten.' },
  { day: 22, sticker: 'ribbon-heart', emoji: '💝', title: 'Geschenke!', text: 'Nur noch zwei Tage! Sind alle Geschenke eingepackt?' },
  { day: 23, sticker: 'cloud-snow', emoji: '🌨️', title: 'Schneewolke', text: 'Morgen ist Heiligabend! Ob es wohl weiße Weihnachten gibt?' },
  { day: 24, sticker: 'christmas-tree', emoji: '🎄', title: 'Frohe Weihnachten!', text: 'Schön, dass du dabei bist! Unter dem Baum liegt noch etwas für dich.', gift: { kind: 'plus', days: 7 } },
];

/** What a gift unlocks in the app for good, e.g. "accent:xmas". Plus days are not kept here: they run out. */
export function unlockOf(g: Gift | undefined): string | null {
  if (!g) return null;
  if (g.kind === 'accent') return `accent:${g.id}`;
  if (g.kind === 'wallpaper') return `wallpaper:${g.id}`;
  if (g.kind === 'reactions') return 'reactions:xmas';
  return null;
}

/** The clock the calendar reads; tests set their own date here. */
export const adventClock = { now: () => new Date() };

const berlin = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', year: 'numeric', month: 'numeric', day: 'numeric' });

/** Today's date in Germany. */
export function germanDate(at: Date) {
  const parts = berlin.formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return { year: get('year'), month: get('month'), day: get('day') };
}

/**
 * The calendar as it stands now: null outside Advent and Christmas (7 January to 30 November).
 * season: the year of its December. today: the door of the day, null from 25 December. openUpTo: the last door that
 * may be opened (today's, or all 24 after Christmas Eve).
 */
export function adventNow(at = adventClock.now()) {
  const d = germanDate(at);
  if (d.month === 12) return { season: d.year, today: d.day <= 24 ? d.day : null, openUpTo: Math.min(d.day, 24) };
  if (d.month === 1 && d.day <= 6) return { season: d.year - 1, today: null, openUpTo: 24 };
  return null;
}

/** The stickers collected over the years and what the gifts unlocked, for the account in the app. */
export async function adventPerks(userId: string) {
  const days = new Set((await q<{ day: number }>(`SELECT DISTINCT day FROM advent_doors WHERE user_id=$1`, [userId])).map((r) => r.day));
  const doors = DOORS.filter((d) => days.has(d.day));
  return {
    stickers: doors.map((d) => d.sticker),
    unlocks: doors.map((d) => unlockOf(d.gift)).filter((u): u is string => !!u),
  };
}

/** Whether Plus can be given away at all: not when the operator turned Verda Plus off. */
export const plusGiftsPossible = () => config.plus.enabled;
