// Placeholder UI sounds until the M4 audio core (PLAN M4 task 8) lands: short procedural paper
// and glass ticks from Web Audio, scaled by the master and SFX sliders. No files, no network.
import { settings } from './state.ts';

let ctx: AudioContext | null = null;
let noise: AudioBuffer | null = null;

function audio(): AudioContext | null {
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
    if (!noise) {
      noise = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.12), ctx.sampleRate);
      const d = noise.getChannelData(0);
      let s = 12345;
      for (let i = 0; i < d.length; i++) { s = (s * 1103515245 + 12345) >>> 0; d[i] = (s / 2 ** 31 - 1) * Math.exp(-i / (d.length * 0.18)); }
    }
    return ctx;
  } catch {
    return null;
  }
}

export type Sfx = 'tick' | 'tap' | 'page' | 'drop' | 'paint' | 'cut';

const SHAPE: Record<Sfx, { freq: number; q: number; gain: number; dur: number }> = {
  tick: { freq: 3200, q: 1.2, gain: 0.25, dur: 0.04 },   // hover and toggles: a pencil tick
  tap: { freq: 1800, q: 0.9, gain: 0.45, dur: 0.07 },    // buttons: a fingertip on card
  page: { freq: 900, q: 0.5, gain: 0.4, dur: 0.12 },     // menu pages: a paper turn
  drop: { freq: 600, q: 2.5, gain: 0.5, dur: 0.08 },     // an oat on agar
  paint: { freq: 2400, q: 0.7, gain: 0.18, dur: 0.06 },  // pipette, light, salt
  cut: { freq: 4200, q: 3, gain: 0.35, dur: 0.05 },      // scalpel
};

export function sfx(kind: Sfx): void {
  const s = settings.value;
  const vol = s.master * s.sfx;
  if (vol <= 0.001) return;
  const a = audio();
  if (!a || !noise) return;
  const sh = SHAPE[kind];
  const src = a.createBufferSource();
  src.buffer = noise;
  const bp = a.createBiquadFilter();
  bp.type = 'bandpass'; bp.frequency.value = sh.freq; bp.Q.value = sh.q;
  const g = a.createGain();
  const t = a.currentTime;
  g.gain.setValueAtTime(sh.gain * vol, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + sh.dur);
  src.connect(bp).connect(g).connect(a.destination);
  src.start(t);
  src.stop(t + sh.dur + 0.02);
}
