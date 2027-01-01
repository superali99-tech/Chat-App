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

/** a tone whose pitch slides, for "bubble" */
function glide(from: number, to: number, start: number, dur: number, gain = 0.1, type: OscillatorType = 'sine') {
  const a = audio();
  if (!a) return;
  const o = a.createOscillator();
  const g = a.createGain();
  o.type = type;
  o.frequency.setValueAtTime(from, a.currentTime + start);
  o.frequency.exponentialRampToValueAtTime(to, a.currentTime + start + dur);
  g.gain.setValueAtTime(0, a.currentTime + start);
  g.gain.linearRampToValueAtTime(gain, a.currentTime + start + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + start + dur + 0.05);
  o.connect(g).connect(a.destination);
  o.start(a.currentTime + start);
  o.stop(a.currentTime + start + dur + 0.1);
}

export type ToneName = 'verda' | 'chime' | 'pop' | 'soft' | 'crystal' | 'aurora' | 'harp' | 'bubble' | 'marimba' | 'drop' | 'galaxy' | 'arcade' | 'none';

/** tones that come with Verda Plus */
export const PREMIUM_TONES: ToneName[] = ['crystal', 'aurora', 'harp', 'bubble', 'marimba', 'drop', 'galaxy', 'arcade'];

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
    case 'crystal':
      tone(1568, 0, 0.5, 0.06);
      tone(2093, 0.07, 0.5, 0.05);
      tone(2637, 0.14, 0.65, 0.045);
      return;
    case 'aurora':
      [523.25, 659.25, 783.99].forEach((f, i) => tone(f, i * 0.05, 0.9, 0.05));
      tone(1046.5, 0.18, 0.8, 0.035);
      return;
    case 'harp':
      [392, 493.88, 587.33, 783.99].forEach((f, i) => tone(f, i * 0.06, 0.45, 0.07, 'triangle'));
      return;
    case 'bubble':
      glide(300, 900, 0, 0.12, 0.12);
      glide(420, 1250, 0.14, 0.12, 0.1);
      return;
    case 'marimba':
      // a short knock with its overtone, three notes up
      [523.25, 659.25, 880].forEach((f, i) => {
        tone(f, i * 0.11, 0.28, 0.13);
        tone(f * 4, i * 0.11, 0.06, 0.03);
      });
      return;
    case 'drop':
      glide(1400, 620, 0, 0.09, 0.11);
      glide(1100, 480, 0.16, 0.11, 0.07);
      return;
    case 'galaxy':
      glide(220, 880, 0, 0.55, 0.05);
      tone(1318.5, 0.42, 0.9, 0.045);
      tone(1975.5, 0.52, 0.9, 0.03);
      return;
    case 'arcade':
      [523.25, 783.99, 1046.5].forEach((f, i) => tone(f, i * 0.075, 0.09, 0.035, 'square'));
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
