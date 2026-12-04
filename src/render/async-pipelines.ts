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
  /** Names of the objects still compiling (QA). */
  pendingLabels(): string[];
  /** 'sync' once fallbackToSync() has run. */
  mode(): 'async' | 'sync';
  /** Creates every pending pipeline synchronously and turns the async path off. Returns how many it forced. */
  fallbackToSync(reason: string): number;
}

interface PipelineUtilsLike { createRenderPipeline(renderObject: unknown, promises: Promise<unknown>[] | null): void }

export const SYNC_PIPELINES: PipelineWarmth = { created: () => 0, pending: () => 0, slowestMs: () => 0, oldestPendingMs: () => 0, pendingLabels: () => [], mode: () => 'sync', fallbackToSync: () => 0 };

export function installAsyncPipelines(renderer: THREE.WebGPURenderer): PipelineWarmth {
  let created = 0; let slowest = 0; let sync = false;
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
      slowest = Math.max(slowest, performance.now() - t0);
    });
  };
  return {
    created: () => created,
    pending: () => waiting.size,
    slowestMs: () => slowest,
    oldestPendingMs: () => { let o = Infinity; for (const t of waiting.values()) o = Math.min(o, t); return o === Infinity ? 0 : performance.now() - o; },
    pendingLabels: () => [...waiting.keys()].map((ro) => { const r = ro as { object?: { name?: string; type?: string }; material?: { name?: string; type?: string } }; return `${r.object?.name || r.object?.type || '?'}/${r.material?.name || r.material?.type || '?'}`; }),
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
