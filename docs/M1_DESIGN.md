# M1 Living core: design contract

Written by the orchestrator before M1 work is split up. Every M1 builder reads this first. Changes go through the orchestrator and get a line in "Changes" at the bottom.

## 1. Goals
A living plasmodium on the GPU: it forages, forms and prunes tubes, eats food and grows, shrinks when starving, avoids light and repellent, pulses, dries into a sclerotium and revives, can be cut into two colonies that later merge. Detectors D1, D9 and D11 pass at 4 of 5 seeds. Every parameter is exposed in a dev-only Tweakpane panel. Core API is frozen at the end (`src/core/CORE_API.md`, `src/core/VERSION`).

The design keeps the later ideas in `docs/DESIGN_EXPANSION.md` possible without extra work now: fields are generic and named, everything the player drops in the dish is a **field painter**, light has an action-spectrum weight, strains are a parameter genome, lanes carry their own parameters.

## 2. Space and time
- **Dish field:** `N x N` cells (tiers 1024, 2048 default, 4096). The dish circle has radius `0.47 N` around the center; outside it is "plastic" (barrier).
- **Physical scale:** each scenario sets `dishMm` (diameter of the circle in mm). Default 90 mm (a standard petri dish). Tokyo uses 170 mm (paper's arena, SCIENCE_NOTES). So `mmPerCell = dishMm / (0.94 N)`.
- **Time:** one sim step is `secondsPerStep` simulated seconds (default 2.0). Each scenario or level may override it. `core/time` `SimClock` converts real time times speed into whole steps per frame, capped by the per-frame step budget, and reports achieved speed. Calibration to real growth speeds happens in M3 per level and is recorded in DECISIONS; M1 only needs the knob.

## 3. Fields (`core/fields`, generic, three-free)
A `FieldSet` holds named f32 channels, each a storage buffer of its own resolution (`full` = N, `half` = N/2, `quarter` = N/4, `coarse` = N/16). Channel names and roles are game data (in `sim/physarum/fields.ts`), not core. Core provides: create, clear, paint (see section 5), diffuse plus decay with a per-channel rate and optional barrier blocking (the tiled kernel from the spike, generalized), resample between resolutions, export to an `rgba16float` texture with mips, and a downsampled readback.

| Channel | Res | Written by | Meaning |
|---|---|---|---|
| `trail` | full | agent deposit, diffuse+decay each step | Jones trail; the mold's own attractant |
| `count` | full | agent pass (`atomicAdd` 1 per agent, u32) then box filter | agent occupancy, the basis of density, thickness and growth rules |
| `density` | full | separable box filter of `count` (radius `growthRadius`) | local agent density for growth and shrink |
| `chemo` | quarter | food objects emit, diffuse+decay | wide attractant gradient from food (the mold "smells" oats from afar) |
| `repel` | half | painters (salt, bitter), slow decay | repellent; aversion scaled by colony habituation `h` |
| `light` | half | painters (projector, masks, terrain), static | light intensity, already weighted by the action spectrum |
| `slime` | half | agents deposit slowly where present, very slow decay | extracellular slime residue (external memory, M5) |
| `guidance` | half | aux pass, by `guideSource`: 1 = flow accumulation over `colonized` (M2); the consolidation solver joins in M3 | vein strength G (0 to 1); M3 blends in the Tero conductivity |
| `barrier` | full | painters (walls, maze, dish rim), static | 1 = wall; agents cannot enter, diffusion does not cross |
| `humidity` | coarse | painters (pipette, lid, environment) | 0 to 1; drives sclerotium formation and revival |
| `temperature` | coarse | painters (heat or cold plate) | scales speed (M1 knob only) |
| `colonized` | full | agent pass writes the step index where `count > 0` | time since a cell was colonized (front-ness for M2) |
| `colony` | coarse (N/8) | CPU labeling upload | colony id per cell (section 7) |

The render-facing export (`thickness`) is computed in a separate export pass from `count` and `trail` (EMA over about 100 ms real time is an M2 concern; M1 exports raw).

## 4. Agents (`core/agents` buffers, `sim/physarum` behavior)
- SoA storage buffers at a fixed capacity `Nmax` (tier: 1M, 2M, 4M): `pos: vec2f`, `heading: f32`, `state: u32` (bit 0 alive, bits 1 to 7 lane id, bits 8 to 15 colony slot, bits 16 to 31 reserved).
- Alive count and a **free-list stack** (`free: array<u32>`, atomic top) live in a small `counters` buffer. Deaths push their index in the agent pass; births pop in a separate birth pass. Dead slots return early in the agent pass, so cost is proportional to capacity (measured: about 0.1 ms per 1M slots).
- RNG: stateless PCG hash of (agent index, GPU step counter, seed, salt). The step counter lives on the GPU and advances once per step (the M0 review bug must not come back).

## 5. Painters (the toy box hook)
Everything the player or a scenario puts in the dish paints fields through one interface: `FieldPainter = { channel, shape, value, mode }` where `shape` is a circle, a capsule (line with radius, used by the scalpel and walls), a polygon, or an image mask (a texture sampled into the channel), and `mode` is `set`, `add`, `max` or `multiply`. Painting is a GPU kernel over the shape's bounding box. Oats, salt, light projector strokes, walls, the scalpel and the pipette are all painters (plus game logic around them).

## 6. Food objects
Food is a list (max 256 per dish) of objects: position, radius, nutrient `P` and `C` remaining, emission rate. Each step:
1. The emit pass adds `emission x (remaining > 0)` into `chemo` under each food disk.
2. The agent pass, for an agent standing inside a food disk, does `atomicAdd(foodEaten[foodId], 1)` (food id comes from a small `foodIndex` coarse grid, or a loop over at most 256 foods within a bounding test; the builder picks by measurement).
3. A tiny reduce pass converts `foodEaten` into nutrient taken (`eatRate` per agent-step, capped by remaining), subtracts it from the food object, adds it to the owning colony's intake and mass budget, and clears `foodEaten`. Food objects live in a GPU buffer; the CPU reads them back at the 1 Hz readback for UI and detectors.

## 7. Colonies, mass budget, split and merge
- **Labeling:** at most once per real second (and on demand after a cut), read back `count` downsampled to N/8 (256 squared at N = 2048), threshold, and run connected components on the CPU (in a worker for the game; inline is fine for the harness). Match new components to old colony ids by overlap: one old to two new is a **split** (both inherit the state; mass splits by area), two old to one new is a **merge** (state blends mass-weighted, D11). Upload the label grid into the `colony` channel and the colony table (max 64 slots) into a storage buffer agents read.
- **Colony table** (per colony): `mass budget` (max agents), `alive` (from the label pass), `h` habituation (M5), `oscPhase`, `oscPeriod`, `pacemaker` (centroid), `state` (ACTIVE, DRYING, SCLEROTIUM, REVIVING), `starveSeconds`, `dryness`, cumulative intake `P`, `C`, `strain` index.
- **Mass budget:** births are allowed only while the colony's alive count is below its budget. The budget grows with nutrient intake (`massPerNutrient`) and decays with metabolism (`metabolicRate` per sim hour). When alive exceeds budget, agents die with probability proportional to the excess fraction (starvation shrink), preferring low-density cells so the network retracts from its thin edges and dead ends first.

## 8. Behavior per step (the agent pass)
For a live agent at `p` with heading `a`, sense at three points (offset `SO`, angles `-SA, 0, +SA`):
`s = wTrail*trail + wChemo*chemo - wRepel*repel*h - wLight*light - wSlime*slime*(1 - occupied) + wGuide*guidance`
then turn by `RA` toward the best (Jones rules plus a small noise term), move by `SS * speedScale` where `speedScale` combines the oscillator (`1 + oscAmp * sin(localPhase)`), temperature and the strain, refuse to enter barrier cells (pick a new random heading instead), deposit trail and count, mark `colonized`, and deposit a little slime. Every `growthEvery` steps the growth and death rules run (Jones 2010 adapted to the density field):
- **Death** if local density is below `deathMin` or above `deathMax`, or by starvation (section 7), or by light (`lightDeath * light`).
- **Division** if density is between `divMin` and `divMax`, the colony is under budget, and a random draw passes `divProb`: the new agent appears one sensor offset ahead with a jittered heading (birth pass).
- **Sclerotium:** agents of a colony in SCLEROTIUM state do not move or sense; they keep their position (frozen) and deposit nothing new.

## 9. Oscillator (shuttle streaming)
Per colony: a global phase `oscPhase` advancing with period `oscPeriod` (default 120 s sim time, range 60 to 120 per TECH; SCIENCE_NOTES has about 2 min), plus a traveling wave: `localPhase = oscPhase - 2*pi * distance(p, pacemaker) / oscWavelength`. It modulates agent speed by `oscAmp` (default 0.1) and the exported thickness by plus or minus 5% (render, M2). M7's microscope and M8's sonification read the same phase.

## 10. Sclerotium state machine (D9)
`ACTIVE -> DRYING` when the colony has eaten nothing for `starveHours` sim hours and mean humidity under it is below `dryHumidity`. `DRYING -> SCLEROTIUM` after `dryingHours` (agents migrate inward and slow down; the mass budget shrinks to `scleroMassFraction`). `SCLEROTIUM -> REVIVING` when humidity under the colony exceeds `wetHumidity` (pipette water). `REVIVING -> ACTIVE` after `reviveHours`, then normal growth resumes. All thresholds live in the parameter table.

## 11. Lanes (`core/lanes`)
A lane layout splits the field into `L x L` tiles, each with its own dish circle, margin and barrier ring, and its own parameter struct in a per-lane parameter buffer (indexed by the lane id in each agent's `state`). Diffusion cannot cross tiles because of the barrier ring. One lane is the normal game; 16 lanes run 16 trials in one GPU run (D4 and D8 in M5; the rack in the design expansion).

## 12. Strains
A strain is a parameter genome: `SA, RA, SO, SS, depositRate, divProb, deathMin, deathMax, wChemo, wLight, oscPeriod, tint`. Presets live in `src/data/strains.json`. Breeding later just mutates and mixes genomes.

## 13. Scenario kind `physarum` (harness)
`qa/scenarios/*.json` with `kind: "physarum"` and `params`:
```json
{
  "fieldSize": 1024, "capacity": 1000000, "dishMm": 90, "secondsPerStep": 2,
  "strain": "default", "overrides": { "SA": 0.39 },
  "inoculum": { "x": 0.5, "y": 0.5, "radius": 0.04, "agents": 50000 },
  "food": [{ "x": 0.3, "y": 0.3, "radius": 0.012, "P": 100, "C": 50 }],
  "paint": [{ "channel": "light", "shape": { "circle": [0.7, 0.5, 0.1] }, "value": 1, "mode": "max" }],
  "humidity": 0.8,
  "events": [{ "tick": 20000, "action": "cut", "capsule": [0.5, 0.2, 0.5, 0.8, 0.01] }],
  "foodNodes": [[0.3, 0.3], [0.7, 0.7]]
}
```
Positions are in dish units (0 to 1 across the field). Events: `cut`, `paint`, `addFood`, `water`, `setHumidity`. The scenario returns a readback buffer holding the N/4 downsampled `count` (for D1) and exposes `meta()` with the colony table and food objects (for D9 and D11). The harness gains an optional `meta()` on `ScenarioInstance` and passes it to detectors as `DetectorInput.meta`.

## 14. Detectors
- **D1 Network formed:** threshold the downsampled count (and trail), flood fill from the first food node; pass when every food node's cell (within a snap radius) is in the same component within the tick budget.
- **D9 Sclerotium cycle:** scenario starts a colony with no food on dry agar; pass when the colony reaches SCLEROTIUM within the budget, and after the scheduled `water` event returns to ACTIVE and its alive count grows by at least 20% from its sclerotium minimum within the budget.
- **D11 Split and fuse:** a `cut` event across an established colony; pass when the next labels show 2 colony ids, then (food placed in the gap draws both halves back) later 1 id whose `h` equals the mass-weighted blend of the two halves' `h` values (the scenario sets different `h` on each half right after the split) within 5%.

## 15. Debug view
`debug.html` (dev only): the live sim drawn by a raw WGSL false-color pass, a field selector (any channel, log or linear scale), an overlay for food, colony labels and the pacemaker, mouse painters (food, light, salt, water, scalpel) and a Tweakpane panel exposing every parameter in the parameter table, grouped by section, plus timing readouts per pass. Tweakpane is a dev dependency and never ships in the game bundle.

## 16. File ownership for M1
| Area | Files | Owner |
|---|---|---|
| Core fields, agents buffers, lanes, painters, harness `meta()` | `src/core/fields/**`, `src/core/agents/**`, `src/core/lanes/**`, harness edits | orchestrator |
| Physarum params, kernels, step pipeline, food, mass, oscillator, sclerotium | `src/sim/physarum/**` | orchestrator (Opus high work) |
| Colony labeling, split/merge matching, colony table | `src/sim/physarum/colonies/**` (pure TS, unit-tested) | builder |
| Debug page, Tweakpane panel, false-color view | `debug.html`, `src/debug/**` | builder |
| Detectors and scenarios | `src/sim/physarum/detectors/**`, `qa/scenarios/d1-*.json`, `d9-*.json`, `d11-*.json` | builder, after the step pipeline lands |

## Changes
(none yet)
- 2026-11-20, organism tuning (builder): the agent pass now uses Jones-style soft exclusion. A move into another cell fails when that cell held `cellCap` agents last step (a copy of `count` kept after the colony table in the same buffer) or has already taken `cellCap` arrivals this step; a blocked agent stays, turns to a random heading and deposits `stuckDeposit` (0, as in Jones). This replaced the crowding sensing term (`wCrowd` stays as a knob, default 0) and removed the beaded and single-worm patterns.
- Front behavior: cells colonized less than `frontAge` steps ago are "front". The front senses at `SO * frontSO` (finer mesh at the leading edge) and is where division happens (`divBehind` scales division elsewhere). Newborns appear `divDist` cells from the parent in its forward half. When the colony is at budget the front still divides at `turnover` (fading with `exploreHours` once the colony stops eating) and the excess dies behind it, so mass moves from the back to the front.
- Starvation deaths are weighted by how well connected an agent is: the mean density on an 8-point ring of radius `surroundR`, against `densityRef`. Thin tubes and dead ends go first; junctions and food lobes last. `frontSpare` protects the front while fed.
- Chemo is sensed logarithmically, `wChemo * ln(1 + chemo / chemoK)`, so oats steer from afar but do not swamp the trail up close.
- Mass: `seedReserve` (initial budget as a multiple of the inoculum), `minColonyAgents` (labeled components with fewer agents are dropped before tracking, so specks never become ghost colonies; a genuinely new colony gets a budget equal to its own agents instead of 0). Label threshold default 0.025 (densities are near 1 per cell now). `PhysarumSim.lastLabeling` and `lastLabelingStep` expose the latest tracker result.
- Export: thickness uses `max(density, trail * trailToDensity)` so sparsely occupied tubes read as continuous; the thickness scale follows `cellCap`. `encodeView` no longer destroys its uniform buffer before the caller submits.
- 2026-11-20, fan-shaped front (builder): the advancing edge is now one broad sheet that perforates behind into a mesh, instead of radial runners. Four parts, all defaults: (1) front pressure: on front cells the heading turns by at most `frontPush` (1 rad) per step down the density gradient measured on an 8-point ring of radius `frontPushR` (6 cells), scaled by the ring's asymmetry, so the margin spreads outward and sideways together; an agent whose own density is below `frontPushDens` (0.05) has run ahead of the sheet and is not pushed; (2) the front follows its own trail at `frontTrail` (0.5) of the normal weight and moves at `frontSpeed` (0.5), so it advances by growth and stays dense; `frontNoise` stays as a knob (0); (3) crowding death is on (`deathMaxDensity` 0.8, Jones 2010 shrinkage), which perforates packed sheet (the inoculum, the fan's interior) into a mesh, except on food cells so oat lobes stay thick; (4) `turnover` 0.15 (was 0.3) and `frontSpare` 0.5 (was 0.8), so the fan does not pull the whole network to the dish rim and the mesh behind keeps the oats connected.
- Scenario guidance: with exclusion, an inoculum should be about 1 to 3 agents per cell (live.ts uses 6000 agents at radius 0.03); 40000 agents at radius 0.03 starts at about 13 per cell and reaches oats a quarter dish away by mass alone.
- 2026-11-20, vein guide (builder, ported from the advisor's prototype `docs/evidence/m2/vein-guide-prototype.patch`, experiments dropped): the `guidance` channel now holds vein strength G, written in the aux pass by `guideFromFlow` when `guideSource` is 1. It is flow accumulation on the arrival-time tree: each colonized half-res cell (arrival T = earliest `colonized` of its 2 x 2 block) holds A = min(1, occupancy) + the flow its children sent last step and sends A to one neighbour with 0 < Tn < T, picked by a static per-cell hash with weight (T - Tn) / distance * (1 + `guidePref` * G_n); flow moves one cell per step through new u32 half-res channels `accA` and `accB` (ping-ponged on step parity, the aux pass now binds the sim state buffer) and a new f32 half-res `flux`. G eases (`guideEase` 0.1) toward the 3 x 3 max of clamp(log2(1 + A / `guideRef`) / `guideSpan`, 0, 1) with falloff 1, 0.7, 0.45. Inoculum roots (T below `guideHubSteps` 8, no older neighbour) read at least `guideHub` 0.5 instead of the prototype's 1e6, and later cells without an older neighbour carry no flow (no stray dots). Agents (young = 1 - age / `veinAge` 900): sense `wGuide` 60 * (1 - front) * G; exclusion cap `cellCap` + round(`guideCap` 2 * G); crowding-death and division limits are mix(behind, front) * (1 + `guideDensity` 1.5 * G) with `deathMaxDensity` 0.4 / `frontDeathMaxDensity` 0.8 and `divMaxDensity` 0.25 / `frontDivMaxDensity` 0.5; extra death `guideKill` 0.08 * (1 - front) * young * max(0, 1 - 4G) off food; starvation times 1 - `guideSpare` 0.9 * smoothstep(0, 0.5, G); division chance at least `divProb` * `guideDiv` 0.3 * G. Export: R = 1 - exp(-d * thickScale) with d = max(density, trail * trailToDensity) * (1 + `guideThick` 3 * G) * `thickGain` 0.35, floored on trunks by `veinFloor` 1.2 * smoothstep(`veinFloorLo` 0.6, 1, G) where the organism is present (`veinFloorGate`, so retracted veins do not linger); the export binds the params buffer; G (sampled bilinearly) replaces trail in the G channel; B and A unchanged. The scalpel also clears guidance. Render (`gelfield.ts`): height = thickness * (`heightBase` 0.45 + `heightVein` 0.8 * G), coverage thresholds `covLo` 0.10 / `covHi` 0.35 lowered by `veinWiden` 0.5 * G^2 so trunks read wider. Cost at 2048: the aux pass went from 0.15 to 0.34 ms per step (GPU timestamps, median of 60), about 0.2 ms for the guide. M3: the Tero solver becomes another `guideSource` (replace, or blend its conductivity into G) in the aux pass; agents and the export only read G and do not care who wrote it. Advisor risk notes kept as knobs: `guidePref` 0 if veins visibly re-route; `frontAge` 600 and `guideKill` 0.05 were tried for a denser margin and rejected (smaller, mesh-like colony).
- 2026-11-20, M3 consolidation and levels (builder): `guideSource` 2 blends the Tero solver into G. New half-res channels `solver` (rasterized conductivity with falloff; G target = mix(flow G, solver, `solverWeight` 0.7)) and `solverKeep` (flat per tube, a 0.001 floor on visible tissue outside the solver network, 0 where nothing was seen), written by `src/sim/physarum/consolidate.ts` (`Consolidator`: thickness readback at N/4, `extractNetwork`, `TeroSolver` with warm start, optional tube tension `taut.ts`, raster, `PhysarumSim.uploadSolverField`). The agent pass adds `solverKill` 0.04 * (1 - front) * clamp(1 - keep / `solverLo`, 0, 1) where 0 < keep, off food, on cells colonized before the readback (`Layout.solverStamp`, words 32 and 33 hold `solverStamp` and the `solverKeep` offset; the layout grew to 144 bytes). `PhysarumSim` gained `encodeThicknessDown`, `readThickness`, `readChannelMax`, `uploadSolverField`; the export is unchanged. Scenario kind `physarum` gained `layout` (`maze-nakagaki2000`, `tokyo`, from `layouts.ts`), maze `inoculum: { layout: "corridors" }`, the `layoutFood` event, `readback: "thickness"`, `consolidate`, `probes` (`probes.ts`, history in `meta.probes`) and `meta.consolidation`. Fix: the inoculum budget is kept until a labeling finds colonies (an update before the first step used to zero it and starve every agent). Time calibration per level: DECISIONS D-020.
- 2026-11-20, D3 reliability (builder): three new consolidation options in `consolidate.ts`, all off by default, on for Tokyo. (1) `bridgeFloor`: live solver tubes whose loss would cut a reached food off the rest of the live network (Tarjan bridges, `foodBridges`) get at least this guidance raster value and solverKeep 1; Tokyo uses 1, so a spoke to an outlying town reads as a trunk (G at least 0.7, above the vein floor start). (2) `shoreClear` / `shoreShift`: before rasterizing, solver tube vertices closer than `shoreClear` readback cells to light or walls move up the distance gradient by at most `shoreShift` cells per consolidation (`pushClear`, `distanceField` in `taut.ts`), endpoints kept; Tokyo uses 2 and 1. The Ito spoke hugs the Sagami Bay shore; its agents strayed into the light and died, which no guidance floor fixed. (3) `litRunMax`: extracted tubes with a stretch longer than this over open (eroded) light are left out of the solve (`erodedLit`, `litRun`); Tokyo uses 2, which removes the Uraga channel crossing (Yokosuka to Boso, about 5 mm over water, MD 0.79 to 0.80). Tokyo `warmIterations` 10 to 20 (TL ran high once the spokes held: 5 of 35 seeds above 2.05 at 10). `ConsolidateStats.bridges` counts the bridges per consolidation.
