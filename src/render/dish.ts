// Petri dish glass (base, wall, rim), the lid with condensation, and the light box under it.
// TECH 5.2, ART_AUDIO A3 and A4. Condensation is procedural (seeded), three densities.
import * as THREE from 'three/webgpu';
import type { UF } from './floor.ts';
import { texture, uniform, vec2, vec3, vec4, float, clamp, smoothstep, length, positionWorld, transformNormalToView, normalize } from 'three/tsl';
import { AGAR_TOP, DISH_R } from './floor.ts';

export const DISH_WALL_R = DISH_R + 0.006;
export const DISH_H = 0.15;
export const LID_R = DISH_WALL_R + 0.012;
export const LID_Y = DISH_H + 0.008;

/** Seeded PRNG (mulberry32). */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Droplet map: RG = droplet normal xy (0.5 neutral), B = droplet thickness (0..1), A = coverage.
 * Droplets are spherical caps; denser and larger toward the rim (condensation forms where the
 * lid is coolest). `density` 0 light, 1 medium, 2 heavy.
 */
export function makeCondensationTexture(size: number, density: 0 | 1 | 2, seed = 7): THREE.DataTexture {
  const data = new Float32Array(size * size * 4);
  for (let i = 0; i < size * size; i++) { data[i * 4] = 0.5; data[i * 4 + 1] = 0.5; }
  const height = new Float32Array(size * size);
  const r = rng(seed + density * 101);
  const counts = [2600, 6000, 12000];
  const n = counts[density]!;
  for (let k = 0; k < n; k++) {
    // Radius distribution: many tiny, a few big; bias position and size toward the rim.
    const ang = r() * Math.PI * 2;
    const rad = Math.sqrt(r()) * 0.5;
    const rim = smooth(0.25, 0.5, rad);
    if (r() > 0.08 + 0.92 * rim * rim + density * 0.1) continue;
    const cx = (0.5 + Math.cos(ang) * rad) * size;
    const cy = (0.5 + Math.sin(ang) * rad) * size;
    const dr = (0.6 + Math.pow(r(), 3) * (3 + density * 2.5) * (0.5 + rim)) * (size / 1024);
    const x0 = Math.max(0, Math.floor(cx - dr - 1)); const x1 = Math.min(size - 1, Math.ceil(cx + dr + 1));
    const y0 = Math.max(0, Math.floor(cy - dr - 1)); const y1 = Math.min(size - 1, Math.ceil(cy + dr + 1));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = (x + 0.5 - cx) / dr; const dy = (y + 0.5 - cy) / dr;
        const d2 = dx * dx + dy * dy;
        if (d2 >= 1) continue;
        const h = Math.sqrt(1 - d2);
        const idx = y * size + x;
        if (h * dr > height[idx]!) height[idx] = h * dr;
      }
    }
  }
  // Normals from the height field (droplet caps), coverage from height > 0.
  const hmax = (size / 1024) * 4;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const h = height[i]!;
      if (h <= 0) continue;
      const hl = height[y * size + Math.max(0, x - 1)]!; const hr = height[y * size + Math.min(size - 1, x + 1)]!;
      const hd = height[Math.max(0, y - 1) * size + x]!; const hu = height[Math.min(size - 1, y + 1) * size + x]!;
      let nx = (hl - hr) * 0.5; let ny = (hd - hu) * 0.5; const nz = 1;
      const len = Math.hypot(nx, ny, nz); nx /= len; ny /= len;
      data[i * 4] = nx * 0.5 + 0.5; data[i * 4 + 1] = ny * 0.5 + 0.5;
      data[i * 4 + 2] = Math.min(1, h / hmax); data[i * 4 + 3] = 1;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.FloatType);
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function smooth(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

export interface DishUniforms {
  humidity: UF;
  lidDefocus: UF;
  lightBox: UF;
}

export function makeDish(opts: { lid: boolean; density?: 0 | 1 | 2 }): { group: THREE.Group; uniforms: DishUniforms; lid: THREE.Mesh | null } {
  const U: DishUniforms = { humidity: uniform(0.8), lidDefocus: uniform(0), lightBox: uniform(0) };
  const group = new THREE.Group();

  // Glass: physical transmission on the wall so agar and gel refract through it in Bench view.
  const glass = new THREE.MeshPhysicalNodeMaterial({ transmission: 1, thickness: 0.006, roughness: 0.03, ior: 1.52, metalness: 0, color: 0xf4f8f8, specularIntensity: 1 });
  glass.side = THREE.DoubleSide;
  const wall = new THREE.Mesh(new THREE.CylinderGeometry(DISH_WALL_R, DISH_WALL_R, DISH_H, 192, 1, true), glass);
  wall.position.y = DISH_H / 2;
  group.add(wall);
  // The rim is a thin highlight catcher; transmission there made fireflies (critic, M2).
  const rimMat = new THREE.MeshPhysicalNodeMaterial({ color: 0xdfe8ea, roughness: 0.12, metalness: 0, transparent: true, opacity: 0.55, clearcoat: 1, clearcoatRoughness: 0.08 });
  const rim = new THREE.Mesh(new THREE.TorusGeometry(DISH_WALL_R, 0.0022, 12, 192), rimMat);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = DISH_H;
  group.add(rim);
  // Agar side band (seen through the wall in Bench view): cool, slightly translucent gel.
  const agarSide = new THREE.Mesh(
    new THREE.CylinderGeometry(DISH_R, DISH_R, AGAR_TOP - 0.004, 192, 1, true),
    new THREE.MeshPhysicalNodeMaterial({ color: 0xb9c6c9, roughness: 0.25, transmission: 0.35, thickness: 0.02, ior: 1.34 }),
  );
  agarSide.position.y = (AGAR_TOP + 0.004) / 2;
  group.add(agarSide);
  const base = new THREE.Mesh(new THREE.CircleGeometry(DISH_WALL_R, 192), new THREE.MeshPhysicalNodeMaterial({ color: 0x9aa6a8, roughness: 0.08 }));
  base.rotation.x = -Math.PI / 2;
  base.position.y = 0.003;
  group.add(base);

  let lid: THREE.Mesh | null = null;
  if (opts.lid) {
    const drops = makeCondensationTexture(1024, opts.density ?? 1);
    // Thin clear lid: NOT a transmission material (three's backdrop transmission blurs and dims
    // everything under it). An additive layer instead: the lid only ADDS its reflections (lamp
    // glints on droplet caps, a faint Fresnel sheen, haze at high humidity), so the dish below
    // stays crisp and never looks dirty.
    const lidMat = new THREE.MeshPhysicalNodeMaterial({ metalness: 0, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    lidMat.side = THREE.FrontSide;
    // Lid uv in 0..1 across the lid. Defocus = sample the droplet map at a coarser mip, so in
    // Macro the droplets read soft and out of focus.
    const luv = vec2(positionWorld.x.div(LID_R * 2).add(0.5), positionWorld.z.div(LID_R * 2).add(0.5));
    const d = texture(drops, luv).level(U.lidDefocus);
    const humid = smoothstep(0.55, 1.0, U.humidity);
    const cover = clamp(d.a.mul(humid.mul(1.3)), 0.0, 1.0);
    const nx = d.r.sub(0.5).mul(2.0).mul(cover);
    const nz = d.g.sub(0.5).mul(2.0).mul(cover);
    lidMat.normalNode = transformNormalToView(normalize(vec3(nx.mul(2.2), float(1), nz.mul(2.2))));
    const rr = length(luv.sub(0.5)).mul(2.0);
    const fog = humid.mul(0.012).mul(smoothstep(0.55, 1.0, rr).add(0.1));
    // Roughness floor 0.1, not a mirror: the desk lamp's reflection in the lid was a hard white starburst
    // over the upper left of the dish in Macro (O9); now it is a soft, low glow that leaves the gel readable.
    lidMat.roughnessNode = clamp(float(0.1).add(fog), 0.0, 0.5);
    lidMat.colorNode = vec4(0, 0, 0, 1);
    lidMat.specularIntensityNode = cover.mul(0.5).add(0.06);
    lidMat.emissiveNode = vec3(0.55, 0.6, 0.66).mul(fog).mul(float(1).sub(U.lightBox.mul(0.7)));
    lid = new THREE.Mesh(new THREE.CircleGeometry(LID_R, 192), lidMat);
    lid.rotation.x = -Math.PI / 2;
    lid.renderOrder = 10;
    lid.position.y = LID_Y;
    group.add(lid);
    const lidWall = new THREE.Mesh(new THREE.CylinderGeometry(LID_R, LID_R, 0.03, 192, 1, true), glass);
    lidWall.position.y = LID_Y - 0.015;
    group.add(lidWall);
  }
  return { group, uniforms: U, lid };
}

/** The small LED light box the dish sits on: white acrylic top (glows in light-box mode), dark body. */
export function makeLightBox(U: { lightBox: UF }): THREE.Group {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.06, 2.1), new THREE.MeshPhysicalNodeMaterial({ color: 0x23282c, roughness: 0.55, metalness: 0.2 }));
  body.position.y = -0.033;
  g.add(body);
  const topMat = new THREE.MeshPhysicalNodeMaterial({ color: 0x2c3134, roughness: 0.45 });
  const r = length(vec2(positionWorld.x, positionWorld.z));
  topMat.emissiveNode = vec3(0.93, 0.96, 1.0).mul(U.lightBox.mul(0.9)).mul(smoothstep(0.75, 0.2, r).mul(0.4).add(0.6));
  const top = new THREE.Mesh(new THREE.BoxGeometry(2.88, 0.004, 1.98), topMat);
  top.position.y = -0.002;
  g.add(top);
  return g;
}
