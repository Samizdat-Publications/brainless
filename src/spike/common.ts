// Shared helpers for the M0 spike pages.
import { createGpu, type GpuContext } from '../core/gpu/device.ts';
import { TimestampProfiler, Percentiles } from '../core/gpu/timestamps.ts';
import { SpikeSim } from './sim.ts';

export interface SpikeQuery {
  agents: number;
  size: number;
  start: 'even' | 'clustered';
  warm: number;
  frames: number;
  spf: number;
  test: string;
  soakSeconds: number;
  width: number;
  height: number;
}

export function readQuery(): SpikeQuery {
  const q = new URLSearchParams(location.search);
  const num = (k: string, d: number) => { const v = Number(q.get(k)); return Number.isFinite(v) && q.has(k) ? v : d; };
  return {
    agents: num('agents', 1_000_000),
    size: num('size', 2048),
    start: q.get('start') === 'clustered' ? 'clustered' : 'even',
    warm: num('warm', 3000),
    frames: num('frames', 600),
    spf: num('spf', 1),
    test: q.get('test') ?? 'perf',
    soakSeconds: num('soak', 600),
    width: num('w', 2560),
    height: num('h', 1440),
  };
}

export function status(text: string): void {
  const el = document.getElementById('status');
  if (el) el.textContent = text;
}

export async function initGpu(): Promise<GpuContext> {
  const gpu = await createGpu();
  if (gpu.info.isSoftware) throw new Error(`software adapter: ${gpu.info.vendor} ${gpu.info.description}`);
  return gpu;
}

/** Runs warm-up steps in small chunks with a wait between them (stays well under the 2 s GPU watchdog). */
export async function warmUp(gpu: GpuContext, sim: SpikeSim, steps: number, chunk = 50): Promise<number> {
  const t0 = performance.now();
  for (let done = 0; done < steps; done += chunk) {
    const enc = gpu.device.createCommandEncoder();
    sim.encodeSteps(enc, Math.min(chunk, steps - done));
    gpu.device.queue.submit([enc.finish()]);
    await gpu.device.queue.onSubmittedWorkDone();
    status(`warm-up ${Math.min(done + chunk, steps)} / ${steps}`);
  }
  return performance.now() - t0;
}

export class SampleSet {
  readonly series = new Map<string, Percentiles>();
  add(name: string, v: number): void {
    let p = this.series.get(name);
    if (!p) { p = new Percentiles(100000); this.series.set(name, p); }
    p.push(v);
  }
  summary(): Record<string, { n: number; mean: number; p50: number; p95: number; p99: number }> {
    const out: Record<string, { n: number; mean: number; p50: number; p95: number; p99: number }> = {};
    for (const [k, p] of this.series) {
      const r = (x: number) => Math.round(x * 1000) / 1000;
      out[k] = { n: p.count, mean: r(p.mean()), p50: r(p.p(0.5)), p95: r(p.p(0.95)), p99: r(p.p(0.99)) };
    }
    return out;
  }
}

export function profilerFor(gpu: GpuContext): TimestampProfiler {
  return new TimestampProfiler(gpu.device, 16, 16);
}

export function nextFrame(): Promise<number> {
  return new Promise((r) => requestAnimationFrame(r));
}

export function publish(result: unknown): void {
  (window as unknown as { __SPIKE_RESULT__: unknown }).__SPIKE_RESULT__ = result;
  status('done');
  console.log('SPIKE_RESULT', JSON.stringify(result).slice(0, 2000));
}
