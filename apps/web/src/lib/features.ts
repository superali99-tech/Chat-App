/**
 * Feature flags from GET /config (admin console → Funktionen). The server evaluates them per user
 * (rollout) and enforces them; the client only hides entry points. Missing flags mean "available".
 */
import { useApp, type ServerConfig } from './store';

export function featureOn(key: string, cfg: ServerConfig | null = useApp.getState().config): boolean {
  return cfg?.features?.[key] !== false;
}

export function useFeature(key: string): boolean {
  return useApp((s) => s.config?.features?.[key] !== false);
}
