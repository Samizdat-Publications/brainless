// Minimal live viewer for the M1 physarum sim (orchestrator's tuning tool;
// the full debug page with Tweakpane is debug.html).
// live.html?size=1024&cap=1000000&view=thickness&steps=3000&spf=8&oats=5&p.SA=0.5
import { createGpu } from '../core/gpu/device.ts';
import { PhysarumSim } from '../sim/physarum/sim.ts';
import { TimestampProfiler } from '../core/gpu/timestamps.ts';
import { PARAM_INDEX, type ParamKey } from '../sim/physarum/params.ts';

const BLIT = /* wgsl */ `
struct VsOut { @builtin(position) pos: vec4f, @location(0) uv: vec2f };
@vertex fn vs(@builtin(vertex_index) vi: u32) -> VsOut {
  var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  var o: VsOut; o.pos = vec4f(p[vi], 0.0, 1.0); o.uv = vec2f(p[vi].x * 0.5 + 0.5, 0.5 - p[vi].y * 0.5); return o;
}
@group(0) @binding(0) var tex: texture_2d<f32>;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var<uniform> mode: vec4f;
@group(0) @binding(3) var<uniform> ring: vec4f; // first light patch (x, y, r in uv) for an outline; r = 0 hides it
@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  let t = textureSample(tex, samp, in.uv);
  if (mode.x > 0.5) { return vec4f(t.rgb, 1.0); }
  // thickness preview: agar dark amber, gel pale to deep yellow
  let th = t.r;
  let agar = vec3f(0.12, 0.10, 0.07) + vec3f(0.05, 0.05, 0.06) * t.a;
  let gel = mix(vec3f(0.98, 0.95, 0.70), vec3f(0.97, 0.66, 0.08), smoothstep(0.1, 0.9, th));
  var c = mix(agar, gel, smoothstep(0.02, 0.3, th));
  if (ring.z > 0.0) {
    let e = abs(length(in.uv - ring.xy) - ring.z);
    c = mix(c, vec3f(0.45, 0.75, 1.0), (1.0 - smoothstep(0.0, 0.0025, e)) * 0.8);
  }
  return vec4f(c, 1.0);
}
`;

async function main(): Promise<void> {
  const q = new URLSearchParams(location.search);
  const num = (k: string, d: number) => (q.has(k) ? Number(q.get(k)) : d);
  const gpu = await createGpu();
  const device = gpu.device;
  const size = num('size', 1024);
  const sim = new PhysarumSim(device, { size, capacity: num('cap', 1_000_000), seed: num('seed', 1), humidity: num('hum', 0.8) });
  for (const [k, v] of q.entries()) {
    if (k.startsWith('p.') && k.slice(2) in PARAM_INDEX) sim.params[0]![k.slice(2) as ParamKey] = Number(v);
  }
  sim.writeParams();
  sim.seedInoculum([{ x: 0.5, y: 0.5, radius: num('inoR', 0.03), agents: num('ino', 6000) }]);
  const oats = num('oats', 5);
  const oatAmt = num('oatAmt', 90);
  for (let i = 0; i < oats; i++) {
    const a = (i / oats) * Math.PI * 2 + 0.3;
    const r = num('oatR', 0.3);
    sim.addFood(0.5 + r * Math.cos(a), 0.5 + r * Math.sin(a), num('oatSize', 0.012), (oatAmt * 2) / 3, oatAmt / 3);
  }
  // light=x,y,r[;x,y,r...] paints light patches (dish units, value lightValue) at step lightStep (default 0).
  const lights = (q.get('light') ?? '').split(';').filter(Boolean).map((spec) => spec.split(',').map(Number)).filter((v) => v.length === 3 && v.every((x) => Number.isFinite(x)));
  const lightStep = num('lightStep', 0);
  let lightsPainted = false;
  const paintLights = () => {
    for (const [lx, ly, lr] of lights) sim.paint({ channel: 'light', shape: { circle: [lx!, ly!, lr!] }, value: num('lightValue', 1), mode: 'max' });
    lightsPainted = true;
  };
  if (lightStep <= 0) paintLights();

  const canvas = document.getElementById('c') as HTMLCanvasElement;
  canvas.width = num('w', 1024); canvas.height = num('w', 1024);
  const ctx = canvas.getContext('webgpu') as GPUCanvasContext;
  const format = navigator.gpu.getPreferredCanvasFormat();
  ctx.configure({ device, format, alphaMode: 'opaque' });
  const mod = device.createShaderModule({ code: BLIT });
  const pipe = device.createRenderPipeline({ layout: 'auto', vertex: { module: mod, entryPoint: 'vs' }, fragment: { module: mod, entryPoint: 'fs', targets: [{ format }] } });
  const samp = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
  const modeBuf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const view = q.get('view') ?? 'thickness';
  device.queue.writeBuffer(modeBuf, 0, new Float32Array([view === 'thickness' ? 0 : 1, 0, 0, 0]));
  const ringBuf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const setRing = () => { const l = lights[0]; device.queue.writeBuffer(ringBuf, 0, new Float32Array(l && lightsPainted ? [l[0]!, l[1]!, l[2]!, 0] : [0, 0, 0, 0])); };
  setRing();
  const status = document.getElementById('status')!;

  const draw = () => {
    const enc = device.createCommandEncoder();
    let tex: GPUTexture;
    if (view === 'thickness') { sim.encodeExport(enc); tex = sim.thickness; } else tex = sim.encodeView(enc, view, num('vscale', 1), q.get('log') === '1');
    const bg = device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: tex.createView() }, { binding: 1, resource: samp }, { binding: 2, resource: { buffer: modeBuf } }, { binding: 3, resource: { buffer: ringBuf } }] });
    const rp = enc.beginRenderPass({ colorAttachments: [{ view: ctx.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }] });
    rp.setPipeline(pipe); rp.setBindGroup(0, bg); rp.draw(3); rp.end();
    device.queue.submit([enc.finish()]);
  };
  const info = () => {
    const cols = sim.tracker.colonies.map((c) => `#${c.id} s${c.state} alive ${c.alive} budget ${Math.round(c.massBudget)} cells ${c.cells}`).join(' | ');
    const food = sim.food.map((f) => (f.P + f.C).toFixed(1)).join(',');
    return `step ${sim.stepIndex} (${(sim.simSeconds / 3600).toFixed(2)} h) alive ${sim.aliveTotal} failedBirths ${sim.birthsFailed} | ${cols} | food ${food}`;
  };
  (window as unknown as { __sim: PhysarumSim }).__sim = sim;

  const target = num('steps', 0);
  if (target > 0) {
    // Batch mode: run to `steps` in chunks, then draw once and publish.
    // snaps=500,2000 pauses at those steps so the runner can screenshot (window.__SNAP__ / __SNAP_ACK__).
    const chunk = num('chunk', 50);
    const histEvery = num('hist', 250);
    const snaps = (q.get('snaps') ?? '').split(',').map(Number).filter((v) => v > 0).sort((x, y) => x - y);
    const history: string[] = [];
    const series: { step: number; alive: number; budget: number; food: number }[] = [];
    const w = window as unknown as { __SNAP__?: number; __SNAP_ACK__?: number };
    for (let done = 0; done < target;) {
      if (!lightsPainted && done >= lightStep) { paintLights(); setRing(); }
      const nextSnap = snaps.find((v) => v > done) ?? Infinity;
      const nextLight = !lightsPainted && lightStep > done ? lightStep : Infinity;
      const n = Math.min(chunk, target - done, nextSnap - done, nextLight - done);
      const enc = device.createCommandEncoder();
      sim.encodeSteps(enc, n);
      device.queue.submit([enc.finish()]);
      await device.queue.onSubmittedWorkDone();
      await sim.update({ labelEverySteps: num('labelEvery', 300) });
      done += n;
      if (done % 500 === 0) status.textContent = info();
      if (done % histEvery === 0) {
        history.push(info());
        series.push({
          step: done, alive: sim.aliveTotal,
          budget: Math.round(sim.tracker.colonies.reduce((s, c) => s + c.massBudget, 0)),
          food: Number(sim.food.reduce((s, f) => s + f.P + f.C, 0).toFixed(2)),
        });
      }
      if (done === nextSnap) {
        draw();
        await device.queue.onSubmittedWorkDone();
        status.textContent = info();
        w.__SNAP__ = done;
        while (w.__SNAP_ACK__ !== done) await new Promise((r) => setTimeout(r, 50));
      }
    }
    // prof=1: time single steps afterwards (GPU timestamps; median of 60).
    const timing: Record<string, number> = {};
    if (q.get('prof') === '1') {
      const prof = new TimestampProfiler(device);
      const samples: Record<string, number[]> = {};
      prof.onSample((smp) => { for (const [k, v] of Object.entries(smp.ms)) (samples[k] ??= []).push(v); });
      for (let k = 0; k < 60; k++) {
        prof.beginFrame();
        const enc = device.createCommandEncoder();
        sim.encodeSteps(enc, 1, prof);
        const after = prof.resolve(enc);
        device.queue.submit([enc.finish()]);
        after?.();
        await device.queue.onSubmittedWorkDone();
      }
      await new Promise((r) => setTimeout(r, 200));
      for (const [k, v] of Object.entries(samples)) { v.sort((x, y) => x - y); timing[k] = Number((v[Math.floor(v.length / 2)] ?? 0).toFixed(4)); }
      timing.alive = sim.aliveTotal;
    }
    draw();
    await device.queue.onSubmittedWorkDone();
    status.textContent = info();
    (window as unknown as { __LIVE_DONE__: unknown }).__LIVE_DONE__ = { info: info(), history, series, timing, errors: gpu.errors, colonies: sim.tracker.colonies, food: sim.food };
    return;
  }
  const spf = num('spf', 8);
  let frame = 0;
  const loop = () => {
    const enc = device.createCommandEncoder();
    sim.encodeSteps(enc, spf);
    device.queue.submit([enc.finish()]);
    if (frame % 6 === 0) void sim.update();
    draw();
    if (frame % 30 === 0) status.textContent = info();
    frame++;
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

main().catch((e: unknown) => {
  console.error(e);
  const s = document.getElementById('status');
  if (s) s.textContent = `error: ${String(e)}`;
  (window as unknown as { __LIVE_DONE__: unknown }).__LIVE_DONE__ = { error: String(e) };
});
