// core/gpu/device: creates and owns the GPUDevice.
//
// Core creates the device (so core never depends on three) and any renderer is
// handed the same device. We request every adapter feature three.js r187 would
// request on its own, plus raised storage limits for big agent buffers.
//
// Errors are captured with addEventListener('uncapturederror') because three
// overwrites device.onuncapturederror when it receives the device.

/** Features three.js would request if it created the device itself (WebGPUConstants GPUFeatureName). */
const MIRRORED_FEATURES: readonly string[] = [
  'core-features-and-limits', 'depth-clip-control', 'depth32float-stencil8',
  'texture-compression-bc', 'texture-compression-bc-sliced-3d', 'texture-compression-etc2',
  'texture-compression-astc', 'texture-compression-astc-sliced-3d', 'timestamp-query',
  'indirect-first-instance', 'shader-f16', 'rg11b10ufloat-renderable', 'bgra8unorm-storage',
  'float32-filterable', 'float32-blendable', 'clip-distances', 'dual-source-blending',
  'subgroups', 'texture-formats-tier1', 'texture-formats-tier2',
];

/** Limits raised to the adapter's maximum when available (agent and field buffers are large). */
const RAISED_LIMITS: readonly (keyof GPUSupportedLimits)[] = [
  'maxStorageBufferBindingSize', 'maxBufferSize', 'maxStorageBuffersPerShaderStage',
  'maxComputeWorkgroupStorageSize', 'maxComputeInvocationsPerWorkgroup',
  'maxComputeWorkgroupSizeX', 'maxComputeWorkgroupSizeY', 'maxStorageTexturesPerShaderStage',
  'maxColorAttachmentBytesPerSample', 'maxTextureDimension2D',
];

export interface GpuAdapterSummary {
  vendor: string;
  architecture: string;
  device: string;
  description: string;
  isFallbackAdapter: boolean;
  /** True when the adapter looks like a software rasterizer (SwiftShader, WARP, llvmpipe). */
  isSoftware: boolean;
}

export interface GpuContext {
  adapter: GPUAdapter;
  device: GPUDevice;
  info: GpuAdapterSummary;
  features: ReadonlySet<string>;
  hasTimestamps: boolean;
  /** Every uncaptured GPU error message seen so far (validation, OOM, internal). */
  readonly errors: string[];
  /** Resolves when the device is lost (reason 'destroyed' included). */
  lost: Promise<GPUDeviceLostInfo>;
  onError(cb: (message: string) => void): void;
}

export interface CreateGpuOptions {
  powerPreference?: GPUPowerPreference;
  /** Extra limits to require on top of the raised defaults. */
  requiredLimits?: Record<string, number>;
}

const SOFTWARE_RE = /swiftshader|warp|llvmpipe|software|microsoft basic render/i;

export function summarizeAdapter(adapter: GPUAdapter): GpuAdapterSummary {
  const i = adapter.info;
  const vendor = i?.vendor ?? '';
  const architecture = i?.architecture ?? '';
  const device = i?.device ?? '';
  const description = i?.description ?? '';
  const isFallbackAdapter = (i as { isFallbackAdapter?: boolean } | undefined)?.isFallbackAdapter ?? false;
  const isSoftware = isFallbackAdapter || SOFTWARE_RE.test(`${vendor} ${architecture} ${device} ${description}`);
  return { vendor, architecture, device, description, isFallbackAdapter, isSoftware };
}

/** Creates the shared device. Throws with a readable message when WebGPU is missing. */
export async function createGpu(opts: CreateGpuOptions = {}): Promise<GpuContext> {
  if (typeof navigator === 'undefined' || !navigator.gpu) {
    throw new Error('WebGPU is not available in this browser.');
  }
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: opts.powerPreference ?? 'high-performance' });
  if (!adapter) throw new Error('WebGPU adapter request returned null.');

  const requiredFeatures = MIRRORED_FEATURES.filter((f) => adapter.features.has(f)) as GPUFeatureName[];
  const requiredLimits: Record<string, number> = {};
  for (const name of RAISED_LIMITS) {
    const v = adapter.limits[name];
    if (typeof v === 'number') requiredLimits[name] = v;
  }
  Object.assign(requiredLimits, opts.requiredLimits ?? {});

  const device = await adapter.requestDevice({ requiredFeatures, requiredLimits });
  const errors: string[] = [];
  const listeners: ((m: string) => void)[] = [];
  device.addEventListener('uncapturederror', (ev) => {
    const e = (ev as GPUUncapturedErrorEvent).error;
    const msg = `${e?.constructor?.name ?? 'GPUError'}: ${e?.message ?? 'unknown'}`;
    errors.push(msg);
    for (const l of listeners) l(msg);
  });

  return {
    adapter,
    device,
    info: summarizeAdapter(adapter),
    features: new Set(device.features as unknown as Iterable<string>),
    hasTimestamps: device.features.has('timestamp-query'),
    errors,
    lost: device.lost,
    onError: (cb) => { listeners.push(cb); },
  };
}
