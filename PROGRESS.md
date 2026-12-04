# BRAINLESS: Progress

Source of truth for where the build stands. Newest entry at the top. Each milestone ends with a CHECKPOINT in the format from `handoff/STUDIO_PIPELINE.md` section 8.

## Current state
- **Version 1.0.1** (tag `v1.0.1`): live at https://brainless.stewartgregerson.workers.dev; the repository https://github.com/Samizdat-Publications/brainless is public (both approved by Stewart on 2026-12-04).
- **Play it locally:** `npm run dev`, open http://127.0.0.1:5199/ ; publish a new version with `npm run deploy` (README has the PowerShell lines).
- **Blind critics:** Gemini 57.75 (r00) to 58.8 (r02), Claude 49.5 (r00) to 66 (r02); Gemini audio spot checks after the sound fixes: Sandbox 73 with audio 7 (`docs/CRITIC_LOG.md`).
- **ElevenLabs:** about 80,000 characters left this cycle.
- **Making of:** https://claude.ai/artifact/JPgL3bQvLR9gC5t44PPyMK
- **Cash spend to date:** about $7.50 (Gemini)
- **Fable calls:** M2 1 of 3; M5 1 of 3; none since.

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
| 2026-11-20 | M5 | D6 habituation and transfer by fusion passes 2 to 3 of 5 after two Opus attempts (crossing time set by the first agent across is noisy; harder slowing strands the front) | Fix within the papers' protocol, prototyped in a scratch copy | Agents on repellent act one step in dil (stochastic clock) instead of moving 1/dil as fast, which curled paths and stranded the front; scenario repelSlow 4 and fuseBias 1 (Vogel and Dussutour 2016). D6 15 of 15 in its copy. Patch in docs/evidence/m5 |

## Log

### 2026-12-04: 1.0.1 released publicly
Stewart approved the public deploy and the public repository and confirmed the remaining M9 answers (rain re-take wanted; organism sound off by default, level 5's wall choice dropped and the Blob defaults all fine; his ElevenLabs licence covers a public release). Done: a new rain take (three ElevenLabs candidates, chosen by a Gemini listening check; any rain normalized to -20 LUFS sizzled, so it sits at -26 LUFS under the room tone), an "Enter the lab" button at the end of the first loading screen so music and the welcome line start with the menu (sound began 9 s into the menu tour instead of 29 s), and a release build that ships the game only. Gemini spot checks: Sandbox 73 (audio 7), menu 64. Gates on v1.0.1: tsc, eslint, vitest 505/505, lint:text, build; gitleaks over all history and a search for the four API keys found nothing. Deployed with `npm run deploy` to https://brainless.stewartgregerson.workers.dev (live smoke test: menu, Sandbox, no console errors; the debug page is not served), then the repository was made public with the live site as its homepage.

### 2026-12-04: CHECKPOINT M9: Ship (v1.0.0)
```
CHECKPOINT M9: Ship
Done:
- README for non-programmers (what the game is, what it needs, PowerShell lines to play the dev and release builds, where things are), CHANGELOG for 1.0.0, package version 1.0.0, showcase.json 1.0.0.
- Release build: `npm run build` in about 2 s; a production preview smoke test reached the menu with no console errors (28 s from a fresh browser profile, mostly first-time shader compiles); the no-WebGPU page plays the trailer.
- Deploy config: deploy/wrangler.jsonc serves dist/ as Cloudflare Workers static assets, workers.dev and preview URLs off. Not deployed.
- Trailer: 30 s, 1080p H.264 with the menu theme, cut from the release footage (assets/art/trailer.mp4; still in docs/evidence/m8/trailer-still.jpg).
- Release gates on the tagged commit: tsc, eslint, vitest 505/505, lint:text. qa:sim on the release candidates (logs qa/sim-release*.log): D1 5/5, D2 5/5 (and both early-food variants 5/5), D3 4/5, D4 5/5 (start-mouth 4/5), D5 5/5, D6 4/5, D7 5/5, D8 5/5 (lamp variants 5/5 and 4/5), D9 5/5, D10 5/5, D11 5/5, D12 UK 5/5 and USA 5/5. Seeds lost to a localhost page-load timeout were rerun or counted as not run (D-026).
Shots: docs/evidence/m8/trailer-still.jpg, docs/evidence/m8/organism/sandbox-hours-2-12-24.jpg
Next: none planned; post-1.0 ideas below.
Questions for Stewart:
- Deploy publicly? deploy/wrangler.jsonc is ready (Cloudflare Workers static assets); a Cloudflare Access preview first, as with Contained, is an option.
- Make the repository public? (Third-party licences are on the Credits page and in ASSET_LEDGER.md.)
- The rain ambience was cut for 1.0 because its take sounds like rattling static; want a new rain take generated (ElevenLabs has about 81,000 characters left)?
- The organism sonification is off by default (a critic heard it as a buzz); keep it off, or try a softer version?
- Level 5's "against the wall" start choice was dropped because its science check passed 3 of 5 after the M8 organism changes; fine to leave it out?
- The Blob defaults from M7 (dormancy under 1000 agents, no sporulation on the Blob dish, its agar never dries): OK?
- The Credits list the ElevenLabs voice, music and sound as "Generated for this game"; please confirm your ElevenLabs plan's licence covers a public release.
Spend: about $3.50 Gemini cash this run (critic rounds r00 to r02 and spot checks, audio checks); Meshy 0; ElevenLabs 0 since M7.
Fable calls: 0.
Known gaps: a cold start takes about 28 to 37 s on a fresh profile and the first mode entry still compiles the floor shader once (about 6.5 s; later entries 2 to 3 s); Gemini's audio score is its lowest (3.2 in r02, spot checks 4 to 5 after the fixes); the Sandbox runs on a 1024 field for speed, so its tubes are a little chunkier than the levels'; localhost page loads in QA sometimes time out on this PC (QA retries them).
```

### 2026-12-04: CHECKPOINT M8: Polish
```
CHECKPOINT M8: Polish
Done:
- Organism look and health (D-025): irregular, lobed inoculum (no stamped stars or hollow octagon), rounded maze wells, dead ends retract gradually near the paper's timing, light box as stained glass in Macro and readable in Bench, the menu culture still growing after 20 minutes, a free-play calibration so the Sandbox and the Blob live for days, upright fruiting bodies, a softened lamp hotspot, a cracked sclerotium crust, eaten oats that shrink and bleach, painted light as a lit pool the mold leaves. Catch-up fidelity: a standard Blob eats 218 against 221 units and goes dormant at 57.5 against 57.3 h (coarse against full); an awake 7-day catch-up takes 48 s.
- Experiments: results plates with one source of truth (no QA text, no contradicting numbers, the route drawn as scored), real Fig. 1 panels on levels 5 to 9, per-mode tool trays and overlays, maze drop zones and stated medal rules, and a player choice on four levels where the paper allows one (each swept with qa:sim).
- Map Lab: smooth vector roads, a crisp region outline with faint geography, the judged score as the headline with the live one beside it, card and poster agree, score context (random networks and the shortest tree), poster preview, tooltips, Beat the Mold on any region.
- Shell: a dressed loading screen with smooth real progress, eased camera into modes, settings (quality tier with a 3 s benchmark, resolution scale, audio buses, reduce motion, colorblind overlays, key rebinding, frame cap), a styled no-WebGPU page, credits, tab-away resume, 1080p and 4K checked; one GPU device and renderer kept across dishes (mode entries 7 to 11 s down to 2 to 3 s); a reload hang in the shader compile stage fixed.
- Toys and speed: visible dye, salt, light and sugar, docked toy box, one info surface at a time, an honest speed control (only speeds the dish reaches; Sandbox up to 49x).
- Audio: every recorded sound wired; after the release critic round the rain and building stems were cut, the organism sound is off by default, and the pencil scribble no longer chatters.
- Blind critics (same rubric v1 every round): Gemini 57.75 (r00), 60.25 on four tours (r01), 58.8 (r02); Claude 49.5, 50.4, 66. Claude's per-key scores rose on every item (visual 5.75 to 7.6, polish 4 to 6.2, buy 4.5 to 7).
- Checks: tsc, eslint, vitest 505/505, lint:text; qa:sim as in the M9 checkpoint; flicker pan ratio 1.05 (unchanged); qa:blob, qa:recorder (MP4 13/13 with Windows playback, GIF 10/10), qa:maplab, qa:play (9 of 9 levels with medals) and qa:polish passed on their branches.
Shots: docs/evidence/m8/organism/S2-before-after.jpg, docs/evidence/m8/maplab-ohio-after.jpg
Next: M9 Ship.
Questions for Stewart: see the M9 checkpoint.
Spend: about $3 Gemini cash (critics and checks); Meshy 0; ElevenLabs 0 in M8 (the audio pass was made in M7).
Fable calls: 0.
Known gaps: the per-shot Flash critic still gives 3 on some items of S1 (bench props, store-page appeal), S3 (flat lighting) and S5 (maze outline lines), short of the "every shot 4 or more" exit item; the Intel iGPU perf run (M8 task 6) was not done; qa:perf was not rerun after the M8 changes (T5's speed table, docs/evidence/m8/speed.md, measured frame budgets per mode).
```

### 2026-12-04: CHECKPOINT M7: The Blob
```
CHECKPOINT M7: The Blob
Done:
- Persistence (src/core/save, core 1.1.0): GPU buffer and texture capture in one submit with chunked readback, a state codec, a compressed snapshot container (fflate), a versioned IndexedDB store, snapshots every 60 s and on tab hide, a device-lost hook, .blob export and import. Kill-and-reload (qa:blob, Chrome force-killed after a snapshot): name, journal and clock restored (18.34 h against 18.39 h at the kill), agents 1496 against 1505, thickness correlation 0.97; export, wipe and import: clock exact, correlation 0.99. Live long run: alive and eating for 72 sim hours.
- The Blob mode (D-022): name card on the first visit, the dish steps in harness order, HUD with name, age, state and a journal, tweezers, pipette and light; dormancy into a sclerotium when unfed and revival with water; it never dies. 1x is one sim hour per real minute.
- Offline catch-up (D-023): the time away runs on a half-size dish (quarter size when the projection would pass the 57 s budget) in chunked submits, then is upsampled into the full dish with a crossfade. 7 sim days took 4.1 to 8.9 s when the Blob went dormant early; a stepped awake week took 34.6 s on a quiet GPU and 32.7 to 56.3 s on the quarter grid under load. 30 days away: dormant ("the agar dried out"), water revives it.
- "While you were away" time-lapse (S12): the coarse run's keyframes replayed through the real gel shader in 10 to 20 s with the day counter and journal notes, Replay, Skip and Export MP4 or GIF, then an ease into the live dish; the Blob's welcome music and voice (or the dormant line).
- Recorder (src/core/recorder, core 1.2.0): H.264 MP4 through WebCodecs and Mediabunny, GIF through gifenc in a worker, fixed 30 fps timing; Record time-lapse in the Sandbox and Map Lab. qa:recorder: MP4 13 of 13 checks (h264 High 4.0, yuv420p, 300 frames, 10.000 s, moov first, clean decode) and Windows Media Foundation decodes and re-renders every frame; GIF 10 of 10.
- Microscope (S6): click a tube, an 850 ms dive through an iris into a phase-contrast view: cortex wall, about 23,000 particles at real depths with depth of field, parabolic flow reversing with the oscillator, a scale bar and a streaming readout. Per-shot critic 4 to 5 on every item. qa microscope flow passes.
- Audio pass (made during M7 while ElevenLabs had credits): 24 VO lines (L5 to L9, Blob, menu; every word checked by Gemini transcription), 8 music cues, 4 ambience stems, 74 SFX and UI takes, all loudness-normalized.
- Blind critic loop built (D-024): qa:film records real tours with sound; Gemini 4 Neon watches the videos; a Claude subagent sees only contact sheets. Round r00 (the M6 build): Gemini 57.75, Claude 49.5.
- Fixed on the way: Vite's first page load took 40 s because it crawled the agent worktrees inside the repo (now 2 s); a CSS class collision put the time-lapse button over the view chips.
- Independent review (Sonnet verifier): persistence, S12, S6, gates and the text rule PASS; catch-up PARTIAL (the 60 s gate shown for the dormant path; the awake week is not in qa:catchup yet); recorder and microscope were unverified by it and then passed on the merged build.
- Checks: tsc, eslint, vitest 493/493, lint:text.
Shots: docs/evidence/m7/S6-microscope.jpg, docs/evidence/m7/S12-while-you-were-away.jpg
Next: M8 Polish: (1) organism look and health (O1 to O10: no stamped or square slime, light box contrast, a culture that stays alive in free play and the Blob); (2) results plates for levels 5 to 9 and the remaining agency items; (3) a blind critic round on the merged build and fixes of what it finds.
Questions for Stewart:
- The Blob goes dormant if unfed; a Blob under 1000 agents (outside a 6 h grace after waking) is forced into a sclerotium so it never dies, sporulation is off on the Blob dish, and its agar does not dry. OK as defaults?
- Rain is always on in the background mix; want a settings toggle?
Spend: about $1 Gemini cash in M7 (critic r00 $0.46, audio checks, per-shot critics); ElevenLabs 16,998 credits; Meshy 0.
Fable calls: 0.
Known gaps: the awake 7-day catch-up is not yet in qa:catchup (D-023's numbers are from development runs); the coarse catch-up eats less than the full dish when the full dish forages well (4 against 100 units in one comparison; organism health is M8 T1); the Intel iGPU catch-up run was not done.
```

### 2026-11-21: CHECKPOINT M6: Map Lab
```
CHECKPOINT M6: Map Lab
Done:
- World data (tools/data/build-world.ts, about 2 MB in src/data/world, lazy-loaded): GeoNames places of 30,000 or more with country and state codes, Natural Earth 1:50m land and lakes, 1:10m expressways and major highways, 13 curated outlines, AWS terrain elevation at 20 arc-minutes. Licences on the Credits page and in the ledger.
- Region builder (src/maplab/region.ts): any circle on Earth, or a country or state outline, becomes the same map object Level 4 uses, in under 0.1 s: towns merged into urban areas become oats; water, outside the outline and high ground (with a clearing around each town) become light; real roads are pruned to town-to-town routes. All 16 curated regions build with 8 to 24 towns (DECISIONS D-021).
- D12 Map Lab sanity on the visible network, judged on which town pairs each network links directly (the papers' comparison; buffer overlap could not tell random networks from good ones at map scale, D-021): Great Britain 0.42 to 0.51 against random 0.15 to 0.18 (towns' MST 0.34), United States 0.58 to 0.69 against 0.12 to 0.17 (MST 0.61), 0% on lit ground, 5 of 5 seeds each.
- Full qa:sim batch with the new readback queue: every scenario passes (D1 to D5, D7 to D12 5 of 5; D6 4 of 5, seed 3 a 10-minute harness timeout, not a detector failure).
- Map Lab screens: picker with a world map (click anywhere, set the radius), the daily challenge seeded by the UTC date, 16 curated regions with blurbs and bests; the dish steps in harness order like the campaign levels, scores town links live, judges the day-one network at exactly hour 26 and keeps a personal best per region; real roads and town names overlay.
- Poster: 3600 x 4800 PNG plate (title, the network as amber ink on dark agar, roads dashed, towns, figure caption with TL, MD, FT against the real roads, sources).
- STL relief: a 150 mm square plate, 2 mm base, tubes 0.8 to 3 mm high and at least 0.8 mm wide, town dots; a closed heightfield solid by construction. Checks: tools/qa/stl-check.mjs (0 boundary, 0 non-manifold, 0 flipped, Euler 2) and an independent Blender import (one shell, 0 non-manifold edges, 46.7 cm3).
- Stencils in the toy box: a typed word or an uploaded image laid as light (lit from below) or as food (oat crumbs to trace).
- Fixed on the way: Map Lab's dish first free-ran with the consolidation worker lagging, and live long runs fell apart (the harness never did); it now steps in harness order (alive and eating at hour 61). Thickness readbacks are serialized (a second read while the first was mapped raised WebGPU validation errors).
- qa:maplab (real screens, 2560x1440): picker, daily challenge, Ohio grown to the judgement (hour 26.0, 16 of 16 towns, 54% to 59% of town links on the interstates across runs), S11 at hour 52, poster, STL, a custom window around Paris, then stencils in the Sandbox (110 oat crumbs spelling SLIME, HI lit from below); no console errors.
- Independent review (Sonnet verifier): D12, no regression, STL, data pipeline regions, picker and daily challenge, poster and the text rule PASS; D12 rule PARTIAL because the towns' MST is not gated (United States seeds 1 and 4 sit at 0.58 against the MST's 0.61; recorded in D-021); stencils PARTIAL for want of real-UI evidence (added to qa:maplab since); S11 PARTIAL for a card peeking behind the Map Lab card and a best score beside a higher live score (both fixed: the card moved below the overlays, and it now reads "now" and "judged on day one"). D6 seed 3's timeout was rerun: PASS in 39 s.
- Checks: tsc, eslint, vitest 401/401, lint:text.
Shots: docs/evidence/m6/S11-maplab-ohio.jpg, docs/evidence/m6/poster-ohio.jpg (full size in qa/shots/m6, gitignored; also maplab-picker.jpg, maplab-custom.jpg and stencil-sandbox.jpg)
Next: M7 The Blob: (1) persistence in IndexedDB (fflate fields, colony state, history, .blob export and import, periodic snapshots); (2) naming, Blob mode, feeding, dormancy and revival, with a live long-run check first (tools/qa/longrun.mjs: the Blob dish must stay alive for days in harness order); (3) offline catch-up on a downscaled sim, 7 sim days in 60 s or less.
Questions for Stewart: none.
Spend: $0 cash this milestone (about $3.20 to date); Meshy 0, ElevenLabs 0 credits (1,210 left).
Fable calls: 0 in M6.
Known gaps: Beat the Mold on any Map Lab region (PLAN M6 task 7b) moved to M8 (the Beat mode is hard-wired to Tokyo in five files); Natural Earth roads are coarser than Level 4's OpenStreetMap roads, so Italy, Japan, Texas, Ireland and the Nile Delta leave some towns off the real network (the preview says so); no critic run on S11 or the poster yet (Claude reviewed both; M8 grades S1 to S12); in-game real-roads overlay is a thin stair-stepped grey line (the poster's blue dashes read better; M8); town labels crowd in the Cleveland cluster; stencil crumbs are drawn as small oat flakes; fruiting-body stalks still lean far over in Macro (fix before filming, M8).
```

### 2026-11-21: CHECKPOINT M5: Campaign 5 to 9
```
CHECKPOINT M5: Campaign 5 to 9
Done:
- Behaviors from five papers, each judged on the visible network: external memory D4 (Reid 2012), nutrient balance D5 (Dussutour 2010), habituation and transfer by fusion D6 (Boisseau 2016, Vogel and Dussutour 2016), anticipation D7 (Saigusa 2008), speed vs accuracy D8 (Latty and Beekman 2011); sporulation D10 with fruiting bodies at network junctions.
- D5 made robust: hunger no longer resets on a nibble of the corrective food and now pulls both ways (corrective food attracts more, a food that worsens the diet repels more). Sweeps of seeds 1 to 32: 32 of 32, worst lane 0.16 off 2:1 (band 0.3, rule unchanged). The D5 detail traces failing lanes.
- D8 made cadence-independent: harness config `chunkTicks` (fixed chunks); D8 uses 4, level 9's cadence. Before, it passed alone but failed seeds 1 and 3 in full batches where the GPU ran faster.
- Levels 5 to 9 playable from the menu with setup stops, results plates and medals (qa:play 9 of 9, no console errors); toy box in the Sandbox; PI voice for levels 1 to 4.
- Dye tracer (M5 task 9, Opus builder): half-res dye field, mass-conserving upwind advection along Tero solver flows (|q| / sqrt(D)) times the shuttle-streaming phase (net drift 0.3 plus a cosine at the oscillator period), organism-masked, bleaching; Sandbox tool "Food dye" (key A); Beer-Lambert blue ink in the gel shader. qa:dye: 99.9999% of dye on organism cells, spread 9.5x and reach 5.2x diffusion alone; GPU p95 7.5 ms with dye at 2560x1440. Inert until dropped (no pass, allocation or RNG draw), so harness scenarios are unchanged.
- Live stress test panel: FT, TL and tube count of the visible network from the analysis worker about once a second, scored on the oats it has linked; cuts, salt and light strokes log "FT before to low, recovered to X by time" (FT 0 labeled "no loops").
- qa:sim full batches: batch 1 all pass except D8 3/5; batch 2 the same (D8 3/5, seeds 1 and 3 again; 5/5 alone); batch 3 after the cadence fix: PASS, every scenario at least 4 of 5 (D4 4/5, D8 4/5, the rest 5/5).
- Independent review (Sonnet verifier): detectors, levels, dye, toy box, shots, text rule and gates PASS; stress test PARTIAL on the "FT 0.00 to 0.00" line (fixed: it was a real reading of a loopless network, now labeled); D8 margin flagged (fixed by the cadence pin).
- Checks: tsc, eslint, vitest 388/388, lint:text.
Shots: docs/evidence/m5/S8-fruiting-bodies.jpg, docs/evidence/m5/L7-learning-to-ignore.jpg (full size in qa/shots/m5, gitignored); also docs/evidence/m5/dye.jpg and stress.jpg
Next: M6 Map Lab: (1) data pipeline in tools/data (GeoNames cities, Natural Earth land, roads and rail, coarse DEM; curated high-res regions with OSM motorways and main rail); (2) region picker (cities to oats by population, slope and elevation to light, water lit); (3) real network overlays, similarity scoring and per-region bests.
Questions for Stewart: none.
Spend: $0 cash this milestone session (about $3.20 to date, M5 ceiling $15); Meshy 0, ElevenLabs 0 credits this session (1,210 left).
Fable calls: 1 in M5 (D6 habituation, logged above); none this session.
Known gaps: D4 and D8 margins are thin (batch 3: D4 seed 1 at 1.8x against 2x, D8 seed 5 accuracy gap 0.05 against 0.1); the Alim 2013 dye summary was written without re-reading the paper (marked in SCIENCE_NOTES); dye flicker not measured (shader unchanged without dye); fruiting-body stalks lean far over in Macro; S8 bodies are planted by the dev hook at the junctions a real sporulation uses (the trigger itself is proven by D10); the level 7 shot is the playthrough frame from before the dye merge.
```

### 2026-11-20: CHECKPOINT M4: Campaign 1 to 4
```
CHECKPOINT M4: Campaign 1 to 4
Done:
- App shell (Preact plus signals): mode router, loading screen with real progress, main menu as an open lab notebook over the live bench (S9), Settings with six persisted volume sliders, Credits with every licence, Sandbox with every tool.
- Notebook UI kit (paper, index cards, tape, stamps, ink buttons; Literata and IBM Plex Mono self-hosted), in-run HUD: lab clock with the ACHIEVED speed, view switcher, overlay pills, guidance card, tool tray (tweezers, pipette, light projector, salt, scalpel) wired to the sim painters.
- Experiments levels 1 to 4 playable start to finish (brief with the ink science card and a microcassette transcript card, setup, run with live detectors on the visible network, results journal plate, medals, unlocks, progress saved): First Contact (revive the sclerotium, 5 oats), The Maze (place the two food blocks), Tokyo (36 towns, live TL, MD, FT against the paper's rail), Highways (UK, USA, Germany, Italy, Spain; new highways detector: F1 overlap with the real motorways plus the three metrics; Natural Earth roads because Overpass was full).
- Results plate (SVG, SF8 and Antigravity layout) with a unit-tested label overlap check (S10). Beat the Mold on Tokyo: draw your own network with a pen, scored against the mold and the paper's rail, personal bests.
- Content: level JSON with fresh plain-English paper cards and citations (verifier spot-checked against SCIENCE_NOTES), VO script for 20 lines (critic 5 of 5 on accuracy, charm, speakability, length), 4 ink science-card illustrations.
- Audio core: buses with voice ducking, sample manager with soft fallback, variant one-shots, crossfaded beds, VO tape player; procedural UI feedback until real SFX exist.
- qa:play (automated, through the real menus): First Contact gold or silver, Maze gold, Tokyo silver or bronze, Highways UK bronze, no console errors. play-beat passes. Note: levels 3 and 4 are earned by the mold alone at full speed (the player only sets up), so these medals are not skilled play.
- Critic (mean of 3 runs): S9 about 4.4 (one run 3.9 on the two "later build" badges), S10 about 4.6.
- Independent review (Sonnet verifier): levels, overlap check, Beat the Mold, card accuracy, gates PASS; S9 PARTIAL on the later-build badges.
- Checks: tsc, eslint, vitest 310/310, lint:text, qa:sim, flicker pan 1.05.
Shots: qa/shots/m4/S9-main-menu.png, qa/shots/m4/S10-tokyo-results.png (gitignored full size; JPGs in docs/evidence/m4)
Next: M5 Campaign 5 to 9: (1) external memory D4 and nutrient balancing D5 (started); (2) habituation and fusion D6, anticipation D7; (3) speed vs accuracy D8, sporulation D10, then levels 5 to 9, toy box and dye tracer.
Questions for Stewart: ElevenLabs key: the repo .env key is empty and reading the Noclip .env was blocked tonight, so the PI voice (design plus 20 lines) and the main theme are not generated. Paste the key into the repo .env (or allow the copy) and they can be made in one pass.
Spend: about $2.40 Gemini cash to date (M4 about $0.45: 12 card drafts, critic and VO checks); Meshy 0, ElevenLabs 0 credits.
Fable calls: 0 in M4.
Known gaps: no voice, music or real SFX (key); S9 shows "later build" badges for Map Lab and The Blob; S5 maze art still reads as placeholder to the critic; live runs are not bit-identical to the harness, so Tokyo medals vary run to run.
```

### 2026-11-20: CHECKPOINT M3: Networks and science
```
CHECKPOINT M3: Networks and science
Done:
- Analysis (src/analysis): skeleton extraction (threshold with hysteresis, Zhang-Suen thinning, skeleton to graph, spur pruning, food snapping), Tero metrics TL_MST, MD_MST, FT and alpha, proximity graphs (MST, Gabriel, RNG, Delaunay), similarity score, a scoring API for hand-drawn graphs (Beat the Mold), worker and client. 512 squared extraction about 22 ms.
- Tero solver (src/analysis/solver): Hagen-Poiseuille flow, sigmoid (Tokyo, gamma 1.15, I_0 0.20) and linear (maze, m = 1) reinforcement, CG with a lagged sparse Cholesky preconditioner, lattice mesher, conductivity rasterizer. SOM trend tests pass (two bands loosened for our stand-in layout; measured values in SCIENCE_NOTES).
- Consolidation in the sim: visible network to solver to guidance channel (blended with the M2 vein-guide field), weak-tube kill, bridge floor for food spokes, shore clearance; one setup path (PhysarumRun) for harness and look; the look runs it in a worker.
- Data: Nakagaki 2000 maze (route ratios exact, scaled into the dish), Tokyo 36 digitised nodes (approximate, matched to towns), Natural Earth plus OSM water mask, OSM rail graph (ODbL).
- Detectors on the VISIBLE extracted network: D2 maze 5/5 (always the alpha2 route, path 0.93 to 1.00x optimal, dead ends 95 to 100% retracted); D3 Tokyo 4/5 to 5/5 per batch (about 34 of 40 seeds; per-seed TL 1.54 to 1.88, MD 0.81 to 0.86, FT 0.80 to 0.89; 0% over water). D1, D9, D11 still 5/5.
- Look build: maze and Tokyo presets, plastic film walls, light falling on the agar, network overlays (rail, mold, proximity graphs), results panel with live metrics, self-hosted Literata and IBM Plex Mono.
- Perf while consolidating at 2560x1440 Macro: Tokyo p95 8.6 ms, maze 7.9 ms. Flicker pan ours/ref 1.05.
- Independent review (Sonnet verifier): all 7 criteria PASS; D3 fragile at the band edges.
- Checks: tsc, eslint, vitest 241/241, lint:text, qa:sim all scenarios pass.
Shots: docs/evidence/m3/S4-tokyo-rail-results.jpg, docs/evidence/m3/S5-maze.jpg
Next: M4 Campaign 1 to 4: (1) app shell, mode router, Preact notebook UI kit and main menu (S9); (2) level framework with the brief, setup, run, results flow; (3) tool tray, lab clock and the results journal plate (S10).
Questions for Stewart: the repo .env has an empty ELEVENLABS_API_KEY, and reading the Noclip .env was blocked by the permission system tonight, so the PI voice, VO lines and music in M4 wait for that key (paste it into the repo .env, or allow the copy).
Spend: about $1.90 Gemini cash to date (M3 added under $0.10 of critic calls); Meshy 0, ElevenLabs 0 credits.
Fable calls: 0 in M3.
Known gaps: D3 passes about 85% of seeds, so a batch can land 3/5; S5 critic about 2.6 (it reads the paper's agar food blocks and maze film as placeholder geometry: an M4 level-art item); S4 rail lines show slight aliasing; the stored OSM rail graph scores TL 2.97 against the paper's 1.8, so the results panel uses the paper's rail values (footnoted). The m3 tag sits one commit before this entry.
```

### 2026-11-20: CHECKPOINT M2: The Look
```
CHECKPOINT M2: The Look
Done:
- Style frames SF1 to SF8: 48 Gemini drafts, critic graded, 8 picks with rationale (assets/art/style-frames, ART_BIBLE.md section 9).
- ART_BIBLE.md: palette (dark clear agar so the gel pops), lighting, materials, post, camera, typography, forbidden list, style preamble.
- Thickness pipeline (src/render/gelfield.ts): 5x5 binomial blur, real-time EMA (100 ms), coverage and optical height after the nonlinearity, full mip chain; front-ness from the colonized field.
- Gel and agar in one TSL shader (src/render/floor.ts): bicubic height normals at the pixel's mip, Beer-Lambert (lemon thin, amber thick), clearcoat, analytic wet lamp glint, shuttle-streaming pulse, slime film, light-box stained glass.
- Fan front (M1 follow-up fixed): front pressure toward empty agar plus crowding death, then a vein-guide field (flow accumulation over arrival times into the guidance channel, prototyped by Fable) so the margin is a fan of radiating veins converging into trunks. D1, D9, D11 still 5 of 5.
- Dish glass, additive lid with procedural condensation (defocused in Macro), light box, oat flakes (12-variant Gemini atlas with relief and eaten state), salt, tablets, bench (window shader with rain and bokeh, props GLB from CC-BY Sketchfab models and Blender), Macro and Light box views with spring camera and eased toggle, Bench view, post (DOF, bloom, AgX, LUT grade, CA, vignette, grain, dither, 4x MSAA).
- qa:shots (S1 to S3 at 2560x1440), numeric flicker metric (src/render/flicker.ts), qa:perf.
- Critic (Gemini Flash, mean of 3 runs): S1 4.0, S2 4.0, S3 4.0.
- Flicker pan test (1-pixel pans, frozen dish): ours/ref 1.05 at zoom 3 and 1.10 at zoom 1.2 against a 4x supersampled reference (gate 1.5). Zoom excess 0.14 L* (bilinear ceiling 0.25). Static: frozen 0, running 0.21 L* (no EMA 0.87).
- Perf at 2560x1440 (whole-frame GPU span, sim 4 steps per frame): Macro p50 8.5 ms, p95 10.6 ms; Bench p95 6.0 ms. 60 fps holds.
- Render decisions from measurement in DECISIONS D-019 (no shadow maps on agar or food, no TRAA, no derivative specular AA, additive lid).
- Checks: tsc, eslint, vitest 152/152, lint:text, qa:sim D1/D9/D11 5 of 5.
Shots: docs/evidence/m2/S2-macro-front.jpg, docs/evidence/m2/S3-lightbox-network.jpg (S1: docs/evidence/m2/S1-bench.jpg)
Next: M3 Networks and science: (1) analysis worker (readback, thinning, skeleton graph, food snapping) with vitest; (2) metrics (TL, MD, FT per Tero), proximity graphs, scoring API; (3) Tero consolidation solver feeding the guidance channel, then maze (D2) and Tokyo (D3).
Questions for Stewart: none.
Spend: about $1.90 Gemini cash of the $40 ceiling; Meshy 0, ElevenLabs 0 credits.
Fable calls: 1 (S2 fan stuck at critic 3.75 after two Opus passes; it prototyped the vein-guide field).
Known gaps: S3 light-box critic marks lighting depth 3 of 5; the light-box network is a tree with few loops until the M3 solver adds loops and thick main routes; critic h (store-page appeal) sits at 3 to 4 without UI; zoomed-out zoom flicker equals the bilinear ceiling (0.55 L*, small); bench props are not baked.
```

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
