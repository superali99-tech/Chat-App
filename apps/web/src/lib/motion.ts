/**
 * Soft changes between screens: pages slide like in a native app, windows and menus also leave softly.
 * Everything here steps aside when animations are reduced (system or app setting) or the browser can't do it.
 */
import { useLayoutEffect, type RefObject } from 'react';
import { flushSync } from 'react-dom';

/** forward: a page opens; back: it goes away again; tab: beside each other, as in the tab bar */
export type Motion = 'forward' | 'back' | 'tab' | 'fade';

export const canSlidePages = typeof document !== 'undefined' && typeof document.startViewTransition === 'function';

const reduced = () => document.documentElement.hasAttribute('data-reduce-motion') || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
/** phones show one page at a time; next to the list on large screens, a slide over the whole window would be too much */
const onePage = () => window.matchMedia('(max-width: 760px)').matches;

// tells the style sheet that pages slide, so their own entrance animations are not needed as well
if (canSlidePages) document.documentElement.classList.add('slides');

let running: ViewTransition | null = null;

/** Makes a change to the screen (`change` sets React state) with a transition from the old picture to the new one. */
export function softly(motion: Motion, change: () => void) {
  if (!canSlidePages || reduced() || document.hidden) return change();
  const root = document.documentElement;
  root.dataset.nav = onePage() ? motion : 'fade';
  const vt = document.startViewTransition(() => {
    // windows on their way out belong to the old picture only
    document.querySelectorAll('[data-leaving]').forEach((n) => n.remove());
    flushSync(change);
  });
  running = vt;
  const done = () => {
    if (running !== vt) return;
    running = null;
    delete root.dataset.nav;
  };
  // rejects when the change is skipped for a newer one: the screen is right all the same
  vt.ready.catch(() => {});
  vt.updateCallbackDone.catch(() => {});
  vt.finished.then(done, done);
}

/* ───────────── leaving ───────────── */

/**
 * Lets a window, menu or viewer leave softly. React takes it off the page at once, so its element goes back in for the
 * moment of the animation (styles: [data-leaving] in global.css). It can't be used any more, and doesn't count as open.
 */
export function useSoftExit(ref: RefObject<HTMLElement | null>, ms = 220) {
  useLayoutEffect(() => {
    const el = ref.current;
    return () => {
      if (el) leave(el, ms);
    };
  }, [ref, ms]);
}

function leave(el: HTMLElement, ms: number) {
  if (reduced() || document.hidden || !el.isConnected) return;
  const below = el.parentNode === document.body ? el.previousElementSibling : null;
  const scrolled = [el, ...el.querySelectorAll<HTMLElement>('*')].filter((n) => n.scrollTop > 0).map((n) => [n, n.scrollTop] as const);
  // after React has finished this update
  queueMicrotask(() => {
    if (el.isConnected || running) return;
    el.dataset.leaving = '';
    el.inert = true;
    // above what was open below it, but under anything that opens now
    if (below?.parentNode === document.body) below.after(el);
    else document.body.prepend(el);
    for (const [n, top] of scrolled) n.scrollTop = top;
    setTimeout(() => el.remove(), ms);
  });
}
