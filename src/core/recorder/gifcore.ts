// Pure GIF palette path (unit-tested in gifcore.test.ts, used by gif.worker.ts). One palette per clip:
// every frame is reduced to RGB565 (the same 5-6-5 bins gifenc quantizes in), a histogram of all frames
// picks the 256 colors at the end, and a 65536-entry lookup maps each 565 color to its nearest entry.
// Frames are kept as 565 (half the bytes of RGBA) until the palette exists.

/** Packs RGBA bytes into RGB565 values (alpha ignored). */
export function rgbaTo565(rgba: Uint8Array | Uint8ClampedArray, out?: Uint16Array): Uint16Array {
  const n = rgba.length >> 2;
  const o = out && out.length >= n ? out : new Uint16Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) o[i] = ((rgba[j]! & 0xf8) << 8) | ((rgba[j + 1]! & 0xfc) << 3) | (rgba[j + 2]! >> 3);
  return o;
}

/** RGB565 back to 8-bit RGB (bit replication, so 0 maps to 0 and full scale to 255). */
export function expand565(v: number): [number, number, number] {
  const r = (v >> 11) & 31; const g = (v >> 5) & 63; const b = v & 31;
  return [(r << 3) | (r >> 2), (g << 2) | (g >> 4), (b << 3) | (b >> 2)];
}

/** Counts every 565 color seen over the whole clip. */
export class ColorHistogram {
  readonly counts = new Float64Array(65536);
  total = 0;
  add(frame565: Uint16Array): void {
    const c = this.counts;
    for (let i = 0; i < frame565.length; i++) c[frame565[i]!]!++;
    this.total += frame565.length;
  }
  /**
   * RGBA pixels standing in for the histogram, at most about `cap` of them: each seen color appears in
   * proportion to its count, and at least once, so a small caption or a rare tint still gets a vote.
   */
  samples(cap = 1 << 20): Uint8Array {
    const c = this.counts;
    let seen = 0;
    for (let v = 0; v < 65536; v++) if (c[v]! > 0) seen++;
    const scale = Math.max(1, this.total / Math.max(1, cap - seen));
    const reps = new Uint32Array(65536);
    let n = 0;
    for (let v = 0; v < 65536; v++) if (c[v]! > 0) { const r = Math.max(1, Math.round(c[v]! / scale)); reps[v] = r; n += r; }
    const out = new Uint8Array(Math.max(1, n) * 4);
    let j = 0;
    for (let v = 0; v < 65536; v++) {
      const r = reps[v]!;
      if (!r) continue;
      const [R, G, B] = expand565(v);
      for (let k = 0; k < r; k++) { out[j++] = R; out[j++] = G; out[j++] = B; out[j++] = 255; }
    }
    return out;
  }
}

/** Nearest palette index for every 565 color (squared RGB distance; ties go to the lower index). */
export function buildLut565(palette: readonly (readonly number[])[]): Uint8Array {
  const lut = new Uint8Array(65536);
  const n = Math.min(256, palette.length);
  const pr = new Int32Array(n); const pg = new Int32Array(n); const pb = new Int32Array(n);
  for (let k = 0; k < n; k++) { pr[k] = palette[k]![0]!; pg[k] = palette[k]![1]!; pb[k] = palette[k]![2]!; }
  for (let v = 0; v < 65536; v++) {
    const [r, g, b] = expand565(v);
    let best = 0; let bd = Infinity;
    for (let k = 0; k < n; k++) {
      const dr = r - pr[k]!; const dg = g - pg[k]!; const db = b - pb[k]!;
      const d = dr * dr + dg * dg + db * db;
      if (d < bd) { bd = d; best = k; if (d === 0) break; }
    }
    lut[v] = best;
  }
  return lut;
}

/** Palette indices for one 565 frame. */
export function indexFrame(frame565: Uint16Array, lut: Uint8Array, out?: Uint8Array): Uint8Array {
  const o = out && out.length >= frame565.length ? out : new Uint8Array(frame565.length);
  for (let i = 0; i < frame565.length; i++) o[i] = lut[frame565[i]!]!;
  return o;
}

/**
 * Frame differencing: pixels whose palette index did not change since the previous frame become the
 * transparent index, so with "do not dispose" the old pixel shows through and LZW packs the long runs.
 * Returns how many pixels changed.
 */
export function deltaFrame(cur: Uint8Array, prev: Uint8Array, transparentIndex: number, out: Uint8Array): number {
  let changed = 0;
  for (let i = 0; i < cur.length; i++) {
    const c = cur[i]!;
    if (c === prev[i]) out[i] = transparentIndex;
    else { out[i] = c; changed++; }
  }
  return changed;
}
