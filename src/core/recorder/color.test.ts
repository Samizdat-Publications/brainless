import { describe, expect, it } from 'vitest';
import { i420Bytes, rgbaToI420 } from './color.ts';

const solid = (w: number, h: number, r: number, g: number, b: number) => {
  const px = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) px.set([r, g, b, 255], i * 4);
  return px;
};

describe('RGBA to I420, BT.709 limited range', () => {
  it('maps black, white and grey to TV range with neutral chroma', () => {
    const w = 4, h = 2;
    for (const [v, y] of [[0, 16], [255, 235], [128, 126]] as const) {
      const o = rgbaToI420(solid(w, h, v, v, v), w, h);
      expect(o.length).toBe(i420Bytes(w, h));
      expect([...o.subarray(0, 8)].every((q) => q === y)).toBe(true);
      expect([...o.subarray(8)].every((q) => q === 128)).toBe(true);
    }
  });
  it('matches the BT.709 matrix for primaries', () => {
    const red = rgbaToI420(solid(2, 2, 255, 0, 0), 2, 2);
    expect(red[0]).toBe(63); expect(red[4]).toBe(102); expect(red[5]).toBe(240);
    const amber = rgbaToI420(solid(2, 2, 232, 163, 23), 2, 2);
    expect(amber[0]).toBe(Math.round(16 + (219 / 255) * (0.2126 * 232 + 0.7152 * 163 + 0.0722 * 23)));
  });
});
