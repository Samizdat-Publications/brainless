// Fruiting bodies for the sporulation event (ART_AUDIO A11, DESIGN 7: rare and beautiful; target
// ART_BIBLE SF6-01). Three procedural sporangium variants from tools/blender/build_fruiting.py
// (assets/fruiting/fruiting.glb): a thin amber-brown stalk flaring into a foot on the agar, carrying
// a dark lobed spore head with a faint oil-slick iridescence.
//
// One InstancedMesh per variant and part (stalk, head). `grow(points)` plants one body at each dish
// point and grows it in over a few seconds: the stalk rises first, then the head swells at its tip,
// both fading in (per-instance opacity), so nothing pops. `clear()` removes them all. `update(dt)`
// advances the growth (call once per frame; it is a no-op once everything is grown).
//
// Dish units: x right, y down, 0..1 across the field; world x = x - 0.5, z = y - 0.5, on AGAR_TOP.
import * as THREE from 'three/webgpu';
import { attribute, float, mix, normalView, positionViewDirection, dot, abs, pow, vec3 } from 'three/tsl';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import fruitingUrl from '../../assets/fruiting/fruiting.glb?url';
import { AGAR_TOP } from './floor.ts';

/** World units per millimetre (the field is about 96 mm across). */
const MM = 1 / 96;
/** Instances per variant and part. */
/** How far each body leans toward the camera (0 = upright in the world, 1 = stalk pointing at the lens). */
const VIEW_LEAN = 0.7;
const CAP = 256;

export interface FruitPoint { x: number; y: number }
export interface FruitingOptions {
  /** Seconds (real time) from first sight to fully grown. */
  growSeconds?: number;
  /** Extra random delay before each body starts, up to this many seconds. */
  stagger?: number;
  /** Size multiplier (1 = about 1.5 to 2.3 mm tall, the species' real range). */
  scale?: number;
  seed?: number;
}

interface Body {
  variant: number;
  slot: number;
  pos: THREE.Vector3;
  rot: THREE.Quaternion;
  k: number;
  delay: number;
  t: number;
  done: boolean;
  /** Its final (grown) state has been written. */
  written: boolean;
}

interface Part { mesh: THREE.InstancedMesh; fade: THREE.InstancedBufferAttribute }
interface Variant { stalk: Part; head: Part; anchor: THREE.Vector3; used: number }

const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

function mulberry(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Stalk: translucent amber-brown, glossy, slightly lighter at grazing angles (rim light catches it). */
function stalkMaterial(): THREE.MeshPhysicalNodeMaterial {
  const m = new THREE.MeshPhysicalNodeMaterial({ roughness: 0.38, metalness: 0, clearcoat: 0.6, clearcoatRoughness: 0.25, sheen: 0.4, sheenRoughness: 0.4, sheenColor: new THREE.Color(0xc98a3a) });
  const facing = abs(dot(normalView, positionViewDirection));
  m.colorNode = mix(vec3(0.42, 0.24, 0.08), vec3(0.09, 0.05, 0.02), pow(facing, float(0.7)));
  m.transparent = true;
  m.opacityNode = attribute<'float'>('fruitFade', 'float');
  return m;
}

/** Head: near-black, granular, with a thin-film sheen (iridescence) and a soft clearcoat glint. */
function headMaterial(): THREE.MeshPhysicalNodeMaterial {
  const m = new THREE.MeshPhysicalNodeMaterial({
    color: 0x1a1512, roughness: 0.42, metalness: 0,
    iridescence: 0.55, iridescenceIOR: 1.45, iridescenceThicknessRange: [180, 520],
    clearcoat: 0.35, clearcoatRoughness: 0.3, specularIntensity: 0.8,
  });
  m.transparent = true;
  m.opacityNode = attribute<'float'>('fruitFade', 'float');
  return m;
}

export class FruitingLayer {
  readonly group = new THREE.Group();
  /** Resolves when the meshes are loaded (grow() calls made before then are queued). */
  readonly ready: Promise<void>;
  private readonly variants: Variant[] = [];
  private readonly bodies: Body[] = [];
  private pending: FruitPoint[][] = [];
  private readonly growSeconds: number;
  private readonly stagger: number;
  private readonly scale: number;
  private readonly rand: () => number;
  private readonly m = new THREE.Matrix4();
  private readonly s = new THREE.Vector3();
  private readonly p = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();

  constructor(opts: FruitingOptions = {}) {
    this.group.name = 'fruiting';
    this.growSeconds = opts.growSeconds ?? 5;
    this.stagger = opts.stagger ?? 1.6;
    this.scale = opts.scale ?? 1;
    this.rand = mulberry(opts.seed ?? 7);
    const stalkMat = stalkMaterial();
    const headMat = headMaterial();
    this.ready = new GLTFLoader().loadAsync(fruitingUrl).then((gltf) => {
      for (let i = 1; ; i++) {
        const st = gltf.scene.getObjectByName(`fb${i}_stalk`) as THREE.Mesh | undefined;
        const hd = gltf.scene.getObjectByName(`fb${i}_head`) as THREE.Mesh | undefined;
        if (!st?.isMesh || !hd?.isMesh) break;
        const anchor = hd.position.clone().sub(st.position);
        this.variants.push({ stalk: this.part(st.geometry, stalkMat), head: this.part(hd.geometry, headMat), anchor, used: 0 });
      }
      if (this.variants.length === 0) throw new Error('fruiting.glb has no fb<N>_stalk / fb<N>_head pairs');
      const queued = this.pending; this.pending = [];
      for (const pts of queued) this.grow(pts);
    });
  }

  private part(geo: THREE.BufferGeometry, mat: THREE.Material): Part {
    const g = geo.clone();
    const fade = new THREE.InstancedBufferAttribute(new Float32Array(CAP), 1);
    fade.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('fruitFade', fade);
    const mesh = new THREE.InstancedMesh(g, mat, CAP);
    mesh.count = 0;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(mesh);
    return { mesh, fade };
  }

  /** Bodies planted (growing or grown). */
  get count(): number { return this.bodies.length; }
  /** True while any body is still growing. */
  get growing(): boolean { return this.bodies.some((b) => !b.done) || this.pending.length > 0; }

  /** Plants a fruiting body at each dish point; they grow in over the next few seconds. */
  grow(points: readonly FruitPoint[]): void {
    if (this.variants.length === 0) { this.pending.push([...points]); return; }
    const up = new THREE.Vector3(0, 1, 0);
    for (const pt of points) {
      const variant = Math.floor(this.rand() * this.variants.length);
      const v = this.variants[variant]!;
      if (v.used >= CAP) continue;
      const yaw = this.rand() * Math.PI * 2;
      const tiltAxis = new THREE.Vector3(Math.cos(yaw + 1.3), 0, Math.sin(yaw + 1.3));
      const rot = new THREE.Quaternion().setFromAxisAngle(up, yaw).premultiply(new THREE.Quaternion().setFromAxisAngle(tiltAxis, (this.rand() - 0.5) * 0.25));
      this.bodies.push({
        variant, slot: v.used++, rot,
        pos: new THREE.Vector3(pt.x - 0.5, AGAR_TOP, pt.y - 0.5),
        k: this.scale * MM * (0.82 + this.rand() * 0.36),
        delay: this.rand() * this.stagger, t: 0, done: false, written: false,
      });
      v.stalk.mesh.count = v.used; v.head.mesh.count = v.used;
    }
    this.write(true);
  }

  /** Removes every fruiting body. */
  clear(): void {
    this.bodies.length = 0;
    this.pending = [];
    for (const v of this.variants) { v.used = 0; v.stalk.mesh.count = 0; v.head.mesh.count = 0; }
  }

  /** Advances growth by dt real seconds. */
  /**
   * Viewer lean (O8). The modelled stalks stand straight up, but in Macro the camera looks almost straight
   * down from close by, so perspective throws every head far out from its foot and the bodies read as
   * keeled over. Each body leans part of the way toward the camera (VIEW_LEAN), so on screen the head sits
   * near its foot over a short stalk, as a long macro lens would show it. Pass the camera's world position.
   */
  private viewer = new THREE.Vector3(0, 10, 0);
  private viewerSet = false;
  setViewer(cam: THREE.Vector3): void {
    if (this.viewerSet && cam.distanceToSquared(this.viewer) < 1e-8) return;
    this.viewer.copy(cam); this.viewerSet = true;
    if (this.bodies.length) this.write(true);
  }

  private leanFor(pos: THREE.Vector3, base: THREE.Quaternion): THREE.Quaternion {
    if (!this.viewerSet) return base;
    const to = this.viewer.clone().sub(pos).normalize();
    const lean = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), to);
    return new THREE.Quaternion().slerp(lean, VIEW_LEAN).multiply(base);
  }

  update(dt: number): void {
    if (!this.bodies.some((b) => !b.done)) return;
    for (const b of this.bodies) {
      if (b.done) continue;
      if (b.delay > 0) { b.delay -= dt; continue; }
      b.t = Math.min(1, b.t + dt / this.growSeconds);
      if (b.t >= 1) b.done = true;
    }
    this.write(false);
  }

  /** Writes instance matrices and fades for every body (all = also the finished ones). */
  private write(all: boolean): void {
    const touched = new Set<number>();
    for (const b of this.bodies) {
      if (!all && b.written) continue;
      if (b.done) b.written = true;
      const v = this.variants[b.variant]!;
      const t = b.t;
      // Stalk rises first (height leads width), then the head swells at the tip.
      const gh = Math.max(0.02, smooth(0, 0.6, t));
      const gw = 0.45 + 0.55 * smooth(0, 0.5, t);
      const hs = Math.max(0.02, smooth(0.35, 1, t));
      const fadeStalk = smooth(0, 0.25, t);
      const fadeHead = smooth(0.35, 0.6, t);
      // Stalk: T(pos) R S(k*gw, k*gh, k*gw)
      this.s.set(b.k * gw, b.k * gh, b.k * gw);
      const rot = this.leanFor(b.pos, b.rot);
      this.m.compose(b.pos, rot, this.s);
      v.stalk.mesh.setMatrixAt(b.slot, this.m);
      v.stalk.fade.setX(b.slot, fadeStalk);
      // Head: centred on wherever the grown stalk carries the anchor point.
      this.p.copy(v.anchor).multiply(this.s).applyQuaternion(rot).add(b.pos);
      this.q.copy(rot);
      this.m.compose(this.p, this.q, this.s.setScalar(b.k * hs));
      v.head.mesh.setMatrixAt(b.slot, this.m);
      v.head.fade.setX(b.slot, fadeHead);
      touched.add(b.variant);
    }
    for (const i of touched) {
      const v = this.variants[i]!;
      for (const part of [v.stalk, v.head]) { part.mesh.instanceMatrix.needsUpdate = true; part.fade.needsUpdate = true; }
    }
  }

  dispose(): void {
    for (const v of this.variants) for (const part of [v.stalk, v.head]) { part.mesh.geometry.dispose(); part.mesh.dispose(); }
    this.group.removeFromParent();
  }
}
