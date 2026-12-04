// Async render pipelines (M8 S1, the loading stall). three's WebGPURenderer creates each new render
// pipeline with device.createRenderPipeline() on first draw. On Chrome that compile runs in the GPU
// process and the next queue.submit() waits for it, so the first frame of a fresh dish froze the page
// for 6 to 8 seconds (measured: one 6.5 s long task in submit, right after "Ready 100%").
//
// This routes every render pipeline through createRenderPipelineAsync instead (three's own compileAsync
// path). The renderer already skips objects whose pipeline is not ready yet (Pipelines.isReady), so a
// frame draws whatever has compiled and the main thread never blocks. The loading screen renders frames
// until nothing is pending, which also gives it a real progress fraction for the compile stage.
//
// What it cannot fix: with an empty shader cache (a player's first visit), Chrome compiles one large
// pipeline (the agar floor, about 6.5 s on the RTX 5070 Ti Laptop) on the GPU process's main thread,
// which holds every frame of the page, the loading screen included. Chrome's disk cache keeps the
// compiled shader, so later visits do not pay it (measured by tools/qa/polish.mjs, cold against warm).
//
// Watchdog (S10): an async compile can take far longer than expected or never settle (seen after a
// reload while the GPU was still busy). fallbackToSync() is the way out: every pipeline still pending is
// created again on the old synchronous path (it blocks once, but it always finishes), and every later
// pipeline is created synchronously too. The loading screen calls it when compile overruns its budget.
import type * as THREE from 'three/webgpu';

export interface PipelineWarmth {
  /** Pipelines created since install. */
  created(): number;
  /** Pipelines still compiling. */
  pending(): number;
  /** The slowest compile so far, in ms (QA). */
  slowestMs(): number;
  /** How long the oldest pipeline still compiling has waited, in ms (0 when none). */
  oldestPendingMs(): number;
  /** Every settled async compile so far, as [object/material, ms] (QA). */
  compiles(): ReadonlyArray<readonly [string, number]>;
  /** Names of the objects still compiling (QA). */
  pendingLabels(): string[];
  /** 'sync' once fallbackToSync() has run. */
  mode(): 'async' | 'sync';
  /** Creates every pending pipeline synchronously and turns the async path off. Returns how many it forced. */
  fallbackToSync(reason: string): number;
}

interface PipelineUtilsLike { createRenderPipeline(renderObject: unknown, promises: Promise<unknown>[] | null): void }

function labelOf(ro: unknown): string {
  const r = ro as { object?: { name?: string; type?: string }; material?: { name?: string; type?: string } };
  return `${r.object?.name || r.object?.type || '?'}/${r.material?.name || r.material?.type || '?'}`;
}

export const SYNC_PIPELINES: PipelineWarmth = { created: () => 0, pending: () => 0, slowestMs: () => 0, compiles: () => [], oldestPendingMs: () => 0, pendingLabels: () => [], mode: () => 'sync', fallbackToSync: () => 0 };

export function installAsyncPipelines(renderer: THREE.WebGPURenderer): PipelineWarmth {
  let created = 0; let slowest = 0; const log: [string, number][] = []; let sync = false;
  /** Render objects whose async compile has not settled, with the time it was asked for. */
  const waiting = new Map<unknown, number>();
  const utils = (renderer.backend as unknown as { pipelineUtils?: PipelineUtilsLike }).pipelineUtils;
  if (!utils || typeof utils.createRenderPipeline !== 'function') return SYNC_PIPELINES;
  const orig = utils.createRenderPipeline.bind(utils);
  utils.createRenderPipeline = (renderObject, promises) => {
    if (promises || sync) { orig(renderObject, promises); return; }
    const ps: Promise<unknown>[] = [];
    orig(renderObject, ps);
    created++;
    const t0 = performance.now();
    waiting.set(renderObject, t0);
    void Promise.all(ps).finally(() => {
      if (waiting.get(renderObject) === t0) waiting.delete(renderObject);
      const took = performance.now() - t0;
      slowest = Math.max(slowest, took);
      log.push([labelOf(renderObject), Math.round(took)]);
    });
  };
  return {
    created: () => created,
    pending: () => waiting.size,
    slowestMs: () => slowest,
    oldestPendingMs: () => { let o = Infinity; for (const t of waiting.values()) o = Math.min(o, t); return o === Infinity ? 0 : performance.now() - o; },
    compiles: () => log,
    pendingLabels: () => [...waiting.keys()].map(labelOf),
    mode: () => (sync ? 'sync' : 'async'),
    fallbackToSync(reason) {
      if (sync) return 0;
      sync = true;
      const stuck = [...waiting.keys()];
      waiting.clear();
      // The synchronous path writes the GPU pipeline straight into the same pipeline record, so the
      // renderer draws these objects from the next frame; a late async result just replaces it with an
      // identical pipeline.
      for (const ro of stuck) { try { orig(ro, null); } catch (e) { console.warn('pipeline: sync fallback failed for one object', e); } }
      console.warn(`pipeline compile watchdog: ${reason}; ${stuck.length} pipeline(s) still compiling were created synchronously, and later ones will be too`);
      return stuck.length;
    },
  };
}

/** How long the loading screen lets async compiles run before the watchdog falls back to sync (S10). */
export const COMPILE_WATCHDOG_MS = 15000;

/**
 * The compile stage's progress, 0 to 1 (pure, for tests). Half follows the pipelines that are done,
 * half follows the clock (it eases toward 1 over a few seconds), so one slow pipeline (the dish glass
 * takes about 7 s on an empty cache) reads as steady work instead of a bar parked at 96%.
 */
export function compileFraction(created: number, pending: number, elapsedMs: number): number {
  const done = created > 0 ? Math.max(0, Math.min(1, (created - pending) / created)) : 0;
  const clock = 1 - Math.exp(-Math.max(0, elapsedMs) / 5000);
  return pending === 0 && created > 0 ? 1 : 0.5 * done + 0.5 * clock;
}

/**
 * The next animation frame, or `ms` later when no frame comes. Animation frames stop while the page is
 * hidden (another tab, a minimized or covered window) and while the GPU process is held by a long
 * compile; a load that waited on frames alone sat on the loading screen until they came back (S10).
 */
export function frameOrTimeout(ms = 100): Promise<void> {
  return new Promise<void>((resolve) => {
    let done = false;
    let raf = 0;
    const finish = () => { if (done) return; done = true; cancelAnimationFrame(raf); clearTimeout(timer); resolve(); };
    const timer = setTimeout(finish, ms);
    raf = requestAnimationFrame(finish);
  });
}

interface PipelineCacheLike { _releasePipeline(p: unknown): void; _releaseProgram(p: unknown): void }

/**
 * Keeps every compiled render pipeline and shader program in the renderer's cache for the life of the
 * page (M8 release blocker: shaders recompiled on every mode entry). three drops a pipeline from its
 * cache as soon as no live object uses it, so a mode switch, which disposes one dish before the next is
 * built, threw away every pipeline the next dish was about to ask for again with the identical WGSL.
 * Kept, the next dish finds them in the cache and draws on its first frame. A pipeline is a few KB of
 * driver state; the whole game makes a few dozen. Returns false when the renderer has no such cache.
 */
export function retainPipelines(renderer: THREE.WebGPURenderer): boolean {
  const p = (renderer as unknown as { _pipelines?: Partial<PipelineCacheLike> | null })._pipelines;
  if (!p || typeof p._releasePipeline !== 'function' || typeof p._releaseProgram !== 'function') return false;
  p._releasePipeline = () => {};
  p._releaseProgram = () => {};
  return true;
}
