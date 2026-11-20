// Toy box placement sounds: the shared procedural tool sfx (src/app/sfx.ts) plus, for the hard
// objects, a short ringing partial so a coin, a glass bead and an ice cube each sound like what
// they are. Synthesized on the sfx bus; silent until audio is unlocked, like every UI sound.
import { sfx, type Sfx } from '../app/sfx.ts';
import { audioContext, busNode } from '../audio/engine.ts';
import { volumes } from '../audio/volumes.ts';

export type ToySound = 'laser' | 'coin' | 'bead' | 'sugar' | 'ice' | 'brick' | 'pickup' | 'tilt';

const BASE: Record<ToySound, Sfx> = { laser: 'paint', coin: 'drop', bead: 'tick', sugar: 'drop', ice: 'cut', brick: 'tap', pickup: 'page', tilt: 'page' };
/** Ringing partials (Hz) and decay (s) per object; empty for soft ones. */
const RING: Partial<Record<ToySound, { f: number[]; decay: number; gain: number }>> = {
  coin: { f: [3150, 4930, 7210], decay: 0.35, gain: 0.05 },
  bead: { f: [5400, 8800], decay: 0.12, gain: 0.05 },
  ice: { f: [2600, 3900], decay: 0.08, gain: 0.04 },
  brick: { f: [1450], decay: 0.04, gain: 0.05 },
};

export function toySound(kind: ToySound): void {
  sfx(BASE[kind]);
  const r = RING[kind];
  const ctx = audioContext(); const bus = busNode('sfx');
  if (!r || !ctx || !bus) return;
  const v = volumes.peek();
  if (v.sfx <= 0.001 || v.master <= 0.001) return;
  const t = ctx.currentTime;
  const j = 1 + (Math.random() * 2 - 1) * 0.04;
  for (const [i, f] of r.f.entries()) {
    const o = ctx.createOscillator();
    o.type = 'sine'; o.frequency.value = f * j;
    const g = ctx.createGain();
    g.gain.setValueAtTime(r.gain / (i + 1), t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + r.decay / (1 + i * 0.4));
    o.connect(g).connect(bus);
    o.start(t); o.stop(t + r.decay + 0.05);
  }
}
