// PhysarumSim: the living plasmodium. GPU step pipeline plus CPU-side slow
// dynamics (mass budget, oscillator phase, sclerotium state machine, colony
// labeling). See docs/M1_DESIGN.md.
import { FieldSet, type FieldSpec } from '../../core/fields/fieldset.ts';
import { FieldOps, type FieldPainter } from '../../core/fields/ops.ts';
import { AgentBuffers, type AgentSeed } from '../../core/agents/agents.ts';
import { makeLaneLayout, laneCount, laneDish, laneAt, dishToField, type LaneLayout } from '../../core/lanes/lanes.ts';
import type { TimestampProfiler } from '../../core/gpu/timestamps.ts';
import { defaultParams, packParams, PARAM_COUNT, type Params } from './params.ts';
import {
  AGENT_PASS_WGSL, AUX_WGSL, EMIT_WGSL, TICK_WGSL, CUT_WGSL, EXPORT_WGSL, VIEW_WGSL, THICK_DOWN_WGSL,
  FX, S_ALIVE, S_FOOD, S_WORDS, MAX_FOOD, OCC_OFFSET_WORDS,
} from './kernels.ts';
import { labelComponents, ColonyTracker, packColonyTable, ColonyState, type ColonyRecord, type LabelResult, type ColonyUpdateResult } from './colonies/index.ts';

export const PHYSARUM_FIELDS: readonly FieldSpec[] = [
  { name: 'trail', div: 1 },
  { name: 'density', div: 1 },
  { name: 'colonized', div: 1 },
  { name: 'barrier', div: 1 },
  { name: 'chemo', div: 4 },
  { name: 'repel', div: 2 },
  { name: 'light', div: 2 },
  { name: 'slime', div: 2 },
  { name: 'guidance', div: 2 },
  { name: 'humidity', div: 16 },
  { name: 'temperature', div: 16 },
  { name: 'dep', div: 1, kind: 'u32' },
  { name: 'count', div: 1, kind: 'u32' },
  { name: 'colonyGrid', div: 8, kind: 'u32' },
  { name: 'foodGrid', div: 8, kind: 'u32' },
  // Vein guide (guideSource 1): per-cell flow, and the flow accumulators ping-ponged on step parity.
  { name: 'flux', div: 2 },
  { name: 'accA', div: 2, kind: 'u32' },
  { name: 'accB', div: 2, kind: 'u32' },
  // Consolidation (guideSource 2): the Tero solver's conductivity rasterized by consolidate.ts (0..1), with a
  // smooth falloff (guidance), and the same values stamped flat across each tube (the solverKill verdict).
  { name: 'solver', div: 2 },
  { name: 'solverKeep', div: 2 },
];

export interface FoodObject {
  id: number;
  /** Center and radius in field cells. */
  x: number; y: number; r: number;
  P: number; C: number;
  P0: number; C0: number;
  /** Cumulative bites seen at the last update. */
  bitesSeen: number;
  /** Lane (dish) the food lies in. */
  lane: number;
  /** Step of the CPU update that first saw a bite (-1: never touched). */
  firstBite: number;
  /** Nutrient balancing preference b (-1..1, 0 = neutral; see foodBalance). */
  bal: number;
}

/** Cumulative nutrient intake of one lane (every colony in it), with the step of the update that recorded it. */
export interface LaneIntake { P: number; C: number }

/**
 * Nutrient balancing (Dussutour et al. 2010): the preference b of a food with protein fraction `r` for a colony
 * whose cumulative intake is (P, C). The intake protein fraction x carries `prior` units at the target ratio, so
 * the first bites do not swing it; b = clamp(gain * (t - x) * (r - x), -1, 1) is positive when eating the food
 * moves x toward the target fraction t = target / (1 + target), negative when it moves x away, 0 at the target.
 */
export function foodBalance(P: number, C: number, r: number, target: number, gain: number, prior: number): number {
  const t = target / (1 + target);
  const tot = P + C + prior;
  if (!(tot > 0)) return 0;
  const x = (P + prior * t) / tot;
  return Math.max(-1, Math.min(1, gain * (t - x) * (r - x)));
}

export interface PhysarumOptions {
  size: number;
  capacity: number;
  lanes?: number; // lanes per side
  seed?: number;
  params?: Partial<Params>;
  /** Mean humidity everywhere at start (0..1). */
  humidity?: number;
  /** Density threshold for colony labeling (mean agents per cell at 1/8 resolution). */
  labelThreshold?: number;
}

export interface Inoculum { x: number; y: number; radius: number; agents: number; lane?: number }

const LAYOUT_BYTES = 144;
/** Food changes its preference b by at least this much before the food buffer is re-uploaded. */
const BAL_EPS = 0.02;

/** A thickness readback: the export's R channel (visible thickness, 0..1), block-reduced to w squared. */
export interface ThicknessGrid { grid: Float32Array; w: number; step: number }

export class PhysarumSim {
  readonly size: number;
  readonly layout: LaneLayout;
  readonly fields: FieldSet;
  readonly ops: FieldOps;
  readonly agents: AgentBuffers;
  readonly thickness: GPUTexture;
  readonly params: Params[];
  readonly food: FoodObject[] = [];
  readonly tracker = new ColonyTracker();
  /** Steps over which a newly colonized cell fades from front (1) to settled (0) in the export. */
  frontWindowSteps = 600;
  private readonly exportWords = new Uint32Array(1);
  private readonly exportF32 = new Float32Array(1);
  /** Steps encoded so far (matches the GPU step counter). */
  stepIndex = 0;
  /** Simulated seconds elapsed. */
  get simSeconds(): number { return this.stepIndex * (this.params[0]?.secondsPerStep ?? 2); }
  labelThreshold: number;
  /** Agents alive per colony slot at the last update. */
  alivePerSlot = new Uint32Array(64);
  aliveTotal = 0;
  /** The most recent colony labeling result (colonies, slot grid, split and merge events), or null before the first. */
  lastLabeling: ColonyUpdateResult | null = null;
  /** Step index at which `lastLabeling` was produced. */
  lastLabelingStep = -1;
  birthsFailed = 0;
  /** Humidity CPU mirror (coarse grid), uploaded when changed. */
  readonly humidity: Float32Array;
  /** Cumulative nutrient intake per lane (all colonies of the lane), for detectors and the results screen. */
  readonly laneIntake: LaneIntake[];

  private readonly device: GPUDevice;
  private readonly seed: number;
  private readonly layoutBuf: GPUBuffer;
  private readonly prmBuf: GPUBuffer;
  private readonly simState: GPUBuffer;
  private readonly tableBuf: GPUBuffer;
  private readonly foodBuf: GPUBuffer;
  private readonly cutBuf: GPUBuffer;
  private readonly cutRBuf: GPUBuffer;
  private readonly staging: GPUBuffer;
  private readonly labelDown: { buffer: GPUBuffer; w: number; bytes: number; encode(enc: GPUCommandEncoder): void };
  private readonly labelStaging: GPUBuffer;
  private readonly pipes: Record<'agent' | 'aux' | 'emit' | 'tick' | 'cut' | 'exp' | 'view', GPUComputePipeline>;
  private readonly bgs: Record<'agent' | 'aux' | 'emit' | 'tick' | 'cut' | 'exp', GPUBindGroup>;
  private readonly trailDiffuser: ReturnType<FieldOps['diffuser']>;
  private readonly chemoDiffuser: ReturnType<FieldOps['diffuser']>;
  private readonly densityFilter: ReturnType<FieldOps['boxFilter']>;
  private readonly foodGrid: Uint32Array;
  private lastUpdateStep = 0;
  private humidityDirty = true;
  private foodDirty = true;
  private needsLabel = true;
  private lastLabelStep = -1;
  private updating = false;
  private nextFoodId = 1;
  private viewTex: GPUTexture | null = null;
  /** Step index of the readback the uploaded solver field came from (0 = none yet; gates guideSource 2). */
  private solverStamp = 0;
  /** Thickness reductions by block size and pooling (each keeps its buffer, so readbacks of different sizes coexist). */
  private readonly thickDowns = new Map<string, { k: number; useMax: boolean; w: number; buf: GPUBuffer; staging: GPUBuffer; ubuf: GPUBuffer; bg: GPUBindGroup }>();
  private thickPipe: GPUComputePipeline | null = null;
  private readonly viewUniforms: GPUBuffer[] = [];

  constructor(device: GPUDevice, opts: PhysarumOptions) {
    this.device = device;
    this.size = opts.size;
    this.seed = opts.seed ?? 1;
    this.layout = makeLaneLayout(opts.size, opts.lanes ?? 1);
    this.labelThreshold = opts.labelThreshold ?? 0.025;
    const base = { ...defaultParams(), ...(opts.params ?? {}) } as Params;
    this.params = Array.from({ length: laneCount(this.layout) }, () => ({ ...base }));
    this.laneIntake = Array.from({ length: laneCount(this.layout) }, () => ({ P: 0, C: 0 }));
    this.fields = new FieldSet(device, this.size, PHYSARUM_FIELDS);
    this.ops = new FieldOps(device, this.fields);
    this.agents = new AgentBuffers(device, opts.capacity);
    const hum = this.fields.get('humidity');
    this.humidity = new Float32Array(hum.w * hum.h).fill(opts.humidity ?? 0.8);
    this.fields.fill('temperature', 0.5);
    this.foodGrid = new Uint32Array(this.fields.get('foodGrid').w ** 2);

    const U = GPUBufferUsage;
    this.layoutBuf = device.createBuffer({ label: 'phys.layout', size: LAYOUT_BYTES, usage: U.UNIFORM | U.COPY_DST });
    this.prmBuf = device.createBuffer({ label: 'phys.params', size: Math.max(16, this.params.length * PARAM_COUNT * 4), usage: U.STORAGE | U.COPY_DST });
    this.simState = device.createBuffer({ label: 'phys.state', size: S_WORDS * 4, usage: U.STORAGE | U.COPY_DST | U.COPY_SRC });
    // Colony table (64 x 16 f32) followed by last step's per-cell occupancy (u32, N^2) for the exclusion test.
    // Then one f32 per food object: its nutrient balancing preference b (agents read it when sensing a food disk).
    this.tableBuf = device.createBuffer({ label: 'phys.colonies+occ+bal', size: (this.foodBalOffset + MAX_FOOD) * 4, usage: U.STORAGE | U.COPY_DST });
    this.foodBuf = device.createBuffer({ label: 'phys.food', size: MAX_FOOD * 16, usage: U.STORAGE | U.COPY_DST });
    this.cutBuf = device.createBuffer({ size: 16, usage: U.UNIFORM | U.COPY_DST });
    this.cutRBuf = device.createBuffer({ size: 16, usage: U.UNIFORM | U.COPY_DST });
    this.staging = device.createBuffer({ size: S_WORDS * 4 + 32, usage: U.MAP_READ | U.COPY_DST });
    this.labelDown = this.ops.downsampler('density', 8, 'mean');
    this.labelStaging = device.createBuffer({ size: this.labelDown.bytes, usage: U.MAP_READ | U.COPY_DST });

    this.thickness = device.createTexture({
      label: 'thickness', size: [this.size, this.size], format: 'rgba16float',
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC,
    });

    const mk = (code: string, label: string) => device.createComputePipeline({
      label, layout: 'auto', compute: { module: device.createShaderModule({ label, code }), entryPoint: 'main' },
    });
    this.pipes = {
      agent: mk(AGENT_PASS_WGSL, 'phys-agents'), aux: mk(AUX_WGSL, 'phys-aux'), emit: mk(EMIT_WGSL, 'phys-emit'),
      tick: mk(TICK_WGSL, 'phys-tick'), cut: mk(CUT_WGSL, 'phys-cut'), exp: mk(EXPORT_WGSL, 'phys-export'), view: mk(VIEW_WGSL, 'phys-view'),
    };
    const a = this.agents;
    const F = { buffer: this.fields.arenaF32 };
    const Ua = { buffer: this.fields.arenaU32 };
    const ent = (pipe: GPUComputePipeline, res: GPUBindingResource[]) => device.createBindGroup({
      layout: pipe.getBindGroupLayout(0), entries: res.map((resource, binding) => ({ binding, resource })),
    });
    this.bgs = {
      agent: ent(this.pipes.agent, [
        { buffer: this.layoutBuf }, { buffer: this.prmBuf }, { buffer: a.pos }, { buffer: a.heading }, { buffer: a.state },
        { buffer: a.counters }, { buffer: a.freeList }, { buffer: a.births }, F, Ua, { buffer: this.simState }, { buffer: this.tableBuf },
      ]),
      aux: ent(this.pipes.aux, [{ buffer: this.layoutBuf }, { buffer: this.prmBuf }, F, Ua, { buffer: this.simState }]),
      emit: ent(this.pipes.emit, [{ buffer: this.layoutBuf }, { buffer: this.prmBuf }, F, Ua, { buffer: this.foodBuf }]),
      tick: ent(this.pipes.tick, [{ buffer: this.simState }]),
      cut: ent(this.pipes.cut, [
        { buffer: this.layoutBuf }, { buffer: this.cutBuf }, { buffer: this.cutRBuf }, { buffer: a.pos }, { buffer: a.state },
        { buffer: a.counters }, { buffer: a.freeList },
      ]),
      exp: ent(this.pipes.exp, [{ buffer: this.layoutBuf }, F, this.thickness.createView(), { buffer: this.prmBuf }]),
    };
    const barrier = this.fields.get('barrier');
    const p0 = this.params[0]!;
    this.trailDiffuser = this.ops.diffuser('trail', {
      rate: p0.trailDiffuse, decay: p0.trailDecay, barrier, deposit: this.fields.get('dep'), depositScale: 1 / FX, floor: 1e-4,
    });
    this.chemoDiffuser = this.ops.diffuser('chemo', { rate: p0.chemoDiffuse, decay: p0.chemoDecay, barrier, floor: 1e-5 });
    this.densityFilter = this.ops.boxFilter('count', 'density', p0.growthRadius);
    this.writeLayout();
    this.writeParams();
    this.paintDishRims();
    this.uploadTable([]);
  }

  // ---------- setup ----------

  private writeLayout(stamp = -1): void {
    const b = new ArrayBuffer(LAYOUT_BYTES);
    const u = new Uint32Array(b); const f = new Float32Array(b);
    const o = (n: string) => this.fields.get(n).offset;
    u[0] = this.size; u[1] = this.layout.side; u[2] = this.agents.capacity; u[3] = this.agents.maxBirthsPerStep;
    f[4] = this.layout.tile; f[5] = this.layout.radiusFrac; f[6] = FX; u[7] = this.seed;
    u[8] = o('trail'); u[9] = o('density'); u[10] = o('chemo'); u[11] = o('repel');
    u[12] = o('light'); u[13] = o('slime'); u[14] = o('guidance'); u[15] = o('barrier');
    u[16] = o('humidity'); u[17] = o('temperature'); u[18] = o('colonized');
    u[20] = o('dep'); u[21] = o('count'); u[22] = o('colonyGrid'); u[23] = o('foodGrid');
    u[28] = o('flux'); u[29] = o('accA'); u[30] = o('accB'); u[31] = o('solver');
    f[32] = this.solverStamp; u[33] = o('solverKeep'); u[34] = this.foodBalOffset;
    const p0 = this.params[0]!;
    f[24] = stamp; f[25] = 1.5 / Math.max(1, p0.cellCap); f[26] = 0.05; f[27] = p0.trailDecay / Math.max(1e-6, p0.deposit * 0.6);
    this.device.queue.writeBuffer(this.layoutBuf, 0, b);
  }

  /** Uploads parameters (call after editing `params`). */
  writeParams(): void {
    const out = new Float32Array(this.params.length * PARAM_COUNT);
    this.params.forEach((p, i) => packParams(p, out, i * PARAM_COUNT));
    this.device.queue.writeBuffer(this.prmBuf, 0, out);
    this.writeLayout(); // thickness scale follows cellCap
    const p0 = this.params[0]!;
    this.trailDiffuser?.set({ rate: p0.trailDiffuse, decay: p0.trailDecay });
    this.chemoDiffuser?.set({ rate: p0.chemoDiffuse, decay: p0.chemoDecay });
    this.densityFilter?.setRadius(Math.round(p0.growthRadius));
  }

  /** The plastic outside each lane's dish is barrier. */
  private paintDishRims(): void {
    const bw = this.fields.get('barrier').w;
    const bar = new Float32Array(bw * bw);
    for (let lane = 0; lane < laneCount(this.layout); lane++) {
      const d = laneDish(this.layout, lane);
      const t = this.layout.tile;
      const tx = (lane % this.layout.side) * t; const ty = Math.floor(lane / this.layout.side) * t;
      for (let y = Math.floor(ty); y < Math.floor(ty + t); y++) {
        for (let x = Math.floor(tx); x < Math.floor(tx + t); x++) {
          if (Math.hypot(x + 0.5 - d.cx, y + 0.5 - d.cy) > d.r) bar[y * bw + x] = 1;
        }
      }
    }
    this.fields.upload('barrier', bar);
  }

  /** Seeds a disc of agents (positions in dish units of a lane). Replaces nothing; appends via a CPU rebuild of the population. */
  seedInoculum(list: readonly Inoculum[]): void {
    const seeds: AgentSeed[] = [];
    let s = (this.seed * 2654435761) >>> 0;
    const rnd = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
    for (const ino of list) {
      const lane = ino.lane ?? 0;
      const t = this.layout.tile;
      const ox = (lane % this.layout.side) * t; const oy = Math.floor(lane / this.layout.side) * t;
      for (let k = 0; k < ino.agents; k++) {
        const r = ino.radius * t * Math.sqrt(rnd());
        const a = rnd() * Math.PI * 2;
        seeds.push({ x: ox + ino.x * t + r * Math.cos(a), y: oy + ino.y * t + r * Math.sin(a), heading: rnd() * Math.PI * 2, state: (lane & 127) << 1 });
      }
    }
    this.agents.reset(seeds);
    this.aliveTotal = seeds.length;
    this.tracker.reset();
    this.needsLabel = true;
    // Initial budget: the inoculum's own mass plus a little reserve, assigned at the first labeling.
    this.pendingInitialBudget = seeds.length * Math.max(1, this.params[0]!.seedReserve);
    // Until the first labeling, every agent reads row 0: give it the inoculum's budget so nothing starves at birth.
    const t = new Float32Array(64 * 16);
    t[0] = this.pendingInitialBudget; t[4] = this.params[0]!.oscPeriod; t[7] = ColonyState.ACTIVE; t[14] = 0;
    this.device.queue.writeBuffer(this.tableBuf, 0, t);
  }
  private pendingInitialBudget = 0;
  /** Preferences b last uploaded, per food index. */
  private readonly balSent = new Float32Array(MAX_FOOD);

  /** Adds an oat or other food (dish units of a lane). Returns its id. */
  addFood(x: number, y: number, radius: number, P: number, C: number, lane = 0): number {
    if (this.food.length >= MAX_FOOD) throw new Error('addFood: too many food objects');
    const t = this.layout.tile;
    const ox = (lane % this.layout.side) * t; const oy = Math.floor(lane / this.layout.side) * t;
    const f: FoodObject = { id: this.nextFoodId++, x: ox + x * t, y: oy + y * t, r: radius * t, P, C, P0: P, C0: C, bitesSeen: 0, lane, firstBite: -1, bal: 0 };
    this.food.push(f);
    this.foodDirty = true;
    return f.id;
  }

  /** Word offset of the per-food balance preferences inside the colony table buffer. */
  get foodBalOffset(): number { return OCC_OFFSET_WORDS + this.size * this.size; }

  /** Paints a field (painter positions in whole-field units, 0..1 across the field; with one lane that is the dish). */
  paint(p: FieldPainter): void {
    if (p.channel === 'humidity') { this.paintHumidity(p); return; }
    this.ops.paint(p);
  }

  /** Paints a field with positions in dish units of one lane (0..1 across that lane's tile). */
  paintLane(lane: number, p: FieldPainter): void {
    this.paint(laneToField(this.layout, lane, p));
  }

  /** Overrides parameters of one lane (GPU ones and the perLane CPU ones; other CPU dynamics read lane 0). Uploads them. */
  setLaneParams(lane: number, patch: Partial<Params>): void {
    const p = this.params[lane];
    if (!p) throw new Error(`setLaneParams: no lane ${lane}`);
    Object.assign(p, patch);
    this.writeParams();
  }

  private paintHumidity(p: FieldPainter): void {
    const w = this.fields.get('humidity').w;
    for (let y = 0; y < w; y++) {
      for (let x = 0; x < w; x++) {
        const u = (x + 0.5) / w; const v = (y + 0.5) / w;
        let inside: boolean;
        const sh = p.shape;
        if ('circle' in sh) inside = Math.hypot(u - sh.circle[0], v - sh.circle[1]) <= sh.circle[2];
        else if ('capsule' in sh) {
          const [x0, y0, x1, y1, r] = sh.capsule;
          const bx = x1 - x0; const by = y1 - y0;
          const t = Math.max(0, Math.min(1, ((u - x0) * bx + (v - y0) * by) / Math.max(1e-9, bx * bx + by * by)));
          inside = Math.hypot(u - x0 - bx * t, v - y0 - by * t) <= r;
        } else inside = true;
        if (!inside) continue;
        const i = y * w + x;
        const old = this.humidity[i] ?? 0;
        this.humidity[i] = p.mode === 'set' ? p.value : p.mode === 'add' ? old + p.value : p.mode === 'max' ? Math.max(old, p.value) : old * p.value;
      }
    }
    this.humidityDirty = true;
  }

  /** Scalpel: kills agents and wipes trail inside a capsule (field units 0..1). */
  cut(x0: number, y0: number, x1: number, y1: number, r: number): void {
    const N = this.size;
    this.device.queue.writeBuffer(this.cutBuf, 0, new Float32Array([x0 * N, y0 * N, x1 * N, y1 * N]));
    this.device.queue.writeBuffer(this.cutRBuf, 0, new Float32Array([r * N, 0, 0, 0]));
    const enc = this.device.createCommandEncoder();
    const p = enc.beginComputePass({ label: 'phys-cut' });
    p.setPipeline(this.pipes.cut); p.setBindGroup(0, this.bgs.cut);
    p.dispatchWorkgroups(Math.ceil(this.agents.capacity / 256));
    p.end();
    this.device.queue.submit([enc.finish()]);
    for (const ch of ['trail', 'density', 'guidance']) this.ops.paint({ channel: ch, shape: { capsule: [x0, y0, x1, y1, r] }, value: 0, mode: 'set' });
    this.needsLabel = true;
  }

  // ---------- per step ----------

  private flushUploads(): void {
    if (this.humidityDirty) { this.fields.upload('humidity', this.humidity); this.humidityDirty = false; }
    if (this.foodDirty) {
      const fw = this.fields.get('foodGrid').w;
      this.foodGrid.fill(0);
      const data = new Float32Array(MAX_FOOD * 4);
      const bal = new Float32Array(MAX_FOOD);
      this.food.forEach((f, idx) => {
        const remain = (f.P + f.C) / Math.max(1e-9, f.P0 + f.C0);
        // Emission strength: remaining fraction times the nutrient balancing factor exp(nbEmit * b).
        const nb = Math.exp((this.params[f.lane] ?? this.params[0]!).nbEmit * f.bal);
        data.set([f.x, f.y, f.r, remain > 0 ? Math.max(0.05, remain) * nb : 0], idx * 4);
        bal[idx] = f.bal;
        this.balSent[idx] = f.bal;
        if (remain <= 0) return;
        const k = this.size / fw;
        const r = f.r / k;
        const cx = f.x / k; const cy = f.y / k;
        for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(fw - 1, Math.ceil(cy + r)); y++) {
          for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(fw - 1, Math.ceil(cx + r)); x++) {
            if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= Math.max(r, 0.75)) this.foodGrid[y * fw + x] = idx + 1;
          }
        }
      });
      this.device.queue.writeBuffer(this.foodBuf, 0, data);
      this.device.queue.writeBuffer(this.tableBuf, this.foodBalOffset * 4, bal);
      this.fields.upload('foodGrid', this.foodGrid);
      this.foodDirty = false;
    }
  }

  /** Encodes `n` steps. */
  encodeSteps(enc: GPUCommandEncoder, n: number, prof?: TimestampProfiler): void {
    this.flushUploads();
    const capWG = Math.ceil(this.agents.capacity / 256);
    const half = this.size / 2;
    const quarter = this.size / 4;
    const p0 = this.params[0]!;
    const chemoEvery = Math.max(1, Math.round(p0.chemoEvery));
    for (let s = 0; s < n; s++) {
      const last = s === n - 1;
      const parity = this.stepIndex & 1;
      const cnt = this.fields.get('count');
      enc.copyBufferToBuffer(cnt.buffer, cnt.byteOffset, this.tableBuf, OCC_OFFSET_WORDS * 4, cnt.bytes);
      this.fields.clear(enc, 'count');
      enc.clearBuffer(this.simState, (S_ALIVE + parity * 64) * 4, 64 * 4);
      const pa = enc.beginComputePass({ label: 'phys-agents', timestampWrites: last ? prof?.writes('agents') : undefined });
      pa.setPipeline(this.pipes.agent); pa.setBindGroup(0, this.bgs.agent); pa.dispatchWorkgroups(capWG);
      pa.end();
      this.agents.encodeBirths(enc, last ? prof?.writes('births') : undefined);
      this.trailDiffuser.encode(enc);
      this.fields.clear(enc, 'dep');
      this.densityFilter.encode(enc);
      const px = enc.beginComputePass({ label: 'phys-aux', timestampWrites: last ? prof?.writes('aux') : undefined });
      px.setPipeline(this.pipes.aux); px.setBindGroup(0, this.bgs.aux); px.dispatchWorkgroups(Math.ceil(half / 16), Math.ceil(half / 16));
      if (this.stepIndex % chemoEvery === 0) {
        px.setPipeline(this.pipes.emit); px.setBindGroup(0, this.bgs.emit); px.dispatchWorkgroups(Math.ceil(quarter / 16), Math.ceil(quarter / 16));
      }
      px.setPipeline(this.pipes.tick); px.setBindGroup(0, this.bgs.tick); px.dispatchWorkgroups(1);
      px.end();
      if (this.stepIndex % chemoEvery === 0) this.chemoDiffuser.encode(enc);
      this.stepIndex++;
    }
  }

  /** Encodes the thickness export (once per rendered frame). */
  encodeExport(enc: GPUCommandEncoder, prof?: TimestampProfiler): void {
    // nowStep (word 19) and the front window in steps (word 24) for the front-ness channel.
    this.exportWords[0] = this.stepIndex;
    this.device.queue.writeBuffer(this.layoutBuf, 19 * 4, this.exportWords, 0, 1);
    this.exportF32[0] = this.frontWindowSteps;
    this.device.queue.writeBuffer(this.layoutBuf, 24 * 4, this.exportF32, 0, 1);
    const p = enc.beginComputePass({ label: 'phys-export', timestampWrites: prof?.writes('export') });
    p.setPipeline(this.pipes.exp); p.setBindGroup(0, this.bgs.exp);
    p.dispatchWorkgroups(Math.ceil(this.size / 16), Math.ceil(this.size / 16));
    p.end();
  }

  /** Debug false-color view of one channel into a texture of `outW` squared (scale multiplies values). */
  encodeView(enc: GPUCommandEncoder, channel: string, scale: number, log: boolean, outW = 1024): GPUTexture {
    if (!this.viewTex || this.viewTex.width !== outW) {
      this.viewTex?.destroy();
      this.viewTex = this.device.createTexture({ label: 'phys-view', size: [outW, outW], format: 'rgba16float', usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING });
    }
    const f = this.fields.get(channel);
    // One uniform buffer per call, destroyed lazily: destroying it before the caller submits is a validation error.
    this.viewUniforms.push(this.device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }));
    while (this.viewUniforms.length > 4) this.viewUniforms.shift()?.destroy();
    const ub = this.viewUniforms[this.viewUniforms.length - 1]!;
    const b = new ArrayBuffer(32); const u = new Uint32Array(b); const fl = new Float32Array(b);
    u[0] = f.offset; u[1] = f.w; u[2] = f.kind === 'u32' ? 1 : 0; u[3] = log ? 1 : 0; fl[4] = scale; u[5] = outW;
    this.device.queue.writeBuffer(ub, 0, b);
    const bg = this.device.createBindGroup({
      layout: this.pipes.view.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: ub } }, { binding: 1, resource: { buffer: this.fields.arenaF32 } },
        { binding: 2, resource: { buffer: this.fields.arenaU32 } }, { binding: 3, resource: this.viewTex.createView() },
      ],
    });
    const p = enc.beginComputePass({ label: 'phys-view' });
    p.setPipeline(this.pipes.view); p.setBindGroup(0, bg); p.dispatchWorkgroups(Math.ceil(outW / 16), Math.ceil(outW / 16));
    p.end();
    return this.viewTex;
  }

  // ---------- thickness readback and consolidation hook ----------

  /**
   * Encodes the thickness export and a k x k block reduction of its R channel (the thickness the player
   * sees) into a buffer of (N / k) squared floats. Returns that buffer (reused across calls with the same k).
   */
  encodeThicknessDown(enc: GPUCommandEncoder, k: number, useMax = false): { buffer: GPUBuffer; w: number; bytes: number } {
    const kk = Math.max(1, Math.round(k));
    const w = Math.floor(this.size / kk);
    const key = `${kk}/${useMax ? 'max' : 'mean'}`;
    let td = this.thickDowns.get(key);
    if (!td) {
      this.thickPipe ??= this.device.createComputePipeline({
        label: 'phys-thick-down', layout: 'auto',
        compute: { module: this.device.createShaderModule({ label: 'phys-thick-down', code: THICK_DOWN_WGSL }), entryPoint: 'main' },
      });
      const bytes = w * w * 4;
      const buf = this.device.createBuffer({ label: 'phys.thickDown', size: bytes, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
      const staging = this.device.createBuffer({ label: 'phys.thickDown.staging', size: bytes, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
      const ubuf = this.device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      this.device.queue.writeBuffer(ubuf, 0, new Uint32Array([kk, w, useMax ? 1 : 0, 0]));
      const bg = this.device.createBindGroup({
        layout: this.thickPipe.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: { buffer: ubuf } }, { binding: 1, resource: this.thickness.createView() }, { binding: 2, resource: { buffer: buf } }],
      });
      td = { k: kk, useMax, w, buf, staging, ubuf, bg };
      this.thickDowns.set(key, td);
    }
    this.encodeExport(enc);
    const p = enc.beginComputePass({ label: 'phys-thick-down' });
    p.setPipeline(this.thickPipe!); p.setBindGroup(0, td.bg);
    p.dispatchWorkgroups(Math.ceil(w / 16), Math.ceil(w / 16));
    p.end();
    return { buffer: td.buf, w, bytes: w * w * 4 };
  }

  /** Reads the visible thickness back to the CPU (k x k block mean of the export's R channel). Await with the GPU free. */
  async readThickness(k: number, useMax = false): Promise<ThicknessGrid> {
    const enc = this.device.createCommandEncoder({ label: 'phys-thick-read' });
    const d = this.encodeThicknessDown(enc, k, useMax);
    const td = this.thickDowns.get(`${Math.max(1, Math.round(k))}/${useMax ? 'max' : 'mean'}`)!;
    enc.copyBufferToBuffer(d.buffer, 0, td.staging, 0, d.bytes);
    const step = this.stepIndex;
    this.device.queue.submit([enc.finish()]);
    await td.staging.mapAsync(GPUMapMode.READ);
    const grid = new Float32Array(td.staging.getMappedRange().slice(0));
    td.staging.unmap();
    return { grid, w: d.w, step };
  }

  /**
   * Uploads the consolidation solver's conductivity (half-res grid, N/2 squared, 0..1) into the solver
   * channel (guidance) and `keep` (flat per tube, the solverKill verdict; defaults to the same grid) into
   * solverKeep. `stamp` is the step of the thickness readback they were computed from: only agar
   * colonized before it is thinned by solverKill. Takes effect with guideSource 2.
   */
  uploadSolverField(grid: Float32Array, stamp: number, keep: Float32Array = grid): void {
    const f = this.fields.get('solver');
    if (grid.length !== f.w * f.h || keep.length !== f.w * f.h) throw new Error(`uploadSolverField: expected ${f.w * f.h} values, got ${grid.length} and ${keep.length}`);
    this.fields.upload('solver', grid);
    this.fields.upload('solverKeep', keep);
    this.solverStamp = Math.max(1, stamp);
    this.writeLayout();
  }

  private readonly chanDowns = new Map<string, { d: ReturnType<FieldOps['downsampler']>; staging: GPUBuffer }>();

  /** Reads a channel back max-pooled to w squared (w must divide the channel's width). Await with the GPU free. */
  async readChannelMax(name: string, w: number): Promise<Float32Array> {
    const f = this.fields.get(name);
    const k = Math.max(1, Math.round(f.w / w));
    const key = `${name}/${k}`;
    let c = this.chanDowns.get(key);
    if (!c) {
      const d = this.ops.downsampler(name, k, 'max');
      c = { d, staging: this.device.createBuffer({ size: d.bytes, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }) };
      this.chanDowns.set(key, c);
    }
    const enc = this.device.createCommandEncoder();
    c.d.encode(enc);
    enc.copyBufferToBuffer(c.d.buffer, 0, c.staging, 0, c.d.bytes);
    this.device.queue.submit([enc.finish()]);
    await c.staging.mapAsync(GPUMapMode.READ);
    const out = new Float32Array(c.staging.getMappedRange().slice(0));
    c.staging.unmap();
    return out;
  }

  /** Step of the readback behind the current solver field (0 when none has been uploaded). */
  get solverFieldStep(): number { return this.solverStamp; }

  // ---------- CPU side ----------

  /**
   * Reads back counters, food bites and (when due) the labeling grid, then
   * advances budgets, the oscillator and the sclerotium state machine and
   * uploads the colony table. Safe to call when the GPU is idle (harness) or
   * every few frames in the game (re-entrancy guarded).
   */
  async update(opts: { labelEverySteps?: number } = {}): Promise<void> {
    if (this.updating) return;
    this.updating = true;
    try {
      const labelEvery = opts.labelEverySteps ?? 300;
      const doLabel = this.needsLabel || this.stepIndex - this.lastLabelStep >= labelEvery;
      const enc = this.device.createCommandEncoder();
      enc.copyBufferToBuffer(this.simState, 0, this.staging, 0, S_WORDS * 4);
      this.agents.encodeCounterCopy(enc, this.staging, S_WORDS * 4);
      if (doLabel) { this.labelDown.encode(enc); enc.copyBufferToBuffer(this.labelDown.buffer, 0, this.labelStaging, 0, this.labelDown.bytes); }
      this.device.queue.submit([enc.finish()]);
      const stepAtRead = this.stepIndex;
      await this.staging.mapAsync(GPUMapMode.READ);
      const words = new Uint32Array(this.staging.getMappedRange().slice(0));
      this.staging.unmap();
      let grid: Float32Array | null = null;
      if (doLabel) {
        await this.labelStaging.mapAsync(GPUMapMode.READ);
        grid = new Float32Array(this.labelStaging.getMappedRange().slice(0));
        this.labelStaging.unmap();
      }
      const lastBank = (stepAtRead - 1) & 1;
      for (let k = 0; k < 64; k++) this.alivePerSlot[k] = words[S_ALIVE + lastBank * 64 + k] ?? 0;
      this.aliveTotal = words[S_WORDS] ?? 0;
      this.birthsFailed = words[S_WORDS + 3] ?? 0;
      this.integrate(words, stepAtRead, grid);
    } finally {
      this.updating = false;
    }
  }

  private integrate(words: Uint32Array, stepAtRead: number, grid: Float32Array | null): void {
    const p = this.params[0]!;
    const dtSec = Math.max(0, stepAtRead - this.lastUpdateStep) * p.secondsPerStep;
    const dtH = dtSec / 3600;
    this.lastUpdateStep = stepAtRead;

    if (grid) {
      const w = this.labelDown.w;
      const lab = this.dropSpecks(labelComponents(grid, w, w, this.labelThreshold, { connectivity: 8, minCells: 4 }), grid, p.minColonyAgents);
      const res = this.tracker.update(lab.labels, lab.components, { alivePerSlot: this.alivePerSlot });
      this.lastLabeling = res;
      this.lastLabelingStep = stepAtRead;
      // Agents (estimated from the density grid) per slot, for colonies that appear without a parent.
      const k2 = (this.size / w) ** 2;
      const massBySlot = new Float64Array(64);
      for (let i = 0; i < res.slotGrid.length; i++) { const sl = res.slotGrid[i] ?? 0; if (sl) massBySlot[sl] = (massBySlot[sl] ?? 0) + (grid[i] ?? 0) * k2; }
      for (const c of res.colonies) {
        if (this.pendingInitialBudget > 0 && c.massBudget <= 0) c.massBudget = this.pendingInitialBudget * (c.cells / Math.max(1, lab.components.reduce((s, x) => s + x.cells, 0)));
        else if (c.massBudget <= 0) c.massBudget = massBySlot[c.slot] ?? 0; // genuinely new: its own mass, not 0
        if (c.oscPeriod <= 0) c.oscPeriod = p.oscPeriod;
      }
      // Keep the inoculum budget until a labeling finds colonies (an update before the first step sees an empty density field).
      if (res.colonies.length > 0) this.pendingInitialBudget = 0;
      const slotGrid = this.layout.side > 1 ? this.fillLaneSlots(res.slotGrid, w) : res.slotGrid;
      const slots = new Uint32Array(slotGrid.length);
      for (let i = 0; i < slots.length; i++) slots[i] = slotGrid[i] ?? 0;
      this.fields.upload('colonyGrid', slots);
      this.lastSlotGrid = slotGrid;
      this.needsLabel = false;
      this.lastLabelStep = stepAtRead;
    }
    const colonies = this.tracker.colonies;
    for (const c of colonies) c.alive = this.alivePerSlot[c.slot] ?? c.alive;

    // Food: bites since last update become nutrient, credited to the colony on top of the food.
    const labW = this.labelDown.w;
    let anyFoodChange = false;
    const intakeBySlot = new Float64Array(64);
    this.food.forEach((f, idx) => {
      const bites = words[S_FOOD + idx] ?? 0;
      const delta = bites - f.bitesSeen;
      f.bitesSeen = bites;
      if (delta > 0 && f.firstBite < 0) f.firstBite = stepAtRead;
      if (delta <= 0 || f.P + f.C <= 0) return;
      const want = delta * p.eatRate;
      const total = f.P + f.C;
      const take = Math.min(want, total);
      const fp = f.P / total;
      f.P = Math.max(0, f.P - take * fp);
      f.C = Math.max(0, f.C - take * (1 - fp));
      if (f.P + f.C < 1e-6) { f.P = 0; f.C = 0; anyFoodChange = true; }
      const gx = Math.min(labW - 1, Math.floor(f.x / 8)); const gy = Math.min(labW - 1, Math.floor(f.y / 8));
      let slot = this.slotAtLabel(gx, gy);
      if (slot === 0) slot = this.biggestSlot();
      intakeBySlot[slot] = (intakeBySlot[slot] ?? 0) + take;
      const col = colonies.find((c) => c.slot === slot);
      if (col) { col.intakeP += take * fp; col.intakeC += take * (1 - fp); }
      const li = this.laneIntake[f.lane];
      if (li) { li.P += take * fp; li.C += take * (1 - fp); }
    });
    if (this.updateFoodBalance()) this.foodDirty = true;
    if (anyFoodChange) this.foodDirty = true;
    else if (this.food.length > 0 && Math.floor(stepAtRead / 600) !== Math.floor((stepAtRead - dtSec / p.secondsPerStep) / 600)) this.foodDirty = true; // refresh emission strength now and then

    for (const c of colonies) {
      const intake = intakeBySlot[c.slot] ?? 0;
      c.massBudget += intake * p.massPerNutrient;
      c.massBudget = Math.max(0, c.massBudget * (1 - p.metabolicPerHour * dtH));
      c.starveSeconds = intake > 0 ? 0 : c.starveSeconds + dtSec;
      c.oscPhase = (c.oscPhase + (2 * Math.PI * dtSec) / Math.max(1, c.oscPeriod)) % (2 * Math.PI);
      const hum = this.humidityUnder(c);
      this.stepStateMachine(c, hum, dtH);
    }
    // No colonies yet but an inoculum waiting: keep the provisional row 0 budget written by seedInoculum.
    if (colonies.length > 0 || this.pendingInitialBudget <= 0) this.uploadTable(colonies);
  }

  private stepStateMachine(c: ColonyRecord, hum: number, dtH: number): void {
    const p = this.params[0]!;
    if (c.state === ColonyState.ACTIVE) {
      if (c.starveSeconds / 3600 >= p.starveHours && hum < p.dryHumidity) { c.state = ColonyState.DRYING; c.dryness = 0; }
    } else if (c.state === ColonyState.DRYING) {
      c.dryness += dtH / p.dryingHours;
      if (hum >= p.wetHumidity || c.starveSeconds === 0) { c.state = ColonyState.ACTIVE; c.dryness = 0; }
      else if (c.dryness >= 1) { c.state = ColonyState.SCLEROTIUM; c.dryness = 1; c.massBudget = Math.max(1, c.alive * p.scleroMassFraction); }
    } else if (c.state === ColonyState.SCLEROTIUM) {
      if (hum >= p.wetHumidity) { c.state = ColonyState.REVIVING; c.dryness = 1; c.massBudget = Math.max(c.massBudget, c.alive) * p.reviveBudget; c.starveSeconds = 0; }
    } else if (c.state === ColonyState.REVIVING) {
      c.dryness = Math.max(0, c.dryness - dtH / p.reviveHours);
      if (c.dryness <= 0) c.state = ColonyState.ACTIVE;
    }
  }

  private humidityUnder(c: ColonyRecord): number {
    const w = this.fields.get('humidity').w;
    const k = this.labelDown.w / w; // label cells per humidity cell
    const x = Math.min(w - 1, Math.max(0, Math.floor(c.cx / k)));
    const y = Math.min(w - 1, Math.max(0, Math.floor(c.cy / k)));
    // mean over a 3x3 neighborhood of the colony centroid
    let s = 0; let n = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx; const yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= w || yy >= w) continue;
      s += this.humidity[yy * w + xx] ?? 0; n++;
    }
    return n ? s / n : 0;
  }

  /**
   * Removes components holding fewer than `minAgents` agents (estimated from the density grid:
   * the grid is a block mean of a mean-preserving filter, so sum times block area is agents).
   * Their cells become unlabeled and those agents act as part of the largest colony (row 0),
   * so stray specks never become ghost colonies with no agents or budget.
   */
  private dropSpecks(lab: LabelResult, grid: Float32Array, minAgents: number): LabelResult {
    if (minAgents <= 0 || lab.count === 0) return lab;
    const k2 = (this.size / this.labelDown.w) ** 2;
    const mass = new Float64Array(lab.count + 1);
    for (let i = 0; i < lab.labels.length; i++) { const l = lab.labels[i] ?? 0; if (l) mass[l] = (mass[l] ?? 0) + (grid[i] ?? 0) * k2; }
    const remap = new Int32Array(lab.count + 1);
    const components: LabelResult['components'] = [];
    for (const c of lab.components) {
      if ((mass[c.id] ?? 0) < minAgents) continue;
      remap[c.id] = components.length + 1;
      components.push({ ...c, id: components.length + 1 });
    }
    if (components.length === lab.count) return lab;
    const labels = new Int32Array(lab.labels.length);
    for (let i = 0; i < labels.length; i++) labels[i] = remap[lab.labels[i] ?? 0] ?? 0;
    return { labels, count: components.length, components };
  }

  /**
   * Multi-lane runs: unlabeled label cells (fresh growth since the last labeling) take the slot of their lane's
   * largest colony instead of the field's largest, so a lane's front counts toward its own colony's alive count
   * and budget, and food in that lane credits that colony. Single-lane runs keep the slot grid as labeled.
   */
  private fillLaneSlots(grid: Uint8Array, w: number): Uint8Array {
    const nl = laneCount(this.layout);
    const k = this.size / w;
    const cells = new Map<number, number>(); // lane * 64 + slot -> cells
    const laneOfCell = new Uint16Array(w * w);
    for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) {
      const lane = laneAt(this.layout, (x + 0.5) * k, (y + 0.5) * k);
      const i = y * w + x;
      laneOfCell[i] = lane;
      const sl = grid[i] ?? 0;
      if (sl) cells.set(lane * 64 + sl, (cells.get(lane * 64 + sl) ?? 0) + 1);
    }
    const best = new Uint8Array(nl);
    const bestN = new Float64Array(nl);
    for (const [key, n] of cells) {
      const lane = Math.floor(key / 64);
      if (n > (bestN[lane] ?? 0)) { bestN[lane] = n; best[lane] = key % 64; }
    }
    const out = new Uint8Array(grid);
    for (let i = 0; i < out.length; i++) if (!out[i]) out[i] = best[laneOfCell[i] ?? 0] ?? 0;
    return out;
  }

  /**
   * Nutrient balancing (Dussutour et al. 2010): sets each food's preference b from the cumulative intake of the
   * organism in the food's lane (every colony of that dish). Labeling splits one connected plasmodium into pieces
   * at thin tubes; with per-piece intake, a lobe sitting on a carbohydrate food and the main body on a protein
   * food each rejected their own food and the dish starved, so the lane total stands for the organism. Returns
   * true when any preference moved by BAL_EPS or more since the last upload.
   */
  private updateFoodBalance(): boolean {
    let changed = false;
    this.food.forEach((f, idx) => {
      const p = this.params[f.lane] ?? this.params[0]!;
      const li = this.laneIntake[f.lane];
      let b = 0;
      if (p.nutrientBalance > 0.5 && f.P0 + f.C0 > 0 && li) b = foodBalance(li.P, li.C, f.P0 / (f.P0 + f.C0), p.targetPC, p.nbGain, p.nbPrior);
      f.bal = b;
      if (Math.abs(b - (this.balSent[idx] ?? 0)) >= BAL_EPS) changed = true;
    });
    return changed;
  }

  private lastSlotGrid: Uint8Array | null = null;
  private slotAtLabel(x: number, y: number): number {
    const g = this.lastSlotGrid;
    if (!g) return this.tracker.colonies[0]?.slot ?? 0;
    return g[y * this.labelDown.w + x] ?? 0;
  }

  private biggestSlot(): number {
    let big: ColonyRecord | undefined;
    for (const c of this.tracker.colonies) if (!big || c.cells > big.cells) big = c;
    return big?.slot ?? 0;
  }

  private uploadTable(colonies: readonly ColonyRecord[]): void {
    const t = packColonyTable(colonies as ColonyRecord[]);
    // Row 0 (unlabeled cells, e.g. fresh growth since the last labeling) behaves like the largest colony.
    let big: ColonyRecord | undefined;
    for (const c of colonies) if (!big || c.cells > big.cells) big = c;
    if (big) { for (let k = 0; k < 16; k++) t[k] = t[big.slot * 16 + k] ?? 0; t[14] = big.slot; }
    this.device.queue.writeBuffer(this.tableBuf, 0, t);
  }

  destroy(): void {
    for (const td of this.thickDowns.values()) { td.buf.destroy(); td.staging.destroy(); td.ubuf.destroy(); }
    for (const c of this.chanDowns.values()) { c.d.buffer.destroy(); c.staging.destroy(); }
    this.fields.destroy(); this.ops.destroy(); this.agents.destroy(); this.thickness.destroy(); this.viewTex?.destroy(); for (const b of this.viewUniforms) b.destroy();
    for (const b of [this.layoutBuf, this.prmBuf, this.simState, this.tableBuf, this.foodBuf, this.cutBuf, this.cutRBuf, this.staging, this.labelDown.buffer, this.labelStaging]) b.destroy();
  }
}

/** A painter given in dish units of one lane, mapped to whole-field units (image painters are not supported). */
export function laneToField(l: LaneLayout, lane: number, p: FieldPainter): FieldPainter {
  if (l.side === 1 && lane === 0) return p;
  const k = l.tile / l.size;
  if (p.feather !== undefined) p = { ...p, feather: p.feather * k };
  const pt = (x: number, y: number): [number, number] => dishToField(l, lane, x, y);
  const sh = p.shape;
  if ('circle' in sh) {
    const [x, y] = pt(sh.circle[0], sh.circle[1]);
    return { ...p, shape: { circle: [x, y, sh.circle[2] * k] } };
  }
  if ('capsule' in sh) {
    const [x0, y0, x1, y1, r] = sh.capsule;
    const [a, b] = pt(x0, y0); const [c, d] = pt(x1, y1);
    return { ...p, shape: { capsule: [a, b, c, d, r * k] } };
  }
  if ('polygon' in sh) return { ...p, shape: { polygon: sh.polygon.map(([x, y]) => pt(x, y)) } };
  throw new Error('laneToField: image painters cannot be placed in a lane');
}
