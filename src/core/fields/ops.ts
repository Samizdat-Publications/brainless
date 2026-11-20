// core/fields/ops: GPU operations on FieldSet channels.
//
// Each operation "site" (a diffuser for one channel, a box filter, a
// downsampler) owns its uniform buffer and bind groups, so many sites can be
// encoded into one command encoder without their parameters clobbering each
// other. Parameters set with set() apply from the next queue submit.
// Painting is rare and immediate (its own submit).
import type { Field, FieldSet } from './fieldset.ts';

const DIFFUSE_WGSL = /* wgsl */ `
struct P { w: u32, h: u32, bw: u32, bdiv: u32, rate: f32, decay: f32, depScale: f32, flags: u32, floor: f32, p1: f32, p2: f32, p3: f32 };
@group(0) @binding(0) var<uniform> U: P;
@group(0) @binding(1) var<storage, read> src: array<f32>;
@group(0) @binding(2) var<storage, read_write> dst: array<f32>;
@group(0) @binding(3) var<storage, read> barrier: array<f32>;
@group(0) @binding(4) var<storage, read_write> dep: array<atomic<u32>>;
var<workgroup> tile: array<f32, 324>;
var<workgroup> wall: array<f32, 324>;
@compute @workgroup_size(16, 16)
fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) li: u32, @builtin(local_invocation_id) lid: vec3u) {
  let ox = i32(wg.x) * 16 - 1;
  let oy = i32(wg.y) * 16 - 1;
  for (var k = li; k < 324u; k = k + 256u) {
    let gx = clamp(ox + i32(k % 18u), 0, i32(U.w) - 1);
    let gy = clamp(oy + i32(k / 18u), 0, i32(U.h) - 1);
    let g = u32(gy) * U.w + u32(gx);
    var v = src[g];
    if ((U.flags & 2u) != 0u) { v = v + f32(atomicLoad(&dep[g])) * U.depScale; }
    tile[k] = v;
    var b = 0.0;
    if ((U.flags & 1u) != 0u) { b = barrier[(u32(gy) * U.bdiv) * U.bw + u32(gx) * U.bdiv]; }
    wall[k] = b;
  }
  workgroupBarrier();
  let x = u32(i32(wg.x) * 16) + lid.x;
  let y = u32(i32(wg.y) * 16) + lid.y;
  if (x >= U.w || y >= U.h) { return; }
  let b = (lid.y + 1u) * 18u + lid.x + 1u;
  let c = tile[b];
  if (wall[b] > 0.5) { dst[y * U.w + x] = 0.0; return; }
  var s = 0.0;
  for (var dy = 0u; dy < 3u; dy = dy + 1u) {
    for (var dx = 0u; dx < 3u; dx = dx + 1u) {
      let n = b + dy * 18u + dx - 19u;
      s = s + select(tile[n], c, wall[n] > 0.5);
    }
  }
  var v = mix(c, s / 9.0, U.rate) * (1.0 - U.decay);
  if (v < U.floor) { v = 0.0; }
  dst[y * U.w + x] = v;
}
`;

const BOX_H_WGSL = /* wgsl */ `
struct P { w: u32, h: u32, r: u32, srcU32: u32, scale: f32, p0: f32, p1: f32, p2: f32 };
@group(0) @binding(0) var<uniform> U: P;
@group(0) @binding(1) var<storage, read> src: array<u32>;
@group(0) @binding(2) var<storage, read_write> dst: array<f32>;
fn val(i: u32) -> f32 { let v = src[i]; return select(bitcast<f32>(v), f32(v), U.srcU32 != 0u); }
@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= U.w || gid.y >= U.h) { return; }
  var s = 0.0;
  let r = i32(U.r);
  for (var d = -r; d <= r; d = d + 1) {
    let x = clamp(i32(gid.x) + d, 0, i32(U.w) - 1);
    s = s + val(gid.y * U.w + u32(x));
  }
  dst[gid.y * U.w + gid.x] = s * U.scale;
}
`;

const BOX_V_WGSL = /* wgsl */ `
struct P { w: u32, h: u32, r: u32, p: u32, scale: f32, p0: f32, p1: f32, p2: f32 };
@group(0) @binding(0) var<uniform> U: P;
@group(0) @binding(1) var<storage, read> src: array<f32>;
@group(0) @binding(2) var<storage, read_write> dst: array<f32>;
@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= U.w || gid.y >= U.h) { return; }
  var s = 0.0;
  let r = i32(U.r);
  for (var d = -r; d <= r; d = d + 1) {
    let y = clamp(i32(gid.y) + d, 0, i32(U.h) - 1);
    s = s + src[u32(y) * U.w + gid.x];
  }
  dst[gid.y * U.w + gid.x] = s * U.scale;
}
`;

const DOWN_WGSL = /* wgsl */ `
struct P { sw: u32, dw: u32, k: u32, flags: u32 }; // flags bit0: src is u32, bit1: max instead of mean
@group(0) @binding(0) var<uniform> U: P;
@group(0) @binding(1) var<storage, read> src: array<u32>;
@group(0) @binding(2) var<storage, read_write> dst: array<f32>;
@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= U.dw || gid.y >= U.dw) { return; }
  var s = 0.0;
  var m = 0.0;
  for (var j = 0u; j < U.k; j = j + 1u) {
    for (var i = 0u; i < U.k; i = i + 1u) {
      let raw = src[(gid.y * U.k + j) * U.sw + gid.x * U.k + i];
      let v = select(bitcast<f32>(raw), f32(raw), (U.flags & 1u) != 0u);
      s = s + v;
      m = max(m, v);
    }
  }
  dst[gid.y * U.dw + gid.x] = select(s / f32(U.k * U.k), m, (U.flags & 2u) != 0u);
}
`;

const PAINT_WGSL = /* wgsl */ `
struct P {
  w: u32, h: u32, shape: u32, mode: u32,
  x0: u32, y0: u32, bw: u32, bh: u32,
  value: f32, feather: f32, nverts: u32, pad: u32,
  a: vec4f,          // circle: cx, cy, r ; capsule: x0, y0, x1, y1 ; image: rect x0, y0, x1, y1
  b: vec4f,          // capsule: r
  verts: array<vec4f, 16>, // polygon: up to 32 vertices packed as (x, y, x, y)
};
@group(0) @binding(0) var<uniform> U: P;
@group(0) @binding(1) var<storage, read_write> dst: array<f32>;
@group(0) @binding(2) var img: texture_2d<f32>;
@group(0) @binding(3) var samp: sampler;
fn vert(i: u32) -> vec2f { let q = U.verts[i / 2u]; return select(q.xy, q.zw, (i % 2u) == 1u); }
fn sdSeg(p: vec2f, a: vec2f, b: vec2f) -> f32 {
  let pa = p - a; let ba = b - a;
  let h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-12), 0.0, 1.0);
  return length(pa - ba * h);
}
@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= U.bw || gid.y >= U.bh) { return; }
  let cx = U.x0 + gid.x;
  let cy = U.y0 + gid.y;
  if (cx >= U.w || cy >= U.h) { return; }
  let p = (vec2f(f32(cx), f32(cy)) + 0.5) / vec2f(f32(U.w), f32(U.h));
  var d = 0.0; // signed distance in dish units (negative inside)
  var cov = 0.0;
  if (U.shape == 0u) {
    d = length(p - U.a.xy) - U.a.z;
  } else if (U.shape == 1u) {
    d = sdSeg(p, U.a.xy, U.a.zw) - U.b.x;
  } else if (U.shape == 2u) {
    var inside = false;
    var md = 1e9;
    var j = U.nverts - 1u;
    for (var i = 0u; i < U.nverts; i = i + 1u) {
      let vi = vert(i); let vj = vert(j);
      if (((vi.y > p.y) != (vj.y > p.y)) && (p.x < (vj.x - vi.x) * (p.y - vi.y) / (vj.y - vi.y) + vi.x)) { inside = !inside; }
      md = min(md, sdSeg(p, vi, vj));
      j = i;
    }
    d = select(md, -md, inside);
  }
  if (U.shape == 3u) {
    let uv = (p - U.a.xy) / (U.a.zw - U.a.xy);
    if (any(uv < vec2f(0.0)) || any(uv > vec2f(1.0))) { return; }
    cov = textureSampleLevel(img, samp, uv, 0.0).r;
  } else {
    let f = max(U.feather, 0.5 / f32(U.w));
    cov = 1.0 - smoothstep(-f, f, d);
  }
  if (cov <= 0.0) { return; }
  let i = cy * U.w + cx;
  let old = dst[i];
  var v = old;
  if (U.mode == 0u) { v = mix(old, U.value, cov); }
  else if (U.mode == 1u) { v = old + U.value * cov; }
  else if (U.mode == 2u) { v = max(old, U.value * cov); }
  else { v = old * mix(1.0, U.value, cov); }
  dst[i] = v;
}
`;

export type PaintMode = 'set' | 'add' | 'max' | 'multiply';
export type PaintShape =
  | { circle: [number, number, number] }
  | { capsule: [number, number, number, number, number] }
  | { polygon: [number, number][] }
  | { image: { rect: [number, number, number, number]; texture: GPUTexture } };

/** Something that paints one channel: an oat's chemo halo, a light stroke, a wall, the scalpel, water. */
export interface FieldPainter {
  channel: string;
  shape: PaintShape;
  value: number;
  mode: PaintMode;
  /** Soft edge half-width in dish units (default: half a cell). */
  feather?: number;
}

export interface DiffuseOptions {
  /** 0 = no diffusion, 1 = full 3x3 mean each step. */
  rate: number;
  /** Fraction lost per step after diffusion. */
  decay: number;
  /** Values below this snap to 0 (keeps empty agar exactly empty). */
  floor?: number;
  /** Full-resolution barrier channel: walls block diffusion and hold 0. */
  barrier?: Field;
  /** A u32 fixed-point deposit channel added before diffusing (then cleared by the caller). */
  deposit?: Field;
  depositScale?: number;
}

function wg(n: number, s = 16): number { return Math.ceil(n / s); }

export class FieldOps {
  private readonly device: GPUDevice;
  private readonly fields: FieldSet;
  private readonly pipes: Record<'diffuse' | 'boxH' | 'boxV' | 'down' | 'paint', GPUComputePipeline>;
  private readonly dummy: GPUBuffer;
  private readonly dummyTex: GPUTexture;
  private readonly sampler: GPUSampler;

  constructor(device: GPUDevice, fields: FieldSet) {
    this.device = device;
    this.fields = fields;
    const mk = (code: string, label: string) => device.createComputePipeline({
      label, layout: 'auto', compute: { module: device.createShaderModule({ label, code }), entryPoint: 'main' },
    });
    this.pipes = {
      diffuse: mk(DIFFUSE_WGSL, 'field-diffuse'),
      boxH: mk(BOX_H_WGSL, 'field-boxH'),
      boxV: mk(BOX_V_WGSL, 'field-boxV'),
      down: mk(DOWN_WGSL, 'field-down'),
      paint: mk(PAINT_WGSL, 'field-paint'),
    };
    this.dummy = device.createBuffer({ size: 16, usage: GPUBufferUsage.STORAGE });
    this.dummyTex = device.createTexture({ size: [1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING });
    this.sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
  }

  /** A reusable diffuse-plus-decay site for one channel (ping-pongs through the shared scratch buffer). */
  diffuser(name: string, opts: DiffuseOptions): { encode(enc: GPUCommandEncoder): void; set(o: Partial<DiffuseOptions>): void } {
    const f = this.fields.get(name);
    if (f.kind !== 'f32') throw new Error(`diffuser: ${name} must be f32`);
    const scratch = this.fields.scratchFor(f);
    const ub = this.device.createBuffer({ size: 48, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    let o: DiffuseOptions = { ...opts };
    const write = () => {
      const b = new ArrayBuffer(48);
      const u = new Uint32Array(b); const fl = new Float32Array(b);
      const bar = o.barrier;
      u[0] = f.w; u[1] = f.h; u[2] = bar ? bar.w : 0; u[3] = bar ? Math.round(f.div / bar.div) : 1;
      fl[4] = o.rate; fl[5] = o.decay; fl[6] = o.depositScale ?? 1; u[7] = (bar ? 1 : 0) | (o.deposit ? 2 : 0);
      fl[8] = o.floor ?? 0;
      this.device.queue.writeBuffer(ub, 0, b);
    };
    write();
    const bg = this.device.createBindGroup({
      layout: this.pipes.diffuse.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: ub } },
        { binding: 1, resource: this.fields.binding(f.name) },
        { binding: 2, resource: { buffer: scratch, offset: 0, size: f.bytes } },
        { binding: 3, resource: o.barrier ? this.fields.binding(o.barrier.name) : { buffer: this.dummy } },
        { binding: 4, resource: o.deposit ? this.fields.binding(o.deposit.name) : { buffer: this.dummy } },
      ],
    });
    return {
      encode: (enc) => {
        const p = enc.beginComputePass({ label: `diffuse:${name}` });
        p.setPipeline(this.pipes.diffuse);
        p.setBindGroup(0, bg);
        p.dispatchWorkgroups(wg(f.w), wg(f.h));
        p.end();
        enc.copyBufferToBuffer(scratch, 0, f.buffer, f.byteOffset, f.bytes);
      },
      set: (patch) => { o = { ...o, ...patch }; write(); },
    };
  }

  /** Separable box filter from `src` (u32 or f32) into `dst` (f32, same size): dst = mean over (2r+1)^2 times `scale`. */
  boxFilter(src: string, dst: string, radius: number, scale = 1): { encode(enc: GPUCommandEncoder): void; setRadius(r: number): void } {
    const s = this.fields.get(src);
    const d = this.fields.get(dst);
    if (s.w !== d.w || d.kind !== 'f32') throw new Error('boxFilter: dst must be f32 and the same size as src');
    const scratch = this.fields.scratchFor(d);
    const uh = this.device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const uv = this.device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const write = (r: number) => {
      const n = 2 * r + 1;
      const a = new ArrayBuffer(32); const ua = new Uint32Array(a); const fa = new Float32Array(a);
      ua[0] = s.w; ua[1] = s.h; ua[2] = r; ua[3] = s.kind === 'u32' ? 1 : 0; fa[4] = scale / n;
      this.device.queue.writeBuffer(uh, 0, a);
      const b = new ArrayBuffer(32); const ub = new Uint32Array(b); const fb = new Float32Array(b);
      ub[0] = s.w; ub[1] = s.h; ub[2] = r; fb[4] = 1 / n;
      this.device.queue.writeBuffer(uv, 0, b);
    };
    write(radius);
    const bgH = this.device.createBindGroup({
      layout: this.pipes.boxH.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: uh } }, { binding: 1, resource: this.fields.binding(s.name) }, { binding: 2, resource: { buffer: scratch, offset: 0, size: d.bytes } }],
    });
    const bgV = this.device.createBindGroup({
      layout: this.pipes.boxV.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: uv } }, { binding: 1, resource: { buffer: scratch, offset: 0, size: d.bytes } }, { binding: 2, resource: this.fields.binding(d.name) }],
    });
    return {
      encode: (enc) => {
        const p = enc.beginComputePass({ label: `box:${src}->${dst}` });
        p.setPipeline(this.pipes.boxH); p.setBindGroup(0, bgH); p.dispatchWorkgroups(wg(s.w), wg(s.h));
        p.setPipeline(this.pipes.boxV); p.setBindGroup(0, bgV); p.dispatchWorkgroups(wg(s.w), wg(s.h));
        p.end();
      },
      setRadius: (r) => write(r),
    };
  }

  /**
   * A downsampler from a channel into a caller-owned f32 buffer of size (w / k)^2,
   * for readbacks (detectors, colony labeling, UI). mode 'mean' or 'max'.
   */
  downsampler(src: string, k: number, mode: 'mean' | 'max' = 'mean'): { buffer: GPUBuffer; w: number; bytes: number; encode(enc: GPUCommandEncoder): void } {
    const s = this.fields.get(src);
    const dw = Math.floor(s.w / k);
    const bytes = dw * dw * 4;
    const out = this.device.createBuffer({ label: `down:${src}/${k}`, size: bytes, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
    const ub = this.device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.device.queue.writeBuffer(ub, 0, new Uint32Array([s.w, dw, k, (s.kind === 'u32' ? 1 : 0) | (mode === 'max' ? 2 : 0)]));
    const bg = this.device.createBindGroup({
      layout: this.pipes.down.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: ub } }, { binding: 1, resource: this.fields.binding(s.name) }, { binding: 2, resource: { buffer: out } }],
    });
    return {
      buffer: out, w: dw, bytes,
      encode: (enc) => {
        const p = enc.beginComputePass({ label: `down:${src}` });
        p.setPipeline(this.pipes.down); p.setBindGroup(0, bg); p.dispatchWorkgroups(wg(dw), wg(dw));
        p.end();
      },
    };
  }

  /** Paints one shape into a channel immediately (its own submit). Positions are in dish units (0 to 1 across the field). */
  paint(painter: FieldPainter): void {
    const f = this.fields.get(painter.channel);
    if (f.kind !== 'f32') throw new Error(`paint: ${painter.channel} must be f32`);
    const sh = painter.shape;
    let shape: number; let a = [0, 0, 0, 0]; let b = [0, 0, 0, 0];
    let bx0: number; let by0: number; let bx1: number; let by1: number;
    const verts = new Float32Array(64);
    let nverts = 0;
    let tex: GPUTexture = this.dummyTex;
    const fe = painter.feather ?? 0;
    if ('circle' in sh) {
      const [cx, cy, r] = sh.circle;
      shape = 0; a = [cx, cy, r, 0];
      bx0 = cx - r - fe; bx1 = cx + r + fe; by0 = cy - r - fe; by1 = cy + r + fe;
    } else if ('capsule' in sh) {
      const [x0, y0, x1, y1, r] = sh.capsule;
      shape = 1; a = [x0, y0, x1, y1]; b = [r, 0, 0, 0];
      bx0 = Math.min(x0, x1) - r - fe; bx1 = Math.max(x0, x1) + r + fe; by0 = Math.min(y0, y1) - r - fe; by1 = Math.max(y0, y1) + r + fe;
    } else if ('polygon' in sh) {
      shape = 2; nverts = Math.min(32, sh.polygon.length);
      bx0 = 1; by0 = 1; bx1 = 0; by1 = 0;
      for (let i = 0; i < nverts; i++) {
        const v = sh.polygon[i]!;
        verts[i * 2] = v[0]; verts[i * 2 + 1] = v[1];
        bx0 = Math.min(bx0, v[0]); bx1 = Math.max(bx1, v[0]); by0 = Math.min(by0, v[1]); by1 = Math.max(by1, v[1]);
      }
      bx0 -= fe; by0 -= fe; bx1 += fe; by1 += fe;
    } else {
      shape = 3; a = [...sh.image.rect]; tex = sh.image.texture;
      [bx0, by0, bx1, by1] = sh.image.rect;
    }
    const cx0 = Math.max(0, Math.floor(bx0 * f.w) - 1);
    const cy0 = Math.max(0, Math.floor(by0 * f.h) - 1);
    const cx1 = Math.min(f.w, Math.ceil(bx1 * f.w) + 1);
    const cy1 = Math.min(f.h, Math.ceil(by1 * f.h) + 1);
    if (cx1 <= cx0 || cy1 <= cy0) return;
    const buf = new ArrayBuffer(48 + 32 + 256);
    const u = new Uint32Array(buf); const fl = new Float32Array(buf);
    const modes: Record<PaintMode, number> = { set: 0, add: 1, max: 2, multiply: 3 };
    u[0] = f.w; u[1] = f.h; u[2] = shape; u[3] = modes[painter.mode];
    u[4] = cx0; u[5] = cy0; u[6] = cx1 - cx0; u[7] = cy1 - cy0;
    fl[8] = painter.value; fl[9] = fe; u[10] = nverts;
    fl.set(a, 12); fl.set(b, 16); fl.set(verts, 20);
    const ub = this.device.createBuffer({ size: buf.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.device.queue.writeBuffer(ub, 0, buf);
    const bg = this.device.createBindGroup({
      layout: this.pipes.paint.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: ub } }, { binding: 1, resource: this.fields.binding(f.name) },
        { binding: 2, resource: tex.createView() }, { binding: 3, resource: this.sampler },
      ],
    });
    const enc = this.device.createCommandEncoder();
    const p = enc.beginComputePass({ label: `paint:${painter.channel}` });
    p.setPipeline(this.pipes.paint); p.setBindGroup(0, bg);
    p.dispatchWorkgroups(wg(cx1 - cx0), wg(cy1 - cy0));
    p.end();
    this.device.queue.submit([enc.finish()]);
    ub.destroy();
  }

  destroy(): void {
    this.dummy.destroy();
    this.dummyTex.destroy();
  }
}
