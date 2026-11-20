// Consolidation (TECH 2.4, PLAN 2.4, M3): the hybrid stage that turns the agents' exploratory mesh
// into a Tero-style transport network.
//
// One consolidation:
//   1. read back the visible thickness (the export's R channel, block-reduced to N / k squared),
//   2. extract the tube graph from it (src/analysis/extract, the same extraction D2 and D3 use),
//   3. run the Tero current-reinforcement solver on that graph (src/analysis/solver): Tokyo mode is the
//      sigmoid f with gamma (default 1.15, I_0 0.20, hub aggregated by weight), maze mode the linear f
//      (m = 1). The first solve starts from initialFloor + thicknessWeight x visible thickness; later
//      ones are warm started from the conductivity the previous solve left along each tube,
//   4. optionally string-pull the tubes inside free agar (tube tension, taut.ts), rasterize the solver
//      conductivity onto the half-res grid twice and upload: `solver` (smooth falloff), which the aux
//      pass blends into the vein strength G with guideSource 2 (solverWeight), and `solverKeep` (flat
//      per tube plus a floor on uncovered visible tissue), on which the agent pass raises the death
//      chance where tubes are weak (solverKill, solverLo).
// The solver graph only steers the agents. Detectors D2 and D3 measure the network extracted from the
// visible thickness, never the solver's graph.
//
// A consolidation is split in two: `gather` (GPU readbacks of thickness, light and barrier) and
// `compute` (pure CPU: extraction, solve, rasterization; 10 to 200 ms depending on the network).
// The harness scenario calls `run` (both, inline, GPU idle) from its update(). The look build runs
// `gather` on the main thread and `compute` in consolidate-worker.ts (consolidate-client.ts), so frames
// never wait for the solver; both paths use the same Consolidator code and schedule (`due`).

import { extractNetwork, type ExtractParams, type FoodSource } from '../../analysis/extract';
import type { Graph } from '../../analysis/graph';
import { TeroSolver } from '../../analysis/solver/tero';
import { rasterizeConductivity } from '../../analysis/solver/feedback';
import { scoreNetwork } from '../../analysis/metrics';
import type { PhysarumSim, ThicknessGrid } from './sim';
import { blockedGrid, densify as densifyPath, distanceField, pullTaut, pushClear } from './taut';

export interface ConsolidateOptions {
  /** Steps between consolidations. Default 300 (10 sim minutes at 2 s per step). */
  everySteps?: number;
  /** No consolidation before this step. Default 0. */
  startStep?: number;
  /**
   * Start uploading solver fields only once this fraction of the food nodes sit on the extracted network's
   * largest food-bearing component (the mold has reached them); later consolidations need two. Default 0.
   */
  startFoodFraction?: number;
  /** From this step on the first application no longer waits for startFoodFraction (two reached foods do). Default Infinity. */
  startDeadline?: number;
  /** 'tokyo' (sigmoid, default) or 'maze' (linear f, m = 1). */
  mode?: 'tokyo' | 'maze';
  gamma?: number;
  i0?: number;
  m?: number;
  /** Forward Euler step of the solver. Default 0.05. */
  dt?: number;
  /** Solver iterations per consolidation. Default 1500. */
  iterations?: number;
  /**
   * Warm start (default true): after the first consolidation, each tube of the newly extracted network
   * starts from the conductivity the previous solve left along its path (a linear raster kept on the
   * CPU), plus warmNew times the previous max for tubes the previous network did not cover, and runs
   * `warmIterations`. The solver then continues one adaptation through the re-extractions instead of
   * restarting (a restart on its own pruned output would ratchet the network toward a tree).
   */
  warmStart?: boolean;
  /** Iterations per warm consolidation. Default 300. */
  warmIterations?: number;
  /**
   * Cap on solver iterations over the whole run (first plus warm runs). Default Infinity. Tero's
   * networks are read at a fixed solver time (the SOM sweeps at about 3000 iterations of h = 0.05);
   * left running for ever the sigmoid model keeps coarsening toward fewer loops. Once the cap is
   * reached, consolidations keep re-mapping the solver's conductivities onto the re-extracted network
   * (0 iterations), so the agents keep following the same network.
   */
  totalIterations?: number;
  /** Starting conductivity of tubes the previous network did not cover, relative to its max. Default 0.05. */
  warmNew?: number;
  /** Radius (readback cells) of the warm-start memory stamp: a re-extracted tube that moved this far keeps its conductivity. Default 3. */
  memoryRadius?: number;
  /**
   * Warm start: a food whose tubes all start at (nearly) zero has lost its connection in the solver's
   * memory, although the extraction still finds tube to it. The shortest extracted path from it to tube
   * the memory does hold starts at this fraction of the max instead, so the food can win its tube back
   * (in Tero's model every connected food draws flow). Default 0.1; 0 disables it.
   */
  warmRescue?: number;
  /** Thickness readback block size k (grid = N / k). Default 4. */
  readbackDiv?: number;
  /** Max (default) or mean over each k x k block. */
  readbackMax?: boolean;
  /** Extraction parameters (threshold etc.). */
  extract?: ExtractParams;
  /** Food radius used for snapping, dish units, when larger than the food object's own. Default 0. */
  foodSnapRadius?: number;
  /** Pick weight per food (same order as sim.food). Missing entries are 1. */
  foodWeights?: number[];
  /** Raster stamp radius in half-res cells. Default 2.5. */
  rasterRadius?: number;
  /** Raster value = (D / maxD)^exponent. Default 0.5 (keeps secondary tubes visible to the agents). */
  exponent?: number;
  /**
   * Guidance floor for live tubes (D above 1e-3 of the max): the raster value is at least this, so a
   * weak but live tube (a spoke to an outlying town) still guides enough agents to stay visible.
   * Default 0.
   */
  liveFloor?: number;
  /**
   * Guidance floor for food bridges: live tubes whose removal would cut at least one reached food off the
   * rest of the live solver network (a spoke to an outlying town, a trunk into a peninsula). In Tero's
   * model such a tube carries the whole current whenever a food beyond it is a source or sink, so it is
   * never pruned; the agents must keep it visible too. Its guidance raster value is at least this and its
   * solverKeep value is 1 (never thinned by solverKill). Default 0 (off).
   */
  bridgeFloor?: number;
  /** Initial conductivity = initialFloor + thicknessWeight * visible edge thickness. Default 0.2. */
  initialFloor?: number;
  /** Default 1. 0 starts every tube equal, so only the geometry decides (maze). */
  thicknessWeight?: number;
  /**
   * Value written on visible foreground (readback >= the extraction's low threshold) that the solver
   * network does not cover, so solverKill thins it too (fragments the extraction drops, sheet margins).
   * Default 0.001. 0 leaves such tissue to the agents' own rules.
   */
  foregroundFloor?: number;
  /**
   * Tube tension (taut.ts): before rasterizing, string-pull each solver tube within free agar (no wall,
   * light below lightBlock), skipped points at most tautMaxDev (dish units) from the new segment.
   * Default 0 (off).
   */
  tautMaxDev?: number;
  /** Wall and light clearance for tube tension, in readback cells. Default 2. */
  tautClearance?: number;
  /** Light at or above this blocks tube tension. Default 0.5. */
  lightBlock?: number;
  /**
   * Shore clearance, in readback cells: before rasterizing, solver tube vertices closer than this to
   * light (at or above lightBlock) or walls move up the distance gradient, at most shoreShift cells per
   * consolidation, so a tube the extraction found hugging a lit shore is guided a little inland and its
   * agents do not stray into the light. Endpoints stay. Default 0 (off).
   */
  shoreClear?: number;
  /** Largest move per vertex per consolidation for shoreClear, in readback cells. Default 1. */
  shoreShift?: number;
  /**
   * Tubes across light: an extracted tube whose path runs more than this many readback cells in one
   * stretch over lit agar (light at or above lightBlock, eroded by one cell so a tube along a shore
   * does not count) is left out of the solve, as Tero's model runs on the land only; its tissue gets
   * no guidance and the foreground floor, so solverKill thins it. Default 0 (off).
   */
  litRunMax?: number;
  /** Solver seed offset (the scenario seed is added). Default 0. */
  seed?: number;
}

export interface ConsolidateStats {
  step: number;
  /** True when a solver field was uploaded (false: not enough foods on the network yet). */
  applied: boolean;
  nodes: number;
  edges: number;
  terminals: number;
  /** Foods on the largest food-bearing component. */
  reached: number;
  /** Solver edges still alive after the run. */
  alive: number;
  /** Solver iterations this consolidation, and in total. */
  iterations: number;
  totalIterations: number;
  /** TL_MST, MD_MST, FT of the solver's own network (D above 1e-3 of the max), for diagnostics only. */
  solverTl: number;
  solverMd: number;
  solverFt: number;
  /** Food bridges given the bridgeFloor this consolidation (0 when bridgeFloor is off). */
  bridges: number;
  ms: number;
}

/** Everything one consolidation reads from the sim (see Consolidator.gather). */
export interface ConsolidateInput {
  /** Step of the thickness readback. */
  step: number;
  /** Visible thickness, w x w. */
  grid: Float32Array;
  w: number;
  /** Solver raster size (sim.size / 2). */
  halfSize: number;
  foods: FoodSource[];
  /** Light and barrier channels max-pooled to w x w, when the options need them. */
  light: Float32Array | null;
  barrier: Float32Array | null;
}

export interface ConsolidateOutput {
  stats: ConsolidateStats;
  visible: Graph;
  field: { guide: Float32Array; keep: Float32Array } | null;
}

export interface ConsolidateResult {
  stats: ConsolidateStats;
  /** The visible network extracted from the thickness grid (what D2 and D3 measure). */
  visible: Graph;
  thickness: ThicknessGrid;
}

/** Foods of the sim in dish units (lane 0, single-lane scenarios). */
export function simFoods(sim: PhysarumSim, snapRadius = 0): FoodSource[] {
  return sim.food.map((f) => ({ x: f.x / sim.size, y: f.y / sim.size, r: Math.max(f.r / sim.size, snapRadius) }));
}

/** Food indices on the largest (by food count) connected component of `g`. */
export function reachedFoods(g: Graph): number[] {
  const n = g.nodes.length;
  const parent = Int32Array.from({ length: n }, (_, i) => i);
  const find = (x: number): number => { while (parent[x] !== x) { parent[x] = parent[parent[x]!]!; x = parent[x]!; } return x; };
  for (const e of g.edges) { const a = find(e.a); const b = find(e.b); if (a !== b) parent[a] = b; }
  const byRoot = new Map<number, number[]>();
  g.nodes.forEach((v, i) => {
    if (v.food < 0) return;
    const r = find(i);
    const list = byRoot.get(r) ?? [];
    list.push(v.food);
    byRoot.set(r, list);
  });
  let best: number[] = [];
  for (const list of byRoot.values()) if (list.length > best.length) best = list;
  return best.length >= 2 ? best : [];
}

/**
 * Flat stamp of every edge (dead ones included) across `radius` cells: value (D / maxD)^exponent, at
 * least 1e-4 so a dead tube still reads as "seen and weak"; overlapping stamps keep the max. Half-res
 * grid, the same layout as rasterizeConductivity.
 */
export function rasterizeFlat(graph: Graph, d: ArrayLike<number>, size: number, radius: number, exponent: number): Float32Array {
  const out = new Float32Array(size * size);
  let maxD = 0;
  for (let i = 0; i < graph.edges.length; i++) maxD = Math.max(maxD, d[i]!);
  if (!(maxD > 0)) return out;
  const r2 = radius * radius;
  for (let i = 0; i < graph.edges.length; i++) {
    const v = Math.max(1e-4, Math.pow(Math.max(0, d[i]!) / maxD, exponent));
    const e = graph.edges[i]!;
    const pts: [number, number][] = e.path && e.path.length >= 2 ? e.path : [[graph.nodes[e.a]!.x, graph.nodes[e.a]!.y], [graph.nodes[e.b]!.x, graph.nodes[e.b]!.y]];
    for (let k = 1; k < pts.length; k++) {
      const ax = pts[k - 1]![0] * size; const ay = pts[k - 1]![1] * size;
      const bx = pts[k]![0] * size; const by = pts[k]![1] * size;
      const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - radius)); const x1 = Math.min(size - 1, Math.ceil(Math.max(ax, bx) + radius));
      const y0 = Math.max(0, Math.floor(Math.min(ay, by) - radius)); const y1 = Math.min(size - 1, Math.ceil(Math.max(ay, by) + radius));
      const dx = bx - ax; const dy = by - ay; const ll = dx * dx + dy * dy;
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const cx = x + 0.5; const cy = y + 0.5;
          const t = ll > 0 ? Math.max(0, Math.min(1, ((cx - ax) * dx + (cy - ay) * dy) / ll)) : 0;
          const ex = ax + t * dx - cx; const ey = ay + t * dy - cy;
          if (ex * ex + ey * ey >= r2) continue;
          const j = y * size + x;
          if (v > out[j]!) out[j] = v;
        }
      }
    }
  }
  return out;
}

/** 1 on cells with light >= lightBlock whose 8 neighbours are lit too (open water, not the shore). */
export function erodedLit(light: ArrayLike<number>, w: number, lightBlock: number): Uint8Array {
  const out = new Uint8Array(w * w);
  for (let y = 1; y < w - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      let all = 1;
      for (let dy = -1; dy <= 1 && all; dy++) for (let dx = -1; dx <= 1; dx++) if ((light[(y + dy) * w + x + dx] ?? 0) < lightBlock) { all = 0; break; }
      out[y * w + x] = all;
    }
  }
  return out;
}

/** Longest stretch of a polyline over `lit` cells, in cells (sampled every half cell). */
export function litRun(path: readonly [number, number][], lit: Uint8Array, w: number): number {
  let best = 0; let run = 0;
  for (const [x0, y0] of densifyPath(path, 0.5 / w)) {
    const x = Math.min(w - 1, Math.max(0, Math.floor(x0 * w)));
    const y = Math.min(w - 1, Math.max(0, Math.floor(y0 * w)));
    if (lit[y * w + x]) { run++; if (run > best) best = run; } else run = 0;
  }
  return best * 0.5;
}

/**
 * Food bridges of a graph: edges with `live[i]` whose removal from the live subgraph splits off a part
 * holding at least one of `terminals` while the other part still holds one (Tarjan's bridge finding,
 * iterative, parallel edges handled by edge id). Returns 1 per bridge edge.
 */
export function foodBridges(g: Graph, live: readonly boolean[], terminals: readonly number[]): Uint8Array {
  const n = g.nodes.length;
  const out = new Uint8Array(g.edges.length);
  const adj: [number, number][][] = g.nodes.map(() => []);
  g.edges.forEach((e, i) => { if (live[i] && e.a !== e.b) { adj[e.a]!.push([e.b, i]); adj[e.b]!.push([e.a, i]); } });
  const isT = new Uint8Array(n);
  for (const t of terminals) isT[t] = 1;
  const disc = new Int32Array(n).fill(-1);
  const low = new Int32Array(n);
  const sub = new Int32Array(n); // terminals in the DFS subtree
  let time = 0;
  for (const root of terminals) {
    if (disc[root]! >= 0) continue;
    // Iterative DFS: stack of [node, edge id used to enter it, next adjacency index].
    const stack: [number, number, number][] = [[root, -1, 0]];
    disc[root] = low[root] = time++; sub[root] = isT[root]!;
    const order: [number, number, number][] = []; // [child, parent, edge] tree edges, in discovery order
    while (stack.length) {
      const top = stack[stack.length - 1]!;
      const [v, pe] = top;
      if (top[2] < adj[v]!.length) {
        const [u, ei] = adj[v]![top[2]++]!;
        if (ei === pe) continue;
        if (disc[u]! < 0) {
          disc[u] = low[u] = time++; sub[u] = isT[u]!;
          order.push([u, v, ei]);
          stack.push([u, ei, 0]);
        } else {
          low[v] = Math.min(low[v]!, disc[u]!);
        }
      } else {
        stack.pop();
        if (stack.length) {
          const p = stack[stack.length - 1]![0];
          low[p] = Math.min(low[p]!, low[v]!);
          sub[p]! += sub[v]!;
        }
      }
    }
    const total = sub[root]!;
    for (const [u, p, ei] of order) {
      if (low[u]! > disc[p]! && sub[u]! > 0 && total - sub[u]! > 0) out[ei] = 1;
    }
  }
  return out;
}

export class Consolidator {
  readonly opts: Required<Omit<ConsolidateOptions, 'extract' | 'foodWeights' | 'gamma' | 'i0'>> & Pick<ConsolidateOptions, 'extract' | 'foodWeights' | 'gamma' | 'i0'>;
  /** Every consolidation so far (capped). */
  readonly log: ConsolidateStats[] = [];
  last: ConsolidateResult | null = null;
  private lastStep = -Infinity;
  /** Linear conductivity raster (D / maxD) of the previous solve at the readback resolution, for warm starts. */
  private memory: { grid: Float32Array; w: number; maxD: number } | null = null;
  private itsTotal = 0;
  private started = false;
  private readonly baseSeed: number;

  constructor(opts: ConsolidateOptions = {}, seed = 1) {
    this.opts = {
      everySteps: opts.everySteps ?? 300,
      startStep: opts.startStep ?? 0,
      startFoodFraction: opts.startFoodFraction ?? 0,
      startDeadline: opts.startDeadline ?? Infinity,
      mode: opts.mode ?? 'tokyo',
      m: opts.m ?? 1,
      dt: opts.dt ?? 0.05,
      iterations: opts.iterations ?? 1500,
      warmStart: opts.warmStart ?? true,
      warmIterations: opts.warmIterations ?? 300,
      totalIterations: opts.totalIterations ?? Infinity,
      warmNew: opts.warmNew ?? 0.05,
      memoryRadius: opts.memoryRadius ?? 3,
      warmRescue: opts.warmRescue ?? 0.1,
      readbackDiv: opts.readbackDiv ?? 4,
      readbackMax: opts.readbackMax ?? true,
      foodSnapRadius: opts.foodSnapRadius ?? 0,
      rasterRadius: opts.rasterRadius ?? 2.5,
      exponent: opts.exponent ?? 0.5,
      initialFloor: opts.initialFloor ?? 0.2,
      liveFloor: opts.liveFloor ?? 0,
      bridgeFloor: opts.bridgeFloor ?? 0,
      thicknessWeight: opts.thicknessWeight ?? 1,
      foregroundFloor: opts.foregroundFloor ?? 0.001,
      tautMaxDev: opts.tautMaxDev ?? 0,
      tautClearance: opts.tautClearance ?? 2,
      lightBlock: opts.lightBlock ?? 0.5,
      shoreClear: opts.shoreClear ?? 0,
      shoreShift: opts.shoreShift ?? 1,
      litRunMax: opts.litRunMax ?? 0,
      seed: opts.seed ?? 0,
      ...(opts.extract ? { extract: opts.extract } : {}),
      ...(opts.foodWeights ? { foodWeights: opts.foodWeights } : {}),
      ...(opts.gamma !== undefined ? { gamma: opts.gamma } : {}),
      ...(opts.i0 !== undefined ? { i0: opts.i0 } : {}),
    };
    this.baseSeed = seed;
  }

  /** True when a consolidation is due at the sim's current step. */
  due(sim: PhysarumSim): boolean {
    return sim.stepIndex >= this.opts.startStep && sim.stepIndex - this.lastStep >= this.opts.everySteps && sim.food.length >= 2;
  }

  /** Runs a consolidation when one is due; resolves to its result or null. */
  async maybeRun(sim: PhysarumSim, thickness?: ThicknessGrid): Promise<ConsolidateResult | null> {
    if (!this.due(sim)) return null;
    return this.run(sim, thickness);
  }

  /** True when consolidations need the light channel (tube tension, shore clearance, tubes across light). */
  get needsLight(): boolean { const o = this.opts; return o.tautMaxDev > 0 || o.shoreClear > 0 || o.litRunMax > 0; }
  /** True when consolidations need the barrier channel (tube tension, shore clearance). */
  get needsBarrier(): boolean { const o = this.opts; return o.tautMaxDev > 0 || o.shoreClear > 0; }

  /** Reads what one consolidation needs from the sim (GPU readbacks; await with the GPU free). */
  async gather(sim: PhysarumSim, thickness?: ThicknessGrid): Promise<ConsolidateInput> {
    const o = this.opts;
    const th = thickness && thickness.step === sim.stepIndex ? thickness : await sim.readThickness(o.readbackDiv, o.readbackMax);
    return {
      step: th.step, grid: th.grid, w: th.w, halfSize: sim.size / 2, foods: simFoods(sim, o.foodSnapRadius),
      light: this.needsLight ? await sim.readChannelMax('light', th.w) : null,
      barrier: this.needsBarrier ? await sim.readChannelMax('barrier', th.w) : null,
    };
  }

  /** Runs one consolidation now (reads the thickness unless a fresh grid is passed in) and uploads its fields. */
  async run(sim: PhysarumSim, thickness?: ThicknessGrid): Promise<ConsolidateResult> {
    const input = await this.gather(sim, thickness);
    const out = this.compute(input);
    if (out.field) sim.uploadSolverField(out.field.guide, input.step, out.field.keep);
    this.last = { stats: out.stats, visible: out.visible, thickness: { grid: input.grid, w: input.w, step: input.step } };
    return this.last;
  }

  /**
   * The CPU half of a consolidation (pure: no sim access, so it can run in a worker): extraction,
   * solve and rasterization. `field` is what to upload with sim.uploadSolverField(guide, input.step, keep),
   * or null when nothing applies yet. Updates the warm-start memory and the log.
   */
  compute(input: ConsolidateInput): ConsolidateOutput {
    const o = this.opts;
    const t0 = performance.now();
    const w = input.w;
    this.lastStep = input.step;
    const foods = input.foods;
    const visible = extractNetwork(input.grid, w, w, foods, o.extract ?? {});
    const lightGrid = o.shoreClear > 0 || o.litRunMax > 0 ? input.light : null;
    let solveGraph = visible;
    if (o.litRunMax > 0 && lightGrid) {
      const lit = erodedLit(lightGrid, w, o.lightBlock);
      solveGraph = { nodes: visible.nodes, edges: visible.edges.filter((e) => litRun(e.path && e.path.length >= 2 ? e.path : [[visible.nodes[e.a]!.x, visible.nodes[e.a]!.y], [visible.nodes[e.b]!.x, visible.nodes[e.b]!.y]], lit, w) <= o.litRunMax) };
    }
    const reached = reachedFoods(solveGraph);
    const stats: ConsolidateStats = {
      step: input.step, applied: false, nodes: visible.nodes.length, edges: visible.edges.length, terminals: 0, reached: reached.length, alive: 0, ms: 0,
      iterations: 0, totalIterations: this.itsTotal, solverTl: Number.NaN, solverMd: Number.NaN, solverFt: Number.NaN, bridges: 0,
    };
    // startFoodFraction gates only the first application; after that any two reached foods will do.
    const enough = reached.length >= 2 && (this.started || input.step >= o.startDeadline || reached.length >= o.startFoodFraction * foods.length);
    let out: { guide: Float32Array; keep: Float32Array } | null = null;
    if (enough) {
      const blocked = o.tautMaxDev > 0 && input.barrier && input.light
        ? blockedGrid(w, input.barrier, input.light, o.lightBlock, o.tautClearance)
        : null;
      const shore = o.shoreClear > 0 && input.barrier
        ? { dist: distanceField(blockedGrid(w, input.barrier, lightGrid, o.lightBlock, 0), w), w }
        : null;
      const field = this.solve(solveGraph, reached, input.halfSize, stats, blocked ? { blocked, w } : null, w, shore);
      if (field) {
        this.floorForeground(field.keep, input.halfSize, { grid: input.grid, w, step: input.step });
        out = field;
        stats.applied = true;
        this.started = true;
      }
    }
    stats.ms = performance.now() - t0;
    this.log.push(stats);
    if (this.log.length > 2000) this.log.shift();
    return { stats, visible, field: out };
  }

  /** Marks a consolidation as started at `step` (for callers that schedule with due() but compute elsewhere). */
  markRun(step: number): void { this.lastStep = step; }

  /** Raises uncovered visible foreground to foregroundFloor (half-res grid from the readback grid). */
  private floorForeground(field: Float32Array, half: number, th: ThicknessGrid): void {
    const fl = this.opts.foregroundFloor;
    if (!(fl > 0)) return;
    const ex = this.opts.extract ?? {};
    const lo = Math.min(ex.threshold ?? 0.25, ex.thresholdLow ?? ex.threshold ?? 0.25);
    const k = th.w / half;
    for (let y = 0; y < half; y++) {
      const gy = Math.min(th.w - 1, Math.floor(y * k));
      for (let x = 0; x < half; x++) {
        const i = y * half + x;
        if (field[i]! > 0) continue;
        if ((th.grid[gy * th.w + Math.min(th.w - 1, Math.floor(x * k))] ?? 0) >= lo) field[i] = fl;
      }
    }
  }

  /** Solver plus raster on an extracted graph; null when it has fewer than two usable terminals. */
  /** Mean of the memory raster along a polyline (0 when there is no memory). */
  private memoryAlong(path: readonly [number, number][]): number {
    const m = this.memory;
    if (!m || path.length === 0) return 0;
    // Samples every half cell along the path. Samples within 3 cells of either end are skipped when the
    // path is long enough: tubes that meet at a junction share its stamp, which would leak a winner's
    // conductivity into the start of a loser.
    const pts = densifyPath(path, 0.5 / m.w);
    const skip = pts.length > 16 ? 6 : 0;
    let s = 0; let n = 0;
    for (let k = skip; k < pts.length - skip; k++) {
      const [x0, y0] = pts[k]!;
      const x = Math.min(m.w - 1, Math.max(0, Math.floor(x0 * m.w)));
      const y = Math.min(m.w - 1, Math.max(0, Math.floor(y0 * m.w)));
      s += m.grid[y * m.w + x]!; n++;
    }
    return n ? s / n : 0;
  }

  /**
   * Re-attaches terminals the memory lost (see warmRescue): Dijkstra by length from each such terminal
   * to the nearest node with a held tube, and the path's edges start at warmRescue x maxD.
   */
  private rescueTerminals(g: Graph, terminals: readonly number[], initialD: number[], maxD: number): void {
    const o = this.opts;
    const held = 0.01 * maxD;
    const n = g.nodes.length;
    const adj: [number, number][][] = g.nodes.map(() => []);
    g.edges.forEach((e, i) => { adj[e.a]!.push([e.b, i]); adj[e.b]!.push([e.a, i]); });
    const holds = new Uint8Array(n);
    g.edges.forEach((e, i) => { if (initialD[i]! > held) { holds[e.a] = 1; holds[e.b] = 1; } });
    for (const t of terminals) {
      if (holds[t]) continue;
      const dist = new Float64Array(n).fill(Infinity);
      const via = new Int32Array(n).fill(-1);
      const done = new Uint8Array(n);
      dist[t] = 0;
      let hit = -1;
      for (;;) {
        let v = -1; let best = Infinity;
        for (let i = 0; i < n; i++) if (!done[i] && dist[i]! < best) { best = dist[i]!; v = i; }
        if (v < 0) break;
        if (holds[v]) { hit = v; break; }
        done[v] = 1;
        for (const [u, ei] of adj[v]!) {
          const nd = best + g.edges[ei]!.length;
          if (nd < dist[u]!) { dist[u] = nd; via[u] = ei; }
        }
      }
      for (let v = hit; v >= 0 && v !== t && via[v]! >= 0;) {
        const ei = via[v]!;
        initialD[ei] = Math.max(initialD[ei]!, o.warmRescue * maxD);
        const e = g.edges[ei]!;
        v = e.a === v ? e.b : e.a;
      }
    }
  }

  /** Forgets the warm-start memory (the next consolidation starts the solver afresh). */
  reset(): void { this.memory = null; this.lastStep = -Infinity; this.itsTotal = 0; this.started = false; }

  solve(visible: Graph, reached: number[], halfSize: number, stats?: ConsolidateStats, taut: { blocked: Uint8Array; w: number } | null = null, memW = 0, shore: { dist: Float32Array; w: number } | null = null): { guide: Float32Array; keep: Float32Array } | null {
    const o = this.opts;
    // Clean edges (the solver rejects self loops and zero lengths).
    const edges = visible.edges.filter((e) => e.a !== e.b && e.length > 0);
    const g: Graph = { nodes: visible.nodes, edges };
    const deg = new Int32Array(g.nodes.length);
    for (const e of edges) { deg[e.a]!++; deg[e.b]!++; }
    const want = new Set(reached);
    const terminals: number[] = [];
    const weights: number[] = [];
    g.nodes.forEach((v, i) => {
      if (v.food >= 0 && want.has(v.food) && deg[i]! > 0) { terminals.push(i); weights.push(o.foodWeights?.[v.food] ?? 1); }
    });
    if (stats) stats.terminals = terminals.length;
    if (terminals.length < 2 || edges.length === 0) return null;
    const warm = o.warmStart && this.memory !== null;
    const mem = this.memory;
    const initialD = warm && mem
      ? edges.map((e) => {
        const p: [number, number][] = e.path && e.path.length >= 2 ? e.path : [[g.nodes[e.a]!.x, g.nodes[e.a]!.y], [g.nodes[e.b]!.x, g.nodes[e.b]!.y]];
        return mem.maxD * Math.max(o.warmNew, this.memoryAlong(p));
      })
      : edges.map((e) => o.initialFloor + o.thicknessWeight * Math.max(0, Math.min(1, e.thickness ?? 0)));
    if (warm && mem && o.warmRescue > 0) this.rescueTerminals(g, terminals, initialD, mem.maxD);
    const solver = new TeroSolver(g, {
      mode: o.mode, m: o.m, dt: o.dt, terminals, weights, initialD,
      seed: (this.baseSeed * 7919 + o.seed + this.log.length) >>> 0,
      ...(o.gamma !== undefined ? { gamma: o.gamma } : {}),
      ...(o.i0 !== undefined ? { i0: o.i0 } : {}),
    });
    const its = Math.max(0, Math.min(warm ? o.warmIterations : o.iterations, o.totalIterations - this.itsTotal));
    solver.run(its);
    this.itsTotal += its;
    if (stats) {
      stats.iterations = its;
      stats.totalIterations = this.itsTotal;
      let mx = 0;
      for (let i = 0; i < edges.length; i++) mx = Math.max(mx, solver.d[i]!);
      const live = { nodes: g.nodes, edges: edges.filter((_, i) => solver.d[i]! > 1e-3 * mx) };
      const pts: { x: number; y: number }[] = [];
      for (const v of g.nodes) if (v.food >= 0) pts[v.food] = { x: v.x, y: v.y };
      if (pts.every(Boolean) && pts.length >= 2) {
        const sc = scoreNetwork(live, pts);
        stats.solverTl = sc.tl; stats.solverMd = sc.md; stats.solverFt = sc.ft;
      }
    }
    if (o.warmStart && memW > 0) {
      let maxD = 0;
      for (let i = 0; i < edges.length; i++) maxD = Math.max(maxD, solver.d[i]!);
      this.memory = { grid: rasterizeConductivity(g, solver.d, { size: memW, radius: o.memoryRadius, exponent: 1 }), w: memW, maxD: maxD > 0 ? maxD : 1 };
    }
    if (stats) stats.alive = solver.stats.alive;
    let out: Graph = g;
    if (taut && o.tautMaxDev > 0) {
      const opt = { blocked: taut.blocked, w: taut.w, maxDev: o.tautMaxDev };
      out = {
        nodes: g.nodes,
        edges: g.edges.map((e, i) => (solver.d[i]! > 0 && e.path && e.path.length >= 3 ? { ...e, path: pullTaut(e.path, opt) } : e)),
      };
    }
    if (shore && o.shoreClear > 0) {
      const opt = { dist: shore.dist, w: shore.w, clearance: o.shoreClear, maxShift: o.shoreShift };
      const src = out;
      out = {
        nodes: src.nodes,
        edges: src.edges.map((e, i) => (solver.d[i]! > 0 && e.path && e.path.length >= 2 ? { ...e, path: pushClear(e.path, opt) } : e)),
      };
    }
    let mx = 0;
    for (let i = 0; i < edges.length; i++) mx = Math.max(mx, solver.d[i]!);
    let dr: ArrayLike<number> = solver.d;
    let dk: ArrayLike<number> = solver.d;
    if (o.liveFloor > 0) {
      const lo = mx * Math.pow(o.liveFloor, 1 / o.exponent);
      dr = Float64Array.from(solver.d, (v) => (v > 1e-3 * mx ? Math.max(v, lo) : v));
    }
    if (o.bridgeFloor > 0 && mx > 0) {
      const bridges = foodBridges(g, Array.from(solver.d, (v) => v > 1e-3 * mx), terminals);
      const lo = mx * Math.pow(o.bridgeFloor, 1 / o.exponent);
      const drb = Float64Array.from(dr);
      const dkb = Float64Array.from(solver.d);
      let nb = 0;
      for (let i = 0; i < edges.length; i++) {
        if (!bridges[i]) continue;
        drb[i] = Math.max(drb[i]!, lo); dkb[i] = mx; nb++;
      }
      dr = drb; dk = dkb;
      if (stats) stats.bridges = nb;
    }
    const guide = rasterizeConductivity(out, dr, { size: halfSize, radius: o.rasterRadius, exponent: o.exponent });
    return { guide, keep: rasterizeFlat(out, dk, halfSize, o.rasterRadius, o.exponent) };
  }
}
