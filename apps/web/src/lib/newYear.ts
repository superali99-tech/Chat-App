/**
 * New Year in Verda: from 31 December to 31 January the start animation (fireworks, see index.html) wishes a happy
 * new year, and a card on Chats does too. Afterwards the fireworks still open the app, with Verda's name.
 */

/** The year being welcomed (2027 from 31 December 2026 to 31 January 2027), else null. */
export function newYear(d = new Date()): number | null {
  if (d.getMonth() === 11 && d.getDate() === 31) return d.getFullYear() + 1;
  return d.getMonth() === 0 ? d.getFullYear() : null;
}

const CARD_KEY = 'verda.newYear.card';

/** The greeting on Chats, once closed, stays away for that year. */
export const newYearCardClosed = (year: number) => localStorage.getItem(CARD_KEY) === String(year);
export const closeNewYearCard = (year: number) => localStorage.setItem(CARD_KEY, String(year));
