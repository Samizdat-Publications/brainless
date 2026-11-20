// Mesh generator for the solver: Tero's "randomly meshed fine lattice" of thin tubes over a region,
// with the food points built in as nodes. Used by the solver tests and to bootstrap SOM-style runs
// without the GPU sim. Coordinates are dish units (0..1), like the rest of src/analysis.
//
// Construction: a triangular lattice of the given spacing, every point jittered inside a disc of
// radius jitter * spacing (seeded), points outside the region dropped, lattice neighbours joined
// when the edge midpoint is inside the region too (so concave polygons do not get chords across the
// gap). Each food point then takes over its nearest free lattice node, which moves onto the food
// position. Finally everything not connected to a food node is dropped.

import type { Graph, GraphEdge, GraphNode } from '../graph';
import { mulberry32 } from './rng';

export type Region =
  | { kind: 'circle'; cx: number; cy: number; r: number }
  | { kind: 'polygon'; points: [number, number][] };

export interface MeshOptions {
  /** Lattice spacing in dish units. */
  spacing: number;
  /** Jitter radius as a fraction of the spacing. Default 0.3. */
  jitter?: number;
  /** Seed for the jitter. Default 1. */
  seed?: number;
}

export function insideRegion(region: Region, x: number, y: number): boolean {
  if (region.kind === 'circle') {
    const dx = x - region.cx;
    const dy = y - region.cy;
    return dx * dx + dy * dy <= region.r * region.r;
  }
  // Ray casting (even-odd).
  const pts = region.points;
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i]!;
    const [xj, yj] = pts[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function bounds(region: Region): [number, number, number, number] {
  if (region.kind === 'circle') return [region.cx - region.r, region.cy - region.r, region.cx + region.r, region.cy + region.r];
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [x, y] of region.points) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  return [x0, y0, x1, y1];
}

/** Builds the jittered lattice mesh. Node `food` = index into `food`, or -1. */
export function meshLattice(region: Region, food: [number, number][], opts: MeshOptions): Graph {
  const s = opts.spacing;
  if (!(s > 0)) throw new Error('spacing must be positive.');
  const jitter = (opts.jitter ?? 0.3) * s;
  const rng = mulberry32(opts.seed ?? 1);
  const [bx0, by0, bx1, by1] = bounds(region);
  const rowH = (s * Math.sqrt(3)) / 2;
  const cols = Math.ceil((bx1 - bx0) / s) + 2;
  const rows = Math.ceil((by1 - by0) / rowH) + 2;

  // Lattice points (jittered); index grid -1 where dropped.
  const grid = new Int32Array(cols * rows).fill(-1);
  const xs: number[] = [];
  const ys: number[] = [];
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      // Draw the jitter for every lattice site so the stream does not depend on the region.
      const ang = rng() * Math.PI * 2;
      const rad = Math.sqrt(rng()) * jitter;
      const x = bx0 - s / 2 + i * s + (j & 1 ? s / 2 : 0) + Math.cos(ang) * rad;
      const y = by0 - rowH / 2 + j * rowH + Math.sin(ang) * rad;
      if (!insideRegion(region, x, y)) continue;
      grid[j * cols + i] = xs.length;
      xs.push(x);
      ys.push(y);
    }
  }
  const foodOf = new Int32Array(xs.length).fill(-1);
  // Snap each food point onto its nearest free lattice node.
  food.forEach(([fx, fy], fi) => {
    let best = -1;
    let bestD = Infinity;
    for (let k = 0; k < xs.length; k++) {
      if (foodOf[k] !== -1) continue;
      const dx = xs[k]! - fx;
      const dy = ys[k]! - fy;
      const dd = dx * dx + dy * dy;
      if (dd < bestD) {
        bestD = dd;
        best = k;
      }
    }
    if (best < 0) throw new Error(`no lattice node left for food ${fi}.`);
    foodOf[best] = fi;
    xs[best] = fx;
    ys[best] = fy;
  });

  const pairs: [number, number][] = [];
  const link = (a: number, b: number): void => {
    if (a < 0 || b < 0) return;
    if (!insideRegion(region, (xs[a]! + xs[b]!) / 2, (ys[a]! + ys[b]!) / 2)) return;
    pairs.push([a, b]);
  };
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const a = grid[j * cols + i]!;
      if (a < 0) continue;
      if (i + 1 < cols) link(a, grid[j * cols + i + 1]!);
      if (j + 1 < rows) {
        const up = (j + 1) * cols;
        if (j & 1) {
          link(a, grid[up + i]!);
          if (i + 1 < cols) link(a, grid[up + i + 1]!);
        } else {
          if (i > 0) link(a, grid[up + i - 1]!);
          link(a, grid[up + i]!);
        }
      }
    }
  }

  // Keep only what is connected to food (or everything when there is no food).
  const adj: number[][] = xs.map(() => []);
  for (const [a, b] of pairs) {
    adj[a]!.push(b);
    adj[b]!.push(a);
  }
  const keep = new Uint8Array(xs.length);
  const stack: number[] = [];
  for (let k = 0; k < xs.length; k++) {
    if (foodOf[k] !== -1 || food.length === 0) {
      keep[k] = 1;
      stack.push(k);
    }
  }
  while (stack.length) {
    const k = stack.pop()!;
    for (const nb of adj[k]!) {
      if (!keep[nb]) {
        keep[nb] = 1;
        stack.push(nb);
      }
    }
  }
  const remap = new Int32Array(xs.length).fill(-1);
  const nodes: GraphNode[] = [];
  for (let k = 0; k < xs.length; k++) {
    if (!keep[k]) continue;
    remap[k] = nodes.length;
    nodes.push({ x: xs[k]!, y: ys[k]!, food: foodOf[k]! });
  }
  const edges: GraphEdge[] = [];
  for (const [a, b] of pairs) {
    const ra = remap[a]!;
    const rb = remap[b]!;
    if (ra < 0 || rb < 0) continue;
    const length = Math.hypot(xs[a]! - xs[b]!, ys[a]! - ys[b]!);
    if (!(length > 0)) continue;
    edges.push({ a: ra, b: rb, length });
  }
  return { nodes, edges };
}

/**
 * Seeded random food layout: `count` points inside the region, at least `minDist` apart and at least
 * `margin` inside a circle's rim (polygons: points only need to be inside). Dart throwing.
 */
export function randomFood(region: Region, count: number, minDist: number, seed = 1, margin = 0): [number, number][] {
  const rng = mulberry32(seed);
  const [x0, y0, x1, y1] = bounds(region);
  const out: [number, number][] = [];
  let tries = 0;
  while (out.length < count) {
    if (++tries > count * 20000) throw new Error('randomFood: could not place all points; lower minDist.');
    const x = x0 + rng() * (x1 - x0);
    const y = y0 + rng() * (y1 - y0);
    if (region.kind === 'circle') {
      if (Math.hypot(x - region.cx, y - region.cy) > region.r - margin) continue;
    } else if (!insideRegion(region, x, y)) continue;
    if (out.some(([px, py]) => Math.hypot(px - x, py - y) < minDist)) continue;
    out.push([x, y]);
  }
  return out;
}
