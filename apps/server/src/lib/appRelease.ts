/**
 * The newest Android app, as described by a release.json (APP_UPDATE_MANIFEST_URL), e.g. the one attached to the
 * repository's latest GitHub release: { "version": "1.2.0", "url": "<APK download>", "notes": ["…"], "date": "…" }.
 * Fetched at most every 30 minutes; the apps show "Neue Version herunterladen" when it is newer than they are.
 */
import { config } from '../config.js';

export interface AppRelease {
  version: string;
  url: string;
  notes: string[];
  date: string | null;
}

let cached: { at: number; release: AppRelease | null } | null = null;
let pending: Promise<AppRelease | null> | null = null;

async function load(): Promise<AppRelease | null> {
  const res = await fetch(config.appUpdate.manifestUrl, { signal: AbortSignal.timeout(10_000), redirect: 'follow' });
  if (!res.ok) throw new Error(`release manifest: HTTP ${res.status}`);
  const m: any = await res.json();
  if (typeof m?.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(m.version) || typeof m.url !== 'string' || !/^https:\/\//.test(m.url)) return null;
  return {
    version: m.version,
    url: m.url,
    notes: Array.isArray(m.notes) ? m.notes.filter((n: unknown) => typeof n === 'string').slice(0, 12).map((n: string) => n.slice(0, 200)) : [],
    date: typeof m.date === 'string' ? m.date : null,
  };
}

export async function latestAppRelease(): Promise<AppRelease | null> {
  if (!config.appUpdate.manifestUrl) return null;
  if (cached && Date.now() - cached.at < 30 * 60_000) return cached.release;
  pending ??= load()
    .then((release) => {
      cached = { at: Date.now(), release };
      return release;
    })
    .catch(() => {
      // keep what we knew; try again in 5 minutes
      cached = { at: Date.now() - 25 * 60_000, release: cached?.release ?? null };
      return cached.release;
    })
    .finally(() => {
      pending = null;
    });
  // the configuration must not wait long for GitHub: answer with what we know if it is slow
  return Promise.race([pending, new Promise<AppRelease | null>((r) => setTimeout(() => r(cached?.release ?? null), 1500))]);
}
