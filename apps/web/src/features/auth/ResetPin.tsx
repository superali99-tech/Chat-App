import { useState } from 'react';
import { ShieldOff } from 'lucide-react';
import { api, errorText } from '../../lib/api';
import { Spinner } from '../../components/ui';
import { useLogo } from '../../lib/season';

/** Opened from the recovery e-mail: disables the two-step verification PIN. */
export default function ResetPin() {
  const logo = useLogo();
  const token = new URLSearchParams(window.location.search).get('token') ?? '';
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'error'>(token ? 'idle' : 'error');
  const [error, setError] = useState(token ? '' : 'Der Link ist unvollständig.');
  const reset = async () => {
    setState('busy');
    try {
      await api('/auth/pin/reset', { auth: false, body: { token } });
      setState('done');
    } catch (e) {
      setError(errorText(e));
      setState('error');
    }
  };
  return (
    <div className="auth">
      <div className="auth-card" style={{ textAlign: 'center' }}>
        <img className="logo" src={logo} alt="Verda" />
        <h1>PIN zurücksetzen</h1>
        {state === 'done' ? (
          <>
            <p className="lead">Die Bestätigung in zwei Schritten wurde deaktiviert. Du kannst dich jetzt mit dem SMS-Code anmelden und danach eine neue PIN festlegen.</p>
            <a className="btn block" href="/">
              Zu Verda
            </a>
          </>
        ) : (
          <>
            <p className="lead">Damit deaktivierst du die PIN für die Bestätigung in zwei Schritten deines Kontos. Mach das nur, wenn du die Zurücksetzung selbst angefordert hast.</p>
            {error && <div className="banner error" style={{ borderRadius: 10, marginBottom: 12 }}>{error}</div>}
            <button className="btn danger block" disabled={!token || state === 'busy'} onClick={() => void reset()}>
              {state === 'busy' ? <Spinner size={16} /> : <ShieldOff size={17} />} PIN deaktivieren
            </button>
          </>
        )}
      </div>
    </div>
  );
}
