// Numeric flicker metric (PLAN 2.4, DECISIONS D-005), measured in the page on CIE L*.
// pan:    integer-pixel camera pans over a frozen dish; registered frame-to-frame |dL*|.
// zoom:   a slow zoom; excess temporal change against a 4x supersampled reference.
// static: fixed camera with the sim running; frame-to-frame |dL*| (field "boiling").
// Variants: ours (the real pipeline incl. TRAA), ref (rendered at 4x and box-downsampled),
// ceil (plain bilinear at level 0, no mips, no TRAA: the aliasing ceiling).
import type { World } from './world.ts';

export interface Stats { mean: number; p99: number; frac2: number }

const toLin = (c: number) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const LUT = new Float32Array(256).map((_, i) => toLin(i));
const lstar = (y: number) => (y > 216 / 24389 ? 116 * Math.cbrt(y) - 16 : (24389 / 27) * y);

/** Reads the canvas (right after a render, same task) into L* at w x h, box-downsampling by k. */
export function captureL(canvas: HTMLCanvasElement, k: number): { L: Float32Array; w: number; h: number } {
  const W = canvas.width; const H = canvas.height;
  const c2 = document.createElement('canvas'); c2.width = W; c2.height = H;
  const ctx = c2.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(canvas, 0, 0);
  const d = ctx.getImageData(0, 0, W, H).data;
  const w = Math.floor(W / k); const h = Math.floor(H / k);
  const L = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let Y = 0;
      for (let j = 0; j < k; j++) {
        let i = ((y * k + j) * W + x * k) * 4;
        for (let m = 0; m < k; m++, i += 4) Y += 0.2126 * LUT[d[i]!]! + 0.7152 * LUT[d[i + 1]!]! + 0.0722 * LUT[d[i + 2]!]!;
      }
      L[y * w + x] = lstar(Y / (k * k));
    }
  }
  return { L, w, h };
}

export function stats(diffs: Float32Array[]): Stats {
  let n = 0; let sum = 0; let over = 0;
  const hist = new Uint32Array(2001);
  for (const a of diffs) for (const v of a) { n++; sum += v; if (v > 2) over++; hist[Math.min(2000, Math.round(v * 10))]!++; }
  let acc = 0; let p99 = 0;
  for (let i = 0; i < hist.length; i++) { acc += hist[i]!; if (acc >= 0.99 * n) { p99 = i / 10; break; } }
  return { mean: n ? sum / n : 0, p99, frac2: n ? over / n : 0 };
}

export interface FlickerHooks {
  world: World;
  canvas: HTMLCanvasElement;
  /** Renders one frame synchronously; stepSim false keeps the dish frozen. */
  render(stepSim: boolean): void;
  /** Waits for the GPU to go idle. */
  idle(): Promise<void>;
  /** Drops temporal history (gel EMA) so a frozen dish renders identically every frame. */
  reset(): void;
}

type Variant = 'ours' | 'ref' | 'ceil';

function setVariant(h: FlickerHooks, v: Variant, on: boolean): void {
  const { world, canvas } = h;
  if (on) {
    world.floor.uniforms.aaOff.value = v === 'ceil' ? 1 : 0;
    world.usePlain = v === 'ceil';
    if (v === 'ref') world.resize(canvas.width * 4, canvas.height * 4);
  } else {
    world.floor.uniforms.aaOff.value = 0;
    world.usePlain = false;
    if (v === 'ref') world.resize(canvas.width / 4, canvas.height / 4);
  }
}

async function frameL(h: FlickerHooks, v: Variant, stepSim: boolean): Promise<Float32Array> {
  // The WebGPU canvas is only readable in the task that rendered it: capture before any await.
  h.render(stepSim);
  const out = captureL(h.canvas, v === 'ref' ? 4 : 1).L;
  await h.idle();
  return out;
}

/** Renders a few frames at the current pose so temporal AA history settles. */
async function settle(h: FlickerHooks, n = 10, reset = true): Promise<void> {
  if (reset) h.reset();
  for (let i = 0; i < n; i++) { h.render(false); await h.idle(); }
}

export async function panTest(h: FlickerHooks, frames = 16, px = 1): Promise<Record<Variant, Stats>> {
  const { world } = h;
  const W = h.canvas.width; const H = h.canvas.height;
  const x0 = world.pan.x;
  const wpp = world.worldPerPixel(); // at base resolution, before any variant resizes
  const out = {} as Record<Variant, Stats>;
  for (const v of ['ours', 'ref', 'ceil'] as Variant[]) {
    const diffs: Float32Array[] = [];
    let prev: Float32Array | null = null;
    setVariant(h, v, true);
    world.pan.x = x0; world.snapCamera();
    await settle(h);
    for (let f = 0; f < frames; f++) {
      world.pan.x = x0 + f * px * wpp;
      world.snapCamera();
      const L = await frameL(h, v, false);
      if (prev) {
        // Camera moved +x by px pixels, so content moved left: L_f+1(x) matches L_f(x + px).
        // Region of interest: the central half of the frame, which lies on the agar at every zoom
        // the tests use; the dish wall and rim sit at other depths and their parallax is real motion.
        const x0r = Math.floor(W / 4); const x1r = Math.floor((3 * W) / 4); const y0r = Math.floor(H / 4); const y1r = Math.floor((3 * H) / 4);
        const d = new Float32Array((x1r - x0r) * (y1r - y0r));
        let k = 0;
        for (let y = y0r; y < y1r; y++) for (let x = x0r; x < x1r; x++) d[k++] = Math.abs(L[y * W + x]! - prev[y * W + x + px]!);
        diffs.push(d);
      }
      prev = L;
    }
    setVariant(h, v, false);
    out[v] = stats(diffs);
  }
  world.pan.x = x0; world.snapCamera();
  return out;
}

export async function zoomTest(h: FlickerHooks, frames = 16, factor = 1.03): Promise<Record<'ours' | 'ceil', Stats>> {
  const { world } = h;
  const z0 = world.zoom;
  const W = h.canvas.width; const H = h.canvas.height;
  const seq: Record<Variant, Float32Array[]> = { ours: [], ref: [], ceil: [] };
  for (const v of ['ours', 'ref', 'ceil'] as Variant[]) {
    setVariant(h, v, true);
    world.zoom = z0; world.snapCamera();
    await settle(h);
    for (let f = 0; f < frames; f++) {
      world.zoom = z0 * Math.pow(factor, f / (frames - 1));
      world.snapCamera();
      seq[v].push(await frameL(h, v, false));
    }
    setVariant(h, v, false);
  }
  world.zoom = z0; world.snapCamera();
  // Excess temporal change: |(A_t+1 - A_t) - (R_t+1 - R_t)|, where R is the supersampled truth.
  const excess = (a: Float32Array[]) => {
    const diffs: Float32Array[] = [];
    for (let t = 0; t + 1 < frames; t++) {
      const A0 = a[t]!; const A1 = a[t + 1]!; const R0 = seq.ref[t]!; const R1 = seq.ref[t + 1]!;
      const d: number[] = [];
      for (let y = Math.floor(H / 4); y < Math.floor((3 * H) / 4); y++) {
        for (let x = Math.floor(W / 4); x < Math.floor((3 * W) / 4); x++) { const i = y * W + x; d.push(Math.abs(A1[i]! - A0[i]! - (R1[i]! - R0[i]!))); }
      }
      diffs.push(Float32Array.from(d));
    }
    return stats(diffs);
  };
  return { ours: excess(seq.ours), ceil: excess(seq.ceil) };
}

export async function staticTest(h: FlickerHooks, frames = 16, stepSim = true): Promise<Stats> {
  await settle(h, 10, !stepSim);
  const diffs: Float32Array[] = [];
  let prev: Float32Array | null = null;
  for (let f = 0; f < frames; f++) {
    const L = await frameL(h, 'ours', stepSim);
    if (prev) { const d = new Float32Array(L.length); for (let i = 0; i < L.length; i++) d[i] = Math.abs(L[i]! - prev[i]!); diffs.push(d); }
    prev = L;
  }
  return stats(diffs);
}
