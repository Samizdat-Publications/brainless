import { describe, expect, it } from 'vitest';
import { checkStl, networkStl, reliefHeights, STL_DEFAULTS } from './stl.ts';

/** A small synthetic network: two crossing tubes and a ring, 256 x 256. */
function grid(): Float32Array {
  const w = 256; const g = new Float32Array(w * w);
  for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) {
    const u = x / w, v = y / w;
    const d1 = Math.abs(v - 0.5), d2 = Math.abs(u - 0.3 - v * 0.4), r = Math.abs(Math.hypot(u - 0.6, v - 0.6) - 0.2);
    g[y * w + x] = Math.max(0.9 * Math.max(0, 1 - d1 / 0.01), 0.5 * Math.max(0, 1 - d2 / 0.004), 0.3 * Math.max(0, 1 - r / 0.003));
  }
  return g;
}

describe('STL relief', () => {
  it('is a watertight, consistently wound 2-manifold sized for a printer bed', () => {
    const buf = networkStl(grid(), 256, { cellMm: 1, towns: [[0.5, 0.5]] });
    const c = checkStl(buf);
    expect(c).toMatchObject({ boundaryEdges: 0, nonManifoldEdges: 0, flippedEdges: 0, degenerate: 0, euler: 2, ok: true });
    expect(c.volumeMm3).toBeGreaterThan(150 * 150 * 2 * 0.99);
    expect(c.size[0]).toBeCloseTo(150, 3);
    expect(c.size[2]).toBeLessThanOrEqual(STL_DEFAULTS.baseMm + STL_DEFAULTS.maxReliefMm + 1e-4);
  });
  it('widens the thinnest line to at least the minimum printable width', () => {
    const o = { ...STL_DEFAULTS, cellMm: 0.4 };
    const { n, h } = reliefHeights(grid(), 256, o);
    // along a row through the thin diagonal tube, count raised samples in one run
    const v = n + 1; const j = Math.round(n * 0.2); let best = 0; let run = 0;
    for (let i = 0; i < v; i++) { if (h[j * v + i]! > o.baseMm + 1e-6) best = Math.max(best, ++run); else run = 0; }
    expect(best * o.cellMm).toBeGreaterThanOrEqual(o.minLineMm);
  });
  it('detects a hole', () => {
    const buf = networkStl(grid(), 256, { cellMm: 2 });
    const cut = buf.slice(0, buf.byteLength - 50);
    new DataView(cut).setUint32(80, new DataView(buf).getUint32(80, true) - 1, true);
    expect(checkStl(cut).ok).toBe(false);
  });
});
