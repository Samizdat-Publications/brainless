// Network overlay (M3): draws Graphs (the real rail, the extracted mold network, MST, Gabriel,
// RNG, Delaunay) as thin lines just above the agar.
//
// Each edge segment is one instance of a 4-vertex quad expanded in SCREEN space in the vertex
// shader: constant pixel width at any zoom, and analytic anti-aliasing (coverage from the pixel
// distance to the centreline, about one pixel of ramp) on top of the scene pass's 4x MSAA, so
// thin lines do not shimmer when the camera pans. Each layer can carry a pale casing (a wider,
// paper-colored line underneath) so ink-blue still reads on the dark agar under the lamp.
// Lines fade as the camera zooms in, so the overlay never hides the slime at Macro detail.
import * as THREE from 'three/webgpu';
import { attribute, uniform, vec2, vec4, float, cameraProjectionMatrix, cameraViewMatrix, positionGeometry, varying, abs, clamp, normalize, mix, length, max } from 'three/tsl';
import { AGAR_TOP } from './floor.ts';
import type { Graph } from '../analysis/graph.ts';

/** ART_BIBLE colors (sRGB hex). */
export const OVERLAY_COLORS = { ink: 0x1f2a44, accent: 0x3fa7a0, paper: 0xf3eedf, gel: 0xe8a317 } as const;

export interface LayerStyle {
  color: number;
  /** Line width in pixels (at the drawing buffer's resolution). */
  width: number;
  alpha?: number;
  /** Pale casing under the line (width + casing px). 0 or undefined = none. */
  casing?: number;
  casingAlpha?: number;
  /** Casing color (default paper). */
  casingColor?: number;
  /** Height above the agar top (world units). Default just above the tallest gel; a small value lays the
   * line on the agar itself, under the gel (Map Lab geography). */
  lift?: number;
}

type UF = THREE.UniformNode<'float', number>;

interface Layer {
  group: THREE.Group;
  meshes: THREE.Mesh[];
  geo: THREE.InstancedBufferGeometry | null;
  visible: boolean;
  /** The graph drawn (kept so a palette change can restyle the layer). */
  graph: Graph | null;
}

const LIFT = 0.0045; // above the tallest gel (floor height 0.003 times a small swell)

export class NetworkOverlay {
  readonly group = new THREE.Group();
  private readonly layers = new Map<string, Layer>();
  private readonly res = uniform(new THREE.Vector2(1920, 1080));
  private readonly fade: UF = uniform(1);
  private readonly base = new THREE.PlaneGeometry(1, 2).translate(0.5, 0, 0); // x 0..1 along, y -1..1 across

  constructor() {
    this.group.name = 'network-overlay';
    this.group.renderOrder = 10;
  }

  /** Per frame: drawing-buffer size and the macro zoom (1 = whole dish). */
  update(width: number, height: number, zoom: number): void {
    this.res.value.set(width, height);
    // Full strength up to zoom 2, then fades to 35% by zoom 8.
    this.fade.value = 1 - 0.65 * Math.min(1, Math.max(0, (zoom - 2) / 6));
  }

  has(name: string): boolean { return this.layers.has(name); }
  isOn(name: string): boolean { return this.layers.get(name)?.visible ?? false; }

  /** Redraws a layer's current graph in a new style (M8 colorblind palette). */
  restyle(name: string, style: LayerStyle): void {
    const l = this.layers.get(name);
    if (l) this.setLayer(name, l.graph, style);
  }

  setVisible(name: string, on: boolean): void {
    const l = this.layers.get(name);
    if (l) { l.visible = on; l.group.visible = on; }
  }

  /** Creates or replaces a layer. A null graph clears it. Keeps the layer's visibility. */
  setLayer(name: string, graph: Graph | null, style: LayerStyle): void {
    let l = this.layers.get(name);
    if (!l) {
      l = { group: new THREE.Group(), meshes: [], geo: null, visible: true, graph: null };
      l.group.name = `overlay-${name}`;
      this.layers.set(name, l);
      this.group.add(l.group);
    }
    for (const m of l.meshes) { l.group.remove(m); (m.material as THREE.Material).dispose(); }
    l.meshes = [];
    l.geo?.dispose();
    l.geo = null;
    l.graph = graph;
    if (!graph || graph.edges.length === 0) return;
    const geo = this.buildGeometry(graph, style.lift ?? LIFT);
    l.geo = geo;
    const order = 10 + this.layers.size * 2;
    if (style.casing) {
      const c = new THREE.Mesh(geo, this.material(style.casingColor ?? OVERLAY_COLORS.paper, style.width + style.casing, style.casingAlpha ?? 0.45));
      c.frustumCulled = false; c.renderOrder = order;
      l.meshes.push(c); l.group.add(c);
    }
    const m = new THREE.Mesh(geo, this.material(style.color, style.width, style.alpha ?? 0.9));
    m.frustumCulled = false; m.renderOrder = order + 1;
    l.meshes.push(m); l.group.add(m);
    l.group.visible = l.visible;
  }

  /** Segments from each edge's path (or its straight chord), in world space just above the agar. */
  private buildGeometry(graph: Graph, lift: number): THREE.InstancedBufferGeometry {
    const segs: number[] = [];
    const y = AGAR_TOP + lift;
    for (const e of graph.edges) {
      const a = graph.nodes[e.a]; const b = graph.nodes[e.b];
      if (!a || !b) continue;
      const pts: [number, number][] = e.path && e.path.length >= 2 ? e.path : [[a.x, a.y], [b.x, b.y]];
      for (let i = 1; i < pts.length; i++) {
        const p = pts[i - 1]!; const q = pts[i]!;
        if (p[0] === q[0] && p[1] === q[1]) continue;
        segs.push(p[0] - 0.5, y, p[1] - 0.5, q[0] - 0.5, y, q[1] - 0.5);
      }
    }
    const n = segs.length / 6;
    const ia = new Float32Array(n * 3); const ib = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      ia.set(segs.slice(i * 6, i * 6 + 3), i * 3);
      ib.set(segs.slice(i * 6 + 3, i * 6 + 6), i * 3);
    }
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = this.base.index;
    geo.setAttribute('position', this.base.getAttribute('position'));
    geo.setAttribute('iA', new THREE.InstancedBufferAttribute(ia, 3));
    geo.setAttribute('iB', new THREE.InstancedBufferAttribute(ib, 3));
    geo.instanceCount = n;
    return geo;
  }

  private material(hex: number, widthPx: number, alpha: number): THREE.MeshBasicNodeMaterial {
    const mat = new THREE.MeshBasicNodeMaterial();
    mat.transparent = true;
    mat.depthWrite = false;
    mat.depthTest = true;
    mat.side = THREE.DoubleSide;
    mat.fog = false;
    const width = float(widthPx);
    const iA = attribute<'vec3'>('iA', 'vec3');
    const iB = attribute<'vec3'>('iB', 'vec3');
    const PV = cameraProjectionMatrix.mul(cameraViewMatrix);
    const cA = PV.mul(vec4(iA, 1));
    const cB = PV.mul(vec4(iB, 1));
    const half = this.res.mul(0.5);
    const sA = cA.xy.div(cA.w).mul(half);
    const sB = cB.xy.div(cB.w).mul(half);
    const d = sB.sub(sA);
    const segLen = max(length(d), float(1e-4));
    const dir = normalize(d.add(vec2(1e-6, 0)));
    const nrm = vec2(dir.y.negate(), dir.x);
    const hw = width.mul(0.5).add(1.0); // half width plus one pixel of anti-aliasing ramp
    const t = positionGeometry.x;
    const s = positionGeometry.y;
    const clip = mix(cA, cB, t);
    const along = t.mul(2).sub(1).mul(hw);
    const off = nrm.mul(s.mul(hw)).add(dir.mul(along));
    mat.vertexNode = vec4(clip.xy.add(off.div(half).mul(clip.w)), clip.z, clip.w);
    const vSide = varying(s.mul(hw), 'vOvSide');
    // Pixels beyond the segment's ends (square caps of half the width).
    const alongPx = t.mul(segLen).add(along);
    // Interpolate the position along the segment (linear across the quad), not the cap distance.
    const vAlong = varying(alongPx, 'vOvAlong');
    const vLen = varying(segLen, 'vOvLen');
    const vBeyond = max(vAlong.negate(), vAlong.sub(vLen));
    const halfW = width.mul(0.5);
    const aSide = clamp(halfW.add(0.5).sub(abs(vSide)), 0, 1);
    const aCap = clamp(halfW.add(0.5).sub(vBeyond), 0, 1);
    const col = new THREE.Color(hex).convertSRGBToLinear();
    mat.colorNode = vec4(col.r, col.g, col.b, 1);
    mat.opacityNode = aSide.mul(aCap).mul(alpha).mul(this.fade);
    return mat;
  }

  dispose(): void {
    for (const name of [...this.layers.keys()]) this.setLayer(name, null, { color: 0, width: 1 });
    this.base.dispose();
  }
}
