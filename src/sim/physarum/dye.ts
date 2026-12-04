// Dye tracer (M5 task 9, D-018): food colouring dropped on the plasmodium, carried through the tubes by
// shuttle streaming. Half-res channels dye / dyeB (ping-pong) and dyeVx / dyeVy (the flow field from
// dye-flow.ts, computed in the look's consolidation worker). Inert until the first drop: no pass runs
// and no RNG is drawn, so every harness scenario is bit-identical with or without this file.
//
// Physics: Taylor dispersion by oscillatory shuttle flow (Alim et al. 2013, PNAS 110:13306). The transport
// velocity is u = vel(x) * dyeSpeed * (dyeNet + cos(2 pi t / oscPeriod)): the dye sloshes back and forth
// with the shuttle-streaming period and drifts net toward the sinks; the velocity shear across each tube
// (the raster's falloff) and the scheme's upwind smearing spread it along the tube. Plus a little isotropic
// diffusion (dyeDiff) and slow photobleaching (dyeDecay).
//
// Scheme: finite volume, first-order upwind, so dye mass is conserved exactly (it piles up at the food a
// tube flows into instead of vanishing there, which a semi-Lagrangian backtrace would do). Faces to cells
// off the organism carry no flux (no-flux walls), and a cell the organism leaves hands its dye to its organism
// neighbours, so dye never sits on bare agar and only bleaching (or a drop on bare agar) removes it. Each sim step is SUB dispatches; at high clock speeds the dispatches per frame are
// capped (MAX_DISPATCH) and each covers several steps (the face velocity is clamped for stability, so the
// dye then lags the clock instead of blowing up).

import type { FieldSet } from '../../core/fields/fieldset.ts';
import type { FieldOps } from '../../core/fields/ops.ts';
import type { Params } from './params.ts';

export const DYE_FIELDS = ['dye', 'dyeB', 'dyeVx', 'dyeVy'] as const;

/** Dispatches per sim step, and the cap per encode (each then covers several steps). */
const SUB = 3;
const MAX_DISPATCH = 48;
const SLOT_BYTES = 256;
/** Face speed cap in cells per dispatch, and the diffusion cap: 2 x U_MAX + 4 x D_MAX < 1 keeps upwind positive. */
const U_MAX = 0.4;
const D_MAX = 0.05;
/**
 * Organism mask: R of the mask texture at the cell's first full-res texel above this. Default mask: the sim's
 * visible thickness (export R). The look passes the gel field (render/gelfield.ts: coverage after its
 * temporal smoothing), which does not flicker at tube edges as agents move; on the raw thickness that
 * flicker zeroed dye at the edges every few steps (about 0.1% of the dye lost per step).
 */
const PRES_THICK = 0.03;
const PRES_GEL = 0.35;
/** Dye in a fresh drop (render saturates near 2 in a thick tube): a drop of concentrated food colouring. */
const DROP = 5;

const DYE_STEP_WGSL = /* wgsl */ `
struct DyeU {
  oSrc: u32, oDst: u32, oVx: u32, oVy: u32,
  hw: u32, p0: u32, p1: u32, p2: u32,
  vel: f32, umax: f32, diff: f32, keep: f32,
  pres: f32, f0: f32, f1: f32, f2: f32,
};
@group(0) @binding(0) var<uniform> U: DyeU;
@group(0) @binding(1) var<storage, read_write> F: array<f32>;
@group(0) @binding(2) var thick: texture_2d<f32>;
fn present(x: i32, y: i32) -> bool {
  let m = i32(U.hw);
  if (x < 0 || y < 0 || x >= m || y >= m) { return false; }
  return textureLoad(thick, vec2i(x, y) * 2, 0).r > U.pres;
}
fn idx(x: i32, y: i32) -> u32 { return u32(y) * U.hw + u32(x); }
fn presentAround(x: i32, y: i32) -> f32 {
  return select(0.0, 1.0, present(x + 1, y)) + select(0.0, 1.0, present(x - 1, y)) + select(0.0, 1.0, present(x, y + 1)) + select(0.0, 1.0, present(x, y - 1));
}
// Dye in a cell the organism just left (it is zeroed this dispatch) goes to its organism neighbours in
// equal shares, the way retracting cytoplasm carries its contents back into the tube.
fn inherit(x: i32, y: i32) -> f32 {
  let m = i32(U.hw);
  if (x < 0 || y < 0 || x >= m || y >= m || present(x, y)) { return 0.0; }
  let c = F[U.oSrc + idx(x, y)];
  if (c <= 0.0) { return 0.0; }
  return c / max(1.0, presentAround(x, y));
}
// Flux from cell a to cell b across their shared face: upwind advection plus diffusion.
fn flux(u: f32, a: f32, b: f32) -> f32 {
  return select(u * b, u * a, u > 0.0) + U.diff * (a - b);
}
@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= U.hw || gid.y >= U.hw) { return; }
  let x = i32(gid.x); let y = i32(gid.y);
  let i = idx(x, y);
  if (!present(x, y)) { F[U.oDst + i] = 0.0; return; }
  let c0 = F[U.oSrc + i];
  let vx0 = F[U.oVx + i]; let vy0 = F[U.oVy + i];
  var net = 0.0;
  if (present(x + 1, y)) { let j = idx(x + 1, y); let u = clamp(0.5 * (vx0 + F[U.oVx + j]) * U.vel, -U.umax, U.umax); net -= flux(u, c0, F[U.oSrc + j]); }
  if (present(x - 1, y)) { let j = idx(x - 1, y); let u = clamp(0.5 * (vx0 + F[U.oVx + j]) * U.vel, -U.umax, U.umax); net += flux(u, F[U.oSrc + j], c0); }
  if (present(x, y + 1)) { let j = idx(x, y + 1); let u = clamp(0.5 * (vy0 + F[U.oVy + j]) * U.vel, -U.umax, U.umax); net -= flux(u, c0, F[U.oSrc + j]); }
  if (present(x, y - 1)) { let j = idx(x, y - 1); let u = clamp(0.5 * (vy0 + F[U.oVy + j]) * U.vel, -U.umax, U.umax); net += flux(u, F[U.oSrc + j], c0); }
  net += inherit(x + 1, y) + inherit(x - 1, y) + inherit(x, y + 1) + inherit(x, y - 1);
  F[U.oDst + i] = max(c0 + net, 0.0) * U.keep;
}
`;

const DYE_EXPORT_WGSL = /* wgsl */ `
struct E { off: u32, hw: u32, p0: u32, p1: u32 };
@group(0) @binding(0) var<uniform> E0: E;
@group(0) @binding(1) var<storage, read> F: array<f32>;
@group(0) @binding(2) var outTex: texture_storage_2d<rgba16float, write>;
@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= E0.hw || gid.y >= E0.hw) { return; }
  let d = F[E0.off + gid.y * E0.hw + gid.x];
  textureStore(outTex, vec2i(gid.xy), vec4f(d, 0.0, 0.0, 1.0));
}
`;

export class DyeTracer {
  /** True from the first drop until the dye has bleached away (or clear()). */
  active = false;
  /** True when the render texture still shows dye that is gone (one more export clears it). */
  exportDirty = false;
  /** Last drop point (dish units) and its step. */
  lastDrop: { x: number; y: number; step: number } | null = null;
  /** Sim steps of dye transport run so far (QA). */
  stepsRun = 0;
  private flip = 0;
  private readonly hw: number;
  private readonly pipe: GPUComputePipeline;
  private readonly slotBuf: GPUBuffer;
  private bgs: GPUBindGroup[] = [];
  private pres = PRES_THICK;
  private readonly slotData = new ArrayBuffer(MAX_DISPATCH * SLOT_BYTES);
  private exportPipe: GPUComputePipeline | null = null;
  private readonly exportU: GPUBuffer;
  private readonly exportBgs = new WeakMap<GPUTexture, GPUBindGroup>();
  private readonly exportWords = new Uint32Array(4);

  constructor(private readonly device: GPUDevice, private readonly fields: FieldSet, private readonly ops: FieldOps, thickness: GPUTexture) {
    this.hw = fields.get('dye').w;
    this.pipe = device.createComputePipeline({ label: 'phys-dye', layout: 'auto', compute: { module: device.createShaderModule({ label: 'phys-dye', code: DYE_STEP_WGSL }), entryPoint: 'main' } });
    this.slotBuf = device.createBuffer({ label: 'phys-dye.slots', size: MAX_DISPATCH * SLOT_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.bindMask(thickness.createView());
    this.exportU = device.createBuffer({ label: 'phys-dye.export', size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  }

  private bindMask(view: GPUTextureView): void {
    this.bgs = Array.from({ length: MAX_DISPATCH }, (_, k) => this.device.createBindGroup({
      layout: this.pipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.slotBuf, offset: k * SLOT_BYTES, size: 64 } },
        { binding: 1, resource: { buffer: this.fields.arenaF32 } },
        { binding: 2, resource: view },
      ],
    }));
  }

  /** Uses the gel field's level 0 (rgba16float, field size, R = smoothed coverage) as the organism mask. */
  useGelMask(gel: GPUTexture): void {
    this.bindMask(gel.createView({ baseMipLevel: 0, mipLevelCount: 1 }));
    this.pres = PRES_GEL;
  }

  /** Half-res channel holding the current dye. */
  get current(): 'dye' | 'dyeB' { return this.flip ? 'dyeB' : 'dye'; }

  /** Drops a disc of dye (value DROP, dish units) into both ping-pong buffers. Off the organism it is removed on the next step. */
  drop(x: number, y: number, r: number, step: number): void {
    for (const ch of ['dye', 'dyeB']) this.ops.paint({ channel: ch, shape: { circle: [x, y, r] }, value: DROP, mode: 'max' });
    this.lastDrop = { x, y, step };
    this.active = true;
  }

  /** Scalpel: wipes the dye along the cut. */
  clearAlong(x0: number, y0: number, x1: number, y1: number, r: number): void {
    if (!this.active) return;
    for (const ch of ['dye', 'dyeB']) this.ops.paint({ channel: ch, shape: { capsule: [x0, y0, x1, y1, r] }, value: 0, mode: 'set' });
  }

  /** Removes all dye and the flow field. */
  clear(): void {
    for (const ch of DYE_FIELDS) this.fields.fill(ch, 0);
    if (this.active) this.exportDirty = true;
    this.active = false;
    this.lastDrop = null;
  }

  /** Uploads the flow field (half-res, fastest tube = 1). */
  uploadFlow(vx: Float32Array, vy: Float32Array): void {
    this.fields.upload('dyeVx', vx);
    this.fields.upload('dyeVy', vy);
  }

  /** Steps until the dye has bleached below 0.5% of a fresh drop. */
  lifeSteps(p: Params): number {
    const d = Math.max(1e-6, p.dyeDecay);
    return Math.ceil(Math.log(0.005) / Math.log(1 - Math.min(0.5, d)));
  }

  /** Encodes dye transport for sim steps step0 .. step0 + n - 1 (lane 0's parameters). */
  encode(enc: GPUCommandEncoder, n: number, step0: number, p: Params): void {
    if (!this.active || n <= 0) return;
    if (this.lastDrop && step0 - this.lastDrop.step > this.lifeSteps(p)) { this.clear(); return; }
    const u = new Uint32Array(this.slotData); const f = new Float32Array(this.slotData);
    const o = (c: string) => this.fields.get(c).offset;
    const offs = [o('dye'), o('dyeB')];
    const period = Math.max(1e-3, p.oscPeriod);
    const sps = p.secondsPerStep;
    const m = Math.min(n * SUB, MAX_DISPATCH);
    const h = n / m; // sim steps per dispatch
    for (let k = 0; k < m; k++) {
      const flip = (this.flip + k) & 1;
      const w = (k * SLOT_BYTES) / 4;
      const t = (step0 + (k + 0.5) * h) * sps;
      u[w] = offs[flip]!; u[w + 1] = offs[1 - flip]!; u[w + 2] = o('dyeVx'); u[w + 3] = o('dyeVy');
      u[w + 4] = this.hw;
      f[w + 8] = p.dyeSpeed * (p.dyeNet + Math.cos((2 * Math.PI * t) / period)) * h;
      f[w + 9] = U_MAX;
      f[w + 10] = Math.min(D_MAX, Math.max(0, p.dyeDiff) * h);
      f[w + 11] = Math.pow(1 - Math.min(0.5, Math.max(0, p.dyeDecay)), h);
      f[w + 12] = this.pres;
    }
    this.device.queue.writeBuffer(this.slotBuf, 0, this.slotData, 0, m * SLOT_BYTES);
    const wg = Math.ceil(this.hw / 16);
    const pass = enc.beginComputePass({ label: 'phys-dye' });
    pass.setPipeline(this.pipe);
    for (let k = 0; k < m; k++) {
      pass.setBindGroup(0, this.bgs[k]!);
      pass.dispatchWorkgroups(wg, wg);
    }
    pass.end();
    this.flip = (this.flip + m) & 1;
    this.stepsRun += n;
  }

  /** Writes the current dye into `tex` (rgba16float, hw squared, R = dye) for the gel shader. */
  encodeExport(enc: GPUCommandEncoder, tex: GPUTexture): void {
    this.exportPipe ??= this.device.createComputePipeline({ label: 'phys-dye-export', layout: 'auto', compute: { module: this.device.createShaderModule({ label: 'phys-dye-export', code: DYE_EXPORT_WGSL }), entryPoint: 'main' } });
    this.exportWords[0] = this.fields.get(this.current).offset; this.exportWords[1] = this.hw;
    this.device.queue.writeBuffer(this.exportU, 0, this.exportWords);
    let bg = this.exportBgs.get(tex);
    if (!bg) {
      bg = this.device.createBindGroup({
        layout: this.exportPipe.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: { buffer: this.exportU } }, { binding: 1, resource: { buffer: this.fields.arenaF32 } }, { binding: 2, resource: tex.createView() }],
      });
      this.exportBgs.set(tex, bg);
    }
    const pass = enc.beginComputePass({ label: 'phys-dye-export' });
    pass.setPipeline(this.exportPipe); pass.setBindGroup(0, bg);
    pass.dispatchWorkgroups(Math.ceil(this.hw / 16), Math.ceil(this.hw / 16));
    pass.end();
    this.exportDirty = false;
  }
}
