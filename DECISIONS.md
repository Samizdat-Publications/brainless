# BRAINLESS: Decisions

Each entry: what was decided, why, and its status (`accepted`, or `pending M0 evidence` until a spike measurement settles it). Decisions marked accepted are not reopened without a new entry that says why.

## D-001 Hardware target corrected (accepted, 2026-11-19)
The handoff assumes a desktop RTX 5070. The machine is an ROG Zephyrus G16: RTX 5070 Ti Laptop GPU (12 GB) plus an Intel Arc 140T iGPU, 2560x1600 display at 240 Hz.
Consequences: assert the NVIDIA adapter for High-tier QA (Chrome can pick the iGPU); measure perf with GPU timestamps, not requestAnimationFrame (rAF runs at 240 Hz and headless fps is meaningless); the frame loop is refresh-rate independent; perf runs on AC power; the Intel iGPU (launched with `--force_low_power_gpu`) serves as the Medium-tier "decent laptop" test bed. Never run `playwright install` (bundled Chromium fails on this PC); use `channel: 'chrome'`.

## D-002 Core owns the GPU device; three.js receives it (accepted 2026-11-19, M0 spike)
`src/core/gpu` creates the `GPUDevice` (mirroring the features three would request) and passes it with `new WebGPURenderer({ device })`. Sim textures reach three through the public `THREE.ExternalTexture(gpuTexture)`. three.js pinned exactly at 0.187.0. Keeps `src/core` free of three for the sibling games.
Evidence (`docs/M0_SPIKE.md`, raw JSON in `docs/evidence/m0/`; RTX 5070 Ti Laptop, 2560x1440, 1M agents, 2048 squared field, glass transmission, DOF, bloom, AgX):
- Same-frame ordering: a frame ID written by compute appeared in the same frame's canvas readback in 120 of 120 frames (no one-frame lag).
- Explicit mips: sampling the ExternalTexture at levels 0, 1, 2, 3, 5 and 7 returned core's values exactly (tests level selection; mip averaging itself is tested in M1).
- Whole-frame GPU span (sim start to the end of three's render, on one queue, GPU idle at frame start): p50 3.3 ms, p95 5.7 ms, budget 16.6. That span includes a 1.3 ms CPU gap between the two submits, so render plus post is under the 6 ms budget at p95. three's own render timestamps undercount (they reported 1.0 ms), so they are not used as evidence.
- On the real 240 Hz display with vsync (headed): frame interval p50 8.8 ms, p95 16.0 ms. 60 fps holds at p95 with the full post chain; with no post the frame is about 1 ms. The post chain (three's DOF and bloom at full 1440p) is the expensive part and is an M2 perf item (half-resolution DOF, per-pass timing).
- Sim kernels alongside three ran within noise of raw-only (agents 1.01x, diffuse 0.87x, export 0.86x).
- CPU inside `RenderPipeline.render()`: p50 1.3 ms, p95 2.4 ms (target 3.0). An earlier run measured p95 3.3 ms, so this is close to the line and is re-measured in the M2 perf pass.
- Soak: 600 s, 171,364 frames, 3 quality-tier swaps (2048 squared at 1M, 1024 squared at 300k, 4096 squared at 2M agents) and 30 random resizes: 0 GPU errors, no device loss.
Implementation notes: core captures errors with `addEventListener('uncapturederror')` (three overwrites `onuncapturederror`); `renderer.backend.isWebGPUBackend` is asserted so a silent WebGL fallback fails loudly.

## D-003 Free-moving agents with density-field growth and shrink (accepted 2026-11-19, M0 spike)
Free-moving agents, growth and shrink decided from a box-filtered density field. Jones's one-agent-per-cell grid is rejected.
Evidence: the free-moving model forms a connected reticulated network (`docs/evidence/m0/network-600-steps.png`) that coarsens over time as Jones's model does without food or population rules (`network-3000-steps-sa22.png`). Agents pack into tubes: after 3000 steps 99.7 to 100% of agents share their cell with another agent, with hundreds to thousands per cell in tubes. Jones's grid forbids moving into an occupied cell, so it cannot represent tube thickness as agent density, and at millions of agents it would jam. Free agents scale cheaply: the agent step is 0.10 ms at 1M, 0.20 ms at 2M and 0.42 ms at 4M (TECH target: 2M in 3 ms); the tiled diffuse is 0.17 ms on 2048 squared (target 1 ms). Atomic u32 fixed-point deposit is kept: a fully clustered 4M start costs 0.27 ms per agent step, so the scatter/gather alternative is not needed. (A review caught that the first measurements reused one random number per agent for 50 steps; the RNG now advances every step on the GPU and all numbers above are from the corrected runs.)

## D-017 Perf gates use GPU timestamps and a whole-frame span; the game loop never waits on the GPU per frame (accepted 2026-11-19)
Awaiting `queue.onSubmittedWorkDone()` inside each frame stretched the frame interval to 20 to 30 ms even though the frame's GPU work was about 3 ms, so per-frame code never awaits GPU completion; only chunked long jobs (warm-up, catch-up, harness sweeps) await between chunks. Headless free-running intervals are not display frame rates (vsync and the frame-rate limit are off there), so `qa:perf` reports: per-pass GPU timestamps for our own passes, a whole-frame GPU span (a marker pass submitted after the renderer), and a headed, vsync-on frame interval on the real display (`BRAINLESS_HEADED=1 BRAINLESS_VSYNC=1`). three's own render timestamps are informational only.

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

## D-018 Three design-expansion features adopted for v1 (accepted 2026-11-19)
Stewart picked the top three from `docs/DESIGN_EXPANSION.md`: (1) **Beat the Mold**, a mode where the player draws a network on the same cities and both are scored on the Tero metrics, in M4 starting with Tokyo and extended to Map Lab regions in M6; (2) **the toy box** (laser pointer with colored filters, stencils and uploaded images, junk-drawer objects, tilt and tap), in M5 (objects) and M6 (image stencils with Map Lab's projection code); (3) **dye tracer and live stress testing**, in M5, using the flow field from the M3 consolidation solver. Added to `handoff/DESIGN.md` (modes table and section 6b). Slime circuits, the rack and breeding, mailing a sclerotium and slime music stay on the later list. Consequences now: fields stay generic and painter driven (done in M1), the light channel carries an action-spectrum weight, a half-resolution `dye` channel and a solver `flow` field are added in M3 and M5, and the M3 metrics code exposes a scoring API that a hand-drawn graph can use.


## D-019 M2 render decisions, each from measurement (accepted 2026-11-20)
- **Agar and gel in one shader** (`src/render/floor.ts`), no transparent gel layer: no sorting, and the light-box backlight crosses agar and gel in one place.
- **Dark clear agar** (ART_BIBLE section 3): the style frames showed the gel only pops on dark, clear agar; the handoff's pale `#C9D3D6` reads as gray paint.
- **The lid is an additive layer**, not three's transmission material: backdrop transmission blurred and dimmed the whole dish.
- **Flicker metric** (`src/render/flicker.ts`, `npm run qa:shots`): CIE L* on the central half of the frame (the agar; the dish wall's parallax is real motion), screen-space post off (grain, dither, vignette, aberration, bloom, depth of field), gel history reset for frozen tests. Pan: registered frame-to-frame difference under 1-pixel camera pans, gate within 1.5x of the same pan rendered at 4x and box-downsampled. Zoom: excess temporal change against that reference at 0.2% scale per frame. Static: frame-to-frame change with the camera still, sim frozen and running, with and without the EMA.
- **No shadow-map lookups on the agar or the food**: PCFSoft's screen-space noise, PCF and shadow acne on the oat cards were the largest shimmer sources (pan flicker 0.12 L* down to 0.01). Food gets contact-shadow decals instead.
- **No TRAA** (three's TRAANode): it cut pan shimmer but its jitter made the still image shimmer (0.7 L* frame to frame). Code path kept, off.
- **No derivative-based specular anti-aliasing**: per-quad normal derivatives flickered themselves and tripled pan shimmer. An analytic lamp glint with a footprint-dependent exponent carries the wet look instead.
- **4x MSAA on the scene pass** for geometric edges (oat cards, glass).
- **Fan front comes from the sim** (front pressure toward empty agar, crowding death), not from a render-side film; the render-side film and Worley lace (`sheet` uniform) stay in code, off.
