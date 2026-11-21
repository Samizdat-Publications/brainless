import { describe, expect, it } from 'vitest';
import { stencilFood, stencilLight } from './stencil.ts';

describe('stencils', () => {
  const w = 128;
  const grey = new Float32Array(w * w);
  for (let y = 40; y < 88; y++) for (let x = 20; x < 108; x++) grey[y * w + x] = 1; // a bright bar across the middle
  it('lights the bright parts inside the agar only', () => {
    const lit = stencilLight(grey, w);
    expect(lit[64 * w + 64]).toBe(1);
    expect(lit[10 * w + 64]).toBe(0);
    expect(stencilLight(grey, w, true)[10 * w + 64]).toBe(1);
    expect(stencilLight(grey, w, true)[2 * w + 2]).toBe(0); // outside the agar circle
  });
  it('scatters oats over the bright parts, capped', () => {
    const oats = stencilFood(grey, w);
    expect(oats.length).toBeGreaterThan(20);
    for (const p of oats) { expect(p.y).toBeGreaterThanOrEqual(40 / w - 0.01); expect(p.y).toBeLessThanOrEqual(88 / w + 0.01); }
    expect(stencilFood(grey, w, false, 0.01, 30).length).toBe(30);
  });
});
