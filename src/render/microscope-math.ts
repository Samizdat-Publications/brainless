// Microscope view (PLAN M7 task 6): the pure parts, unit tested in microscope-math.test.ts.
// - measureTube: width, axis and centre of the tube under a click, from the gel coverage field;
// - chooseObjective / scaleBarUm: the phase objective that makes the tube fill the eyepiece, and a
//   reticle scale bar that fits it;
// - peakSpeedUm / streamFactor: the shuttle streaming speed (literature numbers, docs/SCIENCE_NOTES.md
//   "Microscope view"), optionally scaled by the dye tracer's solver flow in that tube;
// - PhaseFollower: the displayed oscillator phase, locked to the sim's colony oscillator but never
//   faster than one cycle per MAX_CYCLE_S real seconds, so time-compressed streaming still reads as motion.

/** A tube measured under a click (field cells; angle in radians, dish x to the tube axis). */
export interface TubeSample {
  /** Tube centre (window cells, after snapping across the tube). */
  cx: number;
  cy: number;
  /** Visible width: the chord across the tube at half coverage, in cells. */
  widthCells: number;
  /** Direction of the tube axis (radians in dish x, y). */
  axis: number;
  /** Coverage and optical height at the centre (0..1). */
  coverage: number;
  height: number;
}

/** Bilinear sample of an n by n grid (cell centres at i + 0.5); 0 outside. */
export function sampleGrid(g: ArrayLike<number>, n: number, x: number, y: number): number {
  const fx = x - 0.5; const fy = y - 0.5;
  const x0 = Math.floor(fx); const y0 = Math.floor(fy);
  const tx = fx - x0; const ty = fy - y0;
  const at = (i: number, j: number): number => (i < 0 || j < 0 || i >= n || j >= n ? 0 : g[j * n + i]!);
  return (at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx) * (1 - ty) + (at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx) * ty;
}

/** Distance from (x, y) along (dx, dy) to where the grid first drops below `level` (linear crossing); Infinity at the window edge. */
function march(g: ArrayLike<number>, n: number, x: number, y: number, dx: number, dy: number, level: number, maxT: number): number {
  const step = 0.25;
  let prev = sampleGrid(g, n, x, y);
  for (let t = step; t <= maxT; t += step) {
    const px = x + dx * t; const py = y + dy * t;
    if (px < 0.5 || py < 0.5 || px > n - 0.5 || py > n - 0.5) return Infinity;
    const v = sampleGrid(g, n, px, py);
    if (v < level) return t - step + (step * (prev - level)) / Math.max(1e-6, prev - v);
    prev = v;
  }
  return Infinity;
}

/** Coverage at or above this counts as gel (the gel field's soft threshold). */
export const TUBE_MIN_COVERAGE = 0.35;

/**
 * Measures the tube nearest (px, py) in an n by n coverage window: the shortest chord through the point
 * at half coverage over 36 directions is the width, its midpoint the centre, and the axis runs across it.
 * Returns null when no gel lies within `search` cells (an off-tube click).
 */
export function measureTube(cov: ArrayLike<number>, n: number, px: number, py: number, height?: ArrayLike<number>, search = 3): TubeSample | null {
  let x = px; let y = py;
  let best = sampleGrid(cov, n, x, y);
  if (best < TUBE_MIN_COVERAGE) {
    // Snap to the strongest gel within the search radius.
    for (let j = -search; j <= search; j += 0.5) for (let i = -search; i <= search; i += 0.5) {
      if (i * i + j * j > search * search) continue;
      const v = sampleGrid(cov, n, px + i, py + j);
      if (v > best) { best = v; x = px + i; y = py + j; }
    }
    if (best < TUBE_MIN_COVERAGE) return null;
  }
  let width = Infinity; let axis = 0;
  const maxT = n / 2;
  for (let pass = 0; pass < 2; pass++) {
    width = Infinity;
    let mx = x; let my = y;
    for (let k = 0; k < 36; k++) {
      const a = (k / 36) * Math.PI;
      const dx = Math.cos(a); const dy = Math.sin(a);
      const t1 = march(cov, n, x, y, dx, dy, 0.5, maxT);
      const t2 = march(cov, n, x, y, -dx, -dy, 0.5, maxT);
      const w = t1 + t2;
      if (w < width) { width = w; axis = a + Math.PI / 2; mx = x + (dx * (t1 - t2)) / 2; my = y + (dy * (t1 - t2)) / 2; }
    }
    if (!Number.isFinite(width)) return null;
    x = mx; y = my;
  }
  return { cx: x, cy: y, widthCells: width, axis: ((axis % Math.PI) + Math.PI) % Math.PI, coverage: sampleGrid(cov, n, x, y), height: height ? sampleGrid(height, n, x, y) : 0 };
}

/** Phase objectives on the turret, with the field of view each gives through a field-number 18 eyepiece. */
export const OBJECTIVES: readonly { mag: number; fovUm: number; ring: string }[] = [
  { mag: 10, fovUm: 1800, ring: 'Ph1' },
  { mag: 20, fovUm: 900, ring: 'Ph1' },
  { mag: 40, fovUm: 450, ring: 'Ph2' },
  { mag: 63, fovUm: 286, ring: 'Ph3' },
];
/** Fraction of the eyepiece field the tube should span. */
export const TUBE_FILL = 0.52;

/** The objective whose field the tube fills closest to TUBE_FILL (in log ratio). */
export function chooseObjective(widthUm: number): { mag: number; fovUm: number; ring: string } {
  let best = OBJECTIVES[0]!; let err = Infinity;
  for (const o of OBJECTIVES) {
    const e = Math.abs(Math.log(widthUm / o.fovUm / TUBE_FILL));
    if (e < err) { err = e; best = o; }
  }
  return best;
}

/** The longest round scale bar no longer than `frac` of the field. */
export function scaleBarUm(fovUm: number, frac = 0.24): number {
  const opts = [10, 20, 25, 50, 100, 200, 250, 500, 1000];
  let pick = opts[0]!;
  for (const o of opts) if (o <= fovUm * frac) pick = o;
  return pick;
}

/**
 * Peak centreline streaming speed (um/s) for a tube of this width: about 1 mm/s in the largest tubes
 * and slower in thin ones (Kamiya 1959; Nakagaki and Guy 2008; approximate, SCIENCE_NOTES). `flowNorm`
 * is the dye tracer's solver speed in this tube (fastest tube = 1) when known; it scales the speed
 * between a third and all of the large-tube figure.
 */
export function peakSpeedUm(widthUm: number, flowNorm: number | null = null): number {
  const bySize = (1350 * widthUm) / (widthUm + 300);
  if (flowNorm === null || !Number.isFinite(flowNorm)) return Math.min(1100, bySize);
  return Math.min(1100, Math.max(bySize * 0.35, 1000 * Math.min(1, Math.max(0, flowNorm))));
}

/**
 * Centreline velocity as a fraction of the peak at oscillator phase `phi`: a cosine shuttle with a small
 * net drift (the forward stroke outlasts the backward one), so the flow slows, stops and reverses.
 */
export function streamFactor(phi: number, net = 0.12): number {
  return (net + Math.cos(phi)) / (1 + net);
}

/** Display: never faster than one shuttle cycle per this many real seconds. */
export const MAX_CYCLE_S = 10;
const TAU = Math.PI * 2;
const wrapPi = (a: number): number => { const w = ((a + Math.PI) % TAU + TAU) % TAU; return w - Math.PI; };

/**
 * The phase the microscope shows. It advances at the sim oscillator's rate (period / sim speed) and is
 * pulled onto the sim's own phase while that rate is slow enough to read; above it (high clock speeds)
 * it runs at one cycle per MAX_CYCLE_S and drifts free, because a faster slosh would strobe.
 */
export class PhaseFollower {
  phi = 0;
  /** Sim seconds per real second, smoothed. */
  rate = 0;
  locked = false;
  reset(phi: number): void { this.phi = phi; this.locked = true; }
  update(dt: number, simPhase: number, simPeriodS: number, simRate: number): number {
    if (dt <= 0) return this.phi;
    this.rate += (simRate - this.rate) * Math.min(1, dt * 3);
    const want = (TAU / Math.max(1, simPeriodS)) * Math.max(0, this.rate);
    const cap = TAU / MAX_CYCLE_S;
    this.phi += Math.min(want, cap) * dt;
    this.locked = want <= cap;
    if (this.locked) this.phi += wrapPi(simPhase - this.phi) * Math.min(1, dt * 0.8);
    this.phi = ((this.phi % TAU) + TAU) % TAU;
    return this.phi;
  }
}

/** Smooth ease in and out (cubic). */
export const easeInOut = (t: number): number => { const x = Math.min(1, Math.max(0, t)); return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2; };
