/** Public page for call links: join as a guest without a Verda account. */
import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Lock, Mic, MicOff, Phone, Video, VideoOff } from 'lucide-react';
import { api, errorText } from '../../lib/api';
import { guestTransport, joinExisting, toggleMute, useCall, type CallInfo } from '../../lib/call';
import { Spinner } from '../../components/ui';
import { CallScreen, EndedNotice } from './CallLayer';

export default function GuestCall() {
  const { code = '' } = useParams();
  const phase = useCall((s) => s.phase);
  const ended = useCall((s) => s.ended);
  const [info, setInfo] = useState<{ call: CallInfo; host: string | null } | null>(null);
  const [error, setError] = useState('');
  const [name, setName] = useState(() => localStorage.getItem('verda.guestName') ?? '');
  const [video, setVideo] = useState(true);
  const [mic, setMic] = useState(true);
  const [busy, setBusy] = useState(false);
  const [joinedOnce, setJoinedOnce] = useState(false);
  const preview = useRef<HTMLVideoElement>(null);
  const previewStream = useRef<MediaStream | null>(null);

  useEffect(() => {
    api<{ call: CallInfo; host: string | null }>(`/calls/link/${encodeURIComponent(code)}`, { auth: false })
      .then((r) => {
        setInfo(r);
        setVideo(r.call.media === 'video');
      })
      .catch((e) => setError(errorText(e)));
  }, [code]);

  // camera preview before joining
  useEffect(() => {
    if (phase !== 'idle' || !video || !info) return;
    let stop = false;
    navigator.mediaDevices
      ?.getUserMedia({ video: { facingMode: 'user' }, audio: false })
      .then((s) => {
        if (stop) return s.getTracks().forEach((t) => t.stop());
        previewStream.current = s;
        if (preview.current) preview.current.srcObject = s;
      })
      .catch(() => setVideo(false));
    return () => {
      stop = true;
      previewStream.current?.getTracks().forEach((t) => t.stop());
      previewStream.current = null;
    };
  }, [video, phase, info]);

  const join = async () => {
    if (!info || !name.trim()) return;
    setBusy(true);
    localStorage.setItem('verda.guestName', name.trim());
    previewStream.current?.getTracks().forEach((t) => t.stop());
    try {
      const r = await api<{ token: string; callId: string }>(`/calls/link/${encodeURIComponent(code)}/guest`, { auth: false, body: { name: name.trim() } });
      const t = guestTransport(r.token);
      const ok = await joinExisting(info.call, { video, t, guest: true, title: info.host ? `Anruf von ${info.host}` : 'Verda-Anruf' });
      if (ok) {
        setJoinedOnce(true);
        if (!mic && !useCall.getState().muted) toggleMute();
      } else t.close?.();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  if (phase !== 'idle') return <CallScreen allowInvite={false} />;

  return (
    <div className="auth">
      <div className="auth-card" style={{ textAlign: 'center' }}>
        <img className="logo" src="/logo.svg" alt="Verda" />
        {error ? (
          <>
            <h1>Anruf nicht verfügbar</h1>
            <p className="lead">{error}</p>
            <a className="btn block" href="/">
              Verda öffnen
            </a>
          </>
        ) : !info ? (
          <div className="center pad">
            <Spinner />
          </div>
        ) : (
          <>
            <h1>{joinedOnce && ended ? 'Anruf beendet' : info.host ? `Anruf von ${info.host}` : 'Verda-Anruf'}</h1>
            <p className="lead">
              <Lock size={13} style={{ verticalAlign: -1 }} /> Ende-zu-Ende-verschlüsselt · {info.call.media === 'video' ? 'Videoanruf' : 'Sprachanruf'}
            </p>
            {video && (
              <div style={{ position: 'relative', borderRadius: 16, overflow: 'hidden', background: '#0b1511', aspectRatio: '4 / 3', marginBottom: 14 }}>
                <video ref={preview} autoPlay playsInline muted style={{ width: '100%', height: '100%', objectFit: 'cover', transform: 'scaleX(-1)' }} />
              </div>
            )}
            <div className="row" style={{ justifyContent: 'center', gap: 12, marginBottom: 14 }}>
              <button className={`icon-btn solid${mic ? '' : ' danger'}`} onClick={() => setMic(!mic)} aria-label={mic ? 'Mikrofon aus' : 'Mikrofon an'} title={mic ? 'Mikrofon aus' : 'Mikrofon an'}>
                {mic ? <Mic size={20} /> : <MicOff size={20} />}
              </button>
              <button className={`icon-btn solid${video ? '' : ' danger'}`} onClick={() => setVideo(!video)} aria-label={video ? 'Kamera aus' : 'Kamera an'} title={video ? 'Kamera aus' : 'Kamera an'}>
                {video ? <Video size={20} /> : <VideoOff size={20} />}
              </button>
            </div>
            <div className="field" style={{ textAlign: 'left' }}>
              <label htmlFor="guest-name">Dein Name</label>
              <input id="guest-name" className="input" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} placeholder="Wie sollen dich die anderen sehen?" onKeyDown={(e) => e.key === 'Enter' && void join()} />
              <div className="hint">Du trittst als Gast bei. Die anderen sehen deinen Namen mit dem Zusatz „(Gast)“.</div>
            </div>
            <button className="btn block" disabled={!name.trim() || busy} onClick={() => void join()}>
              {busy ? <Spinner size={18} /> : <Phone size={18} />} {joinedOnce ? 'Erneut beitreten' : 'Beitreten'}
            </button>
            <p className="small muted" style={{ marginTop: 18 }}>
              Du hast ein Verda-Konto?{' '}
              <a href="/" onClick={() => sessionStorage.setItem('verda.next', `/call/${encodeURIComponent(code)}`)}>
                Anmelden
              </a>{' '}
              und mit deinem Konto beitreten.
            </p>
          </>
        )}
      </div>
      <EndedNotice />
    </div>
  );
}
