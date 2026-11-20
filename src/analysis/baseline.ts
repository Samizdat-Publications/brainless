// Seeded random-network baseline for map similarity (QA.md D12, Map Lab sanity). Answers "does the
// mold's network look like the real one more than a random network on the same food nodes would?".
//
// Each random network connects every food node: a random spanning tree (Kruskal on the complete graph
// of straight chords, taken in a random order), then random extra chords while they still fit under
// the target total length (the mold network's length, dish units), so the baseline spends the same
// length budget as the mold. When the target is shorter than the tree, the network is exactly the tree.
// An optional `forbidden` predicate (for example "this point is on lit ground") rejects any chord with
// a sample point on forbidden ground; the tree falls back to forbidden chords only when the allowed ones
// cannot connect every node (counted in `forcedEdges`), and extra chords are always allowed ones.
//
// Every network is scored against the real network with proximity `similarity` (buffer-overlap F1) at
// the same bufferDish as the mold. `beatsBaseline` applies the "clear margin" rule:
//   pass when moldF1 >= mean + max(k * std, absMargin)   (defaults k = 2, absMargin = 0.05)
// The k * std term asks for a result well outside the random spread; the absolute floor keeps a very
// tight baseline (small std) from passing a network that is better by a hair. The z-score and the
// percentile within the baseline sample are reported alongside.
//
// Pure CPU code with a deterministic PRNG (mulberry32): the same seed gives the same numbers in Node and
// every browser. Cost is about N similarity evaluations; N = 64 runs in well under a second per map.

import type { Graph } from './graph';
import { similarity, type Point } from './proximity';
import { mulberry32, type Rng } from './solver/rng';

export interface BaselineOptions {
  /** Random networks to draw (default 64). */
  n: number;
  /** PRNG seed (default 1). */
  seed: number;
  /** Similarity buffer in dish units; use the mold's (default 0.015). */
  bufferDish: number;
  /** Chord sampling step for the forbidden test, dish units (default 0.004, about a cell at 256). */
  sampleStep: number;
  /**
   * Bias towards short chords: chord order is a weighted random permutation with weight d^-locality.
   * 0 (default) is the plain uniform random order; higher values make a harder, more road-like baseline.
   */
  locality: number;
  /** True when a dish point lies on forbidden ground (for example lit ground outside the land mask). */
  forbidden?: (x: number, y: number) => boolean;
}

export const BASELINE_DEFAULTS: Readonly<Omit<BaselineOptions, 'forbidden'>> = {
  n: 64,
  seed: 1,
  bufferDish: 0.015,
  sampleStep: 0.004,
  locality: 0,
};

export interface BaselineDistribution {
  /** F1 of each random network against the real network, in draw order. */
  scores: number[];
  mean: number;
  /** Sample standard deviation (n - 1). */
  std: number;
  min: number;
  max: number;
  /** Target total length asked for (dish units). */
  targetLength: number;
  /** Mean total length of the random networks actually drawn. */
  meanLength: number;
  /** Mean fraction of each random network's length within the buffer of the real network (precision). */
  meanNear: number;
  /** Mean fraction of the real network's length within the buffer of each random network (recall). */
  meanRealNear: number;
  /** Chords whose sample points all stay off forbidden ground (all chords when no predicate). */
  allowedChords: number;
  /** Total forbidden chords the spanning trees needed to connect every node, over all draws. */
  forcedEdges: number;
}

interface Chord { a: number; b: number; len: number; ok: boolean }

function chords(points: readonly Point[], o: BaselineOptions): Chord[] {
  const out: Chord[] = [];
  for (let a = 0; a < points.length; a++) {
    for (let b = a + 1; b < points.length; b++) {
      const pa = points[a] as Point; const pb = points[b] as Point;
      const len = Math.hypot(pb.x - pa.x, pb.y - pa.y);
      let ok = true;
      if (o.forbidden && len > 0) {
        const steps = Math.max(1, Math.ceil(len / o.sampleStep));
        for (let i = 0; i <= steps && ok; i++) {
          const t = i / steps;
          if (o.forbidden(pa.x + (pb.x - pa.x) * t, pa.y + (pb.y - pa.y) * t)) ok = false;
        }
      }
      out.push({ a, b, len, ok });
    }
  }
  return out;
}

/** Weighted random order (Efraimidis and Spirakis keys, weight len^-locality); locality 0 is a plain shuffle. */
function order(list: readonly Chord[], rand: Rng, locality: number): Chord[] {
  const keyed = list.map((c) => {
    const u = Math.max(rand(), 1e-12);
    return { c, k: -Math.log(u) * (locality > 0 ? Math.max(c.len, 1e-9) ** locality : 1) };
  });
  keyed.sort((x, y) => x.k - y.k);
  return keyed.map((e) => e.c);
}

function chordGraph(points: readonly Point[], picked: readonly Chord[]): Graph {
  return {
    nodes: points.map((p, i) => ({ x: p.x, y: p.y, food: i })),
    edges: picked.map((c) => {
      const pa = points[c.a] as Point; const pb = points[c.b] as Point;
      return { a: c.a, b: c.b, length: c.len, path: [[pa.x, pa.y], [pb.x, pb.y]] as [number, number][] };
    }),
  };
}

function drawWith(points: readonly Point[], all: readonly Chord[], target: number, rand: Rng, locality: number): { graph: Graph; forced: number; length: number } {
  const n = points.length;
  const parent = Int32Array.from({ length: n }, (_, i) => i);
  const find = (x: number): number => { while (parent[x] !== x) { parent[x] = parent[parent[x] as number] as number; x = parent[x] as number; } return x; };
  const picked: Chord[] = [];
  const used = new Set<Chord>();
  let joins = 0; let total = 0; let forced = 0;
  const tryTree = (list: readonly Chord[], isForced: boolean): void => {
    for (const c of list) {
      if (joins >= n - 1) return;
      const ra = find(c.a); const rb = find(c.b);
      if (ra === rb) continue;
      parent[ra] = rb; joins++; total += c.len; picked.push(c); used.add(c);
      if (isForced) forced++;
    }
  };
  tryTree(order(all.filter((c) => c.ok), rand, locality), false);
  if (joins < n - 1) tryTree(order(all.filter((c) => !c.ok), rand, locality), true);
  if (total < target) {
    for (const c of order(all.filter((c) => c.ok && !used.has(c)), rand, locality)) {
      if (total + c.len > target) continue;
      picked.push(c); total += c.len;
    }
  }
  return { graph: chordGraph(points, picked), forced, length: total };
}

/** One random network on the points (see the header). Exposed for tests and the debug overlay. */
export function randomNetwork(points: readonly Point[], targetLength: number, rand: Rng, opts: Partial<BaselineOptions> = {}): Graph {
  const o: BaselineOptions = { ...BASELINE_DEFAULTS, ...opts };
  return drawWith(points, chords(points, o), targetLength, rand, o.locality).graph;
}

/** Draws `n` random networks and scores each against `real` (see the header). */
export function randomBaseline(points: readonly Point[], real: Graph, targetLength: number, opts: Partial<BaselineOptions> = {}): BaselineDistribution {
  const o: BaselineOptions = { ...BASELINE_DEFAULTS, ...opts };
  const all = chords(points, o);
  const rand = mulberry32(o.seed);
  const scores: number[] = [];
  let lenSum = 0; let forcedEdges = 0; let nearSum = 0; let realNearSum = 0;
  if (points.length >= 2) {
    for (let i = 0; i < o.n; i++) {
      const d = drawWith(points, all, targetLength, rand, o.locality);
      const sim = similarity(d.graph, real, o.bufferDish);
      scores.push(sim.f1);
      lenSum += d.length; forcedEdges += d.forced; nearSum += sim.aNearB; realNearSum += sim.bNearA;
    }
  }
  const k = scores.length;
  const mean = k > 0 ? scores.reduce((s, v) => s + v, 0) / k : 0;
  const std = k > 1 ? Math.sqrt(scores.reduce((s, v) => s + (v - mean) ** 2, 0) / (k - 1)) : 0;
  return {
    scores,
    mean,
    std,
    min: k > 0 ? Math.min(...scores) : 0,
    max: k > 0 ? Math.max(...scores) : 0,
    targetLength,
    meanLength: k > 0 ? lenSum / k : 0,
    meanNear: k > 0 ? nearSum / k : 0,
    meanRealNear: k > 0 ? realNearSum / k : 0,
    allowedChords: all.filter((c) => c.ok).length,
    forcedEdges,
  };
}

export interface MarginRule {
  /** Standard deviations above the baseline mean (default 2). */
  k: number;
  /** Absolute F1 floor above the mean (default 0.05). */
  absMargin: number;
}

export const MARGIN_DEFAULTS: Readonly<MarginRule> = { k: 2, absMargin: 0.05 };

export interface BaselineVerdict {
  passed: boolean;
  /** F1 the score had to reach: mean + max(k * std, absMargin). */
  threshold: number;
  /** score - threshold (positive when passing). */
  margin: number;
  /** (score - mean) / std (Infinity or -Infinity when std is 0 and the score differs from the mean). */
  z: number;
  /** Percent of baseline networks scoring below the score (ties count half). */
  percentile: number;
}

/** The "clear margin" rule (see the header). An empty baseline never passes. */
export function beatsBaseline(score: number, dist: BaselineDistribution, opts: Partial<MarginRule> = {}): BaselineVerdict {
  const r: MarginRule = { ...MARGIN_DEFAULTS, ...opts };
  const n = dist.scores.length;
  const threshold = dist.mean + Math.max(r.k * dist.std, r.absMargin);
  const diff = score - dist.mean;
  const z = dist.std > 0 ? diff / dist.std : diff > 0 ? Infinity : diff < 0 ? -Infinity : 0;
  let below = 0;
  for (const s of dist.scores) below += s < score ? 1 : s === score ? 0.5 : 0;
  return { passed: n > 0 && score >= threshold, threshold, margin: score - threshold, z, percentile: n > 0 ? (100 * below) / n : 0 };
}
