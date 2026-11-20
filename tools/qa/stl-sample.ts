// Sample STL relief: paints a synthetic network-like thickness field (thick tubes between food
// points, thinner branches, faint tissue haze), exports it with src/export/stl, writes
// qa/results/sample-relief.stl (gitignored) and runs the manifold validator on it.
//
//   npx tsx tools/qa/stl-sample.ts [--size 512] [--plate round|square] [--downsample 1] [--bed 220]
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { exportReliefStl } from '../../src/export/stl.js';
import { validateStlBytes } from './stl-validate.js';

function mulberry32(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Paint a soft tube from a to b (dish units), half-width in dish units, peak value v (max blend). */
function tube(g: Float32Array, w: number, a: [number, number], b: [number, number], half: number, v: number): void {
  const ax = a[0] * w, ay = a[1] * w, bx = b[0] * w, by = b[1] * w, hp = half * w;
  const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - hp - 2)), x1 = Math.min(w - 1, Math.ceil(Math.max(ax, bx) + hp + 2));
  const y0 = Math.max(0, Math.floor(Math.min(ay, by) - hp - 2)), y1 = Math.min(w - 1, Math.ceil(Math.max(ay, by) + hp + 2));
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const px = x + 0.5, py = y + 0.5;
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
      const d = Math.hypot(ax + t * dx - px, ay + t * dy - py);
      if (d > hp + 1) continue;
      const k = y * w + x;
      const val = v * Math.max(0, 1 - (d / (hp + 1)) ** 2);
      if (val > g[k]!) g[k] = val;
    }
  }
}

/** A network-like field: food points joined by thick tubes, thin branches, faint haze. */
export function sampleNetworkField(w: number, seed = 7): Float32Array {
  const rnd = mulberry32(seed);
  const g = new Float32Array(w * w);
  const pts: [number, number][] = [];
  while (pts.length < 9) {
    const p: [number, number] = [0.12 + rnd() * 0.76, 0.12 + rnd() * 0.76];
    if (Math.hypot(p[0] - 0.5, p[1] - 0.5) < 0.4) pts.push(p);
  }
  // Thick tubes: each point to its two nearest neighbours.
  for (let i = 0; i < pts.length; i++) {
    const near = pts.map((q, j) => ({ j, d: Math.hypot(q[0] - pts[i]![0], q[1] - pts[i]![1]) })).filter((e) => e.j !== i).sort((a, b) => a.d - b.d);
    for (const e of near.slice(0, 2)) tube(g, w, pts[i]!, pts[e.j]!, 0.004 + rnd() * 0.004, 0.6 + rnd() * 0.4);
  }
  // Thin branches wandering off the network.
  for (let b = 0; b < 60; b++) {
    let p: [number, number] = [...pts[Math.floor(rnd() * pts.length)]!];
    let ang = rnd() * Math.PI * 2;
    for (let s = 0; s < 8; s++) {
      ang += (rnd() - 0.5) * 0.9;
      const q: [number, number] = [p[0] + Math.cos(ang) * 0.02, p[1] + Math.sin(ang) * 0.02];
      if (Math.hypot(q[0] - 0.5, q[1] - 0.5) > 0.46) break;
      tube(g, w, p, q, 0.0008, 0.15 + rnd() * 0.15);
      p = q;
    }
  }
  // Faint haze below the drawing threshold, with a few speckles above it.
  for (let k = 0; k < g.length; k++) g[k] = Math.max(g[k]!, rnd() * 0.06, rnd() < 0.0005 ? 0.12 : 0);
  return g;
}

function main(): number {
  const { values } = parseArgs({
    options: {
      size: { type: 'string', default: '512' },
      plate: { type: 'string', default: 'round' },
      downsample: { type: 'string', default: '1' },
      bed: { type: 'string', default: '220' },
    },
  });
  const w = Number(values.size);
  const plate = values.plate === 'square' ? 'square' : 'round';
  const field = sampleNetworkField(w);
  const t0 = performance.now();
  const out = exportReliefStl(field, w, { plate, downsample: Number(values.downsample) }, 'sample relief');
  const ms = performance.now() - t0;
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const file = resolve(root, 'qa/results/sample-relief.stl');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, out.bytes);
  const s = out.stats;
  console.log(`wrote ${file}`);
  console.log(`grid ${w} -> ${s.cells} cells of ${s.cellMm.toFixed(3)} mm, ${plate} plate, exported in ${ms.toFixed(0)} ms`);
  console.log(`${s.triangles} triangles, ${(s.bytes / 1024 / 1024).toFixed(2)} MB, ${s.widthMm.toFixed(1)} x ${s.depthMm.toFixed(1)} x ${s.heightMm.toFixed(1)} mm`);
  const v = validateStlBytes(out.bytes, Number(values.bed), 250, 1e-4);
  console.log(v.text);
  console.log(v.ok ? 'RESULT: PASS' : 'RESULT: FAIL');
  return v.ok ? 0 : 1;
}

process.exitCode = main();
