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
import { MAZE, MAZE_PAD_CORNERS, type Vec2 } from '../data/maze.ts';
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
  ctx.fillStyle = '#cdbb92';
  ctx.fillRect(0, 0, n, n);
  let seed = 7;
  const rnd = (): number => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  // Cloudy depth: the oat meal settles unevenly in the gel, so it is denser in soft patches.
  for (let i = 0; i < 70; i++) {
    const x = rnd() * n; const y = rnd() * n; const r = 20 + rnd() * 60;
    const grd = ctx.createRadialGradient(x, y, 0, x, y, r);
    const dark = rnd() < 0.5;
    grd.addColorStop(0, dark ? 'rgba(150, 118, 70, 0.22)' : 'rgba(240, 230, 205, 0.25)');
    grd.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grd;
    ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
  }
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
  for (const b of MAZE.foodBlocks) {
    group.add(foodBlock(b.id, b.rect));
    group.add(foodGhost(b.id, b.rect));
  }
  return { group, mask: makeLevelMask([], [...MAZE.plastic, ...MAZE_PAD_CORNERS]), lightPool: 0 };
}

// ---------- maze food blocks (POLISH_BACKLOG E6, E7) ----------
// Food blocks: 0.5 cm tall agar with ground oats (paper Fig. 1), scaled with the maze. A cut slab of the
// same agar as the dish, so it reads as gel: pale, translucent, a soft rounded top edge (cut agar slumps
// a little), ground oat specks suspended in it, a wet clearcoat sheen and a soft contact shadow under it.
const BLOCK_H = (MAZE.foodBlocks[0]?.paperSizeCm[0] ?? 0.5) * 10 * MAZE.scale / MAZE.mmPerUnit;
let oatAgarMat: THREE.MeshPhysicalMaterial | null = null;
let shadowTex: THREE.CanvasTexture | null = null;

function oatAgar(): THREE.MeshPhysicalMaterial {
  oatAgarMat ??= new THREE.MeshPhysicalMaterial({
    color: 0xfff6e2, map: oatFleckTexture(), roughness: 0.22, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.06,
    sheen: 0.5, sheenColor: new THREE.Color(0xfff1d6), sheenRoughness: 0.4,
    // Translucent enough that the plasmodium under the block shows through dimly, as it does through real agar.
    transparent: true, opacity: 0.68, depthWrite: true,
  });
  return oatAgarMat;
}

/** A soft dark rounded rectangle, blurred (the contact shadow under a block, and the ghost's glow pad). */
function softRectTexture(): THREE.CanvasTexture {
  if (shadowTex) return shadowTex;
  const n = 256;
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const ctx = c.getContext('2d')!;
  ctx.filter = 'blur(22px)';
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.roundRect(n * 0.2, n * 0.2, n * 0.6, n * 0.6, n * 0.08);
  ctx.fill();
  // Used as the colour map (white, shape in alpha): the material colour tints it and the alpha cuts it out.
  shadowTex = new THREE.CanvasTexture(c);
  shadowTex.colorSpace = THREE.SRGBColorSpace;
  return shadowTex;
}

/** A flat quad over a rect grown by `grow` of its short side on each edge, lying just above the agar. */
function padOver(rect: readonly number[], grow: number, mat: THREE.Material, lift: number): THREE.Mesh {
  const [x0, y0, x1, y1] = rect as [number, number, number, number];
  const g = Math.min(x1 - x0, y1 - y0) * grow;
  // The texture's rect fills its middle 60%, so the quad spans the grown rect / 0.6.
  const w = (x1 - x0 + 2 * g) / 0.6; const h = (y1 - y0 + 2 * g) / 0.6;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
  m.rotation.x = -Math.PI / 2;
  m.position.set((x0 + x1) / 2 - 0.5, AGAR_TOP + lift, (y0 + y1) / 2 - 0.5);
  return m;
}

function blockShape(rect: readonly number[], inset = 0): THREE.Shape {
  const [x0, y0, x1, y1] = rect as [number, number, number, number];
  return new THREE.Shape([sp(x0 + inset, y0 + inset), sp(x1 - inset, y0 + inset), sp(x1 - inset, y1 - inset), sp(x0 + inset, y1 - inset)]);
}

/**
 * A cut block of oat agar: flat top, edges rounded over about 1 mm (a knife-cut gel slumps at its rim, it
 * does not chamfer), standing on the agar like standOnAgar's strips.
 */
function agarSlab(rect: readonly number[]): THREE.Mesh {
  const r = 1.1 / MAZE.mmPerUnit;
  const geo = new THREE.ExtrudeGeometry([blockShape(rect)], {
    depth: BLOCK_H - 2 * r, bevelEnabled: true, bevelThickness: r, bevelSize: r, bevelOffset: -r, bevelSegments: 6, curveSegments: 6,
  });
  geo.translate(0, 0, r);
  const m = new THREE.Mesh(geo, oatAgar());
  m.rotation.x = Math.PI / 2;
  m.position.y = AGAR_TOP + BLOCK_H;
  return m;
}

/** The food block: a group (slab and contact shadow) named food-block-<id>, hidden until placed. */
function foodBlock(id: string, rect: readonly number[]): THREE.Group {
  const g = new THREE.Group();
  g.name = `food-block-${id}`;
  const slab = agarSlab(rect);
  slab.name = `food-block-slab-${id}`;
  slab.renderOrder = 1;
  const shadow = padOver(rect, 0.14, new THREE.MeshBasicMaterial({ color: 0x0a0806, map: softRectTexture(), transparent: true, opacity: 0.55, depthWrite: false, depthTest: false }), 0.0006);
  // The lamp is up and to the left of the dish, so the contact shadow falls a little down and to the right.
  shadow.position.x += 0.006; shadow.position.z += 0.008;
  shadow.name = `food-block-shadow-${id}`;
  shadow.renderOrder = 1;
  g.add(shadow, slab);
  g.visible = false;
  return g;
}

/** Where a block goes (the drop zone): a faint glass-like block outline over a warm glow pad, named food-ghost-<id>. */
function foodGhost(id: string, rect: readonly number[]): THREE.Group {
  const g = new THREE.Group();
  g.name = `food-ghost-${id}`;
  const pad = padOver(rect, 0.16, new THREE.MeshBasicMaterial({ color: 0xffb02e, map: softRectTexture(), transparent: true, opacity: 0.3, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending }), 0.0008);
  pad.name = `food-ghost-pad-${id}`;
  pad.renderOrder = 1;
  const body = agarSlab(rect);
  body.material = new THREE.MeshBasicMaterial({ color: 0xffc04a, transparent: true, opacity: 0.12, depthWrite: false, depthTest: false });
  body.name = `food-ghost-body-${id}`;
  const [x0, y0, x1, y1] = rect as [number, number, number, number];
  const y = AGAR_TOP + BLOCK_H;
  const pts = [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]].map(([x, z]) => new THREE.Vector3(x! - 0.5, y, z! - 0.5));
  const edge = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0xfff1cf, transparent: true, opacity: 0.6, depthWrite: false }));
  edge.name = `food-ghost-edge-${id}`;
  body.renderOrder = 3; edge.renderOrder = 3;
  // A slim amber outline just outside the block (a flat frame, since lines are one pixel wide) that pulses; the
  // first version was so wide and opaque that a blind critic took the exits for a render bug (r02).
  const short = Math.min(x1! - x0!, y1! - y0!);
  const frameShape = blockShape(rect, -short * 0.07);
  frameShape.holes.push(new THREE.Path(blockShape(rect, -short * 0.02).getPoints()));
  const frame = new THREE.Mesh(new THREE.ShapeGeometry(frameShape), new THREE.MeshBasicMaterial({ color: 0xffa81c, transparent: true, opacity: 0.9, depthWrite: false, depthTest: false, side: THREE.DoubleSide }));
  frame.rotation.x = Math.PI / 2; frame.position.y = y + 0.0005; frame.name = `food-ghost-frame-${id}`; frame.renderOrder = 4;
  g.add(pad, body, edge, frame);
  g.visible = false;
  return g;
}

const easeOutBack = (t: number): number => { const c = 1.6; const u = t - 1; return 1 + (c + 1) * u * u * u + c * u * u; };

/**
 * The maze's food step on the dish: the ghost drop zones (pulsing, brighter under the tweezers) and the
 * placement animation (the block is lowered from the tweezers, settles with a small squash, and its
 * shadow tightens as it lands). Driven by the level runner every frame.
 */
export class MazeFoodFx {
  private readonly drops = new Map<string, number>();
  private time = 0;
  constructor(private readonly scene: THREE.Object3D) {}

  private obj(name: string): THREE.Object3D | undefined { return this.scene.getObjectByName(name); }

  /** Shows or hides the drop zones of the blocks not yet placed. */
  ghosts(on: boolean, placed: ReadonlySet<string>): void {
    for (const b of MAZE.foodBlocks) { const g = this.obj(`food-ghost-${b.id}`); if (g) g.visible = on && !placed.has(b.id); }
  }

  /** Starts the placement animation of one block (it becomes visible). */
  drop(id: string, instant = false): void {
    const g = this.obj(`food-block-${id}`);
    if (g) g.visible = true;
    this.drops.set(id, instant ? 1 : 0);
    if (instant) this.pose(id, 1);
  }

  /** Hides a block (a fresh run). */
  hide(id: string): void { const g = this.obj(`food-block-${id}`); if (g) g.visible = false; this.drops.delete(id); }

  private pose(id: string, t: number): void {
    const slab = this.obj(`food-block-slab-${id}`); const sh = this.obj(`food-block-shadow-${id}`) as THREE.Mesh | undefined;
    if (!slab || !sh) return;
    const k = Math.min(1, Math.max(0, t));
    const fall = 1 - easeOutBack(Math.min(1, k / 0.75));
    // A short squash as it lands, then back to rest.
    const squash = k > 0.55 ? Math.sin(Math.min(1, (k - 0.55) / 0.45) * Math.PI) * 0.06 : 0;
    slab.position.y = AGAR_TOP + BLOCK_H * (1 - squash) + Math.max(0, fall) * BLOCK_H * 2.4;
    // Only the height squashes: the shape's x and y are dish positions, so scaling them would slide the block.
    slab.scale.set(1, 1, 1 - squash);
    const near = 1 - Math.max(0, fall);
    sh.scale.setScalar(1.25 - 0.25 * near);
    (sh.material as THREE.MeshBasicMaterial).opacity = 0.18 + 0.37 * near;
  }

  /** Advances the animations; `hover` is the drop zone under the tweezers (brighter), or null. */
  update(dt: number, hover: string | null): void {
    this.time += dt;
    for (const [id, t] of this.drops) {
      if (t >= 1) continue;
      const n = Math.min(1, t + dt / 0.55);
      this.drops.set(id, n);
      this.pose(id, n);
    }
    const pulse = 0.5 + 0.5 * Math.sin(this.time * 3.2);
    for (const b of MAZE.foodBlocks) {
      const g = this.obj(`food-ghost-${b.id}`);
      if (!g?.visible) continue;
      const hot = hover === b.id;
      const set = (name: string, base: number, amp: number) => { const m = this.obj(name) as THREE.Mesh | THREE.Line | undefined; if (m) (m.material as THREE.Material).opacity = base + amp * pulse; };
      set(`food-ghost-pad-${b.id}`, hot ? 0.45 : 0.2, hot ? 0.12 : 0.15);
      set(`food-ghost-body-${b.id}`, hot ? 0.16 : 0.07, hot ? 0.05 : 0.05);
      set(`food-ghost-edge-${b.id}`, hot ? 1 : 0.7, hot ? 0 : 0.3);
      set(`food-ghost-frame-${b.id}`, hot ? 0.95 : 0.55, hot ? 0 : 0.35);
    }
  }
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
