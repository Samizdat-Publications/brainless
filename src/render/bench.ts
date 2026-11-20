// Bench environment (Bench view and the soft background in Macro), ART_AUDIO A1 and A2.
// Built here: the bench top, back wall, window sill and frame, and the night window (a shader plane,
// render/bench/window.ts). Loaded: the props GLB from tools/blender/build_bench.py (desk lamp over
// the key light, open notebook with pencil, mug, beakers, pipette tip box, stacked petri dishes).
// The props fill in asynchronously; `ready` resolves when they are in the group.
//
// Layout: the camera (World.benchPose) looks from +x+z toward -x-z, so the bench and wall are
// turned to face it (rotation PHI about y). The bench top sits just under the light box (y -0.063).
import * as THREE from 'three/webgpu';
import { positionWorld, vec3, float, mix, mx_noise_float, smoothstep, normalView, positionViewDirection, dot, abs, pow } from 'three/tsl';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import propsUrl from '../../assets/bench/bench_props.glb?url';
import { makeWindowMaterial } from './bench/window.ts';

export interface Bench { group: THREE.Group; update(dt: number): void; ready: Promise<void> }

const BENCH_TOP = -0.064;
const PHI = Math.atan2(0.52, 0.85); // wall normal points back at the camera
const FWD = new THREE.Vector2(-Math.sin(PHI), -Math.cos(PHI)); // from the dish toward the wall (xz)
const WALL_DIST = 1.9; // dish centre to the wall, along FWD

const lin = (h: number) => { const c = new THREE.Color(h); return vec3(c.r, c.g, c.b); };

/** Black epoxy lab bench, slightly worn: low-frequency mottling, a little gloss variation. */
function benchTopMaterial(): THREE.MeshStandardNodeMaterial {
  const m = new THREE.MeshStandardNodeMaterial();
  const p = positionWorld.xz;
  const mottle = mx_noise_float(p.mul(1.7)).mul(0.5).add(0.5);
  const fine = mx_noise_float(p.mul(23)).mul(0.5).add(0.5);
  const wear = smoothstep(0.62, 0.9, mx_noise_float(p.mul(0.9).add(7.3)).mul(0.5).add(0.5));
  m.colorNode = mix(lin(0x1e2125), lin(0x2a2c2e), mottle.mul(0.7).add(fine.mul(0.3))).add(lin(0x16130f).mul(wear));
  m.roughnessNode = float(0.42).add(fine.mul(0.12)).add(wear.mul(0.2));
  m.metalnessNode = float(0);
  return m;
}

/** Thin lab glass without transmission: mostly reflection, opacity rising at grazing angles. */
function glassMaterial(): THREE.MeshPhysicalNodeMaterial {
  const m = new THREE.MeshPhysicalNodeMaterial({ color: 0xdfe8ee, roughness: 0.05, metalness: 0, transparent: true, depthWrite: false });
  const facing = abs(dot(normalView, positionViewDirection));
  m.opacityNode = float(0.06).add(pow(float(1).sub(facing), 3).mul(0.4));
  m.side = THREE.DoubleSide;
  return m;
}

function onWall(group: THREE.Group, mesh: THREE.Mesh, along: number, y: number, depth: number): void {
  // along: offset to the camera's right along the wall; depth: offset toward the camera.
  const right = new THREE.Vector2(Math.cos(PHI), -Math.sin(PHI));
  const c = FWD.clone().multiplyScalar(WALL_DIST - depth).add(right.multiplyScalar(along));
  mesh.position.set(c.x, y, c.y);
  mesh.rotation.y = PHI;
  group.add(mesh);
}

export function makeBench(): Bench {
  const group = new THREE.Group();
  group.name = 'bench';

  // Bench top: 12 x 4.4 units, back edge against the wall.
  const topDepth = 4.4;
  const top = new THREE.Mesh(new THREE.BoxGeometry(12, 0.3, topDepth), benchTopMaterial());
  onWall(group, top, -1.0, BENCH_TOP - 0.15, topDepth / 2);
  top.receiveShadow = true;

  // Back wall (painted, dark) and the night window in it.
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(16, 6), new THREE.MeshStandardNodeMaterial({ color: 0x1c2329, roughness: 0.9 }));
  onWall(group, wall, 0, BENCH_TOP + 3, -0.02);
  const win = makeWindowMaterial();
  const winGeo = new THREE.PlaneGeometry(10, 3.2);
  winGeo.translate(0, 1.6, 0);
  const glass = new THREE.Mesh(winGeo, win.material);
  onWall(group, glass, -0.6, BENCH_TOP + 0.07, -0.01);

  // Sill and mullions: painted metal frame, catches the rim light from the window.
  const frameMat = new THREE.MeshStandardNodeMaterial({ color: 0x2b3238, roughness: 0.5, metalness: 0.3 });
  const sill = new THREE.Mesh(new THREE.BoxGeometry(10.4, 0.07, 0.18), frameMat);
  onWall(group, sill, -0.6, BENCH_TOP + 0.035, 0.09);
  for (const a of [-3.2, 1.6]) {
    const mull = new THREE.Mesh(new THREE.BoxGeometry(0.09, 3.2, 0.08), frameMat);
    onWall(group, mull, a, BENCH_TOP + 1.65, 0.04);
  }

  // Props (async).
  const props = new THREE.Group();
  props.name = 'bench-props';
  group.add(props);
  const glassMat = glassMaterial();
  const ready = new GLTFLoader().loadAsync(propsUrl).then((gltf) => {
    gltf.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mat = mesh.material as THREE.MeshStandardMaterial;
      const name = mat.name ?? '';
      if (name === 'lab_glass') {
        mesh.material = glassMat;
        mesh.castShadow = false;
        mesh.renderOrder = 2;
      } else {
        // The lamp sits around the key light: its shade must not shadow the scene.
        mesh.castShadow = !mesh.name.startsWith('bench_lamp') && !(o.parent?.name ?? '').startsWith('bench_lamp');
        mesh.receiveShadow = true;
        if (name === 'lamp_bulb') mat.emissiveIntensity = 6;
        if (name === 'notebook_paper') mat.color.setScalar(0.72);
      }
    });
    // Composition for the establishing shot (world.ts benchPose): keep the foreground props
    // small and out of the dish's way so the dish stays the subject (style frame SF1-06).
    const place: Record<string, [number, number, number, number]> = {
      bench_mug: [-1.75, -0.06, -1.05, 0.62],
      bench_petri_stack: [-1.45, -0.06, -0.35, 0.7],
      bench_beakers: [-0.55, -0.06, -1.75, 0.55],
      bench_tipbox: [-2.4, -0.06, -0.6, 0.8],
    };
    // The petri stack is glass, not gray plastic; the mug is glazed stoneware.
    const glaze = new THREE.MeshPhysicalNodeMaterial({ color: 0x8a5a3c, roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.12 });
    gltf.scene.getObjectByName('bench_mug')?.traverse((m) => { if ((m as THREE.Mesh).isMesh) (m as THREE.Mesh).material = glaze; });
    gltf.scene.getObjectByName('bench_petri_stack')?.traverse((m) => { if ((m as THREE.Mesh).isMesh) (m as THREE.Mesh).material = glassMat; });
    for (const [n, [x, y, z, k]] of Object.entries(place)) {
      const o = gltf.scene.getObjectByName(n);
      if (o) { o.position.set(x, y, z); o.scale.multiplyScalar(k); }
    }
    props.add(gltf.scene);
  });

  let t = 0;
  return {
    group,
    ready,
    update: (dt: number) => {
      t += dt;
      win.time.value = t;
    },
  };
}
