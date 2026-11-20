// Analysis Web Worker entry (import as `./worker.ts?worker`). Receives a thickness grid plus the
// food list, extracts the network and scores it. The pure functions in extract.ts and metrics.ts
// are what the harness and detectors call directly; this file only wires them to messages.

import { extractNetwork } from './extract';
import { computeMetrics } from './metrics';
import type { AnalysisRequest, AnalysisResponse } from './protocol';

interface WorkerScope {
  onmessage: ((ev: MessageEvent<AnalysisRequest>) => void) | null;
  postMessage(msg: AnalysisResponse): void;
}

const scope = self as unknown as WorkerScope;

scope.onmessage = (ev: MessageEvent<AnalysisRequest>): void => {
  const { id, grid, w, h, foods, params } = ev.data;
  try {
    const t0 = performance.now();
    const graph = extractNetwork(grid, w, h, foods, params);
    const metrics = computeMetrics(graph);
    scope.postMessage({ id, ok: true, graph, metrics, ms: performance.now() - t0 });
  } catch (err) {
    scope.postMessage({ id, ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
