// Consolidation Web Worker (import as `./consolidate-worker.ts?worker`; client: consolidate-client.ts).
// Holds one Consolidator (its warm-start memory and log) and runs its pure CPU half
// (Consolidator.compute: extraction, Tero solve, rasterization) off the main thread, so the look
// build keeps its frame rate while the network consolidates. With `measure: 'd3'` it also scores the
// same thickness grid the way detector D3 does (results panel).

import { Consolidator } from './consolidate.ts';
import { computeDyeFlow } from './dye-flow.ts';
import { d3Options, measureD3 } from './detectors/d3.ts';
import { d2Options, measureD2 } from './detectors/d2.ts';
import { highwaysOptions, measureHighways } from './detectors/highways.ts';
import { extractNetwork } from '../../analysis/extract';
import type { Graph } from '../../analysis/graph';
import { MAZE } from '../../data/maze';
import type { HighwayMap } from '../../data/maps/index';
import type { ConsolidateWorkerReply, ConsolidateWorkerRequest, LiveMeasure } from './consolidate-protocol.ts';

/** Fraction of a centreline's samples within tol of any edge of the graph. */
function networkCoverage(centre: readonly [number, number][], g: Graph, tol: number): number {
  const segs: number[] = [];
  for (const e of g.edges) {
    const p = e.path && e.path.length >= 2 ? e.path : [[g.nodes[e.a]!.x, g.nodes[e.a]!.y], [g.nodes[e.b]!.x, g.nodes[e.b]!.y]] as [number, number][];
    for (let k = 1; k < p.length; k++) segs.push(p[k - 1]![0], p[k - 1]![1], p[k]![0], p[k]![1]);
  }
  let n = 0; let near = 0;
  for (let k = 1; k < centre.length; k++) {
    const [ax, ay] = centre[k - 1]!; const [bx, by] = centre[k]!;
    const m = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 0.004));
    for (let j = 0; j < m; j++) {
      const px = ax + (bx - ax) * (j / m); const py = ay + (by - ay) * (j / m);
      n++;
      for (let i = 0; i < segs.length; i += 4) {
        const sx = segs[i]!; const sy = segs[i + 1]!; const dx = segs[i + 2]! - sx; const dy = segs[i + 3]! - sy;
        const ll = dx * dx + dy * dy;
        const t = ll > 0 ? Math.max(0, Math.min(1, ((px - sx) * dx + (py - sy) * dy) / ll)) : 0;
        if (Math.hypot(px - sx - t * dx, py - sy - t * dy) <= tol) { near++; break; }
      }
    }
  }
  return n ? near / n : 0;
}

interface WorkerScope {
  onmessage: ((ev: MessageEvent<ConsolidateWorkerRequest>) => void) | null;
  postMessage(msg: ConsolidateWorkerReply, transfer?: Transferable[]): void;
}

const scope = self as unknown as WorkerScope;
let cons: Consolidator | null = null;
let params: Record<string, unknown> = {};
/** The consolidator's food weights (same array object; refreshed from every run message). */
const weights: number[] = [];

scope.onmessage = (ev: MessageEvent<ConsolidateWorkerRequest>): void => {
  const msg = ev.data;
  if (msg.type === 'init') {
    cons = new Consolidator({ ...msg.opts, foodWeights: weights }, msg.seed);
    params = msg.params;
    return;
  }
  if (msg.type === 'reset') { cons?.reset(); return; }
  if (msg.type === 'dye') {
    // Dye tracer: needs no consolidator (the Sandbox has none), only the visible network.
    try {
      const t0 = performance.now();
      const g = extractNetwork(msg.grid, msg.w, msg.w, msg.foods, msg.extract);
      const f = computeDyeFlow(g, msg.x, msg.y, { size: msg.size });
      scope.postMessage({ id: msg.id, ok: true, dye: { vx: f.vx, vy: f.vy, source: f.source, sinks: f.sinks, tubes: g.edges.length, ms: performance.now() - t0 } }, [f.vx.buffer, f.vy.buffer]);
    } catch (err) {
      scope.postMessage({ id: msg.id, ok: false, error: err instanceof Error ? err.message : String(err) });
    }
    return;
  }
  try {
    if (!cons) throw new Error('consolidate worker: not initialised');
    weights.length = 0;
    weights.push(...msg.foodWeights);
    const out = cons.compute(msg.input);
    let measure: LiveMeasure | null = null;
    const t0 = performance.now();
    if (msg.measure === 'd3') {
      const m = measureD3(msg.input.grid, d3Options(params));
      measure = { kind: 'd3', score: m.score, graph: m.graph, w: msg.input.w, reached: m.reached, missing: m.missing, waterFraction: m.waterFraction, ms: performance.now() - t0 };
    } else if (msg.measure === 'highways') {
      const map = params.highwayMap as HighwayMap;
      const m = measureHighways(msg.input.grid, map, highwaysOptions(params));
      measure = { kind: 'highways', score: m.score, graph: m.graph, w: msg.input.w, reached: m.reached, missing: m.missing, waterFraction: m.waterFraction, similarity: m.similarity, ms: performance.now() - t0 };
    } else if (msg.measure === 'd2') {
      const o = d2Options(params);
      const m = measureD2(msg.input.grid, o);
      const foods = MAZE.foodNodes.map(([x, y]) => ({ x, y, r: o.foodRadius }));
      const g = extractNetwork(msg.input.grid, msg.input.w, msg.input.w, foods, { threshold: o.threshold, thresholdLow: o.thresholdLow });
      const tol = o.routeTolMm / MAZE.mmPerUnit;
      measure = {
        kind: 'd2', graph: g, w: msg.input.w, ms: performance.now() - t0,
        connected: m.connected, pathMm: m.pathMm, optimalMm: m.optimalMm, ratio: m.ratio, alpha1: m.alpha1, alpha2: m.alpha2, deadEndMm: m.deadEndMm,
        alpha1Network: networkCoverage(MAZE.routes.alpha1.path, g, tol),
      };
    }
    const transfer: Transferable[] = out.field ? [out.field.guide.buffer, out.field.keep.buffer] : [];
    scope.postMessage({ id: msg.id, ok: true, stats: out.stats, visible: out.visible, field: out.field, measure }, transfer);
  } catch (err) {
    scope.postMessage({ id: msg.id, ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
