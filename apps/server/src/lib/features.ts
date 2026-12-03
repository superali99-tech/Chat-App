/**
 * Feature flags (admin console → Funktionen). A flag that is switched off disables the feature for
 * everyone; with a rollout below 100 % only a stable share of users gets it (same users every time,
 * independently per flag). Unknown flags never block anything.
 */
import { createHash } from 'node:crypto';
import { q } from '../db.js';
import { unavailable } from './http.js';

interface Flag {
  enabled: boolean;
  rollout: number;
}

const TTL_MS = 10_000; // other server instances pick up changes within this time
let cache: { at: number; flags: Map<string, Flag> } | null = null;

async function load(): Promise<Map<string, Flag>> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.flags;
  const rows = await q(`SELECT key, enabled, rollout FROM feature_flags`);
  const flags = new Map(rows.map((r) => [r.key as string, { enabled: !!r.enabled, rollout: Number(r.rollout ?? 100) }]));
  cache = { at: Date.now(), flags };
  return flags;
}

export function invalidateFlags() {
  cache = null;
}

/** stable bucket 0–99 per flag and user */
export function rolloutBucket(key: string, userId: string): number {
  return createHash('sha256').update(`${key}:${userId}`).digest().readUInt32BE(0) % 100;
}

function evaluate(key: string, f: Flag | undefined, userId: string | null | undefined): boolean {
  if (!f) return true;
  if (!f.enabled) return false;
  if (f.rollout >= 100) return true;
  return !!userId && rolloutBucket(key, userId) < f.rollout;
}

/** is the feature available to this user (respects the rollout percentage)? */
export async function featureEnabled(key: string, userId?: string | null): Promise<boolean> {
  return evaluate(key, (await load()).get(key), userId);
}

/** is the feature switched on at all (ignores the rollout, e.g. for guests or the other side of an interaction)? */
export async function featureSwitchedOn(key: string): Promise<boolean> {
  const f = (await load()).get(key);
  return !f || f.enabled;
}

export async function flagsFor(userId?: string | null): Promise<Record<string, boolean>> {
  const flags = await load();
  return Object.fromEntries([...flags].map(([k, f]) => [k, evaluate(k, f, userId)]));
}

const DISABLED_TEXT: Record<string, string> = {
  ai: 'Der KI-Assistent ist derzeit nicht verfügbar.',
  channels: 'Kanäle sind derzeit nicht verfügbar.',
  communities: 'Communitys sind derzeit nicht verfügbar.',
  status: 'Status-Updates sind derzeit nicht verfügbar.',
  business: 'Business-Funktionen sind derzeit nicht verfügbar.',
  group_calls: 'Gruppenanrufe sind derzeit nicht verfügbar.',
  call_links: 'Anruflinks sind derzeit nicht verfügbar.',
  gifs: 'Die GIF-Suche ist derzeit nicht verfügbar.',
  link_previews: 'Linkvorschauen sind derzeit nicht verfügbar.',
  backups: 'Cloud-Backups sind derzeit nicht verfügbar.',
};

export function featureDisabled(key: string) {
  return unavailable('feature_disabled', DISABLED_TEXT[key] ?? 'Diese Funktion ist derzeit nicht verfügbar.');
}

export async function requireFeature(key: string, userId?: string | null): Promise<void> {
  if (!(await featureEnabled(key, userId))) throw featureDisabled(key);
}
