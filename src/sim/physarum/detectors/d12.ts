// D12 Map Lab sanity (QA.md): on a Map Lab region (UK and USA in qa/scenarios/d12-*.json), the
// visible network's similarity to the real road network beats a random-network baseline by a clear
// margin, and the network stays inside the land mask.
//
// Input: as physarum.highways (thickness readback; params.highwayMap is the region's map, built by the
// Map Lab region builder from params.maplab before the run). The random baseline: `draws` random
// networks on the same towns, each a random spanning tree (every town joins a random earlier town, so
// it is connected like the mold's) plus as many random extra links as the mold's network has loops,
// drawn straight. Similarity is the town-link F1: which pairs of towns each network links directly
// (a path through no other town), the papers' town-by-town comparison of slime and motorway graphs.
// The buffer-overlap F1 of src/analysis/proximity is reported too, but at map scale it rewards any
// long straight line through a dense road web (random trees score near the MST), so it does not decide.
//
// Passes when linkF1(mold) >= mean(linkF1 random) + max(minGap, sdK * sd(linkF1 random)) and at most maxLit of the
// network's length lies on lit ground (water, outside the outline, high ground).
//
// Params: highwayMap (required), draws (default 40), minGap (0.15), sdK (3), maxLit (0.02), plus the
// highways extraction params (bufferDish, snapRadius, threshold, thresholdLow).
import type { DetectorInput, DetectorResult } from '../../../core/detectors';
import type { Graph } from '../../../analysis/graph';
import { mstGraph, similarity } from '../../../analysis/proximity';
import type { HighwayMap, Vec2 } from '../../../data/maps/index';
import { highwaysOptions, measureHighways } from './highways';

export const D12_ID = 'physarum.d12';

const num = (p: Readonly<Record<string, unknown>>, k: string, d: number): number => { const v = p[k]; return typeof v === 'number' && Number.isFinite(v) ? v : d; };

function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** A random connected network on the towns: random spanning tree plus `extra` random links. */
export function randomNetwork(foods: readonly Vec2[], extra: number, r: () => number): Graph {
  const n = foods.length;
  const nodes = foods.map(([x, y], i) => ({ x, y, food: i }));
  const order = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [order[i], order[j]] = [order[j]!, order[i]!]; }
  const has = new Set<string>();
  const edges: Graph['edges'] = [];
  const add = (a: number, b: number): boolean => {
    const k = a < b ? `${a},${b}` : `${b},${a}`;
    if (a === b || has.has(k)) return false;
    has.add(k);
    const [ax, ay] = foods[a]!; const [bx, by] = foods[b]!;
    edges.push({ a, b, length: Math.hypot(bx - ax, by - ay), path: [[ax, ay], [bx, by]] });
    return true;
  };
  for (let i = 1; i < n; i++) add(order[i]!, order[Math.floor(r() * i)]!);
  for (let k = 0, tries = 0; k < extra && tries < extra * 20; tries++) if (add(Math.floor(r() * n), Math.floor(r() * n))) k++;
  return { nodes, edges };
}

/**
 * Which town pairs a network links directly: a path between them that passes through no other town
 * (the papers compare their slime and motorway graphs this way, town by town). Keys "i,j" with i < j.
 */
export function townLinks(g: Graph): Set<string> {
  const adj: number[][] = g.nodes.map(() => []);
  for (const e of g.edges) { adj[e.a]!.push(e.b); adj[e.b]!.push(e.a); }
  const out = new Set<string>();
  g.nodes.forEach((v, s) => {
    if (v.food < 0) return;
    const seen = new Uint8Array(g.nodes.length); seen[s] = 1;
    const q = [s];
    while (q.length) {
      const u = q.pop()!;
      for (const x of adj[u]!) {
        if (seen[x]) continue;
        seen[x] = 1;
        const f = g.nodes[x]!.food;
        if (f >= 0) { if (f !== v.food) out.add(f < v.food ? `${f},${v.food}` : `${v.food},${f}`); continue; }
        q.push(x);
      }
    }
  });
  return out;
}

/** F1 of two town-link sets. */
export function linkF1(a: Set<string>, b: Set<string>): number {
  let both = 0;
  for (const k of a) if (b.has(k)) both++;
  return a.size + b.size > 0 ? (2 * both) / (a.size + b.size) : 0;
}

export interface D12Measure {
  /** Town-link F1 against the real network. */
  f1: number; randMean: number; randSd: number; litFraction: number; reached: number; towns: number; loops: number;
  /** Town-link F1 of the towns' MST (reference). */
  mstF1: number;
  /** Buffer-overlap F1 (reported) and its random mean. */
  bufferF1: number; bufferRand: number;
}

export function measureD12(grid: Float32Array, map: HighwayMap, params: Readonly<Record<string, unknown>>, seed: number): D12Measure {
  const o = highwaysOptions(params);
  const m = measureHighways(grid, map, o);
  const loops = Math.max(0, m.graph.edges.length - m.graph.nodes.length + 1);
  const r = mulberry(0x5eed12 ^ seed);
  const draws = Math.max(5, Math.round(num(params, 'draws', 40)));
  const f: number[] = [];
  const real = townLinks(map.roads.graph);
  const linkF = linkF1(townLinks(m.graph), real);
  const bufF: number[] = [];
  for (let i = 0; i < draws; i++) {
    const g = randomNetwork(map.foodNodes, loops, r);
    f.push(linkF1(townLinks(g), real));
    bufF.push(similarity(g, map.roads.graph, o.bufferDish).f1);
  }
  const mean = f.reduce((a, b) => a + b, 0) / f.length;
  const sd = Math.sqrt(f.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, f.length - 1));
  const mst = linkF1(townLinks(mstGraph(map.foodNodes.map(([x, y]) => ({ x, y })))), real);
  return { f1: linkF, randMean: mean, randSd: sd, litFraction: m.waterFraction, reached: m.reached, towns: map.nodes.length, loops, mstF1: mst, bufferF1: m.similarity.f1, bufferRand: bufF.reduce((a, b) => a + b, 0) / bufF.length };
}

export function d12Passed(m: D12Measure, params: Readonly<Record<string, unknown>>): boolean {
  const gap = Math.max(num(params, 'minGap', 0.15), num(params, 'sdK', 3) * m.randSd);
  return m.f1 >= m.randMean + gap && m.litFraction <= num(params, 'maxLit', 0.02);
}

const isMap = (v: unknown): v is HighwayMap => typeof v === 'object' && v !== null && Array.isArray((v as HighwayMap).foodNodes) && typeof (v as HighwayMap).roads === 'object';

export function detectD12(input: DetectorInput): DetectorResult {
  const map = input.params.highwayMap;
  if (!isMap(map)) return { passed: false, value: 0, detail: 'params.highwayMap is required (set params.maplab to a Map Lab region)' };
  let m: D12Measure;
  try { m = measureD12(new Float32Array(input.data), map, input.params, input.seed); } catch (e) { return { passed: false, value: 0, detail: e instanceof Error ? e.message : String(e) }; }
  const detail = `${map.title}: town-link F1 ${m.f1.toFixed(3)} vs random ${m.randMean.toFixed(3)} +/- ${m.randSd.toFixed(3)} (ratio ${(m.f1 / Math.max(1e-6, m.randMean)).toFixed(2)}x; towns' MST ${m.mstF1.toFixed(2)}); buffer F1 ${m.bufferF1.toFixed(2)} (random ${m.bufferRand.toFixed(2)}); lit ground ${(m.litFraction * 100).toFixed(1)}%; towns reached ${m.reached}/${m.towns}; loops ${m.loops}`;
  return { passed: d12Passed(m, input.params), value: m.f1, detail };
}
