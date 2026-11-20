// Solver to sim feedback: rasterize per-edge conductivity onto the half-resolution guidance grid.
// Output is a Float32Array of size * size (size = field width / 2), row-major (index y * size + x),
// cell (x, y) covering dish coordinates [x / size, (x + 1) / size) by [y / size, (y + 1) / size),
// same orientation as the sim's half-res channels. Values are 0..1: each edge stamps
// (D / maxD)^exponent along its polyline (edge.path when present, else the straight chord between
// its nodes): full value within half a cell of the line, then a smooth falloff to 0 at `radius`
// cells; overlapping stamps keep the max.
// Ready to upload into the sim's guidance channel; the sim integration is not done here.

import type { Graph } from '../graph';

export interface RasterOptions {
  /** Grid side in cells (the sim field width / 2). */
  size: number;
  /** Stamp radius in cells (distance where the value reaches 0). Default 1.5. */
  radius?: number;
  /** Edges with D / maxD at or below this are skipped. Default 0.001. */
  minRelative?: number;
  /** Shapes the normalised conductivity: value = (D / maxD)^exponent. Default 1 (linear). */
  exponent?: number;
  /** Write into this array (cleared first) instead of allocating. */
  out?: Float32Array;
}

export function rasterizeConductivity(graph: Graph, d: ArrayLike<number>, opts: RasterOptions): Float32Array {
  const size = opts.size | 0;
  if (size <= 0) throw new Error('size must be positive.');
  const out = opts.out ?? new Float32Array(size * size);
  if (out.length !== size * size) throw new Error('out has the wrong length.');
  out.fill(0);
  const radius = opts.radius ?? 1.5;
  const minRel = opts.minRelative ?? 0.001;
  const expo = opts.exponent ?? 1;
  let maxD = 0;
  for (let i = 0; i < graph.edges.length; i++) maxD = Math.max(maxD, d[i]!);
  if (!(maxD > 0)) return out;

  const r2 = radius * radius;
  const stampSegment = (ax: number, ay: number, bx: number, by: number, v: number): void => {
    // Segment in cell units, cell centres at integer + 0.5.
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - radius));
    const x1 = Math.min(size - 1, Math.ceil(Math.max(ax, bx) + radius));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by) - radius));
    const y1 = Math.min(size - 1, Math.ceil(Math.max(ay, by) + radius));
    const dx = bx - ax;
    const dy = by - ay;
    const ll = dx * dx + dy * dy;
    for (let y = y0; y <= y1; y++) {
      const cy = y + 0.5;
      for (let x = x0; x <= x1; x++) {
        const cx = x + 0.5;
        let t = ll > 0 ? ((cx - ax) * dx + (cy - ay) * dy) / ll : 0;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const ex = ax + t * dx - cx;
        const ey = ay + t * dy - cy;
        const dd = ex * ex + ey * ey;
        if (dd >= r2) continue;
        // Full value within half a cell of the line (so a line between two cell centres still
        // lights them fully), then a smoothstep falloff to 0 at the radius.
        const u = Math.min(1, (radius - Math.sqrt(dd)) / Math.max(1e-6, radius - 0.5));
        const val = v * u * u * (3 - 2 * u);
        const k = y * size + x;
        if (val > out[k]!) out[k] = val;
      }
    }
  };

  for (let i = 0; i < graph.edges.length; i++) {
    const rel = d[i]! / maxD;
    if (!(rel > minRel)) continue;
    const v = expo === 1 ? rel : Math.pow(rel, expo);
    const ed = graph.edges[i]!;
    const pts: [number, number][] =
      ed.path && ed.path.length >= 2
        ? ed.path
        : [
            [graph.nodes[ed.a]!.x, graph.nodes[ed.a]!.y],
            [graph.nodes[ed.b]!.x, graph.nodes[ed.b]!.y],
          ];
    for (let k = 1; k < pts.length; k++) {
      const [ax, ay] = pts[k - 1]!;
      const [bx, by] = pts[k]!;
      stampSegment(ax * size, ay * size, bx * size, by * size, v);
    }
  }
  return out;
}
