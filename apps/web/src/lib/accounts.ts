/**
 * Multiple accounts per installation (switchable like in the mobile app).
 * Refresh tokens live in localStorage (the API is token based, no cookies); private keys live in IndexedDB.
 */
import { apiBase } from './config';

export interface StoredAccount {
  userId: string;
  deviceId: string;
  phone: string;
  displayName?: string | null;
  avatarUrl?: string | null;
  server: string;
  addedAt: number;
}

export interface Tokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

const ACC_KEY = 'verda.accounts';
const ACTIVE_KEY = 'verda.active';
const tokKey = (id: string) => `verda.tok.${id}`;

export function listAccounts(): StoredAccount[] {
  try {
    return JSON.parse(localStorage.getItem(ACC_KEY) || '[]');
  } catch {
    return [];
  }
}

function writeAccounts(list: StoredAccount[]) {
  localStorage.setItem(ACC_KEY, JSON.stringify(list));
}

export function getAccount(userId: string | null | undefined): StoredAccount | undefined {
  return userId ? listAccounts().find((a) => a.userId === userId) : undefined;
}

export function activeAccountId(): string | null {
  const id = localStorage.getItem(ACTIVE_KEY);
  if (id && getAccount(id)) return id;
  return listAccounts()[0]?.userId ?? null;
}

export function setActiveAccount(userId: string) {
  localStorage.setItem(ACTIVE_KEY, userId);
}

export function upsertAccount(acc: Omit<StoredAccount, 'addedAt' | 'server'> & { server?: string }, tokens?: Tokens) {
  const list = listAccounts();
  const i = list.findIndex((a) => a.userId === acc.userId);
  const merged: StoredAccount = { addedAt: Date.now(), server: apiBase(), ...(i >= 0 ? list[i] : {}), ...acc } as StoredAccount;
  if (i >= 0) list[i] = merged;
  else list.push(merged);
  writeAccounts(list);
  if (tokens) setTokens(acc.userId, tokens);
  return merged;
}

export function removeAccount(userId: string) {
  writeAccounts(listAccounts().filter((a) => a.userId !== userId));
  localStorage.removeItem(tokKey(userId));
  if (localStorage.getItem(ACTIVE_KEY) === userId) localStorage.removeItem(ACTIVE_KEY);
}

export function getTokens(userId: string): Tokens | null {
  try {
    return JSON.parse(localStorage.getItem(tokKey(userId)) || 'null');
  } catch {
    return null;
  }
}

export function setTokens(userId: string, t: Tokens) {
  localStorage.setItem(tokKey(userId), JSON.stringify(t));
}

export function tokensFromResponse(r: { accessToken: string; refreshToken: string; expiresIn: number }): Tokens {
  return { accessToken: r.accessToken, refreshToken: r.refreshToken, expiresAt: Date.now() + r.expiresIn * 1000 };
}
