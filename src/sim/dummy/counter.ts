// Dummy scenario kind for the harness, registered from outside core.
//
// A u32 storage buffer starts at `seed` in every element; each tick a compute
// dispatch adds 1 to every element. The detector reads the buffer back and
// passes only when every element equals seed + tick, proving the whole path:
// scenario JSON -> step(n) chunking -> readback at exact ticks -> detector ->
// result JSON.

import { registerDetector } from '../../core/detectors';
import { registerScenarioKind, type ScenarioContext, type ScenarioInstance } from '../../core/harness';
import shaderSource from './counter.wgsl?raw';

export const DUMMY_KIND = 'dummy-counter';
export const DUMMY_DETECTOR = 'dummy-counter-equals-tick';

const WORKGROUP = 256;
const MAX_ELEMENTS = 65535 * WORKGROUP;

function elementCount(params: Readonly<Record<string, unknown>>): number {
  const n = params.elements ?? 1 << 20;
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 1 || n > MAX_ELEMENTS) {
    throw new Error(`${DUMMY_KIND}: params.elements must be an integer in 1..${MAX_ELEMENTS}`);
  }
  return n;
}

function createCounter({ gpu, config, seed }: ScenarioContext): ScenarioInstance {
  const { device } = gpu;
  const n = elementCount(config.params);
  const byteLength = n * 4;
  const buffer = device.createBuffer({
    label: 'dummy-counter-data',
    size: byteLength,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST,
  });
  device.queue.writeBuffer(buffer, 0, new Uint32Array(n).fill(seed >>> 0));

  const module = device.createShaderModule({ label: 'dummy-counter', code: shaderSource });
  const pipeline = device.createComputePipeline({ label: 'dummy-counter', layout: 'auto', compute: { module, entryPoint: 'main' } });
  const bindGroup = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer } }] });
  const groups = Math.ceil(n / WORKGROUP);

  return {
    step(ticks: number): void {
      const enc = device.createCommandEncoder({ label: `dummy-counter-x${ticks}` });
      const pass = enc.beginComputePass({ label: 'dummy-counter' });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bindGroup);
      // Dispatches in one pass are ordered and their writes visible to the next.
      for (let i = 0; i < ticks; i++) pass.dispatchWorkgroups(groups);
      pass.end();
      device.queue.submit([enc.finish()]);
    },
    readback: () => ({ buffer, byteLength }),
    destroy: () => buffer.destroy(),
  };
}

let registered = false;

/** Registers the dummy kind and its detector (idempotent). */
export function registerDummyScenario(): void {
  if (registered) return;
  registered = true;
  registerScenarioKind(DUMMY_KIND, createCounter);
  registerDetector(DUMMY_DETECTOR, ({ tick, seed, data }) => {
    const words = new Uint32Array(data);
    const expected = (seed + tick) >>> 0;
    let bad = 0;
    let firstBad = -1;
    for (let i = 0; i < words.length; i++) {
      if (words[i] !== expected) {
        bad++;
        if (firstBad < 0) firstBad = i;
      }
    }
    if (words.length === 0) return { passed: false, value: 0, detail: 'empty readback' };
    const detail = bad === 0
      ? `all ${words.length} elements = ${expected} (seed ${seed} + tick ${tick})`
      : `${bad} of ${words.length} elements wrong; first [${firstBad}] = ${words[firstBad]}, expected ${expected}`;
    return { passed: bad === 0, value: words.length - bad, detail };
  });
}

registerDummyScenario();
