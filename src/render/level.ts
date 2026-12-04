// Level props for the look build (M3): the maze's plastic and agar food blocks, and the level
// mask texture the floor samples (R: light falling on the agar, G: flat plastic film).
//
// - Maze (Nakagaki 2000): the walls are clear-to-milky plastic film strips standing on the agar
//   along the barrier capsules the sim paints; the plastic outside the frame lies flat on the
//   agar and is drawn by the floor shader from the mask's G channel (exact, clipped to the dish);
//   the two food blocks are oat-agar slabs.
// - Tokyo (Tero 2010): the sea and lakes are lit; the mask's R channel is a feathered pool with a
//   faint wide halo (light scattering in the agar), so it reads as light, not an outline.
import * as THREE from 'three/webgpu';
import { AGAR_TOP } from './floor.ts';
import { MAZE, type Vec2 } from '../data/maze.ts';
import { TOKYO } from '../data/tokyo.ts';
import type { LevelId } from './presets.ts';

const MASK_SIZE = 1024;

/** Dish units (x right, y down) to a world-space shape point (shape y maps to world z). */
const sp = (x: number, y: number) => new THREE.Vector2(x - 0.5, y - 0.5);

function polyPath(ctx: CanvasRenderingContext2D, poly: readonly Vec2[], s: number): void {
  ctx.moveTo(poly[0]![0] * s, poly[0]![1] * s);
  for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i]![0] * s, poly[i]![1] * s);
  ctx.closePath();
}

/**
 * Rasterizes one mask layer: polygons filled white, then blurred by `blurPx` (0 = sharp).
 * Each polygon fills EVEN-ODD on its own (the Tokyo tiles hang land pieces off the tile ring by
 * doubled paths, as the sim's painter expects); the blur runs once over the union, so adjacent
 * tiles leave no seams.
 */
function rasterLayer(polys: readonly (readonly Vec2[])[], blurPx: number): Uint8ClampedArray {
  const sharp = document.createElement('canvas');
  sharp.width = sharp.height = MASK_SIZE;
  const sc = sharp.getContext('2d')!;
  sc.fillStyle = '#000';
  sc.fillRect(0, 0, MASK_SIZE, MASK_SIZE);
  sc.fillStyle = '#fff';
  for (const p of polys) { sc.beginPath(); polyPath(sc, p, MASK_SIZE); sc.fill('evenodd'); }
  const c = document.createElement('canvas');
  c.width = c.height = MASK_SIZE;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, MASK_SIZE, MASK_SIZE);
  if (blurPx > 0) ctx.filter = `blur(${blurPx}px)`;
  ctx.drawImage(sharp, 0, 0);
  return ctx.getImageData(0, 0, MASK_SIZE, MASK_SIZE).data;
}

/** The level mask: RGBA8, row 0 = dish y 0 (same orientation as the gel texture). */
export function makeLevelMask(light: readonly (readonly Vec2[])[], plastic: readonly (readonly Vec2[])[], edge: { core: number; halo: number } = { core: 3, halo: 0.3 }): THREE.DataTexture {
  const n = MASK_SIZE * MASK_SIZE;
  const out = new Uint8Array(n * 4);
  if (light.length) {
    // Pool with feathered edges (about 0.5 mm at 1024 over 96 mm) plus a faint wide halo.
    const core = rasterLayer(light, edge.core);
    const halo = rasterLayer(light, 22);
    for (let i = 0; i < n; i++) out[i * 4] = Math.min(255, Math.round(core[i * 4]! * 0.86 + halo[i * 4]! * edge.halo));
  }
  if (plastic.length) {
    const g = rasterLayer(plastic, 0.6);
    for (let i = 0; i < n; i++) out[i * 4 + 1] = g[i * 4]!;
  }
  const tex = new THREE.DataTexture(out, MASK_SIZE, MASK_SIZE, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = THREE.NoColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.flipY = false;
  tex.needsUpdate = true;
  return tex;
}

/** One capsule footprint (two straight sides and round ends) as a shape. */
function capsuleShape(x0: number, y0: number, x1: number, y1: number, r: number): THREE.Shape {
  const a = Math.atan2(y1 - y0, x1 - x0);
  const s = new THREE.Shape();
  const p0 = sp(x0, y0); const p1 = sp(x1, y1);
  // Shape space: x right, y = dish y (world z). Arcs go around each end.
  s.absarc(p1.x, p1.y, r, a - Math.PI / 2, a + Math.PI / 2, false);
  s.absarc(p0.x, p0.y, r, a + Math.PI / 2, a + (3 * Math.PI) / 2, false);
  s.closePath();
  return s;
}

/** Extrudes shapes upward from the agar surface to `height` (world units). */
function standOnAgar(shapes: THREE.Shape[], height: number, mat: THREE.Material, bevel = 0): THREE.Mesh {
  const geo = new THREE.ExtrudeGeometry(shapes, bevel > 0
    ? { depth: height - 2 * bevel, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel * 0.9, bevelOffset: -bevel * 0.9, bevelSegments: 4, curveSegments: 6 }
    : { depth: height, bevelEnabled: false, curveSegments: 6 });
  if (bevel > 0) geo.translate(0, 0, bevel);
  // Extrusion runs along +z; rotating +90 degrees about x maps shape y to world z and +z to -y.
  const mesh = new THREE.Mesh(geo, mat);
  mesh.rotation.x = Math.PI / 2;
  mesh.position.y = AGAR_TOP + height;
  return mesh;
}

/** Oat agar: warm translucent base with scattered flakes of ground oat (seeded, deterministic). */
function oatFleckTexture(): THREE.CanvasTexture {
  const n = 512;
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#b9a173';
  ctx.fillRect(0, 0, n, n);
  let seed = 7;
  const rnd = (): number => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let i = 0; i < 2600; i++) {
    const x = rnd() * n; const y = rnd() * n; const r = 0.6 + rnd() * rnd() * 4.5;
    const light = rnd() < 0.55;
    const v = light ? 200 + rnd() * 40 : 120 + rnd() * 40;
    ctx.fillStyle = `rgba(${v + 18}, ${v}, ${v - 40}, ${0.35 + rnd() * 0.45})`;
    ctx.beginPath();
    ctx.ellipse(x, y, r, r * (0.4 + rnd() * 0.6), rnd() * Math.PI, 0, 2 * Math.PI);
    ctx.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  // Extrusion UVs are shape coordinates (dish units, the block is about 0.1 across).
  t.repeat.set(9, 9);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export interface LevelProps {
  group: THREE.Group;
  mask: THREE.DataTexture | null;
  /** Strength of the light pool (floor uniform lightPool). */
  lightPool: number;
}

export function buildLevel(level: LevelId, maskPolygons?: readonly (readonly Vec2[])[]): LevelProps {
  const group = new THREE.Group();
  group.name = `level-${level}`;
  if (level === 'tokyo') {
    return { group, mask: makeLevelMask(TOKYO.mask.polygons, []), lightPool: 1 };
  }
  if (level === 'highways') {
    // A country cut out by light: everything outside the mainland (and big lakes) is lit. A tighter edge
    // and a fainter halo than Tokyo's sea, so the region reads as a map with a crisp coast (M8 M6).
    return { group, mask: makeLevelMask(maskPolygons ?? [], [], { core: 1.6, halo: 0.16 }), lightPool: 1 };
  }
  // Maze. Strips: 70% of the barrier capsule's width (the mold keeps a sliver of agar from the
  // plastic), about 1.7 mm tall. Clear-to-milky film: no transmission, cheap physical material.
  const film = new THREE.MeshPhysicalMaterial({
    color: 0xc9d3d3, roughness: 0.25, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.1,
    transparent: true, opacity: 0.16, depthWrite: true, side: THREE.FrontSide,
  });
  const strips = MAZE.walls.map((w) => capsuleShape(w.capsule[0], w.capsule[1], w.capsule[2], w.capsule[3], w.capsule[4] * 0.35));
  const walls = standOnAgar(strips, 0.018, film);
  walls.renderOrder = 2;
  walls.name = 'maze-walls';
  group.add(walls);
  // Food blocks: 0.5 cm tall agar with ground oats (paper Fig. 1), scaled with the maze.
  const blockH = (MAZE.foodBlocks[0]?.paperSizeCm[0] ?? 0.5) * 10 * MAZE.scale / MAZE.mmPerUnit;
  // Cut agar with ground oats: soft bevelled edges, oat flecks, wet sheen; nearly opaque so the
  // tube that reaches under the block does not show through as a clipping line.
  const oatAgar = new THREE.MeshPhysicalMaterial({
    color: 0xffffff, map: oatFleckTexture(), roughness: 0.45, metalness: 0, clearcoat: 0.9, clearcoatRoughness: 0.15,
    transparent: true, opacity: 0.96,
  });
  for (const b of MAZE.foodBlocks) {
    const [x0, y0, x1, y1] = b.rect;
    const s = new THREE.Shape([sp(x0, y0), sp(x1, y0), sp(x1, y1), sp(x0, y1)]);
    const m = standOnAgar([s], blockH, oatAgar, blockH * 0.25);
    m.name = `food-block-${b.id}`;
    m.renderOrder = 1;
    group.add(m);
  }
  return { group, mask: makeLevelMask([], MAZE.plastic), lightPool: 0 };
}

/**
 * Bitter bridge strips (DESIGN 6, level 7; ART_AUDIO A7): narrow raised agar strips laced with
 * quinine or caffeine, laid on the dish by the tray's bitter bridge. Each is a bevelled capsule of
 * clear, faintly amber agar about 2 mm high (Boisseau et al. 2016 used 2 mm), with a soft wet sheen
 * and a fine diagonal hatch so it reads as a separate slab, not a painted line. The sim side is the
 * repellent field the tool paints under it.
 */
export class BridgeStrips {
  readonly group = new THREE.Group();
  private readonly mat: THREE.MeshPhysicalMaterial;
  constructor() {
    this.group.name = 'bitter-bridges';
    this.mat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff, map: bridgeHatchTexture(), roughness: 0.2, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.08,
      transparent: true, opacity: 0.34, depthWrite: true,
    });
  }

  /** Adds a strip from a to b (dish units), `halfWidth` dish units either side of the line. */
  add(a: { x: number; y: number }, b: { x: number; y: number }, halfWidth: number): THREE.Mesh {
    const m = standOnAgar([capsuleShape(a.x, a.y, b.x, b.y, halfWidth)], 2 / 96, this.mat, 0.004);
    m.name = 'bitter-bridge';
    m.renderOrder = 1;
    this.group.add(m);
    return m;
  }

  clear(): void {
    for (const c of [...this.group.children]) { (c as THREE.Mesh).geometry.dispose(); c.removeFromParent(); }
  }
}

/** Bridge agar: pale amber base with a faint diagonal hatch (the ink cards' cross hatching, in gel). */
function bridgeHatchTexture(): THREE.CanvasTexture {
  const n = 256;
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#e4dcc0';
  ctx.fillRect(0, 0, n, n);
  ctx.strokeStyle = 'rgba(120, 96, 50, 0.35)';
  ctx.lineWidth = 2;
  for (let i = -n; i < 2 * n; i += 14) { ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i + n, n); ctx.stroke(); }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(30, 30);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
