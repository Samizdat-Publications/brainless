// Organism sonification (PLAN M8 task 2, ART_AUDIO 5): the quiet sound of the mold itself, on the
// organism bus (off by default since 1.0: the r02 blind critic heard it as a harsh buzz; Settings can raise it). Three layers, all procedural and subtle:
//   - granular gel: short band-passed noise grains, a wet crackle whose density follows how much living
//     gel is on the agar and how fast the clock runs;
//   - oscillator swell: two low detuned sines breathing with the shuttle-streaming rhythm (Physarum's
//     cytoplasm reverses about every one to two minutes; the swell follows that period on the sim clock),
//     louder while the culture grows;
//   - retraction rustle: soft brown-noise rustles when the living mass shrinks (pruning, retreat, drying).
// The shell feeds it a state a few times a second; with no state for a while (paused, menu without a
// dish) every layer fades out.
import { busNode, audioContext } from './engine.ts';

export interface OrganismState {
  /** Living gel on the agar, 0 to 1 (agents alive over capacity). */
  density: number;
  /** Relative change of the living mass per real second (positive grows, negative retracts). */
  growth: number;
  /** Sim seconds elapsed per real second (0 when paused). */
  rate: number;
  /** Sim clock in seconds (drives the streaming period). */
  simSeconds: number;
  /** How close the listener is: 0 behind the menu, 0.6 on the bench, 1 in macro, 1.3 under the microscope. */
  closeness: number;
}

/** Cytoplasmic shuttle streaming period in sim seconds (about 1 to 2 minutes; we use 100 s). */
export const STREAM_PERIOD_S = 100;

/** Grain rate in grains per second for a state (pure, for tests). */
export function grainRate(s: OrganismState): number {
  if (s.rate <= 0 || s.density <= 0) return 0;
  const speed = Math.min(1, Math.log10(1 + s.rate) / 3); // 1x to 1000x
  return Math.min(28, (3 + 22 * Math.sqrt(s.density)) * (0.35 + 0.65 * speed) * Math.min(1.3, s.closeness));
}

/** Swell level 0..1: the streaming phase, lifted while growing (pure, for tests). */
export function swellLevel(s: OrganismState): number {
  // Silent while paused: a held low tone over a paused dish, a brief or a results plate read as a buzz to the
  // blind critic (r02).
  if (s.density <= 0 || s.rate <= 0) return 0;
  const phase = 0.5 + 0.5 * Math.sin((2 * Math.PI * s.simSeconds) / STREAM_PERIOD_S);
  const grow = Math.max(0, Math.min(1, s.growth * 40));
  return Math.min(1, (0.25 + 0.45 * phase + 0.3 * grow) * Math.min(1, 0.3 + s.density * 2)) * Math.min(1.2, s.closeness);
}

/** Rustle chance per update for a shrinking mass (pure, for tests). */
export function rustleChance(s: OrganismState): number {
  if (s.rate <= 0 || s.growth >= -0.002) return 0;
  return Math.min(0.9, -s.growth * 60) * Math.min(1, s.closeness);
}

export class OrganismVoice {
  private ctx: AudioContext | null = null;
  private out: GainNode | null = null;
  private swellGain: GainNode | null = null;
  private oscs: OscillatorNode[] = [];
  private noise: AudioBuffer | null = null;
  private brown: AudioBuffer | null = null;
  private state: OrganismState | null = null;
  private lastAt = 0;
  private grainTimer: ReturnType<typeof setTimeout> | null = null;
  /** Counters for QA: grains and rustles played, the swell's last target. */
  readonly stats = { grains: 0, rustles: 0, swell: 0, updates: 0 };

  private ensure(): boolean {
    const ctx = audioContext();
    const bus = busNode('organism');
    if (!ctx || !bus) return false;
    if (this.ctx === ctx) return true;
    this.ctx = ctx;
    this.out = ctx.createGain(); this.out.gain.value = 1; this.out.connect(bus);
    // Swell: two low sines a few cents apart through a lowpass, slow amplitude.
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 260; lp.Q.value = 0.5;
    this.swellGain = ctx.createGain(); this.swellGain.gain.value = 0;
    lp.connect(this.swellGain).connect(this.out);
    this.oscs = [55, 55 * 1.0035, 82.4].map((f, i) => {
      const o = ctx.createOscillator(); o.type = i === 2 ? 'triangle' : 'sine'; o.frequency.value = f;
      const g = ctx.createGain(); g.gain.value = i === 2 ? 0.18 : 0.5;
      o.connect(g).connect(lp); o.start();
      return o;
    });
    // Noise tables: white for grains, brown for rustles.
    const n = Math.floor(ctx.sampleRate * 0.25);
    this.noise = ctx.createBuffer(1, n, ctx.sampleRate);
    this.brown = ctx.createBuffer(1, n * 4, ctx.sampleRate);
    const w = this.noise.getChannelData(0); const b = this.brown.getChannelData(0);
    let seed = 987654321; let last = 0;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 31 - 1; };
    for (let i = 0; i < w.length; i++) w[i] = rnd();
    for (let i = 0; i < b.length; i++) { last = (last + 0.02 * rnd()) / 1.02; b[i] = last * 3.5; }
    this.scheduleGrains();
    return true;
  }

  /** Feed the latest state (a few times a second). */
  update(s: OrganismState | null): void {
    this.state = s;
    this.lastAt = performance.now();
    if (!s) { this.fadeSwell(0); return; }
    if (!this.ensure()) return;
    this.stats.updates++;
    this.stats.swell = 0.11 * swellLevel(s);
    this.fadeSwell(this.stats.swell);
    // Detune follows the streaming phase a little, so the swell moves.
    const t = this.ctx!.currentTime;
    const phase = Math.sin((2 * Math.PI * s.simSeconds) / STREAM_PERIOD_S);
    this.oscs[1]?.frequency.setTargetAtTime(55 * (1.0035 + 0.0025 * phase), t, 0.8);
    if (Math.random() < rustleChance(s)) this.rustle(s);
  }

  private fadeSwell(target: number): void {
    if (!this.ctx || !this.swellGain) return;
    this.swellGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.9);
  }

  private live(): OrganismState | null {
    // A stale state (no frames: hidden tab, paused loop) counts as silence.
    return this.state && performance.now() - this.lastAt < 1500 ? this.state : null;
  }

  private scheduleGrains(): void {
    const s = this.live();
    const rate = s ? grainRate(s) : 0;
    if (s && rate > 0) this.grain(s);
    const wait = rate > 0 ? (-Math.log(1 - Math.random()) / rate) * 1000 : 250;
    this.grainTimer = setTimeout(() => this.scheduleGrains(), Math.min(400, Math.max(12, wait)));
  }

  /** One wet grain: 10 to 40 ms of band-passed noise, pitched by the density. */
  private grain(s: OrganismState): void {
    const ctx = this.ctx; const out = this.out;
    if (!ctx || !out || !this.noise || ctx.state !== 'running') return;
    const src = ctx.createBufferSource(); src.buffer = this.noise;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass';
    bp.frequency.value = 700 + 2600 * Math.random() * (0.4 + 0.6 * (1 - s.density)); bp.Q.value = 4 + 6 * Math.random();
    const g = ctx.createGain();
    const t = ctx.currentTime; const dur = 0.01 + 0.03 * Math.random();
    const amp = 0.05 * (0.4 + 0.6 * Math.random()) * Math.min(1.2, s.closeness);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(amp, t + 0.003); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(bp).connect(g).connect(out);
    src.start(t, Math.random() * 0.2); src.stop(t + dur + 0.02);
    src.onended = () => g.disconnect();
    this.stats.grains++;
  }

  /** A soft retraction rustle: 0.3 to 0.8 s of lowpassed brown noise. */
  private rustle(s: OrganismState): void {
    const ctx = this.ctx; const out = this.out;
    if (!ctx || !out || !this.brown) return;
    const src = ctx.createBufferSource(); src.buffer = this.brown;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 500 + 700 * Math.random();
    const g = ctx.createGain();
    const t = ctx.currentTime; const dur = 0.3 + 0.5 * Math.random();
    const amp = 0.09 * Math.min(1, s.closeness);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(amp, t + dur * 0.35); g.gain.linearRampToValueAtTime(0, t + dur);
    src.connect(lp).connect(g).connect(out);
    src.start(t, Math.random() * 0.6); src.stop(t + dur + 0.05);
    src.onended = () => g.disconnect();
    this.stats.rustles++;
  }

  dispose(): void {
    if (this.grainTimer) clearTimeout(this.grainTimer);
    for (const o of this.oscs) { try { o.stop(); } catch { /* stopped */ } }
    this.out?.disconnect();
    this.ctx = null;
  }
}
