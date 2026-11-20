// core/gpu/timestamps: GPU timestamp profiler for compute and render passes.
//
// Each named slot gets a begin/end pair in one GPUQuerySet. resolve() copies the
// query results into a ring of mappable buffers so reading never stalls the GPU.
// Results arrive asynchronously, typically 1 to 3 frames late.

export interface TimestampSample {
  /** Milliseconds per slot name for one resolved frame. */
  ms: Record<string, number>;
  /** Milliseconds from the earliest to the latest timestamp written this frame (covers any untimed work between slots). */
  spanMs: number;
}

export class TimestampProfiler {
  readonly enabled: boolean;
  private readonly device: GPUDevice;
  private readonly querySet: GPUQuerySet | null;
  private readonly resolveBuf: GPUBuffer | null;
  private readonly ring: { buf: GPUBuffer; busy: boolean; names: string[] }[] = [];
  private readonly slots = new Map<string, number>();
  private readonly capacity: number;
  private readonly listeners: ((s: TimestampSample) => void)[] = [];

  constructor(device: GPUDevice, capacity = 16, ringSize = 4) {
    this.device = device;
    this.capacity = capacity;
    this.enabled = device.features.has('timestamp-query');
    if (!this.enabled) {
      this.querySet = null;
      this.resolveBuf = null;
      return;
    }
    this.querySet = device.createQuerySet({ type: 'timestamp', count: capacity * 2 });
    this.resolveBuf = device.createBuffer({
      size: capacity * 2 * 8,
      usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
    });
    for (let i = 0; i < ringSize; i++) {
      this.ring.push({
        buf: device.createBuffer({ size: capacity * 2 * 8, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }),
        busy: false,
        names: [],
      });
    }
  }

  /** Clears the slot list for a new frame. Call before any pass of the frame. */
  beginFrame(): void {
    this.slots.clear();
  }

  /** Timestamp writes for a pass, or undefined when timestamps are unavailable or slots are full. */
  writes(name: string): GPUComputePassTimestampWrites | undefined {
    if (!this.querySet) return undefined;
    let idx = this.slots.get(name);
    if (idx === undefined) {
      if (this.slots.size >= this.capacity) return undefined;
      idx = this.slots.size;
      this.slots.set(name, idx);
    }
    return { querySet: this.querySet, beginningOfPassWriteIndex: idx * 2, endOfPassWriteIndex: idx * 2 + 1 };
  }

  /** Adds the resolve and copy to an encoder at the end of a frame. Returns false if every ring buffer is busy. */
  resolve(encoder: GPUCommandEncoder): (() => void) | null {
    if (!this.querySet || !this.resolveBuf || this.slots.size === 0) return null;
    const slot = this.ring.find((r) => !r.busy);
    if (!slot) return null;
    const n = this.slots.size * 2;
    encoder.resolveQuerySet(this.querySet, 0, n, this.resolveBuf, 0);
    encoder.copyBufferToBuffer(this.resolveBuf, 0, slot.buf, 0, n * 8);
    slot.busy = true;
    slot.names = [...this.slots.keys()];
    // Caller invokes the returned function after queue.submit to start the async map.
    return () => {
      void slot.buf.mapAsync(GPUMapMode.READ).then(() => {
        const t = new BigInt64Array(slot.buf.getMappedRange().slice(0));
        slot.buf.unmap();
        slot.busy = false;
        const ms: Record<string, number> = {};
        let lo = 0n; let hi = 0n;
        for (let i = 0; i < slot.names.length * 2; i++) {
          const v = t[i] ?? 0n;
          if (v === 0n) continue;
          if (lo === 0n || v < lo) lo = v;
          if (v > hi) hi = v;
        }
        slot.names.forEach((name, i) => {
          const a = t[i * 2] ?? 0n;
          const b = t[i * 2 + 1] ?? 0n;
          ms[name] = b > a ? Number(b - a) / 1e6 : 0;
        });
        const spanMs = hi > lo ? Number(hi - lo) / 1e6 : 0;
        for (const l of this.listeners) l({ ms, spanMs });
      }).catch(() => { slot.busy = false; });
    };
  }

  onSample(cb: (s: TimestampSample) => void): void {
    this.listeners.push(cb);
  }

  destroy(): void {
    this.querySet?.destroy();
    this.resolveBuf?.destroy();
    for (const r of this.ring) r.buf.destroy();
  }
}

/** Rolling percentile tracker for frame-time series. */
export class Percentiles {
  private readonly data: number[] = [];
  constructor(private readonly max = 4096) {}
  push(v: number): void {
    this.data.push(v);
    if (this.data.length > this.max) this.data.shift();
  }
  get count(): number { return this.data.length; }
  p(q: number): number {
    if (this.data.length === 0) return NaN;
    const s = [...this.data].sort((a, b) => a - b);
    const i = Math.min(s.length - 1, Math.max(0, Math.round(q * (s.length - 1))));
    return s[i] ?? NaN;
  }
  mean(): number {
    if (this.data.length === 0) return NaN;
    return this.data.reduce((a, b) => a + b, 0) / this.data.length;
  }
  clear(): void { this.data.length = 0; }
}
