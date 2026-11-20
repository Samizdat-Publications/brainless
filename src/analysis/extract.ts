// Network extraction: thickness grid (a downsampled readback, values 0..1) to a Graph in dish
// units. Pipeline (TECH.md section 3):
//   threshold (optional hysteresis) inside the dish circle -> drop tiny islands, fill pinholes
//   -> Zhang-Suen thinning -> staircase cleanup (8-connected minimal skeleton)
//   -> skeleton to graph (junction and endpoint pixels clustered into nodes, pixel chains into
//      edges) -> merge junction clusters -> snap food sources -> prune spurs iteratively (never a
//      spur that ends on food) -> drop components that touch no food.
// Pure CPU code with no DOM, so the worker, the harness and the detectors can all import it.
//
// Grid layout: row-major, grid[y * w + x], pixel (x, y) centred at dish ((x + 0.5) / w,
// (y + 0.5) / h), the same orientation as dish units (y down).

import type { Graph, GraphEdge, GraphNode } from './graph';

/** A food source in dish units. */
export interface FoodSource {
  x: number;
  y: number;
  /** Radius in dish units. */
  r: number;
}

/** The dish circle in dish units; everything outside it is treated as empty. */
export interface DishCircle {
  cx: number;
  cy: number;
  r: number;
}

/** Matches core/lanes' default dish (radius 0.47 of the tile, centred). */
export const DEFAULT_DISH: DishCircle = { cx: 0.5, cy: 0.5, r: 0.47 };

export interface ExtractParams {
  /** Foreground threshold on thickness (the "strong" level when hysteresis is on). Default 0.25. */
  threshold?: number;
  /** Hysteresis low level: pixels >= this are kept when connected to strong pixels. Default off. */
  thresholdLow?: number;
  /** Foreground islands smaller than this many pixels are dropped. Default 12. */
  minIsland?: number;
  /** Background holes up to this many pixels are filled (they would make tiny loops). Default 6. */
  maxHole?: number;
  /** Spurs (dead-end branches) shorter than this many pixels are pruned. Default 8. */
  spurLength?: number;
  /** Junctions joined by an edge at most this many pixels long are merged into one. Default 3. */
  junctionMerge?: number;
  /** Half-width (in skeleton pixels) of the moving average used to smooth edge paths. Default 3. */
  smoothRadius?: number;
  /**
   * Extra reach (dish units, beyond the food radius) within which a food with nothing inside
   * its disc is attached to the nearest node or tube by a straight edge. Default: the food radius.
   */
  foodSnap?: number;
  /** Dish circle; null for no circle (whole grid). Default DEFAULT_DISH. */
  dish?: DishCircle | null;
  /** Keep components that touch no food. Default false (also kept when no foods are given). */
  keepUnfed?: boolean;
}

interface Resolved {
  hi: number;
  lo: number;
  minIsland: number;
  maxHole: number;
  spur: number;
  jmerge: number;
  smooth: number;
  foodSnap: number | null;
  dish: DishCircle | null;
  keepUnfed: boolean;
}

function resolve(p: ExtractParams): Resolved {
  const hi = p.threshold ?? 0.25;
  return {
    hi,
    lo: Math.min(hi, p.thresholdLow ?? hi),
    minIsland: p.minIsland ?? 12,
    maxHole: p.maxHole ?? 6,
    spur: p.spurLength ?? 8,
    jmerge: p.junctionMerge ?? 3,
    smooth: p.smoothRadius ?? 3,
    foodSnap: p.foodSnap ?? null,
    dish: p.dish === undefined ? DEFAULT_DISH : p.dish,
    keepUnfed: p.keepUnfed ?? false,
  };
}

// ---------------------------------------------------------------------------------------------
// Neighbourhood tables. Ring order (Zhang-Suen P2..P9): N, NE, E, SE, S, SW, W, NW; bit k = P(k+2).

const RING_DX = [0, 1, 1, 1, 0, -1, -1, -1];
const RING_DY = [-1, -1, 0, 1, 1, 1, 0, -1];

const POP = new Uint8Array(256);
const ZS1 = new Uint8Array(256);
const ZS2 = new Uint8Array(256);
/** Number of 8-connected groups among the set ring pixels. */
const COMPS = new Uint8Array(256);

(function buildTables(): void {
  for (let c = 0; c < 256; c++) {
    const b = (k: number): number => (c >> (k & 7)) & 1;
    let pop = 0;
    let a = 0;
    for (let k = 0; k < 8; k++) {
      pop += b(k);
      if (b(k) === 0 && b(k + 1) === 1) a++;
    }
    POP[c] = pop;
    const p2 = b(0), p4 = b(2), p6 = b(4), p8 = b(6);
    const base = pop >= 2 && pop <= 6 && a === 1;
    ZS1[c] = base && !(p2 && p4 && p6) && !(p4 && p6 && p8) ? 1 : 0;
    ZS2[c] = base && !(p2 && p4 && p8) && !(p2 && p6 && p8) ? 1 : 0;
    const seen = new Uint8Array(8);
    let comps = 0;
    for (let k = 0; k < 8; k++) {
      if (!b(k) || seen[k]) continue;
      comps++;
      const st = [k];
      seen[k] = 1;
      while (st.length) {
        const i = st.pop() as number;
        for (let j = 0; j < 8; j++) {
          if (!b(j) || seen[j]) continue;
          const dx = Math.abs((RING_DX[i] as number) - (RING_DX[j] as number));
          const dy = Math.abs((RING_DY[i] as number) - (RING_DY[j] as number));
          if (dx <= 1 && dy <= 1) { seen[j] = 1; st.push(j); }
        }
      }
    }
    COMPS[c] = comps;
  }
})();

function ringOffsets(W: number): number[] {
  return [-W, -W + 1, 1, W + 1, W, W - 1, -1, -W - 1];
}

function code(m: Uint8Array, i: number, W: number): number {
  return (
    (m[i - W] as number) |
    ((m[i - W + 1] as number) << 1) |
    ((m[i + 1] as number) << 2) |
    ((m[i + W + 1] as number) << 3) |
    ((m[i + W] as number) << 4) |
    ((m[i + W - 1] as number) << 5) |
    ((m[i - 1] as number) << 6) |
    ((m[i - W - 1] as number) << 7)
  );
}

// ---------------------------------------------------------------------------------------------
// Raster stages on a 1-pixel padded mask (W = w + 2, H = h + 2) so neighbour reads need no bounds.

function binarizePadded(grid: ArrayLike<number>, w: number, h: number, p: Resolved): Uint8Array {
  const W = w + 2;
  const H = h + 2;
  const s = new Uint8Array(W * H); // 0 empty, 1 weak, 2 strong
  const queue: number[] = [];
  const d = p.dish;
  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) / h;
    for (let x = 0; x < w; x++) {
      if (d) {
        const u = (x + 0.5) / w;
        if ((u - d.cx) ** 2 + (v - d.cy) ** 2 > d.r * d.r) continue;
      }
      const t = grid[y * w + x] as number;
      const i = (y + 1) * W + x + 1;
      if (t >= p.hi) { s[i] = 2; queue.push(i); } else if (t >= p.lo) s[i] = 1;
    }
  }
  if (p.lo < p.hi) {
    const off = ringOffsets(W);
    while (queue.length) {
      const i = queue.pop() as number;
      for (const o of off) {
        if (s[i + o] === 1) { s[i + o] = 2; queue.push(i + o); }
      }
    }
  }
  for (let i = 0; i < s.length; i++) s[i] = s[i] === 2 ? 1 : 0;
  return s;
}

function removeIslands(m: Uint8Array, W: number, minSize: number): void {
  if (minSize <= 1) return;
  const seen = new Uint8Array(m.length);
  const off = ringOffsets(W);
  const comp: number[] = [];
  for (let s = 0; s < m.length; s++) {
    if (!m[s] || seen[s]) continue;
    comp.length = 0;
    comp.push(s);
    seen[s] = 1;
    for (let k = 0; k < comp.length; k++) {
      const i = comp[k] as number;
      for (const o of off) {
        const j = i + o;
        if (m[j] && !seen[j]) { seen[j] = 1; comp.push(j); }
      }
    }
    if (comp.length < minSize) for (const i of comp) m[i] = 0;
  }
}

function fillHoles(m: Uint8Array, W: number, H: number, maxHole: number): void {
  if (maxHole <= 0) return;
  const seen = new Uint8Array(m.length);
  const off4 = [-W, 1, W, -1];
  const comp: number[] = [];
  for (let s = 0; s < m.length; s++) {
    if (m[s] || seen[s]) continue;
    comp.length = 0;
    comp.push(s);
    seen[s] = 1;
    let border = false;
    for (let k = 0; k < comp.length; k++) {
      const i = comp[k] as number;
      const x = i % W;
      const y = (i - x) / W;
      if (x === 0 || y === 0 || x === W - 1 || y === H - 1) { border = true; continue; }
      for (const o of off4) {
        const j = i + o;
        if (!m[j] && !seen[j]) { seen[j] = 1; comp.push(j); }
      }
    }
    if (!border && comp.length <= maxHole) for (const i of comp) m[i] = 1;
  }
}

function foregroundList(m: Uint8Array): Int32Array {
  let n = 0;
  for (let i = 0; i < m.length; i++) if (m[i]) n++;
  const out = new Int32Array(n);
  n = 0;
  for (let i = 0; i < m.length; i++) if (m[i]) out[n++] = i;
  return out;
}

function thinPadded(m: Uint8Array, W: number): void {
  // Zhang-Suen with a frontier: only pixels touching the background (initially) or next to a
  // pixel deleted in the previous sub-iteration can become deletable, so the work is about the
  // foreground area instead of area times iterations (a filled dish needs about 240 iterations).
  const off = ringOffsets(W);
  const flag = new Uint8Array(m.length);
  let cand: number[] = [];
  for (let i = 0; i < m.length; i++) if (m[i] && code(m, i, W) !== 255) cand.push(i);
  const del: number[] = [];
  for (;;) {
    let changed = false;
    for (const table of [ZS1, ZS2]) {
      del.length = 0;
      for (const i of cand) if (m[i] && table[code(m, i, W)]) del.push(i);
      for (const i of del) m[i] = 0;
      if (del.length) changed = true;
      const next: number[] = [];
      for (const i of cand) flag[i] = 0;
      for (const i of cand) if (m[i] && !flag[i]) { flag[i] = 1; next.push(i); }
      for (const i of del) {
        for (const o of off) {
          const j = i + o;
          if (m[j] && !flag[j]) { flag[j] = 1; next.push(j); }
        }
      }
      cand = next;
    }
    if (!changed) break;
  }
  for (const i of cand) flag[i] = 0;
  const list = foregroundList(m);
  // Staircase cleanup: drop pixels whose neighbours stay 8-connected without them (keeps
  // endpoints), so chain pixels have exactly two neighbours.
  for (;;) {
    let changed = false;
    for (let k = 0; k < list.length; k++) {
      const i = list[k] as number;
      if (!m[i]) continue;
      const c = code(m, i, W);
      if ((POP[c] as number) >= 2 && COMPS[c] === 1) { m[i] = 0; changed = true; }
    }
    if (!changed) break;
  }
}

/** Zhang-Suen thinning plus staircase cleanup of an unpadded 0/1 mask (returns a new mask). */
export function thinMask(mask: ArrayLike<number>, w: number, h: number): Uint8Array {
  const W = w + 2;
  const m = new Uint8Array(W * (h + 2));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) m[(y + 1) * W + x + 1] = mask[y * w + x] ? 1 : 0;
  thinPadded(m, W);
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = m[(y + 1) * W + x + 1] as number;
  return out;
}

// ---------------------------------------------------------------------------------------------
// Working graph in pixel coordinates (pixel centres at x + 0.5).

interface WNode {
  x: number;
  y: number;
  food: number;
  alive: boolean;
  inc: Set<number>;
}

interface WEdge {
  a: number;
  b: number;
  /** Flat [x0, y0, x1, y1, ...]; first point at node a, last at node b. */
  path: number[];
  thick: number;
  alive: boolean;
}

class WorkGraph {
  nodes: WNode[] = [];
  edges: WEdge[] = [];

  addNode(x: number, y: number, food = -1): number {
    this.nodes.push({ x, y, food, alive: true, inc: new Set() });
    return this.nodes.length - 1;
  }

  addEdge(a: number, b: number, path: number[], thick: number): number {
    const id = this.edges.length;
    this.edges.push({ a, b, path, thick, alive: true });
    this.node(a).inc.add(id);
    this.node(b).inc.add(id);
    return id;
  }

  node(i: number): WNode {
    return this.nodes[i] as WNode;
  }

  edge(i: number): WEdge {
    return this.edges[i] as WEdge;
  }

  removeEdge(id: number): void {
    const e = this.edge(id);
    if (!e.alive) return;
    e.alive = false;
    this.node(e.a).inc.delete(id);
    this.node(e.b).inc.delete(id);
  }

  killNode(v: number): void {
    const n = this.node(v);
    for (const e of [...n.inc]) this.removeEdge(e);
    n.alive = false;
  }

  degree(v: number): number {
    let d = 0;
    for (const id of this.node(v).inc) d += this.edge(id).a === this.edge(id).b ? 2 : 1;
    return d;
  }

  pxLen(id: number): number {
    const p = this.edge(id).path;
    let s = 0;
    for (let i = 2; i < p.length; i += 2) s += Math.hypot((p[i] as number) - (p[i - 2] as number), (p[i + 1] as number) - (p[i - 1] as number));
    return s;
  }

  /** Re-pin the path ends of every edge at v to v's position. */
  repin(v: number): void {
    const n = this.node(v);
    for (const id of n.inc) {
      const e = this.edge(id);
      if (e.a === v) { e.path[0] = n.x; e.path[1] = n.y; }
      if (e.b === v) { e.path[e.path.length - 2] = n.x; e.path[e.path.length - 1] = n.y; }
    }
  }

  /** Move every edge end at `from` onto `to` (path ends re-pinned to `to`). */
  redirect(from: number, to: number): void {
    const src = this.node(from);
    const dst = this.node(to);
    for (const id of [...src.inc]) {
      const e = this.edge(id);
      if (e.a === from) e.a = to;
      if (e.b === from) e.b = to;
      src.inc.delete(id);
      dst.inc.add(id);
    }
    src.alive = false;
    this.repin(to);
  }

  /** Contract edge id: its two endpoints become one node (food position wins, else midpoint). */
  contract(id: number): void {
    const e = this.edge(id);
    let keep = e.a;
    let gone = e.b;
    const na = this.node(e.a);
    const nb = this.node(e.b);
    if (nb.food >= 0 && na.food < 0) { keep = e.b; gone = e.a; }
    const k = this.node(keep);
    if (na.food < 0 && nb.food < 0) {
      k.x = (na.x + nb.x) / 2;
      k.y = (na.y + nb.y) / 2;
    }
    this.removeEdge(id);
    this.redirect(gone, keep);
  }

  /** Merge a non-food node with exactly two distinct non-loop edges into one edge. */
  mergeDeg2(v: number): boolean {
    const n = this.node(v);
    if (!n.alive || n.food >= 0 || n.inc.size !== 2) return false;
    const [i1, i2] = [...n.inc] as [number, number];
    const e1 = this.edge(i1);
    const e2 = this.edge(i2);
    if (e1.a === e1.b || e2.a === e2.b) return false;
    const p1 = e1.b === v ? e1.path : reversePath(e1.path);
    const p2 = e2.a === v ? e2.path : reversePath(e2.path);
    const u = e1.b === v ? e1.a : e1.b;
    const w = e2.a === v ? e2.b : e2.a;
    const l1 = this.pxLen(i1);
    const l2 = this.pxLen(i2);
    const thick = l1 + l2 > 0 ? (e1.thick * l1 + e2.thick * l2) / (l1 + l2) : (e1.thick + e2.thick) / 2;
    const path = p1.concat(p2.slice(2));
    this.removeEdge(i1);
    this.removeEdge(i2);
    n.alive = false;
    this.addEdge(u, w, path, thick);
    return true;
  }

  mergeAllDeg2(): void {
    for (let v = 0; v < this.nodes.length; v++) this.mergeDeg2(v);
  }
}

function reversePath(p: number[]): number[] {
  const out = new Array<number>(p.length);
  for (let i = 0, j = p.length - 2; j >= 0; i += 2, j -= 2) { out[i] = p[j] as number; out[i + 1] = p[j + 1] as number; }
  return out;
}

function pushPoint(path: number[], x: number, y: number): void {
  const n = path.length;
  if (n >= 2 && path[n - 2] === x && path[n - 1] === y) return;
  path.push(x, y);
}

// ---------------------------------------------------------------------------------------------
// Skeleton to graph

function traceSkeleton(m: Uint8Array, grid: ArrayLike<number>, w: number, W: number): WorkGraph {
  const g = new WorkGraph();
  const off = ringOffsets(W);
  const cluster = new Int32Array(m.length).fill(-1);
  const isNode = new Uint8Array(m.length);
  const skel = foregroundList(m);
  for (const i of skel) if (POP[code(m, i, W)] !== 2) isNode[i] = 1;
  const px = (i: number): number => (i % W) - 1 + 0.5;
  const py = (i: number): number => Math.floor(i / W) - 1 + 0.5;
  const val = (i: number): number => grid[(Math.floor(i / W) - 1) * w + (i % W) - 1] as number;
  const nodePixels: number[] = [];

  const makeCluster = (seed: number): void => {
    const id = g.nodes.length;
    const st = [seed];
    cluster[seed] = id;
    let sx = 0, sy = 0, n = 0;
    while (st.length) {
      const i = st.pop() as number;
      nodePixels.push(i);
      sx += px(i); sy += py(i); n++;
      for (const o of off) {
        const j = i + o;
        if (isNode[j] && cluster[j] === -1) { cluster[j] = id; st.push(j); }
      }
    }
    g.addNode(sx / n, sy / n);
  };
  for (const i of skel) if (isNode[i] && cluster[i] === -1) makeCluster(i);

  const visited = new Uint8Array(m.length);
  const walk = (p: number, q: number): void => {
    const a = cluster[p] as number;
    const na = g.node(a);
    const path: number[] = [];
    pushPoint(path, na.x, na.y);
    pushPoint(path, px(p), py(p));
    let prev = p;
    let cur = q;
    let ts = 0, tn = 0;
    for (;;) {
      if (cluster[cur] !== -1) break;
      if (visited[cur]) { isNode[cur] = 1; makeCluster(cur); break; }
      visited[cur] = 1;
      pushPoint(path, px(cur), py(cur));
      ts += val(cur); tn++;
      let next = -1;
      for (const o of off) {
        const r = cur + o;
        if (m[r] && r !== prev) { next = r; break; }
      }
      if (next < 0) { isNode[cur] = 1; makeCluster(cur); break; }
      prev = cur;
      cur = next;
    }
    const b = cluster[cur] as number;
    pushPoint(path, px(cur), py(cur));
    const nb = g.node(b);
    pushPoint(path, nb.x, nb.y);
    if (tn === 0) { ts = (val(p) + val(cur)) / 2; tn = 1; }
    g.addEdge(a, b, path, ts / tn);
  };
  const walkFrom = (p: number): void => {
    for (const o of off) {
      const q = p + o;
      if (m[q] && cluster[q] === -1 && !visited[q]) walk(p, q);
    }
  };
  for (let k = 0; k < nodePixels.length; k++) walkFrom(nodePixels[k] as number);
  // Pure cycles (no junction or endpoint): seed a node on one pixel and walk around.
  for (const i of skel) {
    if (isNode[i] || visited[i]) continue;
    isNode[i] = 1;
    const before = nodePixels.length;
    makeCluster(i);
    for (let k = before; k < nodePixels.length; k++) walkFrom(nodePixels[k] as number);
  }
  return g;
}

// ---------------------------------------------------------------------------------------------
// Graph stages

function mergeJunctions(g: WorkGraph, maxLen: number): void {
  for (let changed = true; changed;) {
    changed = false;
    for (let id = 0; id < g.edges.length; id++) {
      const e = g.edge(id);
      if (!e.alive || e.a === e.b) continue;
      const na = g.node(e.a);
      const nb = g.node(e.b);
      if (na.food >= 0 && nb.food >= 0) continue;
      const ja = na.food >= 0 || g.degree(e.a) >= 3;
      const jb = nb.food >= 0 || g.degree(e.b) >= 3;
      if (!ja || !jb || g.pxLen(id) > maxLen) continue;
      g.contract(id);
      changed = true;
    }
  }
}

function removeTinyLoops(g: WorkGraph, maxLen: number): void {
  for (let id = 0; id < g.edges.length; id++) {
    const e = g.edge(id);
    if (e.alive && e.a === e.b && g.pxLen(id) < maxLen) g.removeEdge(id);
  }
}

function pruneSpurs(g: WorkGraph, minLen: number): void {
  g.mergeAllDeg2();
  for (let changed = true; changed;) {
    changed = false;
    for (let v = 0; v < g.nodes.length; v++) {
      const n = g.node(v);
      if (!n.alive || n.food >= 0 || n.inc.size !== 1) continue;
      const id = [...n.inc][0] as number;
      const e = g.edge(id);
      if (e.a === e.b || g.pxLen(id) >= minLen) continue;
      g.killNode(v);
      changed = true;
    }
    removeTinyLoops(g, 2 * minLen);
    g.mergeAllDeg2();
  }
}

function snapFoods(g: WorkGraph, foods: readonly FoodSource[], w: number, h: number, p: Resolved): void {
  const scale = (w + h) / 2;
  foods.forEach((f, fi) => {
    const cx = f.x * w;
    const cy = f.y * h;
    const r = f.r * scale;
    const reach = r + (p.foodSnap ?? f.r) * scale;
    const dist = (x: number, y: number): number => Math.hypot(x - cx, y - cy);
    // 1. Nodes inside the disc merge into the food node at the food centre.
    const inside: number[] = [];
    g.nodes.forEach((n, v) => { if (n.alive && n.food < 0 && dist(n.x, n.y) <= r) inside.push(v); });
    if (inside.length) {
      const F = g.addNode(cx, cy, fi);
      const set = new Set(inside);
      const edges = new Set<number>();
      for (const v of inside) for (const id of g.node(v).inc) edges.add(id);
      for (const id of edges) {
        const e = g.edge(id);
        const pts = e.path;
        const n = pts.length / 2;
        let i0 = 0;
        let i1 = n - 1;
        if (set.has(e.a)) while (i0 < n - 1 && dist(pts[2 * i0] as number, pts[2 * i0 + 1] as number) < r) i0++;
        if (set.has(e.b)) while (i1 > 0 && dist(pts[2 * i1] as number, pts[2 * i1 + 1] as number) < r) i1--;
        const a = set.has(e.a) ? F : e.a;
        const b = set.has(e.b) ? F : e.b;
        const thick = e.thick;
        g.removeEdge(id);
        if (a === F && b === F && i0 > i1) continue; // wholly inside the disc
        const path: number[] = [];
        if (a === F) pushPoint(path, cx, cy);
        for (let k = i0; k <= i1; k++) pushPoint(path, pts[2 * k] as number, pts[2 * k + 1] as number);
        if (b === F) pushPoint(path, cx, cy);
        if (path.length < 4) continue;
        g.addEdge(a, b, path, thick);
      }
      for (const v of inside) g.killNode(v);
      return;
    }
    // 2. Nearest node or tube point within reach.
    let bestNode = -1;
    let bestNodeD = reach;
    g.nodes.forEach((n, v) => {
      if (!n.alive || n.food >= 0) return;
      const d = dist(n.x, n.y);
      if (d <= bestNodeD) { bestNodeD = d; bestNode = v; }
    });
    let bestEdge = -1;
    let bestK = -1;
    let bestEdgeD = reach;
    g.edges.forEach((e, id) => {
      if (!e.alive) return;
      const n = e.path.length / 2;
      for (let k = 1; k < n - 1; k++) {
        const d = dist(e.path[2 * k] as number, e.path[2 * k + 1] as number);
        if (d <= bestEdgeD) { bestEdgeD = d; bestEdge = id; bestK = k; }
      }
    });
    const F = g.addNode(cx, cy, fi);
    if (bestEdge >= 0 && bestEdgeD < bestNodeD) {
      const e = g.edge(bestEdge);
      const pts = e.path;
      const kx = pts[2 * bestK] as number;
      const ky = pts[2 * bestK + 1] as number;
      const inDisc = bestEdgeD <= r;
      const J = inDisc ? F : g.addNode(kx, ky);
      const jx = inDisc ? cx : kx;
      const jy = inDisc ? cy : ky;
      const first = pts.slice(0, 2 * bestK);
      pushPoint(first, jx, jy);
      const second = [jx, jy];
      for (let k = 2 * (bestK + 1); k < pts.length; k += 2) pushPoint(second, pts[k] as number, pts[k + 1] as number);
      const { a, b, thick } = e;
      g.removeEdge(bestEdge);
      g.addEdge(a, J, first, thick);
      g.addEdge(J, b, second, thick);
      if (!inDisc) g.addEdge(J, F, [jx, jy, cx, cy], thick);
    } else if (bestNode >= 0) {
      const n = g.node(bestNode);
      g.addEdge(bestNode, F, [n.x, n.y, cx, cy], 0);
    }
    // 3. Otherwise the food stays an isolated node (metrics report it as unconnected).
  });
}

function dropUnfed(g: WorkGraph): void {
  const comp = new Int32Array(g.nodes.length).fill(-1);
  let c = 0;
  const fed: boolean[] = [];
  for (let s = 0; s < g.nodes.length; s++) {
    if (!g.node(s).alive || comp[s] !== -1) continue;
    comp[s] = c;
    let hasFood = false;
    const st = [s];
    while (st.length) {
      const v = st.pop() as number;
      if (g.node(v).food >= 0) hasFood = true;
      for (const id of g.node(v).inc) {
        const e = g.edge(id);
        for (const u of [e.a, e.b]) if (comp[u] === -1) { comp[u] = c; st.push(u); }
      }
    }
    fed.push(hasFood);
    c++;
  }
  for (let v = 0; v < g.nodes.length; v++) {
    if (g.node(v).alive && !fed[comp[v] as number]) g.killNode(v);
  }
}

// ---------------------------------------------------------------------------------------------
// Output

function smoothPath(p: number[], radius: number): number[] {
  const n = p.length / 2;
  if (radius <= 0 || n <= 2) return p.slice();
  const out = p.slice();
  for (let i = 1; i < n - 1; i++) {
    const r = Math.min(radius, i, n - 1 - i);
    let sx = 0, sy = 0;
    for (let k = i - r; k <= i + r; k++) { sx += p[2 * k] as number; sy += p[2 * k + 1] as number; }
    out[2 * i] = sx / (2 * r + 1);
    out[2 * i + 1] = sy / (2 * r + 1);
  }
  return out;
}

/** Douglas-Peucker on a flat path, keeping endpoints. */
function simplify(p: number[], tol: number): number[] {
  const n = p.length / 2;
  if (n <= 2) return p.slice();
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const st: [number, number][] = [[0, n - 1]];
  while (st.length) {
    const [s, t] = st.pop() as [number, number];
    const x0 = p[2 * s] as number, y0 = p[2 * s + 1] as number;
    const x1 = p[2 * t] as number, y1 = p[2 * t + 1] as number;
    const dx = x1 - x0, dy = y1 - y0;
    const l = Math.hypot(dx, dy);
    let best = -1, bd = tol;
    for (let k = s + 1; k < t; k++) {
      const qx = (p[2 * k] as number) - x0, qy = (p[2 * k + 1] as number) - y0;
      const d = l > 0 ? Math.abs(qx * dy - qy * dx) / l : Math.hypot(qx, qy);
      if (d > bd) { bd = d; best = k; }
    }
    if (best >= 0) { keep[best] = 1; st.push([s, best], [best, t]); }
  }
  const out: number[] = [];
  for (let k = 0; k < n; k++) if (keep[k]) out.push(p[2 * k] as number, p[2 * k + 1] as number);
  return out;
}

function toGraph(g: WorkGraph, w: number, h: number, smooth: number): Graph {
  const map = new Int32Array(g.nodes.length).fill(-1);
  const nodes: GraphNode[] = [];
  g.nodes.forEach((n, v) => {
    if (!n.alive) return;
    if (n.inc.size === 0 && n.food < 0) return;
    map[v] = nodes.length;
    nodes.push({ x: n.x / w, y: n.y / h, food: n.food });
  });
  const edges: GraphEdge[] = [];
  for (const e of g.edges) {
    if (!e.alive) continue;
    const sm = smoothPath(e.path, smooth);
    let length = 0;
    for (let i = 2; i < sm.length; i += 2) {
      length += Math.hypot(((sm[i] as number) - (sm[i - 2] as number)) / w, ((sm[i + 1] as number) - (sm[i - 1] as number)) / h);
    }
    const simp = simplify(sm, 0.5);
    const path: [number, number][] = [];
    for (let i = 0; i < simp.length; i += 2) path.push([(simp[i] as number) / w, (simp[i + 1] as number) / h]);
    edges.push({ a: map[e.a] as number, b: map[e.b] as number, length, thickness: e.thick, path });
  }
  return { nodes, edges };
}

/**
 * Extract the tube network from a thickness grid. Foods are dish-unit points with radii; their
 * index in `foods` becomes `node.food`. Every food appears as a node (isolated when nothing
 * reaches it).
 */
export function extractNetwork(
  grid: ArrayLike<number>,
  w: number,
  h: number,
  foods: readonly FoodSource[] = [],
  params: ExtractParams = {},
): Graph {
  if (grid.length < w * h) throw new Error('extractNetwork: grid is smaller than w * h');
  const p = resolve(params);
  const W = w + 2;
  const H = h + 2;
  const m = binarizePadded(grid, w, h, p);
  removeIslands(m, W, p.minIsland);
  fillHoles(m, W, H, p.maxHole);
  thinPadded(m, W);
  const g = traceSkeleton(m, grid, w, W);
  g.mergeAllDeg2();
  mergeJunctions(g, p.jmerge);
  removeTinyLoops(g, 2 * p.spur);
  snapFoods(g, foods, w, h, p);
  pruneSpurs(g, p.spur);
  mergeJunctions(g, p.jmerge);
  removeTinyLoops(g, 2 * p.spur);
  g.mergeAllDeg2();
  if (!p.keepUnfed && foods.length > 0) dropUnfed(g);
  return toGraph(g, w, h, p.smooth);
}
