/** The dot on "Aktuelles": status updates not seen yet, or new posts in channels (neither from muted ones). */
import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { api, cachedGet } from './api';
import { on } from './bus';
import { featureOn } from './features';
import { useApp } from './store';
import type { Channel, StatusGroup } from '../features/status/StatusTab';

const EVENTS = ['ws:connect', 'ws:status:new', 'ws:status:viewed', 'ws:status:deleted', 'ws:channel:post', 'ws:channel:update'];

export function useNewsDot(): boolean {
  const myId = useApp((s) => s.userId);
  const config = useApp((s) => s.config);
  const status = featureOn('status', config);
  const channels = featureOn('channels', config);
  // the Aktuelles page loads the same lists itself; this only reads what is remembered again after they changed
  const onPage = /^\/(status|channels)/.test(useLocation().pathname);
  const [, refresh] = useState(0);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const load = async () => {
      if (!onPage) await Promise.allSettled([...(status ? [api('/status', { cache: true })] : []), ...(channels ? [api('/channels', { cache: true })] : [])]);
      if (!stopped) refresh((n) => n + 1);
    };
    const soon = (ms: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => void load(), ms);
    };
    soon(1200);
    const offs = EVENTS.map((e) => on(e, () => soon(700)));
    return () => {
      stopped = true;
      clearTimeout(timer);
      offs.forEach((f) => f());
    };
  }, [onPage, status, channels, myId]);

  const now = Date.now();
  return (
    (status && !!cachedGet<StatusGroup[]>('/status')?.some((g) => g.userId !== myId && !g.muted && !g.allViewed && g.items.some((i) => Date.parse(i.expiresAt) > now))) ||
    (channels && !!cachedGet<Channel[]>('/channels')?.some((c) => !!c.unread && !c.muted))
  );
}
