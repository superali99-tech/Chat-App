import { apiBase } from './config';
import { activeAccountId, getAccount, getTokens, setTokens, tokensFromResponse, type Tokens } from './accounts';
import { emit } from './bus';

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public data?: any,
  ) {
    super(message);
  }
}

export interface ApiOptions {
  method?: string;
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined | null>;
  form?: FormData;
  signal?: AbortSignal;
  /** send the access token of this account (default: active account) */
  auth?: boolean;
  userId?: string;
  raw?: boolean;
  /** server to talk to when not authenticated (login on a custom server) */
  base?: string;
}

const refreshing = new Map<string, Promise<Tokens | null>>();

export function baseFor(userId?: string | null): string {
  const acc = getAccount(userId ?? activeAccountId());
  return acc?.server ?? apiBase();
}

async function doRefresh(userId: string): Promise<Tokens | null> {
  const run = async () => {
    const current = getTokens(userId);
    if (!current) return null;
    // another tab may have refreshed in the meantime
    if (current.expiresAt - Date.now() > 60_000) return current;
    const res = await fetch(`${baseFor(userId)}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: current.refreshToken }),
    }).catch(() => null);
    if (!res) return current; // offline: keep tokens, try later
    if (res.status === 401 || res.status === 403) {
      const data = await res.json().catch(() => ({}));
      emit('session:expired', { userId, code: data?.error ?? 'session_expired' });
      return null;
    }
    if (!res.ok) return current;
    const t = tokensFromResponse(await res.json());
    setTokens(userId, t);
    return t;
  };
  // Web Locks: only one tab refreshes at a time (refresh tokens rotate)
  const locks = (navigator as any).locks;
  return locks ? locks.request(`verda-refresh-${userId}`, run) : run();
}

export async function accessToken(userId = activeAccountId(), force = false): Promise<string | null> {
  if (!userId) return null;
  const t = getTokens(userId);
  if (!t) return null;
  if (!force && t.expiresAt - Date.now() > 30_000) return t.accessToken;
  if (force) setTokens(userId, { ...t, expiresAt: 0 });
  let p = refreshing.get(userId);
  if (!p) {
    p = doRefresh(userId).finally(() => refreshing.delete(userId));
    refreshing.set(userId, p);
  }
  const fresh = await p;
  return fresh?.accessToken ?? null;
}

function buildUrl(base: string, path: string, query?: ApiOptions['query']) {
  const u = new URL(base + path, window.location.href);
  for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, String(v));
  return u.toString();
}

export async function api<T = any>(path: string, opts: ApiOptions = {}): Promise<T> {
  const auth = opts.auth !== false;
  const userId = opts.userId ?? activeAccountId();
  const base = opts.base ?? (auth ? baseFor(userId) : apiBase());
  const url = buildUrl(base, path, opts.query);
  const attempt = async (forceRefresh: boolean): Promise<Response> => {
    const headers: Record<string, string> = {};
    if (auth) {
      const tok = await accessToken(userId, forceRefresh);
      if (tok) headers.Authorization = `Bearer ${tok}`;
    }
    let body: BodyInit | undefined;
    if (opts.form) body = opts.form;
    else if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(opts.body);
    }
    return fetch(url, { method: opts.method ?? (body ? 'POST' : 'GET'), headers, body, signal: opts.signal });
  };
  let res: Response;
  try {
    res = await attempt(false);
    if (res.status === 401 && auth) res = await attempt(true);
  } catch (e: any) {
    if (e?.name === 'AbortError') throw e;
    throw new ApiError(0, 'network', 'Keine Verbindung zum Server');
  }
  if (opts.raw && res.ok) return res as unknown as T;
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) {
    const code = data?.error ?? `http_${res.status}`;
    if (code === 'maintenance') emit('maintenance', { enabled: true, message: data?.message });
    if (res.status === 401 && auth) emit('session:expired', { userId, code });
    throw new ApiError(res.status, code, data?.message ?? res.statusText ?? 'Fehler', data);
  }
  return data as T;
}

/** Multipart upload with progress (fetch has no upload progress). */
export function upload<T = any>(
  path: string,
  form: FormData,
  opts: { onProgress?: (p: number) => void; signal?: AbortSignal; query?: ApiOptions['query']; method?: 'POST' | 'PUT' } = {},
): Promise<T> {
  return new Promise(async (resolve, reject) => {
    const tok = await accessToken();
    const xhr = new XMLHttpRequest();
    xhr.open(opts.method ?? 'POST', buildUrl(baseFor(), path, opts.query));
    if (tok) xhr.setRequestHeader('Authorization', `Bearer ${tok}`);
    xhr.upload.onprogress = (e) => e.lengthComputable && opts.onProgress?.(e.loaded / e.total);
    xhr.onload = () => {
      let data: any = null;
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        /* empty */
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data);
      else reject(new ApiError(xhr.status, data?.error ?? `http_${xhr.status}`, data?.message ?? 'Upload fehlgeschlagen', data));
    };
    xhr.onerror = () => reject(new ApiError(0, 'network', 'Upload fehlgeschlagen (Netzwerk)'));
    xhr.onabort = () => reject(new DOMException('aborted', 'AbortError'));
    opts.signal?.addEventListener('abort', () => xhr.abort());
    xhr.send(form);
  });
}

export function mediaUrl(id: string, thumb = false) {
  return `${baseFor()}/media/${id}${thumb ? '?thumb=1' : ''}`;
}

/** Turns server-provided absolute media URLs into URLs on the base this client uses (proxy setups). */
export function absMedia(url: string | null | undefined): string | undefined {
  if (!url) return undefined;
  const m = url.match(/\/media\/([0-9a-f-]{36})(\?.*)?$/);
  if (m) return `${baseFor()}/media/${m[1]}${m[2] ?? ''}`;
  return url;
}

export function errorText(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error) return e.message;
  return String(e);
}
