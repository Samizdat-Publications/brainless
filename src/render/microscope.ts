// Microscope view (PLAN M7 task 6, DESIGN 9 "Microscope", QA shot S6): one plasmodial tube under a phase
// objective, seen through a round eyepiece. Its own scene and render pipeline on the look's renderer.
//
// Picture, in specimen micrometres (the tube runs along x, rotated by uRot on screen):
// - agar background, dim and cool (the dark bench palette); a faint phase halo outside the membrane;
// - the tube: Beer-Lambert path through a cylinder (pale lemon at the edges, amber in the thick middle),
//   a darker gel cortex (ectoplasm) with folds and fibrils along the axis, a wet bright inner rim, and the
//   endoplasm channel with a fine granular texture advected by the flow and faint drifting caustics;
// - instanced particles (fine granules, refractile droplets, vesicles; granules frozen in the cortex
//   gel) at real positions in the tube's circular cross-section. Each streams with the Poiseuille profile
//   of its radius, v = vc (1 - (r/re)^2), so a particle's speed depends on its depth too. True depth of
//   field: the circle of confusion grows with the distance from the focal plane, each sprite widens to
//   it and fades by area (energy kept). Motion blur stretches each sprite along the flow by its own speed
//   times the shutter, so time-compressed streaming reads as motion, not strobing.
// - composite: radial chromatic fringing, the eyepiece field stop with a coloured edge fringe and soft
//   falloff, cos^4 vignette, the iris (transitions), AgX, an imprint texture (reticle scale bar and
//   readout, drawn by microscope-control.ts), luminance grain and a 1/255 dither.
// Everything procedural is static in specimen space or moves with the flow, so nothing boils.
import * as THREE from 'three/webgpu';
import {
  attribute, uniform, float, vec2, vec3, vec4, sin, cos, abs, sqrt, exp, mix, smoothstep, clamp, max, min, length, pow, floor,
  positionLocal, positionWorld, cameraProjectionMatrix, cameraViewMatrix, varying, mx_noise_float, mx_worley_noise_float, texture,
  screenCoordinate, screenSize, pass, renderOutput, hash, dot,
} from 'three/tsl';
import type { UF } from './floor.ts';

type F = THREE.Node<'float'>;
type V2 = THREE.Node<'vec2'>;
type V3 = THREE.Node<'vec3'>;
// THREE.Color(hex) is already converted to linear working space (ColorManagement on).
const lin = (hex: number): V3 => { const c = new THREE.Color(hex); return vec3(c.r, c.g, c.b); };

export interface MicroUniforms {
  /** Screen pixels per specimen micrometre. */
  pxPerUm: UF;
  /** Tube axis angle on screen (radians). */
  rot: UF;
  /** Tube radius (um) and the wrap length of the particle field (um). */
  R0: UF;
  L: UF;
  /** Centreline displacement so far (um, signed) and the centreline velocity now (um/s, signed). */
  D: UF;
  vel: UF;
  /** Exposure time for motion blur (s). */
  shutter: UF;
  /** Oscillator phase (radians): drives the small peristaltic contraction of the tube wall. */
  phase: UF;
  /** Brownian clock (s; stops when the sim is paused). */
  time: UF;
  /** Focal plane (um from the tube axis), circle of confusion per um of defocus (px), extra defocus (px, focus pulls). */
  focusZ: UF;
  cocPerUm: UF;
  defocus: UF;
  /** 0 thin tube (paler) .. 1 thick trunk (deeper amber). */
  thick: UF;
  /** Offset along the tube (um) so each tube looks different. */
  seed: UF;
  /** Eyepiece: centre in screen px (top-left origin), field stop radius px, iris 0 shut .. 1 open, fade 0 .. 1. */
  center: THREE.UniformNode<'vec2', THREE.Vector2>;
  Rpx: UF;
  iris: UF;
  fade: UF;
  ca: UF;
  grain: UF;
  grainSeed: UF;
  /** Imprint rectangle (screen px, top-left origin) and its opacity. */
  imprintMin: THREE.UniformNode<'vec2', THREE.Vector2>;
  imprintSize: THREE.UniformNode<'vec2', THREE.Vector2>;
  imprintAlpha: UF;
}

/** Particle kinds (attribute aS.y). */
export const enum Kind { Granule = 0, Droplet = 1, Vesicle = 2, Cortex = 3 }

/** Seeded PRNG (mulberry32). */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Mean radius (fraction of the tube radius) of the endoplasm channel; the cortex fills the rest. */
const ENDO = 0.7;

/**
 * Particle field: aP = (x0 um fraction of L, y, z in tube radii, seed), aS = (size um, kind, Brownian amp um, Brownian rate Hz).
 * Sorted far to near so premultiplied blending composes correctly (depth never changes).
 */
export function makeParticles(seed: number, counts = { granule: 18000, droplet: 1400, vesicle: 140, cortex: 3200 }): { aP: Float32Array; aS: Float32Array; n: number } {
  const r = rng(seed);
  const rows: number[][] = [];
  const disk = (r0: number, r1: number): [number, number] => {
    // Uniform in an annulus of the circular cross-section.
    const t = r() * Math.PI * 2; const rr = Math.sqrt(r0 * r0 + r() * (r1 * r1 - r0 * r0));
    return [rr * Math.cos(t), rr * Math.sin(t)];
  };
  for (let i = 0; i < counts.granule; i++) { const [y, z] = disk(0, ENDO * 0.98); rows.push([r(), y, z, r(), 0.9 + r() * r() * 2.2, Kind.Granule, 0.18 + r() * 0.22, 1.2 + r() * 2.5]); }
  for (let i = 0; i < counts.droplet; i++) { const [y, z] = disk(0, ENDO * 0.96); rows.push([r(), y, z, r(), 1.4 + r() * 1.8, Kind.Droplet, 0.12 + r() * 0.15, 0.8 + r() * 1.5]); }
  for (let i = 0; i < counts.vesicle; i++) { const [y, z] = disk(0, ENDO * 0.85); rows.push([r(), y, z, r(), 3.5 + r() * r() * 7.5, Kind.Vesicle, 0.08 + r() * 0.1, 0.5 + r()]); }
  for (let i = 0; i < counts.cortex; i++) { const [y, z] = disk(ENDO * 1.04, 0.97); rows.push([r(), y, z, r(), 0.6 + r() * 1.2, Kind.Cortex, 0.05, 0.6 + r()]); }
  rows.sort((a, b) => b[2]! - a[2]!);
  const n = rows.length;
  const aP = new Float32Array(n * 4); const aS = new Float32Array(n * 4);
  rows.forEach((row, i) => { aP.set(row.slice(0, 4), i * 4); aS.set(row.slice(4, 8), i * 4); });
  return { aP, aS, n };
}

export class MicroscopeView {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.OrthographicCamera;
  readonly U: MicroUniforms;
  readonly pipeline: THREE.RenderPipeline;
  readonly imprint: THREE.CanvasTexture;
  readonly imprintCanvas: HTMLCanvasElement;
  private bg: THREE.Mesh;
  private parts: THREE.Mesh;
  private w = 1; private h = 1;

  constructor(private readonly renderer: THREE.WebGPURenderer, width: number, height: number, seed = 7) {
    this.U = {
      pxPerUm: uniform(3), rot: uniform(0), R0: uniform(150), L: uniform(600), D: uniform(0), vel: uniform(0), shutter: uniform(1 / 90), phase: uniform(0), time: uniform(0),
      focusZ: uniform(0), cocPerUm: uniform(0.35), defocus: uniform(0), thick: uniform(0.7), seed: uniform(0),
      center: uniform(new THREE.Vector2(width / 2, height / 2)), Rpx: uniform(height * 0.47), iris: uniform(1), fade: uniform(1), ca: uniform(0.004), grain: uniform(0.022), grainSeed: uniform(0),
      imprintMin: uniform(new THREE.Vector2(0, 0)), imprintSize: uniform(new THREE.Vector2(1, 1)), imprintAlpha: uniform(1),
    };
    this.camera = new THREE.OrthographicCamera(-width / 2, width / 2, height / 2, -height / 2, -10, 10);
    this.camera.position.z = 5;
    this.scene.background = new THREE.Color(0x000000);
    this.bg = this.makeBackground();
    this.scene.add(this.bg);
    this.parts = this.makeParticleMesh(seed);
    this.scene.add(this.parts);
    this.imprintCanvas = document.createElement('canvas');
    this.imprintCanvas.width = 4; this.imprintCanvas.height = 4;
    this.imprint = new THREE.CanvasTexture(this.imprintCanvas);
    this.imprint.colorSpace = THREE.NoColorSpace;
    this.imprint.minFilter = THREE.LinearFilter; this.imprint.magFilter = THREE.LinearFilter; this.imprint.generateMipmaps = false;
    this.imprint.flipY = false;
    this.pipeline = this.makePipeline();
    this.setSize(width, height);
  }

  // ---------- shared tube geometry (um) ----------
  /** Centreline offset (um) along x: a gentle meander. */
  private yc(x: F): F {
    const R = this.U.R0;
    return sin(x.mul(0.0061).add(1.3)).mul(R.mul(0.05)).add(sin(x.mul(0.0173).add(0.4)).mul(R.mul(0.016)));
  }
  /** Local radius (um): slow width variation times the peristaltic contraction (about 2%). */
  private radius(x: F): F {
    const U = this.U;
    const vary = float(1).add(sin(x.mul(0.0093).add(2.1)).mul(0.03)).add(sin(x.mul(0.031).add(0.6)).mul(0.012));
    const contract = float(1).add(sin(U.phase.sub(x.mul(0.0011))).mul(0.018));
    return U.R0.mul(vary).mul(contract);
  }
  /** Inner edge of the cortex (fraction of the radius): folds and invaginations. */
  private endo(x: F): F {
    return float(ENDO).add(mx_noise_float(vec2(x.mul(0.009), 3.7)).mul(0.06)).add(mx_noise_float(vec2(x.mul(0.031), 1.3)).mul(0.025)).add(mx_noise_float(vec2(x.mul(0.09), 5.9)).mul(0.008));
  }

  private makeBackground(): THREE.Mesh {
    const U = this.U;
    const mat = new THREE.MeshBasicNodeMaterial();
    mat.depthTest = false; mat.depthWrite = false;
    const p = positionWorld.xy;
    const c = cos(U.rot); const s = sin(U.rot);
    // Specimen um: rotate by -rot, divide by the scale; seed shifts along the tube.
    const sx = p.x.mul(c).add(p.y.mul(s)).div(U.pxPerUm).add(U.seed);
    const sy = p.x.mul(s).negate().add(p.y.mul(c)).div(U.pxPerUm);
    const yc = this.yc(sx); const R = this.radius(sx);
    const u = sy.sub(yc).div(R);
    const au = abs(u);
    const pxU = float(1).div(R.mul(U.pxPerUm)); // one screen px in tube radii
    const inside = float(1).sub(smoothstep(float(1).sub(pxU.mul(1.2)), float(1).add(pxU.mul(1.2)), au));
    const path = sqrt(max(float(1).sub(u.mul(u)), float(0)));
    const re = this.endo(sx);
    const cortexW = pxU.mul(1.5).add(0.02);
    const cortex = smoothstep(re.sub(cortexW), re.add(cortexW), au);

    // Agar: dim and cool (ART_BIBLE agar under the lamp), a faint defocused texture and a few out-of-focus specks (static).
    const agarBase = lin(0x34434a);
    const blot = mx_noise_float(vec2(sx.mul(0.004), sy.mul(0.004))).mul(0.08).add(mx_noise_float(vec2(sx.mul(0.017), sy.mul(0.017).add(9.0))).mul(0.035));
    const speck = smoothstep(0.82, 0.97, mx_noise_float(vec2(sx.mul(0.03).add(4.0), sy.mul(0.03)))).mul(0.18);
    // Phase halo: a soft bright fringe just outside the membrane (positive phase contrast).
    const outD = max(au.sub(1), float(0)).mul(R);
    const outside = float(1).sub(inside);
    const halo = exp(outD.div(-7.0)).mul(0.55).add(exp(outD.div(-45.0)).mul(0.18)).mul(outside);
    // Light the gel scatters onto the agar beside it: a warm glow that makes the tube read as lit from within.
    const scatter = exp(outD.div(R.mul(-0.35))).mul(outside).mul(0.05);
    const agar = agarBase.mul(float(1).add(blot).sub(speck)).add(lin(0xdfe4dc).mul(halo).mul(0.16)).add(lin(0xf2b84a).mul(scatter));

    // Tube light: lamp light through the gel (Beer-Lambert, blue absorbed fastest). Sigma is set so the
    // edges glow pale lemon, the middle amber (#E8A317) and the cortex deep amber (ART_BIBLE backlit gel).
    const lamp = lin(0xfff3dc);
    const thickK = mix(float(0.85), float(1.15), U.thick);
    const sigma = vec3(0.21, 1.02, 4.6).mul(thickK);
    // The flow profile at this point (Poiseuille, zero in the cortex gel).
    const endoU = clamp(au.div(re), 0.0, 1.0);
    const prof = float(1).sub(endoU.mul(endoU)).mul(float(1).sub(cortex));
    // Fine granular texture advected with the flow, motion blurred over the shutter (4 taps).
    const fscale = min(float(0.5), U.pxPerUm.mul(0.24));
    const dx = U.vel.mul(prof).mul(U.shutter);
    const adv = sx.sub(U.D.mul(prof));
    const grainAt = (k: number): F => mx_noise_float(vec3(adv.sub(dx.mul(k)).mul(fscale), sy.mul(fscale), float(1.7)));
    const fine = grainAt(-0.375).add(grainAt(-0.125)).add(grainAt(0.125)).add(grainAt(0.375)).mul(0.25);
    const fine2 = mx_noise_float(vec3(adv.mul(fscale.mul(0.3)), sy.mul(fscale.mul(0.3)), float(5.1)));
    // Caustics: a faint bright web drifting with the endoplasm at half speed.
    const cw = mx_worley_noise_float(vec2(sx.sub(U.D.mul(prof).mul(0.5)).mul(0.024), sy.mul(0.024)));
    const caust = smoothstep(0.42, 0.0, cw).mul(smoothstep(0.0, 0.12, cw));
    const endoOD = path.mul(1.3).add(fine.mul(0.24)).add(fine2.mul(0.14)).sub(0.12);
    const endoCol = lamp.mul(exp(sigma.mul(endoOD).negate())).mul(float(1).add(caust.mul(0.24).mul(float(1).sub(cortex))));
    // Cortex: denser gel, deeper amber, fibrils along the axis, creases and fold shading.
    const fib = mx_noise_float(vec2(sx.mul(0.011), u.mul(16.0))).mul(0.5).add(mx_noise_float(vec2(sx.mul(0.045), u.mul(42.0).add(3.0))).mul(0.3));
    const crease = pow(float(1).sub(abs(mx_noise_float(vec2(sx.mul(0.006).add(u.mul(0.9)), au.mul(2.2).add(7.0))))), float(10)).mul(0.5);
    const fold = mx_noise_float(vec2(sx.mul(0.0075), au.mul(3.0).add(1.0)));
    const cortexOD = path.mul(0.7).add(0.78).add(fib.mul(0.3)).add(fold.mul(0.08)).add(crease.mul(0.3)).sub(smoothstep(0.8, 1.0, au).mul(0.25));
    const cortexCol = lamp.mul(exp(sigma.mul(cortexOD).negate()));
    // The boundary between sol and gel: a faint bright phase line on the endoplasm side.
    const solEdge = exp(au.sub(re).div(0.012).pow(2).negate()).mul(0.07).mul(mx_noise_float(vec2(sx.mul(0.03), 8.0)).mul(0.5).add(0.6));
    // Inner rim: light bent by the curved wet membrane collects just inside it.
    const rim = exp(au.sub(0.945).div(0.03).pow(2).negate()).mul(0.12);
    // The membrane itself: a thin darker line at the edge.
    const membrane = exp(au.sub(0.993).div(0.01).pow(2).negate()).mul(0.55);
    // Wet sheen: the desk lamp (upper left) glints along the upper wall, broken up by the membrane's relief.
    const sheenN = mx_noise_float(vec2(sx.mul(0.02), 2.0)).mul(0.5).add(0.5);
    const sheen = exp(u.sub(0.8).div(0.07).pow(2).negate()).mul(smoothstep(0.25, 0.85, sheenN)).mul(0.12);
    // Oblique condenser light (upper left): a relief shading across the cylinder, so the tube reads round.
    const nDotL = u.mul(0.42).add(path.mul(0.78));
    const relief = mix(float(0.72), float(1.12), clamp(nDotL, 0.0, 1.0));
    const tube = mix(endoCol, cortexCol, cortex).mul(relief).mul(float(1).sub(membrane)).add(lin(0xfff0c8).mul(rim.add(solEdge).add(sheen)));
    const col = mix(agar, tube, inside);
    mat.colorNode = vec4(col, 1);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
    m.frustumCulled = false;
    m.renderOrder = 0;
    return m;
  }

  private makeParticleMesh(seed: number): THREE.Mesh {
    const U = this.U;
    const { aP, aS, n } = makeParticles(seed);
    const geo = new THREE.InstancedBufferGeometry();
    const quad = new THREE.PlaneGeometry(2, 2);
    geo.index = quad.index;
    geo.setAttribute('position', quad.getAttribute('position'));
    geo.setAttribute('aP', new THREE.InstancedBufferAttribute(aP, 4));
    geo.setAttribute('aS', new THREE.InstancedBufferAttribute(aS, 4));
    geo.instanceCount = n;
    const P = attribute<'vec4'>('aP', 'vec4'); const S = attribute<'vec4'>('aS', 'vec4');
    const kind = S.y;
    const isCortex = smoothstep(2.5, 2.6, kind);
    const re = float(ENDO);
    const rN = length(vec2(P.y, P.z));
    const prof = max(float(1).sub(rN.div(re).pow(2)), float(0)).mul(float(1).sub(isCortex));
    // Brownian jitter: two smooth sines per axis at the particle's own rates (never strobes).
    const t = U.time.mul(S.w);
    const ph = P.w.mul(6.2831);
    const bx = sin(t.add(ph)).add(sin(t.mul(1.73).add(ph.mul(2.0))).mul(0.6)).mul(S.z);
    const by = cos(t.mul(1.31).add(ph.mul(3.0))).add(sin(t.mul(2.11).add(ph)).mul(0.5)).mul(S.z);
    // Along the tube: streaming displacement, wrapped into [-L/2, L/2).
    const raw = P.x.mul(U.L).add(U.D.mul(prof)).add(bx);
    const half = U.L.mul(0.5);
    const wrapped = raw.add(half).sub(floor(raw.add(half).div(U.L)).mul(U.L)).sub(half);
    const sxs = wrapped.add(U.seed);
    const R = this.radius(sxs);
    const yUm = this.yc(sxs).add(P.y.mul(R)).add(by);
    const zUm = P.z.mul(R);
    const sizePx = max(S.x.mul(U.pxPerUm), float(2.2));
    const core = sizePx.mul(0.5);
    const coc = abs(zUm.sub(U.focusZ)).mul(U.cocPerUm).add(U.defocus);
    const rEff = sqrt(core.mul(core).add(coc.mul(coc)));
    const speedPx = abs(U.vel.mul(prof)).mul(U.pxPerUm);
    const stretch = speedPx.mul(U.shutter);
    const extX = rEff.add(coc.mul(0.8)).add(stretch.mul(0.5)).add(4.0);
    const extY = rEff.add(coc.mul(0.8)).add(4.0);
    const c = cos(U.rot); const s = sin(U.rot);
    const lx = positionLocal.x.mul(extX); const ly = positionLocal.y.mul(extY);
    const cx = wrapped.mul(U.pxPerUm); const cy = yUm.mul(U.pxPerUm);
    // Specimen (x along the tube) to screen: rotate by rot.
    const wx = cx.add(lx).mul(c).sub(cy.add(ly).mul(s));
    const wy = cx.add(lx).mul(s).add(cy.add(ly).mul(c));
    const mat = new THREE.MeshBasicNodeMaterial();
    mat.transparent = true; mat.depthTest = false; mat.depthWrite = false;
    mat.blending = THREE.CustomBlending;
    mat.blendSrc = THREE.OneFactor; mat.blendDst = THREE.OneMinusSrcAlphaFactor;
    mat.blendSrcAlpha = THREE.OneFactor; mat.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;
    mat.vertexNode = cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(wx, wy, 0, 1));
    const vL = varying(vec2(lx, ly));
    const vSt = varying(stretch);
    const vCore = varying(core);
    const vCoc = varying(coc);
    const vKind = varying(kind);
    const vSeed = varying(P.w);
    const vProf = varying(prof);
    // Fragment: distance to the motion segment.
    const d = length(vec2(max(abs(vL.x).sub(vSt.mul(0.5)), float(0)), vL.y));
    const rE = sqrt(vCore.mul(vCore).add(vCoc.mul(vCoc)));
    const focus = vCore.div(vCore.add(vCoc)); // 1 in focus .. 0 far out
    const soft = vCoc.mul(0.7).add(0.9);
    const disc = float(1).sub(smoothstep(rE.sub(soft), rE.add(soft.mul(0.6)), d));
    // Energy: the same absorbed light spread over the defocused, stretched footprint.
    // (Raised to 0.6 rather than 1: a strict energy split makes defocused particles vanish; real bokeh stays visible.)
    const energy = vCore.div(rE).pow(2).mul(vCore.mul(2).div(vCore.mul(2).add(vSt))).clamp(0.02, 1).pow(0.6);
    const ring = (rad: F, w: F): F => exp(d.sub(rad).div(w).pow(2).negate());
    const k0 = float(1).sub(smoothstep(0.5, 0.6, vKind)); // granule
    const k1 = smoothstep(0.5, 0.6, vKind).mul(float(1).sub(smoothstep(1.5, 1.6, vKind))); // droplet
    const k2 = smoothstep(1.5, 1.6, vKind).mul(float(1).sub(smoothstep(2.5, 2.6, vKind))); // vesicle
    const k3 = smoothstep(2.5, 2.6, vKind); // cortex granule
    const tint = mix(float(0.85), float(1.15), vSeed);
    // Granules: dark amber absorbers with a bright phase halo when in focus.
    const gA = disc.mul(energy).mul(0.78).mul(focus.mul(0.6).add(0.4));
    // Oblique light: the halo is brighter on the upper-left side, a dark crescent on the other (relief).
    const side = dot(vL.div(max(length(vL), float(1e-3))), vec2(-0.6, 0.8));
    const gHalo = ring(rE.add(1.3), float(1.1)).mul(focus).mul(0.3).mul(vCore.div(vCore.add(vSt))).mul(side.mul(0.7).add(0.5).clamp(0, 1.2));
    // Droplets: bright refractile centre, dark rim in focus.
    const dCore = float(1).sub(smoothstep(float(0), rE.mul(0.8), d)).mul(energy).mul(1.6);
    const dRim = ring(rE, max(float(0.8), vCoc.mul(0.6))).mul(mix(float(0.15), float(0.55), focus)).mul(energy.sqrt());
    // Vesicles: clear bubbles, a thin dark rim, a faint bright interior and a lamp highlight up and left.
    const vRim = ring(rE.mul(0.93), max(float(1.1), vCoc.mul(0.5).add(rE.mul(0.05)))).mul(mix(float(0.1), float(0.55), focus));
    const vIn = disc.mul(0.1).add(ring(rE.mul(0.8), max(float(1.2), rE.mul(0.1))).mul(0.18).mul(focus));
    const hl = exp(length(vL.sub(vec2(rE.mul(-0.35), rE.mul(0.38)))).div(max(rE.mul(0.16), float(0.8))).pow(2).negate()).mul(focus).mul(0.5);
    const alpha = gA.mul(k0).add(gA.mul(0.55).mul(k3)).add(dRim.mul(k1)).add(vRim.mul(k2)).clamp(0, 0.95);
    // Absorbers keep the pigment's hue: dense granules read deep amber, never grey or brown.
    const absorbCol = mix(lin(0x7a3a00), lin(0xa65a04), vSeed).mul(0.42);
    const warmWhite = lin(0xfff0c8);
    const lemon = lin(0xffe27a);
    const emit = warmWhite.mul(gHalo.mul(k0).add(vIn.add(hl).mul(k2))).add(lemon.mul(dCore.mul(k1).mul(0.9))).mul(tint).mul(0.55);
    const prem = absorbCol.mul(alpha).add(emit);
    void vProf;
    mat.fragmentNode = vec4(prem, alpha);
    const m = new THREE.Mesh(geo, mat);
    m.frustumCulled = false;
    m.renderOrder = 1;
    return m;
  }

  private makePipeline(): THREE.RenderPipeline {
    const U = this.U;
    const pipeline = new THREE.RenderPipeline(this.renderer);
    pipeline.outputColorTransform = false;
    const sp = pass(this.scene, this.camera);
    const tex = sp.getTextureNode('output');
    const px = screenCoordinate.xy;
    const q = px.sub(U.center);
    const r = length(q);
    const rn = r.div(U.Rpx);
    // Radial chromatic fringing, growing toward the edge of the field.
    const k = U.ca.mul(smoothstep(0.55, 1.0, rn).pow(2));
    const toUv = (o: V2) => o.div(screenSize);
    // (Blue magnified slightly more than red: the warm fringe sits on the outer side of bright edges, never green.)
    const cR = tex.sample(toUv(px.sub(q.mul(k)))).r;
    const cG = tex.sample(toUv(px)).g;
    const cB = tex.sample(toUv(px.add(q.mul(k)))).b;
    // Field stop: the iris radius, a soft edge and a coloured fringe (red just inside, blue outside).
    const soft = U.Rpx.mul(0.012).add(1.5);
    const stop = mix(soft.mul(-1.1), U.Rpx, U.iris);
    const edge = (scale: number) => float(1).sub(smoothstep(stop.mul(scale).sub(soft), stop.mul(scale).add(soft), r));
    const mask = vec3(edge(1.004), edge(1.0), edge(0.994));
    const vig = float(1).sub(pow(clamp(rn, 0.0, 1.0), float(2.6)).mul(0.42));
    const field = vec3(cR, cG, cB).mul(mask).mul(vig);
    // Outside the stop: the dark eyepiece barrel, never pure black, with a faint glint ring.
    // The rubber eyecup around it: a dark warm grey ring catching a soft reflection of the lamp at upper left.
    const cupR = r.div(U.Rpx);
    const cup = smoothstep(1.0, 1.04, cupR).mul(smoothstep(1.42, 1.12, cupR));
    const qn = q.div(max(r, float(1)));
    const lampSide = clamp(dot(qn, vec2(-0.62, -0.78)), 0.0, 1.0).pow(3);
    const barrel = lin(0x0b0e11).mul(0.6)
      .add(lin(0x2a241c).mul(cup).mul(0.25))
      .add(lin(0xffd8a0).mul(cup).mul(lampSide).mul(exp(cupR.sub(1.1).div(0.07).pow(2).negate())).mul(0.06))
      .add(lin(0x6a5a44).mul(exp(r.sub(stop.mul(1.03)).div(U.Rpx.mul(0.012)).pow(2).negate()).mul(0.05)));
    const hdr = field.add(barrel.mul(float(1).sub(mask.g))).mul(U.fade);
    // Colours are authored as displayed linear values; only a soft shoulder above 0.75 (keeps hue, no toe).
    const e = max(hdr.sub(0.75), vec3(0));
    const shoulder = hdr.sub(e).add(e.div(e.mul(4).add(1)));
    const ldr = renderOutput(vec4(shoulder, 1), THREE.NoToneMapping, THREE.SRGBColorSpace);
    // Imprint (reticle scale bar and readout): premultiplied, in display space, inside the open field only.
    const iuv = px.sub(U.imprintMin).div(U.imprintSize);
    const inRect = smoothstep(0.0, 0.002, iuv.x).mul(smoothstep(1.0, 0.998, iuv.x)).mul(smoothstep(0.0, 0.002, iuv.y)).mul(smoothstep(1.0, 0.998, iuv.y));
    const im = texture(this.imprint, clamp(iuv, 0.0, 1.0));
    const vis = inRect.mul(U.imprintAlpha).mul(U.fade).mul(mask.g);
    const withImprint = ldr.rgb.mul(float(1).sub(im.a.mul(vis))).add(im.rgb.mul(vis));
    // Grain on luminance (mid tones) and a triangular 1/255 dither.
    const pix = floor(px);
    const n1 = hash(pix.x.add(pix.y.mul(7919.0)).add(U.grainSeed.mul(104729.0)));
    const n2 = hash(pix.x.mul(13.0).add(pix.y.mul(3571.0)).add(U.grainSeed.mul(15485.0)).add(0.5));
    const lum = dot(withImprint, vec3(0.2126, 0.7152, 0.0722));
    const mid = clamp(float(1).sub(lum.sub(0.4).abs().mul(1.6)), 0.25, 1.0);
    const g = n1.sub(0.5).mul(U.grain).mul(mid);
    const dither = n1.add(n2).sub(1.0).div(255.0);
    pipeline.outputNode = vec4(max(withImprint.add(g).add(dither), vec3(0)), 1);
    return pipeline;
  }

  setSize(w: number, h: number): void {
    this.w = w; this.h = h;
    const c = this.camera;
    c.left = -w / 2; c.right = w / 2; c.top = h / 2; c.bottom = -h / 2;
    c.updateProjectionMatrix();
    this.bg.scale.set(w, h, 1);
    this.U.center.value.set(w / 2, h / 2);
    this.U.Rpx.value = h * 0.465;
  }

  get size(): { w: number; h: number } { return { w: this.w, h: this.h }; }

  render(): void { this.pipeline.render(); }

  dispose(): void {
    this.pipeline.dispose();
    this.imprint.dispose();
    for (const m of [this.bg, this.parts]) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); }
  }
}
