// Lab clock speeds (DESIGN 3 and 10, PLAN M4 task 4). Pure, no DOM, no GPU.
//
// "1x" is one simulated minute per real second (SIM_SECONDS_PER_X). The real organism moves about
// a centimetre an hour, so true real time would look frozen; at 10x a 26-hour Tokyo run takes about
// 2.6 minutes, inside DESIGN's 3 to 8 minute run. The chips ask for a rate; the clock shows the rate
// ACHIEVED, measured from the sim clock, because the GPU caps the steps per frame.

export const SIM_SECONDS_PER_X = 60;

export type SpeedId = 'pause' | '1x' | '10x' | '100x' | '1000x';

export const SPEEDS: readonly { id: SpeedId; x: number; label: string; key: string }[] = [
  { id: 'pause', x: 0, label: 'Pause', key: 'Space' },
  { id: '1x', x: 1, label: '1x', key: '' },
  { id: '10x', x: 10, label: '10x', key: '' },
  { id: '100x', x: 100, label: '100x', key: '' },
  { id: '1000x', x: 1000, label: '1000x', key: '' },
];

/** Sim seconds per real second for a speed (0 when paused). */
export function simRateFor(id: SpeedId): number {
  return (SPEEDS.find((s) => s.id === id)?.x ?? 0) * SIM_SECONDS_PER_X;
}

/** "Hour 26" for the clock face, plus minutes for the mono readout. */
export function clockParts(simSeconds: number): { hour: number; minute: number } {
  const s = Math.max(0, simSeconds);
  return { hour: Math.floor(s / 3600), minute: Math.floor((s % 3600) / 60) };
}

/** Achieved speed in "x" over a trailing window of (real, sim) samples. */
export class AchievedMeter {
  private samples: { real: number; sim: number }[] = [];
  constructor(private readonly window = 1.0) {}

  push(realSeconds: number, simSeconds: number): void {
    const last = this.samples[this.samples.length - 1];
    // A sim clock that runs backwards (a new dish) restarts the window.
    if (last && simSeconds < last.sim) this.samples = [];
    this.samples.push({ real: realSeconds, sim: simSeconds });
    while (this.samples.length > 2 && realSeconds - this.samples[1]!.real >= this.window) this.samples.shift();
  }

  /** Achieved x, or 0 before there is a usable window. */
  get x(): number {
    const a = this.samples[0]; const b = this.samples[this.samples.length - 1];
    if (!a || !b || b.real - a.real < 0.2) return 0;
    return (b.sim - a.sim) / (b.real - a.real) / SIM_SECONDS_PER_X;
  }

  reset(): void { this.samples = []; }
}

/** "9.8x", "120x", "1000x": two significant figures under 100. */
export function formatX(x: number): string {
  if (x <= 0) return '0x';
  if (x < 10) return `${x.toFixed(1)}x`;
  return `${Math.round(x)}x`;
}

/**
 * Adapts the per-frame step cap to keep the frame rate up: shrink when frames are slow,
 * grow back when there is headroom. Returns the new cap.
 */
export function adaptStepCap(cap: number, fps: number, min = 4, max = 256): number {
  if (fps < 40) return Math.max(min, Math.floor(cap * 0.8));
  if (fps > 55) return Math.min(max, Math.max(cap + 1, Math.round(cap * 1.1)));
  return cap;
}
