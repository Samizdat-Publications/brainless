# Achieved clock speed per speed button (M8 polish T8)

Measured with `npm run qa:speed` (tools/qa/speed.mjs): headed Chrome with vsync on the real display
(`BRAINLESS_HEADED=1 BRAINLESS_VSYNC=1`), 1600 x 900, RTX 5070 Ti Laptop GPU (NVIDIA, Blackwell). For
each chip the tool sets the speed, waits 3 s, then reads the clock's achieved speed (the number the HUD
shows) and the frame rate for 5 to 8 s. Map Lab is the Ohio region, the level is Experiment 3 (Tokyo).

Other agents' Chrome processes shared this GPU for most of the session (nvidia-smi at 97 to 99%). The
rows below come from the short windows when it dropped under 15%; the last Sandbox run (marked) caught
the start of another agent's load. Raw results: `qa/shots/m8/speed-before.json`, `speed-after-1.json`,
`speed-after-2.json` (gitignored, kept with the shots).

## Before (master 7c110ad)

| Mode | 1x | 10x | 100x | 1000x |
| --- | --- | --- | --- | --- |
| Sandbox (2048 field, 1M agents) | 1.0x | 10x, 49 fps | 16x, 3 fps | 16x, 8 fps |
| Map Lab (Ohio) | 1.0x | 10x | 97x | 116 to 124x |
| Tokyo level | 1.0x | 10x | 80 to 94x | 87 to 104x |

The Sandbox ran its top chips at a slide show: the frame-rate controller let 100 to 200 steps into a
frame, the frame took a third of a second, and the clock still only managed 16x. On a busier GPU the
same controller collapses the cap to 4 steps and 100x and 1000x run slower than 10x (the critics'
"capped at 6x" and "4x" in qa/shots/m8/before-speed.png).

## After (this branch)

| Mode | 1x | 10x | 100x | Max (asks 1000x) |
| --- | --- | --- | --- | --- |
| Sandbox | 1.0x | 10x, 112 fps | 13.7x, 81 fps | 13.6x, 81 fps |
| Sandbox, GPU shared (marked) | 1.0x | 8.4x, 71 fps | 8.9x | 9.2x |
| Map Lab (Ohio) | 1.0x | 10x | 98 to 100x | 131 to 135x |
| Tokyo level | 1.0x | 10x | 99 to 104x (an earlier run 53 to 88x) | 52 to 58x, then the run ended at its budget |

What changed:

- **Per-frame sim budget from GPU timestamps** (PLAN 2.4). Each clock-driven frame brackets its step
  block with two empty timestamped passes; the cost per step is smoothed and the frame runs at most
  9 ms of steps (`look.budgetSpf`). The Sandbox step measures about 1.8 ms on this GPU, so it runs 5
  steps a frame at 80 fps instead of 100 or more steps at 3 to 8 fps: the same throughput within about
  15%, with the dish moving smoothly. Without timestamp queries the old frame-rate controller is the
  fallback, and it now moves only while the cap is what limits the clock (a slow frame with few steps
  no longer collapses it).
- **Honest chips.** The clock learns the dish's ceiling (three seconds short of the ask in a row; it
  rises at once and falls slowly, remembered per dish build in localStorage) and offers only the
  speeds it reaches: 1x and 10x always, 100x only when the dish gets within 90% of it, and a top chip
  that reads "Max" until measured and then "Max 14x" (or whatever it achieves). Its tooltip and the
  readout ("running at 14x, the top speed here") say why: every step moves each agent on the dish and
  the graphics card fits only so many in a frame.
- Map Lab and the levels step in harness order (runSteps, one colony update per 100 steps and the
  consolidations awaited), so their rate is set by those sync points, not by the frame loop. They were
  left in harness order (their scores must match the detectors); the honest chips cover them too.

## Not done

- The Sandbox step itself (about 1.8 ms at 2048 with 1M agents) was not made cheaper. Halving it would
  need the trail and density passes at half resolution or fewer agents, which changes the look and the
  science; that is a T1 or orchestrator call, not a polish fix.
- A per-chunk colony update every 100 steps in the free-running Sandbox (to keep budgets fresher at
  speed) was tried and reverted: it thinned the free-play network enough to fail `qa:dye`'s stress test.
