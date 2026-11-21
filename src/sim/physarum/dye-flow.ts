// Dye tracer flow field (M5 task 9, D-018): the transport velocity the dye advects along.
// Pure CPU code (the look runs it in the consolidation worker, vitest runs it directly).
//
// From the visible network: the Tero solver's Hagen-Poiseuille flows (TeroSolver.flowBetween) from the
// node nearest the drop to each reached food node, summed (no food reached: to the leaves farthest from
// the drop). Mean speed in a tube is |Q| / area, and the lumen area goes as sqrt(D) when D ~ r^4, so
// speed = |Q| / sqrt(D), normalised so the fastest tube is 1. Direction times speed is stamped along each
// tube's polyline onto the half-res grid with the solver raster's footprint (full value within half a
// cell of the line, smoothstep falloff to 0 at `radius`; the falloff is a velocity shear across the tube,
// which together with the oscillation spreads the dye like Taylor dispersion).

import type { Graph } from '../../analysis/graph';
import { TeroSolver } from '../../analysis/solver/tero';

export interface DyeFlowOptions {
  /** Half-res grid side (sim size / 2). */
  size: number;
  /** Stamp radius in cells. Default 2. */
  radius?: number;
  /** Conductivity per edge (default from thickness: D = max(0.05, thickness)^4, Poiseuille with thickness as the radius). */
  d?: ArrayLike<number>;
  /** Leaves used as sinks when no food is reached. Default 3. */
  leaves?: number;
}

export interface DyeFlow {
  vx: Float32Array;
  vy: Float32Array;
  /** Source node and sink nodes used (-1 / empty when the drop is not on a network). */
  source: number;
  sinks: number[];
  /** Signed flow per edge (a to b positive) and normalised speed per edge. */
  q: Float64Array;
  speed: Float64Array;
}

/** Conductivity from the visible tube thickness (approximate: thickness taken as proportional to the radius). */
export function thicknessConductivity(g: Graph): Float64Array {
  return Float64Array.from(g.edges, (e) => Math.max(0.05, Math.min(1, e.thickness ?? 0.3)) ** 4);
}

/** Per-edge speed |q| / sqrt(D), normalised so the fastest edge is 1 (all 0 when nothing flows). */
export function tubeSpeeds(q: ArrayLike<number>, d: ArrayLike<number>): Float64Array {
  const out = new Float64Array(q.length);
  let mx = 0;
  for (let i = 0; i < q.length; i++) {
    const di = d[i]!;
    const v = di > 0 ? Math.abs(q[i]!) / Math.sqrt(di) : 0;
    out[i] = v;
    if (v > mx) mx = v;
  }
  if (mx > 0) for (let i = 0; i < out.length; i++) out[i]! /= mx;
  return out;
}

/** Edge polyline from node a to node b (dish units). */
function edgePath(g: Graph, i: number): [number, number][] {
  const e = g.edges[i]!;
  const A = g.nodes[e.a]!; const B = g.nodes[e.b]!;
  if (!e.path || e.path.length < 2) return [[A.x, A.y], [B.x, B.y]];
  const p0 = e.path[0]!;
  const pn = e.path[e.path.length - 1]!;
  // Orient a to b (extract.ts already does; this guards hand-built graphs).
  const da = Math.hypot(p0[0] - A.x, p0[1] - A.y) + Math.hypot(pn[0] - B.x, pn[1] - B.y);
  const db = Math.hypot(p0[0] - B.x, p0[1] - B.y) + Math.hypot(pn[0] - A.x, pn[1] - A.y);
  return db < da ? [...e.path].reverse() : e.path;
}

/**
 * Rasterizes signed edge flows as a velocity field: direction a to b times sign(q) times speed, along
 * every tube. Overlapping stamps keep the larger magnitude.
 */
export function rasterizeFlow(g: Graph, q: ArrayLike<number>, speed: ArrayLike<number>, size: number, radius = 2): { vx: Float32Array; vy: Float32Array } {
  const vx = new Float32Array(size * size);
  const vy = new Float32Array(size * size);
  const mag = new Float32Array(size * size);
  const r2 = radius * radius;
  for (let i = 0; i < g.edges.length; i++) {
    const s = speed[i]!;
    if (!(s > 1e-4)) continue;
    const sgn = q[i]! >= 0 ? 1 : -1;
    const pts = edgePath(g, i);
    for (let k = 1; k < pts.length; k++) {
      const ax = pts[k - 1]![0] * size; const ay = pts[k - 1]![1] * size;
      const bx = pts[k]![0] * size; const by = pts[k]![1] * size;
      const dx = bx - ax; const dy = by - ay;
      const ll = dx * dx + dy * dy;
      if (ll <= 0) continue;
      const inv = 1 / Math.sqrt(ll);
      const ux = dx * inv * sgn; const uy = dy * inv * sgn;
      const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - radius)); const x1 = Math.min(size - 1, Math.ceil(Math.max(ax, bx) + radius));
      const y0 = Math.max(0, Math.floor(Math.min(ay, by) - radius)); const y1 = Math.min(size - 1, Math.ceil(Math.max(ay, by) + radius));
      for (let y = y0; y <= y1; y++) {
        const cy = y + 0.5;
        for (let x = x0; x <= x1; x++) {
          const cx = x + 0.5;
          let t = ((cx - ax) * dx + (cy - ay) * dy) / ll;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const ex = ax + t * dx - cx; const ey = ay + t * dy - cy;
          const dd = ex * ex + ey * ey;
          if (dd >= r2) continue;
          const u = Math.min(1, (radius - Math.sqrt(dd)) / Math.max(1e-6, radius - 0.5));
          const v = s * u * u * (3 - 2 * u);
          const c = y * size + x;
          if (v > mag[c]!) { mag[c] = v; vx[c] = ux * v; vy[c] = uy * v; }
        }
      }
    }
  }
  return { vx, vy };
}

function polyLength(p: readonly [number, number][]): number {
  let l = 0;
  for (let k = 1; k < p.length; k++) l += Math.hypot(p[k]![0] - p[k - 1]![0], p[k]![1] - p[k - 1]![1]);
  return l;
}

/**
 * The dye enters where it was dropped, not at the nearest junction: splits the tube nearest (x, y) at the
 * closest point of its polyline with a new node (unless an existing node is within `snap`). Returns the
 * graph, per-edge conductivities and the original edge index of every edge (both halves map to the split one).
 */
export function splitAtDrop(g: Graph, d: ArrayLike<number>, x: number, y: number, snap = 0.004): { graph: Graph; d: Float64Array; origin: number[]; source: number } {
  const origin = g.edges.map((_, i) => i);
  let bi = -1; let bk = 0; let bd = Infinity; let bp: [number, number] = [x, y];
  for (let i = 0; i < g.edges.length; i++) {
    const pts = edgePath(g, i);
    for (let k = 1; k < pts.length; k++) {
      const [ax, ay] = pts[k - 1]!; const [bx, by] = pts[k]!;
      const dx = bx - ax; const dy = by - ay; const ll = dx * dx + dy * dy;
      const t = ll > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / ll)) : 0;
      const px = ax + t * dx; const py = ay + t * dy;
      const dd = Math.hypot(px - x, py - y);
      if (dd < bd) { bd = dd; bi = i; bk = k; bp = [px, py]; }
    }
  }
  const dd = Float64Array.from(d);
  if (bi < 0) return { graph: g, d: dd, origin, source: -1 };
  const e = g.edges[bi]!;
  const A = g.nodes[e.a]!; const B = g.nodes[e.b]!;
  const da = Math.hypot(A.x - bp[0], A.y - bp[1]); const db = Math.hypot(B.x - bp[0], B.y - bp[1]);
  if (Math.min(da, db) <= snap) return { graph: g, d: dd, origin, source: da <= db ? e.a : e.b };
  const pts = edgePath(g, bi);
  const p1: [number, number][] = [...pts.slice(0, bk), bp];
  const p2: [number, number][] = [bp, ...pts.slice(bk)];
  const l1 = polyLength(p1); const l2 = polyLength(p2);
  const tot = Math.max(1e-12, l1 + l2);
  const n = g.nodes.length;
  const nodes = [...g.nodes, { x: bp[0], y: bp[1], food: -1 }];
  const edges = g.edges.slice();
  edges[bi] = { ...e, b: n, path: p1, length: Math.max(1e-9, (e.length * l1) / tot) };
  edges.push({ ...e, a: n, path: p2, length: Math.max(1e-9, (e.length * l2) / tot) });
  origin.push(bi);
  const d2 = new Float64Array(edges.length);
  d2.set(dd); d2[edges.length - 1] = dd[bi]!;
  return { graph: { nodes, edges }, d: d2, origin, source: n };
}

/** Node nearest the point among nodes with at least one edge (-1 when the graph has no edges). */
export function nearestNetworkNode(g: Graph, x: number, y: number): number {
  const deg = new Int32Array(g.nodes.length);
  for (const e of g.edges) { deg[e.a]!++; deg[e.b]!++; }
  let best = -1; let bd = Infinity;
  g.nodes.forEach((n, i) => {
    if (!deg[i]) return;
    const d = Math.hypot(n.x - x, n.y - y);
    if (d < bd) { bd = d; best = i; }
  });
  return best;
}

/** Sinks for a drop at `source`: food nodes in its component, else the `leaves` leaves farthest from the drop point. */
export function dyeSinks(g: Graph, source: number, x: number, y: number, leaves = 3): number[] {
  const n = g.nodes.length;
  const adj: number[][] = Array.from({ length: n }, () => []);
  for (const e of g.edges) { if (e.a !== e.b) { adj[e.a]!.push(e.b); adj[e.b]!.push(e.a); } }
  const seen = new Uint8Array(n);
  const comp: number[] = [];
  const stack = [source];
  seen[source] = 1;
  while (stack.length) {
    const v = stack.pop()!;
    comp.push(v);
    for (const u of adj[v]!) if (!seen[u]) { seen[u] = 1; stack.push(u); }
  }
  const foods = comp.filter((v) => v !== source && g.nodes[v]!.food >= 0);
  if (foods.length) return foods;
  return comp
    .filter((v) => v !== source && adj[v]!.length === 1)
    .sort((a, b) => Math.hypot(g.nodes[b]!.x - x, g.nodes[b]!.y - y) - Math.hypot(g.nodes[a]!.x - x, g.nodes[a]!.y - y))
    .slice(0, leaves);
}

/** The whole dye flow computation for a drop at (x, y) in dish units. */
export function computeDyeFlow(graph: Graph, x: number, y: number, opts: DyeFlowOptions): DyeFlow {
  const size = opts.size;
  const empty = (): DyeFlow => ({ vx: new Float32Array(size * size), vy: new Float32Array(size * size), source: -1, sinks: [], q: new Float64Array(graph.edges.length), speed: new Float64Array(graph.edges.length) });
  // The solver rejects self loops and zero lengths.
  const keep = graph.edges.map((e, i) => (e.a !== e.b && e.length > 0 ? i : -1)).filter((i) => i >= 0);
  const g0: Graph = { nodes: graph.nodes, edges: keep.map((i) => graph.edges[i]!) };
  const dAll = opts.d ?? thicknessConductivity(graph);
  const split = splitAtDrop(g0, Float64Array.from(keep, (i) => dAll[i]!), x, y);
  const g = split.graph; const d = split.d; const source = split.source;
  if (source < 0) return empty();
  const sinks = dyeSinks(g, source, x, y, opts.leaves ?? 3);
  if (!sinks.length) return { ...empty(), source };
  const solver = new TeroSolver(g, { terminals: [source, ...sinks], initialD: d, noise: 0 });
  const qSub = new Float64Array(g.edges.length);
  const tmp = new Float64Array(g.edges.length);
  for (const t of sinks) {
    solver.flowBetween(source, t, tmp);
    for (let i = 0; i < tmp.length; i++) qSub[i]! += tmp[i]!;
  }
  const speedSub = tubeSpeeds(qSub, d);
  const { vx, vy } = rasterizeFlow(g, qSub, speedSub, size, opts.radius ?? 2);
  // Back to the input graph's edge indexing.
  const q = new Float64Array(graph.edges.length);
  const speed = new Float64Array(graph.edges.length);
  split.origin.forEach((k0, k) => {
    // A split tube reports the half with the larger flow.
    const i = keep[k0]!;
    if (Math.abs(qSub[k]!) >= Math.abs(q[i]!)) { q[i] = qSub[k]!; speed[i] = speedSub[k]!; }
  });
  return { vx, vy, source, sinks, q, speed };
}
