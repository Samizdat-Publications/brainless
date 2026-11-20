// Consolidation Web Worker (import as `./consolidate-worker.ts?worker`; client: consolidate-client.ts).
// Holds one Consolidator (its warm-start memory and log) and runs its pure CPU half
// (Consolidator.compute: extraction, Tero solve, rasterization) off the main thread, so the look
// build keeps its frame rate while the network consolidates. With `measure: 'd3'` it also scores the
// same thickness grid the way detector D3 does (results panel).

import { Consolidator } from './consolidate.ts';
import { d3Options, measureD3 } from './detectors/d3.ts';
import type { ConsolidateWorkerReply, ConsolidateWorkerRequest } from './consolidate-protocol.ts';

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
  try {
    if (!cons) throw new Error('consolidate worker: not initialised');
    weights.length = 0;
    weights.push(...msg.foodWeights);
    const out = cons.compute(msg.input);
    let measure: Extract<ConsolidateWorkerReply, { ok: true }>['measure'] = null;
    if (msg.measure === 'd3') {
      const t0 = performance.now();
      const m = measureD3(msg.input.grid, d3Options(params));
      measure = { kind: 'd3', score: m.score, graph: m.graph, w: msg.input.w, reached: m.reached, missing: m.missing, waterFraction: m.waterFraction, ms: performance.now() - t0 };
    }
    const transfer: Transferable[] = out.field ? [out.field.guide.buffer, out.field.keep.buffer] : [];
    scope.postMessage({ id: msg.id, ok: true, stats: out.stats, visible: out.visible, field: out.field, measure }, transfer);
  } catch (err) {
    scope.postMessage({ id: msg.id, ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
