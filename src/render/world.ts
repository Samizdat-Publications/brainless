// The look scene: lights, environment, dish floor (agar + gel), glass, lid, light box, food,
// bench, camera rig and post. Views: Bench, Macro, Light box (DESIGN 9). Everything that eases
// (camera, light-box transition) is driven from update(dtReal).
import * as THREE from 'three/webgpu';
import { makeFloor, AGAR_TOP, type FloorUniforms } from './floor.ts';
import { makeDish, makeLightBox, type DishUniforms } from './dish.ts';
import { makePost, type PostUniforms } from './post.ts';
import { makeBench, type Bench } from './bench.ts';
import { FoodLayer } from './food.ts';

export type ViewName = 'bench' | 'macro';

export interface CameraPose { pos: THREE.Vector3; target: THREE.Vector3; fov: number; focus: number; focalLength: number; bokeh: number }

/** Critically damped spring toward a target (no hard cuts, DESIGN polish bar). */
class Spring {
  v = 0;
  constructor(public x: number, public k = 9) {}
  step(target: number, dt: number): number {
    const k = this.k; const a = k * k * (target - this.x) - 2 * k * this.v;
    this.v += a * dt; this.x += this.v * dt;
    return this.x;
  }
  snap(x: number): void { this.x = x; this.v = 0; }
}

export interface WorldOptions {
  canvas: HTMLCanvasElement; device: GPUDevice; width: number; height: number; gelTex: THREE.Texture; fieldSize: number; dyeTex?: THREE.Texture;
  /** A renderer kept from an earlier dish on the same canvas and device (its compiled pipelines carry over). */
  renderer?: THREE.WebGPURenderer;
}

export class World {
  readonly renderer: THREE.WebGPURenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  floor!: { mesh: THREE.Mesh; uniforms: FloorUniforms };
  dish!: { group: THREE.Group; uniforms: DishUniforms; lid: THREE.Mesh | null };
  post!: { pipeline: THREE.RenderPipeline; uniforms: PostUniforms };
  bench!: Bench;
  food!: FoodLayer;
  key!: THREE.SpotLight;
  fill!: THREE.HemisphereLight;
  rim!: THREE.DirectionalLight;
  view: ViewName = 'macro';
  lightBoxTarget = 0;
  private lightBoxS = new Spring(0, 12);
  /** Macro zoom (1 = whole dish) and pan (dish units) targets. */
  zoom = 1; pan = new THREE.Vector2(0, 0);
  private springs: Spring[] = [];
  /** Flicker-metric mode: pure top-down, no screen-space post, no lid, no bench. */
  flicker = false;
  tilt = 0.12;
  /** M4 app shell: horizontal frame shift (fraction of width, eased) so the dish clears the menu notebook. 0 = centred. */
  viewShift = 0;
  private viewShiftS = new Spring(0, 7);
  private pose: CameraPose;
  /** M7 microscope dive: while set, the camera sits exactly on this pose (the microscope controller eases it). */
  poseOverride: CameraPose | null = null;
  /** M7 microscope: while set, render() draws this instead of the dish. */
  altRender: (() => void) | null = null;

  constructor(private readonly opts: WorldOptions) {
    this.renderer = opts.renderer ?? new THREE.WebGPURenderer({ canvas: opts.canvas, device: opts.device, antialias: false, alpha: false });
    this.camera = new THREE.PerspectiveCamera(30, opts.width / opts.height, 0.01, 40);
    this.pose = this.macroPose();
  }

  async init(): Promise<void> {
    const r = this.renderer;
    r.setPixelRatio(1);
    r.setSize(this.opts.width, this.opts.height, false);
    await r.init();
    const backend = (r as unknown as { backend: { isWebGPUBackend?: boolean } }).backend;
    if (!backend.isWebGPUBackend) throw new Error('three fell back to WebGL; BRAINLESS requires WebGPU');
    r.toneMapping = THREE.AgXToneMapping;
    r.toneMappingExposure = 1.25;
    r.shadowMap.enabled = new URLSearchParams(location.search).get('shadows') !== '0';
    // PCF, not PCFSoft: the soft filter's screen-space noise pattern shimmered across the whole
    // agar when the camera moved (flicker metric, M2). Softness comes from shadow.radius instead.
    r.shadowMap.type = THREE.PCFShadowMap;

    const s = this.scene;
    s.background = new THREE.Color(0x0e1216);
    s.environment = this.makeEnvironment();
    s.environmentIntensity = 0.55;

    // Key: the warm desk lamp, upper left, slightly behind (ART_BIBLE lighting).
    this.key = new THREE.SpotLight(0xffd8a0, 9, 6, 0.55, 0.65, 1.2);
    this.key.position.set(-0.9, 1.35, -0.55);
    this.key.target.position.set(0, AGAR_TOP, 0);
    this.key.castShadow = new URLSearchParams(location.search).get('keyShadow') !== '0';
    this.key.shadow.mapSize.set(2048, 2048);
    this.key.shadow.bias = -0.0004;
    this.key.shadow.radius = 4;
    s.add(this.key, this.key.target);
    // Fill: cool night ambient from the room.
    this.fill = new THREE.HemisphereLight(0x5a6c80, 0x161210, 0.6);
    s.add(this.fill);
    // Rim: cold window light from behind right.
    this.rim = new THREE.DirectionalLight(0x9fb6d8, 0.5);
    this.rim.position.set(1.2, 0.8, -1.6);
    s.add(this.rim);

    this.floor = makeFloor(this.opts.gelTex, this.opts.fieldSize, this.opts.dyeTex);
    this.floor.uniforms.lampPos.value.copy(this.key.position);
    s.add(this.floor.mesh);
    this.dish = makeDish({ lid: true, density: 1 });
    s.add(this.dish.group);
    const lb = makeLightBox(this.dish.uniforms);
    s.add(lb);
    this.food = new FoodLayer();
    s.add(this.food.group);
    this.bench = makeBench();
    s.add(this.bench.group);

    this.post = makePost(r, s, this.camera);
    this.springs = Array.from({ length: 10 }, () => new Spring(0, 7));
    this.snapCamera();
  }

  /** Procedural lab environment for reflections: dark room, warm lamp, cool window, faint ceiling. */
  private makeEnvironment(): THREE.Texture {
    const env = new THREE.Scene();
    env.background = new THREE.Color(0x07090b);
    const room = new THREE.Mesh(new THREE.BoxGeometry(12, 6, 12), new THREE.MeshBasicMaterial({ color: 0x0b0e11, side: THREE.BackSide }));
    room.position.y = 2;
    env.add(room);
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.35, 24, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffd8a0).multiplyScalar(14) }));
    lamp.position.set(-2.2, 3.4, -1.4);
    env.add(lamp);
    const win = new THREE.Mesh(new THREE.PlaneGeometry(4, 2.4), new THREE.MeshBasicMaterial({ color: new THREE.Color(0x3a4c66).multiplyScalar(1.6) }));
    win.position.set(1.5, 2.2, -5.9);
    env.add(win);
    for (let i = 0; i < 9; i++) {
      const b = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(i % 3 ? 0xffc070 : 0xa0c0ff).multiplyScalar(6) }));
      b.position.set(0.2 + i * 0.4, 1.5 + (i % 4) * 0.3, -5.85);
      env.add(b);
    }
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(5, 0.3), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xe8eef4).multiplyScalar(0.9) }));
    strip.rotation.x = Math.PI / 2; strip.position.set(0, 4.95, 0.5);
    env.add(strip);
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const tex = pmrem.fromScene(env, 0.02).texture;
    return tex;
  }

  macroPose(): CameraPose { return this.macroPoseAt(this.zoom, this.pan.x, this.pan.y); }

  /** The Macro pose at any zoom and pan (the microscope dive goes far past the player's zoom range). */
  macroPoseAt(zoom: number, panX: number, panY: number): CameraPose {
    // Top-down through a macro lens with a slight tilt, so the far rim falls out of focus.
    const z = Math.max(1, zoom);
    const h = 1.18 / z;
    const tgt = new THREE.Vector3(panX, AGAR_TOP, panY);
    const pos = new THREE.Vector3(tgt.x, AGAR_TOP + h * Math.cos(this.tilt), tgt.z + h * Math.sin(this.tilt));
    return { pos, target: tgt, fov: 38, focus: h, focalLength: 0.08 / z + 0.015, bokeh: 1.2 };
  }

  benchPose(): CameraPose {
    // Establishing shot: about 45 cm from the dish so lamp, notebook and window share the frame.
    const tgt = new THREE.Vector3(-0.15, 0.35, -0.6);
    const pos = new THREE.Vector3(1.9, 1.85, 3.9);
    const dish = new THREE.Vector3(0, 0.05, 0);
    return { pos, target: tgt, fov: 30, focus: pos.distanceTo(dish), focalLength: 0.9, bokeh: 2.0 };
  }

  setView(v: ViewName): void { this.view = v; }

  /** Isolates the gel's own filtering for the flicker metric (PLAN 2.4). */
  setFlickerMode(on: boolean): void {
    this.flicker = on;
    this.tilt = on ? 0 : 0.12;
    if (this.dish.lid) this.dish.lid.visible = !on;
    this.bench.group.visible = !on;
    const P = this.post.uniforms;
    P.grain.value = on ? 0 : 0.025; P.dither.value = on ? 0 : 1; P.dofMix.value = on ? 0 : 1; P.vignette.value = on ? 0 : 0.35; P.ca.value = on ? 0 : 0.06; P.lut.value = 1;
  }

  /** World units per screen pixel on the agar plane (pure top-down only). */
  worldPerPixel(): number {
    const h = this.camera.position.y - AGAR_TOP;
    return (2 * h * Math.tan((this.camera.fov * Math.PI) / 360)) / this.opts.height;
  }
  setLightBox(on: boolean): void { this.lightBoxTarget = on ? 1 : 0; }

  private targetPose(): CameraPose { return this.poseOverride ?? (this.view === 'bench' ? this.benchPose() : this.macroPose()); }

  /** The camera pose right now (the springs' state). */
  currentPose(): CameraPose {
    const v = this.springs.map((s) => s.x);
    return { pos: new THREE.Vector3(v[0], v[1], v[2]), target: new THREE.Vector3(v[3], v[4], v[5]), fov: v[6]!, focus: v[7]!, focalLength: v[8]!, bokeh: v[9]! };
  }

  /**
   * Between two poses: the target moves linearly, the camera's distance to it in log space (so a 100x dive
   * zooms at an even rate instead of rushing at the end), its direction by normalized lerp.
   */
  lerpPose(a: CameraPose, b: CameraPose, k: number): CameraPose {
    const t = Math.min(1, Math.max(0, k));
    const target = a.target.clone().lerp(b.target, t);
    const oa = a.pos.clone().sub(a.target); const ob = b.pos.clone().sub(b.target);
    const la = Math.max(1e-6, oa.length()); const lb = Math.max(1e-6, ob.length());
    const dir = oa.divideScalar(la).lerp(ob.divideScalar(lb), t).normalize();
    const len = Math.exp(Math.log(la) + (Math.log(lb) - Math.log(la)) * t);
    const L = (x: number, y: number) => x + (y - x) * t;
    return { pos: target.clone().add(dir.multiplyScalar(len)), target, fov: L(a.fov, b.fov), focus: len, focalLength: Math.exp(L(Math.log(a.focalLength), Math.log(b.focalLength))), bokeh: L(a.bokeh, b.bokeh) };
  }

  private poseArray(p: CameraPose): number[] { return [p.pos.x, p.pos.y, p.pos.z, p.target.x, p.target.y, p.target.z, p.fov, p.focus, p.focalLength, p.bokeh]; }

  snapCamera(): void {
    const a = this.poseArray(this.targetPose());
    this.springs.forEach((s, i) => s.snap(a[i]!));
    this.lightBoxS.snap(this.lightBoxTarget);
    this.viewShiftS.snap(this.viewShift);
    this.applyCamera();
  }

  private applyCamera(): void {
    const v = this.springs.map((s) => s.x);
    this.camera.position.set(v[0]!, v[1]!, v[2]!);
    // Up vector: world up for Bench (no roll); tipped toward -z as the view nears straight down
    // (Macro), where world up would be parallel to the view direction.
    const fwd = new THREE.Vector3(v[3]! - v[0]!, v[4]! - v[1]!, v[5]! - v[2]!).normalize();
    const k = Math.min(1, Math.max(0, (-fwd.y - 0.8) / 0.18));
    const kk = k * k * (3 - 2 * k);
    this.camera.up.set(0, 1 - kk * (1 - Math.SQRT1_2), -kk * Math.SQRT1_2).normalize();
    this.camera.lookAt(v[3]!, v[4]!, v[5]!);
    this.camera.fov = v[6]!;
    this.camera.aspect = this.opts.width / this.opts.height;
    const vs = this.viewShiftS.x;
    if (Math.abs(vs) > 1e-4) this.camera.setViewOffset(this.opts.width, this.opts.height, vs * this.opts.width, 0, this.opts.width, this.opts.height);
    else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
    const P = this.post.uniforms;
    P.focus.value = v[7]!; P.focalLength.value = v[8]!; P.bokeh.value = this.flicker ? 0 : v[9]!;
  }

  /** Eases camera and light box; dtReal in seconds. */
  update(dtReal: number): void {
    const dt = Math.min(0.1, dtReal);
    const a = this.poseArray(this.targetPose());
    if (this.poseOverride) this.springs.forEach((s, i) => s.snap(a[i]!));
    else this.springs.forEach((s, i) => s.step(a[i]!, dt));
    this.viewShiftS.step(this.viewShift, dt);
    this.applyCamera();
    const lb = Math.min(1, Math.max(0, this.lightBoxS.step(this.lightBoxTarget, dt)));
    this.floor.uniforms.lightBox.value = lb;
    this.dish.uniforms.lightBox.value = lb;
    this.food.setBacklight(lb);
    // Lamp dims and bloom rises in light-box mode.
    // The desk lamp dims to about half under the light box (ART_BIBLE 4), so the backlight, not the lamp, lights the network (O4).
    this.key.intensity = 9 * (1 - 0.45 * lb);
    this.fill.intensity = 0.6 * (1 - 0.5 * lb);
    this.post.uniforms.bloomStrength.value = this.flicker ? 0 : 0.1 + 0.25 * lb;
    this.renderer.toneMappingExposure = 1.25 - 0.35 * lb;
    // Lid droplets: defocused in Macro (they sit above the focal plane), crisp in Bench.
    this.dish.uniforms.lidDefocus.value = this.view === 'macro' ? 2.2 : 0;
    this.bench.update(dt);
  }

  resize(w: number, h: number): void {
    this.opts.width = w; this.opts.height = h;
    this.renderer.setSize(w, h, false);
    this.applyCamera();
  }

  /**
   * Frees this dish's scene (geometry, materials, their textures, shadow maps, the post chain) and leaves
   * the renderer alive, for a renderer that the next dish reuses. The old path disposed the renderer
   * itself, which also dropped every compiled pipeline.
   */
  disposeScene(): void {
    const textures = new Set<THREE.Texture>();
    const materials = new Set<THREE.Material>();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      const mats = m.material ? (Array.isArray(m.material) ? m.material : [m.material]) : [];
      for (const mat of mats) materials.add(mat);
      const l = o as THREE.Light & { shadow?: THREE.LightShadow };
      if (l.isLight && l.shadow) l.shadow.dispose();
    });
    for (const mat of materials) {
      for (const v of Object.values(mat)) if ((v as THREE.Texture | null)?.isTexture) textures.add(v as THREE.Texture);
      mat.dispose();
    }
    if (this.scene.environment) textures.add(this.scene.environment);
    // The gel and dye textures wrap GPU textures the sim owns and destroys; disposing the wrappers is enough.
    for (const t of textures) t.dispose();
    this.post.pipeline.dispose();
    this.plain?.dispose();
    this.scene.clear();
  }

  /** No-TRAA pipeline for the flicker metric's ceiling (TRAA jitters the camera even when muted). */
  private plain: THREE.RenderPipeline | null = null;
  usePlain = false;
  render(): void {
    if (this.altRender) { this.altRender(); return; }
    if (this.usePlain) {
      this.plain ??= makePost(this.renderer, this.scene, this.camera, false, this.post.uniforms).pipeline;
      // (the main pipeline is also TRAA-free by default; this one stays as the explicit ceiling)
      this.camera.clearViewOffset();
      this.plain.render();
    } else this.post.pipeline.render();
  }
}
