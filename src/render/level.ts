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
export function makeLevelMask(light: readonly (readonly Vec2[])[], plastic: readonly (readonly Vec2[])[]): THREE.DataTexture {
  const n = MASK_SIZE * MASK_SIZE;
  const out = new Uint8Array(n * 4);
  if (light.length) {
    // Pool with feathered edges (about 0.5 mm at 1024 over 96 mm) plus a faint wide halo.
    const core = rasterLayer(light, 3);
    const halo = rasterLayer(light, 22);
    for (let i = 0; i < n; i++) out[i * 4] = Math.min(255, Math.round(core[i * 4]! * 0.86 + halo[i * 4]! * 0.3));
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
function standOnAgar(shapes: THREE.Shape[], height: number, mat: THREE.Material): THREE.Mesh {
  const geo = new THREE.ExtrudeGeometry(shapes, { depth: height, bevelEnabled: false, curveSegments: 6 });
  // Extrusion runs along +z; rotating +90 degrees about x maps shape y to world z and +z to -y.
  const mesh = new THREE.Mesh(geo, mat);
  mesh.rotation.x = Math.PI / 2;
  mesh.position.y = AGAR_TOP + height;
  return mesh;
}

export interface LevelProps {
  group: THREE.Group;
  mask: THREE.DataTexture | null;
  /** Strength of the light pool (floor uniform lightPool). */
  lightPool: number;
}

export function buildLevel(level: LevelId): LevelProps {
  const group = new THREE.Group();
  group.name = `level-${level}`;
  if (level === 'tokyo') {
    return { group, mask: makeLevelMask(TOKYO.mask.polygons, []), lightPool: 1 };
  }
  // Maze. Strips: 70% of the barrier capsule's width (the mold keeps a sliver of agar from the
  // plastic), about 1.7 mm tall. Clear-to-milky film: no transmission, cheap physical material.
  const film = new THREE.MeshPhysicalMaterial({
    color: 0xc9d3d3, roughness: 0.25, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.1,
    transparent: true, opacity: 0.32, depthWrite: true, side: THREE.FrontSide,
  });
  const strips = MAZE.walls.map((w) => capsuleShape(w.capsule[0], w.capsule[1], w.capsule[2], w.capsule[3], w.capsule[4] * 0.7));
  const walls = standOnAgar(strips, 0.018, film);
  walls.renderOrder = 2;
  walls.name = 'maze-walls';
  group.add(walls);
  // Food blocks: 0.5 cm tall agar with ground oats (paper Fig. 1), scaled with the maze.
  const blockH = (MAZE.foodBlocks[0]?.paperSizeCm[0] ?? 0.5) * 10 * MAZE.scale / MAZE.mmPerUnit;
  const oatAgar = new THREE.MeshPhysicalMaterial({ color: 0xa8956a, roughness: 0.4, metalness: 0, clearcoat: 0.8, clearcoatRoughness: 0.2, transparent: true, opacity: 0.82 });
  for (const b of MAZE.foodBlocks) {
    const [x0, y0, x1, y1] = b.rect;
    const s = new THREE.Shape([sp(x0, y0), sp(x1, y0), sp(x1, y1), sp(x0, y1)]);
    const m = standOnAgar([s], blockH, oatAgar);
    m.name = `food-block-${b.id}`;
    m.renderOrder = 1;
    group.add(m);
  }
  return { group, mask: makeLevelMask([], MAZE.plastic), lightPool: 0 };
}
