// Full-window blit of a sim texture (thickness preview or a false-color field view),
// letterboxed to a centered square so dish units map 1:1 to the picture.

const BLIT = /* wgsl */ `
struct VsOut { @builtin(position) pos: vec4f };
@vertex fn vs(@builtin(vertex_index) vi: u32) -> VsOut {
  var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  var o: VsOut; o.pos = vec4f(p[vi], 0.0, 1.0); return o;
}
@group(0) @binding(0) var tex: texture_2d<f32>;
@group(0) @binding(1) var samp: sampler;
// rect: x origin px, y origin px, side px, mode (0 thickness, 1 false color)
@group(0) @binding(2) var<uniform> rect: vec4f;
@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  let uv = (in.pos.xy - rect.xy) / rect.z;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) { return vec4f(0.04, 0.035, 0.03, 1.0); }
  let t = textureSampleLevel(tex, samp, uv, 0.0);
  if (rect.w > 0.5) { return vec4f(t.rgb, 1.0); }
  let th = t.r;
  let agar = vec3f(0.12, 0.10, 0.07) + vec3f(0.05, 0.05, 0.06) * t.a;
  let gel = mix(vec3f(0.98, 0.95, 0.70), vec3f(0.97, 0.66, 0.08), smoothstep(0.1, 0.9, th));
  return vec4f(mix(agar, gel, smoothstep(0.02, 0.3, th)), 1.0);
}
`;

export interface DishRect { x: number; y: number; side: number }

export class Blitter {
  private readonly device: GPUDevice;
  private readonly ctx: GPUCanvasContext;
  private readonly pipe: GPURenderPipeline;
  private readonly samp: GPUSampler;
  private readonly uni: GPUBuffer;

  constructor(device: GPUDevice, readonly canvas: HTMLCanvasElement) {
    this.device = device;
    this.ctx = canvas.getContext('webgpu') as GPUCanvasContext;
    const format = navigator.gpu.getPreferredCanvasFormat();
    this.ctx.configure({ device, format, alphaMode: 'opaque' });
    const mod = device.createShaderModule({ code: BLIT });
    this.pipe = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: mod, entryPoint: 'vs' },
      fragment: { module: mod, entryPoint: 'fs', targets: [{ format }] },
    });
    this.samp = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
    this.uni = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  }

  /** Square dish rect in canvas pixels for the current canvas size. */
  rect(): DishRect {
    const w = this.canvas.width; const h = this.canvas.height;
    const side = Math.min(w, h);
    return { x: Math.round((w - side) / 2), y: Math.round((h - side) / 2), side };
  }

  draw(enc: GPUCommandEncoder, tex: GPUTexture, falseColor: boolean): void {
    const r = this.rect();
    this.device.queue.writeBuffer(this.uni, 0, new Float32Array([r.x, r.y, r.side, falseColor ? 1 : 0]));
    const bg = this.device.createBindGroup({
      layout: this.pipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: tex.createView() },
        { binding: 1, resource: this.samp },
        { binding: 2, resource: { buffer: this.uni } },
      ],
    });
    const rp = enc.beginRenderPass({
      colorAttachments: [{ view: this.ctx.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }],
    });
    rp.setPipeline(this.pipe); rp.setBindGroup(0, bg); rp.draw(3); rp.end();
  }
}
