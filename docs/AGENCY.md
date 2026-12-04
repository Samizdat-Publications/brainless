# Player agency in the Experiments (POLISH_BACKLOG E11)

The blind critic (round r00, Gemini) found the levels play like "click twice and fast-forward". This note proposes one meaningful decision or constraint per level, each one true to the paper the level recreates: the decision must be one the scientists also faced, or a variable the paper itself varied, so a good player choice and the published result point the same way. Medals stay judged by the level's detector on what grew on the agar.

Status: **built** (in the game now), **exists** (the level already asks for it), **proposed** (not built; why and what it needs).

| Level | Decision or constraint | True to the paper because | Status |
|---|---|---|---|
| 1 First Contact | Where and how much to water the sclerotium; the clock waits until the player revives it. Gold asks for a lean network early. | A sclerotium revives only where water reaches it (Nakagaki and Guy 2008). | exists |
| 2 The Maze | **When to put the food in.** From hour 2 the exits glow and the player may set the blocks down with the tweezers while the pieces are still fusing; the guidance card counts the pieces still separate (colonies holding 5% of the mold or more). The clock still holds at hour 4 if they wait. The scenario's food event moves to the placement step, and the dead-end peak window (`d2PeakFrom`) with it. | Nakagaki, Yamada and Toth waited until the pieces had fused into one organism filling the maze before the food went in. | built (E13): sweeps `d2-maze-food-h2` 5 of 5 and `d2-maze-food-h3` 5 of 5 pass D2; in the model an early start costs nothing, so the brief says the paper waited rather than that early food fails |
| 2 The Maze | Drop zones and snap: the player sets each block on its exit by hand (ghost blocks show where), instead of a click anywhere. | The paper's blocks sat at the start and end of the maze. | built (E6) |
| 3 Tokyo | **A budget of light: three strokes with the projector**, laid as mountains or lakes the network must route round. The guidance card counts the strokes left; the result card reports how many were used. Light can make the network cheaper or tougher, or cut a town off and fail D3. | Tero et al. lit the sea and lakes to keep the mold on land, and in some runs graded the light by altitude for mountains (SCIENCE_NOTES, Level 3); light as geography is the paper's own lever. | built |
| 4 Highways | Which country, and two strokes of light to close a pass or protect a coast (projector already on the tray, no budget yet). | Adamatzky's per-country papers each chose their own lit regions. | built (E13): two strokes, the Tokyo code; the default run uses none, so D12 is unchanged (`d12-uk`, `d12-usa`) |
| 5 Memory | **Where the start piece sits inside the U-trap**, picked on the brief: the paper's start zone (0.52) or near the mouth (0.64). An 'against the wall' option (x 0.45) was built and dropped for 1.0: after the M8 organism changes its scenario passed 3 of 5 in two batches (D-026). Applied before the first step by seeding every lane again exactly as the scenario build does, at the new x (a first try that reset each lane and repainted the coating ran weaker, fresh 3 of 10 at the wall, and was dropped). | Reid et al. started a 1 mm piece in a start zone inside the trap, so the glucose gradient drew it into the base; how deep it starts sets how far it must back out. | built (E13): `d4-start-wall` 5 of 5 (fresh 5 to 9 of 10, slower, median escape about 2.5 to 4 times the zone's), `d4-start-mouth` 4 of 5 (fresh 9 to 10 of 10, coated 3 to 5, ratio 2.0 to 3.3; the fifth seed ratio 1.67, a fail: near the mouth a run fails about one time in five, which is the point the option makes) |
| 6 The Balanced Diet | Which tablet ratios to set out; gold asks for a spread with no 2:1 tablet, so the mold must mix its own diet. | Dussutour et al. offered pairs of unbalanced foods. | exists |
| 7 Learning to Ignore | When to lay the bitter bridge, how many training days, and when to fuse. | Boisseau et al. trained over days; Vogel and Dussutour fused trained and naive pieces. | exists (bridge, fuse); training length proposed |
| 8 It Saw That Coming | The pulse interval (30 to 90 min), duration and kind; the player then decides when to stop and watch. | Saigusa et al. used intervals of 30 to 90 minutes. | exists |
| 9 Haste Makes Waste | **Speed against accuracy: the lamp brightness** (dim, the paper's 6600 lux, or brighter). Brighter lamps should buy faster decisions at a higher cost in accuracy; the medal asks for the trade-off. | Latty and Beekman compared about 43 and 6600 lux. | built (E13): picked on the brief, about 3900 lux (light 0.35), 6600 lux (0.6, the scenario) or about 9900 lux (0.9), painted over the stressed lanes before the first step. `d8-lamp-dim` 5 of 5 (stressed median 0.10 h, best disc 11 of 20 on average), `d8-lamp-bright` 5 of 5 (0.07 h, 8.4 of 20), against the paper lamp's 0.08 h and about 10 of 20. Lux beyond 6600 is a linear scale of the model's light, approximate |

## E13 pass (M8)

- Built: maze food timing, level 4 light budget, level 5 start position, level 9 lamp brightness. Each choice is one line on the brief (`card.agency` in the level JSON), and levels 5 and 9 show their options there as buttons.
- Each was swept with `qa:sim` on a scenario variant kept in `qa/scenarios/` (`d2-maze-food-h2`, `d2-maze-food-h3`, `d4-start-mouth`, `d8-lamp-dim`, `d8-lamp-bright`), judged by the level's own detector; the paper's choice is the unchanged scenario. The level 5 variants seed the moved start at build, and the game re-seeds at step 0 the same way, so the two are the same dish; a playthrough at the wall gave fresh 9 of 10, coated 0, gold.
- `npm run qa:play -- --early-food --choice memory=wall,haste=bright` plays the non-paper options.
- Still proposed: level 7 training length (needs the D6 day count as a player setting and a sweep of 2 and 4 days).

## Why only Tokyo was built in the first pass

- Tokyo's budget uses the projector the player already has and the tool hook the maze uses, so it adds no new sim path; the detector, medals and plate are unchanged.
- The maze timing change moves the scenario's `layoutFood` event and the D2 dead-end peak window (`d2PeakFrom`), which the detector was tuned on (DECISIONS D-020). It needs a harness sweep of early placements first.
- Level 9's lamp choice changes the dish before it loads (a preset parameter) and the D8 thresholds were tuned at one light level only.
- Level 5's start positions need per-lane inoculum control in the D4 scenario.

Each proposed item should get a `qa:sim` sweep of the new range before it ships, so a player who makes the paper's choice still gets the paper's result.
