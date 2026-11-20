// core/harness/runner: drives a scenario's step(n) to a tick budget.
//
// Two modes:
//  - max: unthrottled, in chunks sized so each submitted chunk is about
//    `targetChunkMs` of GPU work and never knowingly above `maxChunkMs`. The
//    runner awaits the GPU (onSubmittedWorkDone) between chunks, so no single
//    burst can trip the Windows 2-second GPU watchdog (TDR).
//  - paced: frame by frame on the SimClock (fixed dt, speed multiplier,
//    per-frame step budget), the way the game loop advances the sim.
//
// Both stop exactly on every readback tick (multiples of readbackEvery) and on
// the final tick, and call onReadbackDue there. Dependencies are injected so
// the scheduling logic is unit-testable without a GPU.

import { SimClock } from '../time/clock';

export interface RunnerHooks {
  /** Encodes and submits n ticks (does not wait). */
  step(n: number): void;
  /** Resolves when all submitted GPU work is done (device.queue.onSubmittedWorkDone). */
  waitIdle(): Promise<void>;
  /** Called after the GPU finished the chunk that reached `tick`. */
  onReadbackDue(tick: number): void;
  /** Monotonic milliseconds. */
  now(): number;
}

export interface RunnerOptions {
  totalTicks: number;
  readbackEvery: number;
  /** Chunk sizing target in ms of GPU work (max mode). Default 25. */
  targetChunkMs?: number;
  /** Hard ceiling per chunk in ms; a chunk above it halves the next one. Default 50. */
  maxChunkMs?: number;
  /** First chunk size in ticks. Default 1. */
  initialChunkTicks?: number;
  /** Upper bound on chunk size in ticks. Default 8192. */
  maxChunkTicks?: number;
}

export interface RunnerTimings {
  runMs: number;
  ticks: number;
  ticksPerSecond: number;
  chunks: number;
  avgChunkMs: number;
  maxChunkMs: number;
  /** Largest chunk size reached, in ticks. */
  peakChunkTicks: number;
  /** Paced mode only: achieved sim seconds per real second at the end. */
  achievedSpeed?: number;
}

/**
 * Next chunk size from the last one. Grows by up to 2x toward the target,
 * shrinks proportionally (at least halving) when a chunk ran over maxMs.
 */
export function nextChunkTicks(current: number, elapsedMs: number, targetMs: number, maxMs: number, maxTicks: number): number {
  let next: number;
  if (elapsedMs > maxMs) {
    next = Math.min(Math.floor(current / 2), Math.floor(current * (targetMs / elapsedMs)));
  } else if (elapsedMs <= 0) {
    next = current * 2;
  } else {
    next = Math.floor(current * Math.min(2, targetMs / elapsedMs));
  }
  return Math.max(1, Math.min(maxTicks, next));
}

/** Ticks until the next stop (readback multiple or the end). */
function ticksToNextStop(tick: number, every: number, total: number): number {
  const nextReadback = (Math.floor(tick / every) + 1) * every;
  return Math.min(nextReadback, total) - tick;
}

function isStop(tick: number, every: number, total: number): boolean {
  return tick === total || tick % every === 0;
}

/** Max mode: GPU-sized chunks, awaited between submits. */
export async function runMaxSpeed(hooks: RunnerHooks, opts: RunnerOptions): Promise<RunnerTimings> {
  const target = opts.targetChunkMs ?? 25;
  const maxMs = opts.maxChunkMs ?? 50;
  const maxTicks = opts.maxChunkTicks ?? 8192;
  let chunk = Math.max(1, Math.min(maxTicks, opts.initialChunkTicks ?? 1));
  let peak = chunk;
  let tick = 0;
  let chunks = 0;
  let sumChunkMs = 0;
  let maxChunkMs = 0;
  const t0 = hooks.now();
  while (tick < opts.totalTicks) {
    const n = Math.min(chunk, ticksToNextStop(tick, opts.readbackEvery, opts.totalTicks));
    const c0 = hooks.now();
    hooks.step(n);
    await hooks.waitIdle();
    const elapsed = hooks.now() - c0;
    tick += n;
    chunks++;
    sumChunkMs += elapsed;
    maxChunkMs = Math.max(maxChunkMs, elapsed);
    // Only adapt from full-size chunks; a chunk cut short by a stop says little.
    if (n === chunk) {
      chunk = nextChunkTicks(chunk, elapsed, target, maxMs, maxTicks);
      peak = Math.max(peak, chunk);
    } else if (elapsed > maxMs) {
      chunk = nextChunkTicks(n, elapsed, target, maxMs, maxTicks);
    }
    if (isStop(tick, opts.readbackEvery, opts.totalTicks)) hooks.onReadbackDue(tick);
  }
  const runMs = hooks.now() - t0;
  return {
    runMs, ticks: tick, ticksPerSecond: runMs > 0 ? (tick / runMs) * 1000 : 0,
    chunks, avgChunkMs: chunks > 0 ? sumChunkMs / chunks : 0, maxChunkMs, peakChunkTicks: peak,
  };
}

export interface PacedOptions extends RunnerOptions {
  /** Sim seconds per tick. */
  dt: number;
  /** Sim seconds per real second. */
  speed: number;
  /** Per-frame step budget. */
  maxStepsPerFrame: number;
}

/** Paced mode: one SimClock advance per animation frame. `nextFrame` resolves with a ms timestamp. */
export async function runPaced(hooks: RunnerHooks, nextFrame: () => Promise<number>, opts: PacedOptions): Promise<RunnerTimings> {
  const clock = new SimClock({ dt: opts.dt, speed: opts.speed, maxStepsPerFrame: opts.maxStepsPerFrame });
  let tick = 0;
  let chunks = 0;
  let sumChunkMs = 0;
  let maxChunkMs = 0;
  let peak = 0;
  const t0 = hooks.now();
  let last = await nextFrame();
  while (tick < opts.totalTicks) {
    const ts = await nextFrame();
    let budget = clock.advance(ts - last);
    last = ts;
    while (budget > 0 && tick < opts.totalTicks) {
      const n = Math.min(budget, ticksToNextStop(tick, opts.readbackEvery, opts.totalTicks));
      const c0 = hooks.now();
      hooks.step(n);
      await hooks.waitIdle();
      const elapsed = hooks.now() - c0;
      chunks++;
      sumChunkMs += elapsed;
      maxChunkMs = Math.max(maxChunkMs, elapsed);
      peak = Math.max(peak, n);
      tick += n;
      budget -= n;
      if (isStop(tick, opts.readbackEvery, opts.totalTicks)) hooks.onReadbackDue(tick);
    }
  }
  const runMs = hooks.now() - t0;
  return {
    runMs, ticks: tick, ticksPerSecond: runMs > 0 ? (tick / runMs) * 1000 : 0,
    chunks, avgChunkMs: chunks > 0 ? sumChunkMs / chunks : 0, maxChunkMs, peakChunkTicks: peak,
    achievedSpeed: clock.achievedSpeed,
  };
}
