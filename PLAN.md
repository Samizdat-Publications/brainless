# BRAINLESS: PLAN

## Context
Stewart handed over a complete design package (`handoff/`) for BRAINLESS, a scientifically faithful, gorgeous slime mold lab game for the web. This plan was written in thread 1 (2026-11-19) so build threads can run autonomously. It was informed by the handoff, a survey of reusable tooling in Stewart's other projects, and a source-checked review of the WebGPU architecture (three.js r187, Chrome WebGPU notes).

Already decided by Stewart on 2026-11-19: the build thread may read the Noclip `.env` and copy only the Gemini, Meshy, ElevenLabs and Sketchfab keys; create a private repo `Samizdat-Publications/brainless` and push milestone tags; cash spend stays lean (see below) while prepaid Meshy and ElevenLabs credits can be used freely. Fable is used only as a subagent, for problems that need it, and the slime visuals are one of them.

### Spend discipline (applies to every milestone)
Stewart's guidance (2026-11-19): be sparing with new money while going for quality. Meshy and ElevenLabs already hold plenty of prepaid credits, so use them freely where they improve quality; new cash spend (mainly Gemini) stays lean.
- **Visual quality comes first, above all for the slime.** Never trade the look of the gel for savings.
- Free sources first for generic props: procedural or Blender-built (dish, agar, condensation, maze walls, fruiting bodies, bitter strip), then Sketchfab or similar asset sites (Stewart can download anything we name, or the token fetches CC0/CC-BY), always rematerialed in Blender to the art bible.
- Meshy (prepaid credits): fine for hero props and food items wherever it beats a free model; retries are acceptable.
- ElevenLabs (prepaid credits): generous takes for voice, music, ambience and SFX; still script and critic-check VO first so takes are spent on performance, not on fixing text.
- Gemini (new cash): Flash image tier for drafts, the premium model only for chosen finals; critic runs batched with `--max-usd`; Claude vision only on flagged and sign-off shots.
- Cash ceilings (Gemini and any other non-prepaid service): M2 $40, M4 $30, M5 $15, M8 $25; targets about half. Under budget counts as a win. Checkpoints report cash spend plus Meshy and ElevenLabs credits used.
- If an asset is hard to source, ask Stewart to grab it (Sketchfab, other asset stores). Mixamo is available for rigged characters but BRAINLESS has none (no humans on screen).

---

## 1. The game in 10 lines
1. You keep a living *Physarum polycephalum* in a petri dish on a night-time university lab bench.
2. It is simulated on the GPU (Jones agent model, millions of agents) and rendered like nature-documentary macro photography.
3. A 9-level campaign recreates real published experiments (maze, Tokyo rail, memory, diet, habituation, anticipation, speed vs accuracy).
4. Each results screen plots your run next to the paper's actual finding, with a plain-English card and the PI's voice memo.
5. Map Lab turns any region on Earth into a dish (cities are oats, water and mountains are light) and scores the mold against real roads and rail.
6. The Blob is your persistent pet mold: named, never dies, goes dormant if neglected, and shows a time-lapse of what it did while you were away.
7. Sandbox unlocks every tool and parameter.
8. Sharing: MP4/GIF time-lapses, 4K poster plates, and printable STL reliefs.
9. No humans on screen; the UI is a lab notebook; numbers appear only on figures and notes.
10. Pillars: real science reproduced, gorgeous by default, your blob, shareable.

## 2. Architecture

### 2.1 Stack (pinned)
- TypeScript (strict) + Vite, vitest, Playwright driving installed Chrome (`channel: 'chrome'`; never run `playwright install`, the bundled Chromium fails on this PC).
- three.js **0.187.x pinned exactly** (no caret): `WebGPURenderer`, TSL node materials, `RenderPipeline` (renamed from `PostProcessing` in r183), `DepthOfFieldNode`, `BloomNode`, `Lut3DNode`, `FilmNode`, `ChromaticAberrationNode`, AgX tone mapping, optional `TRAANode`.
- Raw WGSL compute for the simulation, on the same `GPUDevice`.
- UI: Preact + signals as a DOM overlay. Results figures as SVG.
- Workers: analysis and consolidation solver (CPU, TypeScript), GIF encoder. Libraries: `delaunator` (proximity graphs), `fflate` (saves), Mediabunny (MP4), `gifenc` (GIF), Tweakpane (dev-only debug panel).

### 2.2 The M0 spike question and how it gets decided
**Proposal under test (expected to win):** `src/core/gpu` creates the `GPUDevice` itself (mirroring every adapter feature three would request: `float32-filterable`, `timestamp-query`, `shader-f16`, `subgroups`, `core-features-and-limits`, plus raised storage/buffer limits) and hands it to three with `new WebGPURenderer({ device })`. The sim writes a stable render-facing `rgba16float` thickness texture (with core-built mips); `src/render` wraps it with three's public `THREE.ExternalTexture(gpuTexture)` (`HalfFloatType`). One queue: `queue.submit(sim)` then `renderPipeline.render()` each frame gives correct ordering. Core registers errors with `addEventListener('uncapturederror')` (three overwrites `onuncapturederror`) and asserts `backend.isWebGPUBackend` (three can silently fall back to WebGL).

**Spike build (about 2 days of agent work):** (1) `core/gpu`: adapter check, features, limits, timestamp pool, readback ring. (2) Kernels: SoA agent step with 3 sensor reads and `atomicAdd` u32 fixed-point deposit; tiled resolve + 3x3 diffuse + decay; thickness texture plus mips. (3) Bench page: 1M / 2M / 4M agents, even vs clustered start, after 3000 warm-up steps. (4) three integration: placeholder glTF, transmission glass dish, gel plane sampling the ExternalTexture, RenderPipeline with DOF, bloom, AgX. (5) Same sim with a raw-WGSL gel pass and no three, for comparison. (6) Playwright run writing benchmark JSON and flicker numbers.

**Keep shared-device three.js only if all pass** (else pure raw WebGPU, recorded in DECISIONS and never reopened):
- No validation errors or device loss in a 10-minute soak with resizes and 3 quality-tier swaps.
- A frame-ID pattern written by compute appears in the same frame's canvas readback (no one-frame lag).
- Sampling the ExternalTexture at an explicit mip returns core's mip data.
- 1M agents + full scene at 1440p: p95 GPU frame time 16.6 ms or less, render + post 6 ms or less, CPU inside `render()` 3 ms or less (measured with GPU timestamps, not rAF, because the display runs at 240 Hz).
- Sim kernels within 5% of their raw-only speed.

Also decided in M0 with evidence: **free-moving agents with density-field growth/shrink** (default) vs Jones's faithful one-agent-per-cell grid. At 2M agents on a 2048 squared grid, one-per-cell is about 48% occupancy and jams movement, so free-moving agents with a separable box-filtered density field for the growth and shrink rules is the expected choice.

### 2.3 The `src/core` boundary (vendored later into SUPERORGANISM and ACCESSION)
Core contains only generic, three-free, slime-free code. Both sibling handoffs say they will copy BRAINLESS's `src/core` and record the commit hash, so core's API gets frozen and documented (`src/core/CORE_API.md`, `src/core/VERSION`, changelog) at the `m1` tag.

| Core module | Responsibility |
|---|---|
| `core/gpu` | Device creation, feature/limit negotiation, adapter assertions, error capture, device-lost hooks, timestamp profiler, readback ring, WGSL module loader with `#include` |
| `core/fields` | 2D scalar/vector fields as storage buffers, ping-pong, diffuse/decay kernels, mip builder, render-facing texture export (plain `GPUTexture`) |
| `core/agents` | SoA agent buffers, alloc/free via atomic counters and compaction, per-agent PCG RNG |
| `core/lanes` | Tiled multi-dish batching: N independent mini-dishes in one field atlas, each with its own params, RNG and colony state |
| `core/time` | Fixed-step sim clock, speed multiplier, frame-budgeted step scheduling, achieved-speed reporting, refresh-rate independent |
| `core/input` | Pointer/keyboard abstraction, rebinding table |
| `core/save` | IndexedDB store, fflate compression, file export/import, periodic GPU-state snapshots |
| `core/recorder` | Frame capture, WebCodecs MP4 via Mediabunny, GIF worker |
| `core/harness` | `?harness=` URL mode, scenario loader, seed control, result writer (`window.__HARNESS_RESULT__`) |
| `core/detectors` | Detector registry over downsampled readbacks (1 Hz max); same code feeds QA and the in-game discovery journal |

Everything game-specific lives outside core: `sim/physarum`, `sim/env`, `analysis`, `render` (including the three bridge), `ui`, `audio`, `modes`, `data`. Enforced by an ESLint import rule: nothing in `core/` may import from outside `core/` or from `three`.

### 2.4 Key design notes
- **Frame loop:** sim advances by real elapsed time times speed, capped by a per-frame sim budget (8 ms); estimated ceilings of about 8 steps/frame at 2M agents and 16 at 1M, tuned from measured timestamps. The clock always shows achieved speed.
- **Sim-time calibration:** a per-level table of agent steps per simulated hour, chosen so each experiment run lands in 3 to 8 real minutes at its default speed (Tokyo about 26 sim hours, Maze about 8). Recorded in DECISIONS.
- **Fields:** storage buffers (u32 fixed point where atomics are needed), write-only `rgba16float` export textures; read-write tier-2 textures used only as an optional fast path.
- **Consolidation:** Tero's current-reinforcement solver runs on the extracted tube graph in a worker (sparse Laplacian, conjugate gradient), deterministic and unit-tested; its conductivity feeds back as a guidance field agents sense plus higher death probability on weak tubes. Detectors D2/D3 always measure the network the player sees (extracted from thickness), not the solver's graph.
- **Anti-shimmer recipe:** temporal EMA on thickness (about 100 ms real time, independent of steps per frame) plus 1-texel blur; mip coverage and transmission after the nonlinearity, not raw thickness; bicubic sampling; fwidth-based analytic edge AA with a 1-pixel minimum tube width that fades opacity instead of vanishing; front detail fades with pixel footprint; roughness raised from `fwidth(N)`; TRAA only if the metric says it helps.
- **Numeric flicker metric (the shimmer gate, critic is secondary):** (a) pan test with frozen sim, ortho camera, integer-pixel pans, measuring registered frame-to-frame L* difference (mean, p99, fraction above 2); (b) zoom test against a 16-frame jittered reference; (c) static camera with the sim running to catch field "boiling". Thresholds calibrated in M2 between the reference floor and a plain bilinear ceiling.
- **Watchdog and device loss:** long GPU work (catch-up, sweeps) is split into small submits awaited with `onSubmittedWorkDone` to stay under the Windows 2-second TDR. The Blob's GPU state is snapshotted to IndexedDB periodically and on `visibilitychange`; core's device-lost handler and three's `onDeviceLost` are coordinated so a lost device never loses the Blob.
- **QA batching:** statistical detectors (D4 10 trials per condition, D8 20 trials per condition) run as tiled lanes in one GPU run, so a 40-trial detector is one page load, not 40.

### 2.5 Reuse from Stewart's other projects (copy and adapt, do not import)
| Need | Source | Adapt |
|---|---|---|
| Asset generation clients + spend ledger with cap, dry run then `--yes` | `Disclosure Day\tools\assets\src\` (`clients\gemini.ts`, `clients\elevenlabs.ts`, `budget.ts`, `prices.ts`) | Becomes `tools/gen/`; writes `assets/ledger.json` and mirrors rows into `ASSET_LEDGER.md` |
| Meshy image-to-3D with remesh, Sketchfab fetch | `ClaudeProjects\Noclip\pipeline\meshes\build_entity_meshy.py`, `sketchfab_fetch.py`; retexture in `ClaudeProjects\seked\scripts\meshy.py` | Port endpoints to TS clients in `tools/gen/` |
| ElevenLabs voice design, TTS, SFX, music | `ClaudeProjects\13fSimV2\tools\voice\pilot_save.py`, `render_v2.py`, `tools\sfx\generate.py`; `ClaudeProjects\Opu5.5 Game Prompt\woolgather\tools\gen-music.mjs` | Port to TS clients |
| Gemini critic returning JSON scores | `ClaudeProjects\13fSimV2\tools\critic\gemini.py` (JSON) and `Disclosure Day\tools\critic\gemini-stills.mjs` (Node, spend cap) | Node critic with the section 6.3 rubric (a) to (h), model name in config (newest Flash on the key) |
| Playwright Chrome launchers incl. Intel iGPU low-power mode | `Golden Record\tools\harness\browser.mjs` (`launchChrome`, `launchChromeLowPower`); software-adapter regex in `Hearthfall\tools\harness\doctor.mjs` | Plus assert NVIDIA adapter for High-tier runs |
| Em/en dash lint + key-leak guard + git hooks | `keeper\tools\guards\` and `keeper\tools\hooks\` (pre-commit, commit-msg) | Becomes `npm run lint:text` + hooks |
| three WebGPU pitfalls | `ClaudeProjects\Noclip\spike\threejs\` | Call `renderer._nodes.nodeFrame.update()` before each frame when rendering several frames in one task (shot capture) |
| Static Workers deploy with Cloudflare Access preview | `keeper\deploy\wrangler.jsonc`, `keeper\tools\deploy\preview.mjs` | M9 only, after Stewart says go |

## 3. Milestone task breakdown and model routing

Routing key (STUDIO_PIPELINE section 7): **Orch** = the orchestrating thread itself (design calls, judging, integration). **OH** = `builder` agent, Opus 5.5 high (sim or shader problems handed off by a medium thread). **OM** = `builder` agent, Opus 5.5 medium (features). **SM/SL** = `grunt` agent, Sonnet 5.5 medium/low (mechanical). **SC** = `scout` agent, Sonnet (lookups, paper checks). **V** = `verifier` agent, Opus medium, independent review before every checkpoint. **F** = `fable-advisor`, Fable 5.2 high, only where listed, only after two failed Opus attempts, max 3 per milestone, each logged in PROGRESS.md. The Fable-powered `modeler` agent is not used.

### M0 Setup and spike (thread: Opus high, $0)
1. SL: git init (done in thread 1), Vite + TS strict, ESLint (core import boundary rule), vitest, folder skeleton, `lint:text` and hooks from keeper. Private repo via `gh` and first push.
2. Orch: copy the 4 approved keys from the Noclip `.env` into `.env`; write `.env.example` (names only).
3. OM: Playwright launcher (NVIDIA assertion, software-adapter fail, `GPUAdapterInfo` logged), `qa:sim` runner (scenarios x seeds, collects `__HARNESS_RESULT__` to `qa/results/`).
4. Orch: the spike (section 2.2) and DECISIONS entry for render/compute architecture and agent model.
5. OM: harness skeleton in core (scenario loader, fixed-step runner, readback scheduler, detector registry, result writer) with a dummy scenario end to end.
6. SM: `tools/gen` and `tools/critic` skeletons ported from the sources in 2.5 (no paid calls yet).
- Exit: 1M agents at 60 fps, architecture in DECISIONS, `qa:sim` dummy passes. V review, CHECKPOINT, tag `m0`.

### M1 Living core (thread: Opus high, $0)
1. Orch: frame loop, sim-time calibration, speed control with achieved-speed reporting.
2. Orch/OH: Jones model at scale: sensing (trail, chemo, repel, light, slime, guidance weights), per-strain params, growth/shrink on density field, mass-budget cap, agent compaction.
3. OM: env fields: food (P, C, remaining), chemo diffusion, repel decay, light mask painting, barriers, low-res temp/humidity.
4. OM: food consumption, mass budget, starvation shrink.
5. OM: oscillator (global phase plus traveling spatial wave, modulates speed).
6. OM: sclerotium state machine and water revival.
7. OH: colony labeling (connected components on downsampled occupancy), per-colony state buffer, scalpel cut and contact merge.
8. OM: lanes (tiled multi-dish) in core.
9. SM: Tweakpane debug panel (dev builds only) exposing every parameter; debug field views.
10. OM: detectors D1 (flood-fill connectivity between food nodes on thresholded thickness), D9, D11 with scenarios and 5-seed runs.
11. Orch: freeze core API (`CORE_API.md`, `VERSION`).
- Fable: only atomic deposit vs scatter/gather performance, if under target after 2 attempts.
- Exit: D1, D9, D11 at 4 of 5 seeds; debug panel complete; agent-step timing reported. Tag `m1`.

### M2 The Look (thread: Opus high, $40)
1. SM + Orch: Gemini style frames SF1 to SF8 (6 to 10 drafts each), critic grades, Orch picks 1 per scene with a written rationale.
2. Orch: `ART_BIBLE.md` (palette hex, key/fill/rim, materials, grain, Literata or Source Serif 4 plus IBM Plex Mono self-hosted, camera rules, forbidden list, style preamble).
3. OH: thickness pipeline (EMA, blur, mips of coverage/transmission, front-ness from time since colonized).
4. Orch/OH: the gel shader (height and normals, wrap diffuse, Beer-Lambert, Fresnel, wet specular, front mesh detail, slime film, crust variant, light-box glow, analytic AA).
5. OM: agar detail maps (Gemini, normals via Blender), dish transmission glass, lid condensation maps (Blender particle script, 3 densities) with humidity fog.
6. SM + OM: food assets: oat flakes (12), salt crystals (6), tablets (5) as normal-mapped cards or Meshy meshes.
7. OM: Macro view (spring camera, tilt-shift DOF, edge CA) and Light box toggle with an eased transition.
8. OM: post: AgX plus LUT grade, bloom (light box), grain, vignette, 16-bit targets with dithering.
9. OM: Bench gray-box with final camera and lighting (Blender script to glTF), then the final bench: environment, about 6 camera-visible props (Sketchfab or Meshy, whichever looks better), Blender rematerial, baked lightmaps, about 150k tris.
10. OM: `qa:shots` (S1 to S3 plus pan/zoom/static sequences), flicker metric, Gemini critic run, `qa:perf` skeleton.
- Fable: the gel shader and slime look (S2 and S3) if two focused Opus passes do not reach critic 4 or Stewart's eye; brief it with the style frames, current shots and shader source.
- Exit: critic 4 or more on S1, S2, S3; flicker metric within 1.5x of reference; 60 fps High. Sign-off S2, S3. Tag `m2`.

### M3 Networks and science (thread: Opus high, $0)
1. SC: verify Tero et al. 2010 (plus supplement) and Nakagaki et al. 2000: exact metric formulas, node positions, reported values, setup; write `docs/SCIENCE_NOTES.md`.
2. OM: analysis worker: 512 squared readback, threshold, Zhang-Suen thinning, skeleton to graph, spur pruning, food snapping; vitest on synthetic graphs.
3. OM: metrics (cost vs MST, transport efficiency, fault tolerance per Tero), proximity graphs (MST, Gabriel, RNG, Delaunay), similarity score; vitest.
4. Orch/OH: Tero consolidation solver and its feedback into the sim.
5. OM: maze format and editor data, maze scenario after Nakagaki's geometry, D2.
6. SM + Orch: Tokyo data: 36 node positions (approximate, from the paper figure and real town coordinates), sea and mountain light mask, JR rail graph from OSM via Overpass (ODbL credit), D3 bands.
7. OM: network overlay rendering and a results panel stub (S4).
- Fable: consolidation solver and Tokyo metric definitions if D2/D3 fail after 2 attempts.
- Exit: D2, D3 at 4 of 5; metrics tests green. Sign-off S4, S5. Tag `m3`.

### M4 Campaign 1 to 4 (thread: Opus medium, $30)
1. OM: app shell and mode router, Preact notebook UI kit (Gemini paper textures, 9-slice), fonts, main menu (S9).
2. OM: level framework (level JSON: setup, tools, scripted events, success detectors, medal thresholds); brief, setup, run, results flow; progress save.
3. OM: tool tray of physical objects (icons rendered from the Meshy/Blender props) with tweezers, pipette, light projector painting, maze editor.
4. OM: lab clock and speed control.
5. OM: results figure as an SVG journal plate with a bounding-box overlap check; science cards with Gemini ink illustrations; medals.
6. SM + OM: minimal map data pipeline for level 4 (UK, USA, Germany, Italy, Spain: GeoNames cities, Natural Earth land and roads, projection to the dish).
7. Orch writes `docs/VO_SCRIPT.md` (levels 1 to 4 briefs and reactions), critic checks accuracy and charm; SM: ElevenLabs Voice Design (3 candidates, Orch picks), 16 TTS lines, FFmpeg recorder EQ and loudnorm; main theme via Eleven Music.
8. OM: audio core (buses, VO player with ducking, SFX hooks).
9. OM: levels 1 to 4 playable, each with an automated playthrough scenario.
10. OM: **Beat the Mold** (D-018): pen tool to draw edges between food nodes on the Tokyo map, scoring the player's graph with the M3 metrics next to the mold's, results plate side by side, personal bests.
- Exit: levels 1 to 4 start to finish with medals; Beat the Mold playable on Tokyo; critic 4 or more on S9, S10. Tag `m4`.

### M5 Campaign 5 to 9 (thread: Opus high for behaviors, $15)
1. OH: external memory (slime residue on retraction, negative sensing weight), D4 in lanes (10 trials x 2 conditions).
2. OH: nutrient balancing (P and C intake tracking, attractiveness scaling), D5.
3. OH: habituation state `h`, exposure sessions, fusion blend, D6 across 3 or more days.
4. OH: anticipation oscillator entrainment and decay, D7.
5. OH: speed vs accuracy under light stress, D8 in lanes (20 trials x 2).
6. OM: sporulation event with Blender procedural fruiting bodies (3 variants), D10 (20 non-trigger runs).
7. OM: levels 5 to 9 content, tools (food tablets, salt, bitter bridge, environment controller, scalpel and fuse, strain selector), strains with field notes, notebook discovery pages.
8. SM: remaining VO (5 briefs, 15 reactions).
- Fable: anticipation tuning or habituation dynamics if D7/D6 fail after 2 attempts.
9. OH: **dye tracer** (D-018): a half-resolution `dye` field advected along the solver's flow field and the shuttle-streaming phase; **live stress test**: cut, salt and light attacks with a live fault-tolerance readout from the analysis worker.
10. OM: **toy box** objects (D-018): laser pointer with colored filters (light action-spectrum weight), copper coin, glass beads, sugar cube, ice cube, toy bricks, tilt and tap, each as painters plus small behaviors, all in Sandbox.
- Exit: D4 to D8 and D10 pass; all 9 levels playable; dye tracer and toy box work in Sandbox. Sign-off S8 plus a level-7 shot. Tag `m5`.

### M6 Map Lab (thread: Opus medium, $0)
1. SM + OM: full data pipeline in `tools/data/`: shipped global coarse dataset (GeoNames cities15000, Natural Earth 10m land, roads and rail, coarse DEM from public terrain tiles), lazy-loaded only in Map Lab; curated high-res regions (Tokyo area, UK, USA lower 48, Germany, Italy, Spain, Japan, Ohio, Pennsylvania, plus 2 or 3 surprises) with OSM motorway, trunk and main rail.
2. OM: region picker (any window on Earth), cities to oats by population, slope and elevation to light mask, water lit.
3. OM: real network overlays, similarity scoring, per-region personal bests.
4. OM: daily challenge seeded by UTC date.
5. OM: poster export (offscreen 4K or larger, plate layout).
6. OM: STL export plus a manifold validation script; D12.
7. OM: stencils and uploaded images as light or food masks (D-018), reusing the region projection; Beat the Mold on any Map Lab region.
- Exit: D12 passes; STL validates manifold. Sign-off S11 plus a poster PNG. Tag `m6`.

### M7 The Blob (thread: Opus medium, $0)
1. OM: persistence (IndexedDB, fflate fields, colony state, event history, `.blob` export/import, periodic snapshots).
2. OM: naming, Blob mode UI, feeding, dormancy and revival.
3. OH: offline catch-up on a downscaled sim (lower field resolution and agent count, bigger step), chunked submits, upsampled back into the full sim; 7 sim days in 60 s or less on High.
4. OM: "while you were away" time-lapse playback.
5. OM: MP4 (WebCodecs plus Mediabunny) and GIF export.
6. OM: microscope view (tube cross-section, instanced streaming particles reversing with the oscillator).
- Exit: kill-and-reload restores state; catch-up 60 s or less; MP4 validated with ffprobe and plays in Windows. Sign-off S6, S12. Tag `m7`.

### M8 Polish (thread: Opus medium, $25)
1. SM + Orch: ambience stems, SFX (3 to 5 variants each), remaining music via ElevenLabs; FFmpeg loudnorm; ledger.
2. OM: organism sonification (granular gel density, oscillator swell, retraction rustle).
3. OM: settings (quality tier with 3-second auto benchmark, resolution scale, audio buses, reduce motion, colorblind-safe overlays, key rebinding, frame cap).
4. OM: loading screen with real progress; styled "WebGPU not available" page.
5. OM: no-jank checklist pass with evidence per item; 1080p and 4K UI scaling; tab-away resume.
6. OM: perf pass (`qa:perf`) on NVIDIA High, plus an Intel Arc iGPU run as the Medium-tier laptop check.
7. V: all shots S1 to S12 at critic 4 or more.
- Tag `m8`.

### M9 Ship (thread: Opus or Sonnet medium, $0)
1. SM: README for non-programmers, `project-showcase` skill for landing page and status.
2. OM: 30-second in-engine trailer capture and FFmpeg encode.
3. SM: Workers static deploy config with Cloudflare Access preview. Ask Stewart before any public deploy.
4. V: fresh clone, `npm i`, `npm run dev` works. Tag `m9`.

## 4. Risk register (top 8)
| # | Risk | Mitigation |
|---|---|---|
| R1 | **Thin-tube shimmer** (spatial aliasing under zoom and pan, plus temporal "boiling" from moving agents) | Anti-shimmer recipe in 2.4; numeric flicker metric gates every milestone from M2; pan, zoom and static sequences in `qa:shots`; tubes never thinner than 1 pixel, fade instead |
| R2 | **Consolidation solver** fails D2/D3 accuracy, or fights the agent visuals | Solver is pure, deterministic TS with unit tests on known graphs; tuning runs in lanes (16 trials per run); detectors judge the visible network; Fable allowed after 2 Opus attempts |
| R3 | **Tokyo data digitizing** and paper values are approximate or paywalled | Real coordinates of the identifiable towns, digitized positions for the rest, marked approximate; JR graph from OSM; bands in SCIENCE_NOTES; Stewart may supply the PDF and supplement |
| R4 | **three.js WebGPU integration** brittleness (internals change per release, silent WebGL fallback, node frame counter only advances on rAF) | Pin 0.187.x exactly; only the public `ExternalTexture` bridge in one file with a smoke test; assert WebGPU backend; `nodeFrame.update()` for multi-frame capture; no three upgrades mid-milestone |
| R5 | **Laptop hardware realities**: RTX 5070 Ti Laptop plus Intel Arc iGPU (Chrome may pick the wrong GPU), 240 Hz display (rAF at 240 Hz, headless fps meaningless), thermal and battery throttling | Assert NVIDIA adapter for High-tier QA; perf from GPU timestamps, not rAF; refresh-independent loop; perf runs on AC power; iGPU used deliberately as the Medium-tier test bed |
| R6 | **Time budget**: 1000x compression and 7-day catch-up in 60 s exceed full-res throughput; long GPU bursts trip the Windows TDR | Achieved-speed clock; per-level step calibration; downscaled catch-up sim; chunked submits awaited between chunks |
| R7 | **Emergent behaviors at scale**: Jones density at millions of agents, and statistical detectors D4 to D8 that are slow or flaky | Free-moving agents with density-field rules (decided in M0 with evidence); lanes batch trials; fixed tick budgets and the 4-of-5 rule; Fable allowed for anticipation and habituation |
| R8 | **GPU device loss** wipes the persistent Blob (all state lives on the GPU) | Periodic and on-blur snapshots to IndexedDB; coordinated core and three device-lost handlers; restore-from-snapshot path covered by the M7 kill-and-reload test |

Also watched: asset consistency and spend (style preamble, draft cheap, critic gate, ledger caps) and core divergence across the three repos (API freeze at `m1`, VERSION file, sibling repos record the commit they copied).

## 5. Changes to the handoff (each becomes a DECISIONS.md entry)
1. **Hardware target corrected**: RTX 5070 Ti Laptop GPU (12 GB) plus Intel Arc 140T iGPU, 2560x1600 at 240 Hz. Consequences in R5; the iGPU gives a free secondary-tier test machine.
2. **Core owns the device; three receives it; bridge via public `ExternalTexture`.** Keeps core three-free for the sibling games.
3. **Free-moving agents with density-field growth/shrink** as the default agent model (final call in M0 with measurements).
4. **Lanes (tiled multi-dish batching)** in core: faster statistical QA and Sandbox's "multiple dishes" for free.
5. **Numeric flicker metric** is the shimmer gate; the LLM critic is secondary.
6. **UI as a Preact DOM overlay** (crisp at 4K, testable by Playwright, accessible); **results figures as SVG** with bounding-box overlap checks, rasterized for posters.
7. **Level 4 needs map data**, so a minimal data pipeline moves into M4; M6 extends it.
8. **Map Lab "any region on Earth"** via a shipped, lazy-loaded global coarse dataset plus curated high-res OSM regions. Reconciles DESIGN ("any region") with TECH ("8 to 12 regions") while keeping no runtime fetching.
9. **Catch-up on a downscaled sim** with chunked submits, and GPU-state snapshots for device-loss recovery.
10. **Asset sourcing**: generic props from Sketchfab or Meshy (prepaid), rematerialed in Blender; tool-tray props are built in M4 with the tool tray.
11. **Thread layout**: a dedicated high thread for M5 instead of switching mid-thread; medium threads hand sim and shader problems to OH subagents.
12. **Fable only through the `fable-advisor` subagent** (Stewart, 2026-11-19), and added to M2's "Fable allowed" list for the slime look, since visuals are the top priority. The Fable-powered `modeler` agent is not used.
13. **`tools/gen` in TypeScript**, built from Disclosure Day's clients and budget ledger, with Meshy, Sketchfab and ElevenLabs endpoints ported from Noclip and 13fSimV2.
14. **Cash ceilings with half as the target** (M2 $40, M4 $30, M5 $15, M8 $25), prepaid Meshy and ElevenLabs credits used freely; stop and ask at more than 25% over a ceiling.

## 6. Questions for Stewart
None blocking. Keys, private repo and spend caps were answered on 2026-11-19. Papers for M3 are in hand (Tero 2010 with its supplement, Nakagaki 2000, plus a review and two theory papers; notes in `docs/SCIENCE_NOTES.md`). The D2 maze rule is now 1.05x of optimal (D-016).

## 7. What the build needs (APIs and tools)
- **Needed:** Gemini (image generation plus the Flash critic), Meshy, ElevenLabs (Voice Design, TTS, SFX, Music), Sketchfab token. All approved to copy from the Noclip `.env`.
- **Later (M9):** Cloudflare (wrangler, as in your other Workers projects), GitHub via `gh`.
- **Installed and used:** Blender 5.1 headless, FFmpeg 9, Node 24, Chrome 157/158.
- **Not needed:** Godot, Unity, Unreal and their connectors (no compute in web exports or no web target, per the locked platform decision), Mixamo (no characters), PixelLab (BRAINLESS is a realistic macro look), OpenAI image or Tripo (backup only).
- **Stewart can help by** downloading named assets from Sketchfab or other asset sites when the token cannot reach them.

## 8. Effort guidance
| Thread | Milestones | Model / effort |
|---|---|---|
| 2 | M0 to M3 (spike, sim core, the look, the science) | Opus 5.5 **high**. Do not drop to medium here; xhigh is not needed. |
| 3 | M4 (campaign 1 to 4, UI, first VO) | Opus 5.5 **medium** |
| 4 | M5 (behavior models and levels 5 to 9) | Opus 5.5 **high** |
| 5 | M6 to M9 (Map Lab, Blob, polish, ship) | Opus 5.5 **medium**; the M7 catch-up task goes to an OH subagent |
Go back up to high early if a checkpoint shows a detector failing twice or a shimmer regression.

## Verification
- Each milestone is verified by its detectors (5 seeds, 4 must pass), `qa:shots` plus critic and the flicker metric, `qa:perf` p95 from GPU timestamps, vitest for analysis code, and an independent `verifier` review before every CHECKPOINT.
