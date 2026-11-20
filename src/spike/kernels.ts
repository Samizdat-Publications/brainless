// M0 spike kernels (WGSL). These seed M1's sim/physarum and core/fields code.
//
// Pipeline per sim step:
//   1. agents:   SoA agents sense the trail at 3 points (Jones 2010), rotate, move
//                inside the dish circle, and atomicAdd a u32 fixed-point deposit.
//   2. diffuse:  16x16 tiles with a 1-texel halo in workgroup memory: resolve the
//                deposit into the trail, 3x3 mean, decay, write the other trail
//                buffer. The deposit buffer is cleared with clearBuffer afterwards.
// Per frame (not per step):
//   3. export:   trail and agent density to the render-facing rgba16float texture.
//   4. mips:     2x2 box downsample, one dispatch per mip level.

export const FX = 256; // fixed-point scale for deposits (u32 atomics)

export const PARAMS_WGSL = /* wgsl */ `
struct Params {
  w: u32, h: u32, n: u32, frame: u32,
  sa: f32, ra: f32, so: f32, ss: f32,
  depositFx: u32, decay: f32, dishR: f32, seed: u32,
  exportScale: f32, stamp: f32, pad0: f32, pad1: f32,
};
`;

export const AGENT_WGSL = /* wgsl */ `
${PARAMS_WGSL}
@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var<storage, read_write> pos: array<vec2f>;
@group(0) @binding(2) var<storage, read_write> ang: array<f32>;
@group(0) @binding(3) var<storage, read> trail: array<f32>;
@group(0) @binding(4) var<storage, read_write> dep: array<atomic<u32>>;
@group(0) @binding(5) var<storage, read> stepCounter: array<u32>; // advanced once per step by the diffuse pass

fn pcg(v: u32) -> u32 {
  let s = v * 747796405u + 2891336453u;
  let w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}
fn rnd(i: u32, salt: u32) -> f32 {
  return f32(pcg(i ^ pcg(stepCounter[0] * 1664525u + salt + P.seed))) / 4294967295.0;
}
fn sense(p: vec2f) -> f32 {
  let ix = clamp(i32(p.x), 0, i32(P.w) - 1);
  let iy = clamp(i32(p.y), 0, i32(P.h) - 1);
  return trail[u32(iy) * P.w + u32(ix)];
}
fn dir(a: f32) -> vec2f { return vec2f(cos(a), sin(a)); }

@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= P.n) { return; }
  let p = pos[i];
  var a = ang[i];
  let fl = sense(p + P.so * dir(a + P.sa));
  let fc = sense(p + P.so * dir(a));
  let fr = sense(p + P.so * dir(a - P.sa));
  if (fc > fl && fc > fr) {
    // keep heading
  } else if (fc < fl && fc < fr) {
    a = a + select(-P.ra, P.ra, rnd(i, 17u) < 0.5);
  } else if (fl > fr) {
    a = a + P.ra;
  } else if (fr > fl) {
    a = a - P.ra;
  }
  var np = p + P.ss * dir(a);
  let c = vec2f(f32(P.w), f32(P.h)) * 0.5;
  if (length(np - c) > P.dishR) {
    a = rnd(i, 91u) * 6.2831853;
    np = p;
  }
  pos[i] = np;
  ang[i] = a;
  let cx = clamp(u32(np.x), 0u, P.w - 1u);
  let cy = clamp(u32(np.y), 0u, P.h - 1u);
  atomicAdd(&dep[cy * P.w + cx], P.depositFx);
}
`;

export const DIFFUSE_WGSL = /* wgsl */ `
${PARAMS_WGSL}
@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var<storage, read> src: array<f32>;
@group(0) @binding(2) var<storage, read_write> dst: array<f32>;
@group(0) @binding(3) var<storage, read_write> dep: array<atomic<u32>>;
@group(0) @binding(4) var<storage, read_write> stepCounter: array<u32>;

var<workgroup> tile: array<f32, 324>; // 18 x 18

@compute @workgroup_size(16, 16)
fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) li: u32,
        @builtin(local_invocation_id) lid: vec3u) {
  let ox = i32(wg.x) * 16 - 1;
  let oy = i32(wg.y) * 16 - 1;
  for (var k = li; k < 324u; k = k + 256u) {
    let tx = i32(k % 18u);
    let ty = i32(k / 18u);
    let gx = clamp(ox + tx, 0, i32(P.w) - 1);
    let gy = clamp(oy + ty, 0, i32(P.h) - 1);
    let g = u32(gy) * P.w + u32(gx);
    tile[k] = src[g] + f32(atomicLoad(&dep[g])) / ${FX}.0;
  }
  workgroupBarrier();
  let x = u32(i32(wg.x) * 16) + lid.x;
  let y = u32(i32(wg.y) * 16) + lid.y;
  if (x >= P.w || y >= P.h) { return; }
  let b = (lid.y + 1u) * 18u + lid.x + 1u;
  let s = tile[b - 19u] + tile[b - 18u] + tile[b - 17u]
        + tile[b - 1u]  + tile[b]       + tile[b + 1u]
        + tile[b + 17u] + tile[b + 18u] + tile[b + 19u];
  dst[y * P.w + x] = (s / 9.0) * (1.0 - P.decay);
  if (x == 0u && y == 0u) { stepCounter[0] = stepCounter[0] + 1u; }
}
`;

// Writes the render-facing texture: R = trail mapped to 0..1, G = agents this step, A = 1.
// stamp >= 0 overwrites R with the stamp value (frame-ID test).
export const EXPORT_WGSL = /* wgsl */ `
${PARAMS_WGSL}
@group(0) @binding(0) var<uniform> P: Params;
@group(0) @binding(1) var<storage, read> trail: array<f32>;
@group(0) @binding(2) var outTex: texture_storage_2d<rgba16float, write>;

@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= P.w || gid.y >= P.h) { return; }
  let t = trail[gid.y * P.w + gid.x];
  var r = 1.0 - exp(-t * P.exportScale);
  if (P.stamp >= 0.0) { r = P.stamp; }
  textureStore(outTex, vec2i(gid.xy), vec4f(r, r, r, 1.0));
}
`;

export const MIP_WGSL = /* wgsl */ `
@group(0) @binding(0) var srcTex: texture_2d<f32>;
@group(0) @binding(1) var dstTex: texture_storage_2d<rgba16float, write>;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let d = textureDimensions(dstTex);
  if (gid.x >= d.x || gid.y >= d.y) { return; }
  let s = vec2i(gid.xy) * 2;
  let v = textureLoad(srcTex, s, 0) + textureLoad(srcTex, s + vec2i(1, 0), 0)
        + textureLoad(srcTex, s + vec2i(0, 1), 0) + textureLoad(srcTex, s + vec2i(1, 1), 0);
  textureStore(dstTex, vec2i(gid.xy), v * 0.25);
}
`;

// Test helper: fills one mip level with a constant (explicit-mip sampling test).
export const FILL_WGSL = /* wgsl */ `
@group(0) @binding(0) var<uniform> value: vec4f;
@group(0) @binding(1) var dstTex: texture_storage_2d<rgba16float, write>;
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let d = textureDimensions(dstTex);
  if (gid.x >= d.x || gid.y >= d.y) { return; }
  textureStore(dstTex, vec2i(gid.xy), value);
}
`;

// Raw WebGPU gel pass (the no-three comparison path): fullscreen triangle that shades the thickness texture.
export const RAW_GEL_WGSL = /* wgsl */ `
struct VsOut { @builtin(position) pos: vec4f, @location(0) uv: vec2f };
@vertex fn vs(@builtin(vertex_index) vi: u32) -> VsOut {
  var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  var o: VsOut;
  o.pos = vec4f(p[vi], 0.0, 1.0);
  o.uv = vec2f(p[vi].x * 0.5 + 0.5, 0.5 - p[vi].y * 0.5);
  return o;
}
@group(0) @binding(0) var tex: texture_2d<f32>;
@group(0) @binding(1) var samp: sampler;
@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  let t = textureSample(tex, samp, in.uv).r;
  let dx = textureSample(tex, samp, in.uv + vec2f(0.0007, 0.0)).r - t;
  let dy = textureSample(tex, samp, in.uv + vec2f(0.0, 0.0007)).r - t;
  let n = normalize(vec3f(-dx * 8.0, -dy * 8.0, 1.0));
  let l = normalize(vec3f(0.4, 0.5, 0.75));
  let diff = max(dot(n, l), 0.0) * 0.6 + 0.4;
  let gel = mix(vec3f(0.95, 0.93, 0.82), vec3f(0.98, 0.74, 0.12), t) * diff;
  let agar = vec3f(0.10, 0.09, 0.07);
  return vec4f(mix(agar, gel, smoothstep(0.02, 0.25, t)), 1.0);
}
`;
