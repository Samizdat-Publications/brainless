// The M2 look build: a living dish on the bench with Macro, Light box and Bench views.
// index.html?size=2048&cap=1000000&seed=1&preset=growth&warm=0&view=macro&lb=0
// Keys: 1 Bench, 2 Macro, L light box, space pause, wheel zoom, drag pan, O overlay layers.
// M3: preset=maze|tokyo add level props (render/level.ts); ov=rail,mold,mst,gabriel,rng,delaunay
// picks overlay layers (render/overlay.ts); results=0 hides the Tokyo results panel (ui/results.ts).
// Playwright drives it through window.__LOOK__ (tools/qa/shots.mjs).
// M4 app-shell hooks (additive, src/app uses them; the bare look build ignores them): LookOptions
// (query string override, load progress), api.simRate (sim seconds per real second with a
// fractional-step accumulator, capped at api.maxSpf), api.keysEnabled, api.syncFood(),
// api.onFrame, api.setRenderScale(), api.presetName / api.level, and api.dispose() for mode switches.
import * as THREE from 'three/webgpu';
import { createGpu, type GpuContext } from '../core/gpu/device.ts';
import { TimestampProfiler } from '../core/gpu/timestamps.ts';
import { PhysarumSim } from '../sim/physarum/sim.ts';
import { PhysarumRun } from '../sim/physarum/run.ts';
import { ConsolidateClient, DyeFlowClient, type ConsolidateReply } from '../sim/physarum/consolidate-client.ts';
import { PARAM_INDEX, type ParamKey } from '../sim/physarum/params.ts';
import { GelField } from './gelfield.ts';
import { World, type ViewName } from './world.ts';
import { PRESETS, highwaysPreset, presetFromMap, type Preset, type LevelId } from './presets.ts';
import { mapForRegion } from '../maplab/regions.ts';

/** Map Lab: the region (URL-encoded RegionSpec JSON or a curated id) as a dish. */
async function maplabPreset(region: string | null): Promise<Preset> {
  return presetFromMap(await mapForRegion(region ?? 'ohio'));
}
import { panTest, zoomTest, staticTest, type FlickerHooks } from './flicker.ts';
import { buildLevel } from './level.ts';
import { FruitingLayer } from './fruiting.ts';
import { fruitingPoints } from '../sim/physarum/sporulation.ts';
import type { FoodKind } from './food.ts';
import { NetworkOverlay, OVERLAY_COLORS, type LayerStyle } from './overlay.ts';
import { AnalysisClient } from '../analysis/client.ts';
import { scoreNetwork, type NetworkScore } from '../analysis/metrics.ts';
import { mstGraph, gabrielGraph, rngGraph, delaunayGraph } from '../analysis/proximity.ts';
import type { Graph } from '../analysis/graph.ts';
import { TOKYO } from '../data/tokyo.ts';
import type { ResultsPanel } from '../ui/results.ts';
import { MicroscopeController } from './microscope-control.ts';
import { COMPILE_WATCHDOG_MS, compileFraction, frameOrTimeout, installAsyncPipelines, retainPipelines, SYNC_PIPELINES, type PipelineWarmth } from './async-pipelines.ts';

export type OverlayName = 'rail' | 'mold' | 'mst' | 'gabriel' | 'rng' | 'delaunay';
const OVERLAY_NAMES: OverlayName[] = ['rail', 'mold', 'mst', 'gabriel', 'rng', 'delaunay'];
const OVERLAY_STYLE: Record<OverlayName, LayerStyle> = {
  // Ink-blue rail with a pale casing so it reads on the dark agar (and plainly on the light box).
  rail: { color: OVERLAY_COLORS.ink, width: 2.6, alpha: 0.95, casing: 2.2, casingAlpha: 0.55 },
  // The extracted mold network: thin paper-white line over the gel.
  mold: { color: OVERLAY_COLORS.paper, width: 1.6, alpha: 0.85 },
  mst: { color: OVERLAY_COLORS.accent, width: 2.0, alpha: 0.9 },
  gabriel: { color: OVERLAY_COLORS.accent, width: 1.6, alpha: 0.8 },
  rng: { color: OVERLAY_COLORS.accent, width: 2.0, alpha: 0.9 },
  delaunay: { color: OVERLAY_COLORS.accent, width: 1.2, alpha: 0.7 },
};
const OVERLAY_STYLE_DEFAULT: Record<OverlayName, LayerStyle> = Object.fromEntries(Object.entries(OVERLAY_STYLE).map(([k, v]) => [k, { ...v }])) as Record<OverlayName, LayerStyle>;
/**
 * M8 colorblind-safe overlays: Okabe and Ito hues that stay apart under protanopia, deuteranopia and
 * tritanopia, none of them near the gel's yellow-orange, every line a little wider, and an ink casing
 * under the pale ones so they hold on the light box too.
 */
const OVERLAY_STYLE_CB: Record<OverlayName, LayerStyle> = {
  rail: { color: 0x0072b2, width: 3.2, alpha: 1, casing: 2.4, casingAlpha: 0.75 },
  mold: { color: 0xffffff, width: 2.2, alpha: 0.95, casing: 1.6, casingAlpha: 0.6, casingColor: OVERLAY_COLORS.ink },
  mst: { color: 0x56b4e9, width: 2.8, alpha: 1, casing: 1.6, casingAlpha: 0.6, casingColor: OVERLAY_COLORS.ink },
  gabriel: { color: 0xcc79a7, width: 2.4, alpha: 0.95, casing: 1.4, casingAlpha: 0.55, casingColor: OVERLAY_COLORS.ink },
  rng: { color: 0xf3eedf, width: 2.6, alpha: 0.95, casing: 1.6, casingAlpha: 0.6, casingColor: OVERLAY_COLORS.ink },
  delaunay: { color: 0xb8c2c8, width: 1.8, alpha: 0.85 },
};

/** Latest live extraction: the mold's graph and its score against every food point. */
export interface LiveNetwork { graph: Graph; score: NetworkScore; ms: number; step: number; grid: number }

export interface LookApi {
  ready: boolean;
  error?: string;
  /** The core-owned device (core/save captures and restores the Blob's buffers on it). */
  device: GPUDevice;
  /** Resolves when the device is lost (reason 'destroyed' after dispose()). */
  deviceLost: Promise<GPUDeviceLostInfo>;
  sim: PhysarumSim;
  gel: GelField;
  world: World;
  paused: boolean;
  spf: number;
  /**
   * Runs n sim steps in watchdog-safe chunks (no rendering), then resets the gel history. `chunk` caps the
   * steps between colony updates (default 100; the lab levels pass about the harness's GPU chunk), and
   * `onUpdate` runs after every colony update (the lab levels record the detector meta there).
   */
  runSteps(n: number, opts?: { keepHistory?: boolean; chunk?: number; onUpdate?: () => void }): Promise<void>;
  /** Renders n frames of `dt` real seconds each (sim stepping only if not paused), awaiting the GPU. */
  frames(n: number, dt?: number): Promise<void>;
  setView(v: ViewName, snap?: boolean): void;
  setLightBox(on: boolean, snap?: boolean): void;
  setZoom(z: number, panX?: number, panY?: number, snap?: boolean): void;
  setGrain(on: boolean): void;
  /** GPU timing summary over n frames (whole-frame span and per pass), sim running at spf. */
  perf(n: number): Promise<Record<string, number>>;
  errors(): string[];
  /** Flicker metric (render/flicker.ts): pan, zoom and static tests in flicker mode. */
  flicker(opts?: { zoom?: number; px?: number; py?: number; frames?: number; emaTau?: number }): Promise<unknown>;
  overlay: NetworkOverlay;
  /** Turns an overlay layer on or off (built on first use). */
  setOverlay(name: OverlayName, on: boolean): void;
  /** M8: swaps every overlay to the colorblind-safe palette or back. */
  setOverlayPalette(p: 'default' | 'colorblind'): void;
  /** Reads back the gel at about 512 squared, extracts the mold network and scores it (also runs about once a second while the mold layer or results panel is on). */
  analyzeNow(): Promise<LiveNetwork | null>;
  live: LiveNetwork | null;
  results: ResultsPanel | null;
  /** The readback the extraction sees: gel coverage at about 512 squared (for QA). */
  gelGrid(): Promise<{ grid: Float32Array; w: number }>;
  /** Level presets: the harness scenario run behind the dish, and its consolidation worker. */
  run: PhysarumRun | null;
  consolidation: ConsolidateClient | null;
  /** Sporulation fruiting bodies (render/fruiting.ts): grow(points), clear(). */
  fruiting: FruitingLayer;
  /** Dev: plants up to n fruiting bodies where a sporulation would (fruitingPoints: network junctions first). Query flag fruit=N does this after warm-up. */
  devFruit(n: number): Promise<number>;
  /** Dye tracer (M5 task 9): drops food colouring at p (dish units, radius r) and starts its flow field. */
  dropDye(x: number, y: number, r: number): void;
  /** The dye flow worker (last flow: source, sinks, tubes). */
  dyeFlow: DyeFlowClient;
  /** M7 microscope view (render/microscope-control.ts): enter(x, y) on a tube, exit(), state. */
  microscope: MicroscopeController;
}

export interface LookOptions {
  /** Query string to configure from instead of location.search (the app shell builds one per mode). */
  query?: string | URLSearchParams;
  /** Load progress: a stage key and the overall fraction 0..1 (GPU init, sim, scene, assets, warm-up). */
  onProgress?: (stage: LookStage, frac: number) => void;
  /**
   * The view the compile stage ends on and leaves the camera in (the app passes 'bench', where its
   * camera starts before easing into the dish). The other view compiles first; the last pass reports
   * the 'shaders' stage, while the loading card lets the dish show through.
   */
  settleView?: ViewName;
}
export type LookStage = 'gpu' | 'sim' | 'scene' | 'assets' | 'warm' | 'compile' | 'shaders' | 'ready';

/** App-shell hooks on the look API (M4). */
export interface LookShellApi {
  presetName: string;
  level: LevelId | null;
  /** Sim seconds per real second; null = the fixed api.spf steps per frame (QA default). */
  simRate: number | null;
  /** Step cap per frame when simRate is set (the achieved rate is measured from the sim clock). */
  maxSpf: number;
  /** Frames run with simRate set, and how many of them the cap clipped (the shell adapts maxSpf from these). */
  capStats: { frames: number; clipped: number };
  /**
   * Measured GPU milliseconds per sim step (timestamp queries round the frame's step block, smoothed), or 0
   * where timestamps are unavailable. While it is known, budgetSpf is the per-frame sim budget (PLAN 2.4)
   * over that cost: the frame never runs more steps than that, and the shell's frame-rate controller stands down.
   */
  stepCostMs: number;
  budgetSpf: number;
  /** The look's own key bindings (1, 2, L, space, O). The app turns them off while menus are open. */
  keysEnabled: boolean;
  /** M8 settings: minimum ms between drawn frames (0 = uncapped). */
  minFrameMs: number;
  /** M8 quality benchmark: while true the rAF loop draws nothing (the benchmark calls frames()). */
  holdLoop: boolean;
  /** M8: render pipelines created and still compiling (async pipelines, QA). */
  pipelines: PipelineWarmth;
  /** Push the CPU food list (oats drawn) to the renderer now, e.g. right after sim.addFood while paused. */
  syncFood(): void;
  /** Rebuilds the proximity layers (MST, Gabriel, RNG, Delaunay) that exist, after food changes. */
  refreshProximity(): void;
  /** Called after every rendered frame with the real dt (seconds). */
  onFrame: ((dt: number) => void) | null;
  /**
   * Called right after each frame that was actually drawn, in the same task as the render, so the WebGPU
   * canvas is still readable (the time-lapse recorder snapshots it here). Frames skipped while a level
   * steps in harness order do not call it.
   */
  readonly renderListeners: Set<() => void>;
  /** runSteps calls in flight (0 when nothing is stepping the sim from outside the frame loop). */
  stepsInFlight(): number;
  /** Level flow (M4): hears every consolidation reply (with its detector-style measure). */
  readonly consolidationListeners: Set<(r: ConsolidateReply) => void>;
  /**
   * Level flow (M4): the frame loop renders but does not step; the level drives the sim with runSteps
   * (harness order: events, steps, colony update, consolidation awaited), so a level judged at any clock
   * speed sees exactly the run its detector was tuned on.
   */
  externalStepping: boolean;
  /**
   * Replaces the sim's thickness export for drawn frames (The Blob's time-lapse writes recorded keyframes
   * into sim.thickness here); null = the normal export.
   */
  exportOverride: ((enc: GPUCommandEncoder) => void) | null;
  /** Real seconds between drawn frames (0 = every frame); a long GPU job raises it to keep the queue free. */
  minDrawInterval: number;
  /** Sim food ids drawn as tablets or salt instead of oats (the tray marks the food it places). */
  readonly foodKinds: Map<number, FoodKind>;
  /** Named places for city labels (Tokyo towns, a country's urban areas), dish units. */
  places: { name: string; x: number; y: number }[];
  /** Drawing-buffer scale against the CSS size times devicePixelRatio (quality tier). */
  setRenderScale(s: number): void;
  /** Stops the loop, removes listeners, frees GPU resources and workers. The canvas can host a new look. */
  dispose(): void;
}

declare global { interface Window { __LOOK__?: LookApi & LookShellApi } }

/** Sim steps between dye flow refreshes while dye is present (150 steps = 5 sim minutes). */
const DYE_FLOW_EVERY = 150;
/** The dye flows along the network the player sees (the gel coverage, the live extraction's thresholds). */
const DYE_EXTRACT = { threshold: 0.3, thresholdLow: 0.15 };

function wrapTexture(tex: GPUTexture, mips: number): THREE.ExternalTexture {
  const ext = new THREE.ExternalTexture(tex);
  ext.type = THREE.HalfFloatType;
  ext.format = THREE.RGBAFormat;
  ext.minFilter = mips > 1 ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  ext.magFilter = THREE.LinearFilter;
  ext.generateMipmaps = false;
  ext.colorSpace = THREE.NoColorSpace;
  (ext as unknown as { image: unknown }).image = { width: tex.width, height: tex.height };
  ext.needsUpdate = true;
  return ext;
}

/**
 * The device and renderer kept across dishes (M8 release blocker). Every dish used to create its own
 * GPUDevice and WebGPURenderer and destroy both on dispose, so each mode entry started with an empty
 * pipeline cache and recompiled every shader (7 to 8 s for the slowest pipeline on this PC, behind
 * "Preparing the shaders"). Now the first dish creates them and later dishes on the same canvas reuse
 * them, with retainPipelines() keeping every compiled pipeline. A real device loss drops the pair so the
 * next dish starts clean. ?sharedgpu=0 restores the old one-device-per-dish path (QA comparison).
 */
let shared: { canvas: HTMLCanvasElement; gpu: GpuContext; renderer: THREE.WebGPURenderer | null; warmth: PipelineWarmth | null; lost: boolean } | null = null;

export async function startLook(canvas: HTMLCanvasElement, statusEl: HTMLElement | null, opts: LookOptions = {}): Promise<LookApi & LookShellApi> {
  const q = new URLSearchParams(opts.query ?? location.search);
  const num = (k: string, d: number) => (q.has(k) ? Number(q.get(k)) : d);
  const progress = opts.onProgress ?? (() => {});
  progress('gpu', 0.02);
  const keep = q.get('sharedgpu') !== '0';
  const reuse = keep && shared && shared.canvas === canvas && !shared.lost ? shared : null;
  const gpu = reuse?.gpu ?? await createGpu();
  const device = gpu.device;
  const slot = keep ? (reuse ?? { canvas, gpu, renderer: null, warmth: null, lost: false }) : null;
  if (slot && !reuse) {
    shared = slot;
    void gpu.lost.then((info) => { slot.lost = true; if (info.reason !== 'destroyed') console.warn('GPU device lost; the next dish creates a new one'); if (shared === slot) shared = null; });
  }
  progress('sim', 0.15);
  const presetName = (q.get('preset') ?? 'growth') as keyof typeof PRESETS;
  const preset: Preset = (presetName as string) === 'highways' ? await highwaysPreset(q.get('country'))
    : (presetName as string) === 'maplab' ? await maplabPreset(q.get('region'))
    : (PRESETS[presetName] ?? PRESETS.growth);
  const seed = num('seed', 1);
  // Level presets build the harness scenario's dish (run.ts); size and cap from the URL override it.
  const run = preset.scenario
    ? new PhysarumRun(device, { ...preset.scenario, ...(q.has('size') ? { fieldSize: num('size', 1024) } : {}), ...(q.has('cap') ? { capacity: num('cap', 1_000_000) } : {}) }, seed)
    : null;
  const size = run ? run.sim.size : num('size', preset.fieldSize ?? 2048);
  const sim = run ? run.sim : new PhysarumSim(device, { size, capacity: num('cap', preset.capacity ?? 1_000_000), seed, humidity: preset.humidity ?? 0.85 });
  if (!run) for (const [k, v] of Object.entries(preset.params ?? {})) sim.params[0]![k as ParamKey] = v;
  for (const [k, v] of q.entries()) if (k.startsWith('p.') && k.slice(2) in PARAM_INDEX) sim.params[0]![k.slice(2) as ParamKey] = Number(v);
  sim.writeParams();
  if (!run) sim.seedInoculum(preset.inoculum.map((i) => ({ ...i, agents: Math.round(i.agents * (size / 1024) ** 2) })));
  // Hidden food (the maze's agar blocks) feeds the sim but is drawn by the level props, not as oats.
  const hiddenFood = new Set<number>();
  const isHidden = (id: number): boolean => !!preset.hideFood || hiddenFood.has(id);
  if (!run) {
    for (const f of preset.food) { const id = sim.addFood(f.x, f.y, f.r, f.P, f.C); if ('hidden' in f && f.hidden) hiddenFood.add(id); }
    for (const p of preset.paint ?? []) sim.paint(p);
  }
  const consolidation = run?.consolidator ? new ConsolidateClient(run.consolidateOptions(), seed, run.params as Record<string, unknown>, preset.measure ?? null) : null;
  const labelEvery = run ? run.labelEverySteps : 300;

  progress('scene', 0.3);
  const gel = new GelField(device, sim.thickness);
  // Tuning overrides: g.<gel field param>=v, f.<floor uniform>=v, x.<post uniform>=v.
  for (const [k, v] of q.entries()) if (k.startsWith('g.') && k.slice(2) in gel.params) (gel.params as unknown as Record<string, number>)[k.slice(2)] = Number(v);
  const w = num('w', Math.round(canvas.clientWidth * devicePixelRatio) || 1920);
  const h = num('h', Math.round(canvas.clientHeight * devicePixelRatio) || 1080);
  canvas.width = w; canvas.height = h;
  // Dye tracer render texture (half-res, R = dye; written by sim.dye.encodeExport only while dye is present).
  const dyeTex = device.createTexture({ label: 'dye', size: [size / 2, size / 2], format: 'rgba16float', usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING });
  const dyeFlow = new DyeFlowClient();
  const world = new World({ canvas, device, width: w, height: h, gelTex: wrapTexture(gel.texture, gel.mipCount), fieldSize: size, dyeTex: wrapTexture(dyeTex, 1), renderer: slot?.renderer ?? undefined });
  await world.init();
  // M8 S1: pipelines compile off the main thread (the first frame used to freeze the page for seconds).
  // Installed once per renderer; a reused renderer keeps its compiled pipelines (retainPipelines).
  let warmth: PipelineWarmth;
  if (slot?.warmth) warmth = slot.warmth;
  else {
    warmth = q.get('asyncpipe') === '0' ? SYNC_PIPELINES : installAsyncPipelines(world.renderer);
    if (slot) { retainPipelines(world.renderer); slot.renderer = world.renderer; slot.warmth = warmth; }
  }
  (window as unknown as { __PIPES__?: PipelineWarmth }).__PIPES__ = warmth; // QA (tools/qa/reload.mjs)
  progress('assets', 0.45);
  await world.bench.ready.catch((e: unknown) => console.warn('bench props failed to load', e));
  progress('warm', 0.55);
  for (const [k, v] of q.entries()) {
    const fu = world.floor.uniforms as unknown as Record<string, { value: unknown }>;
    const pu = world.post.uniforms as unknown as Record<string, { value: unknown }>;
    if (k.startsWith('f.') && fu[k.slice(2)]) fu[k.slice(2)]!.value = Number(v);
    if (k.startsWith('x.') && pu[k.slice(2)]) pu[k.slice(2)]!.value = Number(v);
  }

  /** Food drawn as something other than an oat (tablets from the tray), by sim food id. */
  const foodKinds = new Map<number, FoodKind>();
  const fieldFood = () => sim.food.filter((f) => !isHidden(f.id)).map((f) => ({ id: f.id, kind: foodKinds.get(f.id) ?? ('oat' as const), ratio: f.P0 / Math.max(1e-6, f.P0 + f.C0), x: f.x / size, y: f.y / size, radius: (f.r / size) * (preset.oatScale ?? 1), remaining: (f.P + f.C) / Math.max(1e-6, f.P0 + f.C0) }));
  const syncCpu = () => {
    world.food.sync(fieldFood());
    // Sporulation (D10): plant fruiting bodies at the junctions the sim found when a colony sporulated.
    for (const s of sim.takeSporulations()) fruiting.grow(s.points);
    const c = sim.tracker.colonies[0];
    if (c) {
      const lw = size / 8;
      world.floor.uniforms.oscCenter.value.set((c.cx + 0.5) / lw, (c.cy + 0.5) / lw);
      world.floor.uniforms.oscPhase.value = c.oscPhase;
    }
  };

  // Level props, overlay and results (M3).
  if (preset.level) {
    const lv = buildLevel(preset.level, preset.maskPolygons);
    world.scene.add(lv.group);
    if (lv.mask) world.floor.uniforms.levelMask.value = lv.mask;
    world.floor.uniforms.lightPool.value = num('f.lightPool', lv.lightPool);
  }
  const overlay = new NetworkOverlay();
  world.scene.add(overlay.group);
  // Map Lab geography (M8): the region's outline crisp and its coasts and lake shores faint, laid on the
  // agar under the gel so the region reads as a map and the mold grows over it.
  if (preset.geoLines) {
    overlay.setLayer('geo-shores', preset.geoLines.shores, { color: OVERLAY_COLORS.paper, width: 1.1, alpha: 0.26, lift: 0.0004 });
    overlay.setLayer('geo-outline', preset.geoLines.outline, { color: OVERLAY_COLORS.paper, width: 1.8, alpha: 0.62, lift: 0.0005 });
  }
  const fruiting = new FruitingLayer({ seed });
  world.scene.add(fruiting.group);
  const foodPoints = () => sim.food.map((f) => ({ x: f.x / size, y: f.y / size, r: f.r / size }));
  const proximity: Record<string, (p: { x: number; y: number }[]) => Graph> = { mst: mstGraph, gabriel: gabrielGraph, rng: rngGraph, delaunay: delaunayGraph };
  // Proximity graphs over the towns (visible food; the maze blocks are not towns).
  const towns = () => sim.food.filter((f) => !isHidden(f.id)).map((f) => ({ x: f.x / size, y: f.y / size }));
  let analysis: AnalysisClient | null = null;
  let analysisClock = 0;
  let analysisBusy = false;
  let results: ResultsPanel | null = null;
  if (preset.level === 'tokyo' && q.get('results') !== '0') {
    const { ResultsPanel: Panel } = await import('../ui/results.ts');
    results = new Panel(document.body, TOKYO.citation);
    await document.fonts.ready;
  }
  const f16 = (h: number): number => {
    const e = (h >> 10) & 31; const m = h & 1023; const sgn = h & 32768 ? -1 : 1;
    if (e === 0) return sgn * m * 2 ** -24;
    if (e === 31) return m ? NaN : sgn * Infinity;
    return sgn * (1 + m / 1024) * 2 ** (e - 15);
  };
  /** Gel coverage (R) at the mip nearest 512 squared, row 0 = dish y 0. */
  const readGel = async (): Promise<{ grid: Float32Array; w: number }> => {
    let level = 0;
    while ((size >> level) > 512 && level < gel.mipCount - 1) level++;
    const w = Math.max(1, size >> level);
    const bpr = Math.ceil((w * 8) / 256) * 256;
    const buf = device.createBuffer({ size: bpr * w, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const enc = device.createCommandEncoder();
    enc.copyTextureToBuffer({ texture: gel.texture, mipLevel: level }, { buffer: buf, bytesPerRow: bpr }, [w, w, 1]);
    device.queue.submit([enc.finish()]);
    await buf.mapAsync(GPUMapMode.READ);
    const u16 = new Uint16Array(buf.getMappedRange());
    const grid = new Float32Array(w * w);
    const stride = bpr / 2;
    for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) grid[y * w + x] = f16(u16[y * stride + x * 4]!);
    buf.unmap(); buf.destroy();
    return { grid, w };
  };
  /** Level presets: the latest consolidation's detector-style extraction and score become the live network. */
  const onConsolidation = (r: ConsolidateReply): void => {
    for (const cb of api.consolidationListeners) cb(r);
    const m = r.measure;
    if (!m) return;
    if (m.kind === 'd2') { if (overlay.has('mold')) overlay.setLayer('mold', m.graph, OVERLAY_STYLE.mold); return; }
    api.live = { graph: m.graph, score: m.score, ms: m.ms, step: r.readStep, grid: m.w };
    if (overlay.has('mold')) overlay.setLayer('mold', m.graph, OVERLAY_STYLE.mold);
    // Towns reached = towns on the network's largest component (what D3 requires), not any tube.
    results?.update({ ...m.score, foodPresent: m.reached });
  };
  if (consolidation) consolidation.onResult = onConsolidation;
  const analyzeNow = async (): Promise<LiveNetwork | null> => {
    if (consolidation && preset.measure && preset.measure !== 'd2') {
      // The panel reads the same extraction the detector does, refreshed by every consolidation.
      await consolidation.settle();
      return api.live;
    }
    analysis ??= new AnalysisClient();
    analysisBusy = true;
    try {
      const step = sim.stepIndex;
      const { grid, w } = await readGel();
      const foods = foodPoints();
      const res = await analysis.analyze({ grid, w, h: w, foods, params: { threshold: 0.3, thresholdLow: 0.15 } }, { transfer: true });
      // Score against EVERY food point (towns not yet reached count against the run).
      const score = scoreNetwork(res.graph, foods.map((f) => ({ x: f.x, y: f.y })));
      api.live = { graph: res.graph, score, ms: res.ms, step, grid: w };
      if (overlay.has('mold')) overlay.setLayer('mold', res.graph, OVERLAY_STYLE.mold);
      results?.update(score);
      return api.live;
    } catch (e) {
      console.warn('analysis failed', e);
      return null;
    } finally {
      analysisBusy = false;
    }
  };
  /** Dev shot for the fruiting bodies: the placement of a real sporulation (junctions, then nodes, midpoints, thick cells). */
  const devFruit = async (n: number): Promise<number> => {
    let rnd = (seed * 2654435761) >>> 0;
    const rand = () => { rnd = (Math.imul(rnd ^ (rnd >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0; return rnd / 4294967296; };
    // The placement a real sporulation uses (sim update: fruitingPoints on the N/4 thickness, junctions first).
    const th = await sim.readThickness(4, true);
    const pts = fruitingPoints(th.grid, th.w, () => true, n);
    if (pts.length < n) {
      const { grid, w } = await readGel();
      for (let i = 0; i < grid.length; i++) if (grid[i]! > 0.4) pts.push({ x: ((i % w) + 0.5) / w, y: (Math.floor(i / w) + 0.5) / w });
    }
    const pick: { x: number; y: number }[] = [];
    while (pick.length < n && pts.length > 0) pick.push(...pts.splice(Math.floor(rand() * pts.length), 1));
    fruiting.grow(pick);
    await fruiting.ready;
    return pick.length;
  };
  const setOverlay = (name: OverlayName, on: boolean): void => {
    if (!overlay.has(name) && on) {
      const g: Graph | null = name === 'rail' ? (preset.level === 'tokyo' ? TOKYO.rail.graph : preset.realGraph ?? null)
        : name === 'mold' ? (api.live?.graph ?? null)
        : proximity[name]!(towns());
      overlay.setLayer(name, g, OVERLAY_STYLE[name]);
    }
    overlay.setVisible(name, on);
    if (name === 'mold' && on && !api.live) void analyzeNow();
  };

  let renderScale = 1;
  const listeners: [EventTarget, string, EventListener][] = [];
  const listen = <E extends Event>(t: EventTarget, type: string, fn: (e: E) => void, o?: AddEventListenerOptions): void => {
    t.addEventListener(type, fn as EventListener, o);
    listeners.push([t, type, fn as EventListener]);
  };
  let disposed = false;
  let stepDebt = 0;
  let warmTarget = 0; let warmStart = 0;
  const api: LookApi & LookShellApi = {
    presetName: presetName in PRESETS ? presetName : 'growth', level: preset.level ?? null,
    simRate: null, maxSpf: 160, capStats: { frames: 0, clipped: 0 }, stepCostMs: 0, budgetSpf: 0, keysEnabled: true, minFrameMs: 0, holdLoop: false, pipelines: SYNC_PIPELINES, syncFood: () => syncCpu(), onFrame: null,
    consolidationListeners: new Set(), externalStepping: false, exportOverride: null, minDrawInterval: 0, foodKinds, renderListeners: new Set(), stepsInFlight: () => stepping,
    places: preset.level === 'tokyo' ? TOKYO.nodes.map((n) => ({ name: n.name, x: n.x, y: n.y })) : (preset.places ?? []),
    refreshProximity() {
      for (const n of ['mst', 'gabriel', 'rng', 'delaunay'] as const) if (overlay.has(n)) overlay.setLayer(n, proximity[n]!(towns()), OVERLAY_STYLE[n]);
    },
    setRenderScale(s) { renderScale = Math.max(0.25, Math.min(2, s)); resize(); },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const [t, type, fn] of listeners) t.removeEventListener(type, fn);
      consolidation?.dispose();
      stepProf.destroy();
      dyeFlow.dispose();
      analysis?.dispose();
      results?.root.remove();
      overlay.group.removeFromParent();
      fruiting.dispose();
      microscope.dispose();
      // A shared device and renderer stay for the next dish (only this dish's scene and buffers go);
      // the old path (?sharedgpu=0) destroys both.
      const keepGpu = !!slot && shared === slot;
      if (keepGpu) world.disposeScene();
      void device.queue.onSubmittedWorkDone().then(() => {
        if (!keepGpu) world.renderer.dispose();
        gel.destroy();
        dyeTex.destroy();
        if (run) run.destroy(); else sim.destroy();
        if (!keepGpu) device.destroy();
      });
      if (window.__LOOK__ === api) delete window.__LOOK__;
    },
    device, deviceLost: gpu.lost,
    ready: false, sim, gel, world, paused: q.get('pause') === '1', spf: num('spf', preset.spf ?? 4),
    async runSteps(n, ro = {}) {
      // Harness order (scenario.ts step and update): events on their exact tick, sim.update, then a
      // consolidation when due (awaited), then setH events.
      await consolidation?.settle();
      stepping++;
      try {
        const target = sim.stepIndex + n;
        let shown = sim.stepIndex;
        while (sim.stepIndex < target) {
          run?.applyDueGpuEvents();
          // With a chunk, updates land on its multiples.
          const chunk = ro.chunk ? Math.max(1, Math.round(ro.chunk)) : 0;
          let k = Math.min(chunk ? chunk - (sim.stepIndex % chunk) : 100, target - sim.stepIndex);
          if (run) k = Math.min(k, run.stepsToNextEvent());
          // Stop at the next consolidation (0 while none can run yet, e.g. before the maze has food: no clamp then).
          if (consolidation) { const u = consolidation.stepsUntilDue(sim); if (u > 0) k = Math.min(k, u); }
          k = Math.max(1, k);
          const enc = device.createCommandEncoder();
          sim.encodeSteps(enc, k);
          device.queue.submit([enc.finish()]);
          await device.queue.onSubmittedWorkDone();
          await sim.update({ labelEverySteps: labelEvery });
          if (consolidation?.due(sim)) await consolidation.start(sim);
          run?.applyDueCpuEvents();
          ro.onUpdate?.();
          if (statusEl && sim.stepIndex - shown >= 500) { shown = sim.stepIndex; statusEl.textContent = `growing: step ${sim.stepIndex}`; }
          if (warmTarget > warmStart) progress('warm', 0.55 + 0.27 * Math.min(1, (sim.stepIndex - warmStart) / (warmTarget - warmStart)));
        }
      } finally { stepping--; }
      if (!ro.keepHistory) gel.resetHistory();
      syncCpu();
      if (statusEl) statusEl.textContent = '';
    },
    async frames(n, dt = 1 / 60) {
      for (let i = 0; i < n; i++) {
        frame(dt);
        await device.queue.onSubmittedWorkDone();
      }
    },
    setView(v, snap = false) { world.setView(v); if (snap) world.snapCamera(); },
    setLightBox(on, snap = false) { world.setLightBox(on); if (snap) world.snapCamera(); },
    setZoom(z, px, py, snap = false) { world.zoom = z; if (px !== undefined) world.pan.set(px, py ?? 0); if (snap) world.snapCamera(); },
    setGrain(on) { world.post.uniforms.grain.value = on ? 0.025 : 0; },
    async perf(n) {
      const prof = new TimestampProfiler(device);
      const spans: number[] = []; const passes: Record<string, number[]> = {};
      prof.onSample((s) => { if (s.spanMs > 0) spans.push(s.spanMs); for (const [k, v] of Object.entries(s.ms)) (passes[k] ??= []).push(v); });
      const cpu: number[] = [];
      const consBefore = consolidation?.log.length ?? 0;
      const consStep0 = consolidation?.log.at(-1)?.readStep ?? -1;
      for (let i = 0; i < n; i++) {
        prof.beginFrame();
        const c0 = performance.now();
        frame(1 / 60, prof);
        cpu.push(performance.now() - c0);
        const enc2 = device.createCommandEncoder();
        const marker = enc2.beginComputePass({ timestampWrites: prof.writes('frameEnd') });
        marker.end();
        const after = prof.resolve(enc2);
        device.queue.submit([enc2.finish()]);
        after?.();
        await device.queue.onSubmittedWorkDone();
      }
      await new Promise((r) => setTimeout(r, 300));
      const pct = (a: number[], p: number) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))]! : 0; };
      const out: Record<string, number> = { frames: n, spanP50: pct(spans, 0.5), spanP95: pct(spans, 0.95), spanP99: pct(spans, 0.99), cpuFrameP95: pct(cpu, 0.95), cpuFrameMax: Math.max(0, ...cpu) };
      if (consolidation) {
        const done = consolidation.log.filter((r) => r.readStep > consStep0);
        out.consolidations = consolidation.log.length - consBefore;
        out.consolidationWallMsMax = Math.max(0, ...done.map((r) => r.wallMs));
        out.consolidationWorkerMsMax = Math.max(0, ...done.map((r) => r.stats.ms));
        out.steps = sim.stepIndex;
      }
      for (const [k, v] of Object.entries(passes)) out[`${k}P50`] = pct(v, 0.5);
      return out;
    },
    errors: () => gpu.errors.slice(),
    async flicker(o = {}) {
      const hooks: FlickerHooks = {
        world, canvas,
        render(stepSim) {
          const wasPaused = api.paused;
          api.paused = !stepSim;
          frame(1 / 60);
          api.paused = wasPaused;
        },
        idle: () => device.queue.onSubmittedWorkDone(),
        reset: () => gel.resetHistory(),
      };
      world.setView('macro');
      world.setLightBox(false);
      world.setFlickerMode(true);
      world.zoom = o.zoom ?? 3; world.pan.set(o.px ?? 0, o.py ?? 0);
      world.snapCamera();
      const n = o.frames ?? 16;
      for (let i = 0; i < 8; i++) { hooks.render(false); await hooks.idle(); }
      const pan = await panTest(hooks, n, 1);
      const zoom = await zoomTest(hooks, n, 1.03);
      // Frozen first: running tests leave colony updates in flight that move the pulse phase.
      const frozen = await staticTest(hooks, n, false);
      const staticOurs = await staticTest(hooks, n);
      // Static ceiling: the same with the temporal EMA off (raw field changes every frame).
      const tau = gel.params.tau;
      gel.params.tau = 1e-4;
      const staticNoEma = await staticTest(hooks, n);
      gel.params.tau = o.emaTau ?? tau;
      world.setFlickerMode(false);
      return { size: [canvas.width, canvas.height], zoom: world.zoom, pan, zoom_: zoom, static: { ours: staticOurs, noEma: staticNoEma, frozen } };
    },
    overlay, setOverlay, analyzeNow,
    setOverlayPalette(p) {
      const src = p === 'colorblind' ? OVERLAY_STYLE_CB : OVERLAY_STYLE_DEFAULT;
      for (const n of OVERLAY_NAMES) {
        const changed = JSON.stringify(OVERLAY_STYLE[n]) !== JSON.stringify(src[n]);
        OVERLAY_STYLE[n] = { ...src[n] };
        if (changed && overlay.has(n)) overlay.restyle(n, OVERLAY_STYLE[n]);
      }
    }, live: null, results, gelGrid: () => readGel(), run, consolidation, fruiting, devFruit,
    dyeFlow,
    microscope: null as unknown as MicroscopeController,
    dropDye(x, y, r) {
      sim.dropDye(x, y, r, gel.texture);
      void dyeFlow.refresh(sim, readGel, DYE_EXTRACT).catch((e: unknown) => { if (!disposed) console.warn('dye flow failed', e); });
    },
  };
  const microscope = new MicroscopeController({
    world, sim, device, gelTexture: gel.texture, dishMm: run?.dishMm ?? 90,
    isPaused: () => api.paused,
    readGel: () => readGel(),
    dyeField: () => (sim.dye?.active ? dyeFlow.field : null),
  });
  api.microscope = microscope;
  const ovQuery = q.get('ov') ?? (preset.level === 'tokyo' ? 'rail' : '');
  for (const name of ovQuery.split(',').filter(Boolean)) if ((OVERLAY_NAMES as string[]).includes(name)) setOverlay(name as OverlayName, true);

  let frameNo = 0;
  /** runSteps in flight, and real seconds since the last drawn frame while it is (see frame()). */
  let stepping = 0;
  let sinceDraw = 0;
  // Per-frame sim budget (PLAN 2.4, T8): the step block of each clock-driven frame is bracketed by two empty
  // timestamped passes; the second is named after the frame's step count, so each late-arriving sample
  // carries its own n. Cost per step is smoothed, and the step cap is the budget over that cost.
  const STEP_BUDGET_MS = 9;
  const stepProf = new TimestampProfiler(device, 4, 6);
  stepProf.onSample((smp) => {
    const key = Object.keys(smp.ms).find((k) => k.startsWith('n'));
    const n = key ? Number(key.slice(1)) : 0;
    if (!(n >= 2) || !(smp.spanMs > 0)) return;
    const c = smp.spanMs / n;
    api.stepCostMs = api.stepCostMs > 0 ? api.stepCostMs * 0.85 + c * 0.15 : c;
    api.budgetSpf = Math.max(4, Math.min(4096, Math.floor(STEP_BUDGET_MS / api.stepCostMs)));
  });
  const marker = (enc: GPUCommandEncoder, name: string): void => { const w = stepProf.writes(name); if (w) enc.beginComputePass({ label: 'step-marker', timestampWrites: w }).end(); };
  function frame(dt: number, prof?: TimestampProfiler): void {
    // While a level steps the sim in harness order, every colony update waits for the GPU queue, and a
    // full frame (export, gel, scene) on a 2048 field sits in that queue: the lab levels (2048, many
    // updates) stepped about 25 times slower than the harness. Draw at most 5 times a second then.
    sinceDraw += dt;
    if ((api.externalStepping && stepping > 0 && sinceDraw < 0.2) || sinceDraw < api.minDrawInterval) { frameNo++; api.onFrame?.(dt); return; }
    const drawDt = sinceDraw; sinceDraw = 0;
    // Level presets: scenario events land on their exact tick (the frame's steps stop short of them).
    if (!api.paused && !api.externalStepping) run?.applyDueGpuEvents();
    let want = api.spf;
    if (api.simRate !== null && !api.paused) {
      // Fractional steps carry over; anything over the cap is dropped (the HUD shows the achieved rate).
      const sps = sim.params[0]?.secondsPerStep ?? 2;
      const ask = stepDebt + (api.simRate * dt) / sps;
      const cap = api.budgetSpf > 0 ? Math.min(api.maxSpf, api.budgetSpf) : api.maxSpf;
      api.capStats.frames++;
      if (ask > cap) api.capStats.clipped++;
      stepDebt = Math.min(cap, ask);
      want = Math.floor(stepDebt);
      stepDebt -= want;
    }
    let steps = run ? Math.min(want, Math.max(1, run.stepsToNextEvent())) : want;
    if (api.externalStepping) steps = 0;
    const enc = device.createCommandEncoder();
    const measure = !prof && stepProf.enabled && api.simRate !== null && !api.paused && steps >= 2;
    if (measure) { stepProf.beginFrame(); marker(enc, 's0'); }
    if (!api.paused && steps > 0) sim.encodeSteps(enc, steps, prof);
    const afterSteps = measure ? (marker(enc, `n${steps}`), stepProf.resolve(enc)) : null;
    if (api.exportOverride) api.exportOverride(enc); else sim.encodeExport(enc, prof);
    const dye = sim.dye;
    if (dye && (dye.active || dye.exportDirty)) dye.encodeExport(enc, dyeTex);
    gel.encode(enc, drawDt, prof?.writes('gel'));
    device.queue.submit([enc.finish()]);
    afterSteps?.();
    if (!api.paused && !api.externalStepping && frameNo % 10 === 0) { void sim.update({ labelEverySteps: labelEvery }).then(() => { run?.applyDueCpuEvents(); syncCpu(); }).catch((e: unknown) => { if (!disposed) console.warn('colony update failed', e); }); }
    // Consolidation on the scenario's schedule, readbacks async and the solver in the worker, so no frame waits for it.
    if (!api.paused && !api.externalStepping && consolidation?.due(sim)) void consolidation.start(sim).catch((e: unknown) => { if (!disposed) console.warn('consolidation failed', e); });
    // Dye flow follows the network: recomputed every DYE_FLOW_EVERY sim steps while dye is present (worker, async).
    if (dye?.active && !dyeFlow.busy && sim.stepIndex - dyeFlow.lastStep >= DYE_FLOW_EVERY) void dyeFlow.refresh(sim, readGel, DYE_EXTRACT).catch((e: unknown) => { if (!disposed) console.warn('dye flow failed', e); });
    world.floor.uniforms.time.value += dt;
    if (!api.paused) world.floor.uniforms.oscPhase.value += dt * (2 * Math.PI / 6); // render pulse between labelings
    microscope.update(dt);
    world.update(dt);
    fruiting.setViewer(world.camera.position);
    fruiting.update(dt);
    overlay.update(canvas.width, canvas.height, world.view === 'macro' ? world.zoom : 1);
    // Live extraction about once a second while someone is looking at it.
    analysisClock += dt;
    if (analysisClock >= 1 && !analysisBusy && (!preset.measure || preset.measure === 'd2') && (overlay.isOn('mold') || results)) { analysisClock = 0; void analyzeNow(); }
    world.render();
    for (const cb of api.renderListeners) cb();
    frameNo++;
    api.onFrame?.(dt);
  }

  // Interaction (live mode).
  let dragging = false; let lx = 0; let ly = 0;
  listen(window, 'keydown', (e: KeyboardEvent) => {
    if (!api.keysEnabled || e.target instanceof HTMLInputElement) return;
    if (e.key === '1') world.setView('bench');
    else if (e.key === '2') world.setView('macro');
    else if (e.key === 'l' || e.key === 'L') world.setLightBox(world.lightBoxTarget < 0.5);
    else if (e.key === ' ') api.paused = !api.paused;
    else if (e.key === 'o' || e.key === 'O') {
      // Cycle: rail (when the level has one), mold, MST, Gabriel, RNG, Delaunay, none.
      const cycle = OVERLAY_NAMES.filter((n) => n !== 'rail' || preset.level === 'tokyo');
      const cur = cycle.findIndex((n) => overlay.isOn(n));
      for (const n of OVERLAY_NAMES) if (overlay.has(n)) overlay.setVisible(n, false);
      const next = cycle[cur + 1];
      if (next) setOverlay(next, true);
    }
  });
  listen(canvas, 'wheel', (e: WheelEvent) => { world.zoom = Math.min(12, Math.max(1, world.zoom * Math.exp(-e.deltaY * 0.0015))); e.preventDefault(); }, { passive: false });
  listen(canvas, 'pointerdown', (e: PointerEvent) => { dragging = true; lx = e.clientX; ly = e.clientY; });
  listen(window, 'pointerup', () => { dragging = false; });
  listen(window, 'pointermove', (e: PointerEvent) => {
    if (!dragging || world.view !== 'macro') return;
    const k = 1.1 / (world.zoom * canvas.clientHeight);
    world.pan.x = Math.max(-0.45, Math.min(0.45, world.pan.x - (e.clientX - lx) * k));
    world.pan.y = Math.max(-0.45, Math.min(0.45, world.pan.y - (e.clientY - ly) * k));
    lx = e.clientX; ly = e.clientY;
  });
  function resize(): void {
    if (q.has('w')) return;
    const nw = Math.max(1, Math.round(canvas.clientWidth * devicePixelRatio * renderScale)); const nh = Math.max(1, Math.round(canvas.clientHeight * devicePixelRatio * renderScale));
    if (nw === canvas.width && nh === canvas.height) return;
    canvas.width = nw; canvas.height = nh; world.resize(nw, nh);
  }
  listen(window, 'resize', resize);

  world.setView((q.get('view') as ViewName) ?? 'macro');
  world.setLightBox(q.get('lb') === '1');
  world.zoom = num('zoom', 1);
  world.pan.set(num('px', 0), num('py', 0));
  world.snapCamera();
  const warm = num('warm', preset.warm ?? 0);
  warmStart = sim.stepIndex; warmTarget = warmStart + warm;
  if (warm > 0) await api.runSteps(warm);
  warmTarget = 0;
  syncCpu();
  if (q.has('fruit')) await devFruit(num('fruit', 40));
  // M8 S1: draw frames (sim held) until every pipeline the first frames need has compiled, so the
  // loading screen covers the compile with real progress instead of a frozen "Ready". Only when a
  // loading screen is listening (the app); the bare look build used by the QA captures is unchanged.
  // S10: every wait here is a frame OR a timer (no frames come while the page is hidden), and a
  // wall-clock watchdog falls back to synchronous pipelines if the compiles overrun, so the load always ends.
  if (opts.onProgress) {
    const held = api.paused; api.paused = true;
    // Show the stage before the first compile starts (a cold shader cache can hold the GPU process for seconds).
    progress('compile', 0.82);
    for (let i = 0; i < 2; i++) await frameOrTimeout();
    // Both framings: the bench view sees the props, the macro view the dish close up (things culled in
    // one view compile in the other), then back to the requested view.
    const t0 = performance.now();
    const startView = world.view;
    let overran = false;
    const watchdogMs = num('cwd', COMPILE_WATCHDOG_MS); // ?cwd=ms forces the fallback early (qa:reload --watchdog)
    // Without a settle view (the bare look build) the order stays: the start view, then the other one.
    const lastView: ViewName = opts.settleView ?? (startView === 'bench' ? 'macro' : 'bench');
    const passes: ViewName[] = [lastView === 'bench' ? 'macro' : 'bench', lastView];
    for (const [pass, v] of passes.entries()) {
      const stage: LookStage = opts.settleView && pass === 1 ? 'shaders' : 'compile';
      world.setView(v); world.snapCamera();
      let calm = 0;
      for (;;) {
        frame(1 / 60);
        await frameOrTimeout();
        const elapsed = performance.now() - t0;
        progress(stage, 0.82 + 0.15 * compileFraction(warmth.created(), warmth.pending(), elapsed));
        calm = warmth.pending() === 0 ? calm + 1 : 0;
        if (calm >= 3) break;
        if (elapsed > watchdogMs) {
          warmth.fallbackToSync(`compile still running after ${Math.round(elapsed / 1000)} s with ${warmth.pending()} of ${warmth.created()} pipelines pending (${warmth.pendingLabels().join(', ')})`);
          overran = true;
          frame(1 / 60); // draws once with the forced pipelines, so the first visible frame is complete
          break;
        }
      }
      if (overran) break;
    }
    world.setView(opts.settleView ?? startView); world.snapCamera();
    api.paused = held;
  }
  api.pipelines = warmth;
  window.__LOOK__ = api;
  api.ready = true;
  if (statusEl) statusEl.textContent = '';
  progress('ready', 1);

  if (q.get('live') !== '0') {
    let last = performance.now();
    const loop = () => {
      if (disposed) return;
      const now = performance.now();
      // M8 settings: frame cap, and a hold for the quality benchmark (it drives frames itself).
      if (api.holdLoop || (api.minFrameMs > 0 && now - last < api.minFrameMs - 0.5)) { requestAnimationFrame(loop); return; }
      frame(Math.min(0.1, (now - last) / 1000));
      last = now;
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }
  return api;
}
