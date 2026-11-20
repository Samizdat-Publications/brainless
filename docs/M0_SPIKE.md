# M0 spike: three.js WebGPU plus raw WGSL compute on one device

The question (PLAN 2.2): can core own the `GPUDevice`, run the simulation in raw WGSL compute, and hand both the device and the sim's thickness texture to three.js `WebGPURenderer`, cleanly and fast enough? Or must BRAINLESS render with raw WebGPU too?

**Answer: yes, keep three.js on the shared device** (DECISIONS D-002). Raw JSON, screenshots and tables are versioned in `docs/evidence/m0/`. The agent model question is also settled: free-moving agents with atomic deposits (D-003). A side finding about frame pacing became D-017.

## What was built
- `src/core/gpu/device.ts`: creates the device with every feature three would request plus raised limits; captures errors with `addEventListener`; flags software adapters.
- `src/core/gpu/timestamps.ts`: per-pass GPU timestamp profiler with a non-stalling readback ring.
- `src/spike/kernels.ts`, `src/spike/sim.ts`: SoA agents (3 sensor reads, Jones turning rules, dish boundary), u32 fixed-point `atomicAdd` deposits, a 16 by 16 tiled resolve plus 3 by 3 diffuse plus decay with workgroup memory, an `rgba16float` render-facing thickness texture and a compute mip chain.
- `spike/bench.html` (raw path: sim plus a raw WGSL gel pass) and `spike/scene.html` (three path: glass dish with transmission, gel plane reading the sim texture through `THREE.ExternalTexture`, placeholder bench props, DOF plus bloom plus AgX through `RenderPipeline`), each with test modes: `perf`, `perf-nopost`, `frameid`, `mip`, `soak`.
- `tools/qa/bench.mjs` (`npm run qa:bench`, `--soak <sec>`) runs everything in installed Chrome on the NVIDIA adapter and writes `qa/results/spike/*.json`; `tools/qa/spike-report.mjs` turns those into the tables below.

## How to rerun
```powershell
cd "C:\Users\stewa\Documents\Claude\Brainless"; npm run qa:bench
```
```powershell
cd "C:\Users\stewa\Documents\Claude\Brainless"; node tools/qa/bench.mjs --soak 600
```

## Results
Machine: ROG Zephyrus G16, RTX 5070 Ti Laptop GPU (Chrome reports vendor nvidia, architecture blackwell), Chrome 158, headless with real GPU flags, 2026-11-19.

## Raw WebGPU path (sim kernels + raw WGSL gel pass), 2048 squared field, after 3000 warm-up steps

| Run | agents p50 / p95 ms | diffuse p50 / p95 ms | export+mips p50 ms | gel p50 ms | GPU total p50 / p95 ms | occupied cells | agents sharing a cell | max per cell |
|---|---|---|---|---|---|---|---|---|
| raw-1M-even | 0.102 / 0.114 | 0.173 / 0.207 | 0.143 | 0.056 | 0.474 / 0.616 | 0.76% | 99.7% | 2455 |
| raw-1M-clustered | 0.110 / 0.190 | 0.179 / 0.225 | 0.144 | 0.056 | 0.488 / 0.662 | 0.06% | 99.9% | 81772 |
| raw-2M-even | 0.204 / 0.218 | 0.173 / 0.209 | 0.142 | 0.055 | 0.575 / 0.692 | 0.90% | 99.9% | 877 |
| raw-2M-clustered | 0.187 / 0.199 | 0.208 / 0.213 | 0.168 | 0.057 | 0.621 / 0.636 | 0.09% | 99.9% | 56726 |
| raw-4M-even | 0.418 / 0.508 | 0.154 / 0.211 | 0.128 | 0.057 | 0.777 / 0.983 | 1.11% | 99.9% | 3483 |
| raw-4M-clustered | 0.267 / 0.277 | 0.208 / 0.218 | 0.165 | 0.057 | 0.698 / 0.722 | 0.09% | 100.0% | 122271 |

## three.js path (same sim on the shared device, glass dish, gel plane via ExternalTexture, DOF + bloom + AgX), 2560x1440

| Run | sim GPU p50 / p95 ms | render+post GPU (three own timestamps) p50 / p95 ms | whole-frame GPU span p50 / p95 ms | CPU in render() p50 / p95 ms | frame interval p50 / p95 ms |
|---|---|---|---|---|---|
| three-1M-perf | 0.378 / 0.512 | 1.015 / 1.117 | 3.299 / 5.747 | 1.300 / 2.400 | 19.700 / 21.500 |
| three-1M-nopost | 0.390 / 0.622 | 0.097 / 0.127 | 1.184 / 2.718 | 0.600 / 1.100 | 19.000 / 20.300 |
| three-2M-perf | 1.276 / 2.709 | 1.350 / 1.657 | 6.717 / 10.104 | 1.200 / 2.600 | 19.600 / 21.300 |
| three-1M-free | 1.076 / 3.276 | - / - | 7.326 / 11.402 | 4.500 / 8.100 | 6.700 / 10.800 |
| three-1M-nopost-free | 0.502 / 0.771 | - / - | 1.263 / 2.821 | 0.400 / 1.400 | 0.800 / 2.400 |
| three-1M-free-vsync | 0.526 / 7.021 | - / - | 9.120 / 16.464 | 1.500 / 2.600 | 8.800 / 16.000 |

Reading the three.js table:
- `perf` rows await GPU completion every frame so each frame's timestamps read cleanly; that wait stretches the frame interval to about 20 ms, so their interval column is not a frame rate. Their **whole-frame GPU span** (sim start to a marker pass after three's render, GPU idle at frame start) is the cleanest cost measure, and it includes the CPU gap between the two submits.
- The `render+post` column is three's own timestamp pool. It undercounts (compare it with the span), so it is informational only.
- `free` rows run headless with no wait, vsync off: interval and span there include other GPU clients and queueing, not a display frame rate.
- `free-vsync` is headed on the real 240 Hz display with vsync on: p50 8.8 ms, p95 16.0 ms, so 60 fps holds at p95 with the full post chain. With no post the frame is about 1 ms; three's DOF and bloom at full 1440p are the cost to optimize in M2.

## The engine makes networks
![600 steps](evidence/m0/network-600-steps.png)
![3000 steps, sensor angle 22.5 degrees](evidence/m0/network-3000-steps-sa22.png)

Placeholder shading only. The first image is the default parameters at 600 steps (a reticulated mesh); the second is a 22.5 degree sensor angle at 3000 steps (coarsened to a connected network, as Jones's model does without food or population rules). Food, growth and shrink arrive in M1.

## Review fixes (independent verifier, 2026-11-19)
- The agent RNG advanced once per encode call, so warm-up reused one random number per agent for 50 steps. Fixed with a GPU-side step counter; every number here is from the corrected runs.
- three's render timestamps undercount; replaced as evidence by the whole-frame span and a headed vsync run.
- The CPU-in-render gate (3.0 ms) measured p95 3.3 ms in the first run and 2.4 ms in the corrected run: close to the line, re-measured in M2.

## Sim kernel speed, raw-only vs alongside three.js (1M agents, p50)

| Kernel | raw ms | with three ms | ratio |
|---|---|---|---|
| agents | 0.102 | 0.103 | 1.010 |
| diffuse | 0.173 | 0.151 | 0.873 |
| export+mips | 0.143 | 0.123 | 0.860 |

## frameid

```json
{
  "test": "frameid",
  "frames": 120,
  "mismatches": 0,
  "oneFrameLag": 0,
  "passed": true,
  "sample": []
}
```

## mip

```json
{
  "test": "mip",
  "results": [
    {
      "level": 0,
      "want": 16,
      "got": 16,
      "ok": true
    },
    {
      "level": 1,
      "want": 32,
      "got": 32,
      "ok": true
    },
    {
      "level": 2,
      "want": 48,
      "got": 48,
      "ok": true
    },
    {
      "level": 3,
      "want": 64,
      "got": 64,
      "ok": true
    },
    {
      "level": 5,
      "want": 96,
      "got": 96,
      "ok": true
    },
    {
      "level": 7,
      "want": 128,
      "got": 128,
      "ok": true
    }
  ],
  "passed": true
}
```

## soak

```json
{
  "test": "soak",
  "seconds": 600,
  "frames": 171364,
  "swaps": 3,
  "resizes": 30,
  "deviceLost": null,
  "errorCount": 0,
  "passed": true
}
```

