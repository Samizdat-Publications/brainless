// Main-thread wrapper around the analysis worker: a promise per request. Requests run in order
// on one worker. Pass `transfer: true` to hand the grid's buffer to the worker (zero copy; the
// caller's array is detached afterwards).

import AnalysisWorker from './worker.ts?worker';
import type { AnalysisInput, AnalysisResponse, AnalysisResult } from './protocol';

export type { AnalysisInput, AnalysisResult } from './protocol';

export class AnalysisClient {
  private readonly worker: Worker;
  private nextId = 1;
  private readonly pending = new Map<number, { resolve: (r: AnalysisResult) => void; reject: (e: Error) => void }>();

  constructor(worker?: Worker) {
    this.worker = worker ?? new AnalysisWorker();
    this.worker.onmessage = (ev: MessageEvent<AnalysisResponse>): void => {
      const msg = ev.data;
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (msg.ok) p.resolve({ graph: msg.graph, metrics: msg.metrics, ms: msg.ms });
      else p.reject(new Error(msg.error));
    };
    this.worker.onerror = (ev: ErrorEvent): void => {
      const err = new Error(`analysis worker: ${ev.message}`);
      for (const p of this.pending.values()) p.reject(err);
      this.pending.clear();
    };
  }

  analyze(input: AnalysisInput, opts: { transfer?: boolean } = {}): Promise<AnalysisResult> {
    const id = this.nextId++;
    return new Promise<AnalysisResult>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      const msg = { id, ...input };
      if (opts.transfer) this.worker.postMessage(msg, [input.grid.buffer]);
      else this.worker.postMessage(msg);
    });
  }

  /** Number of requests still waiting on the worker. */
  get busy(): number {
    return this.pending.size;
  }

  dispose(): void {
    this.worker.terminate();
    const err = new Error('analysis worker disposed');
    for (const p of this.pending.values()) p.reject(err);
    this.pending.clear();
  }
}
