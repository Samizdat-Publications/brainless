# Studio Pipeline (shared by BRAINLESS, SUPERORGANISM and ACCESSION)

This file is the same in all three repos. It defines how the art, audio, tools, QA, spend and model usage work. Project-specific docs override it only where they say so.

---

## 1. Platform decision (locked)

| Decision | Choice | Why |
|---|---|---|
| Delivery | Web, hostable at a URL | Stewart's standing rule for personal projects: shareable, one link, showcase-ready for samizdatpublications.com |
| Language / build | TypeScript + Vite | Fast iteration, easy autonomous testing |
| Rendering | three.js `WebGPURenderer` for scenes and post, custom WGSL compute for simulation | WebGPU compute is required for millions of agents and big fields. three.js gives a mature scene graph, glTF loading, PBR, post FX |
| Primary target | Chrome / Edge on Windows, RTX 5070, 1440p, 60 fps on "High" | Stewart's machine |
| Secondary | Any WebGPU browser on a decent laptop via auto quality tiers | Shareability |
| Testing | Playwright driving real (headed) Chrome on the real GPU | Autonomous verification of sims and visuals |

**Engines we are deliberately NOT using for these three games, and why**

| Engine | Verdict | Reason |
|---|---|---|
| Godot 4 | Not used | Its web export has been limited to the Compatibility (WebGL2) renderer, which has no compute shaders. Our sims need compute. Native-only would kill the shareable link. (If a newer Godot release ships WebGPU web export with compute, note it in DECISIONS.md, but do not switch mid-project.) |
| Unity | Not used | WebGPU web builds exist but are heavy, slow to iterate, and hard for an autonomous agent to verify. |
| Unreal | Not used | No web target. Overkill for 2D cross-section sims. |
| Blender | **Used heavily** | Offline: environments, baked lighting, sprite atlases, props, trailer shots. Never at runtime. |

If a spike in M0 proves three.js WebGPU cannot share the device cleanly with our raw WGSL compute, the fallback is raw WebGPU for both sim and render (no three.js). Decide in M0, record in `DECISIONS.md`, and do not reopen it later.

---

## 2. Tool roles

| Tool | Use it for | Do NOT use it for |
|---|---|---|
| **Gemini image model ("Nano Banana", newest available on Stewart's key)** | Style frames, concept art, texture sources, notebook/field-guide illustrations, paper and label textures, UI background art, reference sheets that feed Meshy | Final 3D, anything that must stay consistent across many frames without a style preamble |
| **Meshy** | Hero and secondary props from Gemini concept images (image-to-3D), remesh to polygon budget, retexture to match the art bible | Insects or creatures that need custom rigs (Meshy auto-rig targets humanoid/biped shapes). Rig those in Blender. |
| **Sketchfab** (download API, token in .env) | Reference models, animated insect models as rig/animation sources, generic lab props when faster than generating | Anything visible without a pass through the art bible (rematerial in Blender) |
| **Blender 5.1.2 headless** (`C:\Program Files\Blender Foundation\Blender 5.1\blender.exe`) | Environment layout, lightmap/AO bakes exported as glTF, HDRI/backplates, sprite atlases (albedo + normal + depth + emissive passes), turntables, trailer renders, condensation/droplet normal maps | Runtime anything |
| **PixelLab** | Pixel-precise small UI art where crispness matters: terminal icons and fonts (ACCESSION), quick gray-box placeholder sprites so sims can be judged before final atlases exist | Final creature art in BRAINLESS or SUPERORGANISM (realistic macro look) |
| **ElevenLabs** | Sound effects (text to SFX, use the looping option for beds where available), music (Eleven Music) for ambient loops and stingers, Voice Design for narrator/PA voices, TTS for all lines | Imitating any real person's voice. All voices are designed from text descriptions. |
| **FFmpeg** | Loudness normalization, loop crossfades, format conversion (OGG/Opus + M4A/AAC fallbacks), trailer encodes | |
| **Gemini Flash (critic)** | Cheap screenshot critique against the rubric in section 6 (same critic setup Stewart uses in other projects) | Final sign-off |
| **Claude vision** | Final judgment, but only on shots the critic flagged or on milestone sign-off shots | Bulk screenshot review (token cost) |
| **OpenAI image / Tripo** | Backup only, if Gemini or Meshy fail on a specific asset | Default path |

---

## 3. Keys, spend and the asset ledger

- API keys live in Stewart's Noclip project `.env` (`C:\Users\stewa\Documents\Claude\Projects\Noclip\.env`, which is the same folder as `C:\Users\stewa\ClaudeProjects\Noclip`). **Ask Stewart to confirm before reading it**, then copy only the needed keys into this repo's `.env`. `.env` goes in `.gitignore` on day one. Never print keys in logs or checkpoints.
- Every generated or downloaded asset gets a row in `ASSET_LEDGER.md`: id, tool, model, prompt (or Sketchfab URL and license), seed, credits/cost, output path, status (`draft` / `approved` / `rejected`), notes.
- **Draft cheap, then final.** Generate low-res or low-credit drafts, get them past the critic, then do the final render or generation.
- **Per-milestone spend cap:** each milestone in `MILESTONES.md` lists a soft credit budget. If you would exceed it by more than 25%, stop at a checkpoint and ask.
- Generation scripts live in `tools/gen/` (one script per tool) and are rerunnable from the ledger, so any asset can be regenerated.

---

## 4. Art direction lock (do this before making final assets)

1. **Style frames:** generate 6 to 10 Gemini frames per key scene from the scene descriptions in `ART_AUDIO.md`. Run the critic, shortlist 2, and Claude picks 1 per scene with a written rationale.
2. **Write `ART_BIBLE.md`:** palette (hex), key/fill/rim lighting setups, material list, grain/noise rules, typography (two families max), UI motifs, camera rules (lens, DOF), forbidden things.
3. **Style preamble:** every image/3D prompt starts with the bible's preamble paragraph so outputs stay consistent.
4. **Gray-box first:** build every scene with final cameras and lighting using placeholder geometry. Only then make final assets for what the camera actually sees.
5. **No on-screen humans, ever, in any of the three games.** People exist only as voices, notes, objects and sounds. This is a tone choice and an anti-jank choice.

---

## 5. Pipelines

### Blender automation
- Scripts in `tools/blender/*.py`, run headless: `& "C:\Program Files\Blender Foundation\Blender 5.1\blender.exe" -b <file.blend> --python tools/blender/<script>.py -- <args>`
- Scripts are idempotent and write only to `assets/build/`. Exports are never hand-edited. If something is wrong, fix the script.
- Long renders run in the background. Do not wait on them in the foreground.

### Sprite atlas rendering (creatures)
- Orthographic camera, transparent background, fixed pixels-per-unit per creature.
- In-plane rotation happens in the shader, so render **one** orientation per animation frame (lateral view for ants and termites, dorsal view for bees).
- Passes: albedo, tangent-space normal, depth/thickness, optional emissive. Pack into an atlas with a JSON manifest (frame rects, pivot, animation timings).
- At least 2 LODs: full detail for close zoom, simplified for far zoom (or the procedural fallback).

### Audio
- Folder layout: `assets/audio/{music,ambience,sfx,voice}/`.
- Loudness: music and ambience at about -20 LUFS integrated, voice at about -16 LUFS, one-shot SFX peaks no higher than -1 dBTP. Normalize with FFmpeg `loudnorm`.
- One-shots get 3 to 5 variants each. Playback adds random pitch (plus or minus 3%) and gain (plus or minus 1.5 dB).
- WebAudio buses: master, music, ambience, sfx, voice. Duck music and ambience under voice. Every interactive control has a sound.
- Ambient beds are layered (2 to 4 stems) and crossfaded, never one obvious loop.
- Voices are made with ElevenLabs Voice Design from the descriptions in `ART_AUDIO.md`. Save the chosen voice IDs in `ASSET_LEDGER.md`.

---

## 6. QA framework (shared)

### 6.1 Harness mode
- `?harness=<scenario>&seed=<n>&ticks=<n>&speed=max` runs a scenario headless-fast, with no rendering beyond what detectors need, and writes a JSON result to `window.__HARNESS_RESULT__` and to `qa/results/`.
- Scenarios are JSON files in `qa/scenarios/`.
- **Detectors** are small functions over downsampled sim state (read back at most about 1 Hz). The same detector code powers both the automated tests and the in-game "discoveries" journal. One system, two uses.
- Pass rule for emergent phenomena: run 5 seeds. **4 of 5 must show the phenomenon** within the scenario's tick budget. GPU sims with atomics are not bit-deterministic. That is fine, because we test statistics, not exact replays.

### 6.2 Playwright
- Use real headed Chrome (`channel: 'chrome'`) on Stewart's GPU. At startup, log `GPUAdapterInfo` and **fail loudly if the adapter is a software fallback** (SwiftShader / WARP).
- `npm run qa:sim` runs all scenario/seed combos. `npm run qa:shots` captures the shot list. `npm run qa:perf` runs the perf capture.

### 6.3 Visual critic loop
1. `qa:shots` captures the milestone's named shots at 2560x1440.
2. Gemini Flash grades each shot against the rubric below and returns JSON: score 1 to 5 per item, plus issues.
3. Anything scoring 3 or less goes to `qa/VISUAL_ISSUES.md`. Claude reviews only flagged shots plus the 2 sign-off shots per milestone.

**Rubric:** (a) reads clearly at a glance, (b) consistent with ART_BIBLE, (c) no placeholder or debug art visible, (d) lighting has a clear key light and depth, (e) no aliasing, banding or shimmering, (f) UI text legible and aligned, (g) nothing overlapping or clipped, (h) "would this look good as a screenshot on a store page?"

### 6.4 Performance budget
- 16.6 ms frame at 1440p on High (RTX 5070). Sim compute should take about 8 ms or less, with the rest for render and post.
- Use GPU timestamp queries when available. The `qa:perf` capture reports p50/p95/p99 frame times.
- Quality tiers (Low/Medium/High/Ultra) auto-select on first run from a 3-second benchmark. The user can always override.

### 6.5 The no-jank polish bar (milestone exit criteria for any player-facing milestone)
- [ ] No hard cuts in camera or UI: everything eases (camera spring/damping, 150 to 300 ms UI transitions).
- [ ] No popping: assets fade or grow in. LOD transitions are dithered or crossfaded.
- [ ] No placeholder text, lorem ipsum, debug overlays or console spam in release builds.
- [ ] Every click, hover and tool use has visual **and** audio feedback.
- [ ] A loading screen with real progress, never a blank canvas.
- [ ] Typography from ART_BIBLE only. No browser-default fonts anywhere.
- [ ] Settings: quality tier, resolution scale, audio buses, reduce motion, colorblind-safe overlays, key rebinding where relevant.
- [ ] Graceful "WebGPU not available" screen styled in the game's look, with a short explanation and the trailer.
- [ ] Holds up at both 1080p and 4K: UI scales and stays sharp.
- [ ] Tab-away and refocus resumes cleanly. Pause on blur is optional per game.

---

## 7. Model and effort policy (authorized by Stewart)

Stewart explicitly authorizes the orchestrating session to choose subagent models and effort levels as follows:

| Work | Model | Effort |
|---|---|---|
| Orchestrator (this thread) | Opus 5.5 | Whatever Stewart started the thread at (see MILESTONES.md for the recommended level per milestone) |
| Feature implementation subagents | Opus 5.5 | medium |
| Mechanical work (file moves, asset-script plumbing, ledger updates, README drafts, simple UI wiring, lint fixes) | Sonnet 5.5 | medium (low for pure file shuffling) |
| Hard-problem subagent | **Fable 5.2** | high |

**Fable is expensive. Call it only for:**
1. The specific hard problems each project lists in `MILESTONES.md` under "Fable allowed".
2. Any bug or emergence-tuning problem that survives **two** focused Opus attempts.
3. At most **3 Fable calls per milestone** unless Stewart raises the cap. Give each call a tight, self-contained brief (relevant files, failing detector output, what was tried). Log every call in `PROGRESS.md` with its reason and outcome.

CPU-bound work (Blender renders, harness sweeps, asset conversion) runs in the background so it costs no tokens while it runs.

---

## 8. Checkpoints and autonomy

Stewart wants these builds to run autonomously and check in at each milestone. He answers questions when he is available.

At the end of every milestone, append to `PROGRESS.md` and post a message in this format:

```
CHECKPOINT Mx: <name>
Done: <bullets, with detector pass rates and perf numbers>
Shots: <paths to the 2 sign-off screenshots>
Next: <the next milestone and its first 3 tasks>
Questions for Stewart: <only real decisions, or "none">
Spend: <credits used this milestone / budget>
Fable calls: <n, with one-line reasons>
```

Then **keep going** into the next milestone unless one of these true blockers applies:
- A missing API key or credential.
- Paid spend that would exceed the milestone budget by more than 25%.
- An irreversible or public action (deploying publicly, making a repo public, deleting anything outside the repo).
- A design decision explicitly marked "ask Stewart" in the docs.

Commit at least once per completed task with clear messages. Tag each milestone (`m1`, `m2`, ...).

**Text rule:** never use em dashes or en dashes in any UI string, doc, README, commit message or checkpoint (Stewart's rule). Use commas, colons or parentheses. A lint script `npm run lint:text` greps `src/`, `docs/` and `*.md` for them and fails the build if any are found.
