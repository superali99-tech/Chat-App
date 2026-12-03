import { useCallback, useEffect, useState } from 'react';
import { downloadMedia } from '../lib/media';
import { getMedia } from '../lib/db';
import { useApp } from '../lib/store';
import type { MediaRef, MessageType } from '../lib/types';

const urls = new Map<string, string>();

export function objectUrlFor(id: string, blob: Blob) {
  let u = urls.get(id);
  if (!u) {
    u = URL.createObjectURL(blob);
    urls.set(id, u);
  }
  return u;
}

export function forgetObjectUrl(id: string) {
  const u = urls.get(id);
  if (u) URL.revokeObjectURL(u);
  urls.delete(id);
}

type AutoMode = 'always' | 'wifi' | 'never';

/** Auto-download rules from Settings → Storage & data. */
export function autoDownloadAllowed(type: MessageType, size: number): boolean {
  const s = (useApp.getState().me?.settings?.autoDownload ?? {}) as Partial<Record<'photos' | 'audio' | 'video' | 'documents', AutoMode>>;
  const conn = (navigator as any).connection;
  if (conn?.saveData) return type === 'sticker' || (type === 'voice' && size < 2_000_000);
  const onWifi = !conn?.type || conn.type === 'wifi' || conn.type === 'ethernet';
  const kind = type === 'image' || type === 'sticker' || type === 'gif' ? 'photos' : type === 'voice' || type === 'audio' ? 'audio' : type === 'video' || type === 'videonote' ? 'video' : 'documents';
  const defaults: Record<string, AutoMode> = { photos: 'always', audio: 'always', video: 'wifi', documents: 'never' };
  const mode = s[kind] ?? defaults[kind];
  if (type === 'sticker' || type === 'videonote') return mode !== 'never' || size < 3_000_000;
  if (mode === 'never') return false;
  if (mode === 'wifi' && !onWifi) return false;
  return size < 64 * 1024 * 1024;
}

/** Decrypted media as object URL (from local cache, or downloaded + decrypted on demand). */
export function useMediaUrl(ref: MediaRef | undefined, chatId?: string, auto = true) {
  const id = ref?.id;
  const [url, setUrl] = useState<string | undefined>(id ? urls.get(id) : undefined);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    if (!ref) return;
    const known = urls.get(ref.id);
    if (known) return setUrl(known);
    setError(null);
    setProgress(0);
    try {
      const blob = await downloadMedia(ref, chatId, (p) => setProgress(p));
      setUrl(objectUrlFor(ref.id, blob));
    } catch (e) {
      setError((e as Error).message || 'Download fehlgeschlagen');
    } finally {
      setProgress(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, chatId]);
  useEffect(() => {
    let alive = true;
    setUrl(id ? urls.get(id) : undefined);
    setError(null);
    if (!ref || urls.has(ref.id)) return;
    void getMedia(ref.id).then((b) => {
      if (!alive) return;
      if (b) setUrl(objectUrlFor(ref.id, b));
      else if (auto && !ref.id.startsWith('local:')) void load();
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, auto]);
  return { url, progress, error, load };
}
