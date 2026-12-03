import { lazy, Suspense, useEffect, useState } from 'react';
import { Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { useApp, useUi } from './lib/store';
import { boot, startSession } from './lib/session';
import { DialogHost, Spinner, Toast } from './components/ui';
import { ErrorBoundary } from './components/ErrorBoundary';
import AuthFlow from './features/auth/AuthFlow';
import ProfileSetup from './features/auth/ProfileSetup';
import Shell from './components/Shell';
import { AppLock, useAppLock } from './features/settings/AppLock';
import { unlockAudio } from './lib/sound';

const GuestCall = lazy(() => import('./features/calls/GuestCall'));
const ResetPin = lazy(() => import('./features/auth/ResetPin'));

function useThemeEffect() {
  const theme = useUi((s) => s.theme);
  const fontScale = useUi((s) => s.fontScale);
  useEffect(() => {
    const apply = () => {
      const dark = theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
      document.documentElement.dataset.theme = dark ? 'dark' : 'light';
      document.querySelector('meta[name="theme-color"]:not([media])')?.setAttribute('content', dark ? '#0b1411' : '#0f8f5f');
    };
    apply();
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [theme]);
  useEffect(() => {
    document.documentElement.style.setProperty('--scale', String(fontScale));
  }, [fontScale]);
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

  // boot exactly once (boot() is idempotent, StrictMode mounts effects twice in development)
  useEffect(() => {
    void boot();
  }, []);

  useEffect(() => {
    // `nav` changes on every navigation (declarative router): only listeners may depend on it
    const h = (e: Event) => nav((e as CustomEvent).detail);
    window.addEventListener('verda:navigate', h);
    const add = () => setAddingAccount(true);
    window.addEventListener('verda:add-account', add);
    const unlock = () => unlockAudio();
    window.addEventListener('pointerdown', unlock, { once: true });
    return () => {
      window.removeEventListener('verda:navigate', h);
      window.removeEventListener('verda:add-account', add);
      window.removeEventListener('pointerdown', unlock);
    };
  }, [nav]);

  useEffect(() => {
    if (phase === 'ready') setAddingAccount(false);
  }, [phase, userId]);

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
  if (phase === 'boot') content = <Splash />;
  else if (phase === 'auth' || addingAccount) content = <AuthFlow onCancel={addingAccount ? () => setAddingAccount(false) : undefined} />;
  else if (phase === 'other-tab') content = <OtherTab />;
  else if (phase === 'setup') content = <ProfileSetup />;
  else content = <Shell />;

  return (
    <>
      <ErrorBoundary area="Verda" full resetKey={phase}>
        {content}
      </ErrorBoundary>
      {locked && phase === 'ready' && <AppLock />}
      <DialogHost />
      <Toast />
    </>
  );
}

function Splash() {
  return (
    <div className="center" style={{ height: '100%', flexDirection: 'column', gap: 18 }}>
      <img src="/logo.svg" alt="Verda" style={{ width: 84 }} />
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
