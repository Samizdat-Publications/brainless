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

