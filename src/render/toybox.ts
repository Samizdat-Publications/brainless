// Toy box props on the agar (DESIGN 6b, PLAN M5 task 10): copper coin, glass beads, sugar cube,
// ice cube, toy bricks, the laser dot and its fading trail, and the pooled water of a tilted dish.
// Every prop stands on AGAR_TOP (lowest point touching the agar, never floating or sunk) with a
// soft contact-shadow decal like the salt and tablets (no shadow maps: D-019). Cheap physical
// materials; the glass and ice use the salt crystal's Fresnel albedo trick instead of transmission.
// Positions are dish units (x right, y down); world x = x - 0.5, world z = y - 0.5.
import * as THREE from 'three/webgpu';
import { uv, uniform, vec3, float, mix, smoothstep, pow, dot, abs, normalWorld, cameraPosition, positionWorld } from 'three/tsl';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { AGAR_TOP } from './floor.ts';

export interface ToyMesh { obj: THREE.Object3D; dispose(): void }

const place = (o: THREE.Object3D, x: number, y: number): void => { o.position.set(x - 0.5, AGAR_TOP, y - 0.5); };

function fresnelColor(edge: [number, number, number], core: [number, number, number], p: number) {
  const facing = abs(dot(normalWorld, cameraPosition.sub(positionWorld).normalize()));
  return mix(vec3(...edge), vec3(...core), pow(facing, float(p)));
}

function canvasTex(n: number, draw: (ctx: CanvasRenderingContext2D, n: number) => void, srgb = true): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = n;
  draw(c.getContext('2d')!, n);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Deterministic speckle so every build looks the same. */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

export class ToyLayer {
  readonly group = new THREE.Group();
  /** Light box backlight 0..1 (contact shadows fade on the light box). */
  readonly backlight = uniform(0);
  private readonly shadowMat: THREE.MeshBasicNodeMaterial;
  private readonly quad = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
  private readonly mats = new Map<string, THREE.Material>();
  private readonly geos = new Map<string, THREE.BufferGeometry>();
  private laserDot: THREE.Group | null = null;
  private laserCore: THREE.MeshBasicNodeMaterial | null = null;
  private laserGlow: THREE.MeshBasicNodeMaterial | null = null;
  private readonly laserColor = uniform(new THREE.Color(0xffffff));
  private readonly trailMat: THREE.MeshBasicNodeMaterial;
  private pool: THREE.Group | null = null;
  private poolMat: THREE.MeshPhysicalMaterial | null = null;

  constructor() {
    this.group.name = 'toybox';
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    m.colorNode = vec3(0.01, 0.012, 0.014);
    const d = uv().sub(0.5).length().mul(2);
    m.opacityNode = smoothstep(float(1), float(0.1), d).mul(0.62).mul(float(1).sub(this.backlight.mul(0.95)));
    m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -2;
    this.shadowMat = m;
    // Laser trail: additive spots that fade with the light painted in the sim.
    const t = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    const td = uv().sub(0.5).length().mul(2);
    t.colorNode = this.laserColor;
    t.opacityNode = smoothstep(float(1), float(0), td).pow(2).mul(0.35);
    t.polygonOffset = true; t.polygonOffsetFactor = -3; t.polygonOffsetUnits = -3;
    this.trailMat = t;
  }

  setBacklight(v: number): void { this.backlight.value = v; }

  private geo<T extends THREE.BufferGeometry>(key: string, make: () => T): T {
    let g = this.geos.get(key) as T | undefined;
    if (!g) { g = make(); this.geos.set(key, g); }
    return g;
  }
  private mat<T extends THREE.Material>(key: string, make: () => T): T {
    let m = this.mats.get(key) as T | undefined;
    if (!m) { m = make(); this.mats.set(key, m); }
    return m;
  }

  /** Soft radial contact shadow, sx by sz half-size, lying on the agar. */
  private shadow(sx: number, sz = sx): THREE.Mesh {
    const s = new THREE.Mesh(this.quad, this.shadowMat);
    s.scale.set(sx, 1, sz); s.position.y = 0.0006; s.renderOrder = 1;
    return s;
  }

  private add(o: THREE.Object3D): ToyMesh {
    this.group.add(o);
    return { obj: o, dispose: () => { o.removeFromParent(); } };
  }

  // ---------- copper coin ----------
  coin(x: number, y: number, r: number, haloR: number, seed: number): ToyMesh {
    const thick = 1.5 / 96;
    const geo = this.geo('coin', () => new THREE.CylinderGeometry(1, 1, 1, 96, 1).translate(0, 0.5, 0));
    const face = this.mat('coin-face', () => {
      const tex = canvasTex(512, (ctx, n) => {
        const g = ctx.createRadialGradient(n * 0.45, n * 0.4, n * 0.05, n / 2, n / 2, n / 2);
        g.addColorStop(0, '#d98b5f'); g.addColorStop(0.7, '#b0623a'); g.addColorStop(1, '#7c3f22');
        ctx.fillStyle = g; ctx.fillRect(0, 0, n, n);
        // Rim, a struck portrait medallion and a little verdigris in the recesses.
        ctx.strokeStyle = 'rgba(70, 32, 14, 0.75)'; ctx.lineWidth = n * 0.02;
        ctx.beginPath(); ctx.arc(n / 2, n / 2, n * 0.45, 0, Math.PI * 2); ctx.stroke();
        ctx.lineWidth = n * 0.012;
        ctx.beginPath(); ctx.arc(n / 2, n / 2, n * 0.4, 0, Math.PI * 2); ctx.stroke();
        ctx.beginPath(); ctx.ellipse(n * 0.5, n * 0.5, n * 0.17, n * 0.22, -0.2, 0, Math.PI * 2); ctx.stroke();
        const rnd = lcg(7);
        for (let i = 0; i < 380; i++) {
          const a = rnd() * Math.PI * 2; const rr = n * (0.38 + rnd() * 0.08);
          ctx.fillStyle = `rgba(80, 150, 125, ${0.15 + rnd() * 0.25})`;
          ctx.fillRect(n / 2 + Math.cos(a) * rr, n / 2 + Math.sin(a) * rr, 2 + rnd() * 4, 2 + rnd() * 4);
        }
        for (let i = 0; i < 2500; i++) { ctx.fillStyle = `rgba(40, 20, 10, ${rnd() * 0.12})`; ctx.fillRect(rnd() * n, rnd() * n, 1.5, 1.5); }
      });
      return new THREE.MeshPhysicalMaterial({ map: tex, metalness: 1, roughness: 0.24, clearcoat: 0.35, clearcoatRoughness: 0.3, envMapIntensity: 1.4 });
    });
    const edge = this.mat('coin-edge', () => new THREE.MeshPhysicalMaterial({ color: 0x9a5530, metalness: 1, roughness: 0.22 }));
    const mesh = new THREE.Mesh(geo, [edge, face, face]);
    mesh.scale.set(r, thick, r);
    mesh.rotation.y = seed * 2.1;
    // The toxic halo: a faint blue-green tinge in the agar where copper ions spread.
    const halo = this.mat('coin-halo', () => {
      const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
      m.colorNode = vec3(0.16, 0.42, 0.38);
      const d = uv().sub(0.5).length().mul(2);
      m.opacityNode = smoothstep(float(1), float(0.55), d).mul(0.22).mul(float(1).sub(this.backlight.mul(0.5)));
      m.polygonOffset = true; m.polygonOffsetFactor = -1; m.polygonOffsetUnits = -1;
      return m;
    });
    const h = new THREE.Mesh(this.quad, halo);
    h.scale.setScalar(haloR); h.position.y = 0.0004; h.renderOrder = 1;
    const g = new THREE.Group();
    g.add(h, this.shadow(r * 1.12), mesh);
    place(g, x, y);
    return this.add(g);
  }

  // ---------- glass bead ----------
  bead(x: number, y: number, r: number, seed: number): ToyMesh {
    const geo = this.geo('bead', () => new THREE.SphereGeometry(1, 40, 24));
    const glass = this.mat(`bead-${seed % 3}`, () => {
      const tint: [number, number, number][] = [[0.86, 0.93, 0.95], [0.78, 0.9, 0.86], [0.88, 0.9, 0.97]];
      const m = new THREE.MeshPhysicalNodeMaterial({ roughness: 0.04, metalness: 0, ior: 1.52, specularIntensity: 1, clearcoat: 1, clearcoatRoughness: 0.03 });
      m.colorNode = fresnelColor(tint[seed % 3]!, [0.05, 0.065, 0.07], 2.2);
      return m;
    });
    const mesh = new THREE.Mesh(geo, glass);
    // A bead rests on the agar with its lowest point just pressed into the soft gel surface.
    mesh.scale.setScalar(r); mesh.position.y = r * 0.97;
    const g = new THREE.Group();
    g.add(this.shadow(r * 1.05), mesh);
    place(g, x, y);
    return this.add(g);
  }

  // ---------- sugar cube ----------
  /** set(scale, haloR, glow): cube scale 1 to 0 as it dissolves, syrup halo radius, halo strength 1 to 0. */
  sugar(x: number, y: number, half: number, seed: number): ToyMesh & { set(scale: number, haloR: number, glow?: number): void } {
    const geo = this.geo('cube', () => new RoundedBoxGeometry(2, 2, 2, 3, 0.18).translate(0, 1, 0));
    const mat = this.mat('sugar', () => {
      const tex = canvasTex(256, (ctx, n) => {
        ctx.fillStyle = '#f1efe8'; ctx.fillRect(0, 0, n, n);
        const rnd = lcg(11);
        for (let i = 0; i < 3200; i++) {
          const v = 200 + Math.floor(rnd() * 55);
          ctx.fillStyle = `rgb(${v}, ${v - 2}, ${v - 8})`;
          ctx.fillRect(rnd() * n, rnd() * n, 2 + rnd() * 3, 2 + rnd() * 3);
        }
      });
      return new THREE.MeshPhysicalMaterial({ map: tex, roughness: 0.72, metalness: 0, sheen: 0.6, sheenRoughness: 0.4, sheenColor: new THREE.Color(0xffffff), specularIntensity: 0.6 });
    });
    const cube = new THREE.Mesh(geo, mat);
    cube.rotation.y = seed * 1.3;
    // Seated in the soft agar: the base sinks a little into the gel (the wet foot below).
    cube.position.y = -half * 0.12;
    // Syrup: a clear amber gradient spreading through the agar, strongest at the cube and fading out, with a
    // faint brighter edge where the spreading syrup meets dry agar. Each cube has its own strength.
    const glowU = uniform(1);
    const syrup = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    {
      const d = uv().sub(0.5).length().mul(2);
      const core = float(1).sub(smoothstep(float(0), float(1), d)).pow(1.6);
      const edge = smoothstep(float(0.78), float(0.93), d).mul(smoothstep(float(1), float(0.94), d));
      syrup.colorNode = mix(vec3(0.95, 0.72, 0.32), vec3(1.0, 0.86, 0.55), edge);
      syrup.opacityNode = core.mul(0.42).add(edge.mul(0.16)).mul(glowU).mul(float(1).sub(this.backlight.mul(0.5)));
      syrup.polygonOffset = true; syrup.polygonOffsetFactor = -1; syrup.polygonOffsetUnits = -1;
    }
    const halo = new THREE.Mesh(this.quad, syrup);
    halo.position.y = 0.0004; halo.renderOrder = 1;
    // Wet foot: the dark ring of syrup-soaked agar right round the base, where it sits in the gel.
    const foot = this.mat('sugar-foot', () => {
      const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
      const d = uv().sub(0.5).length().mul(2);
      m.colorNode = vec3(0.12, 0.08, 0.03);
      m.opacityNode = smoothstep(float(1), float(0.55), d).mul(0.55).mul(float(1).sub(this.backlight.mul(0.9)));
      m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -2;
      return m;
    });
    const wet = new THREE.Mesh(this.quad, foot);
    wet.position.y = 0.0005; wet.renderOrder = 1;
    const shadow = this.shadow(half * 1.25);
    // The lamp is up and to the left (world -x, -z): the cube's shadow falls a little down and right.
    shadow.position.x = half * 0.35; shadow.position.z = half * 0.3;
    const g = new THREE.Group();
    g.add(halo, wet, shadow, cube);
    place(g, x, y);
    const set = (scale: number, haloR: number, glow = 1) => {
      cube.visible = scale > 0.04;
      const s2 = Math.max(0.001, half * scale);
      cube.scale.setScalar(s2);
      cube.position.y = -s2 * 0.12;
      // Shadow and wet foot shrink with the cube and go with it (no dark dot left behind, critic r00).
      shadow.visible = cube.visible; wet.visible = cube.visible;
      shadow.scale.set(half * 1.25 * Math.max(0.3, scale), 1, half * 1.25 * Math.max(0.3, scale));
      shadow.position.x = s2 * 0.35; shadow.position.z = s2 * 0.3;
      wet.scale.setScalar(half * 1.35 * Math.max(0.3, scale));
      halo.scale.setScalar(haloR);
      glowU.value = glow;
      halo.visible = glow > 0.01;
    };
    set(1, half * 1.8, 1);
    this.group.add(g);
    return { obj: g, dispose: () => { g.removeFromParent(); syrup.dispose(); }, set };
  }

  // ---------- ice cube ----------
  ice(x: number, y: number, half: number, seed: number): ToyMesh & { set(scale: number, puddleR: number, wet: number): void } {
    const geo = this.geo('cube', () => new RoundedBoxGeometry(2, 2, 2, 3, 0.18).translate(0, 1, 0));
    const mat = this.mat('ice', () => {
      // Clear ice: see-through in the middle (the dark agar shows), frosty bright at grazing edges.
      const m = new THREE.MeshPhysicalNodeMaterial({ roughness: 0.06, metalness: 0, ior: 1.31, specularIntensity: 1, clearcoat: 1, clearcoatRoughness: 0.04, transparent: true });
      m.colorNode = fresnelColor([0.9, 0.96, 1.0], [0.42, 0.55, 0.62], 1.4);
      const facing = abs(dot(normalWorld, cameraPosition.sub(positionWorld).normalize()));
      m.opacityNode = mix(float(0.92), float(0.42), pow(facing, float(1.5)));
      return m;
    });
    const cube = new THREE.Mesh(geo, mat);
    cube.rotation.y = seed * 1.7;
    // Meltwater: a glossy darker film on the agar, spreading as it melts.
    const water = new THREE.MeshPhysicalMaterial({ color: 0x5f7f8c, roughness: 0.03, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.02, transparent: true, opacity: 0, depthWrite: false, alphaMap: this.radialAlpha() });
    water.polygonOffset = true; water.polygonOffsetFactor = -1; water.polygonOffsetUnits = -1;
    const puddle = new THREE.Mesh(this.quad, water);
    puddle.position.y = 0.0004; puddle.renderOrder = 1;
    const shadow = this.shadow(half * 1.4);
    const g = new THREE.Group();
    g.add(puddle, shadow, cube);
    place(g, x, y);
    const set = (scale: number, puddleR: number, wet: number) => {
      cube.visible = scale > 0.02;
      cube.scale.setScalar(Math.max(0.001, half * scale));
      shadow.visible = cube.visible;
      shadow.scale.set(half * 1.4 * Math.max(0.2, scale), 1, half * 1.4 * Math.max(0.2, scale));
      puddle.scale.setScalar(puddleR);
      water.opacity = Math.min(0.32, wet * 1.6);
    };
    set(1, half, 0);
    this.group.add(g);
    return { obj: g, dispose: () => { g.removeFromParent(); water.dispose(); }, set };
  }

  private radialAlpha(): THREE.Texture {
    const key = 'radial-alpha';
    const m = this.mats.get(key) as unknown as { tex?: THREE.Texture } | undefined;
    if (m?.tex) return m.tex;
    const tex = canvasTex(128, (ctx, n) => {
      const g = ctx.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2);
      g.addColorStop(0, '#fff'); g.addColorStop(0.6, '#fff'); g.addColorStop(1, '#000');
      ctx.fillStyle = g; ctx.fillRect(0, 0, n, n);
    }, false);
    const holder = new THREE.MeshBasicMaterial();
    (holder as unknown as { tex: THREE.Texture }).tex = tex;
    this.mats.set(key, holder);
    return tex;
  }

  // ---------- toy brick ----------
  brick(x: number, y: number, angle: number, len: number, w: number, h: number, color: number): ToyMesh {
    const body = this.geo('brick', () => new RoundedBoxGeometry(1, 1, 1, 2, 0.04).translate(0, 0.5, 0));
    const stud = this.geo('stud', () => new THREE.CylinderGeometry(1, 1, 1, 32).translate(0, 0.5, 0));
    const mat = this.mat(`brick-${color}`, () => new THREE.MeshPhysicalMaterial({ color, roughness: 0.28, metalness: 0, clearcoat: 0.7, clearcoatRoughness: 0.12, specularIntensity: 0.8 }));
    const g = new THREE.Group();
    const b = new THREE.Mesh(body, mat);
    b.scale.set(len, h, w);
    g.add(b);
    // Four studs on top: 4.8 mm across, 1.7 mm tall, on an 8 mm pitch.
    const sr = 2.4 / 96; const sh = 1.7 / 96; const pitch = len / 4;
    for (let i = 0; i < 4; i++) {
      const s = new THREE.Mesh(stud, mat);
      s.scale.set(sr, sh, sr); s.position.set(-len / 2 + pitch * (i + 0.5), h, 0);
      g.add(s);
    }
    g.add(this.shadow(len * 0.62, w * 0.85));
    // Dish y grows toward +z: an angle a in dish space is a rotation of -a about world y.
    g.rotation.y = -angle;
    place(g, x, y);
    return this.add(g);
  }

  // ---------- laser ----------
  /** Shows the dot at (x, y) in the filter's color, or hides it (null). */
  laser(p: { x: number; y: number } | null, color: number, r: number, t: number): void {
    if (!this.laserDot) {
      const core = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
      const d = uv().sub(0.5).length().mul(2);
      // HDR core (well over the bloom threshold) with a soft rim; the color whitens in the middle.
      core.colorNode = mix(this.laserColor, vec3(1, 1, 1), smoothstep(float(0.45), float(0), d).mul(0.7)).mul(6);
      core.opacityNode = smoothstep(float(1), float(0.25), d);
      const glow = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
      glow.colorNode = this.laserColor.mul(0.9);
      glow.opacityNode = smoothstep(float(1), float(0), d).pow(2.5).mul(0.6);
      for (const m of [core, glow]) { m.polygonOffset = true; m.polygonOffsetFactor = -4; m.polygonOffsetUnits = -4; }
      const a = new THREE.Mesh(this.quad, core); a.renderOrder = 3;
      const b = new THREE.Mesh(this.quad, glow); b.renderOrder = 3; b.scale.setScalar(4);
      this.laserDot = new THREE.Group();
      this.laserDot.add(b, a);
      this.laserCore = core; this.laserGlow = glow;
      this.group.add(this.laserDot);
    }
    this.laserColor.value.setHex(color);
    if (!p) { this.laserDot.visible = false; return; }
    this.laserDot.visible = true;
    const flick = 1 + 0.06 * Math.sin(t * 47) + 0.04 * Math.sin(t * 113); // speckle shimmer of a real pointer
    this.laserDot.scale.setScalar(r * 0.55 * flick);
    place(this.laserDot, p.x, p.y);
    this.laserDot.position.y += 0.0008;
  }

  /** A fading trail spot (one per painted segment); returns a setter for its remaining light (0..1). */
  trailSpot(x: number, y: number, r: number): ToyMesh & { set(k: number): void } {
    const m = new THREE.Mesh(this.quad, this.trailMat);
    m.scale.setScalar(r * 1.6); m.renderOrder = 2;
    place(m, x, y); m.position.y += 0.0005;
    const base = r * 1.6;
    return { ...this.add(m), set: (k: number) => { m.visible = k > 0.01; m.scale.setScalar(base * (0.5 + 0.5 * k)); } };
  }

  // ---------- tilt ----------
  /** Pooled water on the low side of a tilted dish: a glossy film whose alpha ramps toward (dx, dy). */
  tilt(dx: number, dy: number, strength: number, dishR: number): void {
    if (!this.pool) {
      const alpha = canvasTex(256, (ctx, n) => {
        const g = ctx.createLinearGradient(0, 0, n, 0);
        g.addColorStop(0, '#000'); g.addColorStop(0.55, '#000'); g.addColorStop(0.85, '#777'); g.addColorStop(1, '#fff');
        ctx.fillStyle = g; ctx.fillRect(0, 0, n, n);
      }, false);
      this.poolMat = new THREE.MeshPhysicalMaterial({ color: 0x5f7f8c, roughness: 0.03, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.02, transparent: true, opacity: 0.5, alphaMap: alpha, depthWrite: false });
      this.poolMat.polygonOffset = true; this.poolMat.polygonOffsetFactor = -1; this.poolMat.polygonOffsetUnits = -1;
      const disc = new THREE.Mesh(new THREE.CircleGeometry(1, 128).rotateX(-Math.PI / 2), this.poolMat);
      disc.renderOrder = 1;
      this.pool = new THREE.Group();
      this.pool.add(disc);
      this.pool.position.set(0, AGAR_TOP + 0.0003, 0);
      this.group.add(this.pool);
    }
    this.pool.visible = strength > 0;
    this.pool.scale.setScalar(dishR * 0.995);
    // The alpha ramp runs along +x of the disc's UV; turn it to point downhill (dish y is world z).
    this.pool.rotation.y = -Math.atan2(dy, dx);
    this.poolMat!.opacity = 0.22 * strength;
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const g of this.geos.values()) g.dispose();
    for (const m of this.mats.values()) m.dispose();
    this.quad.dispose();
    this.shadowMat.dispose(); this.trailMat.dispose();
    this.laserCore?.dispose(); this.laserGlow?.dispose(); this.poolMat?.dispose();
  }
}
