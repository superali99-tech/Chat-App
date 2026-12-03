/** Public page opened from the recovery e-mail: disables the two-step verification PIN. */
import { useState } from 'react';
import { ShieldOff } from 'lucide-react';
import { api, errorText } from '../../lib/api';
import { Spinner } from '../../components/ui';

export default function ResetPin() {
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
        <img className="logo" src="/logo.svg" alt="Verda" />
        <h1>Bestätigung in zwei Schritten zurücksetzen</h1>
        {state === 'done' ? (
          <>
            <p className="lead">Die PIN wurde deaktiviert. Du kannst dich jetzt mit deiner Telefonnummer und dem SMS-Code anmelden und in den Einstellungen eine neue PIN festlegen.</p>
            <a className="btn block" href="/">
              Zur Anmeldung
            </a>
          </>
        ) : state === 'error' ? (
          <>
            <p className="lead">{error || 'Der Link ist ungültig oder abgelaufen.'}</p>
            <a className="btn block secondary" href="/">
              Zur Startseite
            </a>
          </>
        ) : (
          <>
            <p className="lead">Wenn du fortfährst, wird die PIN deines Kontos deaktiviert. Wenn du das nicht angefordert hast, schließe diese Seite.</p>
            <button className="btn block danger" disabled={state === 'busy'} onClick={reset}>
              {state === 'busy' ? <Spinner size={18} /> : <ShieldOff size={18} />} PIN deaktivieren
            </button>
          </>
        )}
      </div>
    </div>
  );
}
