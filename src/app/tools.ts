// The tool tray's effect on the dish (PLAN M4 task 3): the same sim painters src/debug and the look
// use. Oat = sim.addFood, water / light / salt = sim.paint (humidity, light, repel), scalpel = sim.cut.
// Pointer positions become dish units by a ray from the camera onto the agar plane, so tools work in
// Macro and Bench alike. Light the player paints is also drawn: it goes into the floor's level mask
// (R = light on the agar), the same texture the Tokyo light mask uses.
import * as THREE from 'three/webgpu';
import { AGAR_TOP, DISH_R } from '../render/floor.ts';
import type { LookApi, LookShellApi } from '../render/look.ts';
import type { ToolId } from './state.ts';

export type Look = LookApi & LookShellApi;
export interface DishPoint { x: number; y: number }

/** Brush sizes in dish units (the dish is 1 wide; DISH_R = 0.47). */
export const TOOL_SPEC: Record<ToolId, { radius: number; drag: boolean }> = {
  tweezers: { radius: 0.012, drag: false },
  pipette: { radius: 0.03, drag: true },
  projector: { radius: 0.028, drag: true },
  salt: { radius: 0.018, drag: false },
  scalpel: { radius: 0.004, drag: true },
};

const ray = new THREE.Raycaster();
const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -AGAR_TOP);
const hit = new THREE.Vector3();

/** Screen point (CSS px in the canvas) to dish units, or null when it misses the agar. */
export function screenToDish(look: Look, canvas: HTMLCanvasElement, clientX: number, clientY: number): DishPoint | null {
  const r = canvas.getBoundingClientRect();
  const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, look.world.camera);
  if (!ray.ray.intersectPlane(plane, hit)) return null;
  const p = { x: hit.x + 0.5, y: hit.z + 0.5 };
  return Math.hypot(p.x - 0.5, p.y - 0.5) <= DISH_R - 0.01 ? p : null;
}

/** Dish units to CSS px in the canvas (for labels and flashes); null when behind the camera. */
export function dishToScreen(look: Look, canvas: HTMLCanvasElement, p: DishPoint, out = new THREE.Vector3()): { x: number; y: number } | null {
  out.set(p.x - 0.5, AGAR_TOP, p.y - 0.5).project(look.world.camera);
  if (out.z > 1) return null;
  const r = canvas.getBoundingClientRect();
  return { x: r.left + ((out.x + 1) / 2) * r.width, y: r.top + ((1 - out.y) / 2) * r.height };
}

/** Player light drawn on the agar: paints into the floor's level mask R channel. */
class LightMask {
  private tex: THREE.DataTexture | null = null;
  private data: Uint8Array | Uint8ClampedArray | null = null;
  private size = 0;
  private pool = 1;
  constructor(private readonly look: Look) {}

  private ensure(): boolean {
    if (this.tex) return true;
    const U = this.look.world.floor.uniforms;
    const cur = U.levelMask.value as THREE.DataTexture | null;
    const img = cur?.image as { data?: Uint8Array | Uint8ClampedArray; width?: number } | undefined;
    if (cur && img?.data && (img.width ?? 0) >= 64) {
      this.tex = cur; this.data = img.data; this.size = img.width!;
    } else {
      this.size = 512;
      this.data = new Uint8Array(this.size * this.size * 4);
      this.tex = new THREE.DataTexture(this.data, this.size, this.size, THREE.RGBAFormat, THREE.UnsignedByteType);
      this.tex.colorSpace = THREE.NoColorSpace;
      this.tex.minFilter = THREE.LinearFilter; this.tex.magFilter = THREE.LinearFilter;
      this.tex.needsUpdate = true;
      U.levelMask.value = this.tex;
    }
    if (U.lightPool.value <= 0) U.lightPool.value = this.pool;
    return true;
  }

  /** Soft-edged capsule into R (max blend). */
  paint(a: DishPoint, b: DishPoint, r: number): void {
    if (!this.ensure() || !this.data || !this.tex) return;
    const n = this.size; const d = this.data;
    const feather = r * 0.6;
    const x0 = Math.max(0, Math.floor((Math.min(a.x, b.x) - r - feather) * n)); const x1 = Math.min(n - 1, Math.ceil((Math.max(a.x, b.x) + r + feather) * n));
    const y0 = Math.max(0, Math.floor((Math.min(a.y, b.y) - r - feather) * n)); const y1 = Math.min(n - 1, Math.ceil((Math.max(a.y, b.y) + r + feather) * n));
    const bx = b.x - a.x; const by = b.y - a.y; const bb = Math.max(1e-12, bx * bx + by * by);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const u = (x + 0.5) / n; const v = (y + 0.5) / n;
        const t = Math.max(0, Math.min(1, ((u - a.x) * bx + (v - a.y) * by) / bb));
        const dist = Math.hypot(u - a.x - bx * t, v - a.y - by * t);
        const k = 1 - Math.min(1, Math.max(0, (dist - r) / feather));
        if (k <= 0) continue;
        const i = (y * n + x) * 4;
        d[i] = Math.max(d[i]!, Math.round(255 * k * k * (3 - 2 * k)));
      }
    }
    this.tex.needsUpdate = true;
  }

  setVisible(on: boolean): void {
    const U = this.look.world.floor.uniforms;
    if (on) { if (U.lightPool.value <= 0) U.lightPool.value = this.pool; }
    else { if (U.lightPool.value > 0) this.pool = U.lightPool.value; U.lightPool.value = 0; }
  }
}

/** Applies tools to one look. Created per dish. */
export class ToolApplier {
  readonly light: LightMask;
  constructor(readonly look: Look) { this.light = new LightMask(look); }

  /** Single click or the start of a stroke. */
  begin(tool: ToolId, p: DishPoint): void {
    const sim = this.look.sim;
    const r = TOOL_SPEC[tool].radius;
    if (tool === 'tweezers') {
      sim.addFood(p.x, p.y, r, 60, 30);
      this.look.syncFood();
    } else if (tool === 'salt') {
      sim.paint({ channel: 'repel', shape: { circle: [p.x, p.y, r] }, value: 1, mode: 'max' });
    } else if (tool === 'pipette' || tool === 'projector') {
      this.stroke(tool, p, p);
    }
  }

  /** Drag segment for the painting tools. */
  stroke(tool: ToolId, a: DishPoint, b: DishPoint): void {
    const r = TOOL_SPEC[tool].radius;
    if (tool === 'pipette') this.look.sim.paint({ channel: 'humidity', shape: { capsule: [a.x, a.y, b.x, b.y, r] }, value: 1, mode: 'max' });
    else if (tool === 'projector') {
      this.look.sim.paint({ channel: 'light', shape: { capsule: [a.x, a.y, b.x, b.y, r] }, value: 1, mode: 'max' });
      this.light.paint(a, b, r);
    }
  }

  /** Scalpel: one cut along the dragged line. */
  cut(a: DishPoint, b: DishPoint): void {
    this.look.sim.cut(a.x, a.y, b.x, b.y, TOOL_SPEC.scalpel.radius);
  }
}
