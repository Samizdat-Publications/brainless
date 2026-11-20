// BRAINLESS debug page (dev only): the live physarum sim with a Tweakpane panel
// generated from PARAM_DEFS, mouse tools, an overlay and GPU timing readouts.
// Tweakpane is loaded with a dynamic import here and nowhere else.
import { createGpu } from '../core/gpu/device.ts';
import { TimestampProfiler, type TimestampSample } from '../core/gpu/timestamps.ts';
import { PhysarumSim } from '../sim/physarum/sim.ts';
import { ColonyState } from '../sim/physarum/colonies/tracker.ts';
import { PARAM_DEFS, defaultParams, type ParamDef, type Params } from '../sim/physarum/params.ts';
import { Blitter } from './blit.ts';

// @tweakpane/core is not installed, so tweakpane's own typings do not resolve. This is the slice we use.
interface BindingLike { element: HTMLElement; on(ev: 'change', cb: () => void): BindingLike }
interface ButtonLike { on(ev: 'click', cb: () => void): ButtonLike }
interface FolderLike {
  addBinding(obj: object, key: string, opts?: Record<string, unknown>): BindingLike;
  addButton(opts: { title: string }): ButtonLike;
  addFolder(opts: { title: string; expanded?: boolean }): FolderLike;
}
interface PaneLike extends FolderLike { refresh(): void }

type Tool = 'food' | 'light' | 'salt' | 'water' | 'scalpel';
const TOOLS: Tool[] = ['food', 'light', 'salt', 'water', 'scalpel'];
const STATE_NAMES = new Map<number, string>(Object.entries(ColonyState).map(([k, v]) => [v as number, k.toLowerCase()]));

interface UiState {
  view: string;
  scaleExp: number;
  log: boolean;
  paused: boolean;
  spf: number;
  tool: Tool;
  brush: number;
  fieldSize: number;
  capacity: number;
  overlay: boolean;
}

function el<T extends HTMLElement>(id: string): T {
  const e = document.getElementById(id);
  if (!e) throw new Error(`missing #${id}`);
  return e as T;
}

function niceStep(d: ParamDef): number {
  if (d.step) return d.step;
  const span = d.max - d.min;
  return Math.pow(10, Math.floor(Math.log10(span / 200)));
}

async function main(): Promise<void> {
  const hud = el<HTMLDivElement>('hud');
  const gpuCanvas = el<HTMLCanvasElement>('gpu');
  const ovCanvas = el<HTMLCanvasElement>('ov');
  const ov = ovCanvas.getContext('2d');
  if (!ov) throw new Error('2d context unavailable');

  const gpu = await createGpu();
  const device = gpu.device;
  const blit = new Blitter(device, gpuCanvas);
  const prof = new TimestampProfiler(device);
  let lastSample: TimestampSample | null = null;
  prof.onSample((s) => { lastSample = s; });

  const P: Record<string, number> = { ...defaultParams() };
  const ui: UiState = { view: 'thickness', scaleExp: 0, log: false, paused: false, spf: 8, tool: 'food', brush: 0.02, fieldSize: 1024, capacity: 1_000_000, overlay: true };
  let seed = 1;
  let sim: PhysarumSim;
  let resetting = false;
  let updating: Promise<void> = Promise.resolve();

  function startup(): void {
    sim = new PhysarumSim(device, { size: ui.fieldSize, capacity: ui.capacity, seed, humidity: 0.8, params: P as Partial<Params> });
    Object.assign(sim.params[0]!, P);
    sim.writeParams();
    sim.seedInoculum([{ x: 0.5, y: 0.5, radius: 0.03, agents: 40000 }]);
    const oats = 5;
    for (let i = 0; i < oats; i++) {
      const a = (i / oats) * Math.PI * 2 + 0.3;
      sim.addFood(0.5 + 0.3 * Math.cos(a), 0.5 + 0.3 * Math.sin(a), 0.012, 60, 30);
    }
    rate.steps = 0; rate.t = performance.now(); rate.perSec = 0; rate.base = sim.stepIndex;
  }
  const rate = { steps: 0, t: performance.now(), perSec: 0, base: 0 };
  startup();

  function pushParams(): void {
    Object.assign(sim.params[0]!, P);
    sim.writeParams();
  }

  // ---------- panel ----------
  const { Pane } = await import('tweakpane');
  const pane = new (Pane as unknown as new (o: { title: string; container: HTMLElement }) => PaneLike)({ title: 'BRAINLESS debug', container: el('tp') });
  const viewOptions = (): Record<string, string> => {
    const o: Record<string, string> = { thickness: 'thickness' };
    for (const n of sim.fields.names()) o[n] = n;
    return o;
  };
  const fView = pane.addFolder({ title: 'view and run' });
  fView.addBinding(ui, 'view', { options: viewOptions(), label: 'view' });
  fView.addBinding(ui, 'scaleExp', { min: -4, max: 4, step: 0.1, label: 'scale 10^x' });
  fView.addBinding(ui, 'log', { label: 'log' });
  fView.addBinding(ui, 'overlay', { label: 'overlay' });
  fView.addBinding(ui, 'paused', { label: 'paused' });
  fView.addBinding(ui, 'spf', { min: 1, max: 64, step: 1, label: 'steps/frame' });
  fView.addBinding(ui, 'tool', { options: Object.fromEntries(TOOLS.map((t, i) => [`${i + 1} ${t}`, t])), label: 'tool' });
  fView.addBinding(ui, 'brush', { min: 0.002, max: 0.1, step: 0.001, label: 'brush radius' });

  const fReset = pane.addFolder({ title: 'reset' });
  fReset.addBinding(ui, 'fieldSize', { options: { '1024': 1024, '2048': 2048 }, label: 'field size' });
  fReset.addBinding(ui, 'capacity', { options: { '500k': 500_000, '1M': 1_000_000, '2M': 2_000_000, '4M': 4_000_000 }, label: 'capacity' });
  fReset.addButton({ title: 'reset (new seed)' }).on('click', () => { void reset(); });
  const copyBtn = fReset.addButton({ title: 'copy params as JSON' });
  copyBtn.on('click', () => { void copyParams(); });
  const toast = { text: '' };

  const groups = new Map<string, FolderLike>();
  const defs: readonly ParamDef[] = PARAM_DEFS;
  for (const d of defs) {
    let f = groups.get(d.group);
    if (!f) { f = pane.addFolder({ title: d.group, expanded: false }); groups.set(d.group, f); }
    const b = f.addBinding(P, d.key, { min: d.min, max: d.max, step: niceStep(d), label: d.key });
    b.element.title = `${d.key}: ${d.note}${d.gpu ? '' : ' (CPU side)'}`;
    b.on('change', () => { pushParams(); });
  }

  async function copyParams(): Promise<void> {
    const out: Record<string, number> = {};
    const def = defaultParams() as Record<string, number>;
    for (const d of defs) if (P[d.key] !== def[d.key]) out[d.key] = P[d.key]!;
    const json = JSON.stringify(out, null, 2);
    try { await navigator.clipboard.writeText(json); toast.text = `copied ${Object.keys(out).length} overrides`; }
    catch { toast.text = 'clipboard blocked, see console'; console.log(json); }
    window.setTimeout(() => { toast.text = ''; }, 3000);
  }

  async function reset(): Promise<void> {
    resetting = true;
    await updating.catch(() => undefined);
    await device.queue.onSubmittedWorkDone();
    sim.destroy();
    seed = (seed * 1664525 + 1013904223) >>> 0;
    startup();
    resetting = false;
  }

  // ---------- mouse tools ----------
  const toDish = (e: PointerEvent): { x: number; y: number } => {
    const dpr = gpuCanvas.width / window.innerWidth;
    const r = blit.rect();
    return { x: (e.clientX * dpr - r.x) / r.side, y: (e.clientY * dpr - r.y) / r.side };
  };
  let dragging = false;
  let last: { x: number; y: number } | null = null;
  let cutStart: { x: number; y: number } | null = null;
  let cursor: { x: number; y: number } | null = null;
  const inside = (p: { x: number; y: number }): boolean => p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1;
  const stroke = (a: { x: number; y: number }, b: { x: number; y: number }): void => {
    const channel = ui.tool === 'light' ? 'light' : ui.tool === 'salt' ? 'repel' : 'humidity';
    sim.paint({ channel, shape: { capsule: [a.x, a.y, b.x, b.y, ui.brush] }, value: 1, mode: 'max' });
  };
  gpuCanvas.addEventListener('pointerdown', (e) => {
    const p = toDish(e);
    if (!inside(p) || resetting) return;
    gpuCanvas.setPointerCapture(e.pointerId);
    dragging = true; last = p; cursor = p;
    if (ui.tool === 'food') sim.addFood(p.x, p.y, 0.012, 60, 30);
    else if (ui.tool === 'scalpel') cutStart = p;
    else stroke(p, p);
  });
  gpuCanvas.addEventListener('pointermove', (e) => {
    const p = toDish(e);
    cursor = p;
    if (!dragging || !last || resetting) return;
    if (ui.tool === 'light' || ui.tool === 'salt' || ui.tool === 'water') { stroke(last, p); last = p; }
  });
  const release = (e: PointerEvent): void => {
    if (!dragging) return;
    dragging = false;
    const p = toDish(e);
    if (ui.tool === 'scalpel' && cutStart && !resetting) sim.cut(cutStart.x, cutStart.y, p.x, p.y, 0.004);
    cutStart = null; last = null;
  };
  gpuCanvas.addEventListener('pointerup', release);
  gpuCanvas.addEventListener('pointercancel', release);
  window.addEventListener('keydown', (e) => {
    const i = Number(e.key);
    if (i >= 1 && i <= TOOLS.length) { ui.tool = TOOLS[i - 1]!; pane.refresh(); }
    else if (e.key === ' ') { ui.paused = !ui.paused; pane.refresh(); e.preventDefault(); }
  });

  // ---------- sizing ----------
  const resize = (): void => {
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(window.innerWidth * dpr));
    const h = Math.max(1, Math.round(window.innerHeight * dpr));
    for (const c of [gpuCanvas, ovCanvas]) { c.width = w; c.height = h; }
  };
  window.addEventListener('resize', resize);
  resize();

  // ---------- overlay ----------
  function drawOverlay(): void {
    const g = ov!;
    g.clearRect(0, 0, ovCanvas.width, ovCanvas.height);
    if (!ui.overlay) return;
    const r = blit.rect();
    const N = sim.size;
    const px = r.side / N;
    g.lineWidth = Math.max(1, r.side / 700);
    g.font = `${Math.round(Math.max(10, r.side / 90))}px ui-monospace, Consolas, monospace`;
    g.textBaseline = 'middle';
    for (const f of sim.food) {
      const x = r.x + f.x * px; const y = r.y + f.y * px;
      const rem = f.P + f.C;
      const rad = Math.max(3, f.r * px);
      g.strokeStyle = 'rgba(255,255,255,0.85)';
      g.fillStyle = rem > 0.5 ? 'rgba(255,230,120,0.30)' : 'rgba(120,120,120,0.25)';
      g.beginPath(); g.arc(x, y, rad, 0, Math.PI * 2); g.fill(); g.stroke();
      g.fillStyle = '#fff';
      g.fillText(rem.toFixed(0), x + rad + 3, y);
    }
    const gridW = N / 8;
    for (const c of sim.tracker.colonies) {
      const x = r.x + (c.cx / gridW) * r.side; const y = r.y + (c.cy / gridW) * r.side;
      const s = Math.max(5, r.side / 120);
      g.strokeStyle = '#4de0ff';
      g.beginPath(); g.moveTo(x - s, y); g.lineTo(x + s, y); g.moveTo(x, y - s); g.lineTo(x, y + s); g.stroke();
      g.fillStyle = '#4de0ff';
      g.fillText(`#${c.id} ${STATE_NAMES.get(c.state) ?? c.state}`, x + s + 3, y - s);
    }
    if (cutStart && cursor) {
      g.strokeStyle = '#ff5050';
      g.beginPath(); g.moveTo(r.x + cutStart.x * r.side, r.y + cutStart.y * r.side); g.lineTo(r.x + cursor.x * r.side, r.y + cursor.y * r.side); g.stroke();
    }
    if (cursor && inside(cursor) && ui.tool !== 'scalpel' && ui.tool !== 'food') {
      g.strokeStyle = 'rgba(255,255,255,0.6)';
      g.beginPath(); g.arc(r.x + cursor.x * r.side, r.y + cursor.y * r.side, ui.brush * r.side, 0, Math.PI * 2); g.stroke();
    }
  }

  // ---------- readouts ----------
  let frameMs = 0;
  let prevT = performance.now();
  const fmt = (v: number | undefined): string => (v === undefined ? '  n/a' : v.toFixed(2).padStart(6));
  function drawHud(): void {
    const s = lastSample;
    const lines = [
      `${gpu.info.description || gpu.info.device}${gpu.hasTimestamps ? '' : ' (no timestamp-query)'}`,
      `frame ${frameMs.toFixed(1)} ms | ${rate.perSec.toFixed(0)} steps/s | step ${sim.stepIndex} | ${(sim.simSeconds / 3600).toFixed(2)} sim h`,
      `gpu ms  agents ${fmt(s?.ms['agents'])}  births ${fmt(s?.ms['births'])}  export ${fmt(s?.ms['export'])}  frame ${fmt(s?.spanMs)}`,
      `alive ${sim.aliveTotal}  failed births ${sim.birthsFailed}  food ${sim.food.length}  tool ${ui.tool}${toast.text ? '  | ' + toast.text : ''}`,
      ...sim.tracker.colonies.slice(0, 10).map((c) => `  colony #${c.id} ${STATE_NAMES.get(c.state) ?? c.state} alive ${c.alive} budget ${Math.round(c.massBudget)}`),
    ];
    if (sim.tracker.colonies.length > 10) lines.push(`  (+${sim.tracker.colonies.length - 10} more colonies)`);
    if (gpu.errors.length) lines.push(`GPU ERRORS: ${gpu.errors.slice(-2).join(' | ')}`);
    hud.textContent = lines.join('\n');
  }

  // ---------- frame loop (never awaits the GPU) ----------
  let frame = 0;
  const loop = (): void => {
    const now = performance.now();
    frameMs = frameMs === 0 ? now - prevT : frameMs * 0.9 + (now - prevT) * 0.1;
    prevT = now;
    if (!resetting) {
      const enc = device.createCommandEncoder();
      prof.beginFrame();
      const n = ui.paused ? 0 : ui.spf;
      sim.encodeSteps(enc, n, prof);
      let tex: GPUTexture;
      const falseColor = ui.view !== 'thickness';
      if (!falseColor) { sim.encodeExport(enc, prof); tex = sim.thickness; }
      else tex = sim.encodeView(enc, ui.view, Math.pow(10, ui.scaleExp), ui.log);
      blit.draw(enc, tex, falseColor);
      const start = n > 0 ? prof.resolve(enc) : null;
      device.queue.submit([enc.finish()]);
      start?.();
      if (frame % 4 === 0) updating = sim.update();
      rate.steps += n;
      if (now - rate.t >= 1000) { rate.perSec = (rate.steps * 1000) / (now - rate.t); rate.steps = 0; rate.t = now; }
      drawOverlay();
      if (frame % 6 === 0) drawHud();
      frame++;
    }
    requestAnimationFrame(loop);
  };
  (window as unknown as { __debug: unknown }).__debug = { get sim() { return sim; }, ui, P, reset };
  requestAnimationFrame(loop);
}

main().catch((e: unknown) => {
  console.error(e);
  const h = document.getElementById('hud');
  if (h) h.textContent = `error: ${String(e)}`;
});
