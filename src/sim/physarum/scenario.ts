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
//   lanes            dishes per side (default 1): lanes x lanes independent dishes in one field (core/lanes)
//   laneTemplate     { inoculum, food, paint } placed in every lane of every lane group, in dish units of the lane
//   laneGroups       [{ name, lanes: [lane, ...], overrides?, inoculum?, food?, paint? }]: trials of one condition;
//                    overrides take GPU parameters and the perLane CPU ones (the diet parameters). D4 and D5 judge
//                    groups by name. With laneGroups the top-level inoculum is optional.
//   laneFood         [{ lanes: [lane, ...], food: [...] }]: extra food per lane (dish units)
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
// meta(): see detectors/meta.ts (colony table, food with lane and first bite, run history, merge log, lanes and
// the cumulative intake per lane).

import { registerScenarioKind, type ScenarioContext, type ScenarioInstance } from '../../core/harness';
import type { PhysarumSim } from './sim.ts';
import type { ColonyEvent, ColonyUpdateResult } from './colonies/index.ts';
import {
  SIGNIFICANT_FRACTION, type ColonyRow, type FoodRow, type HistoryEntry, type IntakeEntry, type MergeColony, type MergeEntry, type PhysarumMeta,
  type SessionRow, type SpeedEntry,
} from './detectors/meta.ts';
import { registerPhysarumDetectors } from './detectors/index.ts';
import type { ConsolidateStats } from './consolidate.ts';
import { getProbe, type ProbeSample } from './probes.ts';
import { DOWNSAMPLE, PHYSARUM_KIND, PhysarumRun, num } from './run.ts';

export { PHYSARUM_KIND } from './run.ts';

const HISTORY_CAP = 20000;
const MERGE_CAP = 500;

class PhysarumScenario implements ScenarioInstance {
  readonly run: PhysarumRun;
  readonly sim: PhysarumSim;
  private readonly device: GPUDevice;
  private readonly down: ReturnType<PhysarumSim['ops']['downsampler']>;
  private readonly history: HistoryEntry[] = [];
  private readonly intakeHistory: IntakeEntry[] = [];
  private readonly speedHistory: SpeedEntry[] = [];
  private readonly lastMove: Float64Array;
  private readonly lastSteps: Float64Array;
  private readonly merges: MergeEntry[] = [];
  private prevIdGrid: Int32Array | null = null;
  private readonly thickMode: boolean;
  private readonly probeIds: string[];
  private readonly probeData: Record<string, ProbeSample[]> = {};
  private readonly thicknessEvery: number;
  private lastThicknessStep = -Infinity;
  private readonly params: Readonly<Record<string, unknown>>;

  constructor({ gpu, config, seed }: ScenarioContext) {
    const p = config.params;
    this.params = p;
    this.device = gpu.device;
    this.run = new PhysarumRun(this.device, p, seed);
    this.sim = this.run.sim;
    // Max over each 4x4 block: thin tubes hold sparse agents (soft exclusion, cellCap 1), so a mean washes them out.
    this.down = this.sim.ops.downsampler('density', DOWNSAMPLE, p.readbackPool === 'mean' ? 'mean' : 'max');
    this.thickMode = p.readback === 'thickness';
    if (p.readback !== undefined && p.readback !== 'density' && p.readback !== 'thickness') throw new Error(`${PHYSARUM_KIND}: readback must be "density" or "thickness"`);
    if (p.probes !== undefined && !(Array.isArray(p.probes) && p.probes.every((x) => typeof x === 'string'))) throw new Error(`${PHYSARUM_KIND}: probes must be a list of probe ids`);
    this.probeIds = (p.probes as string[] | undefined) ?? [];
    for (const id of this.probeIds) {
      if (!getProbe(id)) throw new Error(`${PHYSARUM_KIND}: unknown probe "${id}"`);
      this.probeData[id] = [];
    }
    this.thicknessEvery = num(p, 'thicknessEverySteps', this.run.consolidator?.opts.everySteps ?? 500);
    this.lastMove = new Float64Array(this.sim.laneMove.length);
    this.lastSteps = new Float64Array(this.sim.laneAgentSteps.length);
    this.hookTracker();
  }

  step(n: number): void {
    let remaining = n;
    const run = this.run;
    while (remaining > 0) {
      // Events due now (after exactly stepIndex steps). Each submits its own work after the steps before it.
      run.applyDueGpuEvents();
      const k = Math.max(1, Math.min(remaining, run.stepsToNextEvent()));
      const enc = this.device.createCommandEncoder({ label: `physarum-x${k}` });
      this.sim.encodeSteps(enc, k);
      remaining -= k;
      if (remaining === 0) {
        if (this.thickMode) this.sim.encodeThicknessDown(enc, run.readbackDiv, run.readbackMax);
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
      const d = this.sim.encodeThicknessDown(enc, this.run.readbackDiv, this.run.readbackMax);
      if (this.sim.stepIndex === 0) this.device.queue.submit([enc.finish()]);
      return { buffer: d.buffer, byteLength: d.bytes };
    }
    return { buffer: this.down.buffer, byteLength: this.down.bytes };
  }

  async update(): Promise<void> {
    const sim = this.sim;
    await sim.update({ labelEverySteps: this.run.labelEverySteps });
    await this.thicknessWork();
    this.run.applyDueCpuEvents();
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
        this.merges.push({ t: this.sim.stepIndex, bias: this.sim.tracker.hFuseBias, child: { id: childRec.id, h: childRec.h, alive: childRec.alive }, parents });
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
    const cons = this.run.consolidator;
    const consolidateDue = cons?.due(sim) ?? false;
    const probesDue = this.probeIds.length > 0 && sim.stepIndex - this.lastThicknessStep >= this.thicknessEvery;
    if (!consolidateDue && !probesDue) return;
    const th = await sim.readThickness(this.run.readbackDiv, this.run.readbackMax);
    this.lastThicknessStep = th.step;
    for (const id of this.probeIds) {
      const fn = getProbe(id);
      const series = this.probeData[id];
      if (!fn || !series) continue;
      try { series.push({ t: th.step, v: fn(th, this.params) }); } catch (e) { console.error(`[physarum scenario] probe ${id} failed: ${e instanceof Error ? e.message : String(e)}`); }
      if (series.length > HISTORY_CAP) series.shift();
    }
    if (consolidateDue && cons) await cons.run(sim, th);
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
    // Intake per lane, recorded only when some lane ate since the last entry.
    const lanes = sim.laneIntake.map((l): [number, number] => [l.P, l.C]);
    const prev = this.intakeHistory[this.intakeHistory.length - 1];
    const changed = !prev || lanes.some(([P, C], i) => P !== prev.lanes[i]?.[0] || C !== prev.lanes[i]?.[1]);
    if (changed && lanes.some(([P, C]) => P + C > 0) && this.intakeHistory.length < HISTORY_CAP) this.intakeHistory.push({ t: sim.stepIndex, lanes });
    // Locomotion per lane since the last entry (only when some lane measures it).
    if (sim.params.some((q) => q.measureSpeed > 0.5) && this.speedHistory.length < HISTORY_CAP) {
      const v = Array.from(sim.laneMove, (m, i) => {
        const dm = m - (this.lastMove[i] ?? 0); const ds = (sim.laneAgentSteps[i] ?? 0) - (this.lastSteps[i] ?? 0);
        return ds > 0 ? dm / ds : 0;
      });
      if (v.some((x) => x > 0)) this.speedHistory.push({ t: sim.stepIndex, v });
      this.lastMove.set(sim.laneMove); this.lastSteps.set(sim.laneAgentSteps);
    }
  }

  meta(): Record<string, unknown> {
    const sim = this.sim;
    const lw = sim.size / 8;
    const colonies: ColonyRow[] = sim.tracker.colonies.map((c) => ({
      id: c.id, slot: c.slot, cells: c.cells, alive: c.alive, massBudget: c.massBudget, h: c.h, state: c.state, cx: c.cx / lw, cy: c.cy / lw,
    }));
    const food: FoodRow[] = sim.food.map((f) => ({
      id: f.id, x: f.x / sim.size, y: f.y / sim.size, remaining: (f.P + f.C) / Math.max(1e-9, f.P0 + f.C0),
      lane: f.lane, firstBite: f.firstBite, P0: f.P0, C0: f.C0, bal: f.bal, quality: f.quality,
    }));
    const lanes = { side: sim.layout.side, groups: this.run.laneGroups, intake: sim.laneIntake.map((l) => ({ P: l.P, C: l.C })) };
    const cons = this.run.consolidator;
    const consolidation = cons ? {
      runs: cons.log.length, applied: cons.log.filter((s) => s.applied).length,
      firstApplied: cons.log.find((s) => s.applied)?.step ?? -1,
      msTotal: cons.log.reduce((a, s) => a + s.ms, 0),
      last: cons.log.slice(-5) as ConsolidateStats[],
    } : null;
    const m: PhysarumMeta & { dishMm: number; probes: Record<string, ProbeSample[]>; consolidation: typeof consolidation } = {
      step: sim.stepIndex, simSeconds: sim.simSeconds, aliveTotal: sim.aliveTotal, dishMm: this.run.dishMm,
      colonies, food, history: this.history, merges: this.merges, setH: this.run.setHLog, probes: this.probeData, consolidation,
      lanes, intakeHistory: this.intakeHistory,
      sessions: sim.laneSessions.map((x): SessionRow => ({ ...x, h0: [...x.h0] })),
      pulses: sim.pulseLog.map((x) => ({ ...x, lanes: [...x.lanes] })),
      speedHistory: this.speedHistory, secondsPerStep: sim.params[0]?.secondsPerStep ?? 2,
      choices: sim.choices.map((c) => ({ ...c })),
      sporulations: sim.sporulations.map((s) => ({ ...s, points: s.points.map((q) => ({ ...q })) })),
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
