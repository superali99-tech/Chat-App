/**
 * An API key of one's own for the assistant, for people without Verda Plus (Plus includes it). The key stays on this
 * device, in the database of the account; the server passes it on with this person's AI requests and does not keep it.
 */
import { create } from 'zustand';
import { addPathHeaders, api } from './api';
import { kv } from './db';
import { useApp } from './store';

const KEY = 'aiKey';

export const useAiKey = create<{ key: string | null }>(() => ({ key: null }));

export async function loadAiKey() {
  useAiKey.setState({ key: (await kv.get<string>(KEY)) ?? null });
}

/** What goes along with AI requests. Servers from before this feature would refuse the header. */
export function aiKeyHeaders(): Record<string, string> {
  const { key } = useAiKey.getState();
  const { me, config } = useApp.getState();
  return key && config?.integrations.aiOwnKey && !(me?.plus?.active && config.integrations.ai) ? { 'X-AI-Key': key } : {};
}

addPathHeaders((path, userId) => (path.startsWith('/ai/') && userId === useApp.getState().userId ? aiKeyHeaders() : {}));

/** Checks the key with the provider and keeps it on this device. Throws with the reason if it does not work. */
export async function saveAiKey(key: string) {
  await api('/ai/key/check', { method: 'POST', headers: { 'X-AI-Key': key } });
  await kv.set(KEY, key);
  useAiKey.setState({ key });
}

export async function removeAiKey() {
  await kv.del(KEY);
  useAiKey.setState({ key: null });
}
