// Sporulation (DESIGN 7, QA D10): long starvation plus light turns a plasmodium into stalked fruiting bodies. Pure
// helpers used by PhysarumSim (sim.ts updateSporulation, emitFruiting): the light clock and the fruiting-body
// positions, taken at the junctions of the colony's visible network (analysis/extract.ts), for render/fruiting.ts.

import { extractNetwork } from '../../analysis/extract';

/** One colony's sporulation: when, where, and the fruiting-body positions (field units, 0..1 across the field). */
export interface Sporulation {
  /** Step of the update that triggered it. */
  t: number;
  colony: number;
  lane: number;
  points: { x: number; y: number }[];
}

/**
 * Advances a colony's light clock (sim hours): it runs up while the colony is starved and lit and back down at the
 * same rate otherwise, never below 0. Sporulation triggers when it reaches sporeLightHours.
 */
export function sporeClock(clock: number, starved: boolean, lit: boolean, dtH: number): number {
  return starved && lit ? clock + dtH : Math.max(0, clock - dtH);
}

/** Thins `pts` to at most `max` well-spread points (farthest-point sampling from the first). */
export function spreadPick(pts: readonly { x: number; y: number }[], max: number): { x: number; y: number }[] {
  if (pts.length <= max) return pts.slice();
  const out = [pts[0]!];
  const d = pts.map((p) => Math.hypot(p.x - pts[0]!.x, p.y - pts[0]!.y));
  while (out.length < max) {
    let j = 0;
    for (let i = 1; i < pts.length; i++) if ((d[i] ?? 0) > (d[j] ?? 0)) j = i;
    const q = pts[j]!;
    out.push(q);
    for (let i = 0; i < pts.length; i++) d[i] = Math.min(d[i] ?? 0, Math.hypot(pts[i]!.x - q.x, pts[i]!.y - q.y));
  }
  return out;
}

/**
 * Fruiting-body positions on a thickness grid (w squared, row major, field units (x + 0.5) / w), restricted to the
 * cells where `inside` is true: the junctions (degree 3 or more) of the extracted network first, then its other
 * nodes, then points along its tubes, then the thickest cells, until `min` points are found; at most `max`, spread
 * out. Returns [] when nothing in the mask reaches the threshold.
 */
export function fruitingPoints(
  grid: ArrayLike<number>, w: number, inside: (x: number, y: number) => boolean, max: number,
  opts: { threshold?: number; min?: number } = {},
): { x: number; y: number }[] {
  const thr = opts.threshold ?? 0.2;
  const min = Math.min(max, opts.min ?? Math.min(8, max));
  const masked = new Float32Array(w * w);
  let any = false;
  for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) {
    if (!inside(x, y)) continue;
    const v = grid[y * w + x] ?? 0;
    masked[y * w + x] = v;
    if (v >= thr) any = true;
  }
  if (!any) return [];
  const g = extractNetwork(masked, w, w, [], { threshold: thr, dish: null, keepUnfed: true, minIsland: 4 });
  const deg = new Array<number>(g.nodes.length).fill(0);
  for (const e of g.edges) { deg[e.a] = (deg[e.a] ?? 0) + 1; deg[e.b] = (deg[e.b] ?? 0) + 1; }
  const junctions = g.nodes.filter((_, i) => (deg[i] ?? 0) >= 3).map((n) => ({ x: n.x, y: n.y }));
  let pts = junctions;
  if (pts.length < min) pts = pts.concat(g.nodes.filter((_, i) => (deg[i] ?? 0) < 3).map((n) => ({ x: n.x, y: n.y })));
  if (pts.length < min) {
    for (const e of g.edges) {
      const path = e.path ?? [];
      if (path.length >= 3) { const m = path[Math.floor(path.length / 2)]!; pts.push({ x: m[0], y: m[1] }); }
    }
  }
  if (pts.length < min) {
    // No usable network (a blob or specks): the thickest cells.
    const cells: { x: number; y: number; v: number }[] = [];
    for (let i = 0; i < masked.length; i++) if ((masked[i] ?? 0) >= thr) cells.push({ x: ((i % w) + 0.5) / w, y: (Math.floor(i / w) + 0.5) / w, v: masked[i] ?? 0 });
    cells.sort((a, b) => b.v - a.v);
    pts = pts.concat(spreadPick(cells.slice(0, 400), min - pts.length));
  }
  return spreadPick(pts, max);
}
