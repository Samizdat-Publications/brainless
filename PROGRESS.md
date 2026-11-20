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

## Log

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
