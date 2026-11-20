# BRAINLESS: Technical Design

Read `STUDIO_PIPELINE.md` first for the platform decision and the shared rules.

---

## 1. Repo layout (suggested; adjust in PLAN.md if you have a better one)

```
src/
  core/            # reusable "simcore": GPU device, fields, agent buffers, time, input, save, recorder, harness, detectors
  sim/physarum/    # agent model, growth/shrink, oscillator, memory/learning state
  sim/env/         # food, light mask, repellents, temperature, humidity, barriers, pulse scheduler
  analysis/        # network extraction (CPU worker) and metrics, proximity graphs, comparisons
  render/          # dish scene, gel shader, agar, lid, food, post FX, views (bench/macro/lightbox/microscope)
  ui/              # notebook UI, tool tray, clock, results figures
  audio/           # buses, sonification, VO player
  modes/           # experiments, maplab, blob, sandbox
  data/            # preprocessed maps, city sets, real networks, level JSON
tools/
  blender/ gen/ data/   # Blender scripts, asset generation scripts, map preprocessing scripts
qa/
  scenarios/ results/ shots/
docs/
  SCIENCE_NOTES.md DECISIONS.md
```

**`src/core` is meant to be lifted into SUPERORGANISM and ACCESSION later.** Keep it free of slime-mold-specific code: no imports from `sim/`, `render/` or `modes/`.

---

## 2. Simulation model

### 2.1 Base: the Jones agent model
Use Jeff Jones's multi-agent Physarum model (Jones 2010, *Artificial Life*, "Characteristics of pattern formation and evolution in approximations of Physarum transport networks") as the base:

- Each agent has a position and heading. It senses the trail field at three points (front-left, front, front-right) at sensor offset `SO` and sensor angle `SA`, rotates by `RA` toward the strongest reading, moves by step size `SS`, and deposits trail.
- The trail field diffuses (3x3 mean) and decays each step.
- Typical starting values: `SA` 22.5 to 45 degrees, `RA` 45 degrees, `SO` 9 cells, `SS` 1 cell, deposit 5, decay 0.1. **Tune these per strain.** Expose every parameter in a debug panel (dev builds only).
- **Population adaptation** (Jones's growth and shrink rules): agents can divide when there is local space and enough trail around them, and they die when the local agent count is too low or too high. This is what makes the mold grow, retract and adapt.

**Scale targets:** 2048x2048 fields (RGBA16F), 1 to 4 million agents on High. Use agent buffers as structure-of-arrays storage buffers. Use atomics for deposits, or a scatter pass followed by a gather pass. Choose in the M0 spike based on measured speed.

### 2.2 Fields (all GPU textures, one or more channels each)
| Field | Purpose |
|---|---|
| `trail` | Jones trail and chemoattractant from the mold itself |
| `food` | Food presence plus remaining nutrient (P and C channels) |
| `chemo` | Attractant diffusing from food (strong, wide) |
| `repel` | Salt and bitter repellents (decays over time) |
| `light` | Light mask (user-painted plus terrain-derived) |
| `slime` | Extracellular slime residue left where the mold has been and retracted (for Reid et al. 2012). Agents weight it negatively when sensing (the "already explored" memory). |
| `thickness` | Derived each frame for rendering and analysis (blurred agent density plus trail) |
| `temp`, `humid` | Environment, low resolution |

### 2.3 Behavior extensions (layered on Jones; each one is a toggle per level)
| Behavior | Implementation sketch | Verified by detector |
|---|---|---|
| Food consumption and mass budget | Agents on food consume nutrient, which grows a global mass budget that caps the agent count. Starvation shrinks the budget. | D1 |
| Light avoidance | `light` reduces sensing attractiveness and raises death probability in lit cells | D3 |
| Oscillator (shuttle streaming) | A global phase plus a spatial wave travels along the network. It modulates rendered thickness (plus or minus 5%) and slightly modulates agent speed. Period is about 60 to 120 simulated seconds. | visual |
| External memory | Agents avoid the `slime` channel unless it is the only route | D4 |
| Nutrient balancing | The colony tracks cumulative P and C intake. Each food's attractiveness is scaled by how much it moves intake toward the target ratio (about 2:1 P:C). | D5 |
| Habituation | Colony state `h` (0 to 1) scales repellent aversion. It drops with each exposure "session" and recovers slowly without exposure. Fusion sets the merged colony's `h` to a mass-weighted blend biased toward the habituated parent. | D6 |
| Anticipation | The colony keeps an internal oscillator that entrains to periodic pulses. After pulses stop, it still slows locomotion at the expected pulse times for 1 to 3 cycles, decaying afterward. | D7 |
| Speed vs accuracy | Light stress raises step speed and sensing noise and shortens commitment time | D8 |
| Sclerotium | With no food and humidity below threshold for N simulated hours, the colony converts to a sclerotium state (frozen, crust shader). Water revives it. | D9 |
| Sporulation | Long starvation plus light triggers fruiting-body formation (a scripted visual event seeded at network nodes) | D10 |
| Splitting and fusing | Connected-component labeling on the agent grid (low frequency) gives colony IDs. Each colony carries its own `h`, oscillator and mass. Overlapping components merge. | D11 |

### 2.4 Consolidation: the flow-based network solver (for faithful Maze and Tokyo results)
Pure agent models explore beautifully but are less exact at final network selection. Add a hybrid stage:
1. Every few simulated minutes, the analysis worker extracts the current tube graph (section 3).
2. Run **Tero's current-reinforcement "Physarum solver"** on that graph. Tubes carry flux from food sources. A tube's conductivity grows with the flux through it and decays otherwise (Tero et al.; the conductivity update is roughly dD/dt = f(|Q|) minus D).
3. Feed the result back: agents on low-conductivity tubes get higher death probability, and rendering thickness blends toward the conductivity.

This is the step most likely to need tuning. **Fable allowed** here if the maze or Tokyo detectors fail after two Opus attempts.

### 2.5 Time
- The sim runs on a fixed step. Time compression runs multiple steps per frame, capped by the frame budget. If the cap is hit, the clock shows the real achieved speed rather than lying.
- Simulated time is displayed in hours and minutes.

---

## 3. Network extraction and metrics (CPU Web Worker)

1. Read back `thickness` downsampled to 512x512 (or 1024x1024 at about 1 Hz).
2. Threshold, then Zhang-Suen thinning to a 1-pixel skeleton.
3. Convert the skeleton to a graph: junctions and endpoints become nodes, pixel chains become weighted edges. Prune spurs shorter than k pixels. Snap food sources to their nearest node.
4. Metrics over the food-node set (follow Tero et al. 2010's definitions; read the paper and its supplement and record the exact formulas in `docs/SCIENCE_NOTES.md`):
   - **Cost:** total network length divided by the MST length over the same nodes.
   - **Transport efficiency:** based on shortest-path distances between all food pairs.
   - **Fault tolerance:** robustness to a single random link failure.
5. Comparison graphs over the same nodes: MST, Gabriel graph, relative neighborhood graph, Delaunay triangulation, plus the real network.
6. A similarity score to the real network: buffer overlap (the fraction of real network length within X km of the mold network, and the reverse) plus the metric deltas.

Unit-test all of this with vitest on synthetic graphs. It is pure CPU code, so it is cheap to test thoroughly.

---

## 4. Map data (preprocessed offline, shipped with the game)

`tools/data/` Node scripts build `src/data/` JSON from public sources:

| Data | Source | Notes |
|---|---|---|
| Cities | GeoNames (`cities15000`) | Population threshold per region zoom |
| Coastlines and land | Natural Earth | Becomes a light mask (water is lit, so the mold avoids it) |
| Elevation | A downsampled global DEM (ETOPO or SRTM-derived) | A slope/elevation threshold becomes a light mask for mountains |
| Real networks | OpenStreetMap extracts (motorway and trunk roads, main rail) for the shipped regions, simplified with Douglas-Peucker | Ship 8 to 12 regions in v1: Tokyo area, UK, USA lower 48, Germany, Italy, Spain, Japan, Ohio, Pennsylvania, plus a few surprises |
| Tokyo experiment | The 36 node positions digitized from Tero et al. 2010 Fig. 1, and the JR/main rail lines they compared against | Mark as approximate in SCIENCE_NOTES |

Projection: a local equirectangular or Web Mercator projection per region, mapped to dish coordinates. The dish is a circle, so regions are fitted inside it with a margin. Areas outside the region are lit, so the mold stays in bounds.

---

## 5. Rendering

### 5.1 The gel (the most important shader in the game)
- Inputs: `thickness`, its gradient, the oscillator phase, and time since a cell was colonized (to detect the advancing front).
- Height = a nonlinear function of thickness, giving normals.
- Shading: wrap-diffuse plus Beer-Lambert absorption. Thin areas read pale lemon and translucent, while thick tubes read deep yellow-orange. Add Fresnel, a sharp specular for wetness, and a soft subsurface-like glow in light-box mode.
- The advancing front uses a high-frequency mesh detail (from the raw trail) faded by "front-ness", which produces the characteristic fan.
- The peristaltic pulse slightly modulates thickness along tubes.
- Retracted areas show the `slime` residue as a faint glossy translucent film.
- The sclerotium uses a crust variant (orange-brown, matte, cracked normal detail).

### 5.2 Dish and environment
- Agar: a slightly translucent plane with subtle surface imperfections (scratches, faint bubbles), and backlight transmission in light-box mode.
- Petri dish: three.js glass with transmission and thickness, including the rim highlight.
- Lid with condensation: a droplet normal and refraction texture (rendered in Blender or generated procedurally). It fogs a little at higher humidity.
- Food: oat flakes as normal-mapped textured cards or low-poly meshes (12 variants), plus food tablets and salt crystals. Consumed food darkens and shrinks.
- The bench scene (Bench view) is a Blender-modeled environment with baked lightmaps, exported as glTF.
- The microscope view is a separate scene: a tube cross-section with instanced particles streaming along the tube axis and reversing with the oscillator.

### 5.3 Post
- Tone mapping: AgX or ACES. Pick one in the art bible and use a LUT for the grade.
- Depth of field: tilt-shift-like falloff in Macro view, true DOF in Bench view.
- Subtle bloom (light box), film grain, vignette, chromatic aberration at the edges.
- TAA or FXAA tuned to avoid shimmer on thin tubes. **Thin tubes shimmering is the number one jank risk.** Render thickness with analytic antialiasing in the shader.

---

## 6. Persistence (The Blob)

- IndexedDB stores the Blob state: fields compressed with fflate (downsampled where acceptable), colony state (`h`, oscillator, mass, strain, name), event history, and the last real timestamp.
- Export/import as a file (`.blob`).
- **Offline catch-up:** on load, compute elapsed real time and map it to simulated time (configurable, default 1 real hour = 6 sim hours, capped at 7 sim days). Simulate as fast as possible behind a "while you were away" screen, capturing frames for a 15-second time-lapse. Then play the time-lapse and drop the player in.
- It never dies. Neglect leads to a sclerotium, and water revives it.

---

## 7. Recording and export
- Time-lapse uses WebCodecs `VideoEncoder` plus Mediabunny (the successor to mp4-muxer) to write MP4. GIF export uses a palette-quantized encoder in a worker.
- Posters render offscreen at 4K or larger with a print layout template.
- STL: take the thickness field over the region, threshold it to a relief height map (tube height scales with thickness, clamped to printable minimums), add a base plate, and write binary STL.

---

## 8. Performance plan
| Item | High tier target |
|---|---|
| Agent update | 2M agents in 3 ms or less |
| Field diffuse/decay | 2048x2048 in 1 ms or less |
| Thickness + render + post | 6 ms or less |
| Analysis worker | Async, 1 Hz, never blocks a frame |
| Time compression | Up to the frame budget; the clock shows the achieved speed |

Quality tiers scale field resolution (1024 to 4096), agent count and post FX.
