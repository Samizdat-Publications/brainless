// GPU state capture and restore for snapshots. The caller lists the buffers (and 2D textures) that hold
// its state; capture copies them all into one shadow buffer in a single submit (a consistent point in
// time, no stepping can land between two buffers), then maps the shadow back in chunks through one small
// staging buffer, so the main thread never maps 60 MB at once and each submit stays far below the
// Windows 2-second GPU watchdog. Restore writes the bytes back with queue.writeBuffer / writeTexture.
//
// Buffers need COPY_SRC (capture) and COPY_DST (restore). Textures need COPY_SRC / COPY_DST and a format
// whose texel size the caller passes (rgba16float = 8, r32float = 4, rgba8unorm = 4).

export interface BufferSpec { name: string; buffer: GPUBuffer; offset?: number; size?: number }
export interface TextureSpec { name: string; texture: GPUTexture; bytesPerTexel: number }

export interface CaptureOptions {
  /** Staging chunk size in bytes (default 8 MB; rounded down to a multiple of 4). */
  chunkBytes?: number;
}

const align = (n: number, a: number) => Math.ceil(n / a) * a;

/** Byte range a spec covers (whole buffer by default). */
function range(s: BufferSpec): { offset: number; size: number } {
  const offset = s.offset ?? 0;
  const size = s.size ?? s.buffer.size - offset;
  if (offset % 4 || size % 4) throw new Error(`capture ${s.name}: offset and size must be multiples of 4`);
  return { offset, size };
}

/**
 * Copies every listed buffer and texture into named byte arrays. Textures are read at mip 0, rows packed
 * tightly (no 256-byte padding in the result).
 */
export async function captureGpu(device: GPUDevice, buffers: readonly BufferSpec[], textures: readonly TextureSpec[] = [], opts: CaptureOptions = {}): Promise<Record<string, Uint8Array>> {
  const U = GPUBufferUsage;
  const plan: { name: string; at: number; size: number; tex?: { w: number; h: number; row: number; padded: number } }[] = [];
  let total = 0;
  for (const s of buffers) { const r = range(s); plan.push({ name: s.name, at: total, size: r.size }); total = align(total + r.size, 256); }
  for (const t of textures) {
    const w = t.texture.width; const h = t.texture.height;
    const row = w * t.bytesPerTexel; const padded = align(row, 256);
    plan.push({ name: t.name, at: total, size: padded * h, tex: { w, h, row, padded } });
    total = align(total + padded * h, 256);
  }
  const out: Record<string, Uint8Array> = {};
  if (total === 0) return out;
  const shadow = device.createBuffer({ label: 'save.shadow', size: total, usage: U.COPY_SRC | U.COPY_DST });
  const chunk = Math.max(256, Math.floor((opts.chunkBytes ?? 8 << 20) / 256) * 256);
  const staging = device.createBuffer({ label: 'save.staging', size: Math.min(chunk, total), usage: U.MAP_READ | U.COPY_DST });
  try {
    const enc = device.createCommandEncoder({ label: 'save.capture' });
    buffers.forEach((s, i) => { const r = range(s); enc.copyBufferToBuffer(s.buffer, r.offset, shadow, plan[i]!.at, r.size); });
    textures.forEach((t, j) => {
      const p = plan[buffers.length + j]!;
      enc.copyTextureToBuffer({ texture: t.texture }, { buffer: shadow, offset: p.at, bytesPerRow: p.tex!.padded, rowsPerImage: p.tex!.h }, [p.tex!.w, p.tex!.h]);
    });
    device.queue.submit([enc.finish()]);
    const whole = new Uint8Array(total);
    for (let o = 0; o < total; o += staging.size) {
      const n = Math.min(staging.size, total - o);
      const e2 = device.createCommandEncoder({ label: 'save.chunk' });
      e2.copyBufferToBuffer(shadow, o, staging, 0, n);
      device.queue.submit([e2.finish()]);
      await staging.mapAsync(GPUMapMode.READ, 0, n);
      whole.set(new Uint8Array(staging.getMappedRange(0, n)), o);
      staging.unmap();
    }
    for (const p of plan) {
      if (!p.tex) { out[p.name] = whole.slice(p.at, p.at + p.size); continue; }
      const { h, row, padded } = p.tex;
      const dst = new Uint8Array(row * h);
      for (let y = 0; y < h; y++) dst.set(whole.subarray(p.at + y * padded, p.at + y * padded + row), y * row);
      out[p.name] = dst;
    }
    return out;
  } finally {
    shadow.destroy();
    staging.destroy();
  }
}

/**
 * Writes captured bytes back (same specs, same sizes) and resolves once the GPU has them. Missing names
 * are skipped and reported in the result; a size mismatch throws before anything is written.
 */
export async function restoreGpu(device: GPUDevice, data: Readonly<Record<string, Uint8Array>>, buffers: readonly BufferSpec[], textures: readonly TextureSpec[] = [], opts: CaptureOptions = {}): Promise<{ missing: string[] }> {
  const missing: string[] = [];
  for (const s of buffers) {
    const d = data[s.name];
    if (d && d.byteLength !== range(s).size) throw new Error(`restore ${s.name}: ${d.byteLength} bytes, buffer range is ${range(s).size}`);
  }
  for (const t of textures) {
    const d = data[t.name];
    if (d && d.byteLength !== t.texture.width * t.texture.height * t.bytesPerTexel) throw new Error(`restore ${t.name}: size mismatch`);
  }
  const chunk = Math.max(4, Math.floor((opts.chunkBytes ?? 8 << 20) / 4) * 4);
  for (const s of buffers) {
    const d = data[s.name];
    if (!d) { missing.push(s.name); continue; }
    const r = range(s);
    for (let o = 0; o < d.byteLength; o += chunk) {
      const n = Math.min(chunk, d.byteLength - o);
      device.queue.writeBuffer(s.buffer, r.offset + o, d.buffer, d.byteOffset + o, n);
    }
    await device.queue.onSubmittedWorkDone();
  }
  for (const t of textures) {
    const d = data[t.name];
    if (!d) { missing.push(t.name); continue; }
    device.queue.writeTexture({ texture: t.texture }, d, { bytesPerRow: t.texture.width * t.bytesPerTexel, rowsPerImage: t.texture.height }, [t.texture.width, t.texture.height]);
  }
  await device.queue.onSubmittedWorkDone();
  return { missing };
}

/**
 * Device-loss hook: calls `onLost` when the device is lost for any reason other than an explicit
 * destroy() (a mode switch). The caller rebuilds its GPU objects and restores the last snapshot.
 */
export function watchDeviceLoss(lost: Promise<GPUDeviceLostInfo>, onLost: (info: GPUDeviceLostInfo) => void): void {
  void lost.then((info) => { if (info.reason !== 'destroyed') onLost(info); });
}
