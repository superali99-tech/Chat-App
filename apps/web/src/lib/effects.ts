/**
 * Message effects (Verda Plus): an animation over the chat when a message arrives. The effect travels inside the
 * encrypted message, so only the people in the chat know of it; everyone sees it, with or without Plus.
 */
import { create } from 'zustand';
import { useUi } from './store';

export type EffectId = 'confetti' | 'fireworks' | 'hearts' | 'balloons' | 'stars' | 'gold';

export const EFFECTS: { id: EffectId; name: string; emoji: string }[] = [
  { id: 'confetti', name: 'Konfetti', emoji: '🎉' },
  { id: 'fireworks', name: 'Feuerwerk', emoji: '🎆' },
  { id: 'hearts', name: 'Herzen', emoji: '❤️' },
  { id: 'balloons', name: 'Luftballons', emoji: '🎈' },
  { id: 'stars', name: 'Sternenregen', emoji: '🌟' },
  { id: 'gold', name: 'Goldregen', emoji: '✨' },
];

export const isEffect = (v: unknown): v is EffectId => EFFECTS.some((e) => e.id === v);

export const effectName = (id: string) => EFFECTS.find((e) => e.id === id)?.name ?? '';

/** the effect on screen; `n` starts the same one again */
export const useEffectLayer = create<{ effect: EffectId | null; n: number }>(() => ({ effect: null, n: 0 }));

/** Plays an effect. `asked`: the person tapped it, so it also plays with reduced motion switched on. */
export function playEffect(effect: string | undefined, asked = false) {
  if (!isEffect(effect)) return;
  if (!asked && (useUi.getState().reduceMotion || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)) return;
  useEffectLayer.setState((s) => ({ effect, n: s.n + 1 }));
}

/* ───────────── drawing ───────────── */

interface Bit {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  spin: number;
  angle: number;
  /** seconds until it appears */
  delay: number;
  life: number;
  kind: 'paper' | 'heart' | 'balloon' | 'star' | 'spark' | 'coin' | 'rocket';
  sway: number;
}

const PAPER = ['#f43f5e', '#f59e0b', '#22c55e', '#3b82f6', '#a855f7', '#ec4899', '#facc15', '#2dd4bf'];
const HEARTS = ['#f43f5e', '#ec4899', '#fb7185', '#e11d48', '#f9a8d4'];
const SKY = ['#fde047', '#f97316', '#f43f5e', '#38bdf8', '#a78bfa', '#4ade80', '#f9a8d4'];
const GOLD = ['#fde68a', '#fbbf24', '#f59e0b', '#fff3c4'];

const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T,>(list: T[]) => list[Math.floor(Math.random() * list.length)];

function start(effect: EffectId, w: number, h: number): Bit[] {
  const bit = (b: Partial<Bit>): Bit => ({ x: 0, y: 0, vx: 0, vy: 0, size: 10, color: '#fff', spin: 0, angle: 0, delay: 0, life: 6, kind: 'paper', sway: 0, ...b });
  const many = (n: number, f: (i: number) => Partial<Bit>) => Array.from({ length: n }, (_, i) => bit(f(i)));
  switch (effect) {
    case 'confetti':
      // two cannons from the lower corners
      return many(130, (i) => {
        const left = i % 2 === 0;
        return { x: left ? -10 : w + 10, y: h * 0.78, vx: (left ? 1 : -1) * rnd(0.25, 1.15) * w, vy: -rnd(0.75, 1.55) * h, size: rnd(6, 12), color: pick(PAPER), spin: rnd(-9, 9), angle: rnd(0, 6), delay: rnd(0, 0.35), life: 4.5, sway: rnd(10, 40) };
      });
    case 'fireworks':
      return many(9, (i) => ({ kind: 'rocket', x: rnd(0.15, 0.85) * w, y: h, vy: -rnd(0.95, 1.25) * h, size: 3, color: pick(SKY), delay: i * 0.34, life: rnd(0.55, 0.75) }));
    case 'hearts':
      return many(38, () => ({ kind: 'heart', x: rnd(0.04, 0.96) * w, y: h + 30, vy: -rnd(0.24, 0.46) * h, size: rnd(14, 38), color: pick(HEARTS), delay: rnd(0, 1.7), life: 5, sway: rnd(14, 46), angle: rnd(-0.3, 0.3) }));
    case 'balloons':
      return many(16, () => ({ kind: 'balloon', x: rnd(0.06, 0.94) * w, y: h + 60, vy: -rnd(0.24, 0.4) * h, size: rnd(34, 56), color: pick(PAPER), delay: rnd(0, 1.4), life: 6, sway: rnd(8, 24) }));
    case 'stars':
      return many(34, () => ({ kind: 'star', x: rnd(-0.1, 1) * w, y: -20, vx: rnd(0.05, 0.22) * w, vy: rnd(0.35, 0.75) * h, size: rnd(9, 22), color: pick(SKY), spin: rnd(-2, 2), delay: rnd(0, 1.8), life: 4 }));
    case 'gold':
      return many(90, () => ({ kind: 'coin', x: rnd(0, 1) * w, y: -15, vy: rnd(0.3, 0.65) * h, size: rnd(4, 11), color: pick(GOLD), spin: rnd(2, 7), angle: rnd(0, 6), delay: rnd(0, 2), life: 4.5, sway: rnd(4, 18) }));
  }
}

function burst(r: Bit): Bit[] {
  const color = pick(SKY);
  return Array.from({ length: 60 }, (_, i) => {
    const a = (i / 60) * Math.PI * 2;
    const v = rnd(70, 260);
    return { ...r, kind: 'spark' as const, vx: Math.cos(a) * v, vy: Math.sin(a) * v, size: rnd(2, 4), color: Math.random() < 0.8 ? color : '#fff', delay: 0, life: rnd(0.9, 1.5) };
  });
}

function heartPath(c: CanvasRenderingContext2D, s: number) {
  c.beginPath();
  c.moveTo(0, s * 0.32);
  c.bezierCurveTo(-s * 0.62, -s * 0.1, -s * 0.34, -s * 0.56, 0, -s * 0.22);
  c.bezierCurveTo(s * 0.34, -s * 0.56, s * 0.62, -s * 0.1, 0, s * 0.32);
  c.fill();
}

function starPath(c: CanvasRenderingContext2D, s: number) {
  c.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? s * 0.42 : s;
    const a = (i * Math.PI) / 5 - Math.PI / 2;
    c.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  c.closePath();
  c.fill();
}

/** Runs an effect on a canvas and calls `done` when the last piece is gone. Returns a stop function. */
export function runEffect(canvas: HTMLCanvasElement, effect: EffectId, done: () => void) {
  const c = canvas.getContext('2d');
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (!c || !w || !h) return (done(), () => {});
  // two device pixels are plenty for shapes in motion, and keep older phones smooth
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  c.scale(dpr, dpr);
  let bits = start(effect, w, h).map((b) => ({ ...b, age: -b.delay }));
  let last = performance.now();
  let raf = 0;
  const frame = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    c.clearRect(0, 0, w, h);
    const next: typeof bits = [];
    for (const b of bits) {
      b.age += dt;
      if (b.age < 0) {
        next.push(b);
        continue;
      }
      if (b.age > b.life) {
        if (b.kind === 'rocket') next.push(...burst(b).map((s) => ({ ...s, age: 0 })));
        continue;
      }
      if (b.kind === 'paper') {
        b.vx *= 1 - 1.5 * dt;
        b.vy += h * 1.35 * dt;
        b.vy = Math.min(b.vy, h * 0.42);
      } else if (b.kind === 'spark') {
        b.vx *= 1 - 1.6 * dt;
        b.vy = b.vy * (1 - 1.6 * dt) + 70 * dt;
      }
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.angle += b.spin * dt;
      if (b.vy > 0 && b.y > h + 60 && b.kind !== 'rocket') continue;
      if (b.vy < 0 && b.y < -90) continue;
      next.push(b);

      c.save();
      c.globalAlpha = Math.max(0, Math.min(1, (b.life - b.age) / (b.kind === 'spark' ? b.life * 0.7 : 0.9)));
      c.translate(b.x + Math.sin(b.age * 2.2 + b.size) * b.sway, b.y);
      c.fillStyle = b.color;
      const s = b.size;
      if (b.kind === 'paper') {
        c.rotate(b.angle);
        c.scale(1, Math.cos(b.angle * 1.7));
        c.fillRect(-s / 2, -s / 3.2, s, s / 1.6);
      } else if (b.kind === 'heart') {
        c.rotate(b.angle + Math.sin(b.age * 2) * 0.16);
        heartPath(c, s);
      } else if (b.kind === 'star') {
        c.rotate(b.angle);
        starPath(c, s / 1.6);
      } else if (b.kind === 'coin') {
        c.scale(Math.abs(Math.cos(b.angle)) * 0.9 + 0.1, 1);
        c.beginPath();
        c.arc(0, 0, s / 1.5, 0, 7);
        c.fill();
      } else if (b.kind === 'balloon') {
        c.strokeStyle = 'rgba(140,140,140,.55)';
        c.beginPath();
        c.moveTo(0, s * 0.62);
        c.quadraticCurveTo(Math.sin(b.age * 3) * 8, s * 1.1, 0, s * 1.55);
        c.stroke();
        c.beginPath();
        c.ellipse(0, 0, s * 0.48, s * 0.6, 0, 0, 7);
        c.fill();
        c.fillStyle = 'rgba(255,255,255,.38)';
        c.beginPath();
        c.ellipse(-s * 0.17, -s * 0.24, s * 0.09, s * 0.17, 0.5, 0, 7);
        c.fill();
      } else {
        c.beginPath();
        c.arc(0, 0, s, 0, 7);
        c.fill();
      }
      c.restore();
    }
    bits = next;
    if (bits.length) raf = requestAnimationFrame(frame);
    else done();
  };
  raf = requestAnimationFrame(frame);
  return () => cancelAnimationFrame(raf);
}
