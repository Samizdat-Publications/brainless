# BRAINLESS: showcase shot plan

What to film to show BRAINLESS off on samizdatpublications.com and its own landing page. This is the plan only; the clips get cut when the site redesign is ready, following `C:\Users\stewa\Documents\Claude\samizdat-site\docs\SHOWCASE-MEDIA.md` (hub film and poster) and the kit's `SHOWCASE.md` section 4 (landing clips).

Everything here is captured from the real running build by script (the `tools/qa/look.mjs` actions: `run`, `view`, `lb`, `zoom`, `fruit`, `frames`; `qa:dye`; `toybox-shots.mjs`; the level playthrough), never by hand. Nothing is a mock-up.

## What makes BRAINLESS look good on a small plate

- Gold and amber gel on dark agar: high contrast, reads at 200 px wide.
- Things visibly changing: a fan front advancing, tubes thickening and dying back, ink flowing, stalks rising.
- The "it did that without a brain" reveal: the mold's network next to the real Tokyo rail.
- Avoid for the hub film: the notebook UI, HUD, tool tray, toy box drawer and any text (the site film must be clean). UI shots belong on the landing page only.

## 1. The hub film (one scene, 12 s, 2560 x 1440, loops)

Ranked candidates. The subject must stay in the centre 60% of the width.

| Rank | Scene | Why | How | Loop |
|---|---|---|---|---|
| 1 | **The front.** Macro, low angle: the fan-shaped front pours across dark agar toward an oat flake, veins converging into glowing trunks behind it, the shuttle-streaming pulse running through them. Slow push in. | The single most striking image the build makes (the M2 S2 look). Moves from frame one, gold on near-black, one clear subject. | `preset=growth`, `run` to about 900 steps, `zoom` about 3.4 on the front, then frames at high time compression while the camera eases in. | Record 13 s, dissolve the last second into the first (no black). |
| 2 | **Tokyo, lit from below.** Light box view: the finished Tokyo network glowing like stained glass, the sea masked dark, a slow drift across Kanto. | Instantly reads as "a map", the project's headline claim. | `preset=tokyo`, run to the settled network (about 6000 steps), `lb` on, slow pan. | A slow pan that returns to its start. |
| 3 | **Fruiting bodies rising.** Macro close-up: stalks push up from a network's junctions and the dark heads swell. | Surprising and alive; nobody expects a slime mold to do this. | `preset=growth`, `fruit` at junctions, zoom about 6, film the grow (5 s per body, staggered). | Weak: the growth does not loop. Use as a landing clip instead. |

Recommendation: **rank 1 for the film, its first frame as the poster.** Rank 2 is the fallback if the front reads too abstract at 200 px.

## 2. Landing page: one short clip per feature

Same pattern as the other Samizdat landing pages: one muted 6 to 10 s loop per section, 1280 x 720, under 8 MB, plus a poster frame. UI is allowed here where it is the feature.

| # | Feature clip | What it shows | Source |
|---|---|---|---|
| 1 | Hero: the front | as the hub film | look build, growth preset |
| 2 | Tokyo vs the real rail | the network settles, then the real rail overlay fades in over it; the results plate numbers beside it | `preset=tokyo&ov=rail`, plus the S10 results plate |
| 3 | The maze | food at both exits, the tubes in the dead ends retract until one shortest path is left (time-lapse) | `preset=maze` (S5) |
| 4 | Highways | the UK grown from city oats against the real motorways | Highways level, UK |
| 5 | Food dye | a drop of blue ink sloshing back and forth along the tubes with the streaming and spreading far faster than diffusion | `qa:dye` scene, close Macro |
| 6 | Stress test | a scalpel cut through a trunk, the network re-routes and heals, the fault tolerance readout falls and recovers | Sandbox, stress panel open |
| 7 | Sleep and revival | food gone and agar dry: the network shrinks to a crusty sclerotium; a pipette of water and it flows back to life | Sandbox (pipette), D9 behavior |
| 8 | Fruiting bodies | stalks rising at the junctions of a starved, lit network | S8 setup |
| 9 | Learning to ignore | trained and naive molds, the bitter bridge, the fuse that passes the habit on (level 7) | level playthrough |
| 10 | Toy box | the mold flowing around a copper coin; a laser pointer with coloured filters pushing it back | `toybox-shots.mjs` |
| 11 | The bench at night | the dish under a desk lamp, rain on the window, the lid misting (establishing shot) | `view=bench` (S1) |
| 12 | Beat the Mold | drawing your own Tokyo network with a pen and being scored against the mold | `play-beat` flow |
| 13 | The lab notebook | main menu and a results plate (UI) | S9, S10 |

A 30 to 45 s teaser cut (landing hero or a trailer) in this order: 11 bench, 1 front, 3 maze, 2 Tokyo reveal, 5 dye, 6 stress cut, 7 revival, 8 fruiting, end on the Tokyo light box. Each beat 3 to 5 s, hard cuts, no text over the picture (the page carries the words).

## 3. A 3D model for the home stage (.glb under 4 MB)

| Rank | Model | Notes |
|---|---|---|
| 1 | **A grown network frozen in its dish.** The mold's real Tokyo (or growth) network baked from the gel height field into a mesh: amber, translucent, thicker trunks standing taller, sitting on agar in a glass petri dish. | The project's own output as an object, recognisable at a glance, and it reuses the planned M6 network export (STL). Needs a small export script (height field to mesh, decimate, meshopt or Draco) plus the dish glass; fits well under 4 MB. Not built yet. |
| 2 | Fruiting body cluster | `assets/fruiting/fruiting.glb` exists (199 KB, Blender procedural, 3 variants). Small and ready, but reads as "berries on sticks" without the network around it. |

Recommendation: rank 1, built when the site is ready to take models.

## 4. Before filming, worth fixing

- Fruiting-body stalks lean far over in Macro (they should stand up); fix before they get a close-up.
- No microscope view yet (S6 is planned), so no cytoplasm streaming close-up.
- A film capture tool with a virtual clock (frame by frame, like Hearthfall's `tools/showcase/film.mjs`) does not exist yet; the `fable-showcase` skill covers it when the time comes.
