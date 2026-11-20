// Summarizes qa/results/spike/*.json into markdown tables (used for docs/M0_SPIKE.md).
// Usage: node tools/qa/spike-report.mjs > docs/M0_SPIKE_RESULTS.md
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const DIR = join(process.cwd(), 'qa', 'results', 'spike');
const load = (n) => { const p = join(DIR, `${n}.json`); return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null; };
const f = (s, k = 'p50') => (s && Number.isFinite(s[k]) ? s[k].toFixed(3) : '-');

const out = [];
out.push('## Raw WebGPU path (sim kernels + raw WGSL gel pass), 2048 squared field, after 3000 warm-up steps');
out.push('');
out.push('| Run | agents p50 / p95 ms | diffuse p50 / p95 ms | export+mips p50 ms | gel p50 ms | GPU total p50 / p95 ms | occupied cells | agents sharing a cell | max per cell |');
out.push('|---|---|---|---|---|---|---|---|---|');
for (const n of ['raw-1M-even', 'raw-1M-clustered', 'raw-2M-even', 'raw-2M-clustered', 'raw-4M-even', 'raw-4M-clustered']) {
  const r = load(n);
  if (!r || r.error) { out.push(`| ${n} | error: ${r?.error ?? 'missing'} |||||||| `); continue; }
  const m = r.ms; const o = r.occupancy;
  out.push(`| ${n} | ${f(m.agents)} / ${f(m.agents, 'p95')} | ${f(m.diffuse)} / ${f(m.diffuse, 'p95')} | ${f(m['export+mips'])} | ${f(m.gel)} | ${f(m.gpuTotal)} / ${f(m.gpuTotal, 'p95')} | ${(o.occupiedFrac * 100).toFixed(2)}% | ${(o.sharedAgentFrac * 100).toFixed(1)}% | ${o.maxPerCell} |`);
}
out.push('');
out.push('## three.js path (same sim on the shared device, glass dish, gel plane via ExternalTexture, DOF + bloom + AgX), 2560x1440');
out.push('');
out.push('| Run | sim GPU p50 / p95 ms | render+post GPU (three own timestamps) p50 / p95 ms | whole-frame GPU span p50 / p95 ms | CPU in render() p50 / p95 ms | frame interval p50 / p95 ms |');
out.push('|---|---|---|---|---|---|');
for (const n of ['three-1M-perf', 'three-1M-nopost', 'three-2M-perf', 'three-1M-free', 'three-1M-nopost-free', 'three-1M-free-vsync']) {
  const r = load(n);
  if (!r || r.error) { out.push(`| ${n} | error: ${r?.error ?? 'missing'} ||||| `); continue; }
  const m = r.result.ms;
  out.push(`| ${n} | ${f(m.simTotal)} / ${f(m.simTotal, 'p95')} | ${f(m.renderGpu)} / ${f(m.renderGpu, 'p95')} | ${f(m.frameSpanGpu)} / ${f(m.frameSpanGpu, 'p95')} | ${f(m.cpuRender)} / ${f(m.cpuRender, 'p95')} | ${f(m.rafInterval)} / ${f(m.rafInterval, 'p95')} |`);
}
out.push('');
const raw = load('raw-1M-even'); const thr = load('three-1M-perf');
if (raw && thr && !raw.error && !thr.error) {
  out.push('## Sim kernel speed, raw-only vs alongside three.js (1M agents, p50)');
  out.push('');
  out.push('| Kernel | raw ms | with three ms | ratio |');
  out.push('|---|---|---|---|');
  for (const k of ['agents', 'diffuse', 'export+mips']) {
    const a = raw.ms[k]?.p50; const b = thr.result.ms[k]?.p50;
    out.push(`| ${k} | ${a?.toFixed(3)} | ${b?.toFixed(3)} | ${(b / a).toFixed(3)} |`);
  }
  out.push('');
}
for (const n of ['frameid', 'mip', 'soak']) {
  const r = load(n);
  if (!r) continue;
  out.push(`## ${n}`);
  out.push('');
  out.push('```json');
  out.push(JSON.stringify(r.result ?? r, null, 2));
  out.push('```');
  out.push('');
}
console.log(out.join('\n'));
