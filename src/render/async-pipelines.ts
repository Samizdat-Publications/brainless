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
import type * as THREE from 'three/webgpu';

export interface PipelineWarmth {
  /** Pipelines created since install. */
  created(): number;
  /** Pipelines still compiling. */
  pending(): number;
  /** The slowest compile so far, in ms (QA). */
  slowestMs(): number;
}

interface PipelineUtilsLike { createRenderPipeline(renderObject: unknown, promises: Promise<unknown>[] | null): void }

export function installAsyncPipelines(renderer: THREE.WebGPURenderer): PipelineWarmth {
  let created = 0; let pending = 0; let slowest = 0;
  const utils = (renderer.backend as unknown as { pipelineUtils?: PipelineUtilsLike }).pipelineUtils;
  if (!utils || typeof utils.createRenderPipeline !== 'function') return { created: () => 0, pending: () => 0, slowestMs: () => 0 };
  const orig = utils.createRenderPipeline.bind(utils);
  utils.createRenderPipeline = (renderObject, promises) => {
    if (promises) { orig(renderObject, promises); return; }
    const ps: Promise<unknown>[] = [];
    orig(renderObject, ps);
    created++; pending++;
    const t0 = performance.now();
    void Promise.all(ps).finally(() => { pending--; slowest = Math.max(slowest, performance.now() - t0); });
  };
  return { created: () => created, pending: () => pending, slowestMs: () => slowest };
}
