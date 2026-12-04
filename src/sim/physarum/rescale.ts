// Moving a living dish between field resolutions (PLAN M7 task 3, DECISIONS D-009 and D-023): The Blob's
// offline catch-up runs on a coarse copy of the dish (field size / k, agents / k^2, k times the sim seconds
// per step) and is then upsampled back into the full-resolution sim.
//
// Two pieces:
//  - scaleParams(p, k): the parameter table rewritten for cells k times wider and steps k times longer, so
//    the organism keeps its physical speeds, ranges, rates per sim hour and mass per nutrient. Every
//    parameter in cells, steps, per-step rates, per-check probabilities and agent counts is converted; the
//    rest (angles, densities in agents per cell, hours, sim seconds, weights) is unchanged.
//  - transferState(src, dst): captures src (core/save captureGpu and persistCpu), resamples every buffer and
//    CPU field to dst's size and clock, and restores it into dst. Agents are thinned (every k^2-th) going
//    down and cloned with a sub-cell jitter going up; fields are box-averaged down and bilinear up; step
//    stamps convert through sim seconds; extensive colony quantities (budget, alive, cells) scale by k^2.
import { captureGpu, restoreGpu, assignState } from '../../core/save/index.ts';
import type { PhysarumSim, FoodObject } from './sim.ts';
import type { Params } from './params.ts';
import { S_STEP, S_ALIVE, S_FOOD_FIRST, S_LANE_CONTACT, S_WORDS, NO_STEP, MAX_FOOD } from './kernels.ts';

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
/**
 * How the flow accumulation (upstream occupied half-res cells, which sets vein strength G) scales with the
 * cell size: k^FLOW_EXP fewer cells upstream at the coarse size. 2 if the colonized area were all sheet,
 * 1 if it were all tubes one cell wide; measured against the full dish (D-023).
 */
export let FLOW_EXP = 2;
/** QA: tries another flow exponent. */
export function setFlowExp(e: number): void { FLOW_EXP = e; }
/** A per-step fraction applied n times as often (n can be below 1). */
const perStep = (x: number, n: number) => 1 - Math.pow(1 - clamp01(x), n);

/**
 * Parameters for a dish whose cells are k times wider and whose steps are k times longer (k = 2: a 512
 * field at 4 s per step standing in for the 1024 field at 2 s). Agents move SS cells per step either way,
 * so their speed in mm per sim second is unchanged.
 */
export function scaleParams(p: Readonly<Params>, k: number): Params {
  const q = { ...p } as Params;
  const t = k; // steps are k times longer
  const m = k * k; // one coarse agent stands for m agents
  // distances in cells
  q.SO = p.SO / k;
  // The 8-point density rings (front pressure, starvation surround) and the newborn offset stay in cells:
  // halved they fall to 3 to 5 coarse cells and 1 cell, the rings alias on the coarse grid, and measured
  // against the full dish the front stopped holding onto oats (agents on an oat fell to a third within
  // 400 sim s; bites per sim second matched the full dish again with these kept, D-023).
  q.divDist = p.divDist;
  q.frontPushR = p.frontPushR;
  q.surroundR = p.surroundR;
  q.oscWavelength = p.oscWavelength / k;
  // density box filter radius (whole cells): 3 cells at full size is 1.5 coarse cells, read as 1 (3 x 3)
  q.growthRadius = Math.max(1, Math.floor(p.growthRadius / k + 0.25));
  // heading noise is a random walk per step: same angular diffusion per mm travelled
  q.turnNoise = p.turnNoise * Math.sqrt(t);
  q.frontNoise = p.frontNoise * Math.sqrt(t);
  q.lightNoise = p.lightNoise * Math.sqrt(t);
  // front pressure is a turn cap per step (rad): same cap per mm
  q.frontPush = Math.min(Math.PI, p.frontPush * t);
  // trail: same decay per sim second and same diffusion in mm^2 per sim second; the deposit grows with the
  // decay so the steady trail under a given density of agents is unchanged
  q.trailDecay = perStep(p.trailDecay, t);
  q.deposit = p.deposit * (q.trailDecay / Math.max(1e-9, p.trailDecay));
  q.trailDiffuse = Math.min(1, p.trailDiffuse * t / (k * k));
  // attractant: updated every step at the coarse clock; decay, diffusion and emission per sim second kept
  const ce = Math.max(1, Math.round(p.chemoEvery / t));
  const ci = (ce * t) / Math.max(1, Math.round(p.chemoEvery)); // update interval ratio (sim seconds)
  q.chemoEvery = ce;
  q.chemoDecay = perStep(p.chemoDecay, ci);
  q.chemoDiffuse = Math.min(1, p.chemoDiffuse * ci / (k * k));
  q.chemoEmit = p.chemoEmit * ci;
  // per-step upkeep rates
  q.repelDecay = perStep(p.repelDecay, t);
  q.slimeRate = p.slimeRate * t;
  q.slimeDecay = perStep(p.slimeDecay, t);
  q.guideEase = perStep(p.guideEase, t);
  // windows counted in steps
  q.frontAge = p.frontAge / t;
  q.veinAge = p.veinAge / t;
  q.guideHubSteps = Math.max(1, p.guideHubSteps / t);
  // growth checks: same check interval in sim seconds where possible; per-check chances follow the interval
  const ge = Math.max(1, Math.round(p.growthEvery));
  const ge2 = Math.max(1, Math.round(ge / t));
  const gi = (ge2 * t) / ge; // check interval ratio (sim seconds)
  q.growthEvery = ge2;
  for (const key of ['divProb', 'lightDeath', 'balKill', 'guideKill', 'solverKill'] as const) q[key] = perStep(p[key], gi);
  // starvation death per check is starveRate * excess * growthEvery: keep the chance per check, times gi
  q.starveRate = p.starveRate * (ge / ge2) * gi;
  // flow accumulation counts half-res cells, k^2 fewer upstream of any point
  q.guideRef = p.guideRef / Math.pow(k, FLOW_EXP);
  // mass: a coarse agent bites k^2 times as much per step, k times as often per sim second
  q.eatRate = p.eatRate * m * t;
  q.massPerNutrient = p.massPerNutrient / m;
  q.minColonyAgents = Math.max(1, p.minColonyAgents / m);
  q.sporeMinAgents = Math.max(1, p.sporeMinAgents / m);
  q.secondsPerStep = p.secondsPerStep * t;
  return q;
}

type Arr = Float32Array | Uint32Array | Int32Array | Uint8Array;
type Mode = 'mean' | 'max' | 'min0' | 'nearest';

/**
 * Resamples a square grid sw^2 to dw^2 (integer ratio either way). Going down: block mean, max or min over
 * nonzero cells; going up: bilinear (mean) or nearest (the rest). Values are multiplied by `scale`.
 */
export function resampleGrid(src: ArrayLike<number>, sw: number, dst: Arr, dw: number, mode: Mode, scale = 1): void {
  if (dw === sw) { for (let i = 0; i < dw * dw; i++) dst[i] = (src[i] ?? 0) * scale; return; }
  if (dw < sw) {
    const f = sw / dw;
    for (let y = 0; y < dw; y++) for (let x = 0; x < dw; x++) {
      let s = 0; let mx = -Infinity; let mn = Infinity;
      for (let j = 0; j < f; j++) for (let i = 0; i < f; i++) {
        const v = src[(y * f + j) * sw + x * f + i] ?? 0;
        s += v; if (v > mx) mx = v; if (v > 0 && v < mn) mn = v;
      }
      const v = mode === 'mean' ? s / (f * f) : mode === 'min0' ? (mn === Infinity ? 0 : mn) : mx;
      dst[y * dw + x] = v * scale;
    }
    return;
  }
  const f = dw / sw;
  for (let y = 0; y < dw; y++) for (let x = 0; x < dw; x++) {
    let v: number;
    if (mode === 'mean') {
      const sx = (x + 0.5) / f - 0.5; const sy = (y + 0.5) / f - 0.5;
      const x0 = Math.max(0, Math.min(sw - 1, Math.floor(sx))); const y0 = Math.max(0, Math.min(sw - 1, Math.floor(sy)));
      const x1 = Math.min(sw - 1, x0 + 1); const y1 = Math.min(sw - 1, y0 + 1);
      const fx = Math.max(0, Math.min(1, sx - x0)); const fy = Math.max(0, Math.min(1, sy - y0));
      const a = src[y0 * sw + x0] ?? 0; const b = src[y0 * sw + x1] ?? 0; const c = src[y1 * sw + x0] ?? 0; const d = src[y1 * sw + x1] ?? 0;
      v = (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
    } else v = src[Math.floor(y / f) * sw + Math.floor(x / f)] ?? 0;
    dst[y * dw + x] = v * scale;
  }
}

/** How each field channel moves between resolutions: mode, value scale from (r = dst/src size, ts = step ratio). */
const FIELD_RULES: Record<string, { mode: Mode; scale?: (r: number, ts: number) => number; stamp?: boolean } | 'keep' | 'zero'> = {
  trail: { mode: 'mean' }, density: { mode: 'mean' }, chemo: { mode: 'mean' }, repel: { mode: 'mean' }, light: { mode: 'mean' },
  slime: { mode: 'mean' }, guidance: { mode: 'mean' }, humidity: { mode: 'mean' }, temperature: { mode: 'mean' },
  // first-colonized step stamps: the earliest arrival in a block going down, through sim seconds
  colonized: { mode: 'min0', stamp: true },
  // flow (upstream half-res cells): k^2 fewer cells upstream at the coarse size; going up a trunk widens by k
  flux: { mode: 'max', scale: (r) => Math.pow(r, FLOW_EXP) },
  accA: { mode: 'max', scale: (r) => Math.pow(r, FLOW_EXP) },
  accB: { mode: 'max', scale: (r) => Math.pow(r, FLOW_EXP) },
  colonyGrid: { mode: 'max' },
  barrier: 'keep',
  dep: 'zero', count: 'zero', foodGrid: 'zero', solver: 'zero', solverKeep: 'zero', dye: 'zero', dyeB: 'zero', dyeVx: 'zero', dyeVy: 'zero',
};

export interface TransferOptions {
  /** Parameters for dst (scaleParams of the full dish going down, the full dish's own going up). */
  dstParams: Params[];
  /** src captured already (captureGpu of src.persistBuffers()). */
  srcEntries?: Record<string, Uint8Array>;
  /** dst captured already; its barrier (dish rim) is kept. Captured from dst when absent. */
  dstBase?: Record<string, Uint8Array>;
  seed?: number;
}

export interface TransferResult { srcEntries: Record<string, Uint8Array>; agents: number }

/** Cells a food disk marks on the 1/8 food grid (the rasterization in sim.ts flushUploads). */
export function rasterArea(x: number, y: number, rad: number, size: number): number {
  const fw = size / 8; const k = 8;
  const rr = rad / k; const cx = x / k; const cy = y / k;
  let n = 0;
  for (let yy = Math.max(0, Math.floor(cy - rr)); yy <= Math.min(fw - 1, Math.ceil(cy + rr)); yy++) {
    for (let xx = Math.max(0, Math.floor(cx - rr)); xx <= Math.min(fw - 1, Math.ceil(cx + rr)); xx++) {
      if (Math.hypot(xx + 0.5 - cx, yy + 0.5 - cy) <= Math.max(rr, 0.75)) n++;
    }
  }
  return Math.max(1, n);
}

function xorshift(seed: number): () => number {
  let s = (seed * 2654435761) >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

/** Moves the whole dish state from src to dst (any power-of-two size ratio, either way). */
export async function transferState(device: GPUDevice, src: PhysarumSim, dst: PhysarumSim, opts: TransferOptions): Promise<TransferResult> {
  const srcEntries = opts.srcEntries ?? await captureGpu(device, src.persistBuffers());
  const dstBase = opts.dstBase ?? await captureGpu(device, dst.persistBuffers());
  const r = dst.size / src.size;
  const m = r * r;
  const sps0 = src.params[0]!.secondsPerStep; const sps1 = opts.dstParams[0]!.secondsPerStep;
  const ts = sps0 / sps1; // step stamps: dst step = src step * ts
  const stepOf = (s: number) => (s >= 0 ? Math.round(s * ts) : s);
  const dstStep = Math.round(src.stepIndex * ts);
  const u8 = (n: string) => { const e = srcEntries[n]; if (!e) throw new Error(`transfer: ${n} missing`); return e; };
  const f32 = (b: Uint8Array) => new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4);
  const u32 = (b: Uint8Array) => new Uint32Array(b.buffer, b.byteOffset, b.byteLength / 4);

  // ---- fields ----
  const base32 = dstBase['gpu.fieldsF32']!;
  const outF = new Uint8Array(base32.byteLength); outF.set(base32);
  const outU = new Uint8Array(dstBase['gpu.fieldsU32']!.byteLength);
  const sF = f32(u8('gpu.fieldsF32')); const sU = u32(u8('gpu.fieldsU32'));
  const dF = f32(outF); const dU = u32(outU);
  const parityFlip = ((src.stepIndex & 1) !== (dstStep & 1));
  for (const [name, rule] of Object.entries(FIELD_RULES)) {
    if (rule === 'keep') continue;
    let sf; let df;
    try { sf = src.fields.get(name); df = dst.fields.get(name); } catch { continue; }
    const dview = df.kind === 'f32' ? dF.subarray(df.offset, df.offset + df.w * df.h) : dU.subarray(df.offset, df.offset + df.w * df.h);
    if (rule === 'zero') { dview.fill(0); continue; }
    // the flow accumulators ping-pong on step parity: keep the in-flight flow in the buffer the next step reads
    const srcName = parityFlip && name === 'accA' ? 'accB' : parityFlip && name === 'accB' ? 'accA' : name;
    const sf2 = src.fields.get(srcName);
    const sview = sf2.kind === 'f32' ? sF.subarray(sf2.offset, sf2.offset + sf2.w * sf2.h) : sU.subarray(sf2.offset, sf2.offset + sf2.w * sf2.h);
    resampleGrid(sview, sf.w, dview, df.w, r < 1 ? rule.mode : rule.mode === 'mean' ? 'mean' : 'nearest', rule.scale?.(r, ts) ?? 1);
    if (rule.stamp) for (let i = 0; i < dview.length; i++) { const v = dview[i]!; if (v > 0) dview[i] = Math.max(1, Math.round(v * ts)); }
  }

  // ---- agents ----
  const pos = f32(u8('gpu.agentPos')); const hd = f32(u8('gpu.agentHeading')); const st = u32(u8('gpu.agentState'));
  const cap = dst.agents.capacity;
  const dPos = new Float32Array(cap * 2); const dHd = new Float32Array(cap); const dSt = new Uint32Array(cap);
  const rnd = xorshift(opts.seed ?? 7);
  let n = 0;
  // one lane: the dish is a disc of radius tile * radiusFrac around the field centre
  const rim = dst.layout.tile * dst.layout.radiusFrac - 1;
  const inDish = (x: number, y: number) => Math.hypot(x - dst.size / 2, y - dst.size / 2) < rim;
  if (r < 1) {
    const every = Math.round(1 / m);
    let alive = 0;
    for (let i = 0; i < st.length && n < cap; i++) {
      if (!(st[i]! & 1)) continue;
      if (alive++ % every !== 0) continue;
      dPos[n * 2] = pos[i * 2]! * r; dPos[n * 2 + 1] = pos[i * 2 + 1]! * r; dHd[n] = hd[i]!; dSt[n] = st[i]!; n++;
    }
  } else {
    const copies = Math.round(m);
    for (let i = 0; i < st.length && n < cap; i++) {
      if (!(st[i]! & 1)) continue;
      const cx = pos[i * 2]! * r; const cy = pos[i * 2 + 1]! * r;
      for (let c = 0; c < copies && n < cap; c++) {
        let x = cx + (rnd() - 0.5) * r; let y = cy + (rnd() - 0.5) * r;
        if (!inDish(x, y)) { x = cx; y = cy; }
        dPos[n * 2] = x; dPos[n * 2 + 1] = y; dHd[n] = hd[i]! + (rnd() - 0.5) * 0.6; dSt[n] = st[i]!; n++;
      }
    }
  }
  const free = new Uint32Array(cap);
  for (let k = 0; k < cap - n; k++) free[k] = cap - 1 - k;
  const counters = new Uint32Array(8); counters[0] = n; counters[1] = cap - n;

  // ---- CPU state ----
  const cpu = structuredClone(src.persistCpu()) as Record<string, unknown> & {
    alivePerSlot: Uint32Array; food: FoodObject[]; tracker: { byId: Map<number, Record<string, number>>; prevGrid: Int32Array | null };
  };
  const words = new Uint32Array(S_WORDS);
  words[S_STEP] = dstStep;
  const aps = new Uint32Array(64);
  for (let k = 0; k < 64; k++) aps[k] = Math.round((cpu.alivePerSlot[k] ?? 0) * m);
  for (let k = 0; k < 64; k++) { words[S_ALIVE + k] = aps[k]!; words[S_ALIVE + 64 + k] = aps[k]!; }
  words.fill(NO_STEP, S_LANE_CONTACT, S_LANE_CONTACT + 128);
  words.fill(NO_STEP, S_FOOD_FIRST, S_FOOD_FIRST + MAX_FOOD);
  cpu.food.forEach((f, idx) => {
    // Bites and attractant come from the food's cells on the 1/8 grid (sim.ts flushUploads). An oat 12 cells
    // wide covers about 7 of them at 1024 but 1 to 4 at 512, so the bite and emission rate would swing with
    // where the oat falls on the coarse grid: quality (which scales both) carries the area ratio instead.
    const q0 = rasterArea(f.x, f.y, f.r, src.size) / (Math.PI * (f.r / 8) ** 2);
    f.x *= r; f.y *= r; f.r *= r;
    const q1 = rasterArea(f.x, f.y, f.r, dst.size) / (Math.PI * (f.r / 8) ** 2);
    f.quality = f.quality * (q0 / q1);
    f.bitesSeen = 0; f.recentBites = 0;
    f.firstBite = stepOf(f.firstBite);
    const fb = f.firstBiteStep ?? -1;
    f.firstBiteStep = stepOf(fb);
    if (fb >= 0) words[S_FOOD_FIRST + idx] = stepOf(fb) + 1;
  });
  cpu.stepIndex = dstStep;
  cpu.frontWindowSteps = (cpu.frontWindowSteps as number) * ts;
  cpu.alivePerSlot = aps;
  cpu.aliveTotal = n;
  for (const k of ['lastLabelingStep', 'lastUpdateStep', 'lastLabelStep'] as const) cpu[k] = stepOf(cpu[k] as number);
  cpu.solverStamp = 0;
  cpu.needsLabel = true;
  cpu.lastBridgePaint = -Infinity;
  cpu.pendingInitialBudget = (cpu.pendingInitialBudget as number) * m;
  for (const k of ['prevRepel', 'prevLight', 'prevMove', 'prevSteps'] as const) (cpu[k] as Uint32Array).fill(0);
  const coarseMirror = (name: 'humidity' | 'temperature') => {
    const sw = src.fields.get(name).w; const dw = dst.fields.get(name).w;
    const out = new Float32Array(dw * dw);
    resampleGrid(cpu[name] as Float32Array, sw, out, dw, 'mean');
    cpu[name] = out;
  };
  coarseMirror('humidity'); coarseMirror('temperature');
  const lw0 = src.size / 8; const lw1 = dst.size / 8;
  const regrid = <T extends Uint8Array | Int32Array>(g: T | null, make: (n: number) => T): T | null => {
    if (!g || g.length !== lw0 * lw0) return null;
    const out = make(lw1 * lw1);
    resampleGrid(g, lw0, out, lw1, r < 1 ? 'max' : 'nearest');
    return out;
  };
  cpu.lastSlotGrid = regrid(cpu.lastSlotGrid as Uint8Array | null, (k) => new Uint8Array(k));
  cpu.tracker.prevGrid = regrid(cpu.tracker.prevGrid, (k) => new Int32Array(k));
  for (const c of cpu.tracker.byId.values()) {
    c.cells = c.cells! * m; c.alive = Math.round(c.alive! * m); c.massBudget = c.massBudget! * m;
    c.cx = (c.cx! + 0.5) * r - 0.5; c.cy = (c.cy! + 0.5) * r - 0.5;
  }
  for (const s of (cpu.laneSessions as { start: number; contact: number; bite: number }[])) { s.start = stepOf(s.start); s.contact = stepOf(s.contact); s.bite = stepOf(s.bite); }
  for (const p of (cpu.pulseLog as { start: number; end: number }[])) { p.start = stepOf(p.start); p.end = stepOf(p.end); }
  for (const b of (cpu.bridges as { x0: number; y0: number; x1: number; y1: number; hw: number }[])) { b.x0 *= r; b.y0 *= r; b.x1 *= r; b.y1 *= r; b.hw *= r; }
  for (const s of (cpu.fuseStrips as { capsule: number[]; until: number }[])) { s.capsule = s.capsule.map((v) => v * r); s.until = stepOf(s.until); }
  cpu.params = opts.dstParams.map((p) => ({ ...p }));

  // ---- write ----
  const tableBytes = dstBase['gpu.table']!.byteLength;
  const entries: Record<string, Uint8Array> = {
    'gpu.fieldsF32': outF, 'gpu.fieldsU32': outU,
    'gpu.agentPos': new Uint8Array(dPos.buffer), 'gpu.agentHeading': new Uint8Array(dHd.buffer), 'gpu.agentState': new Uint8Array(dSt.buffer),
    'gpu.agentCounters': new Uint8Array(counters.buffer), 'gpu.agentFree': new Uint8Array(free.buffer),
    'gpu.agentBirths': new Uint8Array(dstBase['gpu.agentBirths']!.byteLength),
    'gpu.simState': new Uint8Array(words.buffer), 'gpu.table': new Uint8Array(tableBytes), 'gpu.food': new Uint8Array(dstBase['gpu.food']!.byteLength),
  };
  await restoreGpu(device, entries, dst.persistBuffers());
  dst.restoreCpu(cpu, assignState);
  dst.syncTable();
  return { srcEntries, agents: n };
}
