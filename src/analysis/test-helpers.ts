// Synthetic inputs for the analysis tests: rasterise polylines and food blobs into a thickness
// grid (pixel (x, y) centred at dish ((x + 0.5) / w, (y + 0.5) / h)), plus a seeded RNG.

import type { Graph } from './graph';

export interface Canvas {
  grid: Float32Array;
  w: number;
  h: number;
}

export function canvas(w: number, h = w): Canvas {
  return { grid: new Float32Array(w * h), w, h };
}

/** Paint a thick segment (dish units, half-width in pixels) with value v. */
export function segment(c: Canvas, x0: number, y0: number, x1: number, y1: number, halfPx: number, v = 1): void {
  const ax = x0 * c.w, ay = y0 * c.h, bx = x1 * c.w, by = y1 * c.h;
  const minX = Math.max(0, Math.floor(Math.min(ax, bx) - halfPx - 1));
  const maxX = Math.min(c.w - 1, Math.ceil(Math.max(ax, bx) + halfPx + 1));
  const minY = Math.max(0, Math.floor(Math.min(ay, by) - halfPx - 1));
  const maxY = Math.min(c.h - 1, Math.ceil(Math.max(ay, by) + halfPx + 1));
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy;
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const px = x + 0.5, py = y + 0.5;
      let t = l2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
      t = Math.max(0, Math.min(1, t));
      const d = Math.hypot(ax + t * dx - px, ay + t * dy - py);
      if (d <= halfPx) c.grid[y * c.w + x] = Math.max(c.grid[y * c.w + x] as number, v);
    }
  }
}

export function polyline(c: Canvas, pts: [number, number][], halfPx: number, v = 1): void {
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1] as [number, number];
    const b = pts[i] as [number, number];
    segment(c, a[0], a[1], b[0], b[1], halfPx, v);
  }
}

/** Filled disc, centre and radius in dish units. */
export function disc(c: Canvas, x: number, y: number, r: number, v = 1): void {
  segment(c, x, y, x, y, r * c.w, v);
}

/** Rasterise every edge of a graph (straight chords, or paths when present). */
export function rasterGraph(c: Canvas, g: Graph, halfPx: number): void {
  for (const e of g.edges) {
    const a = g.nodes[e.a];
    const b = g.nodes[e.b];
    if (!a || !b) continue;
    polyline(c, e.path ?? [[a.x, a.y], [b.x, b.y]], halfPx);
  }
}

/** Mulberry32. */
export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function circlePoints(cx: number, cy: number, r: number, n: number, phase = 0): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const a = phase + (i / n) * Math.PI * 2;
    out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return out;
}
