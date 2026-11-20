# BRAINLESS: Decisions

Each entry: what was decided, why, and its status (`accepted`, or `pending M0 evidence` until a spike measurement settles it). Decisions marked accepted are not reopened without a new entry that says why.

## D-001 Hardware target corrected (accepted, 2026-11-19)
The handoff assumes a desktop RTX 5070. The machine is an ROG Zephyrus G16: RTX 5070 Ti Laptop GPU (12 GB) plus an Intel Arc 140T iGPU, 2560x1600 display at 240 Hz.
Consequences: assert the NVIDIA adapter for High-tier QA (Chrome can pick the iGPU); measure perf with GPU timestamps, not requestAnimationFrame (rAF runs at 240 Hz and headless fps is meaningless); the frame loop is refresh-rate independent; perf runs on AC power; the Intel iGPU (launched with `--force_low_power_gpu`) serves as the Medium-tier "decent laptop" test bed. Never run `playwright install` (bundled Chromium fails on this PC); use `channel: 'chrome'`.

## D-002 Core owns the GPU device; three.js receives it (accepted 2026-11-19, M0 spike)
`src/core/gpu` creates the `GPUDevice` (mirroring the features three would request) and passes it with `new WebGPURenderer({ device })`. Sim textures reach three through the public `THREE.ExternalTexture(gpuTexture)`. three.js pinned exactly at 0.187.0. Keeps `src/core` free of three for the sibling games.
Evidence (`docs/M0_SPIKE.md`, NVIDIA RTX 5070 Ti Laptop, 2560x1440, 1M agents, 2048 squared field):
- Same-frame ordering: a frame ID written by compute appeared in the same frame's canvas readback in 120 of 120 frames (no one-frame lag).
- Explicit mips: sampling the ExternalTexture at levels 0, 1, 2, 3, 5 and 7 returned core's values exactly.
- Frame GPU time p95 1.79 ms (budget 16.6); render plus post (glass transmission, DOF, bloom, AgX) p95 1.21 ms (budget 6).
- Sim kernels alongside three ran within noise of raw-only (agents 0.88x, diffuse 0.99x, export 1.01x).
- CPU inside `RenderPipeline.render()` p50 1.6 ms, p95 3.3 ms against a 3.0 ms target. Borderline; almost all of it is the DOF and bloom node graph (no post: p95 1.0 ms). Watched in the M2 perf pass, not a reason to drop three.
- Soak: see the M0 checkpoint.
Implementation notes: core captures errors with `addEventListener('uncapturederror')` (three overwrites `onuncapturederror`); `renderer.backend.isWebGPUBackend` is asserted so a silent WebGL fallback fails loudly.

## D-003 Free-moving agents with density-field growth and shrink (accepted 2026-11-19, M0 spike)
Free-moving agents, growth and shrink decided from a box-filtered density field. Jones's one-agent-per-cell grid is rejected.
Evidence: after 3000 steps the free-moving model condenses into a network on 0.8 to 0.9% of cells, and 99.7 to 100% of agents share their cell with another agent (up to 454 per cell at 1M even start, far more when clustered). Jones's grid forbids moving into an occupied cell, so it cannot represent tube thickness as agent density at all, and at millions of agents it would jam. Free agents scale cheaply: the agent step is 0.12 ms at 1M, 0.23 ms at 2M and 0.45 ms at 4M (TECH target: 2M in 3 ms); the tiled diffuse is 0.20 ms on 2048 squared (target 1 ms). Atomic u32 fixed-point deposit is kept: even a fully clustered 4M start (312,664 agents in one cell) costs 0.66 ms, so the scatter/gather alternative is not needed.

## D-017 Perf is measured from GPU timestamps, and the game loop never waits on the GPU per frame (accepted 2026-11-19)
In the spike, awaiting `queue.onSubmittedWorkDone()` inside each frame stretched the frame interval to about 30 ms even though the GPU work was under 2 ms. Free-running, the same 1M-agent three.js scene ran at a 4.0 ms p50 frame interval (about 240 fps, the display rate). So `qa:perf` reports GPU timestamps plus a free-running frame interval, and per-frame code never awaits GPU completion; only chunked long jobs (warm-up, catch-up, harness sweeps) await between chunks.

## D-004 Lanes: tiled multi-dish batching in core (accepted)
N independent mini-dishes in one field atlas, each with its own params, RNG and colony state. Runs the statistical detectors (D4, D8) as one GPU run and gives Sandbox its multiple dishes.

## D-005 Numeric flicker metric gates shimmer (accepted)
Pan, zoom and static-camera flicker scores computed from captured frames are the pass/fail gate for thin-tube shimmer. The Gemini critic is secondary.

## D-006 UI as a Preact DOM overlay; results figures as SVG (accepted)
Crisp at 4K, testable by Playwright, accessible. SVG figures get a bounding-box overlap check and are rasterized for posters and exports.

## D-007 Minimal map data pipeline moves into M4 (accepted)
Level 4 (Highways) needs country data before Map Lab (M6). M4 builds cities, land and roads for UK, USA, Germany, Italy and Spain; M6 extends it.

## D-008 Map Lab covers any region on Earth (accepted)
A shipped, lazy-loaded global coarse dataset (GeoNames cities15000, Natural Earth 10m land, roads and rail, coarse DEM) plus curated high-res OSM regions. Reconciles DESIGN ("any region") with TECH ("8 to 12 regions") with no runtime fetching. OSM data credited under ODbL.

## D-009 Blob catch-up on a downscaled sim; GPU-state snapshots (accepted)
Seven sim days in 60 s is impossible at full resolution, so catch-up runs at reduced field size and agent count with a bigger step, in small submits (Windows 2-second GPU watchdog), then upsamples into the full sim. GPU state is snapshotted to IndexedDB periodically and on tab hide so a lost device never loses the Blob.

## D-010 Asset sourcing (accepted)
Generic props come from Sketchfab or Meshy (prepaid credits), whichever looks better, always rematerialed in Blender to the art bible. Stewart can download assets on request. Tool-tray props are built in M4 with the tool tray.

## D-011 Thread layout (accepted)
Opus 5.5 high for M0 to M3, medium for M4, high for M5 (behavior models), medium for M6 to M9. Medium threads hand sim and shader problems to Opus-high subagents.

## D-012 Fable only as a subagent (accepted)
Stewart (2026-11-19): Opus orchestrates; Fable 5.2 is used only through the `fable-advisor` subagent, for problems that need it. The slime look (gel shader, S2 and S3) is added to M2's "Fable allowed" list because visuals are the top priority. The Fable-powered `modeler` agent is not used. Cap stays at 3 calls per milestone, each logged in PROGRESS.md.

## D-013 Asset tooling in TypeScript (accepted)
`tools/gen/` and `tools/critic/` are TypeScript, built from Disclosure Day's asset clients and budget ledger, with Meshy, Sketchfab and ElevenLabs endpoints ported from Noclip and 13fSimV2. Blender scripts stay Python.

## D-014 Spend policy (accepted)
Cash ceilings (mainly Gemini): M2 $40, M4 $30, M5 $15, M8 $25, targeting about half; under budget is a win. Prepaid Meshy and ElevenLabs credits are used freely where they improve quality. Stop and ask at more than 25% over a cash ceiling.

## D-015 Engines (accepted)
Unity and Unreal connectors are available but not used: the platform decision (web, WebGPU compute) is locked. Godot stays out for the same reason.

## D-016 Maze pass rule tightened to 1.05x (accepted)
Stewart (2026-11-19): D2 and the level 2 success measure use "within 1.05x of the optimal maze path" instead of 1.15x. In Nakagaki et al. 2000 the four routes are 77, 78, 85 and 86 mm, so the longest is only 1.12x the shortest and 1.15x would pass the alpha1 routes the real mold never chose. 1.05x (80.9 mm) accepts exactly the two routes it did choose. The dead-end retraction part of D2 (at least 90%) is unchanged. Edited `handoff/QA.md` and `handoff/DESIGN.md`; details in `docs/SCIENCE_NOTES.md`.
