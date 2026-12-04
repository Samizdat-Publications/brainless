// Main-thread side of the consolidation worker. Schedules consolidations by sim step exactly as the
// harness does (Consolidator.due: startStep, everySteps, two foods), gathers the readbacks on the main
// thread (async GPU maps, no stall), runs the CPU half in the worker and uploads the solver fields when
// they come back. One consolidation is in flight at a time.

import ConsolidateWorker from './consolidate-worker.ts?worker';
import { Consolidator, simFoods, type ConsolidateOptions, type ConsolidateStats } from './consolidate.ts';
import type { PhysarumSim } from './sim.ts';
import type { Graph } from '../../analysis/graph';
import type { ExtractParams } from '../../analysis/extract';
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
    if ('dye' in reply) return null;
    if (reply.field) sim.uploadSolverField(reply.field.guide, input.step, reply.field.keep);
    const r: ConsolidateReply = { stats: reply.stats, visible: reply.visible, measure: reply.measure, readStep: input.step, uploadStep: sim.stepIndex, wallMs: performance.now() - t0 };
    this.log.push(r);
    if (this.log.length > 500) this.log.shift();
    this.onResult?.(r);
    return r;
  }

  dispose(): void { this.worker.terminate(); }
}

/**
 * Dye tracer flow (M5 task 9): reads the visible thickness on the main thread (async map) and computes the
 * flow field in its own consolidation worker (message 'dye'; the Sandbox has no consolidator), then
 * uploads it with sim.uploadDyeFlow. One request in flight at a time; the look calls refresh() after a drop
 * and every few sim minutes while dye is present.
 */
export class DyeFlowClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private inflight = false;
  /** Step of the last flow upload (-1: none). */
  lastStep = -1;
  /** Last flow: source and sink nodes, tubes extracted, worker ms, flowing cells (speed above 0.1) and the distance (dish units) from the drop to the nearest one. */
  last: { source: number; sinks: number[]; tubes: number; ms: number; flowing: number; nearest: number } | null = null;
  /** Last flow field itself (half-res, fastest tube = 1): the microscope reads the speed in a clicked tube. */
  field: { vx: Float32Array; vy: Float32Array; size: number } | null = null;

  get busy(): boolean { return this.inflight; }

  /**
   * Recomputes the flow for the last drop. `read` supplies the grid to extract from (the look passes its gel
   * coverage readback, the same network the stress test and the mold overlay see); default: the sim's
   * visible thickness at about 512 squared with the extractor's default thresholds.
   */
  async refresh(sim: PhysarumSim, read?: () => Promise<{ grid: Float32Array; w: number }>, extract: ExtractParams = {}): Promise<boolean> {
    const dye = sim.dye;
    if (this.inflight || !dye?.lastDrop) return false;
    this.inflight = true;
    try {
      const drop = dye.lastDrop;
      const step = sim.stepIndex;
      const th = read ? { ...(await read()), step } : await sim.readThickness(Math.max(1, Math.round(sim.size / 512)));
      this.worker ??= new ConsolidateWorker();
      const w = this.worker;
      const id = this.nextId++;
      const reply = await new Promise<ConsolidateWorkerReply>((resolve) => {
        w.onmessage = (ev: MessageEvent<ConsolidateWorkerReply>): void => { if (ev.data.id === id) resolve(ev.data); };
        const msg: ConsolidateWorkerRequest = { type: 'dye', id, grid: th.grid, w: th.w, foods: simFoods(sim), x: drop.x, y: drop.y, size: sim.size / 2, extract };
        w.postMessage(msg, [th.grid.buffer]);
      });
      if (!reply.ok) { console.warn('dye flow failed', reply.error); return false; }
      if (!('dye' in reply)) return false;
      if (sim.dye !== dye || !dye.active) return false;
      sim.uploadDyeFlow(reply.dye.vx, reply.dye.vy);
      this.field = { vx: reply.dye.vx, vy: reply.dye.vy, size: sim.size / 2 };
      this.lastStep = th.step;
      const hw = sim.size / 2;
      let flowing = 0; let nearest = Infinity;
      for (let i = 0; i < reply.dye.vx.length; i++) {
        if (Math.hypot(reply.dye.vx[i]!, reply.dye.vy[i]!) <= 0.1) continue;
        flowing++;
        nearest = Math.min(nearest, Math.hypot(((i % hw) + 0.5) / hw - drop.x, (Math.floor(i / hw) + 0.5) / hw - drop.y));
      }
      this.last = { source: reply.dye.source, sinks: reply.dye.sinks, tubes: reply.dye.tubes, ms: reply.dye.ms, flowing, nearest };
      return true;
    } finally {
      this.inflight = false;
    }
  }

  dispose(): void { this.worker?.terminate(); this.worker = null; }
}
