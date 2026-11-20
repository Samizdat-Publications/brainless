// D3 Tokyo replicated (QA.md D3, SCIENCE_NOTES "Level 3, Tokyo" and "Proposed D3 bands").
//
// Input: the Tokyo scenario's thickness readback (the export's R channel, the thickness the player
// sees, block-reduced to a square f32 grid). Never the consolidation solver's graph.
//
// Extract the visible tube network with the 36 towns as food nodes (src/analysis/extract), score it
// with the Tero et al. 2010 metrics normalised to the MST (src/analysis/metrics: TL_MST, MD_MST, FT),
// and pass when every town is connected, each metric falls in its band, and the network stays off the
// masked water: the network length lying over water (the Tokyo light-mask polygons, eroded by one grid
// cell so a tube hugging the coast is not counted) is at most `d3WaterTolerance` (default 1%) of the
// total network length.
//
// Bands (SCIENCE_NOTES, Physarum mean +/- 1 sd for TL and MD, illuminated mean -2 sd to just above rail
// for FT): TL_MST 1.45 to 2.05, MD_MST 0.81 to 0.89, FT 0.78 to 0.98. Overridable per scenario:
//   d3Tl, d3Md, d3Ft          [lo, hi]
//   d3Threshold               thickness threshold for extraction (default 0.10, where the gel shader
//                             starts drawing, gelfield covLo, as in D2)
//   d3ThresholdLow            extraction hysteresis low level (default 0.05)
//   d3FoodRadius              food snap radius in dish units (default 0.012)
//   d3WaterTolerance          allowed fraction of network length over water (default 0.01)

import type { DetectorInput, DetectorResult } from '../../../core/detectors';
import { extractNetwork, type ExtractParams } from '../../../analysis/extract';
import type { Graph } from '../../../analysis/graph';
import { scoreNetwork, type NetworkScore } from '../../../analysis/metrics';
import { TOKYO, type Vec2 } from '../../../data/tokyo';
import { consolidationNote } from '../probes';

export const D3_ID = 'physarum.d3';

export const D3_BANDS = { tl: [1.45, 2.05], md: [0.81, 0.89], ft: [0.78, 0.98] } as const;

export interface D3Options {
  tl: readonly [number, number];
  md: readonly [number, number];
  ft: readonly [number, number];
  threshold: number;
  thresholdLow: number;
  foodRadius: number;
  waterTolerance: number;
  extract?: ExtractParams;
}

export interface D3Measure {
  score: NetworkScore;
  /** Network length over (eroded) water / total network length. */
  waterFraction: number;
  /** Network length over water in dish mm. */
  waterMm: number;
  /** Food nodes on the network's largest component. */
  reached: number;
  /** Names of the towns off that component. */
  missing: string[];
  /** The extracted network that was scored. */
  graph: Graph;
}

const band = (p: Readonly<Record<string, unknown>>, k: string, def: readonly [number, number]): readonly [number, number] => {
  const v = p[k];
  return Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === 'number') ? [v[0] as number, v[1] as number] : def;
};
const num = (p: Readonly<Record<string, unknown>>, k: string, def: number): number => {
  const v = p[k];
  return typeof v === 'number' && Number.isFinite(v) ? v : def;
};

export function d3Options(params: Readonly<Record<string, unknown>>): D3Options {
  return {
    tl: band(params, 'd3Tl', D3_BANDS.tl),
    md: band(params, 'd3Md', D3_BANDS.md),
    ft: band(params, 'd3Ft', D3_BANDS.ft),
    threshold: num(params, 'd3Threshold', 0.1),
    thresholdLow: num(params, 'd3ThresholdLow', 0.05),
    foodRadius: num(params, 'd3FoodRadius', 0.012),
    waterTolerance: num(params, 'd3WaterTolerance', 0.01),
  };
}

function pointInRing(x: number, y: number, r: readonly Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const vi = r[i]!; const vj = r[j]!;
    if ((vi[1] > y) !== (vj[1] > y) && x < ((vj[0] - vi[0]) * (y - vi[1])) / (vj[1] - vi[1]) + vi[0]) inside = !inside;
  }
  return inside;
}

/** 1 on water cells (centre inside a mask polygon), eroded by one cell (all 8 neighbours water too). */
export function waterMask(w: number, polygons: readonly (readonly Vec2[])[] = TOKYO.mask.polygons): Uint8Array {
  const raw = new Uint8Array(w * w);
  for (let y = 0; y < w; y++) {
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w; const v = (y + 0.5) / w;
      if (polygons.some((p) => pointInRing(u, v, p))) raw[y * w + x] = 1;
    }
  }
  const out = new Uint8Array(w * w);
  for (let y = 1; y < w - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      let all = 1;
      for (let dy = -1; dy <= 1 && all; dy++) for (let dx = -1; dx <= 1; dx++) if (!raw[(y + dy) * w + x + dx]) { all = 0; break; }
      out[y * w + x] = all;
    }
  }
  return out;
}

const waterCache = new Map<number, Uint8Array>();

/** Total length (dish units) of the graph's polylines and the part lying on mask cells. */
export function lengthOverMask(g: Graph, mask: Uint8Array, w: number): { total: number; over: number } {
  let total = 0; let over = 0;
  for (const e of g.edges) {
    const p: [number, number][] = e.path && e.path.length >= 2 ? e.path : [[g.nodes[e.a]!.x, g.nodes[e.a]!.y], [g.nodes[e.b]!.x, g.nodes[e.b]!.y]];
    for (let k = 1; k < p.length; k++) {
      const [ax, ay] = p[k - 1]!; const [bx, by] = p[k]!;
      const L = Math.hypot(bx - ax, by - ay);
      const n = Math.max(1, Math.ceil(L * w * 2));
      for (let j = 0; j < n; j++) {
        const t = (j + 0.5) / n;
        const x = Math.floor((ax + (bx - ax) * t) * w); const y = Math.floor((ay + (by - ay) * t) * w);
        total += L / n;
        if (x >= 0 && y >= 0 && x < w && y < w && mask[y * w + x]) over += L / n;
      }
    }
  }
  return { total, over };
}

/** Pure measurement on a square thickness grid. */
export function measureD3(grid: Float32Array, opts: D3Options): D3Measure {
  const w = Math.round(Math.sqrt(grid.length));
  if (w * w !== grid.length || w === 0) throw new Error(`D3: readback of ${grid.length} floats is not a square grid`);
  const foods = TOKYO.foodNodes.map(([x, y]) => ({ x, y, r: opts.foodRadius }));
  const g = extractNetwork(grid, w, w, foods, { threshold: opts.threshold, thresholdLow: opts.thresholdLow, ...(opts.extract ?? {}) });
  const score = scoreNetwork(g, TOKYO.foodNodes.map(([x, y]) => ({ x, y })));
  let water = waterCache.get(w);
  if (!water) { water = waterMask(w); waterCache.set(w, water); }
  const { total, over } = lengthOverMask(g, water, w);
  // Largest component's food count.
  const parent = Int32Array.from({ length: g.nodes.length }, (_, i) => i);
  const find = (x: number): number => { while (parent[x] !== x) { parent[x] = parent[parent[x]!]!; x = parent[x]!; } return x; };
  for (const e of g.edges) { const a = find(e.a); const b = find(e.b); if (a !== b) parent[a] = b; }
  const counts = new Map<number, number>();
  g.nodes.forEach((v, i) => { if (v.food >= 0) counts.set(find(i), (counts.get(find(i)) ?? 0) + 1); });
  let bestRoot = -1; let reached = 0;
  for (const [r, c] of counts) if (c > reached) { reached = c; bestRoot = r; }
  const on = new Set<number>();
  g.nodes.forEach((v, i) => { if (v.food >= 0 && find(i) === bestRoot) on.add(v.food); });
  const missing = TOKYO.nodes.filter((_, k) => !on.has(k)).map((n) => n.name);
  return { score, waterFraction: total > 0 ? over / total : 0, waterMm: over * TOKYO.mmPerUnit, reached, missing, graph: g };
}

const inBand = (v: number, b: readonly [number, number]): boolean => v >= b[0] && v <= b[1];

export function detectD3(input: DetectorInput): DetectorResult {
  const grid = new Float32Array(input.data);
  const o = d3Options(input.params);
  let m: D3Measure;
  try { m = measureD3(grid, o); } catch (e) { return { passed: false, value: 0, detail: e instanceof Error ? e.message : String(e) }; }
  const s = m.score;
  const f = (v: number) => (Number.isFinite(v) ? v.toFixed(2) : '-');
  const head = `TL ${f(s.tl)} [${o.tl.join('-')}], MD ${f(s.md)} [${o.md.join('-')}], FT ${f(s.ft)} [${o.ft.join('-')}], water ${(m.waterFraction * 100).toFixed(1)}% (${m.waterMm.toFixed(1)} mm, limit ${(o.waterTolerance * 100).toFixed(0)}%), towns reached ${m.reached}/36${m.missing.length ? ` (missing ${m.missing.join(', ')})` : ''}`;
  if (!s.connected) return { passed: false, value: s.tl, detail: `not every town connected; ${head}; ${consolidationNote(input.meta)}` };
  const ok = inBand(s.tl, o.tl) && inBand(s.md, o.md) && inBand(s.ft, o.ft) && m.waterFraction <= o.waterTolerance;
  return { passed: ok, value: s.tl, detail: `${head}; ${consolidationNote(input.meta)}` };
}
