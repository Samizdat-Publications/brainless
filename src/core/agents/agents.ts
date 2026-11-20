// core/agents: structure-of-arrays agent storage at a fixed capacity, with a
// GPU free-list so agents can die and be born without CPU round trips.
//
// Layout (all storage buffers, index = agent slot):
//   pos     vec2f   position in field cells
//   heading f32     radians
//   state   u32     bit 0 alive; bits 1..7 lane; bits 8..15 group (game-defined); 16..31 free for the game
// counters (u32): [0] alive count, [1] free-list top, [2] birth requests, [3] births failed, [4..7] spare
// free     u32     stack of free slot indices; free[0 .. top) are free
// births   (vec4f) birth requests: x, y, heading, bitcast<f32>(state); count in counters[2]
//
// WGSL helpers for kernels that kill and spawn are exported as AGENT_WGSL_LIB.

export const COUNTER_ALIVE = 0;
export const COUNTER_FREE_TOP = 1;
export const COUNTER_BIRTH_REQ = 2;
export const COUNTER_BIRTH_FAIL = 3;

/** WGSL snippet: binding-free helpers, the caller declares `counters`, `freeList`, `births` with these names. */
export const AGENT_WGSL_LIB = /* wgsl */ `
fn agentKill(i: u32) {
  // caller must have marked state dead first
  let t = atomicAdd(&counters[1], 1u);
  freeList[t] = i;
  atomicSub(&counters[0], 1u);
}
fn agentRequestBirth(x: f32, y: f32, heading: f32, st: u32, maxReq: u32) {
  let r = atomicAdd(&counters[2], 1u);
  if (r < maxReq) { births[r] = vec4f(x, y, heading, bitcast<f32>(st)); }
}
`;

const BIRTH_WGSL = /* wgsl */ `
@group(0) @binding(0) var<storage, read_write> counters: array<atomic<u32>>;
@group(0) @binding(1) var<storage, read_write> freeList: array<u32>;
@group(0) @binding(2) var<storage, read> births: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> pos: array<vec2f>;
@group(0) @binding(4) var<storage, read_write> heading: array<f32>;
@group(0) @binding(5) var<storage, read_write> state: array<u32>;
@group(0) @binding(6) var<uniform> maxReq: vec4u;
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let r = gid.x;
  let n = min(atomicLoad(&counters[2]), maxReq.x);
  if (r >= n) { return; }
  let top = atomicSub(&counters[1], 1u);
  if (top == 0u || top > 0x7fffffffu) { atomicAdd(&counters[1], 1u); atomicAdd(&counters[3], 1u); return; }
  let slot = freeList[top - 1u];
  let b = births[r];
  pos[slot] = b.xy;
  heading[slot] = b.z;
  state[slot] = bitcast<u32>(b.w) | 1u;
  atomicAdd(&counters[0], 1u);
}
`;

// Resets the birth request count after the birth pass (runs as a single thread).
const BIRTH_RESET_WGSL = /* wgsl */ `
@group(0) @binding(0) var<storage, read_write> counters: array<atomic<u32>>;
@compute @workgroup_size(1)
fn main() { atomicStore(&counters[2], 0u); }
`;

export interface AgentSeed {
  x: number; y: number; heading: number; state: number;
}

export class AgentBuffers {
  readonly capacity: number;
  readonly maxBirthsPerStep: number;
  readonly pos: GPUBuffer;
  readonly heading: GPUBuffer;
  readonly state: GPUBuffer;
  readonly counters: GPUBuffer;
  readonly freeList: GPUBuffer;
  readonly births: GPUBuffer;
  private readonly device: GPUDevice;
  private readonly birthPipe: GPUComputePipeline;
  private readonly resetPipe: GPUComputePipeline;
  private readonly birthBG: GPUBindGroup;
  private readonly resetBG: GPUBindGroup;
  private readonly maxReqBuf: GPUBuffer;

  constructor(device: GPUDevice, capacity: number, maxBirthsPerStep = Math.max(4096, Math.floor(capacity / 16))) {
    this.device = device;
    this.capacity = capacity;
    this.maxBirthsPerStep = maxBirthsPerStep;
    const S = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
    this.pos = device.createBuffer({ label: 'agents.pos', size: capacity * 8, usage: S });
    this.heading = device.createBuffer({ label: 'agents.heading', size: capacity * 4, usage: S });
    this.state = device.createBuffer({ label: 'agents.state', size: capacity * 4, usage: S });
    this.counters = device.createBuffer({ label: 'agents.counters', size: 32, usage: S });
    this.freeList = device.createBuffer({ label: 'agents.free', size: capacity * 4, usage: S });
    this.births = device.createBuffer({ label: 'agents.births', size: maxBirthsPerStep * 16, usage: S });
    this.maxReqBuf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(this.maxReqBuf, 0, new Uint32Array([maxBirthsPerStep, 0, 0, 0]));
    const mk = (code: string, label: string) => device.createComputePipeline({
      label, layout: 'auto', compute: { module: device.createShaderModule({ label, code }), entryPoint: 'main' },
    });
    this.birthPipe = mk(BIRTH_WGSL, 'agents-birth');
    this.resetPipe = mk(BIRTH_RESET_WGSL, 'agents-birth-reset');
    this.birthBG = device.createBindGroup({
      layout: this.birthPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.counters } }, { binding: 1, resource: { buffer: this.freeList } },
        { binding: 2, resource: { buffer: this.births } }, { binding: 3, resource: { buffer: this.pos } },
        { binding: 4, resource: { buffer: this.heading } }, { binding: 5, resource: { buffer: this.state } },
        { binding: 6, resource: { buffer: this.maxReqBuf } },
      ],
    });
    this.resetBG = device.createBindGroup({
      layout: this.resetPipe.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: this.counters } }],
    });
    this.reset([]);
  }

  /** Replaces the whole population from the CPU (slots 0..n-1 alive, the rest free). */
  reset(seeds: readonly AgentSeed[]): void {
    const n = Math.min(seeds.length, this.capacity);
    const pos = new Float32Array(this.capacity * 2);
    const hd = new Float32Array(this.capacity);
    const st = new Uint32Array(this.capacity);
    for (let i = 0; i < n; i++) {
      const s = seeds[i]!;
      pos[i * 2] = s.x; pos[i * 2 + 1] = s.y; hd[i] = s.heading; st[i] = (s.state | 1) >>> 0;
    }
    // Free stack: the top of the stack is popped first, so put low indices at the top for locality.
    const free = new Uint32Array(this.capacity);
    const nFree = this.capacity - n;
    for (let k = 0; k < nFree; k++) free[k] = this.capacity - 1 - k;
    this.device.queue.writeBuffer(this.pos, 0, pos);
    this.device.queue.writeBuffer(this.heading, 0, hd);
    this.device.queue.writeBuffer(this.state, 0, st);
    this.device.queue.writeBuffer(this.freeList, 0, free);
    this.device.queue.writeBuffer(this.counters, 0, new Uint32Array([n, nFree, 0, 0, 0, 0, 0, 0]));
  }

  /** Encodes the birth pass (pops free slots for queued requests) and the request reset. */
  encodeBirths(enc: GPUCommandEncoder, timestampWrites?: GPUComputePassTimestampWrites): void {
    const p = enc.beginComputePass({ label: 'agents-births', timestampWrites });
    p.setPipeline(this.birthPipe);
    p.setBindGroup(0, this.birthBG);
    p.dispatchWorkgroups(Math.ceil(this.maxBirthsPerStep / 256));
    p.setPipeline(this.resetPipe);
    p.setBindGroup(0, this.resetBG);
    p.dispatchWorkgroups(1);
    p.end();
  }

  /** Copies the counters into a mappable buffer (the caller maps it). */
  encodeCounterCopy(enc: GPUCommandEncoder, dst: GPUBuffer, dstOffset = 0): void {
    enc.copyBufferToBuffer(this.counters, 0, dst, dstOffset, 32);
  }

  destroy(): void {
    for (const b of [this.pos, this.heading, this.state, this.counters, this.freeList, this.births, this.maxReqBuf]) b.destroy();
  }
}
