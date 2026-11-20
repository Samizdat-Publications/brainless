// export/stl: relief height map, watertight mesh construction and binary STL round trips.
import { describe, expect, it } from 'vitest';
import { checkManifold } from './manifold';
import {
  NO_PLATE, RELIEF_DEFAULTS, buildReliefMesh, cellMm, downsampleMax, exportReliefStl, readBinaryStl,
  reliefHeightmap, writeBinaryStl,
} from './stl';

function mulberry32(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Raised cells of a height map (relief above the bare plate). */
const raisedCount = (h: Float32Array): number => h.reduce((n, v) => n + (v > 0 ? 1 : 0), 0);

/** Widest run of raised cells along a row and along a column through (x, y). */
function widthsAt(h: Float32Array, w: number, x: number, y: number): [number, number] {
  let a = x, b = x;
  while (a > 0 && h[y * w + a - 1]! > 0) a--;
  while (b < w - 1 && h[y * w + b + 1]! > 0) b++;
  let c = y, d = y;
  while (c > 0 && h[(c - 1) * w + x]! > 0) c--;
  while (d < w - 1 && h[(d + 1) * w + x]! > 0) d++;
  return [b - a + 1, d - c + 1];
}

describe('export/stl relief height map', () => {
  it('leaves an empty field as bare plate, with no plate outside a round dish', () => {
    const w = 64;
    const h = reliefHeightmap(new Float32Array(w * w), w);
    expect(raisedCount(h)).toBe(0);
    expect(h[0]).toBe(NO_PLATE); // corner is outside the dish circle
    expect(h[32 * w + 32]).toBe(0);
    const sq = reliefHeightmap(new Float32Array(w * w), w, { plate: 'square' });
    expect(sq.every((v) => v === 0)).toBe(true);
  });

  it('clamps heights to minRelief..maxRelief and keeps tissue under the threshold flat', () => {
    const w = 64;
    const g = new Float32Array(w * w);
    // Thick blocks (no widening involved) at three thickness levels plus a faint patch.
    const block = (x0: number, y0: number, v: number) => {
      for (let y = y0; y < y0 + 8; y++) for (let x = x0; x < x0 + 8; x++) g[y * w + x] = v;
    };
    block(16, 16, 0.1); block(28, 16, 1); block(40, 16, 5); block(16, 36, 0.03);
    const o = { minReliefMm: 1, maxReliefMm: 3, stepMm: 0 };
    const h = reliefHeightmap(g, w, o);
    const at = (x: number, y: number) => h[y * w + x]!;
    expect(at(20, 20)).toBeGreaterThanOrEqual(1);
    expect(at(20, 20)).toBeLessThan(1.2);
    expect(at(32, 20)).toBeCloseTo(3, 5);
    expect(at(44, 20)).toBeCloseTo(3, 5);
    expect(at(20, 40)).toBe(0);
    for (const v of h) if (v > 0) { expect(v).toBeGreaterThanOrEqual(1); expect(v).toBeLessThanOrEqual(3); }
  });

  it('rounds heights to the layer step', () => {
    const w = 32;
    const g = new Float32Array(w * w);
    for (let y = 10; y < 20; y++) for (let x = 10; x < 20; x++) g[y * w + x] = 0.37;
    const h = reliefHeightmap(g, w, { stepMm: 0.2 });
    const v = h[15 * w + 15]!;
    expect(Math.abs(v / 0.2 - Math.round(v / 0.2))).toBeLessThan(1e-4);
  });

  it('follows weak tissue only where it touches strong tissue (hysteresis)', () => {
    const w = 64;
    const g = new Float32Array(w * w);
    for (let x = 10; x < 30; x++) for (let y = 30; y < 34; y++) g[y * w + x] = x < 15 ? 0.5 : 0.07;
    for (let x = 40; x < 50; x++) for (let y = 30; y < 34; y++) g[y * w + x] = 0.07;
    const h = reliefHeightmap(g, w, { minLineMm: 0 });
    expect(h[32 * w + 25]).toBeGreaterThan(0);
    expect(h[32 * w + 45]).toBe(0);
  });

  it('widens a single dot and a one-cell line to at least minLineMm', () => {
    const w = 256;
    const cell = cellMm(w); // about 1.25 mm at 256 cells on the 150 mm round plate
    for (const minLineMm of [0.8, 3, 6]) {
      const need = Math.ceil(minLineMm / cell - 1e-9);
      const dot = new Float32Array(w * w);
      dot[128 * w + 128] = 1;
      const hd = reliefHeightmap(dot, w, { minLineMm });
      const [dx, dy] = widthsAt(hd, w, 128, 128);
      expect(dx * cell).toBeGreaterThanOrEqual(minLineMm - 1e-9);
      expect(dy * cell).toBeGreaterThanOrEqual(minLineMm - 1e-9);
      expect(dx).toBeGreaterThanOrEqual(need);
      expect(hd[128 * w + 128]).toBe(RELIEF_DEFAULTS.maxReliefMm);

      const line = new Float32Array(w * w);
      for (let x = 60; x < 200; x++) line[100 * w + x] = 0.5;
      const hl = reliefHeightmap(line, w, { minLineMm });
      const [, ly] = widthsAt(hl, w, 130, 100);
      expect(ly * cell).toBeGreaterThanOrEqual(minLineMm - 1e-9);
    }
  });

  it('leaves features already wider than minLineMm alone', () => {
    const w = 256;
    const g = new Float32Array(w * w);
    for (let y = 100; y < 110; y++) for (let x = 60; x < 200; x++) g[y * w + x] = 0.5; // 10 cells, 12 mm
    const h = reliefHeightmap(g, w, { minLineMm: 3 });
    expect(widthsAt(h, w, 130, 105)[1]).toBe(10);
  });

  it('downsamples by block max', () => {
    const g = new Float32Array(16);
    g[5] = 0.7; g[15] = 0.2;
    const d = downsampleMax(g, 4, 2);
    expect(d.w).toBe(2);
    expect(Array.from(d.grid)).toEqual([expect.closeTo(0.7, 6), 0, 0, expect.closeTo(0.2, 6)]);
  });
});

describe('export/stl mesh', () => {
  it('turns an empty field into just the plate, closed and manifold', () => {
    for (const plate of ['round', 'square'] as const) {
      const w = 64;
      const out = exportReliefStl(new Float32Array(w * w), w, { plate });
      const r = checkManifold(out.mesh.positions, out.mesh.indices);
      expect(r.ok, r.problems.join('; ')).toBe(true);
      expect(r.components).toBe(1);
      expect(r.euler).toBe(2);
      expect(out.stats.heightMm).toBeCloseTo(RELIEF_DEFAULTS.baseMm, 5);
      if (plate === 'square') {
        // One merged run per row on top and bottom (the first and last rows split at every cell
        // where the edge walls meet them), plus one split wall per edge cell.
        expect(out.stats.triangles).toBe(2 * (2 * (w - 2) + 2 * (w + 1)) + 8 * w);
        expect(r.volume).toBeCloseTo(150 * 150 * 2, 0);
      }
    }
  });

  it('keeps a widened dot and a widened thin line manifold', () => {
    const w = 256; // 0.62 mm cells, so 0.8 mm lines need widening
    const g = new Float32Array(w * w);
    g[64 * w + 150] = 1;
    for (let i = 40; i < 200; i++) g[i * w + i] = 0.4; // diagonal one-cell line: corner contacts only
    for (let x = 60; x < 180; x++) g[180 * w + x] = 0.2;
    const h = reliefHeightmap(g, w, { minLineMm: 0.8 });
    const cell = cellMm(w);
    expect(widthsAt(h, w, 150, 64)[0] * cell).toBeGreaterThanOrEqual(0.8);
    expect(widthsAt(h, w, 120, 180)[1] * cell).toBeGreaterThanOrEqual(0.8);
    expect(widthsAt(h, w, 100, 100)[0] * cell).toBeGreaterThanOrEqual(0.8);
    const out = exportReliefStl(g, w, { minLineMm: 0.8 });
    const r = checkManifold(out.mesh.positions, out.mesh.indices);
    expect(r.ok, r.problems.join('; ')).toBe(true);
    expect(out.stats.heightMm).toBeCloseTo(RELIEF_DEFAULTS.baseMm + RELIEF_DEFAULTS.maxReliefMm, 4);
  });

  it('stays manifold when diagonal-only contacts are left in the height map', () => {
    const w = 6;
    const h = new Float32Array(w * w);
    // Checkerboard of relief and a checkerboard of missing plate.
    for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) h[y * w + x] = (x + y) % 2 ? 1 : 0;
    h[0] = NO_PLATE; h[w + 1] = NO_PLATE;
    for (const plate of ['round', 'square'] as const) {
      const m = buildReliefMesh(h, w, { plate });
      const r = checkManifold(m.positions, m.indices);
      expect(r.ok, r.problems.join('; ')).toBe(true);
    }
  });

  it('is manifold with positive volume on seeded noisy fields of several sizes', () => {
    for (const w of [5, 16, 37, 96]) {
      for (const seed of [1, 2]) {
        const rnd = mulberry32(seed * 1000 + w);
        const g = new Float32Array(w * w);
        for (let k = 0; k < g.length; k++) g[k] = rnd() < 0.4 ? rnd() : 0;
        for (const plate of ['round', 'square'] as const) {
          const out = exportReliefStl(g, w, { plate, minLineMm: seed === 1 ? 0.8 : 4 });
          const r = checkManifold(out.mesh.positions, out.mesh.indices);
          expect(r.ok, `w=${w} seed=${seed} ${plate}: ${r.problems.join('; ')}`).toBe(true);
          expect(r.volume).toBeGreaterThan(0);
          expect(r.components).toBe(1);
        }
      }
    }
  });

  it('is manifold for random height maps fed straight to the mesher', () => {
    const rnd = mulberry32(99);
    for (let n = 0; n < 30; n++) {
      const w = 3 + Math.floor(rnd() * 14);
      const h = new Float32Array(w * w);
      for (let k = 0; k < h.length; k++) h[k] = rnd() < 0.15 ? NO_PLATE : Math.floor(rnd() * 4) * 0.5;
      const m = buildReliefMesh(h, w, { plate: 'square' });
      const r = checkManifold(m.positions, m.indices);
      expect(r.ok, `case ${n} w=${w}: ${r.problems.join('; ')}`).toBe(true);
    }
  });

  it('sizes round and square plates to plateMm', () => {
    const w = 200;
    const g = new Float32Array(w * w);
    for (const plateMm of [120, 150, 200]) {
      const sq = exportReliefStl(g, w, { plate: 'square', plateMm });
      expect(sq.stats.widthMm).toBeCloseTo(plateMm, 3);
      expect(sq.stats.depthMm).toBeCloseTo(plateMm, 3);
      const rd = exportReliefStl(g, w, { plate: 'round', plateMm });
      // Stair-stepped rim: within one cell of the diameter.
      expect(Math.abs(rd.stats.widthMm - plateMm)).toBeLessThanOrEqual(rd.stats.cellMm + 1e-3);
      expect(Math.abs(rd.stats.depthMm - plateMm)).toBeLessThanOrEqual(rd.stats.cellMm + 1e-3);
      const r = checkManifold(rd.mesh.positions, rd.mesh.indices);
      // Area of a disk of diameter plateMm times the base thickness, within the stair error.
      expect(r.volume / (Math.PI * (plateMm / 2) ** 2 * 2)).toBeCloseTo(1, 1);
    }
  });

  it('puts dish y = 0 at +Y so the print reads like the screen from above', () => {
    const w = 64;
    const g = new Float32Array(w * w);
    for (let y = 8; y < 14; y++) for (let x = 28; x < 36; x++) g[y * w + x] = 1; // near the top of the dish
    const m = exportReliefStl(g, w, { plate: 'square' }).mesh;
    let sumY = 0, n = 0;
    for (let i = 0; i < m.positions.length; i += 3) if (m.positions[i + 2]! > RELIEF_DEFAULTS.baseMm + 1) { sumY += m.positions[i + 1]!; n++; }
    expect(n).toBeGreaterThan(0);
    expect(sumY / n).toBeGreaterThan(40);
  });

  it('round trips through binary STL with the same triangles and positions', () => {
    const w = 48;
    const rnd = mulberry32(5);
    const g = new Float32Array(w * w);
    for (let k = 0; k < g.length; k++) g[k] = rnd() < 0.3 ? rnd() : 0;
    const { mesh, bytes, stats } = exportReliefStl(g, w, {}, 'round trip');
    expect(bytes.length).toBe(84 + 50 * stats.triangles);
    expect(writeBinaryStl(mesh, 'round trip')).toEqual(bytes);
    const stl = readBinaryStl(bytes);
    expect(stl.triangles).toBe(mesh.indices.length / 3);
    expect(stl.header).toBe('BRAINLESS round trip');
    for (let t = 0; t < stl.triangles; t++) {
      for (let k = 0; k < 3; k++) {
        const v = mesh.indices[3 * t + k]!;
        for (let d = 0; d < 3; d++) expect(stl.positions[9 * t + 3 * k + d]).toBe(mesh.positions[3 * v + d]);
      }
      const nz = Math.hypot(stl.normals[3 * t]!, stl.normals[3 * t + 1]!, stl.normals[3 * t + 2]!);
      expect(nz).toBeCloseTo(1, 5);
    }
    const r = checkManifold(stl.positions);
    expect(r.ok, r.problems.join('; ')).toBe(true);
    expect(() => readBinaryStl(bytes.subarray(0, bytes.length - 1))).toThrow(/facets/);
  });

  it('downsamples further when the STL would exceed maxBytes', () => {
    const w = 96;
    const rnd = mulberry32(11);
    const g = new Float32Array(w * w);
    for (let k = 0; k < g.length; k++) g[k] = rnd() < 0.4 ? rnd() : 0;
    const full = exportReliefStl(g, w, { plate: 'square' });
    const capped = exportReliefStl(g, w, { plate: 'square', maxBytes: Math.floor(full.stats.bytes / 2) });
    expect(capped.stats.downsample).toBeGreaterThan(1);
    expect(capped.stats.bytes).toBeLessThanOrEqual(full.stats.bytes / 2);
    expect(capped.stats.widthMm).toBeCloseTo(150, 3);
    expect(checkManifold(capped.mesh.positions, capped.mesh.indices).ok).toBe(true);
  });
});
