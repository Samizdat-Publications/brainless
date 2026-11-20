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

## D-020 Sim-time calibration for the Maze and Tokyo, and how consolidation feeds the agents (accepted 2026-11-20, M3)
**Calibration (steps per simulated hour), set with `secondsPerStep` in each scenario:**
- **Maze (level 2): 500 steps per sim hour (7.2 s per step).** Anchor: Nakagaki et al. 2000 report the dead ends gone by 4 hr after the food and one tube on the shortest route by about 8 hr. In the sim the dead ends have retracted about 1000 steps (2 hr) after the food and the route is settled by about 2000 steps, so 4 hr and 8 hr land at 2000 and 4000 steps, after both events. Run: fill 2000 steps (4 hr; the paper gives no fill time), food blocks in, 4000 steps more (8 hr); 6000 steps in all, about 5 s per seed in the harness.
- **Tokyo (level 3): about 231 steps per sim hour (15.6 s per step).** Anchor: Tero et al. 2010 Fig. 1 (the plasmodium covers the land by about 11 to 16 hr, the network is shown at 26 hr). The sim covers the land in about 2000 steps (8.7 hr) and the network is read at 6000 steps (26 hr). Consolidation starts at step 2200 (9.5 hr) once every town sits on the extracted mesh, and at step 3000 (13 hr) at the latest.
- **Per-hour rates scale with the calibration.** The organism was tuned at 2 s per step, and `metabolicPerHour`, `exploreHours` and `starveHours` are per sim hour, so a level that stretches the step scales them by k = secondsPerStep / 2 (rates divided by k, durations multiplied) to keep the per-step behavior the tuning was done on. Without this the Tokyo colony starved to 5000 agents before reaching the coast. Tokyo uses k = 7.8 exactly (0.064, 3.9, 46.8). The maze uses metabolicPerHour 0.2 (k = 3.6 would give 0.139; 0.2 was measured first and keeps the maze filled until the food goes in); its other per-hour knobs do not act within the run.
- The look can run other speeds (3 to 8 real minutes per run at default speed, PLAN 2.4); only the steps-per-hour mapping is fixed here.

**Consolidation feedback (TECH 2.4, `src/sim/physarum/consolidate.ts`).** About every 10 sim minutes (maze every 100 steps, Tokyo every 40) the visible thickness is read back at N/4 (max of each 4 x 4 block), extracted at a low threshold (0.03, hysteresis 0.015) so the faint mesh counts, solved (maze: linear f, m = 1, every tube starting equal, 400 iterations; Tokyo: sigmoid gamma 1.15, I_0 0.20, hub weight 7, 3000 iterations for the first solve) and rasterized into two half-res channels: `solver` (smooth falloff, blended into the vein strength G with `solverWeight` 0.7 when `guideSource` is 2) and `solverKeep` (each tube's value flat across its width, a small floor on visible tissue outside the solver network, 0 where nothing was seen), which drives `solverKill` (extra death on weak tubes, behind the front, off food, only on agar colonized before the readback). What shaped it, all measured on the harness scenarios:
1. **Warm start.** Restarting the solver from equal tubes on its own pruned output ratchets the network toward a tree (Tokyo TL fell from 2.0 to 1.0 over 10000 steps). After the first solve each re-extracted tube starts from the conductivity the previous solve left along its path (a linear CPU raster, 3 cells wide, ends near junctions skipped) and runs a few iterations (maze 300, Tokyo 10). New tubes start at 0 in Tokyo (regrowth dies; 2% kept them and pushed TL to 2.06 to 2.75) and at 5% in the maze. A town whose tubes all start at 0 although the extraction still reaches it gets its shortest path to the held network back at 10% (`warmRescue`), so a town cannot be lost for good by one bad extraction.
2. **The first solve waits for a full mesh.** Starting Tokyo when the 36 towns were first reached (about step 1500) gave sparser networks (TL 1.36 to 1.56, FT 0.68 to 0.85, 1 of 5 seeds passing); starting at step 2200 gave TL 1.59 to 1.93, FT 0.80 to 0.88. Waiting for all 36 with no deadline let one seed never start (TL 4.31), hence the step 3000 deadline.
3. **Weak live tubes need some guidance.** A spoke to an outlying town carries flow only when that town is picked, so its conductivity is a few percent of the trunk's and the agents let it fade below the visible threshold. Tokyo rasterizes every live tube at least at 0.4 (`liveFloor`) with exponent 0.3; `solverLo` 0.06.
4. **Tube tension in the maze.** Tubes re-extracted from the skeleton keep their meanders (path 1.04 to 1.10x of optimal). Before rasterizing, maze solver tubes are string-pulled inside free agar (`taut.ts`, at most 1.15 mm from the old line per consolidation, 3 readback cells from walls), which makes the visible tube taut like the paper's routes. Not used for Tokyo (only tried there together with the 2% start for new tubes; untested alone).
5. **Light.** The Tokyo water mask is light 1 with `lightDeath` 0.3 and `wLight` 15. The defaults (0.05 and 8) let the early front grow well out over the Pacific (about 1% of the network over water, up to 1.7% late). `wLight` 30 was lowered to 15 after a seed never reached Tateyama at the tip of the Boso peninsula; one later seed at 15 still lost Tateyama, which the rescue rule in item 1 addresses.
6. **Food bridges, shores and water crossings (amended 2026-11-20).** The remaining D3 failures were a town off the visible network (Ito, at the end of a long spoke along the Sagami Bay shore), MD below 0.81 from a tube across the Uraga channel, and TL above 2.05. In Tero's model a tube that is a food's only connection carries the whole current whenever that food is a source or sink, so it is never pruned: live solver tubes that are bridges to a reached food get full guidance (`bridgeFloor` 1) and are never thinned (solverKeep 1). That alone left Ito broken in 4 of 25 seeds: the extraction draws the spoke on the shoreline, and the agents guided onto it strayed into the light and died (density 0 along the spoke in every failing seed). Solver tubes are now drawn at least 2 readback cells inland (`shoreClear` 2, at most 1 cell per consolidation), and tubes running more than 2 cells over open water are left out of the solve (`litRunMax` 2), as Tero's model runs on the land only. With the spokes held, TL ran high (5 of 35 seeds above 2.05), so the warm solver runs 20 iterations per consolidation instead of 10. Measured (5 seeds per batch), final settings: 3/5, 5/5, 3/5, 5/5, 4/5, 5/5 in tuning and 4/5, 5/5 at the gate (34 of 40, 6 of 8 batches at 4/5 or better); no Ito loss and no water over 0% in 40 seeds. Failures: FT 0.71 and 0.73 (TL 1.44, 1.67), Katsuura or Tateyama never reached before the step 3000 deadline (2 seeds; the front never got to the Boso tip, not a consolidation problem), and Takasaki or Kiryu off the visible network although the solver held a strong tube to them (2 seeds, not diagnosed). Before these changes: 11 of 15. D3 is better but still not certain to give 4 of 5 in every batch. `liveFloor` 0.3 and 0.35 were tried with these changes (12 of 15 and 9 of 15) and not kept; noise between batches is about one seed.
D2 and D3 always measure the network extracted from the visible thickness (threshold 0.10, where the gel shader starts drawing, `covLo`), never the solver graph.
