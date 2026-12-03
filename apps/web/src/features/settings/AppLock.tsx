import { useEffect, useState } from 'react';
import { Fingerprint, Lock } from 'lucide-react';
import { create } from 'zustand';
import { getLockConfig, verifyBiometric, verifySecret, type AppLockConfig } from '../../lib/applock';
import { OtpInput } from '../auth/AuthFlow';
import { useApp } from '../../lib/store';

const useLock = create<{ locked: boolean; set: (l: boolean) => void }>((set) => ({ locked: false, set: (locked) => set({ locked }) }));

export function lockNow() {
  useLock.getState().set(true);
}

/** Locks on start and after the app was in the background longer than the configured timeout. */
export function useAppLock() {
  const locked = useLock((s) => s.locked);
  const phase = useApp((s) => s.phase);
  const userId = useApp((s) => s.userId);
  useEffect(() => {
    if (phase !== 'ready') return;
    let cfg: AppLockConfig | null = null;
    let hiddenAt = 0;
    const load = async () => {
      cfg = await getLockConfig().catch(() => null);
    };
    void load().then(() => {
      if (cfg?.enabled && !sessionStorage.getItem(`verda.unlocked.${userId}`)) useLock.getState().set(true);
    });
    const vis = () => {
      if (document.visibilityState === 'hidden') hiddenAt = Date.now();
      else if (cfg?.enabled && hiddenAt && Date.now() - hiddenAt > cfg.timeout * 1000) {
        sessionStorage.removeItem(`verda.unlocked.${userId}`);
        useLock.getState().set(true);
      }
    };
    const reload = () => void load();
    document.addEventListener('visibilitychange', vis);
    window.addEventListener('verda:applock', reload);
    return () => {
      document.removeEventListener('visibilitychange', vis);
      window.removeEventListener('verda:applock', reload);
    };
  }, [phase, userId]);
  return locked;
}

export function AppLock() {
  const [cfg, setCfg] = useState<AppLockConfig | null>(null);
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const userId = useApp((s) => s.userId);
  const unlock = () => {
    sessionStorage.setItem(`verda.unlocked.${userId}`, '1');
    useLock.getState().set(false);
  };
  useEffect(() => {
    void getLockConfig().then((c) => {
      setCfg(c);
      if (c.biometricId && !c.pin) void verifyBiometric(c.biometricId).then((ok) => ok && unlock());
    });
  }, []);
  const tryPin = async (p: string) => {
    if (p.length < 4) return;
    if (await verifySecret(p, cfg?.pin)) unlock();
    else {
      setError('Falsche PIN');
      setPin('');
    }
  };
  return (
    <div className="lock-screen">
      <div className="auth-card" style={{ textAlign: 'center' }}>
        <Lock size={40} className="brand-text" />
        <h1 style={{ marginTop: 10 }}>Verda ist gesperrt</h1>
        {cfg?.pin && (
          <>
            <p className="lead">PIN eingeben</p>
            <OtpInput
              secret
              value={pin}
              onChange={(v) => {
                setPin(v);
                setError('');
                if (v.length === 6) void tryPin(v);
              }}
            />
          </>
        )}
        {error && <div className="notice error" style={{ marginBottom: 10 }}>{error}</div>}
        {cfg?.biometricId && (
          <button className="btn secondary block" onClick={async () => (await verifyBiometric(cfg.biometricId!)) && unlock()}>
            <Fingerprint size={18} /> Mit Biometrie entsperren
          </button>
        )}
      </div>
    </div>
  );
}
