# Player agency in the Experiments (POLISH_BACKLOG E11)

The blind critic (round r00, Gemini) found the levels play like "click twice and fast-forward". This note proposes one meaningful decision or constraint per level, each one true to the paper the level recreates: the decision must be one the scientists also faced, or a variable the paper itself varied, so a good player choice and the published result point the same way. Medals stay judged by the level's detector on what grew on the agar.

Status: **built** (in the game now), **exists** (the level already asks for it), **proposed** (not built; why and what it needs).

| Level | Decision or constraint | True to the paper because | Status |
|---|---|---|---|
| 1 First Contact | Where and how much to water the sclerotium; the clock waits until the player revives it. Gold asks for a lean network early. | A sclerotium revives only where water reaches it (Nakagaki and Guy 2008). | exists |
| 2 The Maze | **When to put the food in.** Let the player place the blocks any time from about hour 2, with a live "maze filled" readout (share of corridor length covered by one fused organism); too early and separate pieces each grab a block, too late and the run is short of time. The clock still holds at hour 4 as now. | Nakagaki, Yamada and Toth waited until the pieces had fused into one organism filling the maze before the food went in. | proposed |
| 2 The Maze | Drop zones and snap: the player sets each block on its exit by hand (ghost blocks show where), instead of a click anywhere. | The paper's blocks sat at the start and end of the maze. | built (E6) |
| 3 Tokyo | **A budget of light: three strokes with the projector**, laid as mountains or lakes the network must route round. The guidance card counts the strokes left; the result card reports how many were used. Light can make the network cheaper or tougher, or cut a town off and fail D3. | Tero et al. lit the sea and lakes to keep the mold on land, and in some runs graded the light by altitude for mountains (SCIENCE_NOTES, Level 3); light as geography is the paper's own lever. | built |
| 4 Highways | Which country, and two strokes of light to close a pass or protect a coast (projector already on the tray, no budget yet). | Adamatzky's per-country papers each chose their own lit regions. | exists (country); budget proposed, same code as Tokyo |
| 5 Memory | Where to start the molds in the U-traps (closer to the coated or the fresh side), judged by the escape split. | Reid et al. varied the trap layout and the coating. | proposed: needs per-lane inoculum control in the D4 scenario |
| 6 The Balanced Diet | Which tablet ratios to set out; gold asks for a spread with no 2:1 tablet, so the mold must mix its own diet. | Dussutour et al. offered pairs of unbalanced foods. | exists |
| 7 Learning to Ignore | When to lay the bitter bridge, how many training days, and when to fuse. | Boisseau et al. trained over days; Vogel and Dussutour fused trained and naive pieces. | exists (bridge, fuse); training length proposed |
| 8 It Saw That Coming | The pulse interval (30 to 90 min), duration and kind; the player then decides when to stop and watch. | Saigusa et al. used intervals of 30 to 90 minutes. | exists |
| 9 Haste Makes Waste | **Speed against accuracy: the lamp brightness** (dim, the paper's 6600 lux, or brighter). Brighter lamps should buy faster decisions at a higher cost in accuracy; the medal asks for the trade-off. | Latty and Beekman compared about 43 and 6600 lux. | proposed: the stressed lane group's light value is a scenario param (0.6); it needs a preset query and a D8 re-tune at two more brightness levels before it can be offered safely |

## Why only Tokyo was built in this pass

- Tokyo's budget uses the projector the player already has and the tool hook the maze uses, so it adds no new sim path; the detector, medals and plate are unchanged.
- The maze timing change moves the scenario's `layoutFood` event and the D2 dead-end peak window (`d2PeakFrom`), which the detector was tuned on (DECISIONS D-020). It needs a harness sweep of early placements first.
- Level 9's lamp choice changes the dish before it loads (a preset parameter) and the D8 thresholds were tuned at one light level only.
- Level 5's start positions need per-lane inoculum control in the D4 scenario.

Each proposed item should get a `qa:sim` sweep of the new range before it ships, so a player who makes the paper's choice still gets the paper's result.
