// Scenario kind `physarum` for the QA harness (M1_DESIGN section 13).
//
// params (all positions in dish units, 0..1 across the field; one lane):
//   fieldSize        N (default 1024)
//   capacity         agent capacity (default 1000000)
//   dishMm           physical dish diameter, reported in meta only (default 90)
//   secondsPerStep   overrides the parameter of the same name
//   strain           only "default" exists in M1 (no strains.json yet)
//   overrides        { paramKey: number } over the defaults (unknown keys are an error)
//   inoculum         { x, y, radius, agents } or a list of them
//   food             [{ x, y, radius, P, C }]
//   paint            [FieldPainter] applied once at setup
//   humidity         mean humidity at start (default 0.8)
//   labelThreshold   colony labeling threshold (sim default when absent)
//   labelEverySteps  relabel colonies at least this often (default 100)
//   events           [{ tick, action, ... }] (see below)
//   foodNodes        [[x, y], ...] for D1
//   layout           M3 level layout from src/data (layouts.ts): "maze-nakagaki2000" or
//                    { id: "tokyo", oatRadius, hubRadius, P, C, light, hubNutrient }; paints its barriers or
//                    light mask, places its food, and sets dishMm unless dishMm is given
//   readback         "density" (default, D1) or "thickness": the export's R channel (the visible
//                    thickness) reduced over readbackDiv x readbackDiv blocks (default 4, max unless
//                    readbackPool is "mean"), for D2 and D3
//   consolidate      ConsolidateOptions (consolidate.ts): runs the Tero solver on the visible network
//                    every everySteps steps in update(); needs overrides.guideSource 2 to steer agents
//   probes           [probe id, ...] recorded at every thickness readback into meta.probes
//   thicknessEverySteps  steps between thickness readbacks for probes (default: consolidate.everySteps or 500)
//
// Events, applied when the sim has completed exactly `tick` steps:
//   cut          { capsule: [x0, y0, x1, y1, r] }
//   paint        { painter: FieldPainter } or the painter fields inline
//   addFood      { x, y, radius, P, C }
//   water        { circle: [x, y, r], value? = 1 }  humidity raised (max) in a circle
//   setHumidity  { value }                         humidity set everywhere
//   layoutFood   {}                                the layout's later food (maze: the two food blocks)
//   setH         { line: [x0, y0, x1, y1], hLeft, hRight }
//                Sets habituation h of every colony by which side of the line its
//                centroid lies on. "Left" is the side where
//                (x1 - x0) * (cy - y0) - (y1 - y0) * (cx - x0) > 0, which for a
//                line drawn top to bottom (y grows downward) is the smaller-x side.
//                setH is CPU-only and needs fresh labels, so it is applied in
//                update() at the first update strictly after `tick` (an event at
//                the cut tick therefore sees the labels made after the cut).
// GPU events split step(n) so they land on the exact tick.
//
// readback(): the density field downsampled by 4 (max), N/4 squared f32, or the visible thickness
// (readback "thickness"), refreshed at the end of every step() call.
// meta(): see detectors/meta.ts (colony table, food, run history, merge log).

import { registerScenarioKind, type ScenarioContext, type ScenarioInstance } from '../../core/harness';
import type { FieldPainter } from '../../core/fields/ops.ts';
import { PhysarumSim, type Inoculum } from './sim.ts';
import { defaultParams, withOverrides } from './params.ts';
import type { ColonyEvent, ColonyUpdateResult } from './colonies/index.ts';
import {
  SIGNIFICANT_FRACTION, type ColonyRow, type HistoryEntry, type MergeColony, type MergeEntry, type PhysarumMeta, type SetHEntry,
} from './detectors/meta.ts';
import { registerPhysarumDetectors } from './detectors/index.ts';
import { loadLayout, mazeCorridorInoculum, type Layout } from './layouts.ts';
import { Consolidator, type ConsolidateOptions, type ConsolidateStats } from './consolidate.ts';
import { getProbe, type ProbeSample } from './probes.ts';

export const PHYSARUM_KIND = 'physarum';

const DOWNSAMPLE = 4;
const HISTORY_CAP = 20000;
const MERGE_CAP = 500;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function num(o: Record<string, unknown>, key: string, def?: number): number {
  const v = o[key];
  if (v === undefined && def !== undefined) return def;
  if (!isNum(v)) throw new Error(`${PHYSARUM_KIND}: ${key} must be a number`);
  return v;
}

function numArray(v: unknown, len: number, what: string): number[] {
  if (!Array.isArray(v) || v.length !== len || !v.every(isNum)) throw new Error(`${PHYSARUM_KIND}: ${what} must be ${len} numbers`);
  return v as number[];
}

interface ScenarioEvent {
  tick: number;
  action: 'cut' | 'paint' | 'addFood' | 'water' | 'setHumidity' | 'setH' | 'layoutFood';
  raw: Record<string, unknown>;
}

const ACTIONS = new Set(['cut', 'paint', 'addFood', 'water', 'setHumidity', 'setH', 'layoutFood']);

function parseEvents(v: unknown): ScenarioEvent[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw new Error(`${PHYSARUM_KIND}: events must be an array`);
  const out = v.map((e: unknown, i): ScenarioEvent => {
    if (!isObj(e) || !(Number.isSafeInteger(e.tick) && (e.tick as number) >= 0) || typeof e.action !== 'string' || !ACTIONS.has(e.action)) {
      throw new Error(`${PHYSARUM_KIND}: events[${i}] needs an integer tick >= 0 and an action in ${[...ACTIONS].join(', ')}`);
    }
    return { tick: e.tick as number, action: e.action as ScenarioEvent['action'], raw: e };
  });
  return out.sort((a, b) => a.tick - b.tick);
}

function parsePainter(o: Record<string, unknown>): FieldPainter {
  const p = isObj(o.painter) ? o.painter : o;
  if (typeof p.channel !== 'string' || !isObj(p.shape) || !isNum(p.value) || typeof p.mode !== 'string') {
    throw new Error(`${PHYSARUM_KIND}: painter needs channel, shape, value and mode`);
  }
  return p as unknown as FieldPainter;
}

function parseInoculum(v: unknown): Inoculum[] {
  const list = Array.isArray(v) ? v : v === undefined ? [] : [v];
  if (list.length === 0) throw new Error(`${PHYSARUM_KIND}: inoculum is required`);
  return list.flatMap((o: unknown): Inoculum[] => {
    if (!isObj(o)) throw new Error(`${PHYSARUM_KIND}: inoculum entries must be objects`);
    if (o.layout === 'corridors') return mazeCorridorInoculum(o);
    return [{ x: num(o, 'x'), y: num(o, 'y'), radius: num(o, 'radius'), agents: Math.round(num(o, 'agents')) }];
  });
}

class PhysarumScenario implements ScenarioInstance {
  readonly sim: PhysarumSim;
  private readonly device: GPUDevice;
  private readonly down: ReturnType<PhysarumSim['ops']['downsampler']>;
  private readonly gpuEvents: ScenarioEvent[];
  private readonly cpuEvents: ScenarioEvent[];
  private readonly labelEverySteps: number;
  private readonly dishMm: number;
  private readonly history: HistoryEntry[] = [];
  private readonly merges: MergeEntry[] = [];
  private readonly setHLog: SetHEntry[] = [];
  private prevIdGrid: Int32Array | null = null;
  private readonly layout: Layout | null;
  private readonly thickMode: boolean;
  private readonly readbackDiv: number;
  private readonly readbackMax: boolean;
  private readonly consolidator: Consolidator | null;
  private readonly foodWeights: number[] = [];
  private readonly probeIds: string[];
  private readonly probeData: Record<string, ProbeSample[]> = {};
  private readonly thicknessEvery: number;
  private lastThicknessStep = -Infinity;
  private readonly params: Readonly<Record<string, unknown>>;

  constructor({ gpu, config, seed }: ScenarioContext) {
    const p = config.params;
    this.params = p;
    this.device = gpu.device;
    this.layout = loadLayout(p.layout);
    const size = num(p, 'fieldSize', 1024);
    const capacity = num(p, 'capacity', 1_000_000);
    this.dishMm = num(p, 'dishMm', this.layout?.dishMm ?? 90);
    this.labelEverySteps = num(p, 'labelEverySteps', 100);
    const strain = p.strain ?? 'default';
    if (strain !== 'default') throw new Error(`${PHYSARUM_KIND}: unknown strain "${String(strain)}" (only "default" in M1)`);
    const { params, unknown } = withOverrides(defaultParams(), isObj(p.overrides) ? p.overrides : undefined);
    if (unknown.length) throw new Error(`${PHYSARUM_KIND}: unknown or non-numeric overrides: ${unknown.join(', ')}`);
    if (p.secondsPerStep !== undefined) params.secondsPerStep = num(p, 'secondsPerStep');

    this.sim = new PhysarumSim(this.device, {
      size, capacity, seed, params, humidity: num(p, 'humidity', 0.8),
      ...(p.labelThreshold !== undefined ? { labelThreshold: num(p, 'labelThreshold') } : {}),
    });
    this.sim.seedInoculum(parseInoculum(p.inoculum));
    if (this.layout) {
      for (const pt of this.layout.painters) this.sim.paint(pt);
      for (const f of this.layout.food) this.addFood(f.x, f.y, f.radius, f.P, f.C, f.weight);
    }
    if (p.food !== undefined) {
      if (!Array.isArray(p.food)) throw new Error(`${PHYSARUM_KIND}: food must be an array`);
      for (const f of p.food) {
        if (!isObj(f)) throw new Error(`${PHYSARUM_KIND}: food entries must be objects`);
        this.addFood(num(f, 'x'), num(f, 'y'), num(f, 'radius'), num(f, 'P'), num(f, 'C'), num(f, 'weight', 1));
      }
    }
    if (p.paint !== undefined) {
      if (!Array.isArray(p.paint)) throw new Error(`${PHYSARUM_KIND}: paint must be an array`);
      for (const pt of p.paint) {
        if (!isObj(pt)) throw new Error(`${PHYSARUM_KIND}: paint entries must be objects`);
        this.sim.paint(parsePainter(pt));
      }
    }
    const events = parseEvents(p.events);
    for (const e of events) this.validateEvent(e);
    this.gpuEvents = events.filter((e) => e.action !== 'setH');
    this.cpuEvents = events.filter((e) => e.action === 'setH');
    // Max over each 4x4 block: thin tubes hold sparse agents (soft exclusion, cellCap 1), so a mean washes them out.
    this.down = this.sim.ops.downsampler('density', DOWNSAMPLE, p.readbackPool === 'mean' ? 'mean' : 'max');
    this.thickMode = p.readback === 'thickness';
    if (p.readback !== undefined && p.readback !== 'density' && p.readback !== 'thickness') throw new Error(`${PHYSARUM_KIND}: readback must be "density" or "thickness"`);
    this.readbackDiv = num(p, 'readbackDiv', DOWNSAMPLE);
    this.readbackMax = p.readbackPool !== 'mean';
    if (p.consolidate !== undefined) {
      if (!isObj(p.consolidate)) throw new Error(`${PHYSARUM_KIND}: consolidate must be an object`);
      const c = p.consolidate as ConsolidateOptions;
      this.consolidator = new Consolidator({ ...c, readbackDiv: this.readbackDiv, readbackMax: this.readbackMax, foodWeights: this.foodWeights }, seed);
    } else {
      this.consolidator = null;
    }
    if (p.probes !== undefined && !(Array.isArray(p.probes) && p.probes.every((x) => typeof x === 'string'))) throw new Error(`${PHYSARUM_KIND}: probes must be a list of probe ids`);
    this.probeIds = (p.probes as string[] | undefined) ?? [];
    for (const id of this.probeIds) {
      if (!getProbe(id)) throw new Error(`${PHYSARUM_KIND}: unknown probe "${id}"`);
      this.probeData[id] = [];
    }
    this.thicknessEvery = num(p, 'thicknessEverySteps', this.consolidator?.opts.everySteps ?? 500);
    this.hookTracker();
  }

  private addFood(x: number, y: number, radius: number, P: number, C: number, weight = 1): void {
    this.sim.addFood(x, y, radius, P, C);
    this.foodWeights.push(weight);
  }

  private validateEvent(e: ScenarioEvent): void {
    const r = e.raw;
    switch (e.action) {
      case 'cut': numArray(r.capsule, 5, 'cut.capsule'); break;
      case 'paint': parsePainter(r); break;
      case 'addFood': for (const k of ['x', 'y', 'radius', 'P', 'C']) num(r, k); break;
      case 'water': numArray(r.circle, 3, 'water.circle'); if (r.value !== undefined) num(r, 'value'); break;
      case 'setHumidity': num(r, 'value'); break;
      case 'setH': numArray(r.line, 4, 'setH.line'); num(r, 'hLeft'); num(r, 'hRight'); break;
      case 'layoutFood': if (!this.layout) throw new Error(`${PHYSARUM_KIND}: layoutFood needs a layout`); break;
    }
  }

  private applyGpuEvent(e: ScenarioEvent): void {
    const r = e.raw;
    const sim = this.sim;
    switch (e.action) {
      case 'cut': {
        const [x0, y0, x1, y1, rad] = numArray(r.capsule, 5, 'cut.capsule') as [number, number, number, number, number];
        sim.cut(x0, y0, x1, y1, rad);
        break;
      }
      case 'paint': sim.paint(parsePainter(r)); break;
      case 'addFood': this.addFood(num(r, 'x'), num(r, 'y'), num(r, 'radius'), num(r, 'P'), num(r, 'C'), num(r, 'weight', 1)); break;
      case 'layoutFood': for (const f of this.layout?.laterFood ?? []) this.addFood(f.x, f.y, f.radius, f.P, f.C, f.weight); break;
      case 'water': {
        const [x, y, rad] = numArray(r.circle, 3, 'water.circle') as [number, number, number];
        sim.paint({ channel: 'humidity', shape: { circle: [x, y, rad] }, value: num(r, 'value', 1), mode: 'max' });
        break;
      }
      case 'setHumidity': sim.paint({ channel: 'humidity', shape: { circle: [0.5, 0.5, 2] }, value: num(r, 'value'), mode: 'set' }); break;
      case 'setH': break;
    }
  }

  step(n: number): void {
    let remaining = n;
    while (remaining > 0) {
      // Events due now (after exactly stepIndex steps). Each submits its own work after the steps before it.
      while (this.gpuEvents.length > 0 && (this.gpuEvents[0]?.tick ?? Infinity) <= this.sim.stepIndex) {
        const e = this.gpuEvents.shift();
        if (e) this.applyGpuEvent(e);
      }
      const next = this.gpuEvents[0]?.tick ?? Infinity;
      const k = Math.max(1, Math.min(remaining, next - this.sim.stepIndex));
      const enc = this.device.createCommandEncoder({ label: `physarum-x${k}` });
      this.sim.encodeSteps(enc, k);
      remaining -= k;
      if (remaining === 0) {
        if (this.thickMode) this.sim.encodeThicknessDown(enc, this.readbackDiv, this.readbackMax);
        else this.down.encode(enc);
      }
      this.device.queue.submit([enc.finish()]);
    }
  }

  readback() {
    if (this.thickMode) {
      // The same buffer every call (encodeThicknessDown reuses it for a fixed block size), filled at the
      // end of step(); before the first step it is filled here.
      const enc = this.device.createCommandEncoder();
      const d = this.sim.encodeThicknessDown(enc, this.readbackDiv, this.readbackMax);
      if (this.sim.stepIndex === 0) this.device.queue.submit([enc.finish()]);
      return { buffer: d.buffer, byteLength: d.bytes };
    }
    return { buffer: this.down.buffer, byteLength: this.down.bytes };
  }

  async update(): Promise<void> {
    const sim = this.sim;
    await sim.update({ labelEverySteps: this.labelEverySteps });
    await this.thicknessWork();
    while (this.cpuEvents.length > 0 && (this.cpuEvents[0]?.tick ?? Infinity) < sim.stepIndex) {
      const e = this.cpuEvents.shift();
      if (e) this.applySetH(e);
    }
    this.pushHistory();
  }

  /**
   * Wraps sim.tracker.update (a public method on the public tracker) to see
   * each labeling: the old records, the new labels and the tracker's events.
   * PhysarumSim.update() drops the events, so this is the only way to learn
   * which colonies merged and with what share. The sim API could expose the
   * last ColonyUpdateResult instead (reported to the orchestrator).
   */
  private hookTracker(): void {
    const tracker = this.sim.tracker;
    const orig = tracker.update.bind(tracker);
    tracker.update = (labels, components, opts = {}) => {
      const pre = tracker.colonies.map((c) => ({ id: c.id, slot: c.slot, cells: c.cells, alive: c.alive, h: c.h }));
      const res = orig(labels, components, opts);
      try {
        this.onLabeling(pre, labels, components.map((c) => c.cells), opts.alivePerSlot ?? null, res);
      } catch (e) {
        console.error(`[physarum scenario] merge bookkeeping failed: ${e instanceof Error ? e.message : String(e)}`);
      }
      return res;
    };
  }

  /**
   * Logs every merge with the exact weights the design specifies: each parent
   * contributes its alive count (the GPU count the tracker just applied, or
   * its cells when that is 0) times the share of its area that went into the
   * merged component (its overlapping new components split it by cell count).
   */
  private onLabeling(
    pre: { id: number; slot: number; cells: number; alive: number; h: number }[],
    labels: Int32Array,
    compCells: number[],
    alivePerSlot: ArrayLike<number> | null,
    res: ColonyUpdateResult,
  ): void {
    const n = labels.length;
    // New label -> new colony id (via the slot grid the tracker returns).
    const idBySlot = new Map<number, number>();
    for (const c of res.colonies) if (c.slot > 0) idBySlot.set(c.slot, c.id);
    const labelToId = new Map<number, number>();
    for (let i = 0; i < n; i++) {
      const l = labels[i] as number;
      if (l && !labelToId.has(l)) labelToId.set(l, idBySlot.get(res.slotGrid[i] as number) ?? 0);
    }
    const prev = this.prevIdGrid && this.prevIdGrid.length === n ? this.prevIdGrid : null;
    const merges = res.events.filter((e): e is Extract<ColonyEvent, { type: 'merge' }> => e.type === 'merge');
    if (prev && merges.length > 0) {
      // Old id -> set of new labels it overlaps.
      const overlaps = new Map<number, Set<number>>();
      for (let i = 0; i < n; i++) {
        const l = labels[i] as number; const o = prev[i] as number;
        if (!l || !o) continue;
        let set = overlaps.get(o);
        if (!set) { set = new Set(); overlaps.set(o, set); }
        set.add(l);
      }
      const preById = new Map(pre.map((c) => [c.id, c]));
      for (const m of merges) {
        const childRec = res.colonies.find((c) => c.id === m.child);
        const childLabel = [...labelToId.entries()].find(([, id]) => id === m.child)?.[0];
        if (!childRec || childLabel === undefined) continue;
        const childCells = compCells[childLabel - 1] ?? 0;
        const parents: MergeColony[] = [];
        for (const pid of m.parents) {
          const p = preById.get(pid);
          const kids = overlaps.get(pid);
          if (!p || !kids) continue;
          let total = 0;
          for (const l of kids) total += compCells[l - 1] ?? 0;
          const fraction = total > 0 ? childCells / total : 1 / kids.size;
          const refreshed = alivePerSlot && p.slot > 0 && p.slot < alivePerSlot.length ? (alivePerSlot[p.slot] as number) : p.alive;
          const base = refreshed > 0 ? refreshed : p.cells;
          parents.push({ id: pid, h: p.h, alive: base * fraction });
        }
        this.merges.push({ t: this.sim.stepIndex, child: { id: childRec.id, h: childRec.h, alive: childRec.alive }, parents });
        if (this.merges.length > MERGE_CAP) this.merges.splice(0, this.merges.length - MERGE_CAP);
      }
    }
    const grid = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      const l = labels[i] as number;
      if (l) grid[i] = labelToId.get(l) ?? 0;
    }
    this.prevIdGrid = grid;
  }

  /** Thickness readback for probes and the consolidation solver (GPU idle). */
  private async thicknessWork(): Promise<void> {
    const sim = this.sim;
    const consolidateDue = this.consolidator?.due(sim) ?? false;
    const probesDue = this.probeIds.length > 0 && sim.stepIndex - this.lastThicknessStep >= this.thicknessEvery;
    if (!consolidateDue && !probesDue) return;
    const th = await sim.readThickness(this.readbackDiv, this.readbackMax);
    this.lastThicknessStep = th.step;
    for (const id of this.probeIds) {
      const fn = getProbe(id);
      const series = this.probeData[id];
      if (!fn || !series) continue;
      try { series.push({ t: th.step, v: fn(th, this.params) }); } catch (e) { console.error(`[physarum scenario] probe ${id} failed: ${e instanceof Error ? e.message : String(e)}`); }
      if (series.length > HISTORY_CAP) series.shift();
    }
    if (consolidateDue && this.consolidator) await this.consolidator.run(sim, th);
  }

  private applySetH(e: ScenarioEvent): void {
    const [x0, y0, x1, y1] = numArray(e.raw.line, 4, 'setH.line') as [number, number, number, number];
    const hLeft = num(e.raw, 'hLeft');
    const hRight = num(e.raw, 'hRight');
    const lw = this.sim.size / 8; // label grid width
    const entry: SetHEntry = { t: this.sim.stepIndex, hLeft, hRight, assigned: [] };
    for (const c of this.sim.tracker.colonies) {
      const cx = c.cx / lw;
      const cy = c.cy / lw;
      const cross = (x1 - x0) * (cy - y0) - (y1 - y0) * (cx - x0);
      const side = cross > 0 ? 'left' : 'right';
      c.h = side === 'left' ? hLeft : hRight;
      entry.assigned.push({ id: c.id, h: c.h, side });
    }
    this.setHLog.push(entry);
  }

  private significantCount(): number {
    const cols = this.sim.tracker.colonies;
    const total = cols.reduce((s, c) => s + c.cells, 0);
    if (total <= 0) return 0;
    return cols.filter((c) => c.cells >= SIGNIFICANT_FRACTION * total).length;
  }

  private pushHistory(): void {
    const sim = this.sim;
    let big: { state: number; alive: number } | null = null;
    for (const c of sim.tracker.colonies) if (!big || c.alive > big.alive) big = c;
    const e: HistoryEntry = { t: sim.stepIndex, s: big ? big.state : -1, a: sim.aliveTotal, n: this.significantCount() };
    const last = this.history[this.history.length - 1];
    if (last && last.t === e.t) { this.history[this.history.length - 1] = e; return; }
    if (this.history.length >= HISTORY_CAP) return;
    this.history.push(e);
  }

  meta(): Record<string, unknown> {
    const sim = this.sim;
    const lw = sim.size / 8;
    const colonies: ColonyRow[] = sim.tracker.colonies.map((c) => ({
      id: c.id, slot: c.slot, cells: c.cells, alive: c.alive, massBudget: c.massBudget, h: c.h, state: c.state, cx: c.cx / lw, cy: c.cy / lw,
    }));
    const food = sim.food.map((f) => ({
      id: f.id, x: f.x / sim.size, y: f.y / sim.size, remaining: (f.P + f.C) / Math.max(1e-9, f.P0 + f.C0),
    }));
    const cons = this.consolidator;
    const consolidation = cons ? {
      runs: cons.log.length, applied: cons.log.filter((s) => s.applied).length,
      firstApplied: cons.log.find((s) => s.applied)?.step ?? -1,
      msTotal: cons.log.reduce((a, s) => a + s.ms, 0),
      last: cons.log.slice(-5) as ConsolidateStats[],
    } : null;
    const m: PhysarumMeta & { dishMm: number; probes: Record<string, ProbeSample[]>; consolidation: typeof consolidation } = {
      step: sim.stepIndex, simSeconds: sim.simSeconds, aliveTotal: sim.aliveTotal, dishMm: this.dishMm,
      colonies, food, history: this.history, merges: this.merges, setH: this.setHLog, probes: this.probeData, consolidation,
    };
    return m as unknown as Record<string, unknown>;
  }

  destroy(): void {
    this.down.buffer.destroy();
    this.sim.destroy();
  }
}

let registered = false;

/** Registers the `physarum` scenario kind and its detectors (idempotent). */
export function registerPhysarumScenario(): void {
  if (registered) return;
  registered = true;
  registerScenarioKind(PHYSARUM_KIND, (ctx) => new PhysarumScenario(ctx));
  registerPhysarumDetectors();
}

registerPhysarumScenario();
