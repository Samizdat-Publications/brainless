import { describe, expect, it } from 'vitest';
import { STAMP_MAX, depthAt, makeShape, samplePoints, stampColonized } from './inoculum.ts';

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

describe('irregular inoculum', () => {
  it('is a lumpy scrap: several lobes, area near the nominal disc, not a circle', () => {
    const s = makeShape(64, 64, 20, rng(3));
    expect(s.lobes.length).toBeGreaterThanOrEqual(3);
    let inside = 0; const radii: number[] = [];
    for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) if (depthAt(s, x + 0.5, y + 0.5) > 0) inside++;
    expect(inside / (Math.PI * 400)).toBeGreaterThan(0.6);
    expect(inside / (Math.PI * 400)).toBeLessThan(1.6);
    // The margin's distance from the centre varies by angle (a disc would give one radius).
    for (let k = 0; k < 32; k++) {
      const a = (k / 32) * Math.PI * 2; let r = 0;
      while (r < 60 && depthAt(s, 64 + r * Math.cos(a), 64 + r * Math.sin(a)) > 0) r += 0.25;
      radii.push(r);
    }
    expect(Math.max(...radii) / Math.max(1, Math.min(...radii))).toBeGreaterThan(1.3);
  });

  it('samples agents inside the shape', () => {
    const s = makeShape(50, 50, 12, rng(9));
    const pts = samplePoints(s, 2000, rng(10));
    expect(pts.length).toBe(2000);
    for (const [x, y] of pts) expect(depthAt(s, x, y)).toBeGreaterThan(0);
  });

  it('stamps arrival times from 1 at the lobe cores to STAMP_MAX at the margin', () => {
    const w = 128; const f = new Float32Array(w * w);
    const s = makeShape(64, 64, 20, rng(5));
    stampColonized(s, f, w);
    const vals = [...f].filter((v) => v > 0);
    expect(Math.min(...vals)).toBe(1);
    expect(Math.max(...vals)).toBeLessThanOrEqual(STAMP_MAX);
    const core = s.lobes[0]!;
    expect(f[Math.floor(core.y) * w + Math.floor(core.x)]).toBeLessThanOrEqual(2);
  });
});
