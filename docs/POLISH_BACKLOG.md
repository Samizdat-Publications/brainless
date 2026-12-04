# Polish backlog (M8 onward)

Sources: blind critic round r00 (`qa/critic/r00/summary.md`, Gemini 57.75, Claude 49.5), PLAN.md M8 tasks, M6 and M7 known gaps. Each item has an owner track. Status: open, fixed (commit), or dropped (reason).

## T1 Organism look (sim and gel; top priority)
- O1 Maze start is filled with identical spiky star stamps; seed irregular, varied plasmodium fragments that spread and fuse (Claude level 00:20).
- O2 Square slime patches with hard straight edges; branches cut off at rectangle edges (simulation domain or painter edges showing) (Claude level 00:24, level-02-run).
- O3 Sandbox inoculum is a hollow octagonal ring with perfectly radial branches; make it an irregular blob with asymmetric spread.
- O4 Light box view washes out or hides the slime; it must read with strong contrast when backlit (both critics).
- O5 The title-screen culture withers within a minute; keep it healthy and growing (both critics).
- O6 An unattended Sandbox colony dies by about hour 12; free play should stay alive and foraging (recorder builder, Claude sandbox).
- O7 Maze pruning reads as a jump (full network at hour 4, one tube at hour 5); dead ends should visibly retract over hours near the published timing.
- O8 Fruiting-body stalks lean far over in Macro (M5 gap).
- O9 Harsh specular hotspot over the upper left of the dish in Macro (both critics).

## T2 Experiments and results
- E1 Results plate: remove "scored by the same detector the QA harness runs"; plain in-world wording. **Fixed (845197d):** plain footnotes on every plate.
- E2 Tape timer clipped ("0:09 / 0:0"); fit the player row. **Fixed (845197d):** the tape deck has its own row under the cassette.
- E3 Contradicting numbers: path ratio below 1.00 (102 mm vs 107 mm shortest), hours "you 1.0" vs "paper 8.0" while the PI says "right on schedule", 95% vs 97% dead ends. One source of truth; VO reaction chosen from the same values. **Fixed (845197d):** the maze reports the route the scored tube follows by its length in the paper (`src/modes/experiments/maze-score.ts`), so it is never below the shortest; a run sentence beside the plate uses the plate's own formatter; the medal text is labelled as the tier's requirement; the PI says BEAT only when the run backs every claim of that line (`medals.ts` BEAT_HOLDS); maze gold needs the single tube 4 to 8 h after the food. The one-hour collapse itself is O7 (T1): until it lands, maze runs earn silver and the matched line.
- E4 Fig 1a draws a route and stubs that do not match the score; draw what was scored. **Fixed (845197d):** Fig. 1a draws the network from the final readback the score used, the scored tube bold and leftover strands thin.
- E5 "1 ROUTES LEFT" plural; alpha and beta as Greek letters with subscripts. **Fixed (845197d):** "1 route"; α₁, α₂, β₁, β₂ in the brief, plate and guidance.
- E6 Maze food step: highlight the two exit drop zones with ghost blocks and snap; prompt says "food block", not "oat". **Fixed (845197d):** glowing ghost drop zones that brighten under the tweezers, snap within about 8 mm, "food block" prompt, tray hint and tooltip.
- E7 Food blocks are flat beige rectangles that pop in; textured translucent agar blocks with soft shadow and a placement animation. **Fixed (845197d):** translucent oat-agar slab with rounded rims, cloudy oat texture, wet sheen, contact shadow and a drop-and-settle animation (`src/render/level.ts` MazeFoodFx).
- E8 Per-mode tool tray and overlay pills: show only what the experiment uses; exactly one selected tile; hotkeys in tray order; no wrapped labels. **Fixed (845197d):** the tray shows only allowed tools, in key order, in every mode; hover no longer looks selected; labels never wrap; overlay pills per level (`src/ui/hud/tray-config.ts`), no pills hides the card, disabled pills are gone.
- E9 Brief transcript repeats the brief paragraph; brief cards cover the whole dish. **Fixed (845197d):** the transcript folds behind "Read the transcript" when the tape exists; the brief is smaller and docked left so the dish stays in view.
- E10 Experiments list: one subtitle style, fits without a scrollbar, completion and medal per row. **Fixed (845197d):** one "authors year, journal" subtitle, nine rows that fit without a scrollbar, best medal or "tried" per row.
- E11 Player agency (Gemini): levels feel like "click twice and fast-forward". Add at least one meaningful decision or constraint per level where the paper allows it (design note first). **Partly fixed (845197d):** design note `docs/AGENCY.md`; Tokyo has a budget of three light strokes. Maze food timing, level 9 lamp brightness and level 5 start positions are proposed there and need `qa:sim` sweeps first.

- E12 Levels 5 to 9 results plates: the Fig. 1 panels draw empty (found by T2, open).
- E13 Agency items proposed in docs/AGENCY.md but not built: maze food timing, level 9 lamp brightness, level 5 start positions (each needs a qa:sim sweep, open).

## T3 Map Lab and Beat the Mold
- M1 Real roads overlay is stair-stepped; draw smooth anti-aliased vector polylines (both critics, M6 gap). Fixed (df6dca0): the scoring graph stays snapped; the drawing is Douglas-Peucker plus Chaikin smoothed (`src/maplab/smooth.ts`) in the overlay and on the poster.
- M2 Headline score drops from 67% to 51% while "judged on day one: 67%"; the judged score is the headline, live value secondary. Fixed (df6dca0): the judged score is the headline once in, "Still growing: N% now" under it.
- M3 Panel hour does not match the clock (26 vs 28:56, 47 vs 46); one clock and rounding. Fixed (df6dca0): panel and poster use the lab clock's floor hour; qa:maplab asserts the panel hour equals the clock hour.
- M4 Poster export: progress, then a preview of the poster with save; say where it went. Fixed (df6dca0): staged progress bar, a preview dialog with Save poster, and a toast naming the downloads folder and file.
- M5 Jargon: one-line tooltips for MST, Gabriel, RNG, Delaunay, Cost, Travel, Fault tolerance, STL relief, saying whether higher or lower is better. Fixed (df6dca0): tips on the score, Cost, Travel, Fault tol., Real roads, Poster, STL relief and Beat, each saying which way is better, plus a line under the table (MST, Gabriel, RNG and Delaunay already had tips).
- M6 Region reads as a shadow: crisp outline and faint geography. Fixed (df6dca0): the outline (crisp) and coasts and lake shores (faint) are drawn on the agar under the gel; tighter light-mask edge and fainter halo on map dishes; the same geography on the poster.
- M7 Picker: daily and preset selections move a marker on the world map; styled scrollbar. Fixed (df6dca0): a pin, crosshair and name label on every chosen window; paper and amber scrollbar on the index.
- M8 Duplicate road toggles (Motorways and Real roads). Fixed (df6dca0): the Overlays card drops its road pill in Map Lab; the panel's Real roads chip is the one toggle.
- M9 Beat the Mold on any Map Lab region (PLAN M6 task 7b, moved to M8). Fixed (df6dca0): "Beat the mold here" on the picker and the panel; the pen map, plate and bests come from a BeatMap (`src/modes/beat/context.ts`), bests kept per region; `node tools/qa/play-beat.mjs --region ohio`.
- M10 Town labels crowd in clusters (M6 gap). Fixed (df6dca0): city labels declutter every frame (biggest town first, four spots, hidden when none is free); Beat region maps place labels greedily.

## T4 Shell, settings, loading, audio wiring
- S1 Loading: 10 s small card on a blank screen, stalls at 96% and at 100%; show the bench at once and load behind it, or a dressed loading screen with smooth real progress, then an eased transition in.
- S2 Menu to mode is a hard cut; ease the camera from the desk into the dish.
- S3 Settings: quality tier with a 3 s auto benchmark, resolution scale, audio buses, reduce motion, colorblind-safe overlays, key rebinding, frame cap; readable slider values next to sliders (PLAN M8 task 3).
- S4 Styled "WebGPU not available" page with an explanation and the trailer slot (PLAN M8 task 4).
- S5 Credits: larger type, sections, scrolled text clipped under the header.
- S6 Wire the recorded sounds that nothing plays: discovery chime and stinger, shutter, time-lapse, petri lid, pencil, maze wall; menu VO (first visit and returning) once per session at most.
- S7 Organism sonification: granular gel density, oscillator swell, retraction rustle (PLAN M8 task 2).
- S8 Tab-away and refocus resume; 1080p and 4K UI scaling (no-jank checklist).
- S9 Quit is not applicable in a browser; Gemini asked for it. Instead a clear "back to the menu" everywhere.

## T5 Toys, tools and speed
- T1 Food dye shows no visible ink; a clear blue pulse travelling along tubes (both critics).
- T2 Salt crystals nearly invisible; larger, brighter, with a dissolution ring.
- T3 Projector light reads as a blurry beige capsule, sugar leaves a grey smudge; each effect gets a clear identity and a label while active.
- T4 Oats too large, hard-edged, overlap and slip under the tray; scale, contact shadows, placement rules. Sugar cube too big and floating.
- T5 Toy box opens over the tool tray; dock it above; tooltips and info cards never overlap panels; one info surface at a time.
- T6 Bench and Light box chips both highlighted; mutually exclusive or a separate toggle.
- T7 Status line contradicts the dish (claims 7 of 11 oats while it shrinks); drive it from the visible network.
- T8 Speeds 100x and 1000x run "capped" at 6x to 73x: measure on an idle GPU, speed up the step where possible, and only offer speeds the dish can reach (relabel or adapt).
- T9 Unexplained sandbox controls (Stress test, Compare with the MST, stencil field); tooltips or first-use hints.
