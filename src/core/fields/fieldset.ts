// core/fields/fieldset: named 2D scalar fields packed into one storage buffer per kind.
//
// Generic and three-free: channel names and meanings belong to the game. Each
// channel has a resolution divisor relative to the base size N (1 = full,
// 2 = half, 4 = quarter, 8 = eighth, 16 = coarse) and an element kind:
// 'f32' (plain floats) or 'u32' (atomic counters, fixed point, ids).
//
// All channels of one kind live in one "arena" buffer at 256-byte aligned
// offsets. A big kernel binds each arena once and indexes channels by their
// element offset (WebGPU allows only 16 storage buffers per shader stage on
// this hardware, and a kernel may read a dozen channels). Small kernels bind a
// single channel as a buffer range.

export type FieldKind = 'f32' | 'u32';

export interface FieldSpec {
  name: string;
  /** Resolution divisor relative to the base size: 1, 2, 4, 8 or 16. */
  div: 1 | 2 | 4 | 8 | 16;
  kind?: FieldKind;
}

export interface Field {
  readonly name: string;
  readonly w: number;
  readonly h: number;
  readonly div: number;
  readonly kind: FieldKind;
  /** The arena buffer holding this channel. */
  readonly buffer: GPUBuffer;
  /** Element offset of the channel inside its arena (for kernels that bind the whole arena). */
  readonly offset: number;
  readonly byteOffset: number;
  readonly bytes: number;
}

const ALIGN = 256;

export class FieldSet {
  readonly size: number;
  readonly arenaF32: GPUBuffer;
  readonly arenaU32: GPUBuffer;
  private readonly device: GPUDevice;
  private readonly fields = new Map<string, Field>();
  private readonly scratch = new Map<number, GPUBuffer>();

  constructor(device: GPUDevice, size: number, specs: readonly FieldSpec[]) {
    this.device = device;
    this.size = size;
    const layout: { spec: FieldSpec; w: number; bytes: number; byteOffset: number }[] = [];
    const used = { f32: 0, u32: 0 };
    for (const s of specs) {
      if (layout.some((l) => l.spec.name === s.name)) throw new Error(`FieldSet: duplicate channel "${s.name}"`);
      const w = Math.max(1, Math.floor(size / s.div));
      const bytes = w * w * 4;
      const kind = s.kind ?? 'f32';
      const byteOffset = used[kind];
      used[kind] = Math.ceil((byteOffset + bytes) / ALIGN) * ALIGN;
      layout.push({ spec: s, w, bytes, byteOffset });
    }
    const usage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
    this.arenaF32 = device.createBuffer({ label: 'fields:f32', size: Math.max(ALIGN, used.f32), usage });
    this.arenaU32 = device.createBuffer({ label: 'fields:u32', size: Math.max(ALIGN, used.u32), usage });
    for (const l of layout) {
      const kind = l.spec.kind ?? 'f32';
      this.fields.set(l.spec.name, {
        name: l.spec.name, w: l.w, h: l.w, div: l.spec.div, kind,
        buffer: kind === 'f32' ? this.arenaF32 : this.arenaU32,
        offset: l.byteOffset / 4, byteOffset: l.byteOffset, bytes: l.bytes,
      });
    }
  }

  get(name: string): Field {
    const f = this.fields.get(name);
    if (!f) throw new Error(`FieldSet: no channel "${name}"`);
    return f;
  }

  has(name: string): boolean {
    return this.fields.has(name);
  }

  names(): string[] {
    return [...this.fields.keys()];
  }

  /** Buffer binding for one channel (a range of its arena). */
  binding(name: string): GPUBufferBinding {
    const f = this.get(name);
    return { buffer: f.buffer, offset: f.byteOffset, size: f.bytes };
  }

  /** Scratch buffer matching a field's size (shared by every field of that resolution). */
  scratchFor(f: Field): GPUBuffer {
    let s = this.scratch.get(f.div);
    if (!s) {
      s = this.device.createBuffer({
        label: `field-scratch:${f.div}`,
        size: f.bytes,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
      });
      this.scratch.set(f.div, s);
    }
    return s;
  }

  clear(enc: GPUCommandEncoder, name: string): void {
    const f = this.get(name);
    enc.clearBuffer(f.buffer, f.byteOffset, f.bytes);
  }

  /** Uploads a full channel from the CPU (length w * h). */
  upload(name: string, data: Float32Array | Uint32Array): void {
    const f = this.get(name);
    if (data.length !== f.w * f.h) throw new Error(`FieldSet.upload: ${name} expects ${f.w * f.h} values, got ${data.length}`);
    this.device.queue.writeBuffer(f.buffer, f.byteOffset, data.buffer, data.byteOffset, data.byteLength);
  }

  /** Fills a whole f32 channel with one value (CPU upload; for setup, not per frame). */
  fill(name: string, value: number): void {
    const f = this.get(name);
    const a = f.kind === 'f32' ? new Float32Array(f.w * f.h).fill(value) : new Uint32Array(f.w * f.h).fill(value);
    this.upload(name, a);
  }

  totalBytes(): number {
    let n = this.arenaF32.size + this.arenaU32.size;
    for (const s of this.scratch.values()) n += s.size;
    return n;
  }

  destroy(): void {
    this.arenaF32.destroy();
    this.arenaU32.destroy();
    for (const s of this.scratch.values()) s.destroy();
    this.fields.clear();
    this.scratch.clear();
  }
}
