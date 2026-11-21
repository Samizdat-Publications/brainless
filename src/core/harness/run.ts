// core/harness/run: one harness run end to end.
//   parse params -> load scenario JSON -> create GPU -> build scenario kind ->
//   run ticks (chunked) with readbacks -> detectors -> window.__HARNESS_RESULT__
//
// runHarness never throws: every failure lands in result.errors and fails the
// run, so the QA runner always gets a result instead of a timeout.

import { createGpu, type GpuContext } from '../gpu/device';
import { aggregateDetector, type DetectorSample } from '../detectors/aggregate';
import { hasDetector, runDetector } from '../detectors/registry';
import type { HarnessParams } from './params';
import { ReadbackRing, type ReadbackSnapshot } from './readback';
import { jsonNumber, writeHarnessResult, type HarnessResult, type HarnessTimings } from './result';
import { runMaxSpeed, runPaced, type RunnerHooks, type RunnerTimings } from './runner';
import { getScenarioKind, loadScenarioConfig, type ScenarioConfig, type ScenarioInstance } from './scenario';

export interface RunHarnessOptions {
  /** Reuse an existing GPU context instead of creating one. */
  gpu?: GpuContext;
  /** Progress lines (the page shows them). */
  onStatus?: (line: string) => void;
  /** Override the scenario loader (tests, or non-Vite hosts). */
  loadScenario?: (name: string) => Promise<ScenarioConfig>;
}

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e));

function nextAnimationFrame(): Promise<number> {
  return new Promise((resolve) => requestAnimationFrame((t) => resolve(t)));
}

export async function runHarness(params: HarnessParams, opts: RunHarnessOptions = {}): Promise<HarnessResult> {
  const status = opts.onStatus ?? (() => {});
  const errors: string[] = [];
  const timings: Partial<HarnessTimings> = {};
  const t0 = performance.now();
  const result: HarnessResult = {
    scenario: params.scenario, seed: params.seed, ticks: params.ticks ?? 0, ticksRun: 0, speed: params.speed,
    passed: false, detectors: [], timings, adapter: null, errors, startedAt: new Date().toISOString(),
  };

  let gpu: GpuContext | undefined;
  let instance: ScenarioInstance | undefined;
  let ring: ReadbackRing | undefined;
  const samples = new Map<string, DetectorSample[]>();
  let config: ScenarioConfig | undefined;

  try {
    status(`loading scenario ${params.scenario}`);
    let t = performance.now();
    config = await (opts.loadScenario ?? loadScenarioConfig)(params.scenario);
    timings.loadScenarioMs = performance.now() - t;
    const totalTicks = params.ticks ?? config.ticks;
    result.ticks = totalTicks;
    for (const d of config.detectors) {
      samples.set(d.id, []);
      if (!hasDetector(d.id)) throw new Error(`scenario references unknown detector "${d.id}"`);
    }
    const factory = getScenarioKind(config.kind);
    if (!factory) throw new Error(`no scenario kind "${config.kind}" is registered`);

    status('creating GPU device');
    t = performance.now();
    gpu = opts.gpu ?? (await createGpu());
    timings.gpuInitMs = performance.now() - t;
    result.adapter = gpu.info;
    for (const e of gpu.errors) errors.push(`gpu: ${e}`);
    gpu.onError((m) => {
      errors.push(`gpu: ${m}`);
      console.error(`[harness] GPU error: ${m}`);
    });
    void gpu.lost.then((info) => {
      if (info.reason !== 'destroyed') {
        errors.push(`gpu: device lost (${info.reason}): ${info.message}`);
        console.error(`[harness] GPU device lost: ${info.message}`);
      }
    });
    if (gpu.info.isSoftware) errors.push(`software GPU adapter (${gpu.info.description || gpu.info.vendor}); results are not valid`);

    status(`building ${config.kind}`);
    t = performance.now();
    const device = gpu.device;
    const cfg = config;
    instance = await factory({ gpu, config: cfg, seed: params.seed });
    await device.queue.onSubmittedWorkDone();
    timings.setupMs = performance.now() - t;

    const metaByTick = new Map<number, Record<string, unknown>>();
    const onSnapshot = (s: ReadbackSnapshot): void => {
      for (const d of cfg.detectors) {
        const meta = metaByTick.get(s.tick);
        const r = runDetector(d.id, { tick: s.tick, seed: params.seed, data: s.data, params: cfg.params, ...(meta ? { meta } : {}) });
        samples.get(d.id)?.push({ ...r, tick: s.tick });
      }
    };
    let lastRequestedTick = -1;
    const live = instance;
    const requestSnapshot = (tick: number): void => {
      const src = live.readback();
      ring ??= new ReadbackRing(device, src.byteLength, onSnapshot, (m) => errors.push(m));
      if (src.byteLength !== ring.byteLength) {
        errors.push(`readback size changed from ${ring.byteLength} to ${src.byteLength} bytes`);
        return;
      }
      const meta = live.meta?.();
      if (meta) metaByTick.set(tick, structuredClone(meta));
      if (ring.request(src.buffer, tick)) lastRequestedTick = tick;
    };

    const hooks: RunnerHooks = {
      step: (n) => live.step(n),
      waitIdle: async () => { await device.queue.onSubmittedWorkDone(); if (live.update) await live.update(); },
      onReadbackDue: requestSnapshot,
      now: () => performance.now(),
    };
    status(`running ${totalTicks} ticks (speed ${params.speed})`);
    const runOpts = { totalTicks, readbackEvery: cfg.readbackEveryTicks, ...(cfg.chunkTicks ? { initialChunkTicks: cfg.chunkTicks, maxChunkTicks: cfg.chunkTicks } : {}) };
    const rt: RunnerTimings = params.speed === 'max'
      ? await runMaxSpeed(hooks, runOpts)
      : await runPaced(hooks, nextAnimationFrame, {
        ...runOpts, dt: cfg.dt ?? 1 / 60, speed: params.speed, maxStepsPerFrame: cfg.maxStepsPerFrame ?? 16,
      });
    result.ticksRun = rt.ticks;
    Object.assign(timings, {
      runMs: rt.runMs, ticksPerSecond: rt.ticksPerSecond, chunks: rt.chunks, avgChunkMs: rt.avgChunkMs,
      maxChunkMs: rt.maxChunkMs, peakChunkTicks: rt.peakChunkTicks,
    });
    if (rt.achievedSpeed !== undefined) timings.achievedSpeed = rt.achievedSpeed;

    // The final state must always be judged, even if the ring was full at the last stop.
    t = performance.now();
    if (ring) await ring.drain();
    if (lastRequestedTick !== totalTicks) {
      requestSnapshot(totalTicks);
      if (ring) await ring.drain();
    }
    timings.drainMs = performance.now() - t;
  } catch (e) {
    errors.push(errMsg(e));
    console.error(`[harness] ${errMsg(e)}`);
  }

  if (ring) {
    timings.readbacksRequested = ring.requested;
    timings.readbacksCompleted = ring.completed;
    timings.readbacksSkipped = ring.skipped;
  }
  for (const d of config?.detectors ?? []) {
    const v = aggregateDetector(d.mode, samples.get(d.id) ?? []);
    result.detectors.push({ id: d.id, mode: d.mode, passed: v.passed, value: jsonNumber(v.value), detail: v.detail, samples: v.samples, tick: v.tick });
  }
  try { instance?.destroy(); } catch (e) { errors.push(`destroy: ${errMsg(e)}`); }
  ring?.destroy();

  timings.totalMs = performance.now() - t0;
  result.passed = errors.length === 0
    && result.detectors.length > 0
    && result.detectors.every((d) => d.passed)
    && result.ticksRun === result.ticks;
  writeHarnessResult(result);
  status(result.passed ? 'PASS' : `FAIL${errors.length ? `: ${errors[0]}` : ''}`);
  return result;
}
