/** Synthesised notification and ring tones (no audio files, works offline). */
let ctx: AudioContext | null = null;

function audio(): AudioContext | null {
  try {
    ctx ??= new (window.AudioContext || (window as any).webkitAudioContext)();
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

function tone(freq: number, start: number, dur: number, gain = 0.12, type: OscillatorType = 'sine') {
  const a = audio();
  if (!a) return;
  const o = a.createOscillator();
  const g = a.createGain();
  o.type = type;
  o.frequency.value = freq;
  g.gain.setValueAtTime(0, a.currentTime + start);
  g.gain.linearRampToValueAtTime(gain, a.currentTime + start + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + start + dur);
  o.connect(g).connect(a.destination);
  o.start(a.currentTime + start);
  o.stop(a.currentTime + start + dur + 0.05);
}

export type ToneName = 'verda' | 'chime' | 'pop' | 'soft' | 'none';

export function playMessageTone(name: ToneName = 'verda') {
  switch (name) {
    case 'none':
      return;
    case 'chime':
      tone(1046, 0, 0.25);
      tone(1318, 0.12, 0.35);
      return;
    case 'pop':
      tone(660, 0, 0.09, 0.15, 'triangle');
      return;
    case 'soft':
      tone(523, 0, 0.3, 0.07);
      return;
    default:
      tone(784, 0, 0.12, 0.12, 'triangle');
      tone(1175, 0.09, 0.22, 0.1, 'triangle');
  }
}

export function playSentTone() {
  tone(880, 0, 0.06, 0.05, 'sine');
}

let ringTimer: ReturnType<typeof setInterval> | null = null;

export function startRinging(outgoing = false) {
  stopRinging();
  const pattern = () => {
    if (outgoing) {
      tone(425, 0, 1.0, 0.06);
    } else {
      tone(988, 0, 0.18, 0.12, 'triangle');
      tone(1319, 0.2, 0.18, 0.12, 'triangle');
      tone(988, 0.4, 0.18, 0.12, 'triangle');
      tone(1319, 0.6, 0.3, 0.12, 'triangle');
    }
    if (!outgoing && navigator.vibrate) navigator.vibrate([400, 200, 400]);
  };
  pattern();
  ringTimer = setInterval(pattern, outgoing ? 4000 : 2500);
}

export function stopRinging() {
  if (ringTimer) clearInterval(ringTimer);
  ringTimer = null;
  navigator.vibrate?.(0);
}

export function playHangupTone() {
  tone(480, 0, 0.18, 0.08);
  tone(380, 0.2, 0.25, 0.08);
}

/** must be called from a user gesture once so later sounds are allowed */
export function unlockAudio() {
  audio();
}
