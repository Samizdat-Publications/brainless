# BRAINLESS: thinking bigger than the nine experiments (proposal, 2026-11-19)

**Status:** Stewart adopted picks 1 to 3 on 2026-11-19 (Beat the Mold, the toy box, dye tracer and stress testing); see DECISIONS D-018 and `handoff/DESIGN.md` section 6b. The rest stays on the later list.

Stewart, after playing the Antigravity build: keep the scenarios that play themselves out, but think much bigger about what a petri dish and the ability to add or manipulate things in it can become. This is a menu, not a plan. Nothing here changes `handoff/DESIGN.md` until Stewart picks. Science claims marked (verify) get checked and written into `docs/SCIENCE_NOTES.md` before any of them ship.

## The big idea: the dish is a toy, the mold is a material
The campaign answers "can it do what the papers say?" The bigger game answers "what will it do if I...?" Every object you drop in the dish changes a field the mold reads (food, light, water, heat, chemicals, electricity, walls), and our engine (millions of agents on a 2048 squared GPU field, several dishes at once via lanes) can show the consequences in real time and at full beauty. That makes BRAINLESS three things at once: a science replay, a sandbox toy, and a puzzle game, all on one dish.

## A. Things you can do to the dish (the toy box)
1. **Laser pointer.** Sweep a bright dot across the agar; the mold flinches and flows away from it. Herd it like a cat in reverse. Blue light repels far more than red, which is real (verify the action spectrum), so the toy box gets colored filters.
2. **Stencils and images.** Lay a stencil, a printed map, or any picture under the dish: brightness becomes light (repels) or food density (attracts). Upload a photo or type your name and watch the mold trace it. A screenshot magnet.
3. **Pipette art and agar sculpting.** Draw wet trails (humidity highways), cut channels in the agar, add agar islands and bridges, pour a second agar layer with a different recipe (oat agar feeds, plain agar starves).
4. **Tilt and tap.** Tilt the dish and water pools to the low side (humidity gradient). Tap the bench and the shuttle streaming stutters and resets (verify the response to mechanical stimulation).
5. **Objects from the junk drawer.** A copper coin (toxic halo), glass beads (obstacles that bend light), a sugar cube (dissolving attractant gradient), salt, an ice cube that melts into a cold, wet patch, and toy bricks as walls. Each one is just a field painter, so new objects are cheap to add.
6. **Dye tracer.** Drop food coloring on a tube and watch the color travel through the network and slosh back and forth with the shuttle streaming. This shows the transport that makes the network work. Real science: Alim et al. 2017, *PNAS*, flow carries the signal that food was found (verify the details).
7. **Electrodes and a battery.** Place two electrodes; the mold migrates in the electric field (galvanotaxis, verify the direction and strength) and a tube that connects two contacts closes a circuit and lights a tiny LED. This leads into section C.

## B. Things living in the dish with it
1. **Contamination.** Leave the lid off and a blue-green mold colony or a bacterial lawn starts spreading. Some it eats, some it avoids, some outcompete it. Sterile technique (flame the loop, close the lid, work near the burner) becomes a light skill layer, and contamination is a natural "event".
2. **Rival plasmodia.** Two strains in one dish: compatible strains fuse, incompatible ones avoid each other and carve up territory (somatic incompatibility, verify). That gives **Slime Wars**: you and an AI strain (or a friend on the same screen) race for oats using only placement and light.
3. **Stress testing the network.** After a network forms, attack it: cut a tube, drop salt on a junction, flood a region with light. Watch it reroute and see the live fault tolerance number. The same works on real maps: "close this bridge and see how the mold reroutes Ohio".

## C. Puzzles: the mold as a computer
1. **Route puzzles with par scores.** A dish, fixed targets, and a limited tool budget (3 oats, 2 light blocks, 1 wall). Connect A to B to C with the least tube length, the fastest time or the most robust network. Each puzzle has a par, plus a histogram of everyone's (or your past) solutions, Zachtronics style.
2. **Slime circuits.** Electrode pads, LEDs and "logic boards": guide tubes so that the right LEDs light. Build an AND gate, then an adder. This is a real research field (Adamatzky's *Physarum Machines*, 2010, slime mold logic gates, verify specifics), and it is the most original puzzle hook we have.
3. **Delivery and salesman problems.** Visit every city once (Aono and colleagues used amoeba with light feedback to approximate the traveling salesman problem, verify). Steiner trees, shortest tours, evacuation routes.
4. **Beat the Mold.** On any map (Tokyo, Map Lab regions, puzzles) the player draws their own network with a pen tool, and the mold builds its own on the same cities. Both are scored on cost, efficiency and fault tolerance, side by side. Human versus brainless. High replay, cheap to build (we already compute the metrics), and it makes the science personal.

## D. Many dishes: be the scientist
1. **The rack.** Lanes already let one GPU run 16 or more dishes at once. Show them as a rack of small dishes on a shelf.
2. **Design your own experiment.** Pick a variable (light level, food ratio, temperature, strain), the replicate count and the measurement. The rack runs every replicate in parallel, and the notebook plots the result with error bars and a plain-English verdict ("12 of 16 stressed molds chose faster; the difference is unlikely to be chance"). This is a classroom tool and a real teaching moment about replication.
3. **Breed a strain.** Each strain is a small genome (sensor angle, turn rate, speed, appetite, light sensitivity, tint). Run a rack, keep the best dishes, fuse or mutate them, and run the next generation. Over a few generations you have bred a maze specialist or a coast hugger, with a family tree in the notebook.

## E. Creative and social
1. **Slime music.** A scan line sweeps the dish like a record; where it crosses tubes, notes play, with pitch from position and loudness from thickness, and the shuttle streaming adds a slow tremolo. Real precedent: Eduardo Miranda's Physarum biocomputer music (verify). Your network literally is a song, and it exports with the time-lapse.
2. **Mail a sclerotium.** Real labs and suppliers ship Physarum as dried sclerotia on filter paper. So the Blob can be "dried" into a small file or a code that a friend "rehydrates" in their own game. Fuse a friend's blob with yours and its learned habituation transfers (Vogel and Dussutour 2016, already in level 7). Asynchronous, social, and no servers needed.
3. **Living day and night.** The Blob's dish sees your real local daylight (light repels), so it hides by day and explores at night. Optional, but it makes the pet feel alive.
4. **Metro Lab.** A Map Lab preset pack of the world's subway and rail maps: London Underground, the New York subway, Paris Metro, Moscow. "Does the mold reinvent the Tube?"

## F. The lab around the dish
Pour your own agar from a recipe, an incubator dial for temperature and humidity, a scale that weighs the plasmodium, a ruler and stopwatch for measurements the notebook records, and a light timer. Light management at most: equipment as satisfying physical objects, not a spreadsheet.

## Recommendation: what to adopt, and where it lands
Ranked by fun per unit of work, given the engine we are building:

| Pick | Why | Lands in | Engine cost |
|---|---|---|---|
| 1. Beat the Mold | Instant replay value, makes the science personal, reuses M3 metrics | M4 (Tokyo first), Map Lab in M6 | Low: pen tool plus scoring |
| 2. Toy box: laser, stencils and images, junk-drawer objects, tilt | Turns Sandbox from "all tools" into a toy; huge screenshot value | M5 or M6 | Low: each object paints fields core already has |
| 3. Dye tracer and live stress testing | Shows the transport and the rerouting, our engine's strongest visuals | M5 | Medium: needs a flow field from the consolidation solver (M3) |
| 4. Slime circuits puzzle campaign | Most original hook; a second campaign after the nine experiments | New milestone after M7 | Medium: electric field plus puzzle framework |
| 5. Rack, experiment designer, strain breeding | Uses lanes, unique, classroom-worthy | New milestone after M7 | Medium: UI and stats, the GPU side is already lanes |
| 6. Mail a sclerotium and slime music | Social and creative reach | M7 (Blob) and M8 (audio) | Low to medium |
| Later | Slime Wars, contamination, Metro Lab, agar recipes | v1.1 | Medium |

**What changes now, in M1, so none of this is blocked later:** the field system stays generic (any number of named scalar fields, painted by objects through one "field painter" interface); the light field takes color (an action-spectrum weight per channel); an optional electric potential field and a dye field are slots in the field table even if empty; strains are a parameter genome rather than hand-written presets; and lanes support different parameters per dish. These are design choices in core, not extra work.

## Questions for Stewart
1. Which of the picks go into v1, and is a second campaign (slime circuits) a v1 goal or a post-launch update?
2. Is "Beat the Mold" worth pulling into M4 next to the first levels? (Recommended: yes.)
