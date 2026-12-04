// Display smoothing for map polylines (M8 polish, backlog M1). The Map Lab road graph is snapped to a
// 1/320 grid (region.ts: Natural Earth's T-junctions rarely share a vertex), so its paths step from
// cell to cell. Scoring keeps the snapped graph; only the drawing is smoothed: Douglas-Peucker drops the
// grid steps (tolerance under one cell), then Chaikin corner cutting rounds the joints. Endpoints, and so
// the towns and junctions, stay exactly where they are.
import type { Graph } from '../analysis/graph.ts';

export type Pt = readonly [number, number];

/** Douglas-Peucker simplification (iterative), keeping both endpoints. */
export function simplify(pts: readonly Pt[], tol: number): Pt[] {
  const n = pts.length;
  if (n <= 2) return pts.slice();
  const keep = new Uint8Array(n);
  keep[0] = 1; keep[n - 1] = 1;
  const stack: [number, number][] = [[0, n - 1]];
  const t2 = tol * tol;
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [ax, ay] = pts[a]!; const [bx, by] = pts[b]!;
    const dx = bx - ax; const dy = by - ay; const l2 = dx * dx + dy * dy;
    let best = -1; let bd = t2;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = pts[i]!;
      let d2: number;
      if (l2 < 1e-18) d2 = (px - ax) ** 2 + (py - ay) ** 2;
      else {
        const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2));
        d2 = (px - ax - t * dx) ** 2 + (py - ay - t * dy) ** 2;
      }
      if (d2 > bd) { bd = d2; best = i; }
    }
    if (best >= 0) { keep[best] = 1; stack.push([a, best], [best, b]); }
  }
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(pts[i]!);
  return out;
}

/** Chaikin corner cutting, `iterations` times, endpoints kept. */
export function chaikin(pts: readonly Pt[], iterations = 2): Pt[] {
  let cur = pts.slice();
  for (let k = 0; k < iterations && cur.length > 2; k++) {
    const next: Pt[] = [cur[0]!];
    for (let i = 0; i + 1 < cur.length; i++) {
      const [ax, ay] = cur[i]!; const [bx, by] = cur[i + 1]!;
      if (i > 0) next.push([0.75 * ax + 0.25 * bx, 0.75 * ay + 0.25 * by]);
      if (i + 2 < cur.length) next.push([0.25 * ax + 0.75 * bx, 0.25 * ay + 0.75 * by]);
    }
    next.push(cur[cur.length - 1]!);
    cur = next;
  }
  return cur;
}

/** A path drawn smooth: grid steps removed, corners rounded. `tol` in the path's units. */
export function smoothPath(pts: readonly Pt[], tol: number, iterations = 2): [number, number][] {
  return chaikin(simplify(pts, tol), iterations).map(([x, y]) => [x, y]);
}

/** The same graph with every edge path smoothed for drawing (nodes, lengths and topology unchanged). */
export function smoothGraph(g: Graph, tol = 0.8 / 320): Graph {
  return {
    nodes: g.nodes,
    edges: g.edges.map((e) => (e.path && e.path.length > 2 ? { ...e, path: smoothPath(e.path, tol) } : e)),
  };
}
