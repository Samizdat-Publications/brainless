// D1 Network formed (QA.md D1, M1_DESIGN section 14).
//
// Input: the scenario's downsampled density readback (a square f32 grid, mean
// agents per cell). Threshold it, flood fill (8-connected) from the first food
// node, and pass when every food node is in that component. Each node snaps to
// the densest above-threshold cell within `d1SnapRadius` (dish units) of it,
// because the oat itself can sit just off the tube.
//
// Params (scenario JSON `params`):
//   foodNodes      [[x, y], ...] in dish units (required, at least 2)
//   d1Threshold    density threshold, agents per cell (default 0.05)
//   d1SnapRadius   snap radius in dish units (default 0.02)

import type { DetectorInput, DetectorResult } from '../../../core/detectors';

export const D1_ID = 'physarum.d1';

export interface D1Options {
  threshold: number;
  snapRadius: number;
}

export interface D1Measure {
  /** Food nodes in the first node's component (the first node counts when it snapped). */
  connected: number;
  total: number;
  /** Cells in the first node's component. */
  componentCells: number;
  /** Per node: did it find an above-threshold cell within the snap radius. */
  snapped: boolean[];
}

/** Densest above-threshold cell within r cells of (gx, gy), or -1. */
function snapCell(grid: Float32Array, w: number, gx: number, gy: number, r: number, threshold: number): number {
  let best = -1;
  let bestV = threshold;
  const r2 = r * r;
  const x0 = Math.max(0, Math.floor(gx - r)); const x1 = Math.min(w - 1, Math.ceil(gx + r));
  const y0 = Math.max(0, Math.floor(gy - r)); const y1 = Math.min(w - 1, Math.ceil(gy + r));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = x + 0.5 - gx; const dy = y + 0.5 - gy;
      if (dx * dx + dy * dy > r2) continue;
      const v = grid[y * w + x] ?? 0;
      if (v > bestV) { bestV = v; best = y * w + x; }
    }
  }
  return best;
}

/** Pure measurement on a square grid. */
export function measureD1(grid: Float32Array, nodes: readonly (readonly [number, number])[], opts: D1Options): D1Measure {
  const w = Math.round(Math.sqrt(grid.length));
  if (w * w !== grid.length || w === 0) throw new Error(`D1: readback of ${grid.length} floats is not a square grid`);
  const r = Math.max(0.5, opts.snapRadius * w);
  const cells = nodes.map(([x, y]) => snapCell(grid, w, x * w, y * w, r, opts.threshold));
  const snapped = cells.map((c) => c >= 0);
  const out: D1Measure = { connected: 0, total: nodes.length, componentCells: 0, snapped };
  const start = cells[0] ?? -1;
  if (start < 0) return out;

  const mark = new Uint8Array(w * w);
  const stack = new Int32Array(w * w);
  let sp = 0;
  stack[sp++] = start; mark[start] = 1;
  let count = 0;
  while (sp > 0) {
    const i = stack[--sp] as number;
    count++;
    const x = i % w; const y = (i - x) / w;
    for (let dy = -1; dy <= 1; dy++) {
      const yy = y + dy;
      if (yy < 0 || yy >= w) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx;
        if ((dx === 0 && dy === 0) || xx < 0 || xx >= w) continue;
        const j = yy * w + xx;
        if (mark[j] || !((grid[j] ?? 0) > opts.threshold)) continue;
        mark[j] = 1; stack[sp++] = j;
      }
    }
  }
  out.componentCells = count;
  out.connected = cells.filter((c) => c >= 0 && mark[c] === 1).length;
  return out;
}

function nodesOf(params: Readonly<Record<string, unknown>>): [number, number][] {
  const raw = params.foodNodes;
  if (!Array.isArray(raw)) return [];
  return raw.filter((p): p is [number, number] => Array.isArray(p) && p.length >= 2 && typeof p[0] === 'number' && typeof p[1] === 'number')
    .map((p) => [p[0], p[1]]);
}

const num = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);

export function detectD1(input: DetectorInput): DetectorResult {
  const nodes = nodesOf(input.params);
  if (nodes.length < 2) return { passed: false, value: 0, detail: 'params.foodNodes needs at least 2 [x, y] nodes' };
  const opts: D1Options = { threshold: num(input.params.d1Threshold, 0.05), snapRadius: num(input.params.d1SnapRadius, 0.02) };
  const grid = new Float32Array(input.data);
  const m = measureD1(grid, nodes, opts);
  let occupied = 0; let max = 0;
  for (const v of grid) { if (v > opts.threshold) occupied++; if (v > max) max = v; }
  const missing = m.snapped.map((s, i) => (s ? -1 : i)).filter((i) => i >= 0);
  const detail = `${m.connected} of ${m.total} food nodes connected (component ${m.componentCells} of ${occupied} cells above threshold ${opts.threshold}, of ${grid.length}; max density ${max.toFixed(2)})`
    + (missing.length ? `; no tube within snap radius of node ${missing.join(', ')}` : '');
  if (input.params.debugMap === true) {
    const w = Math.round(Math.sqrt(grid.length)); const k = w / 64; const rows: string[] = [];
    for (let y = 0; y < 64; y++) { let row = ''; for (let x = 0; x < 64; x++) { let mx = 0; for (let yy = 0; yy < k; yy++) for (let xx = 0; xx < k; xx++) mx = Math.max(mx, grid[(y * k + yy) * w + x * k + xx] ?? 0); row += mx > 2 ? '#' : mx > 0.5 ? '+' : mx > 0.05 ? '.' : ' '; } rows.push(row); }
    return { passed: m.connected === m.total, value: m.connected, detail: `${detail}\n${rows.join('\n')}` };
  }
  return { passed: m.connected === m.total, value: m.connected, detail };
}
