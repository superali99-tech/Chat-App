import { parsePhoneNumberFromString } from 'libphonenumber-js/max';
import { badRequest } from './http.js';

/** Normalise to E.164; throws 400 for invalid numbers. */
export function normalizePhone(input: string, defaultCountry?: string): string {
  const p = parsePhoneNumberFromString(input.trim(), (defaultCountry?.toUpperCase() as any) || undefined);
  if (!p || !p.isValid()) throw badRequest('invalid_phone', 'Ungültige Telefonnummer');
  return p.number;
}

export function tryNormalizePhone(input: string, defaultCountry?: string): string | null {
  try {
    return normalizePhone(input, defaultCountry);
  } catch {
    return null;
  }
}

/** Test numbers (+999…) are allowed in development for automated tests. */
export function isTestNumber(e164: string) {
  return /^\+99900\d{6,}$/.test(e164);
}
