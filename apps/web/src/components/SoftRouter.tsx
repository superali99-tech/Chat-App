import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Router, UNSAFE_createBrowserHistory as createBrowserHistory, type Location } from 'react-router-dom';
import { softly, type Motion } from '../lib/motion';

/** the pages of the tab bar: they lie next to each other */
const TABS = ['/chats', '/status', '/communities', '/calls', '/settings'];
const trim = (path: string) => (path === '/' ? '/chats' : path.replace(/\/+$/, ''));

/** How to get from one page to another: null for changes within a page. */
export function motionBetween(from: string, to: string, action: string, delta: number | null): Motion | null {
  const a = trim(from);
  const b = trim(to);
  if (a === b || action === 'REPLACE') return null;
  if (TABS.includes(a) && TABS.includes(b)) return 'tab';
  if (action === 'POP') return (delta ?? -1) > 0 ? 'forward' : 'back';
  // "back" buttons open the page above: the list a chat belongs to, or the settings
  if (b.length < a.length && a.startsWith(`${b}/`)) return 'back';
  return TABS.includes(b) ? 'back' : 'forward';
}

/** BrowserRouter with soft page changes. */
export function SoftRouter({ children }: { children: ReactNode }) {
  const [history] = useState(() => createBrowserHistory({ window, v5Compat: true }));
  const [state, setState] = useState<{ action: typeof history.action; location: Location }>({ action: history.action, location: history.location });
  // the page the address bar shows; the screen follows a frame later
  const latest = useRef(state);
  useLayoutEffect(
    () =>
      history.listen(({ action, location, delta }) => {
        const motion = motionBetween(latest.current.location.pathname, location.pathname, action, delta);
        latest.current = { action, location };
        // always the latest: a redirect may have come in between
        const show = () => setState(latest.current);
        if (motion) softly(motion, show);
        else show();
      }),
    [history],
  );
  return (
    <Router location={state.location} navigationType={state.action} navigator={history}>
      {children}
    </Router>
  );
}
