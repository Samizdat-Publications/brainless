// core/harness/readback: non-stalling GPU readback through a small ring of
// MAP_READ staging buffers.
//
// request() copies the source into a free staging buffer, submits, and starts
// mapAsync WITHOUT awaiting it. When the map resolves, the bytes are copied out,
// the buffer is unmapped and returned to the ring, and the callback runs. If
// every staging buffer is still in flight, request() skips that snapshot and
// counts it instead of stalling the sim. drain() awaits everything in flight.
//
// (Generic; a later pass may move it to core/gpu as the shared readback ring.)

export interface ReadbackSnapshot {
  tick: number;
  data: ArrayBuffer;
}

export class ReadbackRing {
  private readonly free: GPUBuffer[] = [];
  private readonly all: GPUBuffer[] = [];
  private readonly inFlight = new Set<Promise<void>>();
  private _requested = 0;
  private _completed = 0;
  private _skipped = 0;
  private destroyed = false;

  constructor(
    private readonly device: GPUDevice,
    readonly byteLength: number,
    private readonly onSnapshot: (s: ReadbackSnapshot) => void,
    private readonly onError: (message: string) => void,
    slots = 3,
  ) {
    if (byteLength <= 0 || byteLength % 4 !== 0) throw new Error(`ReadbackRing: byteLength must be a positive multiple of 4, got ${byteLength}`);
    for (let i = 0; i < slots; i++) {
      const b = device.createBuffer({ label: `harness-readback-${i}`, size: byteLength, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
      this.free.push(b);
      this.all.push(b);
    }
  }

  get requested(): number { return this._requested; }
  get completed(): number { return this._completed; }
  get skipped(): number { return this._skipped; }
  get pending(): number { return this.inFlight.size; }

  /** Starts a snapshot of `source` at `tick`. Returns false (and counts a skip) when the ring is full. */
  request(source: GPUBuffer, tick: number): boolean {
    if (this.destroyed) return false;
    const staging = this.free.pop();
    if (!staging) {
      this._skipped++;
      return false;
    }
    this._requested++;
    const enc = this.device.createCommandEncoder({ label: `harness-readback-copy-t${tick}` });
    enc.copyBufferToBuffer(source, 0, staging, 0, this.byteLength);
    this.device.queue.submit([enc.finish()]);
    const p: Promise<void> = staging.mapAsync(GPUMapMode.READ).then(
      () => {
        const data = staging.getMappedRange().slice(0);
        staging.unmap();
        this.free.push(staging);
        this._completed++;
        this.onSnapshot({ tick, data });
      },
      (e: unknown) => {
        if (!this.destroyed) {
          this.free.push(staging);
          this.onError(`readback at tick ${tick} failed: ${e instanceof Error ? e.message : String(e)}`);
        }
      },
    ).finally(() => { this.inFlight.delete(p); });
    this.inFlight.add(p);
    return true;
  }

  /** Waits for every in-flight snapshot to land. */
  async drain(): Promise<void> {
    while (this.inFlight.size > 0) await Promise.all([...this.inFlight]);
  }

  destroy(): void {
    this.destroyed = true;
    for (const b of this.all) b.destroy();
    this.all.length = 0;
    this.free.length = 0;
  }
}
