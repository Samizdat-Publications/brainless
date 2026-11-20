# BRAINLESS: Progress

Source of truth for where the build stands. Newest entry at the top. Each milestone ends with a CHECKPOINT in the format from `handoff/STUDIO_PIPELINE.md` section 8.

## Current state
- **Milestone:** M0 Setup and spike (not started)
- **Next thread:** Opus 5.5 high, M0 to M3 (prompt in `START_HERE.md` section 4)
- **Cash spend to date:** $0 (ceilings: M2 $40, M4 $30, M5 $15, M8 $25; targets about half)
- **Prepaid credits used:** Meshy 0, ElevenLabs 0
- **Fable calls this milestone:** 0 of 3

## Standing approvals from Stewart (2026-11-19)
- The build thread may read `C:\Users\stewa\ClaudeProjects\Noclip\.env` once and copy only the Gemini, Meshy, ElevenLabs and Sketchfab keys into this repo's `.env` (gitignored, never printed).
- Create the private repo `Samizdat-Publications/brainless` and push commits and milestone tags. Making it public is a separate ask.
- Spend: be sparing with new cash (mainly Gemini) while going for quality; under budget is a win. Meshy and ElevenLabs have plenty of prepaid credits, use them freely where they help quality.
- Stewart can download assets from Sketchfab or other sites on request.
- Visuals are very important, especially the slime. Fable 5.2 may be used for the slime look, always as a subagent.
- Still ask before: any public deploy, making the repo public, deleting anything outside the repo.

## Fable call log
| Date | Milestone | Problem | Brief summary | Outcome |
|---|---|---|---|---|
| 2026-11-20 | M2 | S2 critic stuck at 3.75: the fan read as gold foam (isotropic perforated sheet), after two Opus passes (render-side film and lace; sim front pressure and crowding death) | Recipe for a fan of radiating veins converging into trunks within GPU, flicker and detector constraints | Prototyped flow accumulation over colonized arrival times into the guidance channel plus agent coupling; D1, D9, D11 5 of 5 in its scratch copy. Patch and images in `docs/evidence/m2/`; ported by an Opus builder |

## Log

### 2026-11-20: CHECKPOINT M1: Living core
```
CHECKPOINT M1: Living core
Done:
- Core (frozen as simcore 1.0.0, src/core/CORE_API.md): fields packed into f32/u32 arenas (16 storage buffers per shader on this GPU), diffusion with barriers and deposits, box filter, downsampled readbacks, painters (circle, capsule, polygon, image), agent SoA buffers with a GPU free list for births and deaths, lanes (multi-dish layout), harness update() and meta() hooks.
- Organism (src/sim/physarum): Jones sensing (trail, log-scaled chemo, repel, light, slime, guidance), soft Jones-style exclusion (cellCap), front behavior (finer sensing and division at the advancing edge), growth and death on the density field, mass budget from eating with connectivity-biased starvation (thin tubes and dead ends die first), oscillator, sclerotium state machine with water revival, scalpel, colony labeling with split and merge (pure TS, 18 tests).
- Detectors, 5 seeds each, default parameters: D1 network formed 4/5 (connects 4 oats by tubes at 500 to 700 steps; reviewer rerun 5/5), D9 sclerotium cycle 5/5, D11 split and fuse 5/5.
- Debug page (debug.html, dev only): Tweakpane panel generated from the parameter table, field views, mouse tools (food, light, salt, water, scalpel), GPU timings.
- Perf: agent pass 0.075 ms at 49k alive, 0.50 ms at 539k alive (1M capacity).
- Independent review (Sonnet verifier): all six criteria PASS, no blockers.
- Checks: tsc, eslint, vitest 152/152, lint:text ok.
Shots: docs/evidence/m1/m1-tune-2-network.png, docs/evidence/m1/m1-tune-4-retract.png
Next: M2 The Look: (1) Gemini style frames SF1 to SF8 with critic grading and a pick per scene; (2) ART_BIBLE.md; (3) thickness pipeline (EMA, blur, mips of coverage, front-ness from the colonized field) and the gel shader. Use a fresh session.
Questions for Stewart: none.
Spend: $0 cash; Meshy 0, ElevenLabs 0 credits.
Fable calls: 0.
Follow-ups for later milestones: D1 should also require persistence (final sample) and a thinness cap (M3, with network extraction); the leading edge reads as radial pseudopods more than one broad fan sheet (M2 look pass); sim-time calibration to real growth speed (M3, secondsPerStep); retraction mostly shows as pruning, not mass loss; D11 blend check is partly self-confirming (covered by tracker unit tests).
```

### 2026-11-20: Design picks and quota
- Stewart adopted Beat the Mold, the toy box, and the dye tracer with stress testing (D-018), placed in M4, M5 and M6.
- Stewart set a cap: stay under 60% of the weekly Claude quota.

### 2026-11-19: M3 papers received
- Stewart supplied the Tero 2010 supplement, Nakagaki 2000 (maze), Nakagaki and Guy 2008 (review), Becker et al. 2018 and Hsu and Schaposnik 2021. All in `docs/papers/` (gitignored).
- SCIENCE_NOTES now has: FT definition confirmed by the supplement; the supplement's gamma and I_0 sweeps as solver regression targets; rail-matching default gamma 1.15, I_0 0.20; full maze setup, route lengths and the 19-trial result table; maze uses linear f (m = 1), Tokyo uses the sigmoid; forward-Euler step is proven sound.
- Found: the D2 rule (within 1.15x of optimal) passes every route in Nakagaki's maze; Stewart approved 1.05x the same day (D-016); QA.md and DESIGN.md updated.

### 2026-11-19: Tero 2010 paper received
- Stewart supplied the Tero et al. 2010 *Science* main paper. Saved to `docs/papers/` (gitignored, personal-use copy).
- Started `docs/SCIENCE_NOTES.md` with the Tokyo setup, metric definitions, reported values, the solver equations and parameters, and draft D3 bands. FT is derived as 1 minus the fraction of single-link failures that disconnect (consistent with the paper's numbers); exact formulas wait on the supplement.
- Still wanted: the paper's Supporting Online Material and Nakagaki et al. 2000.

### 2026-11-19: Thread 1, planning (Opus 5.5)
- Read the full handoff package; surveyed reusable tooling in Stewart's other projects; verified the WebGPU architecture against three.js r187 source and Chrome WebGPU notes.
- Wrote `PLAN.md`, `DECISIONS.md`, `ASSET_LEDGER.md` and this file. Initialized git.
- Found that the machine is an RTX 5070 Ti Laptop GPU plus Intel Arc 140T iGPU on a 2560x1600 240 Hz display (DECISIONS D-001).
