import { useEffect, useRef, useState } from 'react';
import { Lock, Mic, Pause, Play, Send, Trash2, ChevronLeft } from 'lucide-react';
import { duration } from '../../lib/format';
import { send as socketSend } from '../../lib/socket';
import { ghostTyping } from '../../lib/plus';
import { toast, useApp } from '../../lib/store';

export interface VoiceResult {
  blob: Blob;
  duration: number;
  waveform: number[];
  transcript?: string;
  viewOnce: boolean;
}

function pickMime() {
  const opts = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm'];
  return opts.find((t) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported?.(t)) ?? '';
}

function downsample(levels: number[], n = 48) {
  if (!levels.length) return Array(n).fill(0.2);
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = Math.floor((i / n) * levels.length);
    const b = Math.max(a + 1, Math.floor(((i + 1) / n) * levels.length));
    const slice = levels.slice(a, b);
    out.push(slice.reduce((x, y) => x + y, 0) / slice.length);
  }
  const max = Math.max(0.05, ...out);
  return out.map((v) => Math.round(Math.min(1, v / max) * 100) / 100);
}

/**
 * Voice message recorder: pause/resume, preview before sending, cancel, live waveform,
 * optional on-device/browser transcript (opt-in), "play once".
 */
export function VoiceRecorder({ chatId, onSend, onCancel, holdMode }: { chatId: string; onSend: (r: VoiceResult) => void; onCancel: () => void; holdMode?: { release: number; lock?: boolean } }) {
  const [state, setState] = useState<'starting' | 'recording' | 'paused' | 'preview'>('starting');
  const [elapsed, setElapsed] = useState(0);
  const [levels, setLevels] = useState<number[]>([]);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [viewOnce, setViewOnce] = useState(false);
  const [locked, setLocked] = useState(!holdMode);
  const rec = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const stream = useRef<MediaStream | null>(null);
  const ctx = useRef<AudioContext | null>(null);
  const levelsRef = useRef<number[]>([]);
  const elapsedRef = useRef(0);
  const transcript = useRef('');
  const speech = useRef<any>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  const result = useRef<Blob | null>(null);
  const sendAfterStop = useRef(false);
  const cancelled = useRef(false);
  const transcribe = !!useApp.getState().me?.settings?.voiceTranscripts;

  useEffect(() => {
    let raf = 0;
    let tick: ReturnType<typeof setInterval>;
    let typing: ReturnType<typeof setInterval>;
    (async () => {
      try {
        const s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
        if (cancelled.current) return s.getTracks().forEach((t) => t.stop());
        stream.current = s;
        const mime = pickMime();
        const r = new MediaRecorder(s, mime ? { mimeType: mime, audioBitsPerSecond: 32000 } : undefined);
        rec.current = r;
        r.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
        r.onstop = () => {
          const blob = new Blob(chunks.current, { type: (r.mimeType || 'audio/webm').split(';')[0] });
          result.current = blob;
          s.getTracks().forEach((t) => t.stop());
          if (cancelled.current) return;
          if (sendAfterStop.current) finish(blob);
          else {
            setPreviewUrl(URL.createObjectURL(blob));
            setState('preview');
          }
        };
        r.start(250);
        setState('recording');
        navigator.vibrate?.(20);
        const ac = new AudioContext();
        ctx.current = ac;
        const an = ac.createAnalyser();
        an.fftSize = 512;
        ac.createMediaStreamSource(s).connect(an);
        const buf = new Uint8Array(an.fftSize);
        let last = 0;
        const loop = (t: number) => {
          raf = requestAnimationFrame(loop);
          if (t - last < 80 || rec.current?.state !== 'recording') return;
          last = t;
          an.getByteTimeDomainData(buf);
          let sum = 0;
          for (const v of buf) sum += ((v - 128) / 128) ** 2;
          const rms = Math.sqrt(sum / buf.length);
          levelsRef.current.push(Math.min(1, rms * 4));
          setLevels(levelsRef.current.slice(-70));
        };
        raf = requestAnimationFrame(loop);
        tick = setInterval(() => {
          if (rec.current?.state === 'recording') {
            elapsedRef.current += 0.25;
            setElapsed(elapsedRef.current);
            if (elapsedRef.current >= 30 * 60) stop(false);
          }
        }, 250);
        if (chatId && !ghostTyping()) socketSend('typing', { chatId, state: 'recording' });
        typing = setInterval(() => chatId && !ghostTyping() && rec.current?.state === 'recording' && socketSend('typing', { chatId, state: 'recording' }), 4000);
        const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
        if (transcribe && SR) {
          const sr = new SR();
          sr.lang = navigator.language || 'de-DE';
          sr.continuous = true;
          sr.interimResults = false;
          sr.onresult = (e: any) => {
            for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) transcript.current += `${e.results[i][0].transcript} `;
          };
          sr.onerror = () => {};
          try {
            sr.start();
            speech.current = sr;
          } catch {
            /* not available */
          }
        }
      } catch {
        toast('Kein Zugriff auf das Mikrofon. Bitte erlaube den Mikrofonzugriff.', 'error');
        onCancel();
      }
    })();
    return () => {
      cancelAnimationFrame(raf);
      clearInterval(tick);
      clearInterval(typing);
      if (chatId) socketSend('typing', { chatId, state: 'stopped' });
      try {
        speech.current?.stop();
      } catch {
        /* ignore */
      }
      if (rec.current && rec.current.state !== 'inactive') {
        cancelled.current = true;
        rec.current.stop();
      }
      stream.current?.getTracks().forEach((t) => t.stop());
      void ctx.current?.close().catch(() => {});
      audio.current?.pause();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // press-and-hold mode: releasing the button sends (unless locked / cancelled)
  useEffect(() => {
    if (!holdMode) return;
    if (holdMode.lock) setLocked(true);
    else if (holdMode.release && !locked) {
      if (state === 'recording' || state === 'paused') stop(true);
      else setLocked(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [holdMode?.release, holdMode?.lock]);

  const finish = (blob: Blob) => {
    if (elapsedRef.current < 0.8) {
      toast('Zum Aufnehmen gedrückt halten oder tippen und dann sprechen', 'info');
      return onCancel();
    }
    onSend({ blob, duration: Math.round(elapsedRef.current), waveform: downsample(levelsRef.current), transcript: transcript.current.trim() || undefined, viewOnce });
  };
  const stop = (sendNow: boolean) => {
    sendAfterStop.current = sendNow;
    try {
      speech.current?.stop();
    } catch {
      /* ignore */
    }
    if (rec.current && rec.current.state !== 'inactive') rec.current.stop();
    else if (sendNow && result.current) finish(result.current);
  };
  const cancel = () => {
    cancelled.current = true;
    if (rec.current && rec.current.state !== 'inactive') rec.current.stop();
    onCancel();
  };
  const pauseResume = () => {
    const r = rec.current;
    if (!r) return;
    if (r.state === 'recording') {
      r.pause();
      setState('paused');
    } else if (r.state === 'paused') {
      r.resume();
      setState('recording');
    }
  };
  const togglePreview = () => {
    if (!previewUrl) return;
    if (!audio.current) {
      audio.current = new Audio(previewUrl);
      audio.current.onended = () => setPlaying(false);
    }
    if (audio.current.paused) {
      void audio.current.play();
      setPlaying(true);
    } else {
      audio.current.pause();
      setPlaying(false);
    }
  };

  // swipe-to-cancel / slide-up-to-lock while holding
  const startX = useRef<number | null>(null);
  const [dx, setDx] = useState(0);
  useEffect(() => {
    if (!holdMode || locked) return;
    const move = (e: PointerEvent) => {
      if (startX.current === null) startX.current = e.clientX;
      const d = Math.min(0, e.clientX - startX.current);
      setDx(d);
      if (d < -120) cancel();
      if (e.movementY < -12) setLocked(true);
    };
    window.addEventListener('pointermove', move);
    return () => window.removeEventListener('pointermove', move);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [holdMode, locked]);

  const bars = state === 'preview' ? downsample(levelsRef.current, 48) : levels;
  return (
    <div className="composer">
      <div className="rec-panel" style={dx ? { transform: `translateX(${dx}px)` } : undefined}>
        {state === 'preview' ? (
          <>
            <button className="icon-btn" onClick={cancel} aria-label="Verwerfen">
              <Trash2 size={20} />
            </button>
            <button className="icon-btn" onClick={togglePreview} aria-label="Anhören">
              {playing ? <Pause size={20} /> : <Play size={20} />}
            </button>
            <div className="rec-wave">
              {bars.map((v, i) => (
                <span key={i} style={{ height: `${Math.max(10, v * 100)}%` }} />
              ))}
            </div>
            <span className="small">{duration(elapsed)}</span>
            <button className={`chip${viewOnce ? ' active' : ''}`} onClick={() => setViewOnce(!viewOnce)} title="Einmal abspielen">
              1×
            </button>
          </>
        ) : (
          <>
            {locked ? (
              <button className="icon-btn" onClick={cancel} aria-label="Abbrechen">
                <Trash2 size={20} />
              </button>
            ) : (
              <span className="small muted row" style={{ gap: 2 }}>
                <ChevronLeft size={16} /> Zum Abbrechen wischen
              </span>
            )}
            <span className="rec-dot" style={state === 'paused' ? { animation: 'none', opacity: 0.4 } : undefined} />
            <span className="small" style={{ minWidth: 40 }}>{duration(elapsed)}</span>
            <div className="rec-wave">
              {levels.map((v, i) => (
                <span key={i} style={{ height: `${Math.max(8, v * 100)}%` }} />
              ))}
            </div>
            {locked ? (
              <>
                <button className="icon-btn" onClick={pauseResume} aria-label={state === 'paused' ? 'Fortsetzen' : 'Pausieren'}>
                  {state === 'paused' ? <Mic size={20} /> : <Pause size={20} />}
                </button>
                <button className="icon-btn" onClick={() => stop(false)} title="Anhören vor dem Senden">
                  <Play size={20} />
                </button>
              </>
            ) : (
              <span className="muted" title="Nach oben wischen zum Fixieren">
                <Lock size={16} />
              </span>
            )}
          </>
        )}
      </div>
      {(locked || state === 'preview') && (
        <button
          className="send"
          aria-label="Sprachnachricht senden"
          onClick={() => {
            if (state === 'preview' && result.current) finish(result.current);
            else stop(true);
          }}
        >
          <Send size={20} />
        </button>
      )}
      {!locked && state !== 'preview' && (
        <button className="send recording" aria-label="Aufnahme">
          <Mic size={22} />
        </button>
      )}
    </div>
  );
}
