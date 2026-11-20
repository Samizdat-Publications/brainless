// D12 Map Lab sanity, CPU only. Networks are drawn into a 256 x 256 thickness grid (test-helpers
// rasterGraph, as the highways test) and measured through the real detector path (extraction, water,
// similarity) against the seeded random baseline (src/analysis/baseline, defaults: N 64, seed 1,
// locality 2 so the random networks match the mold's length (Stewart's ruling 2026-11-20), chords on lit
// ground rejected; margin rule k 2, absMargin 0.05).
//
// Recorded numbers (11/20/2026, defaults) are in the case names; docs/maplab/D12_NOTES.md has the table.
// With matched length the proximity graphs (MST, Gabriel, RNG) still do NOT clear the F1 margin (Gabriel
// comes closest: z 0.5 UK, 1.7 USA). That is the honest result, recorded here instead of tuning the rule.

import { describe, expect, it } from 'vitest';
import { beatsBaseline, randomBaseline, randomNetwork, type BaselineDistribution } from '../../../analysis/baseline';
import type { Graph } from '../../../analysis/graph';
import { gabrielGraph, mstGraph, rngGraph } from '../../../analysis/proximity';
import { mulberry32 } from '../../../analysis/solver/rng';
import { canvas, rasterGraph } from '../../../analysis/test-helpers';
import type { HighwayMap } from '../../../data/maps/index';
import ukJson from '../../../data/maps/uk.json';
import usaJson from '../../../data/maps/usa.json';
import { MAPLAB_ID, detectMapLabSanity, litPredicate, mapLabOptions, measureMapLabSanity } from './maplab';

const W = 256;
const UK = ukJson as unknown as HighwayMap;
const USA = usaJson as unknown as HighwayMap;
const MAPS: Record<string, HighwayMap> = { uk: UK, usa: USA };
const raster = (g: Graph): Float32Array => { const c = canvas(W); rasterGraph(c, g, 1.2); return c.grid; };
const bytes = (g: Graph): ArrayBuffer => raster(g).buffer as ArrayBuffer;
const points = (m: HighwayMap) => m.foodNodes.map(([x, y]) => ({ x, y }));
const opts = mapLabOptions({});

function build(map: HighwayMap, kind: string): Graph {
  const p = points(map);
  switch (kind) {
    case 'roads': return map.roads.graph;
    case 'gabriel': return gabrielGraph(p);
    case 'mst': return mstGraph(p);
    case 'rng': return rngGraph(p);
    // A random spanning tree on land (seed 99, not the baseline's seed 1), the network a "random mold" would draw.
    case 'random': return randomNetwork(p, 0, mulberry32(99), { forbidden: litPredicate(map, W) });
    default: throw new Error(kind);
  }
}

/** Sea crossing: the real roads plus one link that leaves the coast. */
function withSeaLink(map: HighwayMap): Graph {
  const g = map.roads.graph;
  const nodes = [...g.nodes];
  const edges = [...g.edges];
  const at = (name: string): number => {
    const n = map.nodes.findIndex((v) => v.name === name);
    const [x, y] = map.foodNodes[n]!;
    nodes.push({ x, y, food: n });
    return nodes.length - 1;
  };
  // UK: Southend out over the North Sea and in to Newcastle. USA: Houston out into the Gulf and on to Tampa.
  const path: [number, number][] = map.id === 'uk'
    ? [[map.foodNodes[10]![0], map.foodNodes[10]![1]], [0.85, 0.65], [map.foodNodes[6]![0], map.foodNodes[6]![1]]]
    : [[map.foodNodes[8]![0], map.foodNodes[8]![1]], [0.63, 0.8], [map.foodNodes[16]![0], map.foodNodes[16]![1]]];
  const a = map.id === 'uk' ? at('Southend-on-Sea') : at('Houston');
  const b = map.id === 'uk' ? at('Newcastle') : at('Tampa');
  let length = 0;
  for (let i = 1; i < path.length; i++) length += Math.hypot(path[i]![0] - path[i - 1]![0], path[i]![1] - path[i - 1]![1]);
  edges.push({ a, b, length, path });
  return { nodes, edges };
}

interface Case { map: string; kind: string; f1: number; mean: number; std: number; z: number; beats: boolean }

// Measured with the defaults. z and the baseline vary with the network length (the baseline's length budget).
const CASES: Case[] = [
  { map: 'uk', kind: 'roads', f1: 1.0, mean: 0.774, std: 0.043, z: 5.2, beats: true },
  { map: 'uk', kind: 'gabriel', f1: 0.771, mean: 0.749, std: 0.043, z: 0.5, beats: false },
  { map: 'uk', kind: 'rng', f1: 0.747, mean: 0.749, std: 0.043, z: 0.0, beats: false },
  { map: 'uk', kind: 'mst', f1: 0.705, mean: 0.749, std: 0.043, z: -1.0, beats: false },
  { map: 'uk', kind: 'random', f1: 0.731, mean: 0.792, std: 0.040, z: -1.6, beats: false },
  { map: 'usa', kind: 'roads', f1: 1.0, mean: 0.727, std: 0.020, z: 13.7, beats: true },
  { map: 'usa', kind: 'gabriel', f1: 0.666, mean: 0.627, std: 0.023, z: 1.7, beats: false },
  { map: 'usa', kind: 'rng', f1: 0.545, mean: 0.617, std: 0.033, z: -2.2, beats: false },
  { map: 'usa', kind: 'mst', f1: 0.530, mean: 0.617, std: 0.033, z: -2.6, beats: false },
  { map: 'usa', kind: 'random', f1: 0.667, mean: 0.672, std: 0.021, z: -0.2, beats: false },
];

const name = (c: Case) => `${c.map} ${c.kind}: f1 ${c.f1.toFixed(3)} vs baseline ${c.mean.toFixed(3)} sd ${c.std.toFixed(3)}, z ${c.z.toFixed(1)}, ${c.beats ? 'beats' : 'does not beat'} baseline`;

describe('physarum.maplab (D12) on the stored maps', () => {
  it('has a stable id', () => {
    expect(MAPLAB_ID).toBe('physarum.maplab');
  });

  for (const c of CASES) {
    it(name(c), { timeout: 30000 }, () => {
      const map = MAPS[c.map]!;
      const m = measureMapLabSanity(raster(build(map, c.kind)), W, map, opts);
      expect(m.highways.similarity.f1).toBeCloseTo(c.f1, 1);
      expect(Math.abs(m.baseline.mean - c.mean)).toBeLessThan(0.03);
      expect(Math.abs(m.baseline.std - c.std)).toBeLessThan(0.02);
      expect(Math.abs(m.verdict.z - c.z)).toBeLessThan(1);
      expect(m.verdict.passed).toBe(c.beats);
      expect(m.highways.score.connected).toBe(true);
      expect(m.baseline.forcedEdges).toBe(0);
      // Matched length (locality 2): the baseline spends about the mold's length, except that no random
      // spanning tree can be shorter than the MST, so a very lean network still faces a longer baseline.
      expect(m.baseline.meanLength).toBeGreaterThanOrEqual(m.networkLength - 0.05);
      if (c.kind === 'roads' || c.kind === 'random') expect(Math.abs(m.baseline.meanLength - m.networkLength)).toBeLessThan(0.1);
      if (c.map === 'uk' && c.kind !== 'roads' && c.kind !== 'random') {
        // On the UK the proximity graphs are far more precise than random chords (the road overlap bonus stat).
        expect(m.roadOverlap).toBeGreaterThan(m.baseline.meanNear + 0.05);
      }
    });
  }

  it('passes the real road network for UK and USA through the detector, with a big margin', { timeout: 30000 }, () => {
    for (const map of [UK, USA]) {
      const r = detectMapLabSanity({ tick: 1, seed: 7, data: bytes(map.roads.graph), params: { highwayMap: map } });
      expect(r.passed, r.detail).toBe(true);
      expect(r.value).toBeGreaterThan(0.95);
      expect(r.detail).toMatch(/beats baseline/);
      expect(r.detail).toMatch(/road overlap 100% \(bonus stat, not scored\)/);
      const m = measureMapLabSanity(raster(map.roads.graph), W, map, opts);
      expect(m.verdict.z).toBeGreaterThan(5);
      expect(m.verdict.margin).toBeGreaterThan(0.1);
      expect(m.verdict.percentile).toBe(100);
    }
  });

  it('fails a random network drawn as a grid (UK and USA)', { timeout: 30000 }, () => {
    for (const map of [UK, USA]) {
      const r = detectMapLabSanity({ tick: 1, seed: 7, data: bytes(build(map, 'random')), params: { highwayMap: map } });
      expect(r.passed, r.detail).toBe(false);
      expect(r.detail).toMatch(/does not beat baseline/);
    }
  });

  // Recorded: UK water 9.5% (f1 0.920, z 3.7), USA water 2.7% (f1 0.987, z 11.4), limit 1%; both still beat the F1 baseline, so water alone fails them.
  it('fails a network that runs across the sea, on water (UK 9.5%, USA 2.7%)', { timeout: 30000 }, () => {
    for (const map of [UK, USA]) {
      const m = measureMapLabSanity(raster(withSeaLink(map)), W, map, opts);
      expect(m.highways.waterFraction).toBeGreaterThan(opts.maxWater);
      expect(m.verdict.passed).toBe(true);
      const r = detectMapLabSanity({ tick: 1, seed: 7, data: bytes(withSeaLink(map)), params: { highwayMap: map } });
      expect(r.passed, r.detail).toBe(false);
      expect(r.detail).toMatch(/water/);
    }
  });

  it('fails an empty dish and needs the map', () => {
    const empty = new Float32Array(W * W);
    expect(detectMapLabSanity({ tick: 1, seed: 1, data: empty.buffer, params: { highwayMap: UK } }).passed).toBe(false);
    expect(detectMapLabSanity({ tick: 1, seed: 1, data: empty.buffer, params: {} }).detail).toMatch(/highwayMap/);
  });
});

describe('random-network baseline', () => {
  const usaPts = points(USA);

  it('is deterministic: the same seed gives the same numbers, another seed differs', () => {
    const a = randomBaseline(usaPts, USA.roads.graph, 4, { seed: 5 });
    const b = randomBaseline(usaPts, USA.roads.graph, 4, { seed: 5 });
    const c = randomBaseline(usaPts, USA.roads.graph, 4, { seed: 6 });
    expect(b.scores).toEqual(a.scores);
    expect(b.mean).toBe(a.mean);
    expect(b.std).toBe(a.std);
    expect(c.scores).not.toEqual(a.scores);
  });

  it('runs N = 64 on the USA map in well under a second', () => {
    const forbidden = litPredicate(USA, W);
    const t0 = performance.now();
    const d = randomBaseline(usaPts, USA.roads.graph, 7.6, { forbidden });
    const ms = performance.now() - t0;
    expect(d.scores.length).toBe(64);
    expect(ms).toBeLessThan(1000);
  });

  it('connects every node, stays under a reachable target, and is exactly a tree when the target is short', () => {
    const rand = mulberry32(3);
    const forbidden = litPredicate(USA, W);
    const tree = randomNetwork(usaPts, 0, rand, { forbidden });
    expect(tree.edges.length).toBe(usaPts.length - 1);
    const parent = usaPts.map((_, i) => i);
    const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x]!)));
    for (const e of tree.edges) parent[find(e.a)] = find(e.b);
    expect(new Set(usaPts.map((_, i) => find(i))).size).toBe(1);
    // No chord touches lit ground when the land allows a tree without one.
    for (const e of tree.edges) {
      const [ax, ay] = e.path![0]!;
      const [bx, by] = e.path![1]!;
      for (let t = 0; t <= 1; t += 0.01) expect(forbidden(ax + (bx - ax) * t, ay + (by - ay) * t)).toBe(false);
    }
    const big = randomNetwork(usaPts, 20, mulberry32(3), { forbidden });
    const total = big.edges.reduce((s, e) => s + e.length, 0);
    expect(big.edges.length).toBeGreaterThan(usaPts.length - 1);
    expect(total).toBeLessThanOrEqual(20);
    expect(total).toBeGreaterThan(19);
  });

  it('applies the clear-margin rule: mean + max(k * std, absMargin), with z and percentile', () => {
    const dist = (scores: number[]): BaselineDistribution => {
      const mean = scores.reduce((s, v) => s + v, 0) / scores.length;
      const std = Math.sqrt(scores.reduce((s, v) => s + (v - mean) ** 2, 0) / (scores.length - 1));
      return { scores, mean, std, min: Math.min(...scores), max: Math.max(...scores), targetLength: 1, meanLength: 1, meanNear: 0, meanRealNear: 0, allowedChords: 1, forcedEdges: 0 };
    };
    // Tight baseline (std 0.01): the absolute floor binds, 0.55 is needed.
    const tight = dist([0.49, 0.5, 0.51]);
    expect(beatsBaseline(0.54, tight).passed).toBe(false);
    expect(beatsBaseline(0.56, tight).passed).toBe(true);
    expect(beatsBaseline(0.56, tight).z).toBeCloseTo(6, 5);
    expect(beatsBaseline(0.505, tight).percentile).toBeCloseTo(100 * 2 / 3, 5);
    // Wide baseline (std 0.1): 2 sd binds, 0.7 is needed.
    const wide = dist([0.4, 0.5, 0.6]);
    expect(beatsBaseline(0.69, wide).passed).toBe(false);
    expect(beatsBaseline(0.71, wide).passed).toBe(true);
    expect(beatsBaseline(0.71, wide, { k: 3 }).passed).toBe(false);
    // Degenerate baselines.
    expect(beatsBaseline(0.9, dist([0.5, 0.5])).z).toBe(Infinity);
    expect(beatsBaseline(0.9, { ...tight, scores: [] }).passed).toBe(false);
  });
});
