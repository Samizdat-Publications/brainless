# Antigravity reference build: what to learn from it

On 2026-11-19 Stewart ran Google Antigravity (Gemini 4 Neon High, swarm of 9 agents) on a single prompt with the same design docs and papers. Its output lives outside this repo at `C:\Users\stewa\Documents\Claude\Brainless-Antigravity` (read only, never copy code from it into this repo; ideas and layout are fair game). This note records what it does well, where it falls short of our plan, and what we adopt.

## What it built (round 1)
- Levels 1 to 3 playable start to finish, a Level 4 Highways preview, Sandbox, four views (Bench, Macro, Light Box, Microscope), a lab notebook menu and journal, results plates, a PNG poster export, procedural Web Audio with tape-recorder voice memos (browser speech synthesis for the words).
- Stack: React 19, raw WebGL2 shaders, a CPU simulation (52,000 Jones agents on a 320 by 320 grid) coupled to a CPU Tero solver.
- Its report claims D2 5 of 5 and D3 5 of 5, and 20 of 20 unit tests.

## Worth adopting
1. **Results plate layout** (`screenshots/08-tokyo-results-plate.png`): Fig. 1 shows your network and the real one side by side on the same map; Fig. 2 shows each metric (TL, MD, FT) as a horizontal axis with the published Physarum band shaded, a diamond for the real rail value and a dot for your run; small stat cards (alpha, sea crossings, nodes linked); a paper card with the full citation; a stamp ("Beats JR rail, 2 of 3"). Use this as the starting layout for our M3 S4 stub and the M4 SVG journal plate.
2. **In-run guidance card**: a small notebook card top left with the phase name (CONSOLIDATION, CONVERGED, READY) and one line of plain-English status plus a single action button ("Evaluate Results"). Cheap, clear, and it narrates the science while it happens.
3. **HUD furniture**: lab timer with speed chips (pause, 1x, 10x, 100x, 1000x), view switcher with key hints, overlay pills (Real Rail, MST, Delaunay, Gabriel, RNG, Light Mask, Slime Trail, City Labels), and the tool tray as physical objects with hotkeys. Matches our DESIGN; their arrangement is a good reference.
4. **A visual-verifier pass that writes a numbered defect list** (clipped buttons, overlapping toasts, console errors, stray tubes, hidden food under gel) and a second round that signs each one off. Our critic loop should produce the same kind of concrete list, not just scores.
5. **Bench mood**: night window with rain and bokeh behind the dish on a light box, a notebook page beside it. Good composition reference for SF1 and the M2 bench gray-box.
6. **Microscope view composition** (Stewart's screenshot, 2026-11-19): a round eyepiece vignette, one tube filling the frame with a darker cortex wall and a granular endoplasm of bubbles and particles at several depths (some defocused), a reticle scale, and a small readout ("STREAMING << 114 um/s, 100 um, 40x PHASE") whose arrow flips with the shuttle direction. A good target for our M7 microscope; ours should add real reversal timing from the oscillator, depth of field on the particles and a speed taken from the solver's flow in the clicked tube.
7. **Microcassette voice-memo framing** (clicks, hiss, waveform, transcript): keep it for our PI memos, with ElevenLabs voices instead of browser speech.

## Where it falls short (and where ours must be better)
1. **The detectors do not measure the slime the player sees.** D2 and D3 run the Tero solver directly on a prebuilt graph: a hand-labeled maze graph whose edges are tagged `alpha1`, `alpha2`, `beta1`, `beta2`, `dead_end`, and a jittered planar mesh over the Kanto nodes for Tokyo. Agents are even seeded along the solver's corridors. That makes the result close to guaranteed (all five maze seeds give the same 77.0 mm route and the same retraction step). Our plan (PLAN 2.4, TECH 2.4) is stricter and stays: D2 and D3 measure the network extracted from the visible thickness field, and the solver only guides the agents.
2. **The slime look**: at 320 by 320 the gel reads as smooth painted strokes with soft halos. There is no translucent fan front, no glossy wet highlight, no fine lace at the margin, and no thickness variation along tubes. The M0 spike runs 1M to 4M agents on a 2048 by 2048 field in under 1 ms of GPU time per step, so we have about 40 times the resolution to spend on exactly this. The slime look is our clearest win; M2 must make it obvious at a glance.
3. **Maze geometry** does not resemble the Nakagaki 2000 maze figure; it is a generic maze with the four route lengths assigned. Ours must follow the paper's layout (SCIENCE_NOTES Level 2).
4. **Light masks** are drawn as outlined cyan shapes rather than light falling on agar. Ours should read as real light (soft edges, the light-box glow).
5. **Scale and honesty of performance**: the CPU sim caps resolution and agent count; we hold the plan's WebGPU path (D-002, D-017).

## Net
Antigravity is ahead on breadth right now (three levels playable on day one). We are ahead on the engine (GPU sim at 40 times the resolution, verified three.js integration) and on scientific honesty (detectors on the visible network). The things to take from it are UI layout ideas, the defect-list review habit, and the bench mood, all slotted into M2, M3 (S4 stub) and M4.
