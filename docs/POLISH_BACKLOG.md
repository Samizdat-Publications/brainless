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
- E1 Results plate: remove "scored by the same detector the QA harness runs"; plain in-world wording.
- E2 Tape timer clipped ("0:09 / 0:0"); fit the player row.
- E3 Contradicting numbers: path ratio below 1.00 (102 mm vs 107 mm shortest), hours "you 1.0" vs "paper 8.0" while the PI says "right on schedule", 95% vs 97% dead ends. One source of truth; VO reaction chosen from the same values.
- E4 Fig 1a draws a route and stubs that do not match the score; draw what was scored.
- E5 "1 ROUTES LEFT" plural; alpha and beta as Greek letters with subscripts.
- E6 Maze food step: highlight the two exit drop zones with ghost blocks and snap; prompt says "food block", not "oat".
- E7 Food blocks are flat beige rectangles that pop in; textured translucent agar blocks with soft shadow and a placement animation.
- E8 Per-mode tool tray and overlay pills: show only what the experiment uses; exactly one selected tile; hotkeys in tray order; no wrapped labels.
- E9 Brief transcript repeats the brief paragraph; brief cards cover the whole dish.
- E10 Experiments list: one subtitle style, fits without a scrollbar, completion and medal per row.
- E11 Player agency (Gemini): levels feel like "click twice and fast-forward". Add at least one meaningful decision or constraint per level where the paper allows it (design note first).

## T3 Map Lab and Beat the Mold
- M1 Real roads overlay is stair-stepped; draw smooth anti-aliased vector polylines (both critics, M6 gap).
- M2 Headline score drops from 67% to 51% while "judged on day one: 67%"; the judged score is the headline, live value secondary.
- M3 Panel hour does not match the clock (26 vs 28:56, 47 vs 46); one clock and rounding.
- M4 Poster export: progress, then a preview of the poster with save; say where it went.
- M5 Jargon: one-line tooltips for MST, Gabriel, RNG, Delaunay, Cost, Travel, Fault tolerance, STL relief, saying whether higher or lower is better.
- M6 Region reads as a shadow: crisp outline and faint geography.
- M7 Picker: daily and preset selections move a marker on the world map; styled scrollbar.
- M8 Duplicate road toggles (Motorways and Real roads).
- M9 Beat the Mold on any Map Lab region (PLAN M6 task 7b, moved to M8).
- M10 Town labels crowd in clusters (M6 gap).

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
- T1 Food dye shows no visible ink; a clear blue pulse travelling along tubes (both critics). **Fixed (5b31f5a):** the gel shows dye by its concentration (readable as it dilutes), a deeper blue with a faint lift under the lamp, a 3 mm drop with more dye, and a dish label.
- T2 Salt crystals nearly invisible; larger, brighter, with a dissolution ring. **Fixed (5b31f5a):** the Salt tool now lays a pinch of bright halite grains with a contact shadow and a brine ring that spreads and fades with the repellent (render/food.ts SaltMarks).
- T3 Projector light reads as a blurry beige capsule, sugar leaves a grey smudge; each effect gets a clear identity and a label while active. **Fixed (5b31f5a):** crisp cool-white light pool with a bright rim; sugar leaves an amber syrup gradient that fades, no dark dot; light, salt, dye and sugar get a paper label on the dish while active.
- T4 Oats too large, hard-edged, overlap and slip under the tray; scale, contact shadows, placement rules. Sugar cube too big and floating. **Fixed (5b31f5a):** oats drawn about 8 mm (OAT_SCALE 3.3), alpha-to-coverage edges, contact shadow offset away from the lamp; tweezers and tablets refuse spots on other food, over the rim or under the HUD (a toast says why). Sugar cube 7 mm, seated in the gel with a wet foot and a shadow.
- T5 Toy box opens over the tool tray; dock it above; tooltips and info cards never overlap panels; one info surface at a time. **Fixed (5b31f5a):** starts closed, docked above the tray, height bounded under the top-right panels (scrolls inside); tool cards and the toy caption hide their tile tooltips; a clicked tile no longer keeps its tooltip by focus; brighter text at the drawer bottom.
- T6 Bench and Light box chips both highlighted; mutually exclusive or a separate toggle. **Fixed (5b31f5a):** Bench, Macro and Microscope are one exclusive group; Light box is a separate dot switch with its own tooltip.
- T7 Status line contradicts the dish (claims 7 of 11 oats while it shrinks); drive it from the visible network. **Fixed (5b31f5a):** counts the oats it is feeding on now (nutrient falling over the last sim half hour), eaten-out oats, and a shrinking mass (PULLING BACK, EATEN OUT and SEARCHING phases).
- T8 Speeds 100x and 1000x run "capped" at 6x to 73x: measure on an idle GPU, speed up the step where possible, and only offer speeds the dish can reach (relabel or adapt). **Fixed (5b31f5a, 0f59c95):** GPU-timestamp per-frame sim budget, honest chips (only reachable speeds; the top chip reads what it achieves), qa:speed; table in docs/evidence/m8/speed.md. Still open: the Sandbox step itself (about 1.8 ms) is not cheaper.
- T9 Unexplained sandbox controls (Stress test, Compare with the MST, stencil field); tooltips or first-use hints. **Fixed (5b31f5a):** Stress test and stencil tooltips say what they do, the MST action reads "Show the shortest network (MST)", overlays that do not apply on the dish are hidden instead of greyed out.
