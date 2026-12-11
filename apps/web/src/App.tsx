import { lazy, Suspense, useEffect, useState } from 'react';
import { Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { useApp, useUi } from './lib/store';
import { boot, startSession } from './lib/session';
import { DialogHost, Spinner, Toast } from './components/ui';
import AuthFlow from './features/auth/AuthFlow';
import ProfileSetup from './features/auth/ProfileSetup';
import Shell from './components/Shell';
import { AppLock, useAppLock } from './features/settings/AppLock';
import { unlockAudio } from './lib/sound';
import { isNativeApp } from './lib/config';
import { applyAccent, restoreAccent, useAccent } from './lib/plus';
import { useLogo } from './lib/season';
import { wireSpaceNotices } from './features/spaces/model';

const GuestCall = lazy(() => import('./features/calls/GuestCall'));
const ResetPin = lazy(() => import('./features/auth/ResetPin'));
const SpacesApp = lazy(() => import('./features/spaces/SpacesApp'));

let booted = false;
// the app colour of Verda Plus, before the account has loaded
restoreAccent();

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
  const meLoaded = useApp((s) => !!s.me);
  useEffect(() => {
    if (meLoaded) applyAccent(accent);
  }, [accent, meLoaded]);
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
    const next = new URLSearchParams(loc.search).get('next') ?? '/server';
    const local = next.startsWith('/') && !next.startsWith('//') && !next.includes('\\');
    nav(local && next !== '/login' ? next : '/server', { replace: true });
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
  const workspace = (loc.pathname === '/' && !new URLSearchParams(loc.search).has('share')) || /^\/server(?:\/|$)/.test(loc.pathname);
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
  const logo = useLogo();
  return (
    <div className="splash">
      <img src={logo} alt="Verda" />
      <Spinner />
    </div>
  );
}

function OtherTab() {
  const userId = useApp((s) => s.userId);
  const logo = useLogo();
  return (
    <div className="auth">
      <div className="auth-card" style={{ textAlign: 'center' }}>
        <img className="logo" src={logo} alt="" />
        <h1>Verda ist in einem anderen Fenster geöffnet</h1>
        <p className="lead">Aus Sicherheitsgründen (Verschlüsselungsschlüssel dieses Geräts) kann Verda nur in einem Tab gleichzeitig aktiv sein.</p>
        <button className="btn" onClick={() => userId && startSession(userId, { steal: true })}>
          Hier verwenden
        </button>
      </div>
    </div>
  );
}
