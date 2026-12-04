import { api, cachedGet } from './api';
import { confirmDialog } from '../components/ui';
import { toast, useApp } from './store';

export interface AiStatus {
  available: boolean;
  blockedReason: string | null;
  provider: string;
  model: string;
  webSearch: boolean;
  consent: { version: string; at: string } | null;
  privacyVersion: string;
  dailyLimit: number;
  usedToday: number;
}

export const AI_NOTICE =
  'Der KI-Assistent wird von einem externen Anbieter (Anthropic, Claude) betrieben. Ende-zu-Ende-verschlüsselte Chats sind für die KI grundsätzlich nicht sichtbar.\n\n' +
  '• An die KI wird nur übermittelt, was du im KI-Assistenten eingibst oder ausdrücklich freigibst (z. B. ausgewählte Nachrichten zum Zusammenfassen oder Übersetzen). Vor jeder Freigabe aus einem Chat wird dir der Inhalt angezeigt.\n' +
  '• Der API-Schlüssel liegt ausschließlich auf dem Server. Deine Anfragen werden nicht zum Training verwendet.\n' +
  '• KI-Verläufe kannst du jederzeit löschen. Die Zustimmung kannst du in Einstellungen → Datenschutz → KI-Assistent widerrufen.\n' +
  '• KI-Antworten können fehlerhaft sein. Prüfe wichtige Informationen.';

let cached: { at: number; s: AiStatus } | null = null;

export async function aiStatus(force = false): Promise<AiStatus> {
  if (!cached || force || Date.now() - cached.at > 60_000) cached = { at: Date.now(), s: await api<AiStatus>('/ai/status', { cache: true }) };
  return cached.s;
}

/** The last known AI status, to show at once while it is fetched again. */
export function lastAiStatus(): AiStatus | null {
  return cached?.s ?? cachedGet<AiStatus>('/ai/status') ?? null;
}

export async function setAiConsent(accept: boolean) {
  await api('/ai/consent', { body: { accept } });
  cached = null;
}

export async function ensureAiConsent(): Promise<boolean> {
  let s: AiStatus;
  try {
    s = await aiStatus(true);
  } catch {
    toast('KI-Assistent nicht erreichbar', 'error');
    return false;
  }
  if (!s.available) {
    toast('Der KI-Assistent ist auf diesem Server nicht eingerichtet (API-Schlüssel fehlt).', 'error');
    return false;
  }
  if (s.blockedReason) {
    toast(s.blockedReason, 'error');
    return false;
  }
  if (s.consent) return true;
  const ok = await confirmDialog('KI-Assistent – Datenschutzhinweise', AI_NOTICE, { confirmLabel: 'Zustimmen und fortfahren' });
  if (!ok) return false;
  await setAiConsent(true);
  return true;
}

export type AssistTask = 'summarize' | 'translate' | 'improve' | 'correct' | 'shorten' | 'formal' | 'casual' | 'reply' | 'explain' | 'transcript_summary';

/**
 * Processes content the user explicitly selected. The exact content is shown and must be confirmed
 * before anything leaves the device (private chats are end-to-end encrypted).
 */
export async function aiAssist(
  task: AssistTask,
  input: { text?: string; messages?: { from: string; text: string; at?: string }[]; targetLanguage?: string },
  opts: { skipConfirm?: boolean } = {},
): Promise<{ text: string; suggestions?: string[]; truncated: boolean } | null> {
  if (!(await ensureAiConsent())) return null;
  if (!opts.skipConfirm) {
    const preview = input.text ?? (input.messages ?? []).map((m) => `${m.from}: ${m.text}`).join('\n');
    const short = preview.length > 900 ? `${preview.slice(0, 900)} … (${preview.length} Zeichen)` : preview;
    const ok = await confirmDialog(
      'Inhalt an den KI-Dienst übermitteln?',
      `Nur dieser Inhalt wird zur Verarbeitung an den KI-Dienst (Anthropic) gesendet und dort nicht dauerhaft gespeichert:\n\n„${short}“`,
      { confirmLabel: 'Übermitteln' },
    );
    if (!ok) return null;
  }
  return api('/ai/assist', { body: { task, ...input, consentConfirmed: true } });
}

/** AI helpers inside chats are shown only if the server has a provider, the account is not restricted and the user did not hide them. */
export function aiInChatsAllowed(st: { config: { integrations: { ai: boolean } } | null; me: { settings: Record<string, any>; restrictions: { aiDisabled: boolean } | null } | null } = useApp.getState()) {
  return !!st.config?.integrations.ai && (st.config as { features?: Record<string, boolean> }).features?.ai !== false && !st.me?.restrictions?.aiDisabled && st.me?.settings?.aiInChats !== false;
}
