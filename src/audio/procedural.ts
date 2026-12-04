// Procedural UI and tool feedback (moved from src/app/sfx.ts): short band-passed noise ticks that
// sound like paper, pencil and glass. Used until the recorded one-shots exist, and for the hover
// and toggle ticks that will stay procedural. Quiet on purpose; routed into the sfx bus.
import { jitter } from './math.ts';

export type UiSfx = 'tick' | 'tap' | 'page' | 'drop' | 'paint' | 'cut' | 'toggle' | 'slider' | 'open' | 'close';

const SHAPE: Record<UiSfx, { freq: number; q: number; gain: number; dur: number }> = {
  tick: { freq: 3200, q: 1.2, gain: 0.25, dur: 0.04 },   // hover and toggles: a pencil tick
  tap: { freq: 1800, q: 0.9, gain: 0.45, dur: 0.07 },    // buttons: a fingertip on card
  page: { freq: 900, q: 0.5, gain: 0.4, dur: 0.12 },     // menu pages: a paper turn
  drop: { freq: 600, q: 2.5, gain: 0.5, dur: 0.08 },     // an oat on agar
  paint: { freq: 2400, q: 0.7, gain: 0.18, dur: 0.06 },  // pipette, light, salt
  cut: { freq: 4200, q: 3, gain: 0.35, dur: 0.05 },      // scalpel
  toggle: { freq: 2600, q: 1.5, gain: 0.3, dur: 0.05 },  // tick boxes and switches
  slider: { freq: 3600, q: 2, gain: 0.15, dur: 0.03 },   // slider detents
  open: { freq: 1100, q: 0.6, gain: 0.35, dur: 0.1 },    // a card or drawer opening
  close: { freq: 800, q: 0.6, gain: 0.35, dur: 0.1 },    // a card or drawer closing
};

const noiseFor = new WeakMap<BaseAudioContext, AudioBuffer>();

function noise(ctx: BaseAudioContext): AudioBuffer {
  let b = noiseFor.get(ctx);
  if (!b) {
    b = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.12), ctx.sampleRate);
    const d = b.getChannelData(0);
    let s = 12345;
    for (let i = 0; i < d.length; i++) { s = (s * 1103515245 + 12345) >>> 0; d[i] = (s / 2 ** 31 - 1) * Math.exp(-i / (d.length * 0.18)); }
    noiseFor.set(ctx, b);
  }
  return b;
}

export function playProcedural(ctx: BaseAudioContext, dest: AudioNode, kind: UiSfx): void {
  const sh = SHAPE[kind];
  const j = jitter();
  const src = ctx.createBufferSource();
  src.buffer = noise(ctx);
  src.playbackRate.value = j.rate;
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass'; bp.frequency.value = sh.freq * j.rate; bp.Q.value = sh.q;
  const g = ctx.createGain();
  const t = ctx.currentTime;
  g.gain.setValueAtTime(sh.gain * j.gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + sh.dur);
  src.connect(bp).connect(g).connect(dest);
  src.start(t);
  src.stop(t + sh.dur + 0.02);
}
