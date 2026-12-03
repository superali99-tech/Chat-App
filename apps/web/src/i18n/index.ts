/**
 * Lightweight i18n: German strings are the keys (source language), other languages map them.
 * Missing translations fall back to German. Placeholders: {name}
 */
import { useUi } from '../lib/store';
import { en } from './en';

const dicts: Record<string, Record<string, string>> = { en };

export function t(key: string, vars?: Record<string, string | number>): string {
  const lang = useUi.getState().lang;
  let s = lang === 'de' ? key : dicts[lang]?.[key] ?? key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
  return s;
}

/** re-render components when the language changes */
export function useT() {
  useUi((s) => s.lang);
  return t;
}

export const LANGUAGES = [
  { code: 'de', name: 'Deutsch' },
  { code: 'en', name: 'English' },
] as const;
