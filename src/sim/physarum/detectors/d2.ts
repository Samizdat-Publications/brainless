// D2 Maze solved (QA.md D2, DECISIONS D-016, SCIENCE_NOTES "The Maze").
//
// Input: the maze scenario's thickness readback (the export's R channel, the thickness the player
// sees, block-reduced to a square f32 grid). Never the consolidation solver's graph.
//
// Two conditions, both on the visible network:
//  1. Path: extract the tube network (src/analysis/extract) with the two food blocks as food nodes,
//     take the shortest path between them through the network and measure its length outside the
//     two blocks (block edge to block edge, in dish mm). Pass when it is within `d2Ratio` (default
//     1.05, D-016) of the optimal route's block-to-block length in the maze data (the taut alpha2 +
//     beta1 line plus the two leads). 1.05x accepts the alpha2 routes and rejects the alpha1 routes
//     the real mold never chose, for tubes that keep the data's 1 mm (paper scale) clearance. A visible
//     sim tube hugs the walls closer and cuts the lead corners, so it runs 5 to 9% shorter than the
//     data's taut line, and a taut alpha1 tube would then also fit under 1.05x. So the route is checked
//     directly as well, which is what D-016 means by "only the routes through alpha2": the path must
//     cover at least `d2Alpha2Min` (default 0.7) of the alpha2 centreline and at most `d2Alpha1Max`
//     (default 0.5) of the alpha1 centreline, within `d2RouteTolMm` (default 2 mm). The two alpha
//     corridors share only their ends, so a real alpha1 route covers about 0.95 of alpha1.
//  2. Dead ends: the visible tube length (skeleton of the thresholded thickness) inside the maze's
//     dead-end regions (maze-geom.ts) has fallen by at least `d2Retract` (default 0.9) from its peak.
//     The peak comes from the scenario's probe series (PROBE_D2_DEAD_ENDS, recorded at every
//     thickness readback) from `d2PeakFrom` on (default: the tick of the layoutFood event, when the
//     filled maze gets its food; the dense inoculum pieces before that are not tubes), so this runs in
//     mode `final`. The peak must be at least `d2MinPeakMm` (default 20 mm), so an unfilled maze
//     cannot pass by having had nothing to retract.
//
// "Visible" uses the gel shader's coverage floor: the look starts drawing gel at thickness 0.10
// (gelfield covLo), so the default threshold is 0.10 with hysteresis down to 0.05 for extraction.
//
// Params (scenario JSON `params`):
//   d2Threshold     thickness threshold for extraction and the skeleton (default 0.10)
//   d2ThresholdLow  extraction hysteresis low level (default 0.05)
//   d2PeakFrom      first tick of the dead-end peak window (default: the layoutFood event tick, else 0)
//   d2Ratio         path length / optimal (default 1.05)
//   d2Retract       required dead-end retraction (default 0.9)
//   d2ReachMm       dead-end mask: geodesic distance from the route centrelines (default 5)
//   d2MinPeakMm     minimum peak dead-end length (default 20)
//   d2FoodRadius    food snap radius in dish units (default half the block's short side)
//   d2Alpha2Min, d2Alpha1Max, d2RouteTolMm   route identity (above)

import type { DetectorInput, DetectorResult } from '../../../core/detectors';
import { extractNetwork, thinMask, type ExtractParams } from '../../../analysis/extract';
import type { Graph } from '../../../analysis/graph';
import { MAZE } from '../../../data/maze';
import { mazeDeadEndMask } from '../maze-geom';
import { consolidationNote, probeSeries, type ProbeGrid } from '../probes';

export const D2_ID = 'physarum.d2';
export const PROBE_D2_DEAD_ENDS = 'physarum.d2.deadEnds';

export interface D2Options {
  threshold: number;
  thresholdLow: number;
  peakFrom: number;
  ratio: number;
  retract: number;
  reachMm: number;
  minPeakMm: number;
  foodRadius: number;
  alpha2Min: number;
  alpha1Max: number;
  routeTolMm: number;
  extract?: ExtractParams;
}

export interface D2Measure {
  /** True when the two food nodes are joined through the visible network. */
  connected: boolean;
  /** Food-to-food path length outside the blocks (dish mm), NaN when not connected. */
  pathMm: number;
  /** Optimal block-to-block length (dish mm). */
  optimalMm: number;
  /** pathMm / optimalMm. */
  ratio: number;
  /** Fraction of each alpha centreline lying within a corridor half-width of the path. */
  alpha1: number;
  alpha2: number;
  /** Visible dead-end tube length now and at its peak (dish mm). */
  deadEndMm: number;
  peakDeadEndMm: number;
  /** 1 - now / peak (0 when the peak is 0). */
  retracted: number;
}

const num = (p: Readonly<Record<string, unknown>>, k: string, def: number): number => {
  const v = p[k];
  return typeof v === 'number' && Number.isFinite(v) ? v : def;
};

/** Tick of the scenario's layoutFood event (the maze gets its food blocks), or 0. */
function layoutFoodTick(params: Readonly<Record<string, unknown>>): number {
  const ev = Array.isArray(params.events) ? (params.events as { tick?: unknown; action?: unknown }[]) : [];
  const e = ev.find((x) => x && x.action === 'layoutFood' && typeof x.tick === 'number');
  return e ? (e.tick as number) : 0;
}

export function d2Options(params: Readonly<Record<string, unknown>>): D2Options {
  const b = MAZE.foodBlocks[0]!.rect;
  return {
    threshold: num(params, 'd2Threshold', 0.1),
    thresholdLow: num(params, 'd2ThresholdLow', 0.05),
    peakFrom: num(params, 'd2PeakFrom', layoutFoodTick(params)),
    ratio: num(params, 'd2Ratio', 1.05),
    retract: num(params, 'd2Retract', 0.9),
    reachMm: num(params, 'd2ReachMm', 5),
    minPeakMm: num(params, 'd2MinPeakMm', 20),
    alpha2Min: num(params, 'd2Alpha2Min', 0.7),
    alpha1Max: num(params, 'd2Alpha1Max', 0.5),
    routeTolMm: num(params, 'd2RouteTolMm', 2),
    foodRadius: num(params, 'd2FoodRadius', Math.min(b[2] - b[0], b[3] - b[1]) / 2),
  };
}

/** Visible tube length (dish mm) inside the maze dead-end regions: skeleton pixels of grid >= threshold. */
export function deadEndLengthMm(grid: ArrayLike<number>, w: number, threshold: number, reachMm: number): number {
  const dm = mazeDeadEndMask(w, reachMm);
  const bin = new Uint8Array(w * w);
  for (let i = 0; i < w * w; i++) bin[i] = (grid[i] ?? 0) >= threshold ? 1 : 0;
  const sk = thinMask(bin, w, w);
  let n = 0;
  for (let i = 0; i < w * w; i++) if (sk[i] && dm.mask[i]) n++;
  return (n * MAZE.mmPerUnit) / w;
}

/** The probe the maze scenario records (meta.probes[PROBE_D2_DEAD_ENDS]). */
export function probeD2DeadEnds(g: ProbeGrid, params: Readonly<Record<string, unknown>>): number {
  const o = d2Options(params);
  return deadEndLengthMm(g.grid, g.w, o.threshold, o.reachMm);
}

function insideRect(x: number, y: number, r: readonly number[]): boolean {
  return x >= r[0]! && x <= r[2]! && y >= r[1]! && y <= r[3]!;
}

/** Shortest path (by edge length) between two nodes; the polyline in dish units, or null. */
export function shortestPathPolyline(g: Graph, from: number, to: number): [number, number][] | null {
  const n = g.nodes.length;
  const dist = new Float64Array(n).fill(Infinity);
  const via = new Int32Array(n).fill(-1);
  const done = new Uint8Array(n);
  const adj: [number, number][][] = g.nodes.map(() => []);
  g.edges.forEach((e, i) => { adj[e.a]!.push([e.b, i]); adj[e.b]!.push([e.a, i]); });
  dist[from] = 0;
  for (;;) {
    let v = -1; let best = Infinity;
    for (let i = 0; i < n; i++) if (!done[i] && dist[i]! < best) { best = dist[i]!; v = i; }
    if (v < 0 || v === to) break;
    done[v] = 1;
    for (const [u, ei] of adj[v]!) {
      const nd = best + g.edges[ei]!.length;
      if (nd < dist[u]!) { dist[u] = nd; via[u] = ei; }
    }
  }
  if (!Number.isFinite(dist[to]!)) return null;
  const pts: [number, number][] = [];
  let v = to;
  while (v !== from) {
    const e = g.edges[via[v]!]!;
    const u = e.a === v ? e.b : e.a;
    let p: [number, number][] = e.path && e.path.length >= 2 ? e.path.map(([x, y]) => [x, y]) : [[g.nodes[e.a]!.x, g.nodes[e.a]!.y], [g.nodes[e.b]!.x, g.nodes[e.b]!.y]];
    // Orient from v back toward u (we walk the path backwards from `to`).
    const d0 = Math.hypot(p[0]![0] - g.nodes[v]!.x, p[0]![1] - g.nodes[v]!.y);
    const d1 = Math.hypot(p[p.length - 1]![0] - g.nodes[v]!.x, p[p.length - 1]![1] - g.nodes[v]!.y);
    if (d1 < d0) p = p.reverse();
    for (const q of pts.length ? p.slice(1) : p) pts.push(q);
    v = u;
  }
  return pts.reverse();
}

/** Length (dish units) of the parts of a polyline outside every rect. */
export function lengthOutside(path: readonly [number, number][], rects: readonly (readonly number[])[]): number {
  let s = 0;
  for (let k = 1; k < path.length; k++) {
    const [ax, ay] = path[k - 1]!;
    const [bx, by] = path[k]!;
    const n = 16;
    for (let j = 0; j < n; j++) {
      const t = (j + 0.5) / n;
      const mx = ax + (bx - ax) * t; const my = ay + (by - ay) * t;
      if (!rects.some((r) => insideRect(mx, my, r))) s += Math.hypot(bx - ax, by - ay) / n;
    }
  }
  return s;
}

/** Fraction of a centreline's samples within `tol` (dish units) of the polyline. */
export function coverage(centre: readonly [number, number][], path: readonly [number, number][], tol: number): number {
  const samples: [number, number][] = [];
  for (let k = 1; k < centre.length; k++) {
    const [ax, ay] = centre[k - 1]!; const [bx, by] = centre[k]!;
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 0.004));
    for (let j = 0; j < n; j++) samples.push([ax + (bx - ax) * (j / n), ay + (by - ay) * (j / n)]);
  }
  if (!samples.length || path.length < 2) return 0;
  let near = 0;
  for (const [px, py] of samples) {
    let best = Infinity;
    for (let k = 1; k < path.length; k++) {
      const [ax, ay] = path[k - 1]!; const [bx, by] = path[k]!;
      const dx = bx - ax; const dy = by - ay; const ll = dx * dx + dy * dy;
      const t = ll > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / ll)) : 0;
      best = Math.min(best, Math.hypot(px - ax - t * dx, py - ay - t * dy));
    }
    if (best <= tol) near++;
  }
  return near / samples.length;
}

/** Pure measurement on a square thickness grid; `peakDeadEndMm` from the probe history (the current value counts too). */
export function measureD2(grid: Float32Array, opts: D2Options, peakDeadEndMm = 0): D2Measure {
  const w = Math.round(Math.sqrt(grid.length));
  if (w * w !== grid.length || w === 0) throw new Error(`D2: readback of ${grid.length} floats is not a square grid`);
  const foods = MAZE.foodNodes.map(([x, y]) => ({ x, y, r: opts.foodRadius }));
  const g = extractNetwork(grid, w, w, foods, { threshold: opts.threshold, thresholdLow: opts.thresholdLow, ...(opts.extract ?? {}) });
  const n0 = g.nodes.findIndex((v) => v.food === 0);
  const n1 = g.nodes.findIndex((v) => v.food === 1);
  const path = n0 >= 0 && n1 >= 0 ? shortestPathPolyline(g, n0, n1) : null;
  const optimalMm = MAZE.optimal.blockToBlockMm;
  const pathMm = path ? lengthOutside(path, MAZE.foodBlocks.map((b) => b.rect)) * MAZE.mmPerUnit : Number.NaN;
  const halfCorridor = opts.routeTolMm / MAZE.mmPerUnit;
  const deadEndMm = deadEndLengthMm(grid, w, opts.threshold, opts.reachMm);
  const peak = Math.max(peakDeadEndMm, deadEndMm);
  return {
    connected: path !== null,
    pathMm,
    optimalMm,
    ratio: path ? pathMm / optimalMm : Number.NaN,
    alpha1: path ? coverage(MAZE.routes.alpha1.path, path, halfCorridor) : 0,
    alpha2: path ? coverage(MAZE.routes.alpha2.path, path, halfCorridor) : 0,
    deadEndMm,
    peakDeadEndMm: peak,
    retracted: peak > 0 ? 1 - deadEndMm / peak : 0,
  };
}

export function detectD2(input: DetectorInput): DetectorResult {
  const grid = new Float32Array(input.data);
  const o = d2Options(input.params);
  const series = probeSeries(input.meta, PROBE_D2_DEAD_ENDS);
  const peak = series.reduce((m, s) => (s.t >= o.peakFrom ? Math.max(m, s.v) : m), 0);
  let m: D2Measure;
  try { m = measureD2(grid, o, peak); } catch (e) { return { passed: false, value: 0, detail: e instanceof Error ? e.message : String(e) }; }
  const ret = `dead ends ${m.deadEndMm.toFixed(1)} of peak ${m.peakDeadEndMm.toFixed(1)} mm (retracted ${(m.retracted * 100).toFixed(0)}%, need ${(o.retract * 100).toFixed(0)}%)`;
  if (!m.connected) return { passed: false, value: 0, detail: `food blocks not joined by a visible tube; ${ret}; ${consolidationNote(input.meta)}` };
  const route = `alpha2 ${(m.alpha2 * 100).toFixed(0)}% (need ${(o.alpha2Min * 100).toFixed(0)}%), alpha1 ${(m.alpha1 * 100).toFixed(0)}% (max ${(o.alpha1Max * 100).toFixed(0)}%) covered`;
  const pathOk = m.ratio <= o.ratio && m.alpha2 >= o.alpha2Min && m.alpha1 <= o.alpha1Max;
  const retOk = m.retracted >= o.retract && m.peakDeadEndMm >= o.minPeakMm;
  const detail = `path ${m.pathMm.toFixed(1)} mm = ${m.ratio.toFixed(3)}x optimal ${m.optimalMm.toFixed(1)} (limit ${o.ratio}x; ${route}); ${ret}${m.peakDeadEndMm < o.minPeakMm ? `; peak below ${o.minPeakMm} mm (maze never filled)` : ''}`;
  return { passed: pathOk && retOk, value: m.ratio, detail: `${detail}; ${consolidationNote(input.meta)}` };
}
