// Food on the agar (ART_AUDIO A6): rolled oat flakes (12 variants from a cut-out Gemini macro
// sheet), salt crystals (6 procedural variants) and agar food tablets (5 protein:carb ratios,
// color-coded).
//
// Oat flake: a displaced grid card. The atlas alpha cuts the silhouette (alpha test, so it casts a
// real shadow), the normal map's A channel (relative thickness, thin papery rim, thick middle)
// lifts the vertices so the flake has a body and a rounded rim in Bench view, and a slight per-
// variant curl lifts the edges. The lowest point of the flake touches AGAR_TOP: it sits on the agar.
// As the mold eats (remaining 1 -> 0) the flake darkens and shrinks to OAT_EATEN_SCALE.
import * as THREE from 'three/webgpu';
import { texture, uv, uniform, vec3, float, mix, positionLocal, smoothstep, pow, dot, abs, normalWorld, cameraPosition, positionWorld, mx_noise_float } from 'three/tsl';
import { AGAR_TOP } from './floor.ts';
import oatAtlas from '../../assets/food/oat-atlas.json';

export type FoodKind = 'oat' | 'salt' | 'tablet';

export interface FoodView {
  x: number; y: number; radius: number; remaining: number;
  /** Default 'oat'. */
  kind?: FoodKind;
  /** Stable identity (sim food id); picks the variant and rotation. Defaults to a position hash. */
  id?: number;
  /** Force a variant (oat 0..11, salt 0..5). */
  variant?: number;
  /** Tablets: protein fraction P / (P + C), 0..1. Picks the nearest of the 5 ratio colors. */
  ratio?: number;
}

/**
 * Oat flake half-length as a multiple of the sim food radius (real flakes are 5 to 10 mm). 3.3 draws a
 * tweezers oat about 8 mm long on the 9 cm dish (4.2 made them look huge beside the network, critic r00).
 */
export const OAT_SCALE = 3.3;
/** Fraction of full size left when a flake is eaten. */
export const OAT_EATEN_SCALE = 0.42;
/**
 * Remaining share at which a flake draws as eaten bare: the phase reader (app/shell.ts readPhase) calls an
 * oat eaten out under 5% left, so the picture reaches its eaten look at the same point (backlog O10).
 */
export const OAT_EATEN_AT = 0.05;
/** Salt cluster spread and tablet half-size as multiples of the sim radius. */
export const SALT_SCALE = 2.4;
export const TABLET_SCALE = 1.7;

/** The five tablet ratios, protein:carb, and their color codes (cool hues; never the gel's yellow). */
export const TABLET_RATIOS: ReadonlyArray<{ label: string; protein: number; color: number }> = [
  { label: '1:3', protein: 0.25, color: 0x2f6fd0 },
  { label: '1:2', protein: 1 / 3, color: 0x1f9e9a },
  { label: '1:1', protein: 0.5, color: 0x6f5fd0 },
  { label: '2:1', protein: 2 / 3, color: 0xb04fae },
  { label: '3:1', protein: 0.75, color: 0xd04a72 },
];

/** Flake thickness at its thickest point, in local units (flake half-length = 1): about 0.4 mm on a typical flake. */
const OAT_THICK = 0.085;
const GRID = 40;

interface Atlas { cols: number; rows: number; variants: Array<{ col: number; row: number; bbox: number[] }> }
const ATLAS = oatAtlas as Atlas;

function hash(a: number, b = 0): number {
  let h = (Math.imul(a | 0, 0x9e3779b1) ^ Math.imul(b | 0, 0x85ebca77)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39) >>> 0;
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Grid over one atlas cell's flake bbox. Size: the flake's longest bbox side spans 2 units. */
function oatGeometry(k: number): THREE.BufferGeometry {
  const v = ATLAS.variants[k]!;
  const [bx0, by0, bx1, by1] = v.bbox as [number, number, number, number];
  const pad = 0.01;
  const x0 = bx0 - pad, x1 = bx1 + pad, y0 = by0 - pad, y1 = by1 + pad;
  const s = 2 / Math.max(bx1 - bx0, by1 - by0);
  const r = rng(1000 + k);
  // Curl: a gentle bowl, stronger across one random axis (rolled flakes cup and warp).
  const cupA = 0.05 + r() * 0.07, cupB = 0.01 + r() * 0.04, axis = r() * Math.PI, twist = (r() - 0.5) * 0.04;
  const pos: number[] = [], uvs: number[] = [], tan: number[] = [], idx: number[] = [];
  let minY = Infinity;
  for (let j = 0; j <= GRID; j++) {
    for (let i = 0; i <= GRID; i++) {
      const cu = x0 + (x1 - x0) * (i / GRID), cv = y0 + (y1 - y0) * (j / GRID); // cell coords, v down
      const lx = (cu - 0.5) * s, lz = (cv - 0.5) * s; // image right = +X, image down = +Z
      const a = lx * Math.cos(axis) + lz * Math.sin(axis), b = -lx * Math.sin(axis) + lz * Math.cos(axis);
      const y = cupA * a * a * 0.5 + cupB * b * b * 0.5 + twist * a * b;
      minY = Math.min(minY, y);
      pos.push(lx, y, lz);
      uvs.push((v.col + cu) / ATLAS.cols, 1 - (v.row + cv) / ATLAS.rows);
      tan.push(1, 0, 0, 1);
    }
  }
  // Rest the lowest point of the flake's middle on y = 0 (the bowl's bottom sits under the center).
  for (let p = 1; p < pos.length; p += 3) pos[p]! -= minY;
  for (let j = 0; j < GRID; j++) {
    for (let i = 0; i < GRID; i++) {
      const a = j * (GRID + 1) + i, b = a + 1, c = a + GRID + 1, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.setAttribute('tangent', new THREE.Float32BufferAttribute(tan, 4));
  return g;
}

/** Box w x h x d centered on the origin, edges rounded with radius R (catches glints like a real crystal). */
function roundedBox(w: number, h: number, d: number, R: number, seg = 4): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d, seg, seg, seg);
  const p = g.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3(), inner = new THREE.Vector3(), off = new THREE.Vector3();
  const hx = w / 2 - R, hy = h / 2 - R, hz = d / 2 - R;
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    inner.set(Math.max(-hx, Math.min(hx, v.x)), Math.max(-hy, Math.min(hy, v.y)), Math.max(-hz, Math.min(hz, v.z)));
    off.subVectors(v, inner);
    if (off.lengthSq() > 1e-12) v.copy(inner).add(off.setLength(R));
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}

/** A salt pinch: 6 to 11 near-cubic halite grains, a few with a stepped hopper face on top. */
function saltGeometry(k: number): THREE.BufferGeometry[] {
  const r = rng(5000 + k);
  const parts: THREE.BufferGeometry[] = [];
  const n = 6 + Math.floor(r() * 6);
  for (let i = 0; i < n; i++) {
    const e = 0.12 + r() * 0.16; // edge, in cluster units (cluster radius 1)
    const g = roundedBox(e * (0.9 + r() * 0.2), e * (0.85 + r() * 0.25), e * (0.9 + r() * 0.2), e * 0.06, 2);
    const ang = r() * Math.PI * 2, dist = i === 0 ? 0 : 0.15 + Math.sqrt(r()) * 0.8;
    const tilt = new THREE.Euler((r() - 0.5) * 0.6, r() * Math.PI, (r() - 0.5) * 0.6);
    const rot = new THREE.Matrix4().makeRotationFromEuler(tilt);
    g.applyMatrix4(rot);
    g.computeBoundingBox();
    const lift = -g.boundingBox!.min.y - e * 0.1; // bedded a little into the wet agar
    g.translate(Math.cos(ang) * dist, lift, Math.sin(ang) * dist);
    parts.push(g);
    if (r() < 0.4) { // hopper step
      const hgeo = roundedBox(e * 0.55, e * 0.22, e * 0.55, e * 0.04, 1);
      hgeo.translate(0, e * 0.5, 0);
      hgeo.applyMatrix4(rot);
      hgeo.translate(Math.cos(ang) * dist, lift, Math.sin(ang) * dist);
      parts.push(hgeo);
    }
  }
  return parts;
}

/** A small agar food cube with softly rounded edges, base on y = 0. */
function tabletGeometry(): THREE.BufferGeometry {
  const g = roundedBox(2, 1.1, 2, 0.22, 10);
  g.translate(0, 0.55, 0);
  return g;
}

interface Slot { obj: THREE.Object3D; kind: FoodKind; variant: number; eaten?: THREE.UniformNode<'float', number>; mat?: THREE.Material }

export class FoodLayer {
  readonly group = new THREE.Group();
  private readonly slots: Slot[] = [];
  private readonly albedo: THREE.Texture;
  private readonly normal: THREE.Texture;
  private readonly oatGeos: THREE.BufferGeometry[] = [];
  private readonly saltGeos: THREE.BufferGeometry[][] = [];
  private tabletGeo: THREE.BufferGeometry | null = null;
  private readonly saltMat: THREE.MeshPhysicalNodeMaterial;
  private readonly tabletMats = new Map<number, THREE.MeshPhysicalNodeMaterial>();
  private contactMat: THREE.MeshBasicNodeMaterial | null = null;
  private readonly blobMats = new Map<number, THREE.MeshBasicNodeMaterial>();
  private blobGeo: THREE.BufferGeometry | null = null;
  /** Light box backlight, 0..1 (thin flake rims glow through). World may drive it; optional. */
  readonly backlight = uniform(0);

  constructor() {
    const loader = new THREE.TextureLoader();
    this.albedo = loader.load(new URL('../../assets/food/oat-albedo.png', import.meta.url).href);
    this.albedo.colorSpace = THREE.SRGBColorSpace;
    this.albedo.anisotropy = 8;
    this.normal = loader.load(new URL('../../assets/food/oat-normal.png', import.meta.url).href);
    this.normal.colorSpace = THREE.NoColorSpace;
    this.normal.anisotropy = 8;
    this.saltMat = new THREE.MeshPhysicalNodeMaterial({
      // Halite: clear-white and glassy. Opaque with strong specular and clearcoat reads better on dark
      // agar than backdrop transmission (which tints it with the dark floor and goes muddy).
      color: 0xc4cccc, roughness: 0.06, metalness: 0, ior: 1.544, specularIntensity: 1,
      clearcoat: 1, clearcoatRoughness: 0.04,
    });
    // Clear crystal on dark agar: faces seen head-on look through to the dark floor, grazing faces
    // and edges light up (a cheap Fresnel-weighted albedo standing in for refraction).
    const facing = abs(dot(normalWorld, cameraPosition.sub(positionWorld).normalize()));
    this.saltMat.colorNode = mix(vec3(0.92, 0.94, 0.95), vec3(0.05, 0.06, 0.065), pow(facing, float(2.5)));
  }

  /** Call when the light box changes (0 off, 1 on). */
  setBacklight(v: number): void { this.backlight.value = v; }

  private makeOatMaterial(eaten: THREE.UniformNode<'float', number>): THREE.MeshPhysicalNodeMaterial {
    const m = new THREE.MeshPhysicalNodeMaterial({ roughness: 0.62, metalness: 0, sheen: 0.35, sheenRoughness: 0.55, sheenColor: new THREE.Color(0xf1dfba), clearcoat: 0.12, clearcoatRoughness: 0.45, specularIntensity: 0.45 });
    const alb = texture(this.albedo, uv());
    const nrm = texture(this.normal, uv());
    const thick = nrm.a;
    // Thin papery rim: a touch brighter and warmer (light scatters through it); eaten: darker, browner.
    const thin = float(1).sub(smoothstep(0.0, 0.55, thick));
    // The sheet was shot bright on white; pull it to the bible's rolled-oat tan (#C9B48A to #A8916A).
    // A little extra contrast (creases read at macro zoom) and 25% less saturation than the sheet.
    const graded = pow(alb.rgb, vec3(1.15, 1.15, 1.15));
    const desat = mix(graded, vec3(dot(graded, vec3(0.3, 0.59, 0.11))), 0.45);
    const base = desat.mul(vec3(0.78, 0.75, 0.7)).mul(mix(vec3(1, 1, 1), vec3(1.08, 1.04, 0.96), thin));
    // Eaten (O10): the plasmodium strips the starch and leaves a pale, papery husk that crumbles. The flake
    // bleaches toward a washed-out grey cream, and holes open through it (static noise in the flake's own
    // uv, so it never boils) while the thin rim erodes away first.
    const eatenTint = mix(vec3(1, 1, 1), vec3(1.22, 1.2, 1.12), smoothstep(0.2, 1.0, eaten));
    const bleached = mix(base, vec3(dot(base, vec3(0.3, 0.59, 0.11))).mul(vec3(1.0, 0.98, 0.92)), smoothstep(0.15, 0.9, eaten).mul(0.8));
    m.colorNode = bleached.mul(eatenTint);
    // Cut-out by discard, in the color pass and the shadow pass (alphaTest alone does not reach shadows).
    // The rim itself is alpha to coverage over the scene pass's 4x MSAA, so the silhouette is soft, not a
    // hard paper cut-out edge (critic r00).
    const crumbleN = mx_noise_float(vec3(uv().mul(9.0), 2.3)).mul(0.5).add(mx_noise_float(vec3(uv().mul(23.0), 5.1)).mul(0.25)).add(0.5);
    const crumble = crumbleN.sub(eaten.mul(0.42));
    const rimCut = float(0.12).add(eaten.mul(0.3));
    m.maskNode = alb.a.greaterThan(rimCut).and(crumble.greaterThan(0.18));
    m.opacityNode = smoothstep(0.25, 0.75, alb.a).mul(float(1).sub(eaten.mul(0.25)));
    m.alphaToCoverage = true;
    m.maskShadowNode = alb.a.greaterThan(0.5); // only matters if castShadow is turned back on
    // Creases and bran streaks are duller than the pressed flat faces.
    m.roughnessNode = mix(float(0.5), float(0.8), smoothstep(0.75, 0.35, alb.g));
    m.normalMap = this.normal;
    m.normalScale = new THREE.Vector2(1.5, 1.5);
    // Body: vertices lifted by the thickness channel (blurred mip so the rim rounds over).
    const t = texture(this.normal, uv()).level(float(2)).a;
    m.positionNode = positionLocal.add(vec3(0, t.mul(OAT_THICK), 0));
    // Light box: the rim and thin spots glow amber-cream; the thick middle stays dark.
    m.emissiveNode = alb.rgb.mul(vec3(1.0, 0.85, 0.6)).mul(thin.mul(0.9).add(0.08)).mul(this.backlight).mul(eatenTint);
    m.side = THREE.DoubleSide;
    return m;
  }

  /** Soft contact shadow under a flake: the silhouette at a blurry mip, darkening the wet agar. */
  private contactMaterial(): THREE.MeshBasicNodeMaterial {
    if (this.contactMat) return this.contactMat;
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    m.colorNode = vec3(0.01, 0.012, 0.014);
    // Contact shadows exist under the lamp, not on a backlit light box (no dark halos there).
    m.opacityNode = texture(this.albedo, uv()).level(float(4)).a.mul(0.65).mul(float(1).sub(this.backlight.mul(0.6)));
    m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -2;
    this.contactMat = m;
    return m;
  }

  /** Soft radial contact shadow (salt, tablets): a flat quad of radius 1, darkest in the middle. */
  private blobDecal(strength: number, y: number, size: number): THREE.Mesh {
    let m = this.blobMats.get(strength);
    if (!m) {
      m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
      m.colorNode = vec3(0.01, 0.012, 0.014);
      const d = uv().sub(0.5).length().mul(2);
      m.opacityNode = smoothstep(float(1), float(0.15), d).mul(strength).mul(float(1).sub(this.backlight.mul(0.95)));
      m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -2;
      this.blobMats.set(strength, m);
    }
    this.blobGeo ??= new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(this.blobGeo, m);
    mesh.scale.setScalar(size); mesh.position.y = y; mesh.renderOrder = 1;
    return mesh;
  }

  private tabletMat(ratioIndex: number): THREE.MeshPhysicalNodeMaterial {
    let m = this.tabletMats.get(ratioIndex);
    if (!m) {
      const c = new THREE.Color(TABLET_RATIOS[ratioIndex]!.color);
      m = new THREE.MeshPhysicalNodeMaterial({
        color: c.clone().lerp(new THREE.Color(0xffffff), 0.1), roughness: 0.1, metalness: 0, transmission: 0.35, thickness: 0.01, ior: 1.34,
        attenuationColor: c, attenuationDistance: 0.006, clearcoat: 1, clearcoatRoughness: 0.05, specularIntensity: 1,
      });
      this.tabletMats.set(ratioIndex, m);
    }
    return m;
  }

  private build(kind: FoodKind, variant: number, ratioIndex: number): Slot {
    if (kind === 'oat') {
      const geo = (this.oatGeos[variant] ??= oatGeometry(variant));
      const eaten = uniform(0);
      const mat = this.makeOatMaterial(eaten);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = false; mesh.receiveShadow = false;
      const contact = new THREE.Mesh(geo, this.contactMaterial());
      contact.scale.set(1.14, 0, 1.14); // flattened onto the agar, a little wider than the flake
      // Offset away from the lamp (up and left, world -x, -z) so the flake reads as lying on the gel (set in sync).
      contact.renderOrder = 1;
      const grp = new THREE.Group();
      grp.add(contact, mesh);
      return { obj: grp, kind, variant, eaten, mat };
    }
    if (kind === 'salt') {
      const parts = (this.saltGeos[variant] ??= saltGeometry(variant));
      const grp = new THREE.Group();
      for (const g of parts) { const m = new THREE.Mesh(g, this.saltMat); m.castShadow = false; m.receiveShadow = false; grp.add(m); }
      grp.add(this.blobDecal(0.45, 0.002, 1.15));
      return { obj: grp, kind, variant };
    }
    const geo = (this.tabletGeo ??= tabletGeometry());
    const mesh = new THREE.Mesh(geo, this.tabletMat(ratioIndex));
    mesh.castShadow = false; mesh.receiveShadow = false;
    const grp = new THREE.Group();
    grp.add(this.blobDecal(0.7, 0.05, 1.45), mesh);
    return { obj: grp, kind, variant: ratioIndex };
  }

  /** Syncs meshes with food objects (dish units 0..1). */
  sync(foods: readonly FoodView[]): void {
    foods.forEach((f, i) => {
      const kind = f.kind ?? DEV_MIX[i % DEV_MIX.length] ?? 'oat';
      const seed = f.id ?? Math.round(f.x * 1e4) * 7919 + Math.round(f.y * 1e4);
      const ratioIndex = kind === 'tablet' ? nearestRatio(f.ratio ?? (DEV_MIX.length ? (i % 5) / 4 * 0.5 + 0.25 : 0.5)) : 0;
      const variant = kind === 'oat' ? (f.variant ?? Math.floor(hash(seed, 1) * ATLAS.variants.length)) % ATLAS.variants.length
        : kind === 'salt' ? (f.variant ?? Math.floor(hash(seed, 2) * 6)) % 6 : ratioIndex;
      let s = this.slots[i];
      if (!s || s.kind !== kind || s.variant !== variant) {
        if (s) { this.group.remove(s.obj); s.mat?.dispose(); }
        s = this.build(kind, variant, ratioIndex);
        this.slots[i] = s;
        this.group.add(s.obj);
      }
      const o = s.obj;
      o.visible = true;
      const rem = Math.min(1, Math.max(0, (f.remaining - OAT_EATEN_AT) / (1 - OAT_EATEN_AT)));
      o.rotation.set(0, hash(seed, 3) * Math.PI * 2, 0);
      if (kind === 'oat') {
        const r = f.radius * OAT_SCALE * (0.85 + 0.3 * hash(seed, 4)) * (OAT_EATEN_SCALE + (1 - OAT_EATEN_SCALE) * rem);
        o.scale.set(r, r, r);
        if (s.eaten) s.eaten.value = 1 - rem;
        o.position.set(f.x - 0.5, AGAR_TOP + 0.00015, f.y - 0.5);
        // Contact shadow offset fixed in world space (away from the lamp) whatever the flake's turn.
        const th = o.rotation.y; const c = o.children[0];
        if (c) c.position.set(0.06 * Math.cos(th) - 0.05 * Math.sin(th), 0, 0.06 * Math.sin(th) + 0.05 * Math.cos(th));
        // The contact shadow thins with the flake: a crumbled husk barely shades the agar.
        if (c) { const k = 1.14 * (1 - 0.75 * (1 - rem)); c.scale.set(k, 0, k); }
      } else if (kind === 'salt') {
        const r = f.radius * SALT_SCALE * (0.7 + 0.3 * rem);
        o.scale.set(r, r, r);
        o.position.set(f.x - 0.5, AGAR_TOP, f.y - 0.5);
      } else {
        const r = f.radius * TABLET_SCALE;
        o.scale.set(r, r * (0.6 + 0.4 * rem), r);
        o.position.set(f.x - 0.5, AGAR_TOP - r * 0.04, f.y - 0.5);
      }
    });
    for (let i = foods.length; i < this.slots.length; i++) this.slots[i]!.obj.visible = false;
  }
}

/** Dev only: ?foodmix=1 shows oats, salt and tablets in turn, to judge all three kinds in one shot. */
const DEV_MIX: readonly FoodKind[] = import.meta.env.DEV && typeof location !== 'undefined' && new URLSearchParams(location.search).get('foodmix') === '1' ? ['oat', 'salt', 'tablet'] : [];

function nearestRatio(protein: number): number {
  let best = 0;
  TABLET_RATIOS.forEach((t, i) => { if (Math.abs(t.protein - protein) < Math.abs(TABLET_RATIOS[best]!.protein - protein)) best = i; });
  return best;
}

interface SaltMark { grp: THREE.Group; grains: THREE.Group; ring: THREE.Mesh; shadow: THREE.Mesh; ringMat: THREE.MeshBasicNodeMaterial; ringOp: THREE.UniformNode<'float', number>; r: number }

/**
 * Salt crystals from the Salt tool (M8 polish T2): a pinch of halite grains that read at Macro zoom
 * (bigger and brighter than the tablet-scale food salt) and a brine ring in the agar round them that
 * spreads and fades as the salt dissolves. The repel field it paints decays on its own (repelDecay),
 * so the caller drives each mark with the fraction of that salt still in the agar (1 fresh, 0 gone).
 */
export class SaltMarks {
  readonly group = new THREE.Group();
  private readonly grainMat: THREE.MeshPhysicalNodeMaterial;
  private readonly shadowMat: THREE.MeshBasicNodeMaterial;
  private readonly quad = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
  private readonly geos = new Map<number, THREE.BufferGeometry[]>();
  private readonly backlight = uniform(0);
  private readonly marks: SaltMark[] = [];

  constructor() {
    this.group.name = 'salt-marks';
    // Bright clear-white grains: a Fresnel-weighted albedo (no refraction, as for the food salt) but
    // much lighter, glossy, with a little emissive at the edges so facets still sparkle on dim agar.
    const m = new THREE.MeshPhysicalNodeMaterial({ roughness: 0.05, metalness: 0, ior: 1.544, specularIntensity: 1, clearcoat: 1, clearcoatRoughness: 0.03 });
    const facing = abs(dot(normalWorld, cameraPosition.sub(positionWorld).normalize()));
    m.colorNode = mix(vec3(0.98, 0.99, 1.0), vec3(0.62, 0.68, 0.7), pow(facing, float(3)));
    m.emissiveNode = vec3(0.16, 0.17, 0.18).mul(float(1).sub(pow(facing, float(2))));
    this.grainMat = m;
    const sh = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    sh.colorNode = vec3(0.01, 0.012, 0.014);
    sh.opacityNode = smoothstep(float(1), float(0.2), uv().sub(0.5).length().mul(2)).mul(0.5).mul(float(1).sub(this.backlight.mul(0.95)));
    sh.polygonOffset = true; sh.polygonOffsetFactor = -2; sh.polygonOffsetUnits = -2;
    this.shadowMat = sh;
  }

  setBacklight(v: number): void { this.backlight.value = v; }

  /** A pinch of 4 to 7 grains within a radius of 1 (scaled by the mark's spread). */
  private grainGeos(seed: number): THREE.BufferGeometry[] {
    const k = seed % 6;
    const have = this.geos.get(k);
    if (have) return have;
    const rnd = rng(9100 + k);
    const g: THREE.BufferGeometry[] = [];
    const n = 4 + Math.floor(rnd() * 4);
    for (let i = 0; i < n; i++) {
      const e = 0.26 + rnd() * 0.2; // grain edge in cluster units: 0.5 to 0.8 mm on a 1.7 mm pinch
      const box = roundedBox(e * (0.9 + rnd() * 0.2), e * (0.8 + rnd() * 0.3), e * (0.9 + rnd() * 0.2), e * 0.07, 2);
      box.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler((rnd() - 0.5) * 0.7, rnd() * Math.PI, (rnd() - 0.5) * 0.7)));
      box.computeBoundingBox();
      const ang = rnd() * Math.PI * 2; const dist = i === 0 ? 0 : 0.25 + Math.sqrt(rnd()) * 0.5;
      box.translate(Math.cos(ang) * dist, -box.boundingBox!.min.y - e * 0.12, Math.sin(ang) * dist);
      g.push(box);
    }
    this.geos.set(k, g);
    return g;
  }

  /** Brine ring material with its own opacity: a pale glossy halo with a brighter spreading rim. */
  private ring(ringOp: THREE.UniformNode<'float', number>): THREE.MeshBasicNodeMaterial {
    const r = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    const d = uv().sub(0.5).length().mul(2);
    const rim = smoothstep(float(0.62), float(0.86), d).mul(smoothstep(float(1), float(0.88), d));
    const fill = smoothstep(float(0.9), float(0.2), d);
    r.colorNode = vec3(0.86, 0.9, 0.92);
    r.opacityNode = fill.mul(0.16).add(rim.mul(0.42)).mul(ringOp).mul(float(1).sub(this.backlight.mul(0.6)));
    r.polygonOffset = true; r.polygonOffsetFactor = -1; r.polygonOffsetUnits = -1;
    return r;
  }

  /** Lays a pinch at (x, y) dish units with spread r; returns its index for update(). */
  add(x: number, y: number, r: number, seed: number): number {
    const grp = new THREE.Group();
    const grains = new THREE.Group();
    for (const g of this.grainGeos(seed)) grains.add(new THREE.Mesh(g, this.grainMat));
    grains.rotation.y = seed * 2.399;
    const ringOp = uniform(1);
    const ringMat = this.ring(ringOp);
    const ring = new THREE.Mesh(this.quad, ringMat);
    ring.position.y = 0.0003; ring.renderOrder = 1;
    const shadow = new THREE.Mesh(this.quad, this.shadowMat);
    shadow.position.y = 0.0005; shadow.renderOrder = 1;
    grp.add(ring, shadow, grains);
    grp.position.set(x - 0.5, AGAR_TOP, y - 0.5);
    this.group.add(grp);
    this.marks.push({ grp, grains, ring, shadow, ringMat, ringOp, r });
    this.update(this.marks.length - 1, 1);
    return this.marks.length - 1;
  }

  /** left: fraction of the salt still in the agar (1 fresh .. 0 gone). Grains shrink first, the ring spreads and fades. */
  update(i: number, left: number): void {
    const m = this.marks[i];
    if (!m) return;
    const k = Math.max(0, Math.min(1, left));
    const grain = Math.sqrt(Math.max(0, (k - 0.15) / 0.85));
    m.grains.visible = grain > 0.03;
    m.grains.scale.setScalar(m.r * Math.max(0.03, grain));
    m.shadow.visible = m.grains.visible;
    m.shadow.scale.setScalar(m.r * 0.95 * Math.max(0.3, grain));
    m.ring.scale.setScalar(m.r * (1.35 + 1.4 * (1 - k)));
    m.ringOp.value = Math.min(1, k * 1.4);
    m.grp.visible = k > 0.02;
  }

  get count(): number { return this.marks.length; }

  clear(): void {
    for (const m of this.marks) { m.grp.removeFromParent(); m.ringMat.dispose(); }
    this.marks.length = 0;
  }

  dispose(): void {
    this.clear();
    this.group.removeFromParent();
    for (const gs of this.geos.values()) for (const g of gs) g.dispose();
    this.grainMat.dispose(); this.shadowMat.dispose(); this.quad.dispose();
  }
}
