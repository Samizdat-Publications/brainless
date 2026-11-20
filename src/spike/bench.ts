// M0 spike, raw path: sim kernels plus a raw WGSL gel pass to the canvas, no three.js.
// bench.html?agents=1000000&start=even&warm=3000&frames=600
import { RAW_GEL_WGSL } from './kernels.ts';
import { SpikeSim } from './sim.ts';
import { readQuery, initGpu, warmUp, SampleSet, profilerFor, nextFrame, publish, status } from './common.ts';

async function main(): Promise<void> {
  const q = readQuery();
  const gpu = await initGpu();
  const device = gpu.device;
  const canvas = document.getElementById('c') as HTMLCanvasElement;
  canvas.width = q.width; canvas.height = q.height;
  const ctx = canvas.getContext('webgpu') as GPUCanvasContext;
  const format = navigator.gpu.getPreferredCanvasFormat();
  ctx.configure({ device, format, alphaMode: 'opaque' });

  const sim = new SpikeSim(device, { size: q.size, agents: q.agents, start: q.start });
  const gelPipe = device.createRenderPipeline({
    layout: 'auto',
    vertex: { module: device.createShaderModule({ code: RAW_GEL_WGSL }), entryPoint: 'vs' },
    fragment: { module: device.createShaderModule({ code: RAW_GEL_WGSL }), entryPoint: 'fs', targets: [{ format }] },
    primitive: { topology: 'triangle-list' },
  });
  const sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear' });
  const gelBG = device.createBindGroup({
    layout: gelPipe.getBindGroupLayout(0),
    entries: [{ binding: 0, resource: sim.thickness.createView() }, { binding: 1, resource: sampler }],
  });

  const warmMs = await warmUp(gpu, sim, q.warm);
  const prof = profilerFor(gpu);
  const samples = new SampleSet();
  prof.onSample((s) => {
    let sum = 0;
    for (const [k, v] of Object.entries(s.ms)) { samples.add(k, v); sum += v; }
    samples.add('gpuTotal', sum);
  });

  let last = performance.now();
  for (let f = 0; f < q.frames; f++) {
    await nextFrame();
    const now = performance.now();
    if (f > 0) samples.add('rafInterval', now - last);
    last = now;
    prof.beginFrame();
    const enc = device.createCommandEncoder();
    sim.encodeSteps(enc, q.spf, prof);
    sim.encodeExport(enc, prof);
    const rp = enc.beginRenderPass({
      colorAttachments: [{ view: ctx.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }],
      timestampWrites: prof.writes('gel') as GPURenderPassTimestampWrites | undefined,
    });
    rp.setPipeline(gelPipe);
    rp.setBindGroup(0, gelBG);
    rp.draw(3);
    rp.end();
    const after = prof.resolve(enc);
    device.queue.submit([enc.finish()]);
    after?.();
    await device.queue.onSubmittedWorkDone(); // pace on the GPU (headless rAF is unthrottled)
    if (f % 60 === 0) status(`frame ${f} / ${q.frames}`);
  }
  await device.queue.onSubmittedWorkDone();
  await new Promise((r) => setTimeout(r, 200));
  const occ = await sim.occupancyStats();
  publish({
    page: 'bench', mode: 'raw', adapter: gpu.info, timestamps: prof.enabled,
    query: q, warmMs: Math.round(warmMs), occupancy: occ, ms: samples.summary(), errors: gpu.errors,
  });
}

main().catch((e: unknown) => {
  status(`error: ${String(e)}`);
  console.error(e);
  publish({ page: 'bench', error: String(e) });
});
