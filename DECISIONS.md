# BRAINLESS: Decisions

Each entry: what was decided, why, and its status (`accepted`, or `pending M0 evidence` until a spike measurement settles it). Decisions marked accepted are not reopened without a new entry that says why.

## D-001 Hardware target corrected (accepted, 2026-11-19)
The handoff assumes a desktop RTX 5070. The machine is an ROG Zephyrus G16: RTX 5070 Ti Laptop GPU (12 GB) plus an Intel Arc 140T iGPU, 2560x1600 display at 240 Hz.
Consequences: assert the NVIDIA adapter for High-tier QA (Chrome can pick the iGPU); measure perf with GPU timestamps, not requestAnimationFrame (rAF runs at 240 Hz and headless fps is meaningless); the frame loop is refresh-rate independent; perf runs on AC power; the Intel iGPU (launched with `--force_low_power_gpu`) serves as the Medium-tier "decent laptop" test bed. Never run `playwright install` (bundled Chromium fails on this PC); use `channel: 'chrome'`.

## D-002 Core owns the GPU device; three.js receives it (pending M0 evidence)
`src/core/gpu` creates the `GPUDevice` (mirroring the features three would request) and passes it with `new WebGPURenderer({ device })`. Sim textures reach three through the public `THREE.ExternalTexture(gpuTexture)`. three.js pinned exactly at 0.187.x. Keeps `src/core` free of three for the sibling games. Pass/fail criteria for keeping this vs pure raw WebGPU are in PLAN.md section 2.2.

## D-003 Free-moving agents with density-field growth and shrink (pending M0 evidence)
Jones's one-agent-per-cell grid jams at millions of agents (about 48% occupancy at 2M agents on 2048 squared). Default: free-moving agents, growth and shrink decided from a separable box-filtered density field.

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
