import { describe, expect, it } from 'vitest';
import { quantize } from 'gifenc';
import { ColorHistogram, buildLut565, deltaFrame, expand565, indexFrame, rgbaTo565 } from './gifcore.ts';

/** A dark teal frame with an amber blob of radius r and a small white caption block. */
function frame(w: number, h: number, r: number): Uint8Array {
  const px = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const j = (y * w + x) * 4;
    const d = Math.hypot(x - w / 2, y - h / 2);
    const t = Math.max(0, 1 - d / r);
    px[j] = Math.round(30 + t * (232 - 30)); px[j + 1] = Math.round(39 + t * (163 - 39)); px[j + 2] = Math.round(44 + t * (23 - 44)); px[j + 3] = 255;
    if (x < 6 && y < 3) { px[j] = 243; px[j + 1] = 238; px[j + 2] = 223; }
  }
  return px;
}

describe('GIF palette path', () => {
  it('round-trips 565 within quantization error', () => {
    const px = new Uint8Array([255, 255, 255, 255, 0, 0, 0, 255, 232, 163, 23, 255]);
    const f = rgbaTo565(px);
    expect(expand565(f[0]!)).toEqual([255, 255, 255]);
    expect(expand565(f[1]!)).toEqual([0, 0, 0]);
    const [r, g, b] = expand565(f[2]!);
    expect(Math.abs(r - 232) + Math.abs(g - 163) + Math.abs(b - 23)).toBeLessThan(20);
  });

  it('builds one palette for a clip whose colors change over time, keeping rare colors', () => {
    const w = 64, h = 36;
    const frames = [2, 8, 16, 30].map((r) => frame(w, h, r));
    const hist = new ColorHistogram();
    const f565 = frames.map((f) => rgbaTo565(f));
    for (const f of f565) hist.add(f);
    const samples = hist.samples(4096);
    expect(samples.length / 4).toBeLessThan(4096 + 300);
    const palette = quantize(samples, 256, { format: 'rgb565' });
    expect(palette.length).toBeLessThanOrEqual(256);
    const lut = buildLut565(palette);
    // Every frame, early (mostly agar) and late (mostly blob), reconstructs closely from the one palette.
    for (let k = 0; k < frames.length; k++) {
      const idx = indexFrame(f565[k]!, lut);
      let err = 0;
      for (let i = 0; i < idx.length; i++) {
        const p = palette[idx[i]!]!; const j = i * 4; const src = frames[k]!;
        err += Math.abs(p[0]! - src[j]!) + Math.abs(p[1]! - src[j + 1]!) + Math.abs(p[2]! - src[j + 2]!);
      }
      expect(err / idx.length).toBeLessThan(16); // about 5 per channel: the 565 bins themselves
    }
    // The caption's paper white is 18 of 2304 pixels per frame but still gets its own entry.
    const white = palette[lut[rgbaTo565(new Uint8Array([243, 238, 223, 255]))[0]!]!]!;
    expect(Math.abs(white[0]! - 243) + Math.abs(white[1]! - 238) + Math.abs(white[2]! - 223)).toBeLessThan(16);
  });

  it('marks unchanged pixels transparent and keeps changed ones', () => {
    const prev = new Uint8Array([1, 2, 3, 4]); const cur = new Uint8Array([1, 9, 3, 7]);
    const out = new Uint8Array(4);
    expect(deltaFrame(cur, prev, 255, out)).toBe(2);
    expect([...out]).toEqual([255, 9, 255, 7]);
  });
});
