# BRAINLESS: Game Design

> **It has no brain. It just redesigned Tokyo's rail network.**

A gorgeous, scientifically faithful slime mold lab. You keep a living *Physarum polycephalum* on your bench, recreate the famous published experiments that made it a scientific celebrity, then turn it loose on any map on Earth and see whether it out-engineers the real road and rail networks.

---

## 1. Pillars

1. **Real science, really reproduced.** Every campaign level is a published experiment. The results screen compares your run to the paper's actual finding.
2. **Gorgeous by default.** It looks like macro photography of a real dish: glossy yellow gel, pulsing tubes, condensation on the lid, shallow depth of field. A random screenshot should look like a nature-documentary still.
3. **Your blob.** You own one persistent organism that lives across sessions, has a name and a history, goes dormant if neglected (it never dies), and shows a time-lapse of what it did while you were away.
4. **Shareable.** One button makes a time-lapse MP4/GIF, a print-quality poster, or an STL relief of your network for 3D printing.

## 2. Tone and setting

A university biology lab late at night. A desk lamp, a light box, rain on a dark window, the hum of an incubator. It's quiet and curious, a small-wonder mood, not eerie (eerie belongs to ACCESSION). No humans are on screen. The lab's PI leaves you **voice memos** (a designed voice: warm, dry wit, clearly delighted by this organism) that brief each experiment and react to your results.

## 3. Core loop

```
Brief (voice memo + paper card) -> Set up the dish (place food, light, barriers)
   -> Run (time-compressed, intervene with tools) -> Results (your network vs the paper vs real world)
   -> Unlock (equipment, strains, the next experiment) -> back to your Blob / Map Lab
```

One experiment run takes 3 to 8 minutes of real time. Simulated time is shown on a lab clock (for example "Hour 26").

## 4. Modes

| Mode | What it is | Hook |
|---|---|---|
| **Experiments** | A campaign of 9 levels recreating published studies (section 5) | "Can you get the result the scientists got? Can you beat it?" |
| **Map Lab** | Pick any region on Earth. Cities become oat flakes, terrain becomes light (the mold avoids light), and the mold builds a network. Overlay the real highways/rail and compare scores. | "Let it design Ohio's interstates." The daily challenge uses a seeded random region each day. |
| **The Blob** | Your persistent pet dish. Feed it, name it, watch it explore. If neglected it dries into a sclerotium (dormant) and revives with water. On return: a "while you were away" time-lapse. | Emotional attachment plus a reason to come back |
| **Sandbox** | Every tool unlocked, multiple dishes, any parameter, plus the toy box (section 6b) | Free play and screenshot factory |
| **Beat the Mold** | On any map (Tokyo first, then any Map Lab region) you draw your own network with a pen tool while the mold grows its own on the same cities. Both are scored on cost, transport efficiency and fault tolerance, side by side, with personal bests. | "Human versus brainless." Adopted 2026-11-19 (DECISIONS D-018). |

## 5. Experiments campaign (v1: 9 levels)

| # | Level | Based on | Setup | Player's job | Success measure | Unlocks |
|---|---|---|---|---|---|---|
| 1 | **First Contact** | Basic Physarum foraging biology | A sclerotium on fresh agar, a few oats | Revive it with water, feed it, watch the fan front and the tube network form | It reaches 5 oats and forms a connected network | Tweezers, pipette, light box |
| 2 | **The Maze** | Nakagaki, Yamada and Toth (2000), *Nature*, maze-solving | A plastic maze. The mold fills it, then food goes at two exits | Place the two food blocks, then wait (or speed it up) | The final tube follows the shortest route (within 1.05x optimal) and dead ends retract | Maze editor |
| 3 | **Tokyo** | Tero et al. (2010), *Science*, "Rules for biologically inspired adaptive network design" | 36 oats at the paper's city positions around Tokyo, with light masking the sea and mountains as in the paper | Optionally adjust the light mask, then run | Compare to the real rail network on cost (total length vs MST), transport efficiency and fault tolerance. Medal tiers: "Matches JR", "Beats JR on 2 of 3", "Beats JR on all 3" | Light projector, network overlay |
| 4 | **Highways** | Adamatzky and colleagues, "Bioevaluation of World Transport Networks" (motorway networks of many countries) | Pick from UK, USA, Germany, Italy and more. Major cities become oats | Run, then toggle overlays: real motorways, MST, Gabriel graph, relative neighborhood graph | A similarity score to the real network, plus the 3 metrics | Map Lab mode |
| 5 | **Memory Without a Brain** | Reid et al. (2012), *PNAS*, the mold uses its own slime trail as external spatial memory | A U-shaped trap between the mold and food | Run on fresh agar, then on agar pre-coated with slime | Escapes the trap far more often on fresh agar than on pre-coated agar | Extracellular slime visualization |
| 6 | **The Balanced Diet** | Dussutour et al. (2010), *PNAS*, nutrient balancing | Food blocks with different protein:carbohydrate ratios | Arrange foods, then predict where it will settle | Its intake converges near the paper's preferred ratio (about 2 protein : 1 carb) | Food tablet set |
| 7 | **Learning to Ignore** | Boisseau, Vogel and Dussutour (2016), habituation to quinine/caffeine; Vogel and Dussutour (2016), learning transferred by fusion | A bitter bridge between the mold and food, over several "days" | Train one mold across days, then fuse it with a naive one | Crossing delay drops across days, and the fused naive mold crosses like a trained one | Scalpel and fuse tool |
| 8 | **It Saw That Coming** | Saigusa et al. (2008), *Physical Review Letters*, amoebae anticipate periodic events | Periodic cold/dry pulses at a fixed interval | Set the interval on the environment controller, then stop the pulses | It slows down at the expected pulse time even after the pulses stop | Environment controller |
| 9 | **Haste Makes Waste** | Latty and Beekman (2011), speed vs accuracy under stress | A choice between food patches of different quality, with and without light stress | Add or remove stress | Stressed molds decide faster but choose the better patch less often | Strain selector |

**Results screen for each level:** a figure in the visual style of a journal paper plot showing your result next to the paper's result, plus a one-paragraph plain-English "what the scientists found" card, plus the PI's voice memo reacting to how you did (3 variants per level: matched, beat it, missed it).

> Accuracy note: the paper summaries in-game must be written fresh in plain English, with citations on the card. Before finalizing a level, re-check the paper's actual reported numbers and setup. Where Claude Code cannot verify a number, the card says "approximately" and the source is logged in `docs/SCIENCE_NOTES.md`.

## 6. Tools (unlocked over the campaign)

| Tool | Effect |
|---|---|
| Tweezers / oat flake | Place food (oats in several sizes) |
| Food tablets | Protein:carb ratio food, color-coded |
| Pipette | Water (revives the sclerotium, raises humidity locally) |
| Salt crystal | Repellent field |
| Bitter bridge (quinine / caffeine agar strip) | Repellent the mold can habituate to |
| Light projector | Paint a light mask. Light repels the mold. Load masks from terrain data. |
| Heat / cold plate | Regional temperature (growth speed) |
| Environment controller | Schedule periodic pulses (level 8) |
| Scalpel | Cut tubes or split the plasmodium in two |
| Fuse | Merge two plasmodia (they share learned habituation) |
| Maze / barrier editor | Place plastic walls |
| Camera: time-lapse, photo mode, microscope | Capture and inspect |

## 6b. The toy box and live experiments (adopted 2026-11-19, DECISIONS D-018)
The dish is a toy and the mold is a material: every object changes a field the mold senses, so players can ask "what will it do if I...?" Science claims marked (verify) get checked into `docs/SCIENCE_NOTES.md` before they ship.

| Toy | Effect |
|---|---|
| Laser pointer | A bright dot you sweep across the agar; the mold flinches and flows away. Colored filters: blue repels far more than red (verify the action spectrum). |
| Stencils and images | Lay a stencil, printed map or uploaded photo under the dish: brightness becomes light (repels) or food density (attracts). Type your name and watch it trace the letters. |
| Junk drawer objects | Copper coin (toxic halo), glass beads (obstacles), sugar cube (dissolving attractant gradient), ice cube (melts into a cold, wet patch), toy bricks (walls). Each is a field painter plus a little behavior. |
| Tilt and tap | Tilt the dish and water pools to the low side (humidity gradient); tap the bench and the shuttle streaming stutters and resets (verify the response to mechanical stimulation). |
| Dye tracer | Drop food coloring on a tube and watch it travel through the network and slosh back and forth with the shuttle streaming. Shows the transport that makes the network work (Alim et al. 2017, verify details). Needs the flow field from the consolidation solver (M3). |
| Stress test | After a network forms, attack it: cut a tube, salt a junction, flood a region with light, and watch it reroute while a live fault-tolerance readout updates. Also on real maps: "close this bridge and see how the mold reroutes". |

## 7. The organism's repertoire (what the player should be able to see)

- An advancing **fan-shaped front** with fine mesh, thickening into **tubes** behind it.
- **Shuttle streaming:** a visible pulse travels through the tubes and reverses direction about every minute (sped up with time compression).
- **Network optimization:** redundant tubes thin out and fade, while efficient routes thicken.
- **Retraction** from depleted food, leaving a translucent **slime trail** residue.
- **Light avoidance**, plus faster and noisier decisions under light stress.
- **Habituation** and **transfer by fusion**.
- **Anticipation** of periodic events.
- **Sclerotium:** dries into an orange-brown crust when starved and dry, and revives with water.
- **Sporulation (rare, beautiful):** when starved and exposed to light for a long time, it forms stalked fruiting bodies. This is a hidden achievement ("It bloomed") and a photo-mode magnet.
- **Splitting and fusing:** cut it and you get two individuals. Put them together and they merge.

## 8. Progression

- **Equipment** unlocks through the campaign (table in section 5).
- **Strains:** organism presets with different exploration/exploitation tendencies, growth speed and color tint (from bright yellow to deeper orange). You earn one per medal tier. Each strain shows a short field note explaining what is different.
- **Lab notebook:** every discovery (detected automatically, see QA.md) gets a notebook page with a captured image from your own run.
- **Medals:** each level has 3 tiers. Map Lab keeps a personal-best leaderboard per region.

## 9. Camera and views

| View | Description |
|---|---|
| **Bench** | A 3/4 view of the dish on the bench with lamp, notebook and rain-streaked window in soft focus. The establishing shot. |
| **Macro** (main play view) | Top-down through a macro lens. The dish edge falls into depth of field, with subtle chromatic aberration at the frame edge. Smooth zoom and pan with spring easing. |
| **Light box** | The same top-down view but backlit from below. The network glows like stained glass. Toggle with one key. |
| **Microscope** | Click any tube to zoom into it. You see streaming particles flowing and reversing. Purely visual, and very satisfying. |

## 10. UI

- The lab notebook is the main UI metaphor: graph paper, typed index cards, tape, pencil annotations, all with consistent texture from ART_BIBLE.
- The tool tray sits along the bottom as physical objects (tweezers, pipette, salt shaker) that you pick up. Icons are small realistic renders, not flat icons.
- The time control is a lab clock with 1x / 10x / 100x / 1000x speeds. Simulated time is always visible.
- There are no floating health bars or game-y HUD. Numbers appear only on the results figure and as notebook annotations.

## 11. Sharing (v1)

- **Time-lapse export:** MP4 (WebCodecs) or GIF, with the last N simulated hours compressed into 10 to 30 seconds.
- **Poster export:** a high-res (4K or larger) PNG of the network on a clean background with the region name, network score and date, in a scientific-plate layout.
- **STL relief export** (Map Lab and Blob): the tube network as a raised relief on a base plate, sized for a typical consumer printer bed, with minimum line width suitable for FDM printing. Units are mm.

## 12. Out of scope for v1

- Multiplayer or shared dishes
- Other slime mold species
- Mobile/touch-first controls (touch should work but is not tuned)
- Real-world data fetching at runtime (all map data ships preprocessed with the game)
