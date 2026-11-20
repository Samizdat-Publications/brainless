// Proximity graphs over a point set (MST, Gabriel, relative neighbourhood, Delaunay) and a
// buffer-overlap similarity between two networks. Pure CPU code, no DOM, importable from the
// worker, the harness and the detectors alike. Coordinates are dish units unless noted.

import Delaunator from 'delaunator';
import type { Graph, GraphEdge } from './graph';

export interface Point {
  x: number;
  y: number;
}

/** Node i of every returned graph is point i, with `food = i`. */
function pointNodes(points: readonly Point[]): Graph['nodes'] {
  return points.map((p, i) => ({ x: p.x, y: p.y, food: i }));
}

function straightEdge(points: readonly Point[], a: number, b: number): GraphEdge {
  const pa = points[a] as Point;
  const pb = points[b] as Point;
  return { a, b, length: Math.hypot(pb.x - pa.x, pb.y - pa.y), path: [[pa.x, pa.y], [pb.x, pb.y]] };
}

function graphFromPairs(points: readonly Point[], pairs: readonly [number, number][]): Graph {
  return { nodes: pointNodes(points), edges: pairs.map(([a, b]) => straightEdge(points, a, b)) };
}

/**
 * Euclidean minimum spanning tree edges by Prim's algorithm on the complete graph, O(n^2).
 * Robust to duplicate and collinear points. Returned pairs are [parent, child].
 */
export function mstPairs(points: readonly Point[]): [number, number][] {
  const n = points.length;
  const out: [number, number][] = [];
  if (n < 2) return out;
  const inTree = new Uint8Array(n);
  const best = new Float64Array(n).fill(Infinity);
  const from = new Int32Array(n).fill(-1);
  best[0] = 0;
  for (let it = 0; it < n; it++) {
    let u = -1;
    let bu = Infinity;
    for (let i = 0; i < n; i++) {
      if (!inTree[i] && (best[i] as number) < bu) { bu = best[i] as number; u = i; }
    }
    if (u < 0) break;
    inTree[u] = 1;
    const fu = from[u] as number;
    if (fu >= 0) out.push([fu, u]);
    const pu = points[u] as Point;
    for (let v = 0; v < n; v++) {
      if (inTree[v]) continue;
      const pv = points[v] as Point;
      const d = Math.hypot(pv.x - pu.x, pv.y - pu.y);
      if (d < (best[v] as number)) { best[v] = d; from[v] = u; }
    }
  }
  return out;
}

/** Total Euclidean length of the MST over the points. */
export function mstLength(points: readonly Point[]): number {
  let s = 0;
  for (const [a, b] of mstPairs(points)) {
    const pa = points[a] as Point;
    const pb = points[b] as Point;
    s += Math.hypot(pb.x - pa.x, pb.y - pa.y);
  }
  return s;
}

export function mstGraph(points: readonly Point[]): Graph {
  return graphFromPairs(points, mstPairs(points));
}

interface Triangulation {
  /** Unique undirected edges, a < b. */
  pairs: [number, number][];
  /** For each pair, the opposite vertices of its one or two triangles (-1 when absent). */
  opposite: [number, number][];
}

function triangulate(points: readonly Point[]): Triangulation {
  const n = points.length;
  const pairs: [number, number][] = [];
  const opposite: [number, number][] = [];
  if (n < 2) return { pairs, opposite };
  const coords = new Float64Array(n * 2);
  for (let i = 0; i < n; i++) {
    const p = points[i] as Point;
    coords[2 * i] = p.x;
    coords[2 * i + 1] = p.y;
  }
  const d = new Delaunator(coords);
  const tri = d.triangles;
  const half = d.halfedges;
  if (tri.length === 0) {
    // All points collinear (or all duplicates): the triangulation degenerates to the sorted chain.
    const order = points.map((_, i) => i);
    const p0 = points[0] as Point;
    let far = 0;
    let farD = -1;
    for (let i = 0; i < n; i++) {
      const p = points[i] as Point;
      const dd = Math.hypot(p.x - p0.x, p.y - p0.y);
      if (dd > farD) { farD = dd; far = i; }
    }
    const pf = points[far] as Point;
    const ux = pf.x - p0.x;
    const uy = pf.y - p0.y;
    const t = (i: number): number => { const p = points[i] as Point; return (p.x - p0.x) * ux + (p.y - p0.y) * uy; };
    order.sort((a, b) => t(a) - t(b));
    for (let k = 1; k < order.length; k++) {
      const a = order[k - 1] as number;
      const b = order[k] as number;
      const pa = points[a] as Point;
      const pb = points[b] as Point;
      if (pa.x === pb.x && pa.y === pb.y) continue;
      pairs.push(a < b ? [a, b] : [b, a]);
      opposite.push([-1, -1]);
    }
    return { pairs, opposite };
  }
  for (let e = 0; e < tri.length; e++) {
    const h = half[e] as number;
    if (h !== -1 && h < e) continue;
    const a = tri[e] as number;
    const b = tri[e % 3 === 2 ? e - 2 : e + 1] as number;
    const oppOf = (edge: number): number => tri[edge % 3 === 0 ? edge + 2 : edge - 1] as number;
    const o1 = oppOf(e);
    const o2 = h === -1 ? -1 : oppOf(h);
    pairs.push(a < b ? [a, b] : [b, a]);
    opposite.push([o1, o2]);
  }
  return { pairs, opposite };
}

/** Delaunay triangulation (delaunator). Duplicate points are skipped by delaunator. */
export function delaunayGraph(points: readonly Point[]): Graph {
  return graphFromPairs(points, triangulate(points).pairs);
}

/**
 * Gabriel graph: Delaunay edges whose diametral disc holds no other point. Checking the one or
 * two opposite triangle vertices is sufficient for a Delaunay edge.
 */
export function gabrielGraph(points: readonly Point[]): Graph {
  const t = triangulate(points);
  const keep: [number, number][] = [];
  t.pairs.forEach(([a, b], i) => {
    const pa = points[a] as Point;
    const pb = points[b] as Point;
    const mx = (pa.x + pb.x) / 2;
    const my = (pa.y + pb.y) / 2;
    const r2 = ((pb.x - pa.x) ** 2 + (pb.y - pa.y) ** 2) / 4;
    const [o1, o2] = t.opposite[i] as [number, number];
    const inside = (o: number): boolean => {
      if (o < 0) return false;
      const p = points[o] as Point;
      return (p.x - mx) ** 2 + (p.y - my) ** 2 < r2 * (1 - 1e-12);
    };
    if (!inside(o1) && !inside(o2)) keep.push([a, b]);
  });
  return graphFromPairs(points, keep);
}

/**
 * Relative neighbourhood graph: edge (p, q) unless some r is closer to both p and q than they
 * are to each other. RNG is a subgraph of Gabriel, so only Gabriel edges are tested; the lune test
 * runs against all points (O(E n), fine for a few thousand points).
 */
export function rngGraph(points: readonly Point[]): Graph {
  const g = gabrielGraph(points);
  const keep: [number, number][] = [];
  for (const e of g.edges) {
    const pa = points[e.a] as Point;
    const pb = points[e.b] as Point;
    const d2 = (pb.x - pa.x) ** 2 + (pb.y - pa.y) ** 2;
    let blocked = false;
    for (let r = 0; r < points.length && !blocked; r++) {
      if (r === e.a || r === e.b) continue;
      const p = points[r] as Point;
      const da = (p.x - pa.x) ** 2 + (p.y - pa.y) ** 2;
      const db = (p.x - pb.x) ** 2 + (p.y - pb.y) ** 2;
      if (Math.max(da, db) < d2 * (1 - 1e-12)) blocked = true;
    }
    if (!blocked) keep.push([e.a, e.b]);
  }
  return graphFromPairs(points, keep);
}

// ---------------------------------------------------------------------------------------------
// Buffer-overlap similarity

type Seg = [number, number, number, number];

function edgePolyline(g: Graph, e: GraphEdge): [number, number][] {
  if (e.path && e.path.length >= 2) return e.path;
  const a = g.nodes[e.a];
  const b = g.nodes[e.b];
  if (!a || !b) return [];
  return [[a.x, a.y], [b.x, b.y]];
}

function segments(g: Graph): Seg[] {
  const out: Seg[] = [];
  for (const e of g.edges) {
    const p = edgePolyline(g, e);
    for (let i = 1; i < p.length; i++) {
      const s = p[i - 1] as [number, number];
      const t = p[i] as [number, number];
      out.push([s[0], s[1], t[0], t[1]]);
    }
  }
  return out;
}

function segDist2(px: number, py: number, s: Seg): number {
  const [x0, y0, x1, y1] = s;
  const dx = x1 - x0;
  const dy = y1 - y0;
  const l2 = dx * dx + dy * dy;
  let t = l2 > 0 ? ((px - x0) * dx + (py - y0) * dy) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const qx = x0 + t * dx - px;
  const qy = y0 + t * dy - py;
  return qx * qx + qy * qy;
}

/** Uniform hash grid of segments for "is any segment within d of this point" queries. */
class SegGrid {
  private readonly cells = new Map<number, Seg[]>();
  constructor(private readonly segs: Seg[], private readonly cell: number) {
    for (const s of segs) {
      const x0 = Math.floor(Math.min(s[0], s[2]) / cell);
      const x1 = Math.floor(Math.max(s[0], s[2]) / cell);
      const y0 = Math.floor(Math.min(s[1], s[3]) / cell);
      const y1 = Math.floor(Math.max(s[1], s[3]) / cell);
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const k = SegGrid.key(x, y);
          let list = this.cells.get(k);
          if (!list) { list = []; this.cells.set(k, list); }
          list.push(s);
        }
      }
    }
  }
  private static key(x: number, y: number): number {
    return (x + 32768) * 65536 + (y + 32768);
  }
  near(px: number, py: number, d: number): boolean {
    if (this.segs.length === 0) return false;
    const d2 = d * d;
    const cx = Math.floor(px / this.cell);
    const cy = Math.floor(py / this.cell);
    for (let y = cy - 1; y <= cy + 1; y++) {
      for (let x = cx - 1; x <= cx + 1; x++) {
        const list = this.cells.get(SegGrid.key(x, y));
        if (!list) continue;
        for (const s of list) if (segDist2(px, py, s) <= d2) return true;
      }
    }
    return false;
  }
}

/** Fraction of `of`'s length lying within `d` of `ref`, by sampling at d / 4 spacing. */
function coveredFraction(of: Seg[], ref: SegGrid, d: number): number {
  const step = d / 4;
  let total = 0;
  let near = 0;
  for (const s of of) {
    const len = Math.hypot(s[2] - s[0], s[3] - s[1]);
    if (len === 0) continue;
    const n = Math.max(1, Math.ceil(len / step));
    const w = len / n;
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      const px = s[0] + (s[2] - s[0]) * t;
      const py = s[1] + (s[3] - s[1]) * t;
      total += w;
      if (ref.near(px, py, d)) near += w;
    }
  }
  return total > 0 ? near / total : 0;
}

export interface Similarity {
  /** Fraction of b's length within bufferDist of a (recall of b, when b is the real network). */
  bNearA: number;
  /** Fraction of a's length within bufferDist of b (precision of a against b). */
  aNearB: number;
  /** Harmonic mean of the two (0 when either is 0). */
  f1: number;
}

/** Buffer-overlap similarity between two networks (same units as bufferDist). */
export function similarity(a: Graph, b: Graph, bufferDist: number): Similarity {
  if (!(bufferDist > 0)) throw new Error('similarity: bufferDist must be positive');
  const sa = segments(a);
  const sb = segments(b);
  const bNearA = coveredFraction(sb, new SegGrid(sa, bufferDist), bufferDist);
  const aNearB = coveredFraction(sa, new SegGrid(sb, bufferDist), bufferDist);
  const f1 = bNearA + aNearB > 0 ? (2 * bNearA * aNearB) / (bNearA + aNearB) : 0;
  return { bNearA, aNearB, f1 };
}
