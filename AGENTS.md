# AGENTS.md: BRAINLESS

You are building **BRAINLESS**, a polished, scientifically faithful slime mold lab game for the web, for Stewart Gregerson (repo under his Samizdat-Publications GitHub org). Stewart is a technically hands-on non-programmer. He reads checkpoints, not code.

## Read order (every new session)
1. `handoff/STUDIO_PIPELINE.md` (shared rules: platform, tools, keys, QA, model policy, checkpoints)
2. `handoff/DESIGN.md`
3. `handoff/TECH.md`
4. `handoff/ART_AUDIO.md`
5. `handoff/QA.md`
6. `handoff/MILESTONES.md`
7. `PLAN.md`, `PROGRESS.md` and `DECISIONS.md` (once they exist). **PROGRESS.md is the source of truth for where we are.**

## Working rules
- Work milestone by milestone. Do not start the next milestone's features before the current exit criteria pass.
- Autonomy: keep going between checkpoints. Stop only for the true blockers listed in STUDIO_PIPELINE.md section 8.
- Ask Stewart before reading his Noclip `.env` for keys, before any public deploy, before making the repo public, and before deleting anything outside this repo.
- Environment: Windows, PowerShell. Every shell snippet you show Stewart must start with an explicit `cd` to the right folder so he can paste and run it as-is.
- Blender: `C:\Program Files\Blender Foundation\Blender 5.1\blender.exe`, headless only, scripts in `tools/blender/`.
- Long CPU-bound jobs (renders, harness sweeps) run in the background.
- Subagent model and effort policy: STUDIO_PIPELINE.md section 7 (Stewart has authorized it). Fable 5.2 only for the listed hard problems, at most 3 calls per milestone, each logged.
- Never use em dashes or en dashes in UI text, docs, commits or checkpoints. `npm run lint:text` enforces this.
- Keep `src/core` generic. It will be reused by SUPERORGANISM and ACCESSION.
- Science accuracy: in-game summaries of papers are written fresh in plain English with citations. Unverified numbers are marked approximate and logged in `docs/SCIENCE_NOTES.md`.
- Every generated or downloaded asset goes in `ASSET_LEDGER.md`.
- Making-of: at every milestone checkpoint, add a chapter to `docs/making-of/timeline.json`, rebuild and republish the private progress page (steps in `docs/making-of/README.md`, link https://claude.ai/artifact/JPgL3bQvLR9gC5t44PPyMK).
