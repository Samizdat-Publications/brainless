// M0 spike, three.js path: the same sim on the core-owned device, handed to
// WebGPURenderer({ device }), its thickness texture wrapped in THREE.ExternalTexture.
// scene.html?test=perf|frameid|mip|soak&agents=1000000
import * as THREE from 'three/webgpu';
import { texture, uv, vec3, vec4, float, mix, smoothstep, pass, add } from 'three/tsl';
import { dof } from 'three/addons/tsl/display/DepthOfFieldNode.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { SpikeSim } from './sim.ts';
import { readQuery, initGpu, warmUp, SampleSet, profilerFor, nextFrame, publish, status } from './common.ts';
import type { GpuContext } from '../core/gpu/device.ts';

interface World {
  renderer: THREE.WebGPURenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  pipeline: THREE.RenderPipeline;
  gelMat: THREE.MeshStandardNodeMaterial;
  ext: THREE.ExternalTexture;
}

function wrap(sim: SpikeSim): THREE.ExternalTexture {
  const ext = new THREE.ExternalTexture(sim.thickness);
  ext.type = THREE.HalfFloatType;
  ext.format = THREE.RGBAFormat;
  ext.minFilter = THREE.LinearMipmapLinearFilter;
  ext.magFilter = THREE.LinearFilter;
  ext.generateMipmaps = false;
  ext.colorSpace = THREE.NoColorSpace;
  (ext as unknown as { image: unknown }).image = { width: sim.size, height: sim.size };
  ext.needsUpdate = true;
  return ext;
}

function gelNodes(mat: THREE.MeshStandardNodeMaterial, ext: THREE.ExternalTexture): void {
  const t = texture(ext, uv()).r;
  const pale = vec3(0.95, 0.93, 0.80);
  const deep = vec3(0.98, 0.70, 0.10);
  mat.colorNode = mix(pale, deep, t);
  mat.opacityNode = smoothstep(float(0.02), float(0.22), t);
  mat.roughnessNode = float(0.18);
  mat.metalnessNode = float(0);
  mat.needsUpdate = true;
}

async function buildWorld(gpu: GpuContext, sim: SpikeSim, w: number, h: number, withPost: boolean): Promise<World> {
  const canvas = document.getElementById('c') as HTMLCanvasElement;
  const flags = new URLSearchParams(location.search);
  const renderer = new THREE.WebGPURenderer({ canvas, device: gpu.device, antialias: false, trackTimestamp: flags.get('ts') !== '0', alpha: flags.get('alpha') !== '0' });
  renderer.setPixelRatio(1);
  renderer.setSize(w, h, false);
  await renderer.init();
  const backend = (renderer as unknown as { backend: { isWebGPUBackend?: boolean } }).backend;
  if (!backend.isWebGPUBackend) throw new Error('three fell back to WebGL; the spike requires the WebGPU backend');
  renderer.toneMapping = THREE.AgXToneMapping;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0b0a09);
  const camera = new THREE.PerspectiveCamera(35, w / h, 0.01, 50);
  camera.position.set(0, 1.25, 1.05);
  camera.lookAt(0, 0, 0);

  const key = new THREE.DirectionalLight(0xfff1dd, 2.6);
  key.position.set(1.2, 2.0, 0.6);
  scene.add(key);
  scene.add(new THREE.HemisphereLight(0x8090a0, 0x201810, 0.5));

  // Agar disc.
  const agar = new THREE.Mesh(new THREE.CircleGeometry(0.5, 128), new THREE.MeshStandardNodeMaterial({ color: 0x3a2d1c, roughness: 0.35 }));
  agar.rotation.x = -Math.PI / 2;
  scene.add(agar);

  // Gel plane sampling the sim texture.
  const ext = wrap(sim);
  const gelMat = new THREE.MeshStandardNodeMaterial({ transparent: true });
  gelNodes(gelMat, ext);
  const gel = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 1.0), gelMat);
  gel.rotation.x = -Math.PI / 2;
  gel.position.y = 0.002;
  scene.add(gel);

  // Glass dish wall and base (transmission).
  const glass = new THREE.MeshPhysicalNodeMaterial({ transmission: 1, thickness: 0.02, roughness: 0.04, ior: 1.5, color: 0xffffff });
  const wall = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.52, 0.09, 128, 1, true), glass);
  wall.position.y = 0.04;
  if (flags.get('glass') !== '0') scene.add(wall);
  const lip = new THREE.Mesh(new THREE.TorusGeometry(0.52, 0.004, 12, 160), glass);
  lip.rotation.x = Math.PI / 2;
  lip.position.y = 0.085;
  if (flags.get('glass') !== '0') scene.add(lip);

  // Placeholder bench props (stand-ins for the glTF set dressing).
  const bench = new THREE.Mesh(new THREE.PlaneGeometry(8, 8), new THREE.MeshStandardNodeMaterial({ color: 0x1c1712, roughness: 0.8 }));
  bench.rotation.x = -Math.PI / 2;
  bench.position.y = -0.006;
  scene.add(bench);
  for (let i = 0; i < 6; i++) {
    const prop = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 0.4, 32), new THREE.MeshStandardNodeMaterial({ color: 0x556070, roughness: 0.4 }));
    const a = (i / 6) * Math.PI * 2;
    prop.position.set(Math.cos(a) * 1.6, 0.2, Math.sin(a) * 1.6 - 0.8);
    scene.add(prop);
  }

  const pipeline = new THREE.RenderPipeline(renderer);
  if (withPost) {
    const scenePass = pass(scene, camera);
    const color = scenePass.getTextureNode('output');
    const viewZ = scenePass.getViewZNode();
    const focused = dof(color, viewZ, float(1.6), float(0.6), float(2.0));
    const glow = bloom(color, 0.25, 0.4, 0.85);
    pipeline.outputNode = add(focused as unknown as ReturnType<typeof vec4>, glow);
  } else {
    pipeline.outputNode = pass(scene, camera);
  }
  return { renderer, scene, camera, pipeline, gelMat, ext };
}

/** Test world for exact-value checks: an ortho quad showing the texture with no tone map, linear output. */
async function buildProbe(gpu: GpuContext, sim: SpikeSim, level: number | null): Promise<{ renderer: THREE.WebGPURenderer; render: () => void; mat: THREE.MeshBasicNodeMaterial; ext: THREE.ExternalTexture }> {
  const canvas = document.getElementById('c') as HTMLCanvasElement;
  const renderer = new THREE.WebGPURenderer({ canvas, device: gpu.device, antialias: false });
  renderer.setPixelRatio(1);
  renderer.setSize(256, 256, false);
  await renderer.init();
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  const scene = new THREE.Scene();
  const cam = new THREE.OrthographicCamera(-0.5, 0.5, 0.5, -0.5, 0.1, 10);
  cam.position.z = 1;
  const ext = wrap(sim);
  const mat = new THREE.MeshBasicNodeMaterial();
  const s = texture(ext, uv());
  mat.colorNode = level === null ? vec4(s.r, s.r, s.r, 1) : vec4(texture(ext, uv()).level(float(level)).r, 0, 0, 1);
  scene.add(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat));
  return { renderer, mat, ext, render: () => renderer.render(scene, cam) };
}

function readCanvasCenter(canvas: HTMLCanvasElement): [number, number, number] {
  const c2 = document.createElement('canvas');
  c2.width = 8; c2.height = 8;
  const ctx = c2.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(canvas, canvas.width / 2 - 4, canvas.height / 2 - 4, 8, 8, 0, 0, 8, 8);
  const d = ctx.getImageData(4, 4, 1, 1).data;
  return [d[0] ?? 0, d[1] ?? 0, d[2] ?? 0];
}

async function testFrameId(gpu: GpuContext): Promise<unknown> {
  const sim = new SpikeSim(gpu.device, { size: 256, agents: 1024, start: 'even' });
  const probe = await buildProbe(gpu, sim, null);
  const canvas = document.getElementById('c') as HTMLCanvasElement;
  let mismatches = 0; let lagged = 0;
  const rows: string[] = [];
  for (let f = 0; f < 120; f++) {
    await nextFrame();
    const want = 20 + (f * 7) % 200;
    sim.stamp = want / 255;
    const enc = gpu.device.createCommandEncoder();
    sim.encodeExport(enc);
    gpu.device.queue.submit([enc.finish()]);
    probe.render();
    const got = readCanvasCenter(canvas)[0];
    const prev = 20 + (((f - 1) * 7) % 200 + 200) % 200;
    if (Math.abs(got - want) > 1) {
      mismatches++;
      if (f > 0 && Math.abs(got - prev) <= 1) lagged++;
      if (rows.length < 10) rows.push(`f${f}: want ${want} got ${got}`);
    }
  }
  return { test: 'frameid', frames: 120, mismatches, oneFrameLag: lagged, passed: mismatches === 0, sample: rows };
}

async function testMip(gpu: GpuContext): Promise<unknown> {
  const sim = new SpikeSim(gpu.device, { size: 256, agents: 1024, start: 'even' });
  sim.fillMipsWithLevelConstants();
  await gpu.device.queue.onSubmittedWorkDone();
  const canvas = document.getElementById('c') as HTMLCanvasElement;
  const results: { level: number; want: number; got: number; ok: boolean }[] = [];
  for (const level of [0, 1, 2, 3, 5, 7]) {
    const probe = await buildProbe(gpu, sim, level);
    await nextFrame();
    probe.render();
    const got = readCanvasCenter(canvas)[0];
    const want = (level + 1) * 16;
    results.push({ level, want, got, ok: Math.abs(got - want) <= 1 });
    probe.renderer.dispose();
  }
  return { test: 'mip', results, passed: results.every((r) => r.ok) };
}

async function testPerf(gpu: GpuContext, q: ReturnType<typeof readQuery>, withPost: boolean): Promise<unknown> {
  const sim = new SpikeSim(gpu.device, { size: q.size, agents: q.agents, start: q.start });
  applyParamOverrides(sim);
  const world = await buildWorld(gpu, sim, q.width, q.height, withPost);
  const warmMs = await warmUp(gpu, sim, q.warm);
  const prof = profilerFor(gpu);
  const samples = new SampleSet();
  let simSum = 0;
  prof.onSample((s) => {
    simSum = 0;
    for (const [k, v] of Object.entries(s.ms)) { if (k === 'frameEnd') continue; samples.add(k, v); simSum += v; }
    samples.add('simTotal', simSum);
    if (s.spanMs > 0) samples.add('frameSpanGpu', s.spanMs);
  });
  let last = performance.now();
  let renderPending = false;
  for (let f = 0; f < q.frames; f++) {
    await nextFrame();
    const now = performance.now();
    if (f > 0) samples.add('rafInterval', now - last);
    last = now;
    prof.beginFrame();
    const enc = gpu.device.createCommandEncoder();
    sim.encodeSteps(enc, q.spf, prof);
    sim.encodeExport(enc, prof);
    gpu.device.queue.submit([enc.finish()]);
    const c0 = performance.now();
    world.pipeline.render();
    samples.add('cpuRender', performance.now() - c0);
    // Whole-frame cross-check: an empty compute pass submitted after three's work stamps the end of
    // the frame on the same queue, so span = sim start to render end, including passes three does not time.
    const enc2 = gpu.device.createCommandEncoder();
    const marker = enc2.beginComputePass({ timestampWrites: prof.writes('frameEnd') });
    marker.end();
    const after = prof.resolve(enc2);
    gpu.device.queue.submit([enc2.finish()]);
    after?.();
    const w0 = performance.now();
    if (new URLSearchParams(location.search).get("pace") !== "0") await gpu.device.queue.onSubmittedWorkDone(); // pace on the GPU (headless rAF is unthrottled)
    samples.add("gpuWait", performance.now() - w0);
    if (!renderPending && new URLSearchParams(location.search).get('ts') !== '0') {
      renderPending = true;
      void world.renderer.resolveTimestampsAsync('render').then((ms) => {
        renderPending = false;
        if (typeof ms === 'number' && ms > 0) {
          samples.add('renderGpu', ms);
        }
      });
    }
    if (f % 60 === 0) status(`frame ${f} / ${q.frames}`);
  }
  await gpu.device.queue.onSubmittedWorkDone();
  await new Promise((r) => setTimeout(r, 300));
  const shot = (document.getElementById('c') as HTMLCanvasElement);
  return { test: withPost ? 'perf' : 'perf-nopost', warmMs: Math.round(warmMs), ms: samples.summary(), canvas: [shot.width, shot.height] };
}

/** Soak: run with periodic resizes and quality-tier swaps; any GPU error or device loss fails. */
async function testSoak(gpu: GpuContext, q: ReturnType<typeof readQuery>): Promise<unknown> {
  const tiers = [
    { size: 2048, agents: 1_000_000, w: 2560, h: 1440 },
    { size: 1024, agents: 300_000, w: 1920, h: 1080 },
    { size: 4096, agents: 2_000_000, w: 2560, h: 1600 },
    { size: 2048, agents: 1_000_000, w: 1600, h: 900 },
  ];
  let lost: string | null = null;
  void gpu.lost.then((i) => { lost = `${i.reason}: ${i.message}`; });
  let tierIdx = 0;
  let sim = new SpikeSim(gpu.device, { size: tiers[0]!.size, agents: tiers[0]!.agents, start: 'even' });
  const world = await buildWorld(gpu, sim, tiers[0]!.w, tiers[0]!.h, true);
  const t0 = performance.now();
  let frames = 0; let swaps = 0; let resizes = 0;
  let nextSwap = q.soakSeconds * 1000 / 4;
  let nextResize = 20_000;
  while (performance.now() - t0 < q.soakSeconds * 1000 && lost === null) {
    await nextFrame();
    const el = performance.now() - t0;
    if (el > nextSwap && swaps < 3) {
      tierIdx = (tierIdx + 1) % tiers.length;
      const t = tiers[tierIdx]!;
      const old = sim;
      sim = new SpikeSim(gpu.device, { size: t.size, agents: t.agents, start: 'even' });
      const ext = wrap(sim);
      gelNodes(world.gelMat, ext);
      world.ext.dispose();
      world.ext = ext;
      world.renderer.setSize(t.w, t.h, false);
      world.camera.aspect = t.w / t.h;
      world.camera.updateProjectionMatrix();
      await gpu.device.queue.onSubmittedWorkDone();
      old.destroy();
      swaps++;
      nextSwap += q.soakSeconds * 1000 / 4;
    }
    if (el > nextResize) {
      const w = 1280 + Math.round(Math.random() * 1280);
      const h = 720 + Math.round(Math.random() * 720);
      world.renderer.setSize(w, h, false);
      world.camera.aspect = w / h;
      world.camera.updateProjectionMatrix();
      resizes++;
      nextResize += 20_000;
    }
    const enc = gpu.device.createCommandEncoder();
    sim.encodeSteps(enc, 1);
    sim.encodeExport(enc);
    gpu.device.queue.submit([enc.finish()]);
    world.pipeline.render();
    frames++;
    if (frames % 120 === 0) status(`soak ${Math.round(el / 1000)} s, swaps ${swaps}, resizes ${resizes}, errors ${gpu.errors.length}`);
  }
  await gpu.device.queue.onSubmittedWorkDone();
  return {
    test: 'soak', seconds: Math.round((performance.now() - t0) / 1000), frames, swaps, resizes,
    deviceLost: lost, errorCount: gpu.errors.length, passed: lost === null && gpu.errors.length === 0 && swaps === 3,
  };
}

async function main(): Promise<void> {
  const q = readQuery();
  const gpu = await initGpu();
  let result: unknown;
  if (q.test === 'frameid') result = await testFrameId(gpu);
  else if (q.test === 'mip') result = await testMip(gpu);
  else if (q.test === 'soak') result = await testSoak(gpu, q);
  else if (q.test === 'perf-nopost') result = await testPerf(gpu, q, false);
  else result = await testPerf(gpu, q, true);
  publish({ page: 'scene', mode: 'three', adapter: gpu.info, query: q, result, errors: gpu.errors.slice(0, 20) });
}

main().catch((e: unknown) => {
  status(`error: ${String(e)}`);
  console.error(e);
  publish({ page: 'scene', error: String(e), stack: e instanceof Error ? e.stack : undefined });
});

/** URL overrides for sim params (?sa=0.39&ra=0.78&so=9&ss=1&deposit=5&decay=0.1&exportScale=0.08), angles in radians. */
function applyParamOverrides(sim: SpikeSim): void {
  const q = new URLSearchParams(location.search);
  for (const k of Object.keys(sim.params) as (keyof SpikeSim['params'])[]) {
    const v = q.get(k);
    if (v !== null && Number.isFinite(Number(v))) sim.params[k] = Number(v);
  }
}
