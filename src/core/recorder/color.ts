// RGBA (sRGB canvas pixels) to I420 in BT.709 limited ("TV") range, the format every H.264 player
// expects by default. Encoding RGB canvas frames directly makes Chrome flag the stream full range
// (ffprobe: yuvj420p), which some players show with crushed blacks; converting here gives yuv420p.

/** VideoFrame color space for the I420 planes rgbaToI420 writes. */
export const BT709_LIMITED: VideoColorSpaceInit = { primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: false };

/** Bytes of an I420 frame (Y plane, then quarter-size U and V planes). Width and height must be even. */
export const i420Bytes = (w: number, h: number): number => w * h + 2 * (w / 2) * (h / 2);

/**
 * Converts RGBA to I420 (BT.709 matrix, Y in 16..235, U and V in 16..240), chroma averaged over each 2x2
 * block. Fixed point (16.16) so the output is identical everywhere.
 */
export function rgbaToI420(rgba: Uint8Array | Uint8ClampedArray, w: number, h: number, out?: Uint8Array): Uint8Array {
  const o = out && out.length >= i420Bytes(w, h) ? out : new Uint8Array(i420Bytes(w, h));
  // Y = 16 + (219/255)(0.2126 R + 0.7152 G + 0.0722 B); Cb, Cr = 128 + (224/255)(...)
  const yr = Math.round(65536 * 0.2126 * 219 / 255), yg = Math.round(65536 * 0.7152 * 219 / 255), yb = Math.round(65536 * 0.0722 * 219 / 255);
  const ur = Math.round(65536 * -0.1146 * 224 / 255), ug = Math.round(65536 * -0.3854 * 224 / 255), ub = Math.round(65536 * 0.5 * 224 / 255);
  const vr = Math.round(65536 * 0.5 * 224 / 255), vg = Math.round(65536 * -0.4542 * 224 / 255), vb = Math.round(65536 * -0.0458 * 224 / 255);
  const uOff = w * h; const vOff = uOff + (w / 2) * (h / 2); const cw = w / 2;
  for (let y = 0; y < h; y++) {
    let j = y * w * 4; let k = y * w;
    for (let x = 0; x < w; x++, j += 4, k++) o[k] = (16 << 16) + yr * rgba[j]! + yg * rgba[j + 1]! + yb * rgba[j + 2]! + 32768 >> 16;
  }
  for (let y = 0; y < h; y += 2) {
    for (let x = 0; x < w; x += 2) {
      const a = (y * w + x) * 4; const b = a + w * 4;
      const r = rgba[a]! + rgba[a + 4]! + rgba[b]! + rgba[b + 4]!;
      const g = rgba[a + 1]! + rgba[a + 5]! + rgba[b + 1]! + rgba[b + 5]!;
      const bl = rgba[a + 2]! + rgba[a + 6]! + rgba[b + 2]! + rgba[b + 6]!;
      const c = (y / 2) * cw + x / 2;
      o[uOff + c] = (128 << 18) + ur * r + ug * g + ub * bl + (1 << 17) >> 18;
      o[vOff + c] = (128 << 18) + vr * r + vg * g + vb * bl + (1 << 17) >> 18;
    }
  }
  return o;
}
