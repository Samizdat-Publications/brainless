// Render-side thickness pipeline (PLAN 2.4 anti-shimmer recipe), on the sim's GPU device.
//
// Input: the sim's raw export texture (R thickness 0..1, G vein strength 0..1, B front-ness, A slime).
// 1. Blur the raw export (5x5 binomial) and fold it into a temporal EMA kept in
//    a storage buffer, with a time constant in REAL seconds (about 100 ms), so the look does not
//    depend on how many sim steps ran this frame and agents moving cell to cell do not "boil".
// 2. Write level 0 of the gel texture AFTER the nonlinearity: R coverage (soft-thresholded
//    thickness, what the eye reads as "gel here"), G optical height, B front-ness, A slime.
// 3. Build the full mip chain with 2x2 box averages, so minified sampling averages coverage and
//    height (not raw thickness) and thin tubes fade instead of sparkling.
//
// The gel texture is plain GPUTexture; three wraps it with ExternalTexture (render/bridge.ts).

const EMA_WGSL = /* wgsl */ `
struct U {
  N: u32, reset: u32, alpha: f32, covLo: f32, covHi: f32, heightGamma: f32, frontGain: f32, heightBase: f32,
  heightVein: f32, veinWiden: f32, p1: f32, p2: f32,
};
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var src: texture_2d<f32>;
@group(0) @binding(2) var<storage, read_write> state: array<vec4f>;
@group(0) @binding(3) var dst: texture_storage_2d<rgba16float, write>;

fn ld(p: vec2i) -> vec4f {
  let n = i32(u.N) - 1;
  return textureLoad(src, clamp(p, vec2i(0), vec2i(n)), 0);
}

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= u.N || gid.y >= u.N) { return; }
  let p = vec2i(gid.xy);
  // 5x5 binomial (1-4-6-4-1): kills single-cell speckle and gives tubes a rounded profile
  // about 2 cells wider than the raw occupancy (real tubes are 100 to 500 um, 2 to 10 cells).
  let w = array<f32, 5>(1.0, 4.0, 6.0, 4.0, 1.0);
  var raw = vec4f(0.0);
  for (var dy = -2; dy <= 2; dy++) {
    for (var dx = -2; dx <= 2; dx++) {
      raw += ld(p + vec2i(dx, dy)) * (w[dx + 2] * w[dy + 2]);
    }
  }
  raw = raw / 256.0;
  let i = gid.y * u.N + gid.x;
  var s = select(mix(state[i], raw, u.alpha), raw, u.reset != 0u);
  state[i] = s;
  // Coverage: a soft threshold on thickness; below covLo it is agar, above covHi solid gel.
  // On veins the threshold drops by veinWiden * G^2 (squared so twigs barely change), so trunks read wider.
  let gv = clamp(s.g, 0.0, 1.0);
  let wk = 1.0 - u.veinWiden * gv * gv;
  let cov = smoothstep(u.covLo * wk, u.covHi * wk, s.r);
  // Optical height: thicker tubes stand taller and absorb more (gamma under 1 lifts thin veins).
  // Height also follows vein strength (G, the sim's flow-accumulation guidance): trunks stand tall
  // and read as main veins, the fine mesh stays low, so the network shows a hierarchy.
  let h = pow(clamp(s.r * (u.heightBase + u.heightVein * s.g), 0.0, 1.0), u.heightGamma);
  // B: front-ness (0..1), or minus the colony's dryness (the sclerotium crust), passed through signed.
  let front = select(-clamp(-s.b, 0.0, 1.0), clamp(s.b * u.frontGain, 0.0, 1.0), s.b >= 0.0);
  textureStore(dst, p, vec4f(cov, h, front, clamp(s.a, 0.0, 1.0)));
}
`;

const MIP_WGSL = /* wgsl */ `
@group(0) @binding(0) var srcL: texture_2d<f32>;
@group(0) @binding(1) var dstL: texture_storage_2d<rgba16float, write>;
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let d = textureDimensions(dstL);
  if (gid.x >= d.x || gid.y >= d.y) { return; }
  let p = vec2i(gid.xy) * 2;
  let v = textureLoad(srcL, p, 0) + textureLoad(srcL, p + vec2i(1, 0), 0) + textureLoad(srcL, p + vec2i(0, 1), 0) + textureLoad(srcL, p + vec2i(1, 1), 0);
  textureStore(dstL, vec2i(gid.xy), v * 0.25);
}
`;

export interface GelFieldParams {
  /** EMA time constant in real seconds. */
  tau: number;
  covLo: number;
  covHi: number;
  heightGamma: number;
  frontGain: number;
  /** Height = thickness * (heightBase + heightVein * vein strength), then the gamma. */
  heightBase: number;
  heightVein: number;
  /** Coverage thresholds scale by 1 - veinWiden * vein strength squared: trunks read wider, twigs stay thin. */
  veinWiden: number;
}

export const DEFAULT_GEL_FIELD: GelFieldParams = { tau: 0.1, covLo: 0.1, covHi: 0.35, heightGamma: 0.7, frontGain: 1.0, heightBase: 0.45, heightVein: 0.8, veinWiden: 0.5 };

export class GelField {
  readonly texture: GPUTexture;
  readonly size: number;
  readonly mipCount: number;
  params: GelFieldParams;
  private readonly state: GPUBuffer;
  private readonly ubuf: GPUBuffer;
  private readonly emaPipe: GPUComputePipeline;
  private readonly mipPipe: GPUComputePipeline;
  private readonly emaBg: GPUBindGroup;
  private readonly mipBgs: GPUBindGroup[] = [];
  private reset = true;

  constructor(private readonly device: GPUDevice, src: GPUTexture, params: Partial<GelFieldParams> = {}) {
    this.size = src.width;
    this.params = { ...DEFAULT_GEL_FIELD, ...params };
    this.mipCount = Math.floor(Math.log2(this.size)) + 1;
    this.texture = device.createTexture({
      label: 'gel-field', size: [this.size, this.size], format: 'rgba16float', mipLevelCount: this.mipCount,
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC,
    });
    this.state = device.createBuffer({ label: 'gel-ema', size: this.size * this.size * 16, usage: GPUBufferUsage.STORAGE });
    this.ubuf = device.createBuffer({ label: 'gel-u', size: 48, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const mk = (code: string, label: string) => device.createComputePipeline({ label, layout: 'auto', compute: { module: device.createShaderModule({ label, code }), entryPoint: 'main' } });
    this.emaPipe = mk(EMA_WGSL, 'gel-ema');
    this.mipPipe = mk(MIP_WGSL, 'gel-mip');
    this.emaBg = device.createBindGroup({
      layout: this.emaPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.ubuf } },
        { binding: 1, resource: src.createView() },
        { binding: 2, resource: { buffer: this.state } },
        { binding: 3, resource: this.texture.createView({ baseMipLevel: 0, mipLevelCount: 1 }) },
      ],
    });
    for (let l = 1; l < this.mipCount; l++) {
      this.mipBgs.push(device.createBindGroup({
        layout: this.mipPipe.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: this.texture.createView({ baseMipLevel: l - 1, mipLevelCount: 1 }) },
          { binding: 1, resource: this.texture.createView({ baseMipLevel: l, mipLevelCount: 1 }) },
        ],
      }));
    }
  }

  /** Next encode replaces the EMA state with the current export (after a teleport, load or reseed). */
  resetHistory(): void { this.reset = true; }

  /** Encodes EMA, level 0 and the mip chain. `dtReal` is real seconds since the last encode. */
  encode(enc: GPUCommandEncoder, dtReal: number, timestampWrites?: GPUComputePassTimestampWrites): void {
    const p = this.params;
    const alpha = 1 - Math.exp(-Math.max(0, dtReal) / Math.max(1e-4, p.tau));
    const b = new ArrayBuffer(48); const u = new Uint32Array(b); const f = new Float32Array(b);
    u[0] = this.size; u[1] = this.reset ? 1 : 0; f[2] = alpha; f[3] = p.covLo; f[4] = p.covHi; f[5] = p.heightGamma; f[6] = p.frontGain;
    f[7] = p.heightBase; f[8] = p.heightVein; f[9] = p.veinWiden;
    this.device.queue.writeBuffer(this.ubuf, 0, b);
    this.reset = false;
    const pass = enc.beginComputePass({ label: 'gel-field', timestampWrites });
    pass.setPipeline(this.emaPipe); pass.setBindGroup(0, this.emaBg);
    pass.dispatchWorkgroups(Math.ceil(this.size / 16), Math.ceil(this.size / 16));
    pass.setPipeline(this.mipPipe);
    for (let l = 1; l < this.mipCount; l++) {
      const w = Math.max(1, this.size >> l);
      pass.setBindGroup(0, this.mipBgs[l - 1]!);
      pass.dispatchWorkgroups(Math.ceil(w / 8), Math.ceil(w / 8));
    }
    pass.end();
  }

  destroy(): void { this.texture.destroy(); this.state.destroy(); this.ubuf.destroy(); }
}
