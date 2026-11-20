// M0 spike: a minimal Jones-style agent sim on raw WebGPU compute, sharing the
// core-owned GPUDevice. It owns the render-facing thickness texture (with mips)
// that both the three.js scene and the raw WGSL gel pass sample.
import { AGENT_WGSL, DIFFUSE_WGSL, EXPORT_WGSL, MIP_WGSL, FILL_WGSL, FX } from './kernels.ts';
import type { TimestampProfiler } from '../core/gpu/timestamps.ts';

export interface SpikeSimOptions {
  size: number; // field width = height
  agents: number;
  start: 'even' | 'clustered';
  seed?: number;
}

const PARAM_BYTES = 64;

export class SpikeSim {
  readonly size: number;
  readonly agents: number;
  readonly mipCount: number;
  readonly thickness: GPUTexture;
  frame = 0;
  stamp = -1;
  /** Jones parameters (SA, RA in radians; SO, SS in cells). */
  params = { sa: Math.PI / 4, ra: Math.PI / 4, so: 9, ss: 1, deposit: 5, decay: 0.1, exportScale: 0.08 };

  private readonly device: GPUDevice;
  private readonly paramBuf: GPUBuffer;
  private readonly pos: GPUBuffer;
  private readonly ang: GPUBuffer;
  private readonly trail: [GPUBuffer, GPUBuffer];
  private readonly dep: GPUBuffer;
  private readonly agentPipe: GPUComputePipeline;
  private readonly diffusePipe: GPUComputePipeline;
  private readonly exportPipe: GPUComputePipeline;
  private readonly mipPipe: GPUComputePipeline;
  private readonly fillPipe: GPUComputePipeline;
  private readonly agentBG: [GPUBindGroup, GPUBindGroup];
  private readonly diffuseBG: [GPUBindGroup, GPUBindGroup];
  private readonly exportBG: [GPUBindGroup, GPUBindGroup];
  private readonly mipBGs: GPUBindGroup[] = [];
  private readonly fillBuf: GPUBuffer;
  private readonly stepCounter: GPUBuffer;
  private cur = 0; // index of the trail buffer holding the current state
  private readonly seed: number;

  constructor(device: GPUDevice, opts: SpikeSimOptions) {
    this.device = device;
    this.size = opts.size;
    this.agents = opts.agents;
    this.seed = opts.seed ?? 1;
    this.mipCount = Math.floor(Math.log2(this.size)) + 1;
    const cells = this.size * this.size;

    const S = GPUBufferUsage.STORAGE;
    this.paramBuf = device.createBuffer({ size: PARAM_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.pos = device.createBuffer({ size: this.agents * 8, usage: S | GPUBufferUsage.COPY_DST });
    this.ang = device.createBuffer({ size: this.agents * 4, usage: S | GPUBufferUsage.COPY_DST });
    this.trail = [
      device.createBuffer({ size: cells * 4, usage: S | GPUBufferUsage.COPY_DST }),
      device.createBuffer({ size: cells * 4, usage: S | GPUBufferUsage.COPY_DST }),
    ];
    this.dep = device.createBuffer({ size: cells * 4, usage: S | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
    this.fillBuf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.stepCounter = device.createBuffer({ size: 16, usage: S | GPUBufferUsage.COPY_DST });

    this.thickness = device.createTexture({
      label: 'thickness',
      size: [this.size, this.size],
      format: 'rgba16float',
      mipLevelCount: this.mipCount,
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC,
    });

    const mk = (code: string, label: string) => device.createComputePipeline({
      label, layout: 'auto', compute: { module: device.createShaderModule({ label, code }), entryPoint: 'main' },
    });
    this.agentPipe = mk(AGENT_WGSL, 'agents');
    this.diffusePipe = mk(DIFFUSE_WGSL, 'diffuse');
    this.exportPipe = mk(EXPORT_WGSL, 'export');
    this.mipPipe = mk(MIP_WGSL, 'mips');
    this.fillPipe = mk(FILL_WGSL, 'fill');

    const t0 = this.trail[0];
    const t1 = this.trail[1];
    const ub = { buffer: this.paramBuf };
    this.agentBG = [0, 1].map((k) => device.createBindGroup({
      layout: this.agentPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: ub }, { binding: 1, resource: { buffer: this.pos } },
        { binding: 2, resource: { buffer: this.ang } }, { binding: 3, resource: { buffer: k === 0 ? t0 : t1 } },
        { binding: 4, resource: { buffer: this.dep } }, { binding: 5, resource: { buffer: this.stepCounter } },
      ],
    })) as [GPUBindGroup, GPUBindGroup];
    this.diffuseBG = [0, 1].map((k) => device.createBindGroup({
      layout: this.diffusePipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: ub }, { binding: 1, resource: { buffer: k === 0 ? t0 : t1 } },
        { binding: 2, resource: { buffer: k === 0 ? t1 : t0 } }, { binding: 3, resource: { buffer: this.dep } },
        { binding: 4, resource: { buffer: this.stepCounter } },
      ],
    })) as [GPUBindGroup, GPUBindGroup];
    const mip0 = this.thickness.createView({ baseMipLevel: 0, mipLevelCount: 1 });
    this.exportBG = [0, 1].map((k) => device.createBindGroup({
      layout: this.exportPipe.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: ub }, { binding: 1, resource: { buffer: k === 0 ? t0 : t1 } }, { binding: 2, resource: mip0 }],
    })) as [GPUBindGroup, GPUBindGroup];
    for (let l = 1; l < this.mipCount; l++) {
      this.mipBGs.push(device.createBindGroup({
        layout: this.mipPipe.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: this.thickness.createView({ baseMipLevel: l - 1, mipLevelCount: 1 }) },
          { binding: 1, resource: this.thickness.createView({ baseMipLevel: l, mipLevelCount: 1 }) },
        ],
      }));
    }
    this.seedAgents(opts.start);
  }

  private seedAgents(start: 'even' | 'clustered'): void {
    const n = this.agents;
    const pos = new Float32Array(n * 2);
    const ang = new Float32Array(n);
    let s = (this.seed * 2654435761) >>> 0;
    const rnd = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
    const c = this.size / 2;
    const R = start === 'even' ? this.dishR() * 0.98 : this.dishR() * 0.06;
    for (let i = 0; i < n; i++) {
      const r = R * Math.sqrt(rnd());
      const a = rnd() * Math.PI * 2;
      pos[i * 2] = c + r * Math.cos(a);
      pos[i * 2 + 1] = c + r * Math.sin(a);
      ang[i] = rnd() * Math.PI * 2;
    }
    this.device.queue.writeBuffer(this.pos, 0, pos);
    this.device.queue.writeBuffer(this.ang, 0, ang);
  }

  dishR(): number { return this.size * 0.47; }

  private writeParams(): void {
    const b = new ArrayBuffer(PARAM_BYTES);
    const u = new Uint32Array(b);
    const f = new Float32Array(b);
    const p = this.params;
    u[0] = this.size; u[1] = this.size; u[2] = this.agents; u[3] = this.frame;
    f[4] = p.sa; f[5] = p.ra; f[6] = p.so; f[7] = p.ss;
    u[8] = Math.round(p.deposit * FX); f[9] = p.decay; f[10] = this.dishR(); u[11] = this.seed;
    f[12] = p.exportScale; f[13] = this.stamp;
    this.device.queue.writeBuffer(this.paramBuf, 0, b);
  }

  /**
   * Encodes `steps` sim steps. The RNG uses a GPU-side step counter that the
   * diffuse pass advances once per step, so randomness is fresh every step.
   */
  encodeSteps(enc: GPUCommandEncoder, steps: number, prof?: TimestampProfiler): void {
    this.frame++;
    this.writeParams();
    const wgA = Math.ceil(this.agents / 256);
    const wgD = Math.ceil(this.size / 16);
    for (let s = 0; s < steps; s++) {
      const last = s === steps - 1;
      const pa = enc.beginComputePass({ timestampWrites: last ? prof?.writes('agents') : undefined });
      pa.setPipeline(this.agentPipe);
      pa.setBindGroup(0, this.agentBG[this.cur]);
      pa.dispatchWorkgroups(wgA);
      pa.end();
      const pd = enc.beginComputePass({ timestampWrites: last ? prof?.writes('diffuse') : undefined });
      pd.setPipeline(this.diffusePipe);
      pd.setBindGroup(0, this.diffuseBG[this.cur]);
      pd.dispatchWorkgroups(wgD, wgD);
      pd.end();
      enc.clearBuffer(this.dep);
      this.cur = 1 - this.cur;
    }
  }

  /** Encodes the thickness export and the mip chain (once per rendered frame). */
  encodeExport(enc: GPUCommandEncoder, prof?: TimestampProfiler): void {
    this.writeParams();
    const pe = enc.beginComputePass({ timestampWrites: prof?.writes('export+mips') });
    pe.setPipeline(this.exportPipe);
    pe.setBindGroup(0, this.exportBG[this.cur]);
    const wg = Math.ceil(this.size / 16);
    pe.dispatchWorkgroups(wg, wg);
    pe.setPipeline(this.mipPipe);
    for (let l = 1; l < this.mipCount; l++) {
      const d = Math.max(1, this.size >> l);
      pe.setBindGroup(0, this.mipBGs[l - 1]!);
      pe.dispatchWorkgroups(Math.ceil(d / 8), Math.ceil(d / 8));
    }
    pe.end();
  }

  /** Test helper: fills each mip level L with the constant (L + 1) * 16 / 255 in all channels. */
  fillMipsWithLevelConstants(): void {
    for (let l = 0; l < this.mipCount; l++) {
      const v = ((l + 1) * 16) / 255;
      this.device.queue.writeBuffer(this.fillBuf, 0, new Float32Array([v, v, v, 1]));
      const bg = this.device.createBindGroup({
        layout: this.fillPipe.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: { buffer: this.fillBuf } }, { binding: 1, resource: this.thickness.createView({ baseMipLevel: l, mipLevelCount: 1 }) }],
      });
      const enc = this.device.createCommandEncoder();
      const p = enc.beginComputePass();
      p.setPipeline(this.fillPipe);
      p.setBindGroup(0, bg);
      const d = Math.max(1, this.size >> l);
      p.dispatchWorkgroups(Math.ceil(d / 8), Math.ceil(d / 8));
      p.end();
      this.device.queue.submit([enc.finish()]);
    }
  }

  /** Copies the deposit buffer after one agent pass and returns occupancy statistics (agent-model evidence). */
  async occupancyStats(): Promise<{ occupiedFrac: number; sharedAgentFrac: number; maxPerCell: number }> {
    const cells = this.size * this.size;
    const staging = this.device.createBuffer({ size: cells * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const enc = this.device.createCommandEncoder();
    this.writeParams();
    const pa = enc.beginComputePass();
    pa.setPipeline(this.agentPipe);
    pa.setBindGroup(0, this.agentBG[this.cur]);
    pa.dispatchWorkgroups(Math.ceil(this.agents / 256));
    pa.end();
    enc.copyBufferToBuffer(this.dep, 0, staging, 0, cells * 4);
    enc.clearBuffer(this.dep);
    this.device.queue.submit([enc.finish()]);
    await staging.mapAsync(GPUMapMode.READ);
    const d = new Uint32Array(staging.getMappedRange());
    const unit = Math.round(this.params.deposit * FX);
    let occ = 0; let shared = 0; let max = 0;
    for (let i = 0; i < cells; i++) {
      const c = Math.round((d[i] ?? 0) / unit);
      if (c > 0) occ++;
      if (c > 1) shared += c;
      if (c > max) max = c;
    }
    staging.unmap();
    staging.destroy();
    return { occupiedFrac: occ / cells, sharedAgentFrac: shared / this.agents, maxPerCell: max };
  }

  destroy(): void {
    for (const b of [this.paramBuf, this.pos, this.ang, this.trail[0], this.trail[1], this.dep, this.fillBuf, this.stepCounter]) b.destroy();
    this.thickness.destroy();
  }
}
