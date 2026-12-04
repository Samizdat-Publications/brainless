// PhysarumSim: the living plasmodium. GPU step pipeline plus CPU-side slow
// dynamics (mass budget, oscillator phase, sclerotium state machine, colony
// labeling). See docs/M1_DESIGN.md.
import { FieldSet, type FieldSpec } from '../../core/fields/fieldset.ts';
import { FieldOps, type FieldPainter } from '../../core/fields/ops.ts';
import { AgentBuffers, COUNTER_BIRTH_REQ, type AgentSeed } from '../../core/agents/agents.ts';
import { makeShape, samplePoints, stampColonized } from './inoculum.ts';
import { makeLaneLayout, laneCount, laneDish, laneAt, dishToField, type LaneLayout } from '../../core/lanes/lanes.ts';
import type { TimestampProfiler } from '../../core/gpu/timestamps.ts';
import { defaultParams, packParams, PARAM_COUNT, type Params } from './params.ts';
import {
  AGENT_PASS_WGSL, AUX_WGSL, EMIT_WGSL, TICK_WGSL, CUT_WGSL, EXPORT_WGSL, VIEW_WGSL, THICK_DOWN_WGSL,
  FX, S_ALIVE, S_FOOD, S_WORDS, MAX_FOOD, OCC_OFFSET_WORDS,
  S_REPEL_SLOT, S_LANE_CONTACT, S_FOOD_FIRST, S_LANE_MOVE, S_LANE_STEPS, NO_STEP, MOVE_FX, ANTIC_WORDS, S_LIGHT_SLOT, LIGHT_FX,
} from './kernels.ts';
import { accumulateEvidence, choicePreference, commitThreshold, hashGauss, pickCommit, type LaneChoice } from './choice.ts';
import { fruitingPoints, sporeClock, type Sporulation } from './sporulation.ts';
import { DyeTracer } from './dye.ts';
import { labelComponents, ColonyTracker, packColonyTable, ColonyState, type ColonyRecord, type LabelResult, type ColonyUpdateResult, type ColonyEvent } from './colonies/index.ts';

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
  // Dye tracer (M5, dye.ts): dye ping-pong and the flow field it advects along. Untouched until a drop.
  { name: 'dye', div: 2 },
  { name: 'dyeB', div: 2 },
  { name: 'dyeVx', div: 2 },
  { name: 'dyeVy', div: 2 },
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
  /** Nutrient balancing preference b (-1..1, 0 = neutral; see foodBalance), plus the lane's nutrient hunger on corrective foods. */
  bal: number;
  /** Exact step of the first bite since placement or the last refill (-1: none yet; GPU atomicMin, read at updates). */
  firstBiteStep?: number;
  /** Eating this food moves the lane's intake toward the target from the far side (nutrient hunger applies). */
  corrective?: boolean;
  /** Patch quality (level 9: oatmeal concentration relative to the richest, default 1): scales chemo emission. */
  quality: number;
  /** Bites in the last update interval (choice commitment). */
  recentBites?: number;
}

/** Bitter substances for a bitter bridge (Boisseau et al. 2016) and the repellent value each paints (approximate, a game choice). */
export const BITTER_VALUE = { quinine: 1, caffeine: 0.8 } as const;
export type BitterKind = keyof typeof BITTER_VALUE;

/** A persistent bitter agar strip: an oriented rectangle from (x0, y0) to (x1, y1), half width hw, in field units. */
export interface BitterBridge { x0: number; y0: number; x1: number; y1: number; hw: number; kind: BitterKind; value: number }

/** Periodic cold or dry pulses (Saigusa et al. 2008). Times in sim seconds. */
export interface PulseSchedule {
  /** Seconds between pulse starts. */
  interval: number;
  /** Seconds each pulse lasts. */
  duration: number;
  kind: 'cold' | 'dry' | 'both';
  /** Pulses to send (0 = until stopped). */
  count: number;
  /** Seconds from now to the first pulse (default 0). */
  start?: number;
  /** Lanes the pulses reach (default every lane). */
  lanes?: number[];
  /** Temperature during a cold pulse (comfortable is 0.5; default 0.2). */
  coldTemperature?: number;
  /** Humidity during a dry pulse (default 0.45, above the sclerotium threshold). */
  dryHumidity?: number;
}

/** An inoculum for resetLane: its colony's h is a number, or 'carry' (the lane's h before the reset, rested). */
export interface LaneInoculum { x: number; y: number; radius: number; agents: number; h?: number | 'carry' }

/** One lane's session between resets (a "day" of the habituation protocol): first contact with repellent and first bite. */
export interface LaneSession {
  lane: number;
  /** Session index in this lane (0 = the first, from seedInoculum). */
  day: number;
  /** Step the session started. */
  start: number;
  /** Step an agent of the lane first stood on repellent agar (-1: not yet). */
  contact: number;
  /** Step an agent first stood on one of the lane's foods (-1: not yet). */
  bite: number;
  /** h of each inoculum at the start (by inoculum order). */
  h0: number[];
  /** Alive-weighted h of the lane's colonies at the last update. */
  h: number;
}

/** Anticipation state of one colony (Saigusa et al. 2008): oscillator bank amplitudes A and memories M. */
interface AnticState { tLast: number; A: Float64Array; M: Float64Array; prevStress: number; onsets: number }
const ANTIC_BANK = 48;
/** Steps between repaints of the bitter bridges and fuse strips (repel decays repelDecay per step in between). */
const BRIDGE_REPAINT = 20;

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
  /** Temperature CPU mirror (coarse grid, 0.5 = comfortable), uploaded when changed. */
  readonly temperature: Float32Array;
  /** Nutrient hunger per lane (0..1, see updateHunger). */
  readonly laneHunger: Float64Array;
  /** Cumulative locomotion per lane (cells moved and agent-steps; measureSpeed on), for D7. */
  readonly laneMove: Float64Array;
  readonly laneAgentSteps: Float64Array;
  /** Persistent bitter bridges, repainted into repel every BRIDGE_REPAINT steps. */
  readonly bridges: BitterBridge[] = [];
  /** Sessions per lane (habituation days), oldest first. */
  readonly laneSessions: LaneSession[] = [];
  /** Pulses applied so far (start and end step, lanes), for detectors and the UI. */
  readonly pulseLog: { start: number; end: number; lanes: number[] }[] = [];
  /** Mean light under each colony slot's agents over the last update interval (0..1). */
  readonly slotLight = new Float64Array(64);
  /** Mean light under each lane's agents over the last update interval (0..1). */
  readonly laneLight: Float64Array;
  /** Food choices (choiceMode lanes, level 9): one commitment per lane and session, in order. */
  readonly choices: LaneChoice[] = [];
  /** Sporulations so far (D10), each with its fruiting-body positions. */
  readonly sporulations: Sporulation[] = [];
  /** Anticipatory slowdown per colony slot at the last update (0..1). */
  readonly anticSlow = new Float32Array(ANTIC_WORDS);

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
  private temperatureDirty = false;
  /** Last read cumulative GPU counters (u32), for deltas across wraparound. */
  private readonly prevRepel = new Uint32Array(64);
  private readonly prevLight = new Uint32Array(64);
  /** Food each choiceMode lane committed to in its current session (food id). */
  private readonly laneCommitted = new Map<number, number>();
  /** Choice evidence per food id (share-hours of lead over the best rival food in its lane). */
  private readonly foodEvidence = new Map<number, number>();
  /** Sporulation light clock per colony id (sim hours). */
  private readonly sporeClocks = new Map<number, number>();
  /** Colonies that just turned SPORULATING and wait for their fruiting-body positions. */
  private readonly pendingSpores: { colony: number; slot: number; lane: number; t: number }[] = [];
  /** Sporulations already handed out by takeSporulations(). */
  private sporeTaken = 0;
  private readonly prevMove = new Uint32Array(128);
  private readonly prevSteps = new Uint32Array(128);
  private lastBridgePaint = -Infinity;
  /** Fuse strips: attractant capsules (field units) repainted until `until` (step). */
  private readonly fuseStrips: { capsule: [number, number, number, number, number]; until: number }[] = [];
  /** Active pulse schedule (start step, interval and duration in steps), the pulse in progress and its snapshot. */
  private pulse: { s: PulseSchedule; start: number; every: number; dur: number; lanes: number[]; on: number; snapT: Float32Array | null; snapH: Float32Array | null } | null = null;
  /** Lane resets waiting for the first labeling after them (h and budget per inoculum). */
  private readonly pendingAssign: { lane: number; step: number; inocula: { x: number; y: number; h: number; budget: number }[] }[] = [];
  /** Anticipation state per colony id. */
  private readonly antic = new Map<number, AnticState>();
  private foodDirty = true;
  private needsLabel = true;
  private lastLabelStep = -1;
  private updating = false;
  private nextFoodId = 1;
  private viewTex: GPUTexture | null = null;
  /** Dye tracer, built on the first drop (null until then: no pass, no allocation). */
  private dyeT: DyeTracer | null = null;
  /** Step index of the readback the uploaded solver field came from (0 = none yet; gates guideSource 2). */
  private solverStamp = 0;
  /** Step of the first consolidation readback (the solver ramp counts from it; 0 = none yet). */
  private solverFirst = 0;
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
    this.temperature = new Float32Array(hum.w * hum.h).fill(0.5);
    const nl = laneCount(this.layout);
    this.laneHunger = new Float64Array(nl);
    this.laneMove = new Float64Array(nl);
    this.laneAgentSteps = new Float64Array(nl);
    this.laneLight = new Float64Array(nl);
    this.foodGrid = new Uint32Array(this.fields.get('foodGrid').w ** 2);

    const U = GPUBufferUsage;
    this.layoutBuf = device.createBuffer({ label: 'phys.layout', size: LAYOUT_BYTES, usage: U.UNIFORM | U.COPY_DST });
    this.prmBuf = device.createBuffer({ label: 'phys.params', size: Math.max(16, this.params.length * PARAM_COUNT * 4), usage: U.STORAGE | U.COPY_DST });
    this.simState = device.createBuffer({ label: 'phys.state', size: S_WORDS * 4, usage: U.STORAGE | U.COPY_DST | U.COPY_SRC });
    // Colony table (64 x 16 f32) followed by last step's per-cell occupancy (u32, N^2) for the exclusion test.
    // Then one f32 per food object: its nutrient balancing preference b (agents read it when sensing a food disk).
    // Then one f32 per colony slot: the anticipatory slowdown (0 = none).
    this.tableBuf = device.createBuffer({ label: 'phys.colonies+occ+bal+antic', size: (this.foodBalOffset + MAX_FOOD + ANTIC_WORDS) * 4, usage: U.STORAGE | U.COPY_DST | U.COPY_SRC });
    this.foodBuf = device.createBuffer({ label: 'phys.food', size: MAX_FOOD * 16, usage: U.STORAGE | U.COPY_DST | U.COPY_SRC });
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
      exp: ent(this.pipes.exp, [{ buffer: this.layoutBuf }, F, this.thickness.createView(), { buffer: this.prmBuf }, Ua, { buffer: this.tableBuf }]),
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
    this.resetStepWords();
  }

  /** Marks every first-contact and first-bite word as unseen. */
  private resetStepWords(): void {
    this.device.queue.writeBuffer(this.simState, S_LANE_CONTACT * 4, new Uint32Array(128).fill(NO_STEP));
    this.device.queue.writeBuffer(this.simState, S_FOOD_FIRST * 4, new Uint32Array(MAX_FOOD).fill(NO_STEP));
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
    f[32] = this.solverStamp; u[33] = o('solverKeep'); u[34] = this.foodBalOffset; f[35] = this.solverFirst;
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
    // Each inoculum is a torn scrap, not a stamped disc (inoculum.ts): a few ragged lobes, sizes varied
    // when there are several, with arrival times stamped from the lobe cores out so the vein guide drains
    // into a filled blob instead of a hollow ring.
    const colonized = new Float32Array(this.size * this.size);
    const vary = list.length > 1;
    for (const ino of list) {
      const lane = ino.lane ?? 0;
      const t = this.layout.tile;
      const ox = (lane % this.layout.side) * t; const oy = Math.floor(lane / this.layout.side) * t;
      const scale = vary ? 0.8 + 0.4 * rnd() : 1;
      const shape = makeShape(ox + ino.x * t, oy + ino.y * t, ino.radius * t * scale, rnd);
      for (const [x, y] of samplePoints(shape, Math.round(ino.agents * scale * scale), rnd)) {
        seeds.push({ x, y, heading: rnd() * Math.PI * 2, state: (lane & 127) << 1 });
      }
      stampColonized(shape, colonized, this.size);
    }
    this.fields.upload('colonized', colonized);
    this.agents.reset(seeds);
    this.aliveTotal = seeds.length;
    this.tracker.reset();
    this.needsLabel = true;
    this.resetStepWords();
    this.laneSessions.length = 0;
    const lanesSeeded = [...new Set(list.map((i) => i.lane ?? 0))].sort((a, b) => a - b);
    for (const lane of lanesSeeded) this.laneSessions.push({ lane, day: 0, start: this.stepIndex, contact: -1, bite: -1, h0: [1], h: 1 });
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
  addFood(x: number, y: number, radius: number, P: number, C: number, lane = 0, quality = 1): number {
    if (this.food.length >= MAX_FOOD) throw new Error('addFood: too many food objects');
    const t = this.layout.tile;
    const ox = (lane % this.layout.side) * t; const oy = Math.floor(lane / this.layout.side) * t;
    const f: FoodObject = { id: this.nextFoodId++, x: ox + x * t, y: oy + y * t, r: radius * t, P, C, P0: P, C0: C, bitesSeen: 0, lane, firstBite: -1, bal: 0, quality };
    this.food.push(f);
    this.foodDirty = true;
    return f.id;
  }

  /** Word offset of the per-food balance preferences inside the colony table buffer. */
  get foodBalOffset(): number { return OCC_OFFSET_WORDS + this.size * this.size; }

  /** Paints a field (painter positions in whole-field units, 0..1 across the field; with one lane that is the dish). */
  paint(p: FieldPainter): void {
    if (p.channel === 'humidity') { this.paintCoarse(this.humidity, p); this.humidityDirty = true; return; }
    if (p.channel === 'temperature') { this.paintCoarse(this.temperature, p); this.temperatureDirty = true; return; }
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

  /** Paints a coarse CPU-mirrored channel (humidity, temperature); the caller marks it dirty. */
  private paintCoarse(mirror: Float32Array, p: FieldPainter): void {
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
        const old = mirror[i] ?? 0;
        mirror[i] = p.mode === 'set' ? p.value : p.mode === 'add' ? old + p.value : p.mode === 'max' ? Math.max(old, p.value) : old * p.value;
      }
    }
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
    this.dyeT?.clearAlong(x0, y0, x1, y1, r);
    this.needsLabel = true;
  }

  // ---------- dye tracer (M5 task 9, dye.ts) ----------

  /** The dye tracer (null until the first drop). */
  get dye(): DyeTracer | null { return this.dyeT; }

  /** Drops food colouring: a disc of radius r (field units) at (x, y). Advection runs from now until it bleaches. */
  dropDye(x: number, y: number, r: number, gelMask?: GPUTexture): void {
    if (!this.dyeT) {
      this.dyeT = new DyeTracer(this.device, this.fields, this.ops, this.thickness);
      if (gelMask) this.dyeT.useGelMask(gelMask);
    }
    this.dyeT.drop(x, y, r, this.stepIndex);
  }

  /** Uploads the dye flow field (half-res, N/2 squared each, fastest tube = 1; dye-flow.ts). */
  uploadDyeFlow(vx: Float32Array, vy: Float32Array): void {
    const f = this.fields.get('dyeVx');
    if (vx.length !== f.w * f.h || vy.length !== f.w * f.h) throw new Error(`uploadDyeFlow: expected ${f.w * f.h} values`);
    this.dyeT?.uploadFlow(vx, vy);
  }

  /** Reads the current dye back, block mean to w squared (QA). Zeros before any drop. */
  async readDye(w: number): Promise<Float32Array> {
    if (!this.dyeT) return new Float32Array(w * w);
    const f = this.fields.get(this.dyeT.current);
    const k = Math.max(1, Math.round(f.w / w));
    const d = this.ops.downsampler(this.dyeT.current, k, 'mean');
    const staging = this.device.createBuffer({ size: d.bytes, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const enc = this.device.createCommandEncoder();
    d.encode(enc);
    enc.copyBufferToBuffer(d.buffer, 0, staging, 0, d.bytes);
    this.device.queue.submit([enc.finish()]);
    await staging.mapAsync(GPUMapMode.READ);
    const out = new Float32Array(staging.getMappedRange().slice(0));
    staging.unmap(); staging.destroy(); d.buffer.destroy();
    return out;
  }

  // ---------- habituation, fusion, lane sessions, pulses (M5) ----------

  /**
   * Bitter bridge (Boisseau et al. 2016): a persistent strip of agar laced with quinine or caffeine, an oriented
   * rectangle from (x0, y0) to (x1, y1) with half width `halfWidth`, painted into repel and kept there. Positions in
   * field units (one lane: the dish), or in dish units of `lane` when it is given. Returns the bridge index.
   */
  addBitterBridge(x0: number, y0: number, x1: number, y1: number, halfWidth: number, kind: BitterKind = 'quinine', lane?: number): number {
    let a: [number, number] = [x0, y0]; let b: [number, number] = [x1, y1]; let hw = halfWidth;
    if (lane !== undefined && !(this.layout.side === 1 && lane === 0)) {
      a = dishToField(this.layout, lane, x0, y0); b = dishToField(this.layout, lane, x1, y1); hw = halfWidth * this.layout.tile / this.layout.size;
    }
    this.bridges.push({ x0: a[0], y0: a[1], x1: b[0], y1: b[1], hw, kind, value: BITTER_VALUE[kind] ?? 1 });
    this.lastBridgePaint = -Infinity;
    return this.bridges.length - 1;
  }

  /** Removes every bitter bridge (the repel already painted decays at repelDecay). */
  clearBitterBridges(): void { this.bridges.length = 0; }

  /**
   * Fuse tool (Vogel and Dussutour 2016): joins the plasmodia under points a and b (field units) by laying a strip of
   * the mold's own attractant between them for `hours` sim hours, so both grow along it and touch; the colony tracker
   * then merges them, and the merged h leans toward the habituated parent (fuseBias). Returns false when a and b do
   * not lie on two different colonies (the strip is laid anyway).
   */
  fusePlasmodia(ax: number, ay: number, bx: number, by: number, hours = 2): boolean {
    const r = 4 / this.size; // about 8 cells wide
    this.fuseStrips.push({ capsule: [ax, ay, bx, by, r], until: this.stepIndex + Math.round((hours * 3600) / Math.max(1e-6, this.params[0]!.secondsPerStep)) });
    this.lastBridgePaint = -Infinity;
    const w = this.labelDown.w;
    const at = (x: number, y: number): number => this.slotAtLabel(Math.min(w - 1, Math.max(0, Math.floor(x * w))), Math.min(w - 1, Math.max(0, Math.floor(y * w))));
    const sa = at(ax, ay); const sb = at(bx, by);
    return sa > 0 && sb > 0 && sa !== sb;
  }

  private repaintStrips(): void {
    for (const b of this.bridges) {
      const dx = b.x1 - b.x0; const dy = b.y1 - b.y0; const len = Math.hypot(dx, dy) || 1;
      const nx = (-dy / len) * b.hw; const ny = (dx / len) * b.hw;
      this.ops.paint({ channel: 'repel', shape: { polygon: [[b.x0 + nx, b.y0 + ny], [b.x1 + nx, b.y1 + ny], [b.x1 - nx, b.y1 - ny], [b.x0 - nx, b.y0 - ny]] }, value: b.value, mode: 'max' });
    }
    for (let i = this.fuseStrips.length - 1; i >= 0; i--) {
      const f = this.fuseStrips[i]!;
      if (this.stepIndex >= f.until) { this.fuseStrips.splice(i, 1); continue; }
      this.ops.paint({ channel: 'trail', shape: { capsule: f.capsule }, value: 40, mode: 'max' });
    }
    this.lastBridgePaint = this.stepIndex;
  }

  /**
   * Adds agents without touching the rest of the population: CPU-written birth requests, popped from the free list
   * by the birth pass (state lane bits as in seedInoculum). Submits its own work.
   */
  spawnAgents(seeds: readonly AgentSeed[]): void {
    const a = this.agents;
    const max = a.maxBirthsPerStep;
    for (let i = 0; i < seeds.length; i += max) {
      const chunk = seeds.slice(i, i + max);
      const data = new Float32Array(chunk.length * 4);
      const u = new Uint32Array(data.buffer);
      chunk.forEach((sd, k) => { data[k * 4] = sd.x; data[k * 4 + 1] = sd.y; data[k * 4 + 2] = sd.heading; u[k * 4 + 3] = (sd.state & ~1) >>> 0; });
      this.device.queue.writeBuffer(a.births, 0, data);
      this.device.queue.writeBuffer(a.counters, COUNTER_BIRTH_REQ * 4, new Uint32Array([chunk.length]));
      const enc = this.device.createCommandEncoder({ label: 'phys-spawn' });
      a.encodeBirths(enc);
      this.device.queue.submit([enc.finish()]);
    }
    this.aliveTotal += seeds.length;
  }

  /**
   * A new session ("day") in one lane: kills the lane's mold, clears its trail, guidance, colonized marks and slime,
   * refills the lane's food, and seeds `inocula` (dish units of the lane). Each inoculum's colony gets its h (a number,
   * or 'carry': the alive-weighted h of the lane before the reset after `restHours` of recovery) and a fresh budget
   * (agents times seedReserve) at the first labeling after the reset. Opens a LaneSession.
   */
  resetLane(lane: number, inocula: readonly LaneInoculum[], restHours = 0): void {
    const p = this.params[lane] ?? this.params[0]!;
    const d = laneDish(this.layout, lane);
    const N = this.size;
    const cx = d.cx / N; const cy = d.cy / N; const rr = (this.layout.tile * 0.49) / N;
    // Carried h: alive-weighted over the lane's colonies, then recovery over the rest.
    const lw = this.labelDown.w; const k = N / lw;
    let wS = 0; let hS = 0;
    for (const c of this.tracker.colonies) {
      if (laneAt(this.layout, (c.cx + 0.5) * k, (c.cy + 0.5) * k) !== lane) continue;
      const w = Math.max(1, c.alive); wS += w; hS += w * (c.h > 0 ? c.h : 1);
    }
    let carried = wS > 0 ? hS / wS : 1;
    carried = 1 - (1 - carried) * Math.exp(-p.habRecover * Math.max(0, restHours));
    this.cut(cx, cy, cx, cy, rr);
    for (const ch of ['colonized', 'slime', 'flux']) this.ops.paint({ channel: ch, shape: { circle: [cx, cy, rr] }, value: 0, mode: 'set' });
    // Seeds.
    const seeds: AgentSeed[] = [];
    let s = ((this.seed * 2654435761) ^ (this.stepIndex * 40503) ^ (lane * 9973)) >>> 0;
    const rnd = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
    const t = this.layout.tile;
    const ox = (lane % this.layout.side) * t; const oy = Math.floor(lane / this.layout.side) * t;
    const assign: { x: number; y: number; h: number; budget: number }[] = [];
    for (const ino of inocula) {
      for (let j = 0; j < ino.agents; j++) {
        const r = ino.radius * t * Math.sqrt(rnd()); const a = rnd() * Math.PI * 2;
        seeds.push({ x: ox + ino.x * t + r * Math.cos(a), y: oy + ino.y * t + r * Math.sin(a), heading: rnd() * Math.PI * 2, state: (lane & 127) << 1 });
      }
      const h = ino.h === 'carry' || ino.h === undefined ? carried : ino.h;
      assign.push({ x: ox + ino.x * t, y: oy + ino.y * t, h, budget: ino.agents * Math.max(1, p.seedReserve) });
    }
    this.spawnAgents(seeds);
    // Food of the lane: full again, first bite unseen.
    const firstWords = new Uint32Array([NO_STEP]);
    this.food.forEach((f, idx) => {
      if (f.lane !== lane) return;
      f.P = f.P0; f.C = f.C0; f.firstBite = -1; f.firstBiteStep = -1;
      this.device.queue.writeBuffer(this.simState, (S_FOOD_FIRST + idx) * 4, firstWords);
    });
    this.foodDirty = true;
    this.laneCommitted.delete(lane);
    for (const f of this.food) if (f.lane === lane) this.foodEvidence.delete(f.id);
    if (lane < 128) this.device.queue.writeBuffer(this.simState, (S_LANE_CONTACT + lane) * 4, firstWords);
    this.pendingAssign.push({ lane, step: this.stepIndex, inocula: assign });
    const prevDay = this.laneSessions.filter((x) => x.lane === lane).length;
    this.laneSessions.push({ lane, day: prevDay, start: this.stepIndex, contact: -1, bite: -1, h0: assign.map((x) => x.h), h: carried });
    this.needsLabel = true;
  }

  /**
   * Environment controller (Saigusa et al. 2008): periodic cold and or dry pulses in the given lanes, starting
   * `start` seconds from now. null stops them (a pulse in progress ends now). Pulses switch at the start of
   * encodeSteps; the harness splits its steps at stepsToPulseBoundary() so they land on exact steps.
   */
  setPulseSchedule(s: PulseSchedule | null): void {
    if (this.pulse && this.pulse.on >= 0) this.endPulse();
    if (!s) { this.pulse = null; return; }
    const sps = Math.max(1e-6, this.params[0]!.secondsPerStep);
    const lanes = s.lanes ?? Array.from({ length: laneCount(this.layout) }, (_, i) => i);
    this.pulse = {
      s, lanes, on: -1, snapT: null, snapH: null,
      start: this.stepIndex + Math.max(0, Math.round((s.start ?? 0) / sps)),
      every: Math.max(1, Math.round(s.interval / sps)), dur: Math.max(1, Math.round(s.duration / sps)),
    };
  }

  /** Steps until the next pulse starts or ends (Infinity when none is scheduled). */
  stepsToPulseBoundary(): number {
    const q = this.pulse;
    if (!q) return Infinity;
    const i = this.stepIndex;
    if (q.on >= 0) return Math.max(0, q.start + q.on * q.every + q.dur - i);
    let k = i <= q.start ? 0 : Math.ceil((i - q.start) / q.every);
    const inside = i >= q.start && (i - q.start) % q.every < q.dur;
    if (inside) k = Math.floor((i - q.start) / q.every);
    if (q.s.count > 0 && k >= q.s.count) return Infinity;
    return Math.max(0, q.start + k * q.every - i);
  }

  /** Applies a pulse start or end due at the current step (encodeSteps calls it; the harness too, before sizing a step batch). */
  syncPulses(): void {
    const q = this.pulse;
    if (!q) return;
    const i = this.stepIndex;
    if (q.on >= 0) {
      if (i >= q.start + q.on * q.every + q.dur) this.endPulse();
      else return;
    }
    if (i < q.start) return;
    const k = Math.floor((i - q.start) / q.every);
    if (q.s.count > 0 && k >= q.s.count) { this.pulse = null; return; }
    if ((i - q.start) % q.every >= q.dur) return;
    // Start pulse k: snapshot the mirrors and set the pulse values over the lanes.
    q.on = k; q.snapT = this.temperature.slice(); q.snapH = this.humidity.slice();
    const cold = q.s.kind !== 'dry'; const dry = q.s.kind !== 'cold';
    const coldT = q.s.coldTemperature ?? 0.2; const dryH = q.s.dryHumidity ?? 0.45;
    this.forLaneCoarse(q.lanes, (j) => {
      if (cold) this.temperature[j] = Math.min(this.temperature[j] ?? 0.5, coldT);
      if (dry) this.humidity[j] = Math.min(this.humidity[j] ?? 0.8, dryH);
    });
    if (cold) this.temperatureDirty = true;
    if (dry) this.humidityDirty = true;
    this.pulseLog.push({ start: i, end: -1, lanes: [...q.lanes] });
  }

  private endPulse(): void {
    const q = this.pulse;
    if (!q || q.on < 0) return;
    const sT = q.snapT; const sH = q.snapH;
    this.forLaneCoarse(q.lanes, (j) => {
      if (sT) this.temperature[j] = sT[j] ?? 0.5;
      if (sH) this.humidity[j] = sH[j] ?? 0.8;
    });
    this.temperatureDirty = true; this.humidityDirty = true;
    q.on = -1; q.snapT = null; q.snapH = null;
    const last = this.pulseLog[this.pulseLog.length - 1];
    if (last && last.end < 0) last.end = this.stepIndex;
  }

  /** Calls fn for every coarse (humidity / temperature) cell whose center lies in one of `lanes`. */
  private forLaneCoarse(lanes: readonly number[], fn: (i: number) => void): void {
    const w = this.fields.get('humidity').w; const k = this.size / w;
    const set = new Set(lanes);
    for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) if (set.has(laneAt(this.layout, (x + 0.5) * k, (y + 0.5) * k))) fn(y * w + x);
  }

  // ---------- per step ----------

  private flushUploads(): void {
    this.syncPulses();
    if (this.humidityDirty) { this.fields.upload('humidity', this.humidity); this.humidityDirty = false; }
    if (this.temperatureDirty) { this.fields.upload('temperature', this.temperature); this.temperatureDirty = false; }
    if ((this.bridges.length > 0 || this.fuseStrips.length > 0) && this.stepIndex - this.lastBridgePaint >= BRIDGE_REPAINT) this.repaintStrips();
    if (this.foodDirty) {
      const fw = this.fields.get('foodGrid').w;
      this.foodGrid.fill(0);
      const data = new Float32Array(MAX_FOOD * 4);
      const bal = new Float32Array(MAX_FOOD);
      this.food.forEach((f, idx) => {
        const remain = (f.P + f.C) / Math.max(1e-9, f.P0 + f.C0);
        // Emission strength: remaining fraction times the nutrient balancing factor exp(nbEmit * b).
        const nb = Math.exp((this.params[f.lane] ?? this.params[0]!).nbEmit * f.bal) * f.quality;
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
    const step0 = this.stepIndex;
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
    // Dye advection reads the organism mask and its own channels only (nothing feeds back), so the n
    // steps can follow the sim steps. Skipped entirely until a dye drop.
    if (this.dyeT?.active) this.dyeT.encode(enc, n, step0, p0);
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
  private thickQueue: Promise<unknown> = Promise.resolve();
  /**
   * Thickness readback, serialized: callers share one staging buffer per size, so a second read while
   * the first is still mapped (the live consolidation plus a Map Lab or level score) waits its turn.
   */
  readThickness(k: number, useMax = false): Promise<ThicknessGrid> {
    const run = this.thickQueue.then(() => this.readThicknessNow(k, useMax));
    this.thickQueue = run.catch(() => undefined);
    return run;
  }

  private async readThicknessNow(k: number, useMax: boolean): Promise<ThicknessGrid> {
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
    if (this.solverFirst <= 0) this.solverFirst = this.solverStamp;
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
      if (this.pendingSpores.length > 0) await this.emitFruiting();
    } finally {
      this.updating = false;
    }
  }

  private integrate(words: Uint32Array, stepAtRead: number, grid: Float32Array | null): void {
    const p = this.params[0]!;
    const dtSteps = Math.max(0, stepAtRead - this.lastUpdateStep);
    const dtSec = dtSteps * p.secondsPerStep;
    const dtH = dtSec / 3600;
    this.lastUpdateStep = stepAtRead;
    this.tracker.hFuseBias = p.fuseBias;
    this.readLaneCounters(words);
    const lightDelta = new Float64Array(64);
    for (let k = 0; k < 64; k++) {
      const v = words[S_LIGHT_SLOT + k] ?? 0;
      lightDelta[k] = ((v - (this.prevLight[k] ?? 0)) >>> 0) / LIGHT_FX;
      this.prevLight[k] = v;
    }
    let events: readonly ColonyEvent[] = [];

    if (grid) {
      const w = this.labelDown.w;
      const lab = this.dropSpecks(labelComponents(grid, w, w, this.labelThreshold, { connectivity: 8, minCells: 4 }), grid, p.minColonyAgents);
      const res = this.tracker.update(lab.labels, lab.components, { alivePerSlot: this.alivePerSlot });
      events = res.events;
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
    if (grid) this.applyLaneAssign(stepAtRead, colonies);
    this.updateLight(colonies, lightDelta, dtSteps);

    // Food: bites since last update become nutrient, credited to the colony on top of the food.
    const labW = this.labelDown.w;
    let anyFoodChange = false;
    const intakeBySlot = new Float64Array(64);
    const corrective = new Float64Array(this.laneIntake.length);
    this.food.forEach((f, idx) => {
      const fb = words[S_FOOD_FIRST + idx] ?? NO_STEP;
      f.firstBiteStep = fb === NO_STEP ? -1 : fb - 1;
      const bites = words[S_FOOD + idx] ?? 0;
      const delta = bites - f.bitesSeen;
      f.bitesSeen = bites;
      f.recentBites = Math.max(0, delta);
      if (delta > 0 && f.firstBite < 0) f.firstBite = stepAtRead;
      if (delta <= 0 || f.P + f.C <= 0) return;
      const want = delta * p.eatRate * f.quality;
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
      if (f.corrective && f.lane < corrective.length) corrective[f.lane] = (corrective[f.lane] ?? 0) + take;
    });
    this.updateHunger(dtH, corrective);
    this.updateChoices(colonies, dtSteps, dtH, stepAtRead);
    if (this.updateFoodBalance()) this.foodDirty = true;
    if (anyFoodChange) this.foodDirty = true;
    else if (this.food.length > 0 && Math.floor(stepAtRead / 600) !== Math.floor((stepAtRead - dtSec / p.secondsPerStep) / 600)) this.foodDirty = true; // refresh emission strength now and then

    this.updateHabituation(colonies, words, dtSteps, dtH);
    this.updateAnticipation(colonies, events, stepAtRead * p.secondsPerStep, dtSec);
    this.updateSessions(colonies);
    for (const c of colonies) {
      const intake = intakeBySlot[c.slot] ?? 0;
      c.massBudget += intake * p.massPerNutrient;
      c.massBudget = Math.max(0, c.massBudget * (1 - p.metabolicPerHour * dtH));
      c.starveSeconds = intake > 0 ? 0 : c.starveSeconds + dtSec;
      c.oscPhase = (c.oscPhase + (2 * Math.PI * dtSec) / Math.max(1, c.oscPeriod)) % (2 * Math.PI);
      const hum = this.humidityUnder(c);
      this.stepStateMachine(c, hum, dtH);
    }
    this.updateSporulation(colonies, events, dtH, stepAtRead);
    // No colonies yet but an inoculum waiting: keep the provisional row 0 budget written by seedInoculum.
    if (colonies.length > 0 || this.pendingInitialBudget <= 0) this.uploadTable(colonies);
  }

  private stepStateMachine(c: ColonyRecord, hum: number, dtH: number): void {
    const p = this.params[0]!;
    if (c.state === ColonyState.ACTIVE) {
      // Drying: the budget drops to the sclerotium's share of the living mass at once, so the contraction
      // thins the colony toward it over the drying hours and stops there (kernel: crowding while drying).
      if (c.starveSeconds / 3600 >= p.starveHours && hum < p.dryHumidity) { c.state = ColonyState.DRYING; c.dryness = 0; c.massBudget = Math.min(c.massBudget, Math.max(1, c.alive * p.scleroMassFraction)); }
    } else if (c.state === ColonyState.DRYING) {
      c.dryness += dtH / p.dryingHours;
      if (hum >= p.wetHumidity || c.starveSeconds === 0) { c.state = ColonyState.ACTIVE; c.dryness = 0; c.massBudget = Math.max(c.massBudget, c.alive) * p.reviveBudget; }
      else if (c.dryness >= 1) { c.state = ColonyState.SCLEROTIUM; c.dryness = 1; c.massBudget = Math.max(1, c.alive * p.scleroMassFraction); }
    } else if (c.state === ColonyState.SCLEROTIUM) {
      if (hum >= p.wetHumidity) { c.state = ColonyState.REVIVING; c.dryness = 1; c.massBudget = Math.max(c.massBudget, c.alive) * p.reviveBudget; c.starveSeconds = 0; }
    } else if (c.state === ColonyState.REVIVING) {
      c.dryness = Math.max(0, c.dryness - dtH / p.reviveHours);
      if (c.dryness <= 0) c.state = ColonyState.ACTIVE;
    }
  }

  private humidityUnder(c: ColonyRecord): number { return this.coarseUnder(this.humidity, c); }

  private coarseUnder(mirror: Float32Array, c: ColonyRecord): number {
    const w = this.fields.get('humidity').w;
    const k = this.labelDown.w / w; // label cells per humidity cell
    const x = Math.min(w - 1, Math.max(0, Math.floor(c.cx / k)));
    const y = Math.min(w - 1, Math.max(0, Math.floor(c.cy / k)));
    // mean over a 3x3 neighborhood of the colony centroid
    let s = 0; let n = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx; const yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= w || yy >= w) continue;
      s += mirror[yy * w + xx] ?? 0; n++;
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
      f.corrective = false;
      if (p.nutrientBalance > 0.5 && f.P0 + f.C0 > 0 && li) {
        const r = f.P0 / (f.P0 + f.C0);
        b = foodBalance(li.P, li.C, r, p.targetPC, p.nbGain, p.nbPrior);
        f.corrective = isCorrective(li.P, li.C, r, p.targetPC, p.nbPrior);
        // Hunger pulls both ways: the corrective food attracts more and a food that worsens the diet repels more
        // (its emission drops, sensors avoid it, balKill thins the biomass on it), so mass moves across.
        const hunger = p.nbHunger * (this.laneHunger[f.lane] ?? 0);
        if (f.corrective) b += hunger;
        else if (b < 0) b -= hunger;
      }
      if (p.choiceMode > 0.5) {
        const lane = this.food.filter((g) => g.lane === f.lane);
        const meanQ = lane.reduce((a, g) => a + g.quality, 0) / Math.max(1, lane.length);
        const committed = this.laneCommitted.get(f.lane) ?? null;
        // Before commitment the mold only tastes foods it has touched.
        if (committed !== null || f.firstBite >= 0) b += choicePreference(f.quality, meanQ, p.qualityGain, committed, f.id, p.commitPull);
      }
      f.bal = b;
      if (Math.abs(b - (this.balSent[idx] ?? 0)) >= BAL_EPS) changed = true;
    });
    return changed;
  }

  /** Per-lane GPU counters: locomotion (measureSpeed), first contact with repellent (sessions). */
  private readLaneCounters(words: Uint32Array): void {
    const nl = Math.min(this.laneMove.length, 128);
    for (let l = 0; l < nl; l++) {
      const m = words[S_LANE_MOVE + l] ?? 0; const st = words[S_LANE_STEPS + l] ?? 0;
      this.laneMove[l] = (this.laneMove[l] ?? 0) + ((m - (this.prevMove[l] ?? 0)) >>> 0) / MOVE_FX;
      this.laneAgentSteps[l] = (this.laneAgentSteps[l] ?? 0) + ((st - (this.prevSteps[l] ?? 0)) >>> 0);
      this.prevMove[l] = m; this.prevSteps[l] = st;
    }
    this.laneContact.length = nl;
    for (let l = 0; l < nl; l++) { const c = words[S_LANE_CONTACT + l] ?? NO_STEP; this.laneContact[l] = c === NO_STEP ? -1 : c - 1; }
  }
  /** Step an agent of each lane first stood on repellent agar since the lane's last reset (-1: never). */
  readonly laneContact: number[] = [];

  /**
   * Nutrient hunger (D5): a lane whose cumulative intake is off target and that ate none of the foods that would
   * correct it since the last update grows hungry (0..1 over hungerHours at a deficit of hungerDev or more); eating a
   * corrective food, or sitting at the target, lets the hunger fade (hungerFade). Corrective foods read
   * b + nbHunger * hunger (updateFoodBalance), so their emission and sensing pull grow until the mold re-grows a
   * tube to one of them.
   */
  private updateHunger(dtH: number, corrective: Float64Array): void {
    for (let l = 0; l < this.laneHunger.length; l++) {
      const p = this.params[l] ?? this.params[0]!;
      const li = this.laneIntake[l];
      if (!li || p.nutrientBalance <= 0.5 || p.nbHunger <= 0) { this.laneHunger[l] = 0; continue; }
      const t = p.targetPC / (1 + p.targetPC);
      const tot = li.P + li.C + p.nbPrior;
      const x = tot > 0 ? (li.P + p.nbPrior * t) / tot : t;
      const deficit = Math.min(1, Math.abs(t - x) / Math.max(1e-6, p.hungerDev));
      const hasCorrective = this.food.some((f) => f.lane === l && f.corrective && f.P + f.C > 0);
      const h = this.laneHunger[l] ?? 0;
      // The drive persists while the diet is clearly off target (deficit above half), whatever the lane nibbles: a
      // few bites of the corrective food used to reset it while most intake still came from the wrong food, and the
      // lane settled at 2.3 to 2.6. It fades once the cumulative intake is near the target.
      void corrective;
      const drive = 2 * deficit - 1;
      if (!hasCorrective || drive <= 0) this.laneHunger[l] = h * Math.exp(-dtH / Math.max(1e-6, p.hungerFade));
      else this.laneHunger[l] = Math.min(1, h + (dtH / Math.max(1e-6, p.hungerHours)) * drive);
    }
  }

  /**
   * Habituation (Boisseau et al. 2016): exposure is the share of a colony's agent-steps on repellent agar since the
   * last update over habContactRef (capped at 1); h falls toward habMin at habRate per hour of full exposure and
   * recovers toward 1 at habRecover per hour without exposure. Unset h (0) reads as naive (1).
   */
  private updateHabituation(colonies: readonly ColonyRecord[], words: Uint32Array, dtSteps: number, dtH: number): void {
    const p = this.params[0]!;
    const delta = new Float64Array(64);
    for (let k = 0; k < 64; k++) {
      const v = words[S_REPEL_SLOT + k] ?? 0;
      delta[k] = (v - (this.prevRepel[k] ?? 0)) >>> 0;
      this.prevRepel[k] = v;
    }
    for (const c of colonies) {
      if (!(c.h > 0)) c.h = 1;
      if (dtSteps <= 0) continue;
      const share = (delta[c.slot] ?? 0) / Math.max(1, c.alive * dtSteps);
      const e = Math.min(1, share / Math.max(1e-9, p.habContactRef));
      const lo = Math.min(1, Math.max(0, p.habMin));
      let h = c.h;
      if (e > 0) h = lo + (h - lo) * Math.exp(-p.habRate * e * dtH);
      h = 1 - (1 - h) * Math.exp(-p.habRecover * (1 - e) * dtH);
      c.h = Math.min(1, Math.max(lo, h));
    }
  }

  /** After a lane reset, the first labeling assigns each colony of the lane the h and budget of its nearest inoculum. */
  private applyLaneAssign(stepAtRead: number, colonies: readonly ColonyRecord[]): void {
    if (this.pendingAssign.length === 0) return;
    const k = this.size / this.labelDown.w;
    for (let i = this.pendingAssign.length - 1; i >= 0; i--) {
      const pa = this.pendingAssign[i]!;
      if (stepAtRead <= pa.step) continue;
      const mine = colonies.filter((c) => laneAt(this.layout, (c.cx + 0.5) * k, (c.cy + 0.5) * k) === pa.lane);
      if (mine.length === 0) continue;
      const groups = pa.inocula.map(() => [] as ColonyRecord[]);
      for (const c of mine) {
        let best = 0; let bd = Infinity;
        pa.inocula.forEach((ino, j) => { const dd = Math.hypot((c.cx + 0.5) * k - ino.x, (c.cy + 0.5) * k - ino.y); if (dd < bd) { bd = dd; best = j; } });
        groups[best]!.push(c);
      }
      pa.inocula.forEach((ino, j) => {
        const g = groups[j]!;
        const cells = g.reduce((a, c) => a + c.cells, 0);
        for (const c of g) {
          c.h = ino.h; c.massBudget = ino.budget * (c.cells / Math.max(1, cells));
          c.starveSeconds = 0; c.intakeP = 0; c.intakeC = 0; c.state = ColonyState.ACTIVE; c.dryness = 0;
        }
      });
      this.pendingAssign.splice(i, 1);
    }
  }

  /** Open sessions take the latest first contact, first bite and alive-weighted h of their lane. */
  private updateSessions(colonies: readonly ColonyRecord[]): void {
    if (this.laneSessions.length === 0) return;
    const k = this.size / this.labelDown.w;
    const open = new Map<number, LaneSession>();
    for (const se of this.laneSessions) open.set(se.lane, se); // the last one per lane
    for (const [lane, se] of open) {
      se.contact = this.laneContact[lane] ?? -1;
      let bite = -1;
      for (const f of this.food) if (f.lane === lane && (f.firstBiteStep ?? -1) >= 0 && (bite < 0 || (f.firstBiteStep ?? -1) < bite)) bite = f.firstBiteStep ?? -1;
      se.bite = bite;
      let wS = 0; let hS = 0;
      for (const c of colonies) {
        if (laneAt(this.layout, (c.cx + 0.5) * k, (c.cy + 0.5) * k) !== lane) continue;
        const w = Math.max(1, c.alive); wS += w; hS += w * (c.h > 0 ? c.h : 1);
      }
      if (wS > 0) se.h = hS / wS;
    }
  }

  /**
   * Anticipation (Saigusa et al. 2008). Each colony keeps a bank of ANTIC_BANK oscillators with periods log spaced
   * from anticMinMin to anticMaxMin. A stress onset (cold or dry under the colony rising through 0.5) resets every
   * phase; an oscillator that completed about one cycle since the previous onset (round(dt / T) = 1) moves its memory M
   * by anticGain toward cos(2 pi dt / T)^2 (the others keep theirs); the onset then re-expresses M as the
   * amplitude A (A = max(A, M)). A decays over anticDecayCycles of the oscillator's own period, M over
   * anticMemoryHours. The colony slows by anticAmp * max_k A_k * exp(anticSharp * (cos(phase_k) - 1)), so it slows
   * at the expected pulse times, fading after 1 to 3 cycles, and one later pulse brings the slowdowns back.
   */
  private updateAnticipation(colonies: readonly ColonyRecord[], events: readonly ColonyEvent[], tSec: number, dtSec: number): void {
    const p = this.params[0]!;
    this.anticSlow.fill(0);
    if (p.anticipation > 0.5) {
      const periods = anticPeriods(p.anticMinMin, p.anticMaxMin);
      for (const e of events) {
        if (e.type !== 'split') continue;
        const par = this.antic.get(e.parent);
        if (!par) continue;
        for (const ch of e.children) if (!this.antic.has(ch)) this.antic.set(ch, { tLast: par.tLast, A: par.A.slice(), M: par.M.slice(), prevStress: par.prevStress, onsets: par.onsets });
      }
      const seen = new Set<number>();
      for (const c of colonies) {
        seen.add(c.id);
        const stress = this.stressUnder(c);
        let st = this.antic.get(c.id);
        if (!st) { st = { tLast: -Infinity, A: new Float64Array(ANTIC_BANK), M: new Float64Array(ANTIC_BANK), prevStress: stress, onsets: 0 }; this.antic.set(c.id, st); }
        const memK = Math.exp(-dtSec / Math.max(1, p.anticMemoryHours * 3600));
        for (let j = 0; j < ANTIC_BANK; j++) {
          st.A[j] = (st.A[j] ?? 0) * Math.exp(-dtSec / Math.max(1, p.anticDecayCycles * (periods[j] ?? 1)));
          st.M[j] = (st.M[j] ?? 0) * memK;
        }
        if (stress >= 0.5 && st.prevStress < 0.5) anticOnset(st, tSec, periods, p.anticGain);
        st.prevStress = stress;
        if (Number.isFinite(st.tLast) && c.slot > 0 && c.slot < ANTIC_WORDS) {
          let s = 0;
          for (let j = 0; j < ANTIC_BANK; j++) {
            const th = (2 * Math.PI * (tSec - st.tLast)) / (periods[j] ?? 1);
            s = Math.max(s, (st.A[j] ?? 0) * Math.exp(p.anticSharp * (Math.cos(th) - 1)));
          }
          this.anticSlow[c.slot] = Math.min(0.95, p.anticAmp * s);
        }
      }
      for (const id of [...this.antic.keys()]) if (!seen.has(id)) this.antic.delete(id);
    }
    this.device.queue.writeBuffer(this.tableBuf, (this.foodBalOffset + MAX_FOOD) * 4, this.anticSlow);
  }

  /** Cold or dry stress under a colony (0..1): max(0.5 - temperature, humidityRef - humidity) / anticStress. */
  private stressUnder(c: ColonyRecord): number {
    const p = this.params[0]!;
    const hum = this.humidityUnder(c);
    const temp = this.coarseUnder(this.temperature, c);
    return Math.min(1, Math.max(0, Math.max(0.5 - temp, p.humidityRef - hum) / Math.max(1e-6, p.anticStress)));
  }

  /** Lane of a colony (by its centroid). */
  private laneOfColony(c: ColonyRecord): number {
    const k = this.size / this.labelDown.w;
    return laneAt(this.layout, (c.cx + 0.5) * k, (c.cy + 0.5) * k);
  }

  /** Mean light under each colony's and each lane's agents since the last update (from the per-slot dose counters). */
  private updateLight(colonies: readonly ColonyRecord[], lightDelta: Float64Array, dtSteps: number): void {
    this.slotLight.fill(0);
    const dose = new Float64Array(this.laneLight.length);
    const steps = new Float64Array(this.laneLight.length);
    for (const c of colonies) {
      if (c.slot <= 0 || c.slot >= 64 || dtSteps <= 0) continue;
      const as = Math.max(1, c.alive * dtSteps);
      this.slotLight[c.slot] = Math.min(1, (lightDelta[c.slot] ?? 0) / as);
      const l = this.laneOfColony(c);
      if (l < dose.length) { dose[l] = (dose[l] ?? 0) + (lightDelta[c.slot] ?? 0); steps[l] = (steps[l] ?? 0) + as; }
    }
    for (let l = 0; l < this.laneLight.length; l++) this.laneLight[l] = (steps[l] ?? 0) > 0 ? Math.min(1, (dose[l] ?? 0) / (steps[l] ?? 1)) : 0;
  }

  /**
   * Food choice (choiceMode lanes, level 9, D8): each food of a lane that has not committed yet accumulates evidence,
   * its lead in share of the lane's agent-steps over the best rival food times sim hours (accumulateEvidence); the lane
   * commits to the first food whose evidence reaches commitEvidence / (1 + lightCommit * light) (light: mean light
   * under the lane's agents). Recorded in `choices`; the food preferences then pull the mold onto the chosen food
   * (updateFoodBalance, choicePreference).
   */
  private updateChoices(colonies: readonly ColonyRecord[], dtSteps: number, dtH: number, stepAtRead: number): void {
    if (dtSteps <= 0 || !this.params.some((q) => q.choiceMode > 0.5)) return;
    const agentSteps = new Float64Array(this.laneLight.length);
    for (const c of colonies) {
      const l = this.laneOfColony(c);
      if (l < agentSteps.length) agentSteps[l] = (agentSteps[l] ?? 0) + Math.max(0, c.alive) * dtSteps;
    }
    for (let l = 0; l < agentSteps.length; l++) {
      const p = this.params[l] ?? this.params[0]!;
      if (p.choiceMode <= 0.5 || this.laneCommitted.has(l) || (agentSteps[l] ?? 0) <= 0) continue;
      const foods = this.food.filter((f) => f.lane === l);
      if (foods.length === 0) continue;
      // Intake rate per food (bites times quality) as a share of the lane's agent-steps: what the forager earns there.
      const shares = foods.map((f) => ((f.recentBites ?? 0) * f.quality) / (agentSteps[l] ?? 1));
      const presence = foods.map((f) => (f.recentBites ?? 0) / (agentSteps[l] ?? 1));
      const light = this.laneLight[l] ?? 0;
      // Perception noise of the patch assessment; light stress raises it with the agents' sensing noise.
      const noise = p.choiceNoise * (1 + p.lightSenseNoise * light);
      const gauss = foods.map((f) => hashGauss(this.seed, stepAtRead, f.id));
      const ev = accumulateEvidence(foods.map((f) => this.foodEvidence.get(f.id) ?? 0), shares, dtH, noise, presence, gauss);
      foods.forEach((f, i) => this.foodEvidence.set(f.id, ev[i] ?? 0));
      const thr = commitThreshold(p.commitEvidence, p.lightCommit, light);
      const k = pickCommit(ev, thr);
      if (k < 0) continue;
      const f = foods[k]!;
      const bestQuality = Math.max(...foods.map((g) => g.quality));
      this.laneCommitted.set(l, f.id);
      this.choices.push({ lane: l, food: f.id, step: stepAtRead, quality: f.quality, bestQuality, best: f.quality >= bestQuality - 1e-9, share: shares[k] ?? 0, evidence: ev[k] ?? 0, threshold: thr, light });
    }
  }

  /**
   * Sporulation (D10): a colony's light clock runs while it is starved (sporeStarveHours without food) and lit (mean
   * light under its agents at least sporeLight), and back down otherwise (sporeClock). At sporeLightHours an ACTIVE
   * colony of at least sporeMinAgents turns SPORULATING (frozen like a sclerotium, terminal) and is queued for its
   * fruiting-body positions (emitFruiting, after this update).
   */
  private updateSporulation(colonies: readonly ColonyRecord[], events: readonly ColonyEvent[], dtH: number, stepAtRead: number): void {
    const p = this.params[0]!;
    for (const e of events) {
      if (e.type !== 'split') continue;
      const v = this.sporeClocks.get(e.parent);
      if (v !== undefined) for (const ch of e.children) if (!this.sporeClocks.has(ch)) this.sporeClocks.set(ch, v);
    }
    const seen = new Set<number>();
    for (const c of colonies) {
      seen.add(c.id);
      if (p.sporulation <= 0.5 || c.state !== ColonyState.ACTIVE) continue;
      const starved = c.starveSeconds / 3600 >= p.sporeStarveHours;
      const lit = (this.slotLight[c.slot] ?? 0) >= p.sporeLight;
      const clock = sporeClock(this.sporeClocks.get(c.id) ?? 0, starved, lit, dtH);
      this.sporeClocks.set(c.id, clock);
      if (clock >= p.sporeLightHours && c.alive >= p.sporeMinAgents && c.slot > 0) {
        c.state = ColonyState.SPORULATING;
        this.pendingSpores.push({ colony: c.id, slot: c.slot, lane: this.laneOfColony(c), t: stepAtRead });
      }
    }
    for (const id of [...this.sporeClocks.keys()]) if (!seen.has(id)) this.sporeClocks.delete(id);
  }

  /** Fruiting-body positions for the colonies that just sporulated: junctions of their visible network (N/4 thickness readback). */
  private async emitFruiting(): Promise<void> {
    const list = this.pendingSpores.splice(0);
    const th = await this.readThickness(4, true);
    const lw = this.labelDown.w; const k = lw / th.w;
    const slots = this.lastSlotGrid;
    const max = Math.max(1, Math.round(this.params[0]!.sporeMaxBodies));
    for (const s of list) {
      const inside = (x: number, y: number): boolean => !slots || (slots[Math.floor(y * k) * lw + Math.floor(x * k)] ?? 0) === s.slot;
      const points = fruitingPoints(th.grid, th.w, inside, max);
      this.sporulations.push({ t: s.t, colony: s.colony, lane: s.lane, points });
    }
  }

  /** Sporulations not yet taken (the look build plants fruiting bodies at their points). */
  takeSporulations(): Sporulation[] {
    const out = this.sporulations.slice(this.sporeTaken);
    this.sporeTaken = this.sporulations.length;
    return out;
  }

  /** Anticipation memory of a colony (for the UI and tests): onsets seen and the strongest remembered period (sim s). */
  anticipationOf(colonyId: number): { onsets: number; period: number; memory: number } | null {
    const st = this.antic.get(colonyId);
    if (!st) return null;
    const p = this.params[0]!;
    const periods = anticPeriods(p.anticMinMin, p.anticMaxMin);
    let j = 0;
    for (let i = 1; i < ANTIC_BANK; i++) if ((st.M[i] ?? 0) > (st.M[j] ?? 0)) j = i;
    return { onsets: st.onsets, period: periods[j] ?? 0, memory: st.M[j] ?? 0 };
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

  // ---------- persistence (M7, The Blob; src/core/save) ----------

  /**
   * Every GPU buffer that holds dish state, for core/save captureGpu and restoreGpu: both field arenas,
   * the agent SoA, counters, free list and birth queue, the step words, the colony table (with the per-cell
   * occupancy and food preferences) and the food list. Params and layout are rebuilt from the CPU side.
   */
  persistBuffers(): { name: string; buffer: GPUBuffer }[] {
    const a = this.agents;
    return [
      { name: 'gpu.fieldsF32', buffer: this.fields.arenaF32 }, { name: 'gpu.fieldsU32', buffer: this.fields.arenaU32 },
      { name: 'gpu.agentPos', buffer: a.pos }, { name: 'gpu.agentHeading', buffer: a.heading }, { name: 'gpu.agentState', buffer: a.state },
      { name: 'gpu.agentCounters', buffer: a.counters }, { name: 'gpu.agentFree', buffer: a.freeList }, { name: 'gpu.agentBirths', buffer: a.births },
      { name: 'gpu.simState', buffer: this.simState }, { name: 'gpu.table', buffer: this.tableBuf }, { name: 'gpu.food', buffer: this.foodBuf },
    ];
  }

  /** CPU-side keys saved by persistCpu (public and private fields of this class). */
  private static readonly PERSIST_KEYS = [
    'stepIndex', 'frontWindowSteps', 'labelThreshold', 'alivePerSlot', 'aliveTotal', 'lastLabelingStep', 'birthsFailed',
    'humidity', 'laneIntake', 'temperature', 'laneHunger', 'laneMove', 'laneAgentSteps', 'bridges', 'laneSessions', 'pulseLog',
    'slotLight', 'laneLight', 'choices', 'sporulations', 'anticSlow', 'food', 'params',
    'lastUpdateStep', 'prevRepel', 'prevLight', 'laneCommitted', 'foodEvidence', 'sporeClocks', 'pendingSpores', 'sporeTaken',
    'prevMove', 'prevSteps', 'lastBridgePaint', 'fuseStrips', 'pulse', 'pendingAssign', 'antic', 'needsLabel', 'lastLabelStep',
    'nextFoodId', 'solverStamp', 'pendingInitialBudget', 'balSent', 'lastSlotGrid',
  ] as const;

  /** Everything on the CPU the dish needs to resume exactly (plain values, typed arrays, Maps; see core/save codec). */
  persistCpu(): Record<string, unknown> {
    const self = this as unknown as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const k of PhysarumSim.PERSIST_KEYS) out[k] = self[k];
    out.tracker = this.tracker.persist();
    return out;
  }

  /**
   * Restores persistCpu output into this sim (built with the same size, capacity, lanes and seed). Call
   * restoreGpu with persistBuffers() too; then params, layout, humidity, temperature and food are
   * re-uploaded on the next step.
   */
  restoreCpu(s: Readonly<Record<string, unknown>>, assign: (target: object, data: Readonly<Record<string, unknown>>, keys: readonly string[]) => void): void {
    const params = s.params as Params[] | undefined;
    if (params && params.length !== this.params.length) throw new Error(`restore: ${params.length} lanes saved, this dish has ${this.params.length}`);
    const keys = PhysarumSim.PERSIST_KEYS.filter((k) => k !== 'params' && k !== 'food' && k !== 'laneIntake');
    assign(this, s, keys);
    if (params) params.forEach((p, i) => Object.assign(this.params[i]!, p));
    if (Array.isArray(s.food)) { this.food.length = 0; this.food.push(...(s.food as FoodObject[])); }
    if (Array.isArray(s.laneIntake)) (s.laneIntake as LaneIntake[]).forEach((v, i) => { if (this.laneIntake[i]) Object.assign(this.laneIntake[i]!, v); });
    if (s.tracker) this.tracker.restore(s.tracker as Record<string, unknown>);
    this.lastLabeling = null;
    this.updating = false;
    this.humidityDirty = true; this.temperatureDirty = true; this.foodDirty = true;
    this.writeLayout(); this.writeParams();
  }

  /** Re-uploads the colony table from the tracker (after a state transfer between dish resolutions, rescale.ts). */
  syncTable(): void { this.uploadTable(this.tracker.colonies); }

  /**
   * Moves the clock on by `steps` (rounded to even, so the per-slot alive banks keep their parity) without
   * stepping: for a dish where nothing moves (every colony a sclerotium; The Blob's catch-up). Colony
   * starvation clocks, oscillators and budgets advance as an update would; first-colonized stamps simply age.
   */
  advanceClock(steps: number): void {
    const n = Math.max(0, Math.round(steps / 2) * 2);
    if (n === 0) return;
    const p = this.params[0]!;
    const dtSec = n * p.secondsPerStep;
    this.stepIndex += n; this.lastUpdateStep += n;
    if (this.lastLabelStep >= 0) this.lastLabelStep += n;
    if (this.lastLabelingStep >= 0) this.lastLabelingStep += n;
    for (const c of this.tracker.colonies) {
      c.starveSeconds += dtSec;
      c.oscPhase = (c.oscPhase + (2 * Math.PI * dtSec) / Math.max(1, c.oscPeriod)) % (2 * Math.PI);
      c.massBudget = Math.max(1, c.massBudget * Math.exp(-p.metabolicPerHour * dtSec / 3600));
    }
    this.device.queue.writeBuffer(this.simState, 0, new Uint32Array([this.stepIndex]));
    this.uploadTable(this.tracker.colonies);
  }

  /**
   * Agar drying (The Blob): moves the humidity mirror toward `target` by `frac` (0..1) everywhere, then
   * re-uploads it. Water the player drips fades back to the dish's base humidity this way.
   */
  relaxHumidity(target: number, frac: number): void {
    const f = Math.max(0, Math.min(1, frac));
    if (f <= 0) return;
    for (let i = 0; i < this.humidity.length; i++) this.humidity[i] = this.humidity[i]! + (target - this.humidity[i]!) * f;
    this.humidityDirty = true;
  }

  destroy(): void {
    for (const td of this.thickDowns.values()) { td.buf.destroy(); td.staging.destroy(); td.ubuf.destroy(); }
    for (const c of this.chanDowns.values()) { c.d.buffer.destroy(); c.staging.destroy(); }
    this.fields.destroy(); this.ops.destroy(); this.agents.destroy(); this.thickness.destroy(); this.viewTex?.destroy(); for (const b of this.viewUniforms) b.destroy();
    for (const b of [this.layoutBuf, this.prmBuf, this.simState, this.tableBuf, this.foodBuf, this.cutBuf, this.cutRBuf, this.staging, this.labelDown.buffer, this.labelStaging]) b.destroy();
  }
}

/**
 * Nutrient hunger: a food is corrective for intake (P, C) when it lies on the far side of the target ratio from the
 * intake (protein fractions r and x either side of t), so eating it moves the intake toward the target.
 */
export function isCorrective(P: number, C: number, r: number, target: number, prior: number): boolean {
  const t = target / (1 + target);
  const tot = P + C + prior;
  if (!(tot > 0)) return false;
  const x = (P + prior * t) / tot;
  return (r - t) * (t - x) > 0;
}

/** Oscillator bank periods in sim seconds, ANTIC_BANK of them log spaced from minMin to maxMin sim minutes. */
export function anticPeriods(minMin: number, maxMin: number, n = ANTIC_BANK): Float64Array {
  const lo = Math.max(1e-3, Math.min(minMin, maxMin)) * 60; const hi = Math.max(minMin, maxMin) * 60;
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = lo * Math.pow(hi / lo, n > 1 ? i / (n - 1) : 0);
  return out;
}

/** A stress onset at tSec: reinforce the oscillators that matched the interval since the last onset, reset phases, re-express memory. */
export function anticOnset(st: { tLast: number; A: Float64Array; M: Float64Array; onsets: number }, tSec: number, periods: Float64Array, gain: number): void {
  if (Number.isFinite(st.tLast) && tSec > st.tLast) {
    const dt = tSec - st.tLast;
    for (let j = 0; j < periods.length; j++) {
      // Only oscillators that ran about one cycle since the last onset learn from this interval: their memory moves
      // toward the match cos(2 pi dt / T)^2. Others are left alone (a long quiet spell does not erase the rhythm).
      const cyc = dt / (periods[j] ?? 1);
      if (Math.round(cyc) !== 1) continue;
      const c = Math.max(0, Math.cos(2 * Math.PI * cyc));
      const m = st.M[j] ?? 0;
      st.M[j] = m + gain * (c * c - m);
    }
  }
  st.tLast = tSec;
  st.onsets++;
  for (let j = 0; j < periods.length; j++) st.A[j] = Math.max(st.A[j] ?? 0, st.M[j] ?? 0);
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
