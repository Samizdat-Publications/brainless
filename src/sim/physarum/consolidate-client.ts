// Main-thread side of the consolidation worker. Schedules consolidations by sim step exactly as the
// harness does (Consolidator.due: startStep, everySteps, two foods), gathers the readbacks on the main
// thread (async GPU maps, no stall), runs the CPU half in the worker and uploads the solver fields when
// they come back. One consolidation is in flight at a time.

import ConsolidateWorker from './consolidate-worker.ts?worker';
import { Consolidator, type ConsolidateOptions, type ConsolidateStats } from './consolidate.ts';
import type { PhysarumSim } from './sim.ts';
import type { Graph } from '../../analysis/graph';
import type { ConsolidateWorkerReply, ConsolidateWorkerRequest, LiveMeasure, MeasureKind } from './consolidate-protocol.ts';

export type { LiveMeasure, LiveNetworkMeasure, LiveMazeMeasure, MeasureKind } from './consolidate-protocol.ts';

export interface ConsolidateReply {
  stats: ConsolidateStats;
  visible: Graph;
  measure: LiveMeasure | null;
  /** Step of the readback, and the sim step when the field was uploaded. */
  readStep: number;
  uploadStep: number;
  /** Wall time from readback start to upload, ms. */
  wallMs: number;
}

export class ConsolidateClient {
  private readonly worker: Worker;
  /** Main-thread twin used only for scheduling (due) and gathering; the worker's copy holds the solver state. */
  private readonly sched: Consolidator;
  private readonly foodWeights: number[];
  private nextId = 1;
  private inflight: Promise<ConsolidateReply | null> | null = null;
  private readonly pending = new Map<number, (r: ConsolidateWorkerReply) => void>();
  private lastRead = -Infinity;
  readonly log: ConsolidateReply[] = [];
  onResult: ((r: ConsolidateReply) => void) | null = null;

  constructor(opts: ConsolidateOptions, seed: number, params: Record<string, unknown>, private readonly measure: MeasureKind | null = null) {
    this.sched = new Consolidator(opts, seed);
    this.foodWeights = opts.foodWeights ?? [];
    this.worker = new ConsolidateWorker();
    this.worker.onmessage = (ev: MessageEvent<ConsolidateWorkerReply>): void => {
      const cb = this.pending.get(ev.data.id);
      if (cb) { this.pending.delete(ev.data.id); cb(ev.data); }
    };
    const { foodWeights: _fw, ...rest } = opts;
    this.post({ type: 'init', opts: rest, seed, params: JSON.parse(JSON.stringify(params)) as Record<string, unknown> });
  }

  private post(msg: ConsolidateWorkerRequest, transfer: Transferable[] = []): void { this.worker.postMessage(msg, transfer); }

  get busy(): boolean { return this.inflight !== null; }

  get opts(): Consolidator['opts'] { return this.sched.opts; }

  /** True when a consolidation is due at the sim's step and none is in flight. */
  due(sim: PhysarumSim): boolean { return !this.inflight && this.sched.due(sim); }

  /** Steps until the next consolidation is due (0 when due now), for chunked stepping. */
  stepsUntilDue(sim: PhysarumSim): number {
    const o = this.sched.opts;
    return Math.max(0, Math.max(o.startStep, this.lastRead + o.everySteps) - sim.stepIndex);
  }

  /** Waits for the consolidation in flight, if any. */
  async settle(): Promise<void> { if (this.inflight) await this.inflight; }

  /**
   * Starts a consolidation now (readbacks, worker compute, upload). Resolves when its field is uploaded
   * (or null on error). Await it to run in harness order; leave it running to keep frames flowing.
   */
  start(sim: PhysarumSim): Promise<ConsolidateReply | null> {
    if (this.inflight) return this.inflight;
    const p = this.runOnce(sim).finally(() => { this.inflight = null; });
    this.inflight = p;
    return p;
  }

  private async runOnce(sim: PhysarumSim): Promise<ConsolidateReply | null> {
    const t0 = performance.now();
    this.sched.markRun(sim.stepIndex);
    const input = await this.sched.gather(sim);
    this.sched.markRun(input.step);
    this.lastRead = input.step;
    const id = this.nextId++;
    const reply = await new Promise<ConsolidateWorkerReply>((resolve) => {
      this.pending.set(id, resolve);
      const tr: Transferable[] = [input.grid.buffer];
      if (input.light) tr.push(input.light.buffer);
      if (input.barrier) tr.push(input.barrier.buffer);
      this.post({ type: 'run', id, input, foodWeights: [...this.foodWeights], measure: this.measure }, tr);
    });
    if (!reply.ok) { console.warn('consolidation failed', reply.error); return null; }
    if (reply.field) sim.uploadSolverField(reply.field.guide, input.step, reply.field.keep);
    const r: ConsolidateReply = { stats: reply.stats, visible: reply.visible, measure: reply.measure, readStep: input.step, uploadStep: sim.stepIndex, wallMs: performance.now() - t0 };
    this.log.push(r);
    if (this.log.length > 500) this.log.shift();
    this.onResult?.(r);
    return r;
  }

  dispose(): void { this.worker.terminate(); }
}
