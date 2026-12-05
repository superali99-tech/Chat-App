import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Lock, Phone, Video } from 'lucide-react';
import { api, errorText } from '../../lib/api';
import { guestTransport, joinExisting, useCall, type CallInfo } from '../../lib/call';
import { Spinner } from '../../components/ui';
import { useLogo } from '../../lib/season';
import { CallScreen } from './CallLayer';

/** Public page: join a call link as a guest (no account, no installation). */
export default function GuestCall() {
  const logo = useLogo();
  const { code = '' } = useParams();
  const [info, setInfo] = useState<{ call: CallInfo; host: string | null } | null>(null);
  const [error, setError] = useState('');
  const [name, setName] = useState(() => localStorage.getItem('verda.guestName') ?? '');
  const [busy, setBusy] = useState(false);
  const [left, setLeft] = useState(false);
  const phase = useCall((s) => s.phase);

  useEffect(() => {
    api<{ call: CallInfo; host: string | null }>(`/calls/link/${encodeURIComponent(code)}`, { auth: false })
      .then(setInfo)
      .catch((e) => setError(errorText(e)));
  }, [code]);

  const join = async (video: boolean) => {
    if (!info || !name.trim()) return;
    setBusy(true);
    setError('');
    try {
      localStorage.setItem('verda.guestName', name.trim());
      const g = await api<{ token: string; callId: string }>(`/calls/link/${encodeURIComponent(code)}/guest`, { auth: false, body: { name: name.trim() } });
      const ok = await joinExisting({ ...info.call, id: g.callId }, { video, t: guestTransport(g.token), guest: true, title: info.host ? `Anruf von ${info.host}` : 'Verda-Anruf' });
      if (ok) setLeft(false);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  if (phase !== 'idle') return <CallScreen onLeft={() => setLeft(true)} />;

  return (
    <div className="auth">
      <div className="auth-card" style={{ textAlign: 'center' }}>
        <img className="logo" src={logo} alt="Verda" />
        {!info && !error && <Spinner />}
        {error && !info && (
          <>
            <h1>Link ungültig</h1>
            <p className="lead">{error}</p>
          </>
        )}
        {info && (
          <>
            <h1>{left ? 'Du hast den Anruf verlassen' : info.host ? `${info.host} lädt dich zu einem Anruf ein` : 'Verda-Anruf'}</h1>
            <p className="lead">Tritt direkt im Browser bei – ohne Konto und ohne Installation. Dein Browser fragt nach Zugriff auf Mikrofon und Kamera.</p>
            <input className="input" placeholder="Dein Name" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void join(info.call.media === 'video')} style={{ marginBottom: 14 }} />
            {error && <div className="banner error" style={{ borderRadius: 10, marginBottom: 12 }}>{error}</div>}
            <div className="row" style={{ justifyContent: 'center', flexWrap: 'wrap' }}>
              <button className="btn secondary" disabled={!name.trim() || busy} onClick={() => void join(false)}>
                <Phone size={17} /> Nur Audio
              </button>
              <button className="btn" disabled={!name.trim() || busy} onClick={() => void join(true)}>
                {busy ? <Spinner size={16} /> : <Video size={17} />} {left ? 'Erneut beitreten' : 'Mit Video beitreten'}
              </button>
            </div>
            <p className="small muted" style={{ marginTop: 18, display: 'flex', gap: 6, alignItems: 'center', justifyContent: 'center' }}>
              <Lock size={13} /> Audio und Video werden Ende-zu-Ende zwischen den Teilnehmenden verschlüsselt (DTLS-SRTP).
            </p>
            <p className="small muted">
              Noch kein Verda? <a href="/">Jetzt kostenlos registrieren</a>
            </p>
          </>
        )}
      </div>
    </div>
  );
}
