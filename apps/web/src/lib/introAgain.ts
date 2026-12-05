/**
 * The Christmas intro (index.html) plays when the app starts. In the Android app, Back and Home only move Verda to the
 * background, so it seldom starts anew: the intro plays again when the app comes back after a while. Not after a
 * quick look elsewhere, not when Verda itself sent the person elsewhere a moment before (photo picker, camera, a link,
 * the payment page), not during a call, and not when a notification or a link opens a screen (native.ts skips it).
 */
import { App } from '@capacitor/app';
import { useSeason } from './season';
import { useUi } from './store';
import { useCall } from './call';

declare global {
  interface Window {
    /** set by index.html in the Christmas season */
    verdaIntro?: { play: () => void; skip: () => boolean };
  }
}

/** how long the app must have been in the background */
const AWAY_MS = 30_000;
/**
 * a tap in the app this shortly before it went to the background: Verda opened something else. Taps that became a
 * system gesture (swiping home or back) end without a click, so they do not count.
 */
const SENT_AWAY_MS = 5_000;

/** after a notification or a link opened a screen: the app comes back to the front around then, without the intro */
let quietUntil = 0;

export function playIntroOnReturn() {
  let lastTap = 0;
  let away: { at: number; sentAway: boolean } | null = null;
  window.addEventListener('click', () => void (lastTap = Date.now()), { capture: true, passive: true });

  const leave = () => {
    if (!away) away = { at: Date.now(), sentAway: Date.now() - lastTap < SENT_AWAY_MS };
  };
  const back = () => {
    const was = away;
    away = null;
    if (!was || was.sentAway || Date.now() - was.at < AWAY_MS || Date.now() < quietUntil) return;
    if (!useSeason.getState().xmas || useUi.getState().reduceMotion) return;
    const call = useCall.getState();
    if (call.phase !== 'idle' || call.incoming.length > 0) return;
    if (/^\/(call|reset-pin|share)\b/.test(location.pathname)) return;
    window.verdaIntro?.play();
  };

  // both report the same switch; whichever comes first counts
  document.addEventListener('visibilitychange', () => (document.visibilityState === 'hidden' ? leave() : back()));
  void App.addListener('appStateChange', ({ isActive }) => (isActive ? back() : leave()));
}

/**
 * Ends the intro at once, e.g. when a notification opens a chat, and keeps it away while the app comes to the front
 * (Android may report the notification before the app is back). Returns whether it was playing.
 */
export function skipIntro(): boolean {
  quietUntil = Date.now() + 3_000;
  return window.verdaIntro?.skip() ?? false;
}
