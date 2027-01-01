import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { useApp, useUi } from './lib/store';
import { boot, startSession } from './lib/session';
import { DialogHost, Spinner, Toast } from './components/ui';
import AuthFlow from './features/auth/AuthFlow';
import ProfileSetup from './features/auth/ProfileSetup';
import Shell from './components/Shell';
import { AppLock, useAppLock } from './features/settings/AppLock';
import { unlockAudio } from './lib/sound';
import { useSoftExit } from './lib/motion';
import { isNativeApp } from './lib/config';
import { applyAccent, applyBubbles, restoreLook, useAccent, useBubbles } from './lib/plus';
import { wireSpaceNotices } from './features/spaces/model';

const GuestCall = lazy(() => import('./features/calls/GuestCall'));
const ResetPin = lazy(() => import('./features/auth/ResetPin'));
const SpacesApp = lazy(() => import('./features/spaces/SpacesApp'));

/** Phones, in the app and the browser: the layout with the tab bar (760px in global.css). */
const smallScreen = () => isNativeApp() || window.matchMedia('(max-width: 760px)').matches;

let booted = false;
// the app colour of Verda Plus, before the account has loaded
restoreLook();

function useThemeEffect() {
  const theme = useUi((s) => s.theme);
  const fontScale = useUi((s) => s.fontScale);
  useEffect(() => {
    const apply = () => {
      const dark = theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
      document.documentElement.dataset.theme = dark ? 'dark' : 'light';
      document.querySelector('meta[name="theme-color"]:not([media])')?.setAttribute('content', dark ? '#0b1411' : '#0f8f5f');
      if (isNativeApp()) void import('./lib/native').then((n) => n.setSystemBarStyle(dark));
    };
    apply();
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [theme]);
  useEffect(() => {
    document.documentElement.style.setProperty('--scale', String(fontScale));
  }, [fontScale]);
  // Verda Plus app colour: follows the account once it has loaded (and goes back to green when Plus ends)
  const accent = useAccent();
  const bubbles = useBubbles();
  const meLoaded = useApp((s) => !!s.me);
  useEffect(() => {
    if (!meLoaded) return;
    applyAccent(accent);
    applyBubbles(bubbles);
  }, [accent, bubbles, meLoaded]);
  const contrast = useUi((s) => s.contrast);
  const reduceMotion = useUi((s) => s.reduceMotion);
  const lang = useUi((s) => s.lang);
  useEffect(() => {
    document.documentElement.toggleAttribute('data-contrast', contrast);
    document.documentElement.toggleAttribute('data-reduce-motion', reduceMotion);
    document.documentElement.lang = lang;
  }, [contrast, reduceMotion, lang]);
}

export default function App() {
  const phase = useApp((s) => s.phase);
  const userId = useApp((s) => s.userId);
  const loc = useLocation();
  const nav = useNavigate();
  const locked = useAppLock();
  const [addingAccount, setAddingAccount] = useState(false);
  useThemeEffect();

  // Once per page load. Not in the effect below: the router's navigate function changes with every
  // page, and each run of that effect would restart the whole session (splash screen, reconnect).
  useEffect(() => {
    if (booted) return;
    booted = true;
    void boot();
  }, []);

  useEffect(() => {
    const h = (e: Event) => nav((e as CustomEvent).detail);
    window.addEventListener('verda:navigate', h);
    return () => window.removeEventListener('verda:navigate', h);
  }, [nav]);

  useEffect(() => {
    const add = () => setAddingAccount(true);
    window.addEventListener('verda:add-account', add);
    const unlock = () => unlockAudio();
    window.addEventListener('pointerdown', unlock, { once: true });
    return () => {
      window.removeEventListener('verda:add-account', add);
      window.removeEventListener('pointerdown', unlock);
    };
  }, []);

  useEffect(() => {
    if (phase === 'ready') setAddingAccount(false);
  }, [phase, userId]);

  useEffect(() => {
    if (phase !== 'ready') return;
    return wireSpaceNotices();
  }, [phase, userId]);

  useEffect(() => {
    if (phase !== 'ready' || loc.pathname !== '/login') return;
    const home = smallScreen() ? '/chats' : '/server';
    const next = new URLSearchParams(loc.search).get('next') ?? home;
    const local = next.startsWith('/') && !next.startsWith('//') && !next.includes('\\');
    nav(local && next !== '/login' ? next : home, { replace: true });
  }, [phase, loc.pathname, loc.search, nav]);

  // public pages that work without an account
  if (loc.pathname.startsWith('/call/') && (phase === 'auth' || !userId)) {
    return (
      <Suspense fallback={<Splash />}>
        <Routes>
          <Route path="/call/:code" element={<GuestCall />} />
        </Routes>
        <Toast />
      </Suspense>
    );
  }
  if (loc.pathname === '/reset-pin') {
    return (
      <Suspense fallback={<Splash />}>
        <ResetPin />
      </Suspense>
    );
  }

  let content;
  // "/" is the community workspace on the web (as a demo before signing in); phones start with the chats and the tab bar,
  // and the app with the sign-in
  const appStart = phase === 'ready' ? smallScreen() : isNativeApp();
  const workspace = (loc.pathname === '/' && !appStart && !new URLSearchParams(loc.search).has('share')) || /^\/server(?:\/|$)/.test(loc.pathname);
  if (phase === 'boot') content = <Splash />;
  else if (addingAccount) content = <AuthFlow onCancel={() => setAddingAccount(false)} />;
  else if (phase === 'other-tab') content = <OtherTab />;
  else if (phase === 'setup') content = <ProfileSetup />;
  else if (workspace && (phase === 'ready' || phase === 'auth')) content = (
    <Suspense fallback={<Splash />}>
      <Routes>
        <Route path="/" element={<SpacesApp key={userId ?? 'demo'} demo={phase === 'auth'} />} />
        <Route path="/server/invite/:code" element={<SpacesApp key={userId ?? 'demo'} demo={phase === 'auth'} />} />
        <Route path="/server/:spaceId?/:channelId?" element={<SpacesApp key={userId ?? 'demo'} demo={phase === 'auth'} />} />
        <Route path="/server/*" element={<SpacesApp key={userId ?? 'demo'} demo={phase === 'auth'} />} />
      </Routes>
    </Suspense>
  );
  else if (phase === 'auth') content = <AuthFlow />;
  else if (loc.pathname === '/login') content = <Splash />;
  else content = <Shell />;

  return (
    <>
      {content}
      {locked && phase === 'ready' && <AppLock />}
      <DialogHost />
      <Toast />
    </>
  );
}

/** Continues the system's launch screen (logo in the middle); the spinner shows only when a start takes long. */
function Splash() {
  const ref = useRef<HTMLDivElement>(null);
  useSoftExit(ref, 260);
  return (
    <div className="splash" ref={ref}>
      <img src="/logo.svg" alt="Verda" />
      <Spinner />
    </div>
  );
}

function OtherTab() {
  const userId = useApp((s) => s.userId);
  return (
    <div className="auth">
      <div className="auth-card" style={{ textAlign: 'center' }}>
        <img className="logo" src="/logo.svg" alt="" />
        <h1>Verda ist in einem anderen Fenster geöffnet</h1>
        <p className="lead">Aus Sicherheitsgründen (Verschlüsselungsschlüssel dieses Geräts) kann Verda nur in einem Tab gleichzeitig aktiv sein.</p>
        <button className="btn" onClick={() => userId && startSession(userId, { steal: true })}>
          Hier verwenden
        </button>
      </div>
    </div>
  );
}
