import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, KeyRound, QrCode, Server, ShieldCheck } from 'lucide-react';
import { generateDH, toB64 } from '@verda/crypto';
import { api, ApiError, errorText } from '../../lib/api';
import { COUNTRIES, flag, guessCountry } from '../../lib/countries';
import { completeLogin } from '../../lib/session';
import { apiBase, customServer, deviceName, needsServerSetup, normalizeServer, serverPlatform, setCustomServer } from '../../lib/config';
import { createPasskey, getPasskey, passkeysSupported } from '../../lib/webauthn';
import { Modal, QR, Spinner } from '../../components/ui';
import { useT } from '../../i18n';
import { listAccounts } from '../../lib/accounts';
import { useApp } from '../../lib/store';
import { useLogo } from '../../lib/season';
import { Snowfall } from '../../components/Xmas';

type Step = 'phone' | 'code' | 'pin' | 'link' | 'signup';

export function OtpInput({ value, onChange, length = 6, autoFocus = true, secret }: { value: string; onChange: (v: string) => void; length?: number; autoFocus?: boolean; secret?: boolean }) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const digits = value.padEnd(length, ' ').slice(0, length).split('');
  const set = (i: number, d: string) => {
    const arr = value.padEnd(length, ' ').split('');
    arr[i] = d || ' ';
    onChange(arr.join('').replace(/\s+$/, '').replace(/ /g, ''));
  };
  return (
    <div className="otp" onPaste={(e) => {
      const txt = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, length);
      if (txt) {
        e.preventDefault();
        onChange(txt);
        refs.current[Math.min(txt.length, length - 1)]?.focus();
      }
    }}>
      {digits.map((d, i) => (
        <input
          key={i}
          ref={(el) => {
            refs.current[i] = el;
          }}
          inputMode="numeric"
          autoComplete={i === 0 ? 'one-time-code' : 'off'}
          type={secret ? 'password' : 'text'}
          maxLength={1}
          autoFocus={autoFocus && i === 0}
          value={d.trim()}
          aria-label={`Ziffer ${i + 1}`}
          onChange={(e) => {
            const v = e.target.value.replace(/\D/g, '').slice(-1);
            set(i, v);
            if (v && i < length - 1) refs.current[i + 1]?.focus();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Backspace' && !d.trim() && i > 0) refs.current[i - 1]?.focus();
          }}
        />
      ))}
    </div>
  );
}

export default function AuthFlow({ onCancel }: { onCancel?: () => void }) {
  const t = useT();
  const logo = useLogo();
  const [step, setStep] = useState<Step>('phone');
  const [country, setCountry] = useState(guessCountry());
  const [phone, setPhone] = useState('');
  const [username, setUsername] = useState('');
  const [normalized, setNormalized] = useState('');
  const [code, setCode] = useState('');
  const [devCode, setDevCode] = useState<string | null>(null);
  const [pin, setPin] = useState('');
  const [stepToken, setStepToken] = useState('');
  const [hasRecoveryEmail, setHasRecoveryEmail] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [resendIn, setResendIn] = useState(0);
  const [serverOpen, setServerOpen] = useState(false);
  const serverMissing = useMemo(needsServerSetup, []);
  const cfg = useApp((s) => s.config);
  const smsLogin = cfg?.integrations?.smsLogin !== false;
  const passkeySignup = !!cfg?.integrations?.passkeySignup;
  const dial = COUNTRIES.find((c) => c.iso === country)?.dial ?? '49';
  const device = useMemo(() => ({ name: deviceName(), platform: serverPlatform() }), []);

  useEffect(() => {
    if (resendIn <= 0) return;
    const tm = setTimeout(() => setResendIn((n) => n - 1), 1000);
    return () => clearTimeout(tm);
  }, [resendIn]);

  const fullNumber = phone.trim().startsWith('+') ? phone.trim() : `+${dial}${phone.replace(/^0+/, '').replace(/\D/g, '')}`;

  const requestCode = async () => {
    setBusy(true);
    setError('');
    try {
      const r = await api<{ phone: string; devCode?: string; expiresIn: number }>('/auth/otp/request', { auth: false, body: { phone: fullNumber, country } });
      setNormalized(r.phone);
      setDevCode(r.devCode ?? null);
      setStep('code');
      setCode('');
      setResendIn(60);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const verify = async (c = code) => {
    if (c.length !== 6) return;
    setBusy(true);
    setError('');
    try {
      const r = await api<any>('/auth/otp/verify', { auth: false, body: { phone: normalized, code: c, device } });
      if (r.step === 'pin') {
        setStepToken(r.stepToken);
        setHasRecoveryEmail(r.hasRecoveryEmail);
        setStep('pin');
        return;
      }
      await completeLogin(r, normalized);
    } catch (e) {
      setError(errorText(e));
      setCode('');
    } finally {
      setBusy(false);
    }
  };

  const verifyPin = async (p = pin) => {
    if (p.length !== 6) return;
    setBusy(true);
    setError('');
    try {
      const r = await api<any>('/auth/pin/verify', { auth: false, body: { stepToken, pin: p } });
      await completeLogin(r, normalized);
    } catch (e) {
      setError(errorText(e));
      setPin('');
    } finally {
      setBusy(false);
    }
  };

  const passkeyLogin = async () => {
    setBusy(true);
    setError('');
    try {
      const { challengeId, options } = await api<any>('/auth/passkey/login/options', { auth: false, method: 'POST' });
      const response = await getPasskey(options);
      const r = await api<any>('/auth/passkey/login/verify', { auth: false, body: { challengeId, response, device } });
      await completeLogin(r, '');
    } catch (e) {
      if ((e as Error).name !== 'NotAllowedError') setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const registerPasskey = async () => {
    setBusy(true);
    setError('');
    try {
      const { challengeId, options } = await api('/auth/passkey/signup/options', { auth: false, body: { username: username.trim() } });
      const response = await createPasskey(options);
      const result = await api('/auth/passkey/signup/verify', { auth: false, body: { challengeId, response, device } });
      await completeLogin(result, '');
    } catch (e) {
      if ((e as Error).name !== 'NotAllowedError') setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth">
      <Snowfall count={24} />
      <div className="auth-card">
        {step !== 'phone' && (
          <button className="icon-btn" style={{ marginBottom: 6 }} onClick={() => { setStep('phone'); setError(''); }} aria-label={t('Zurück')}>
            <ArrowLeft size={20} />
          </button>
        )}
        <img className="logo" src={logo} alt="Verda" />
        {step === 'phone' && serverMissing && (
          <>
            <h1>{t('Willkommen bei Verda')}</h1>
            <p className="lead">Verbinde die App zuerst mit deinem Verda-Server.</p>
            <ServerSettings />
          </>
        )}
        {step === 'phone' && !serverMissing && (
          <>
            <h1>{t('Willkommen bei Verda')}</h1>
            <p className="lead">{smsLogin ? `Ende-zu-Ende-verschlüsselte Direktchats. ${t('Gib deine Telefonnummer ein')} – du erhältst einen Bestätigungscode per SMS.` :
              'Melde dich mit einem Passkey an. Dein Gerät bestätigt, dass das Konto dir gehört.'}</p>
            {smsLogin && <form
              onSubmit={(e) => {
                e.preventDefault();
                void requestCode();
              }}
            >
              <div className="field">
                <label htmlFor="country">{t('Land')}</label>
                <select id="country" className="select" value={country} onChange={(e) => setCountry(e.target.value)}>
                  {COUNTRIES.map((c) => (
                    <option key={c.iso} value={c.iso}>
                      {flag(c.iso)} {c.name} (+{c.dial})
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="phone">{t('Telefonnummer')}</label>
                <div className="phone-row">
                  <input className="input" style={{ width: 90, flex: 'none' }} value={`+${dial}`} readOnly tabIndex={-1} aria-label="Ländervorwahl" />
                  <input id="phone" className="input" inputMode="tel" autoComplete="tel-national" placeholder="151 23456789" value={phone} onChange={(e) => setPhone(e.target.value)} autoFocus />
                </div>
                <span className="hint">Du kannst auch eine vollständige Nummer mit + eingeben.</span>
              </div>
              {error && <div className="notice error" style={{ marginBottom: 12 }}>{error}</div>}
              <button className="btn block" disabled={busy || phone.replace(/\D/g, '').length < 4}>
                {busy ? <Spinner size={18} /> : t('Code senden')}
              </button>
            </form>}
            {!smsLogin && error && <div className="notice error" role="alert">{error}</div>}
            {smsLogin && <div className="divider">oder</div>}
            <div className="col">
              {passkeysSupported() && (
                <button className={`btn ${smsLogin ? 'secondary ' : ''}block`} onClick={passkeyLogin} disabled={busy}>
                  <KeyRound size={18} /> {t('Mit Passkey anmelden')}
                </button>
              )}
              {passkeySignup && passkeysSupported() && <button className="btn secondary block" onClick={() => { setStep('signup'); setError(''); }} disabled={busy}>Konto erstellen</button>}
              {passkeySignup && !passkeysSupported() && <p className="tiny muted">Für ein neues Konto brauchst du einen Browser oder ein Gerät mit Passkey-Unterstützung.</p>}
              <button className="btn secondary block" onClick={() => setStep('link')}>
                <QrCode size={18} /> {t('Gerät per QR-Code verknüpfen')}
              </button>
            </div>
            <div className="row" style={{ justifyContent: 'space-between', marginTop: 18 }}>
              <button className="btn ghost small" onClick={() => setServerOpen(true)}>
                <Server size={16} /> Server
              </button>
              {onCancel && listAccounts().length > 0 && (
                <button className="btn ghost small" onClick={onCancel}>
                  {t('Abbrechen')}
                </button>
              )}
            </div>
            {smsLogin && cfg?.integrations?.sms === 'console' && (
              <p className="tiny muted" style={{ textAlign: 'center', marginTop: 10 }}>
                {cfg.integrations.loginCodeInApp
                  ? 'Dieser Server verschickt keine SMS: Dein Code wird dir direkt hier angezeigt.'
                  : cfg.integrations.signupCodeInApp
                    ? 'Dieser Server verschickt keine SMS: Neue Nummern sehen ihren Code direkt hier, bei bestehenden Konten steht er im Protokoll (Log) des Servers.'
                    : 'Dieser Server verschickt keine SMS: Der Code steht im Protokoll (Log) des Servers.'}
              </p>
            )}
          </>
        )}
        {step === 'signup' && (
          <>
            <h1>Konto erstellen</h1>
            <p className="lead">Wähle einen Benutzernamen und speichere einen Passkey auf deinem Gerät.</p>
            <form onSubmit={(event) => { event.preventDefault(); void registerPasskey(); }}>
              <div className="field">
                <label htmlFor="signup-username">Benutzername</label>
                <input id="signup-username" className="input" autoFocus autoComplete="username" required
                  pattern="[a-zA-Z][a-zA-Z0-9_.]{2,29}" maxLength={30} value={username} onChange={(event) => setUsername(event.target.value)} />
                <small className="hint">Beginne mit einem Buchstaben und nutze 3 bis 30 Zeichen.</small>
              </div>
              {error && <div className="notice error" role="alert">{error}</div>}
              <button className="btn block" type="submit" disabled={busy || username.length < 3}>{busy ? <Spinner size={18} /> : 'Passkey erstellen'}</button>
            </form>
          </>
        )}
        {step === 'code' && (
          <>
            <h1>{t('Bestätigungscode')}</h1>
            <p className="lead">
              {devCode ? (
                <>
                  Gib den Code für <b>{normalized}</b> ein.
                </>
              ) : cfg?.integrations?.sms === 'console' ? (
                <>
                  Dieser Server verschickt keine SMS: Den Code für <b>{normalized}</b> findest du im Protokoll (Log) des Servers.
                </>
              ) : (
                <>
                  Wir haben einen 6-stelligen Code an <b>{normalized}</b> gesendet.
                </>
              )}
            </p>
            {devCode && (
              <div className="notice code-notice" style={{ marginBottom: 12 }}>
                <span>Dein Code</span>
                <b>{devCode}</b>
              </div>
            )}
            <OtpInput
              value={code}
              onChange={(v) => {
                setCode(v);
                if (v.length === 6) void verify(v);
              }}
            />
            {error && <div className="notice error" style={{ marginBottom: 12 }}>{error}</div>}
            <button className="btn block" disabled={busy || code.length !== 6} onClick={() => verify()}>
              {busy ? <Spinner size={18} /> : t('Weiter')}
            </button>
            <button className="btn ghost block" style={{ marginTop: 8 }} disabled={resendIn > 0 || busy} onClick={requestCode}>
              {resendIn > 0 ? `${t('Code erneut senden')} (${resendIn}s)` : t('Code erneut senden')}
            </button>
          </>
        )}
        {step === 'pin' && (
          <>
            <h1>Bestätigung in zwei Schritten</h1>
            <p className="lead">Gib deine 6-stellige PIN ein, die du für dein Konto festgelegt hast.</p>
            <OtpInput
              secret
              value={pin}
              onChange={(v) => {
                setPin(v);
                if (v.length === 6) void verifyPin(v);
              }}
            />
            {error && <div className="notice error" style={{ marginBottom: 12 }}>{error}</div>}
            <button className="btn block" disabled={busy || pin.length !== 6} onClick={() => verifyPin()}>
              {busy ? <Spinner size={18} /> : t('Weiter')}
            </button>
            {hasRecoveryEmail && (
              <button
                className="btn ghost block"
                style={{ marginTop: 8 }}
                onClick={async () => {
                  try {
                    await api('/auth/pin/forgot', { auth: false, body: { stepToken } });
                    setError('');
                    alert('Wir haben dir eine E-Mail mit einem Link zum Zurücksetzen gesendet.');
                  } catch (e) {
                    setError(errorText(e));
                  }
                }}
              >
                PIN vergessen?
              </button>
            )}
          </>
        )}
        {step === 'link' && <LinkAsNewDevice />}
        {/* inline icon: in a flex row, wrapped text takes the full width and pushes the icon to the edge */}
        <p className="tiny muted" style={{ textAlign: 'center', marginTop: 18 }}>
          <ShieldCheck size={14} style={{ verticalAlign: '-2px' }} /> Mit der Anmeldung akzeptierst du die Nutzungsbedingungen und Datenschutzhinweise.
        </p>
      </div>
      {serverOpen && <ServerSettings onClose={() => setServerOpen(false)} />}
    </div>
  );
}

/** Server address: a dialog on the web; in the apps, which have no server of their own, the first step until one is set. */
function ServerSettings({ onClose }: { onClose?: () => void }) {
  const [url, setUrl] = useState(customServer() ?? '');
  const [status, setStatus] = useState('');
  const required = needsServerSetup();
  const fallback = window.__VERDA_CONFIG__?.apiUrl || apiBase();
  const target = normalizeServer(url);
  const test = async () => {
    setStatus('Prüfe …');
    try {
      const r = await fetch(`${target ?? fallback}/health`);
      setStatus(r.ok ? '✅ Server erreichbar' : `❌ Antwort ${r.status}`);
    } catch {
      setStatus('❌ Server nicht erreichbar');
    }
  };
  const buttons = (
    <>
      <button className="btn secondary" onClick={test} disabled={required && !target}>
        Testen
      </button>
      <button
        className="btn"
        disabled={required && !target}
        onClick={() => {
          setCustomServer(target);
          location.reload();
        }}
      >
        Speichern
      </button>
    </>
  );
  const body = (
    <>
      <p className="muted small" style={{ marginTop: 0 }}>
        {required
          ? 'Adresse deines Verda-Servers, z. B. https://chat.example.com/api – oder 192.168.1.20:4000 für einen Server im eigenen Netz.'
          : `Für selbst gehostete Verda-Server. Leer lassen für den Standardserver (${fallback}).`}
      </p>
      <input
        className="input"
        type="url"
        inputMode="url"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        placeholder="https://chat.example.com/api"
        value={url}
        onChange={(e) => {
          setUrl(e.target.value);
          setStatus('');
        }}
      />
      {target?.startsWith('http://') && (
        <p className="small muted">Unverschlüsselte Verbindung: Nachrichten bleiben Ende-zu-Ende-verschlüsselt, Anmeldung und Metadaten aber nicht. Nur im eigenen Netz verwenden.</p>
      )}
      {status && <p className="small">{status}</p>}
    </>
  );
  if (!onClose)
    return (
      <div className="col" style={{ gap: 10 }}>
        {body}
        <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}>
          {buttons}
        </div>
      </div>
    );
  return (
    <Modal title="Server-Adresse" onClose={onClose} footer={buttons}>
      {body}
    </Modal>
  );
}

/** New device shows a QR code; a logged-in device scans it (Einstellungen → Verknüpfte Geräte). */
function LinkAsNewDevice() {
  const [qr, setQr] = useState<{ token: string; qr: string } | null>(null);
  const [error, setError] = useState('');
  const keyRef = useRef(generateDH());
  const [expired, setExpired] = useState(false);
  const start = async () => {
    setError('');
    setExpired(false);
    try {
      keyRef.current = generateDH();
      const r = await api<{ token: string; qr: string }>('/link/start', { auth: false, body: { publicKey: toB64(keyRef.current.pub), platform: serverPlatform() } });
      setQr(r);
    } catch (e) {
      setError(errorText(e));
    }
  };
  useEffect(() => {
    void start();
  }, []);
  useEffect(() => {
    if (!qr) return;
    let stop = false;
    const poll = async () => {
      while (!stop) {
        await new Promise((r) => setTimeout(r, 2000));
        try {
          const s = await api<any>(`/link/status/${qr.token}`, { auth: false });
          if (s.status === 'approved' && s.session) {
            sessionStorage.setItem('verda.linkTransfer', JSON.stringify({ token: qr.token, priv: toB64(keyRef.current.priv), pub: toB64(keyRef.current.pub) }));
            await completeLogin(s.session, '');
            await api(`/me/devices/${s.session.deviceId}`, { method: 'PATCH', body: { name: deviceName() } }).catch(() => {});
            return;
          }
          if (s.status === 'expired') {
            setExpired(true);
            return;
          }
        } catch (e) {
          if (e instanceof ApiError && e.status === 404) {
            setExpired(true);
            return;
          }
        }
      }
    };
    void poll();
    return () => {
      stop = true;
    };
  }, [qr]);
  return (
    <>
      <h1>Gerät verknüpfen</h1>
      <p className="lead">
        Öffne Verda auf deinem Telefon → <b>Einstellungen → Verknüpfte Geräte → Gerät verknüpfen</b> und scanne diesen Code.
      </p>
      {error && <div className="notice error">{error}</div>}
      {expired ? (
        <div className="col" style={{ alignItems: 'center' }}>
          <p className="muted">Der QR-Code ist abgelaufen.</p>
          <button className="btn" onClick={start}>
            Neuen Code erzeugen
          </button>
        </div>
      ) : qr ? (
        <div className="col" style={{ alignItems: 'center' }}>
          <QR value={qr.qr} />
          <details className="tiny muted">
            <summary>Kamera nicht verfügbar?</summary>
            <code style={{ userSelect: 'all', wordBreak: 'break-all' }}>{qr.qr}</code>
          </details>
        </div>
      ) : (
        <div className="center pad">
          <Spinner />
        </div>
      )}
      <p className="tiny muted" style={{ textAlign: 'center' }}>
        Dieses Gerät erhält eigene Schlüssel. Optional kann dein Telefon den bisherigen Chatverlauf verschlüsselt übertragen.
      </p>
    </>
  );
}
