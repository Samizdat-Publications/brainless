# BRAINLESS: Science notes

Verified facts behind each level, with where they came from. Anything not read directly from a primary source is marked **approximate** or **derived**. Paper PDFs live in `docs/papers/` (gitignored: personal-use copies, never committed or shipped).

## Paper library (`docs/papers/`)
| File | Paper | Used for |
|---|---|---|
| `tero2010_science.pdf` | Tero et al. 2010, *Science* 327:439 | Level 3 Tokyo, solver |
| `tero2010_science_SOM.pdf` | Its Supporting Online Material (Figs S1, S2) | Solver parameter sweeps, metric sanity checks |
| `nakagaki2000_nature_maze.pdf` | Nakagaki, Yamada and Toth 2000, *Nature* 407:470 | Level 2 Maze |
| `nakagaki_guy2008_softmatter_review.pdf` | Nakagaki and Guy 2008, *Soft Matter* 4:57-67 (review) | Biology numbers, maze model, path-selection rules |
| `becker2018_arxiv_slime_mold_computations.pdf` | Becker, Bonifaci, Karrenbauer, Kolev, Mehlhorn, "Two results on slime mold computations", arXiv:1707.06631v3 (2018) | Solver math: convergence and the discrete update |
| `hsu_schaposnik2021_arxiv_cell_fusion.pdf` | Hsu and Schaposnik, "Cell fusion through slime mold network dynamics", arXiv:2106.11371 (2021) | Background only for fusing (simulation study, not lab data) |

---

## Level 3, Tokyo: Tero et al. 2010

**Citation:** Tero A, Takagi S, Saigusa T, Ito K, Bebber DP, Fricker MD, Yumiki K, Kobayashi R, Nakagaki T. "Rules for biologically inspired adaptive network design." *Science* 327(5964):439-442, 22 January 2010. doi:10.1126/science.1177894

**Sources read:** main paper (4 pages) and the Supporting Online Material (Figs S1 and S2 with captions). The SOM has **no methods text**: no written formulas and no coordinate table. Formulas below are as stated in the main paper, with interpretations checked against the SOM numbers.

### Experimental setup (read from the paper)
- 36 food sources (FS, oat flakes) at the positions of major cities in the Tokyo area. Tokyo is the starting point.
- Arena bounded by the Pacific coastline. Horizontal width of each Fig. 1 panel is **17 cm**.
- A small plasmodium starts on Tokyo at t = 0. Fig. 1 time course: 0, 5, 8, 11, 16 and **26 hr** (network essentially final at 26 hr).
- It first fills much of the available land, then thins to a network of thicker tubes linking the FSs.
- Alternative protocol: let the mold spread fully first, then present all FSs at once. Similar results.
- Excess plasmodium was allowed to drain to a large FS outside the arena ("LFS" in Fig. 2A).
- Geographic constraints: an **illumination mask** with light intensity graded to keep growth on shaded, low-altitude areas; ocean and inland lakes strongly lit so nothing grows there (Fig. 2B).
- n = 21 Physarum networks for the cost statistics.

### Metrics
All three are normalized to the minimum spanning tree (MST) on the same 36 nodes.
- **Cost, TL_MST:** total network length divided by MST length. MST = 1.
- **Transport efficiency, MD_MST:** the paper calls MD "minimum distance between all pairs of nodes", normalized to the MST. Implement as the mean shortest-path distance through the network over all node pairs, divided by the same quantity on the MST. Lower is better, MST = 1. **Interpretation (approximate):** consistent with the SOM, where near-MST networks score 0.97 to 1.01 and the densest about 0.83.
- **Fault tolerance, FT:** from single-link failures (remove each link in turn). The Fig. 3 caption says "probability of disconnecting part of the network", but plotted values put the MST at 0, so implement **FT = 1 minus the fraction of links whose removal disconnects any node**. **Confirmed by the SOM:** every tree-like network in Figs S1 and S2 has FT = 0.00, and the rail figure works out (1 - 0.04 = 0.96; 0.96 / 1.8 = 0.53, the stated benefit/cost of about 0.5). Unweighted by link length (approximate; nothing in either PDF says weighted).
- **Benefit/cost, alpha = FT / TL_MST.** Fig. 3C also plots MD_MST against FT / TL_MST.

### Reported values (read from the paper)
| Quantity | Real rail | Physarum | Notes |
|---|---|---|---|
| TL_MST (cost) | about 1.8 | 1.75 +/- 0.30 (n = 21) | Illuminated networks cluster slightly closer to the rail value |
| MD_MST (efficiency) | 0.85 | 0.85 +/- 0.04 | |
| Single-link failures that disconnect | 4% | 14 +/- 4% illuminated; 20 +/- 13% unconstrained | |
| FT (1 minus the above) | 0.96 | 0.86 +/- 0.04 illuminated; 0.80 +/- 0.13 unconstrained | |
| alpha = FT / TL_MST | about 0.5 | about 0.5 | |
| Delaunay triangulation TL_MST | about 4.6 | | upper bound, fully connected planar graph |

Physarum ended with about 30% of the maximum possible number of links (Delaunay as the maximum).

### D3 bands (confirmed in M3; used by detectors/d3.ts)
Built from the Physarum spread, since the game claims "behaves like the mold", plus the light-mask constraint:
- TL_MST in **1.45 to 2.05** (Physarum mean +/- 1 sd)
- MD_MST in **0.81 to 0.89**
- FT in **0.78 to 0.98** (illuminated mean -2 sd, up to just above rail)
- No tube crosses the masked sea or lakes.

Medal tiers (DESIGN level 3) compare against the rail row: lower TL_MST, lower MD_MST, higher FT.

### Model (Tero's Physarum solver, read from the paper)
- Graph: edges are tubes, nodes are junctions. Laminar Hagen-Poiseuille flow: **Q_ij = D_ij (p_i - p_j) / L_ij**, with conductivity D_ij = pi r^4 / (8 eta).
- Each step a random FS is the source (node 1) and another random FS is the sink (node 2). Inflow I_0 at the source, outflow I_0 at the sink, flow conserved at every other node. Solve for pressures, then fluxes.
- Conductivity update: **dD_ij/dt = f(|Q_ij|) - D_ij**, with **f(Q) = Q^gamma / (1 + Q^gamma)** (sigmoid; gamma controls feedback nonlinearity).
- Initial state: a randomly meshed fine lattice of thin tubes covering the land (Fig. 4 t = 0, SOM Fig. S2A), with small random initial fluctuations of D_ij.
- Tokyo node = an aggregate of **seven** FSs (it carries more weight as the regional center).
- Typical run **I_0 = 2, gamma = 1.8**: alpha about 0.7, better than rail, efficiency about 0.85.
- Fig. 4 time scale is arbitrary units: t = 0, 1000, 3000, 29950.
- Trends: higher I_0 adds alternative routes (lower MD, higher FT, higher cost). Lower gamma adds cross-links and Steiner points. Lower I_0 or higher gamma drives toward a cheap MST-like tree.

### SOM parameter sweeps (read from Figs S1 and S2): solver regression targets
Each tuple in the SOM is (gamma, I_0, TL_MST, FT_MST, MD_MST). Our node positions and mesh will differ, so use these as **trend tests and loose bands**, not exact matches.

**Fig. S1, I_0 sweep at gamma = 1.80** (A to I):
| I_0 | 0.20 | 0.40 | 0.60 | 0.80 | 1.00 | 1.20 | 1.40 | 2.20 | 3.00 |
|---|---|---|---|---|---|---|---|---|---|
| TL_MST | 1.05 | 1.00 | 1.04 | 1.11 | 1.12 | 1.11 | 1.22 | 1.39 | 1.56 |
| FT | 0.00 | 0.00 | 0.21 | 0.38 | 0.39 | 0.38 | 0.63 | 0.92 | 0.97 |
| MD_MST | 0.97 | 1.00 | 0.99 | 0.99 | 0.96 | 0.95 | 0.96 | 0.87 | 0.85 |

**Fig. S2, gamma sweep at I_0 = 0.20** (A to I):
| gamma | 0.70 | 1.15 | 1.25 | 1.35 | 1.45 | 1.55 | 1.65 | 1.75 | 1.80 |
|---|---|---|---|---|---|---|---|---|---|
| TL_MST | mesh remains | **1.68** | 1.45 | 1.32 | 1.23 | 1.16 | 1.05 | 1.04 | 1.01 |
| FT | | **0.96** | 0.92 | 0.89 | 0.75 | 0.57 | 0.19 | 0.18 | 0.00 |
| MD_MST | | **0.83** | 0.86 | 0.90 | 0.95 | 0.96 | 1.00 | 0.98 | 1.01 |

**Rail-matching setting: gamma = 1.15, I_0 = 0.20** (S2B) gives TL 1.68, FT 0.96, MD 0.83, against rail 1.8, 0.96, 0.85. The SOM caption says this setting "closely matches the Tokyo rail network and the illuminated Physarum networks". **Use it as the default Tokyo solver setting** and the first tuning target.

Unit tests to write in M3: (1) at gamma 1.80 and I_0 0.20 the result is a tree (FT = 0); (2) FT and TL rise monotonically (allowing noise) with I_0 at gamma 1.80; (3) at gamma 0.70 the mesh does not resolve; (4) at gamma 1.15, I_0 0.20 all three metrics land in the D3 bands.

### Node positions
Not given as numbers anywhere (main paper or SOM). Best sources for digitizing: the SOM network plots (Figs S1 and S2, clean blue dots on white) and S2A, which also shows the coastline and Tokyo Bay outline. Snap identifiable towns to real coordinates; mark all as **approximate**. The rail graph comes from OSM as planned.

**Built (M3, `src/data/tokyo.json` by `tools/data/build-tokyo.ts`), all approximate.** The 35 white dots and the yellow Tokyo blob of Fig. 1A were digitised from a 600 dpi scan of the panel (830 px = 17 cm, about 5 px per km) and matched to towns by a least-squares fit of the dot pattern to GeoNames city positions (rms residual about 4 km; the north of the figure sits about 10 km south of the real map, so the northern dots were matched by their pattern, for example Maebashi and Takasaki, rather than by the nearest town). Each town is then placed at its main railway station from OSM. The 36 nodes: Hitachi, Utsunomiya, Maebashi, Kiryu, Mito, Takasaki, Ashikaga, Oyama, Kumagaya, Tsuchiura, Ageo, Sawara (Katori), Saitama (Urawa), Kashiwa, Narita, Asahi, Sakura, Choshi, Hachioji, Funabashi, Chiba, Sagamihara (Hashimoto), Togane, Ichihara (Goi), Yokohama, Kisarazu, Mobara, Fujisawa, Hiratsuka, Kamakura, Odawara, Yokosuka, Katsuura, Tateyama, Ito, and Tokyo (the hub, weight 7). The least certain identifications are Utsunomiya, Kiryu, Ashikaga, Ageo vs Omiya, Saitama (Urawa), Sagamihara and Togane. Tateyama station falls in the sea of the 1:10m coastline and was moved 0.6 km inland.
- Projection: local equirectangular about the towns' mean position, the towns' enclosing circle (radius 114 km) fitted to 0.84 of the dish radius; dishMm 170, so about 1.6 km per dish mm (the paper's panel is about 1 km per mm, so our map is slightly smaller than the paper's).
- Light mask: water (sea, Tokyo Bay, Sagami Bay) as light polygons of at most 32 vertices on a tile grid aligned to 1/256 of the field, plus Kasumigaura, Kitaura, Sotonasakaura, Inbanuma and Teganuma. No mountain mask yet (the paper graded light by altitude; optional, not built).

**Real rail graph and its metrics (computed with `src/analysis/metrics.ts`).** Towns own the track within 1.5 km of their station (8 km for the Tokyo hub); from each town a search along the track stops at the first other town it reaches, and the union of those town-to-town tracks is contracted to towns plus track junctions (non-food nodes). Two variants are stored:

| Network | Links | TL_MST | MD_MST | FT | Notes |
|---|---|---|---|---|---|
| Paper, Tokyo rail | | about 1.8 | 0.85 | 0.96 | Fig. 2D, drawn with straight links |
| JR + main private lines, track lengths | 77 | 2.97 | 0.86 | 0.96 | the stored `rail.graph` |
| JR + main private lines, straight links | 77 | 2.51 | 0.78 | 0.96 | `rail.metricsChord` |
| JR only, track lengths | 64 | 2.20 | 0.89 | 0.88 | `rail.jrOnly` |
| JR only, straight links | 64 | 1.94 | 0.80 | 0.88 | |

MD and FT of the stored graph match the paper; TL is higher, because our graph keeps every private line that is the shortest track between two towns (the paper's Fig. 2D is sparser, about JR main lines). Treat the rail TL as a band to compare against, not a target; the paper's 1.8 stays the D3 reference.

---

## Level 2, The Maze: Nakagaki, Yamada and Toth 2000

**Citation:** Nakagaki T, Yamada H, Toth A. "Maze-solving by an amoeboid organism." *Nature* 407:470, 28 September 2000.

**Source read:** the one-page brief communication (Supplementary animation not in hand).

### Setup (read from the paper)
- A growing tip from a large plasmodium (cultured in a 25 x 35 cm trough) was cut into small pieces and placed in a maze made by cutting plastic film laid on agar. The pieces spread and fused into one organism filling the maze, avoiding the dry plastic.
- Plasmodium wet weight **90 +/- 10 mg**. Scale bar in Fig. 1 is 1 cm; the maze is roughly 3 to 3.5 cm across (approximate, from the figure).
- Food: two agar blocks **0.5 x 1 x 2 cm** containing nutrient (**0.1 mg per g of ground oat flakes**), placed at the start and end points.
- **Four possible routes**, made of two choices in series: alpha1 (41 +/- 1 mm) or alpha2 (33 +/- 1 mm), then beta1 (44 +/- 1 mm) or beta2 (45 +/- 1 mm).
- Timeline: **4 hr** after placing the food, dead-end pseudopodia have shrunk and tubes remain along the competing routes; **4 hr later (about 8 hr total)** a single thick tube follows the shortest route.

### Results (Fig. 1d, read from the paper)
Counts of which segments carried a tube, over **19 trials**:
| alpha used \ beta used | none | beta1 | beta2 | both betas |
|---|---|---|---|---|
| none | 2 | 0 | 0 | 0 |
| alpha1 only | 0 | 0 | 0 | 0 |
| alpha2 only | 0 | 5 | 6 | 3 |
| both alphas | 0 | 0 | 0 | 3 |

- The shorter alpha2 (about 22% shorter than alpha1) was **always** chosen whenever a path formed (17 of 19). alpha1 was never used alone.
- beta1 vs beta2 split about evenly: their 2% length difference is within the meandering of the tube.
- 2 of 19 trials formed no connecting tube.
- Mechanism given: food raises local contraction frequency, waves travel toward lower frequency; a tube is reinforced when it lies parallel to the local contraction wave and decays when perpendicular.

### Route totals and the D2 criterion (derived)
Total route lengths: alpha2+beta1 = 77 mm (optimal), alpha2+beta2 = 78, alpha1+beta1 = 85, alpha1+beta2 = 86. The longest is only 1.12x the optimum, so **the D2 rule "within 1.15x of optimal" accepts every route, including the alpha1 routes the real mold never chose.** A threshold of **1.05x** (80.9 mm) accepts exactly the routes the mold chose. **Adopted 2026-11-19 (Stewart, DECISIONS D-016):** D2 is now within 1.05x of optimal.

### Built maze (M3, `src/data/maze-nakagaki2000.json` by `tools/data/build-maze.ts`)
- The paper has photographs only. The layout is a schematic reconstruction of Fig. 1a and 1c (approximate): start on the left edge, end on the bottom edge, a doorway between the alpha half and the beta half (the junction), alpha1 the outer loop and alpha2 the inner shortcut, beta1 the inner corridor that jogs round a foot and beta2 the outer corridor, plus dead ends (a comb in the middle, pockets bottom left and bottom middle, a closed-top pocket between the betas). Measured from the photo with the 1 cm scale bar, the real maze is about 4.4 cm across (larger than the 3 to 3.5 cm noted above).
- Each route is the taut tube line: the shortest path keeping 1 mm of agar from the plastic. Four wall positions are tuned so the taut lengths are exactly 41, 33, 44 and 45 mm at the paper scale; the free shortest start-to-end path is 76.9 mm against alpha2 + beta1 = 77. The design is then scaled by 1.27 into the 90 mm dish (maze about 48 x 51 mm), so every ratio is exact; the 1 x 2 cm food blocks scale with it and sit outside the frame at the two gaps. Everything outside the frame except the blocks is plastic (barrier), as in the experiment.

### Maze model (from Nakagaki and Guy 2008 review, section 4)
- Same flow network as Tero, with two food sources as source and sink (S1 + S2 = 0) and **dD/dt = f(|Q|) - a D**.
- Two-path ring analysis with **f = |Q|^m**: m = 1 always selects the shorter path; m > 1 selects either path depending on initial thickness; m < 1 keeps both. **The maze simulation used m = 1** (the original "Physarum solver"), which reproduces the order: dead ends collapse first, longer connections next, shortest path remains. Proven to converge to the shortest path on any graph (Bonifaci, Mehlhorn and Varma 2012, cited in Becker et al.).
- So: **Maze uses linear f (m = 1); Tokyo uses the sigmoid with gamma.** One solver, two settings.

---

## Biology numbers (Nakagaki and Guy 2008 review)
- Shuttle streaming: rhythmic gel contraction with a period of **about 2 minutes**; maximum sol flow speed **about 1 mm/s**.
- Tube adaptation is slow, **10 to 20 minutes**, an order of magnitude slower than streaming, so the solver may treat flow as steady and sources as constant.
- Forced anti-phase oscillation between two regions grows a thick connecting tube within about 15 to 25 minutes; two plasmodia that meet form thick tubes within about 21 minutes (none at 4 minutes).
- Path-selection experiment: five links of 2, 4, 6, 8 and 10 cm between two food sources; typically only the shortest and second shortest survive. Larger food (7, 10, 13 cm^2) keeps more links alive; the model uses a sigmoid f with exponent 3 for this.
- Sigmoid f rationale: real tubes have a maximum thickness, and the sol barely flows at small pressure differences (thixotropy).

## Solver math (Becker et al. 2018)
- Standard form: x_e' = |q_e| - x_e, with resistance c_e / x_e and unit current forced from source to sink. Equilibrium is flow = capacity on every edge.
- The explicit discrete update **x(t+1) = (1 - h) x(t) + h |q(t)|** (forward Euler with step h) is proven to converge for the shortest-path case, and the paper shows the step size does not have to shrink with the target accuracy. Practical takeaway for the M3 solver: plain forward Euler with a fixed step (h well below 1) is sound; no implicit integrator needed.

## Solver implementation (M3, `src/analysis/solver/`)
- **Model as above**, one random source and one random sink food node per iteration (pick weights per terminal; the Tokyo hub can carry weight 7), forward Euler **h = 0.05** (each D averages roughly the last 20 pairs; h = 0.02 and 0.01 gave the same picture within run-to-run spread), initial D = 1 with +/- 10% noise, decay a = 1. An edge is removed when D < 1e-9 x the max live D. A higher floor (1e-6 absolute) cut off food nodes that went unpicked for about 120 iterations early in the run, so the floor is deliberately low.
- **Defaults:** Tokyo gamma 1.15, I_0 0.20 (the S2B rail-matching setting); maze f = |Q| (m = 1), I_0 = 1.
- **Pressure solve:** conjugate gradient preconditioned by a sparse LDL^T factor of the grounded Laplacian (nested dissection order), refreshed when CG needs more than 3 iterations. The Jacobi-preconditioned CG path is kept as a cross-check (same flows to 1e-7 in the tests).
- **Maze checks pass:** on a two-route ring with dead ends, the dead ends die first, then the longer route, and D on the short route settles at I_0. On a 6 x 6 grid maze with random tube lengths, the Dijkstra shortest path is the only strong route.
- **Performance (Node, dev PC, best of 3), 2000 iterations on a 2924-edge mesh:** 380 ms at gamma 1.15 and 240 ms at gamma 1.8 (Jacobi-preconditioned CG: 2.9 s and 1.8 s). Most of the cost is the first ~400 iterations, while the whole fine mesh is still alive.

**Measured sweeps on the stand-in layout** (`standin.ts`: bay-shaped arena, hub at the head of the bay with weight 7, 35 random food points, about 1200-node jittered triangular mesh; 3000 iterations; metrics over the live edges). Each cell is TL / FT / MD. Layout 4 is the one the unit tests use.

| gamma (I_0 0.20) | SOM Fig. S2 | Layout 4 | Layout 3 | Layout 5 |
|---|---|---|---|---|
| 0.70 | mesh remains | 22.6 / 1.00 / 0.66 (mesh remains) | 22.1 / 1.00 / 0.62 | 22.4 / 1.00 / 0.58 |
| 1.15 | 1.68 / 0.96 / 0.83 | 1.72 / 0.97 / 0.79 | 1.62 / 1.00 / 0.75 | 1.99 / 0.99 / 0.68 |
| 1.35 | 1.32 / 0.89 / 0.90 | 1.48 / 0.93 / 0.85 | 1.41 / 0.90 / 0.81 | 1.53 / 0.85 / 0.73 |
| 1.55 | 1.16 / 0.57 / 0.96 | 1.31 / 0.75 / 0.93 | 1.26 / 0.88 / 0.89 | 1.27 / 0.65 / 0.81 |
| 1.80 | 1.01 / 0.00 / 1.01 | 1.16 / 0.34 / 1.06 | 1.36 / 0.93 / 0.93 | 1.22 / 0.46 / 0.95 |
| 2.20 | (not in the SOM) | 1.17 / 0.00 / 1.25 | 1.16 / 0.00 / 1.24 | 1.16 / 0.00 / 1.05 |

| I_0 (gamma 1.80) | SOM Fig. S1 | Layout 4 | Layout 3 | Layout 5 |
|---|---|---|---|---|
| 0.20 | 1.05 / 0.00 / 0.97 | 1.16 / 0.34 / 1.06 | 1.36 / 0.93 / 0.93 | 1.22 / 0.46 / 0.95 |
| 0.60 | 1.04 / 0.21 / 0.99 | 1.19 / 0.32 / 1.04 | 1.23 / 0.81 / 0.93 | 1.28 / 0.64 / 0.92 |
| 1.00 | 1.12 / 0.39 / 0.96 | 1.38 / 0.86 / 0.91 | 1.27 / 0.86 / 0.88 | 1.40 / 0.79 / 0.83 |
| 1.40 | 1.22 / 0.63 / 0.96 | 1.38 / 0.86 / 0.91 | 1.32 / 0.91 / 0.86 | 1.41 / 0.83 / 0.81 |
| 2.20 | 1.39 / 0.92 / 0.87 | 1.48 / 0.94 / 0.88 | 1.39 / 0.94 / 0.83 | 1.62 / 0.96 / 0.79 |
| 3.00 | 1.56 / 0.97 / 0.85 | 1.47 / 0.92 / 0.86 | 1.52 / 0.98 / 0.80 | 1.70 / 0.95 / 0.76 |

What matches and what does not (to revisit with the digitised Tokyo nodes):
- **All SOM trends hold:** lower gamma costs more, tolerates more faults and shortens paths; higher I_0 adds routes; gamma 0.70 keeps the mesh.
- **gamma 1.15, I_0 0.20 (test 4):** TL and FT fall in the D3 bands on layout 4 (1.72, 0.97). **MD is below the 0.81 to 0.89 band on every stand-in (0.68 to 0.79)**: on random layouts the MST takes long detours, so any loop shortens paths a lot. The test keeps MD in a looser 0.70 to 0.89 band.
- **gamma 1.80, I_0 0.20 (test 1) is not a tree on the stand-ins:** one or more large loops survive (FT 0.34 to 0.93). The full tree (FT 0) appears by gamma 2.2 on all three layouts. On a uniform disc layout the shift is larger (loops until gamma 2.6). So the tree threshold depends on the layout; the test checks "near-MST, FT under 0.5, tree by gamma 2.2" instead of FT 0 at gamma 1.8.
- Trees here have TL about 1.15, not 1.0: tubes follow the lattice, which zigzags about 10 to 15% over straight lines.

## Consolidation in the sim and detectors D2, D3 (M3, `src/sim/physarum/`)
How the agent sim and the solver combine, and how D2 and D3 measure the result. Calibration and tuning history: DECISIONS D-020.
- **Hybrid stage** (`consolidate.ts`): every few sim minutes the visible thickness is read back, the tube network is extracted (`src/analysis/extract`), the Tero solver runs on that graph (maze: f = |Q|, m = 1; Tokyo: sigmoid, gamma 1.15, I_0 0.20, hub weight 7), and its conductivity goes back to the agents as guidance (vein strength G) plus extra death on weak tubes. The solver is warm started between consolidations, so one adaptation runs through the re-extractions. The solver only steers; it never draws the network the detectors measure.
- **"Visible"** is thickness 0.10 or more (hysteresis down to 0.05 for extraction), the level at which the gel shader starts drawing (`covLo`). Readback: max of each 4 x 4 block of the export's thickness (256 squared at field 1024).
- **D2 (maze).** Path: the shortest food-to-food path through the visible network, measured outside the two blocks, against the data's optimal block-to-block length (107.2 dish mm). The visible sim tube hugs the walls closer than the data's 1 mm (paper scale) clearance and cuts the corners at the leads, so it runs 4 to 8% shorter than the data's taut line (ratios 0.92 to 0.99 measured). At that offset a taut alpha1 tube would also fit under 1.05x, so D2 also checks the route directly, which is what D-016 asks ("only the routes through alpha2"): at least 70% of the alpha2 centreline and at most 50% of the alpha1 centreline within 2 mm of the path. The two alpha corridors share only their ends: a real alpha1 path covers about 95% of alpha1 and 11% of alpha2, the sim's alpha2 paths 80 to 96% of alpha2 and 14 to 26% of alpha1. Dead ends: the comb, pockets and bays, defined as free agar more than 5 mm (geodesic, through agar) from every route centreline (`maze-geom.ts`, about 31% of the maze's agar); visible tube length there is the skeleton length of the thresholded thickness, and its peak is taken from the food event on (before it the dense inoculum pieces are blobs, not tubes).
- **D3 (Tokyo).** The draft bands above are used unchanged (TL_MST 1.45 to 2.05, MD_MST 0.81 to 0.89, FT 0.78 to 0.98); the solver notes' looser MD band (0.70 to 0.89) was for the stand-in layouts and is not needed on the digitised towns. Water: network length over the light-mask polygons (eroded by one readback cell, so a tube along the coast does not count) at most 1% of the total. Every town must sit on the network's largest component (snap radius 0.012 dish units, 2.2 mm; oats are 0.009).
- **Solver alone on the real Tokyo layout** (land-only jittered lattice, spacing 0.012, 3000 iterations; metrics over the live edges): gamma 1.15, I_0 0.20 gives TL 2.00, MD 0.83, FT 0.91; gamma 1.25 gives 1.53, 0.89, 0.81; gamma 1.35 gives 1.39, 0.88, 0.70. So the SOM rail-matching setting lands in the D3 bands on the digitised towns too (the stand-in layouts had MD 0.68 to 0.79). On a coarser lattice (spacing 0.02) rasterized and run through D3: TL 1.94, MD 0.82, FT 0.93, no water (a unit test).
- **Harness results** (5 seeds each, field 1024, about 5 s of GPU time per seed): maze (final settings, 3 batches): 5/5, 5/5, 4/5; path 0.93 to 1.00x of the data optimum, always through alpha2, dead ends 95 to 100% retracted; the failing seed never got both blocks onto one extracted component, so no consolidation ran. Tokyo (final settings, 3 batches): 4/5, 4/5, 3/5 (11 of 15 seeds); passing seeds TL 1.51 to 1.99, MD 0.81 to 0.87, FT 0.80 to 0.91, water 0 to 0.3%; failures were a town off the visible network (Ito twice), FT 0.71, and MD 0.79 with TL 2.03. After the D3 robustness pass (bridge floor for food spokes, shore clearance, no solver tubes across open water) D3 passes about 34 of 40 seeds, and the full `qa:sim` passes every scenario (D1, D2, D3, D9, D11, rule 4 of 5; latest run 5/5, 5/5, 4/5, 5/5, 5/5, the D3 failure one town, Sagamihara, off the network). The look build's maze and Tokyo presets run these same scenarios, consolidation included (solver in a worker), so S4 and S5 show detector-judged runs.
- **Known limits.** The maze's beta1 and beta2 both survive in some seeds for a while, as in 3 of 17 of the paper's trials; D2 judges only the shortest visible path. Tokyo's network depends on the consolidation start (a too-early first solve on a half-spread mesh gives sparser networks); the start is tied to step 2200 plus all towns reached. Runs are not bit-reproducible (GPU atomics), so pass counts vary by about one seed between batches.

## Fusion (Hsu and Schaposnik 2021, background only)
- Agent-style "CELL" model simulations, not lab data. Findings in that model: merge time grows linearly with distance; nearest cells merge first; smaller cells move faster and mix cytoplasm better.
- Fine as a sanity check for the split and fuse feel. **Do not cite as experimental fact** on in-game cards; level 7's fusion claim must come from Vogel and Dussutour 2016.

---

## Level 4, Highways: Adamatzky et al. 2013 and the per-country papers

**Citation (survey):** Adamatzky A, Akl S, Alonso-Sanz R, van Dessel W, Ibrahim Z, Ilachinski A, Jones J, Kayem AVDM, Martinez GJ, de Oliveira P, Prokopenko M, Schubert T, Sloot P, Strano E, Yang X-S. "Are motorways rational from slime mould's point of view?" *Int J Parallel, Emergent and Distributed Systems* 28(3):230-248 (2013); arXiv:1203.2851.

**Source read:** the arXiv preprint (v1, 13 March 2012), full text. The per-country papers it summarises were not read; their citations are copied from its reference list (journal details for the ones listed there as "accepted" or "submitted" in 2012 are **approximate**).

### Setup (read from the survey)
- 14 regions: Africa, Australia, Belgium, Brazil, Canada, China, Germany, Iberia, Italy, Malaysia, Mexico, the Netherlands, UK, USA.
- 2% agar (Select agar, Sigma Aldrich) cut in the shape of each region, in polystyrene square Petri dishes **120 x 120 mm or 220 x 220 mm**.
- Oat flakes at the most populated urban areas. Numbers used: Africa 35, Australia 25, Belgium 21, Brazil 21, Canada 16, China 31, **Germany 21, Iberia 23, Italy 11**, Malaysia 20, Mexico 19, Netherlands 21, **UK 10, USA 20**.
- The plasmodium (on an oat flake) is always inoculated in the **capital**. Dishes kept in darkness at **22 to 25 C**, scanned every 12 or 24 h.
- Comparison: a "Physarum graph" (an edge between two urban areas if a tube linked them in at least one run, weighted by how often) thresholded to the sparsest still-connected graph, against a "motorway graph" (an edge from a to b when a motorway from a passes near b without passing near another urban area). Measures: number of independent cycles, cohesion, shortest paths, diameter, Harary index, Randic index. **Not** Tero's TL, MD and FT; the game adds those.
- Findings: the mold matched the motorways at least partly everywhere; best overall matches Belgium, Canada and China; the Randic index matched best across regions.

Per-country papers (from the survey's reference list): UK, Adamatzky and Jones 2010, *Int J Bifurcation and Chaos* 20:3065-3084; Iberia, Adamatzky and Alonso-Sanz 2011, *BioSystems* 105:89-100; USA, Adamatzky and Ilachinski, "Slimy interstates", *Complex Systems* (accepted in 2012); Germany, Adamatzky and Schubert, "Schlauschleimer in Reichsautobahnen" (submitted in 2012; *Kybernetes* 2012 is approximate); Italy, Strano, Adamatzky and Jones, "Vie Physarale: evaluation of Roman roads with slime mould", *Int J Nanotechnology and Molecular Computation* (in press in 2011).

### What the game builds (M4, `src/data/maps/<country>.json` by `tools/data/build-highways.ts`), all approximate
- **Food nodes:** Natural Earth 1:10m populated places, `pop_max` (metropolitan population) over a per-country threshold (UK 400k, USA 1.6M, Germany 300k, Italy 150k, Spain 200k); places within 25 to 60 km of a bigger one are merged into it; mainland only (the country polygon holding the capital: Great Britain without Northern Ireland, Italy without Sicily and Sardinia, Spain without the islands). That gives 18 to 27 nodes, denser than the papers' 10 to 23 (the M4 brief asked for about 15 to 30). Our Spain is Spain only; the paper's Iberia includes Portugal. Inoculation at the capital, as in the papers.
- **Projection:** Lambert azimuthal equal-area about the mainland's bounding-box centre (equirectangular would stretch the USA by about 18% east-west at the Canadian border); the mainland's enclosing circle fills 0.9 of the dish radius.
- **Light mask:** everything in the dish outside the mainland is lit (the papers cut the agar to the country; the game cuts it with light), plus big lakes from Natural Earth. Polygons of at most 32 vertices on the 1/256 tile grid (shared code in `tools/data/mask.ts`); 184 to 400 polygons per country (Tokyo has 166).
- **Real network: FALLBACK USED.** The public Overpass servers were at capacity during the build (HTTP 502 "all query workers are busy"; the mirrors timed out), so every country was built from **Natural Earth 1:10m roads** (`expressway = 1` as motorway; other Major and Secondary Highways, Beltways and Bypasses as trunk). The OSM path (tiled `highway=motorway` and `highway=trunk` queries, cached under `assets/build/data/highways/`) is in the builder; rerun `npx tsx tools/data/build-highways.ts` without `--source=ne` when Overpass is free. At dish scale (6 to 31 km per dish mm) the 1:10m roads sit well within one field pixel of OSM.
- **Graph method:** roads are densified and snapped to a grid (1.5 km; 4 km for the USA), so dual carriageways and interchanges merge and crossing roads connect. Urban areas own the road within 8 to 15 km. From each urban area a shortest-route search (trunk roads cost 3x, so routes keep to motorways where they exist) stops at the first other urban area it reaches; the union of those routes is contracted to urban areas plus road junctions, as for the Tokyo rail. A motorway-only variant is stored too; it leaves some cities off the network in the UK (Brighton, Bournemouth, Middlesbrough, Southend) and Italy (Lecce).
- **Similarity baselines:** buffer-overlap F1 (`src/analysis/proximity.ts`, buffer 0.015 dish units, about 2.6 dish mm) of the MST, Gabriel graph and relative neighbourhood graph on the same nodes against the real network, to calibrate the level 4 medal threshold (F1 0.5).

### Real networks and their metrics (`src/analysis/metrics.ts`, lengths along the road)
| Country | Nodes (paper) | Links | TL_MST | MD_MST | FT | TL straight links | Motorways only TL / MD / FT | F1 of MST / Gabriel / RNG | km per dish mm |
|---|---|---|---|---|---|---|---|---|---|
| UK (Great Britain) | 18 (10) | 82 | 2.68 | 0.86 | 0.94 | 2.50 | 1.73 / 0.98 / 0.80, not connected | 0.70 / 0.77 / 0.74 | 6.4 |
| USA (lower 48) | 27 (20) | 315 | 5.07 | 0.74 | 1.00 | 4.71 | 4.16 / 0.74 / 1.00 | 0.53 / 0.67 / 0.55 | 30.7 |
| Germany | 22 (21) | 127 | 3.99 | 0.75 | 0.98 | 3.64 | 3.50 / 0.76 / 0.96 | 0.48 / 0.56 / 0.50 | 5.8 |
| Italy (mainland) | 22 (11) | 83 | 2.37 | 0.89 | 0.92 | 2.08 | 1.53 / 1.11 / 0.71, not connected | 0.63 / 0.70 / 0.63 | 7.6 |
| Spain (mainland) | 21 (23, Iberia) | 120 | 3.38 | 0.77 | 0.99 | 3.05 | 2.73 / 0.81 / 0.97 | 0.56 / 0.66 / 0.58 | 7.4 |

Links counts edges between urban areas and junctions; FT is Tero's (single-link failures). Real road networks are dense and redundant: their TL (2.4 to 5.1) is well above the Tokyo rail's 1.8 and their FT is near 1, so a mold network will usually beat them on cost and rarely on fault tolerance.

## Level 1, First Contact: card sources
Numbers on the card (shuttle streaming about 2 minutes, peak flow about 1 mm/s, tube adaptation 10 to 20 minutes) are from Nakagaki and Guy 2008 (above). The sclerotium (the dry, starved dormant form that water revives) is standard Physarum biology, as modelled by D9; the card quotes no number for it.

## Level 5, Memory Without a Brain: Reid et al. 2012

**Citation:** Reid CR, Latty T, Dussutour A, Beekman M. "Slime mold uses an externalized spatial 'memory' to navigate in complex environments." *PNAS* 109(43):17490-17494, 2012. doi:10.1073/pnas.1215037109 (open access, PMC3491460).

**Sources read:** the PMC full text (Results and Methods), through a web summary in M5; the PDF is not yet in `docs/papers/`. Numbers below were stated in the text; the figure values (mean times) were not read.

### Setup (read from the paper)
- An 8.6 cm Petri dish with a circle of agar, either blank or coated with extracellular slime (the slime-coated agar was cut from 30 cm dishes the mold had already covered).
- A U-shaped trap of acetate in the dish center: base 5.2 cm, vertical arms 3.5 cm. Its dry surface stops the plasmodium, but glucose diffuses through the agar underneath it.
- Goal: 50 uL of 2% (w/v) glucose in a 0.5 cm well behind the base of the trap, added just before the plasmodium. Start: a 1 mm square piece of plasmodial search front in the start zone inside the trap, so the gradient draws the mold into the base.
- Time limit 120 h; 24 plasmodia per condition (48 in all).

### Results (read from the paper)
- Blank agar: **96%** reached the goal within 120 h (23 of 24). Slime-coated agar: **33%** (8 of 24).
- Blank-agar plasmodia reached the goal faster (t(29) = -2.667, P = 0.012) and spent less time inside the trap (t(46) = -2.539, P = 0.016). Mean times are only in Figs. 4B and 4C (not read).
- Interpretation: the mold avoids agar it has already covered with its own slime, so the residue acts as an external record of where it has searched; coating the agar beforehand masks that record.

### What the game builds (M5, `qa/scenarios/d4-memory.json`, all approximate)
- Mechanism: the `slime` channel gains `slimeRate` per step wherever the mold is and decays very slowly (`slimeDecay` 2e-6 per step, a half-life of about 190 sim hours at 2 s per step), so it marks everywhere the mold has been, including where it has retracted. Agents subtract `wSlime * (1 - exp(-slime / slimeK))` when sensing (toggle `slimeMemory`). The term is relative, so where every option is slimed it cancels (the "only route" case), and saturated pre-coated agar carries no information at all.
- Trap: dish 86 mm, base 52 mm, arms 35 mm, glucose well 5 mm, as in the paper; the trap is barrier value 0.4 (a film: agents cannot cross, chemo diffuses under it). 20 trials run as lanes of one GPU run, fresh and coated in a checkerboard.
- Time is compressed: the budget is 24000 steps (about 13 sim hours at 2 s per step), not 120 h. Chemotaxis is raised and front pressure lowered for this scenario so the gradient draws the mold into the base, as the paper's start zone does.
- Result (M5, two 5-seed runs, 100 trials per condition): fresh 96 of 100 escaped, coated 11 of 100. Paper: 96% and 33%. External memory is off by default (it lengthened the Tokyo network past the D3 band) and on for this scenario. Without memory (`slimeMemory` 0) on fresh agar a sweep gave about 40%, close to the coated rate, which is the paper's point: coating removes the memory.
- Player choice (M8, E13, docs/AGENCY.md): the start piece against the trap wall (lane x 0.45), in the start zone (0.52, the scenario) or near the mouth (0.64). Sweeps: wall, fresh 5 to 9 of 10 escaped and later (median escape step about 5300 to 13100 against about 3550), coated 0 to 2; mouth, fresh 9 to 10 of 10 within about 1500 to 2000 steps, coated 3 to 6 of 10, ratio 1.67 to 3.3 (4 of 5 pass). The paper tested one start zone only; that a deeper start makes escape harder and a start near the mouth makes the memory matter less is the model's prediction, not a published result.

## Level 6, The Balanced Diet: Dussutour et al. 2010

**Citation:** Dussutour A, Latty T, Beekman M, Simpson SJ. "Amoeboid organism solves complex nutritional challenges." *PNAS* 107(10):4607-4611, 2010. doi:10.1073/pnas.0912198107 (open access, PMC2842061).

**Sources read:** the PMC full text, through a web summary in M5; the PDF is not yet in `docs/papers/`. The selected intake ratios are only plotted (Figs. 3 and 4), so no numeric spread is recorded here.

### Experiments and results (read from the paper)
- No choice: 350 plasmodial fragments on 35 diets varying protein:carbohydrate (P:C) ratio and total concentration (17 ratios from 9:1 to 1:9 at 80 g/L; 9 ratios at 40 and at 160 g/L). Growth was best on **2:1 P:C** ("two times more protein than carbohydrate"). Growth fell sharply above 60 g/L carbohydrate, and none survived above 60 g/L glucose.
- Two choices: 60 fragments, each between two complementary foods at 80 g/L: 2:1 vs 1:6, 3:1 vs 1:9, 4:1 vs 1:8, 6:1 vs 1:2, 8:1 vs 1:4, 9:1 vs 1:3 (n = 10 each). The molds spread over the two patches in proportions that gave the same diet as the best no-choice diet, and growth did not differ between pairs.
- Eleven foods in a ring (9:1 to 1:9, 80 g/L), 30 molds: they avoided the carbohydrate-biased foods (1:4, 1:6, 1:9) and preferred 1:1 and 2:1, reaching the optimal growth rate.
- **Target ratio used in the game: 2 P : 1 C** (`targetPC` 2).

### What the game builds (M5, `qa/scenarios/d5-diet.json`, all approximate)
- Mechanism (`nutrientBalance`, `sim.ts` `foodBalance`): the protein fraction x of the dish's cumulative intake (with a small prior at the target) gives each food of protein fraction r a preference b = clamp(`nbGain` (t - x)(r - x), -1, 1), t = 2/3. Positive b raises the food's chemo emission (times exp(b)) and the sensed value of its disk (`wBalance` b); negative b also lets agents on that food die back (`balKill`), so biomass moves to the other food. At the target every food is neutral, so foods with the target ratio (all M1 to M4 levels use 2:1) behave as before.
- Intake is the dish's (the lane's) total, not each labeled piece's: labeling splits one connected plasmodium at thin tubes, and per-piece intake made a lobe on the carbohydrate food and the body on the protein food each reject their own food.
- Scenario: two of the paper's pairs, 6:1 vs 1:2 and 9:1 vs 1:3, a quarter dish either side of the inoculum, with balancing on (judged) and off (control). Eating both alike would give about 1.4:1.
- Result (M5): the balanced lanes end between 1.88 and 2.10 when the colony keeps a tube to both foods (controls range 0.8 to 2.6, so the passive outcome is far from 2:1). A lane that loses its tube to the food it needs stops eating and freezes off target (2.3 to 2.5 on 2 of 10 lanes), so D5 passed 3 of 5 seeds in the last run, short of the 4 of 5 rule.
- Nutrient hunger (M5, third D5 pass; a game mechanism, not from the paper): a lane whose intake is off target and that eats none of the foods on the far side of the target grows hungry for them (`nbHunger`, `hungerHours`, `hungerFade`, `hungerDev`); those foods read b + 2 x hunger, so their smell and pull grow until the mold re-grows a tube. With it D5 passed 4 of 5 seeds (seed 2 lane 0 still drifted to 2.49 while eating the protein food late in the run).

## Level 7, Learning to Ignore: Boisseau, Vogel and Dussutour 2016; Vogel and Dussutour 2016

**Citations:** Boisseau RP, Vogel D, Dussutour A. "Habituation in non-neural organisms: evidence from slime moulds." *Proc R Soc B* 283(1829):20160446, 2016. doi:10.1098/rspb.2016.0446 (open access, PMC4855389). Vogel D, Dussutour A. "Direct transfer of learned behaviour via cell fusion in non-neural organisms." *Proc R Soc B* 283(1845):20162382, 2016. doi:10.1098/rspb.2016.2382.

**Sources read:** the two abstracts and press summaries through a web search in M5 (PubMed, the ULB repository record, CNRS and phys.org releases). The PDFs are not yet in `docs/papers/`; the bridge size and schedule on the level 7 card came from the earlier M5 content pass and are not re-checked here.

### Findings (from the abstracts)
- Habituation: molds had to cross an agar bridge laced with quinine (4 mM) or caffeine (1 mM) to reach food, once a day for 5 days. They learnt to ignore the bitter substance when it was repeated and responded again after it was withheld for a while (response decline and spontaneous recovery). Molds habituated to quinine still avoided caffeine and the reverse (stimulus specificity), which rules out sensory adaptation or motor fatigue.
- Transfer by fusion: molds habituated to salt passed the habituation to naive molds by fusing with them; a mixed fusion of a few habituated with many naive molds still responded like a habituated one, and the fusion had to last a minimum time. The press release puts that time at about 3 hours, when a vein had formed at the fusion point (approximate; the vein as the channel is the authors' interpretation).
- Not in the abstracts and not used as numbers: the actual crossing times per day.

### What the game builds (M5, `qa/scenarios/d6-habituation.json`, all approximate)
- Colony state h (1 naive, down to `habMin` 0.1). Exposure is the share of the colony's agent-steps on repellent agar over `habContactRef` (0.0002, so any contact counts); h falls toward `habMin` at `habRate` 0.4 per sim hour of exposure and recovers toward 1 at `habRecover` 0.005 per hour without (rest between days is applied as `restHours` 20).
- The bridge acts by a stochastic clock (`repelSlow` 4): on repellent agar an agent acts on one step in dil = 1 + 4 x repel x h and holds its place on the others (still counted, depositing, lit and exposed); its fresh margin also stays front dil times longer. Its path, growth and death are the plain ones in slowed time, so the front crosses a bitter bridge as on plain agar, dil times slower, and the delay grades with h. (This replaced an earlier dilation that divided speed, front pressure, division and dying by dil, which let slowed probes stall and made the crossing erratic.) Sensing aversion (`wRepel`) is off in the scenario: with it the crossing was all or nothing. A bitter bridge is a persistent painter (`addBitterBridge`; quinine paints 1, caffeine 0.8, a game choice).
- Fusion: the merged colony's h = mix(mass-weighted h, lowest parent h, `fuseBias`) (TECH 2.3: biased toward the habituated parent; default 0.9, the D6 scenario uses 1). Vogel and Dussutour 2016 report that a fused entity whose habituated share was above about 0.4 responded like a fully habituated one (the 0.4 figure is from the content pass summary of the paper, approximate, not re-checked against the PDF), so in the game the fused mold simply takes the trained parent's h. The tracker applies the rule at every merge; D11 checks the same rule. No minimum fusion time is modeled.
- Days: each lane is reset every 6000 steps (`resetLane`: the mold goes back to the start with its h carried). Crossing delay = first contact with the bridge to first bite of the oat beyond it.
- Result (M5, stochastic clock): every lane habituates (h at day end about 0.37, 0.20, 0.15) and D6 passed 5 of 5 seeds: trained delays fall each day on every lane (day 1 about 45 to 51 sim minutes, day 2 about 27 to 38, day 3 about 22 to 26; delay drop 0.48 to 0.53), the fused trained plus naive mold crosses on day 3 at 0.91 to 1.18 times the trained lanes' delay, and the naive lane meets quinine on day 3 at about 48 to 53 minutes, like a day 1 mold. The earlier dilation passed 2 to 3 of 5 (a trained lane that never crossed on day 1, fused lanes 31% and 98% slower). Crossing a bridge is still a front event (first agent across).

## Level 8, It Saw That Coming: Saigusa, Tero, Nakagaki and Kuramoto 2008

**Citation:** Saigusa T, Tero A, Nakagaki T, Kuramoto Y. "Amoebae anticipate periodic events." *Physical Review Letters* 100:018101, 2008. doi:10.1103/PhysRevLett.100.018101 (Hokkaido University repository).

**Sources read:** abstract fragments and the Nature news piece through a web search in M5; the PDF is not yet in `docs/papers/`.

### Findings (from the abstract)
- Plasmodia exposed to unfavourable conditions in three pulses at a constant interval slowed down at each pulse. Later, under favourable conditions, they slowed down on their own at the time the next pulse would have come. After this had happened several times locomotion returned to normal, but a single later pulse brought the anticipation back (recall of the period). The authors modelled it as a dynamical system (a population of oscillators of different periods).
- The level 8 card's chamber numbers (about 26 C, 90% humidity, pulses of about 10 minutes, intervals of about 30 to 90 minutes) are marked approximate there and are not re-checked here.

### What the game builds (M5, `qa/scenarios/d7-anticipation.json`, all approximate)
- Pulses (`setPulseSchedule`): cold (temperature 0.2, slowed by `temperatureSpeed`) and or dry (humidity 0.45, slowed by `drySpeed`) over chosen lanes.
- Each colony keeps a bank of 48 oscillators with periods from 10 to 180 sim minutes. A stress onset under the colony resets every phase; oscillators that ran about one cycle since the previous onset move their memory toward cos(2 pi dt / T)^2 (`anticGain` 0.6), the onset re-expresses memory as amplitude, the amplitude decays over 1.5 of its periods and the memory over 48 hours. The colony slows by 0.6 x the strongest amplitude near phase 0 (`anticAmp`, `anticSharp`). This keeps the paper's idea (oscillators of many periods, the matching ones strengthened) in a simple form.
- Result (M5): one hour pulses, three of them, then nothing. The trained lanes' speed against the control lanes dipped 22 to 23% at the first expected time and 8 to 9% at the second, and a single pulse three hours later brought back a 20% dip one hour on. D7 passed 5 of 5 seeds.

## Level 9, Haste Makes Waste: Latty and Beekman 2011

**Citation:** Latty T, Beekman M. "Speed-accuracy trade-offs during foraging decisions in the acellular slime mould *Physarum polycephalum*." *Proc R Soc B* 278(1705):539-545, 2011. doi:10.1098/rspb.2010.1624.

**Sources read:** not re-read in this pass. The setup and results below come from the level 9 card (written in the M5 content pass) and the content builder's notes on the paper; the PDF is not yet in `docs/papers/`. Treat the numbers as approximate until the paper is read.

### Setup and findings (from the level 9 card and the content builder's notes)
- Plasmodia chose among three oatmeal agar discs, 28 mm across. Easy set 10%, 6% and 2% oatmeal; hard set 10%, 8% and 6%. Stress: bright light (about 6600 lux against about 43 lux); a second experiment used 24 hours without food instead.
- On the hard choice stressed molds tended to decide faster; on the easy choice light slowed them down.
- Light by itself did not measurably change how often molds picked the best disc (p = 0.25). Accuracy was lost by speed: across all molds, fast deciders were more likely to land on the worst disc. Hungry molds picked the best disc more often.
- Overall 79% chose the richest disc on the easy set and 54% on the hard set.

### What the game builds (M5, `qa/scenarios/d8-speed-accuracy.json`, all approximate)
- Light stress (GPU, per agent, scaled by the light under it; off by default, on in the level 9 scenario): speed times 1 + `lightSpeed` x light, extra heading jitter `lightNoise` x light, and sensing noise: each of the three sensors samples at an angle jittered by up to `lightSenseNoise` x light x SA (position noise, so a strong smell is as hard to read as a weak one).
- The decision (CPU, `choiceMode`, `src/sim/physarum/choice.ts`) is a drift-diffusion style accumulator per disc. Each update a disc gains its lead in intake rate (bites times quality, as a share of the lane's agent-steps) over the best rival disc, times sim hours, plus perception noise `choiceNoise` x (1 + `lightSenseNoise` x light) x its share of bites x sqrt(hours) x a normal draw; evidence is floored at 0. The lane commits to the first disc whose evidence reaches `commitEvidence` / (1 + `lightCommit` x light). This is the usual reading of a speed-accuracy trade-off: stress lowers the decision threshold, so the decision is quick and rests on little, noisy evidence.
- Quality (1, 0.8, 0.6 for 10, 8 and 6% oatmeal) scales a disc's smell (chemo emission) and the nutrient per bite. Discs the mold has touched also read a taste preference `qualityGain` x (quality - lane mean), so biomass drifts toward the richer disc while the mold deliberates. After commitment the chosen disc reads +`commitPull` and the others -`commitPull`, so the mold settles on its choice.
- How the model maps to the paper: light does not lower accuracy directly in the model; it makes the mold decide fast, and fast decisions are the inaccurate ones, which is the paper's across-mold finding. Because every stressed mold in the model is a fast decider, the stressed group as a whole loses accuracy, which is what QA D8 asks for. In the paper the light-only effect on accuracy was not significant, so on that point the model is stronger than the paper; the level 9 card says so (gold asks for the full trade-off, which the paper saw across individual fast deciders). Not modelled: the easy-set reversal (light slowing decisions) and the hunger experiment.
- Scenario: 40 lanes of a 7 x 7 layout at 2048, 20 calm (dark) and 20 stressed (light 0.6 over the dish) in a checkerboard; the hard set, three discs at 120 degrees around a central inoculum, the quality order rotated through all 6 permutations. Time to commit is the step of the lane's commitment; a lane that never commits counts at the run end and as a wrong choice. D8 passes on the median time ratio (at most 0.75) and the best-disc rate gap (at least 0.1, two trials in twenty).
- Result (M5, two 5-seed runs): calm molds committed after a median 0.8 to 1.9 sim hours and chose the richest disc 12 to 18 times in 20 (60 to 90%); stressed molds committed after about 0.08 h and chose it 6 to 12 times in 20 (30 to 60%). Time ratio 0.04 to 0.10, accuracy gap 0.05 to 0.60. D8 passed 5 of 5 and 4 of 5 (the miss: gap 0.05, calm 12 and stressed 11 of 20; GPU runs are not bit-identical between runs). The model's speed-up is far larger than the paper's (stressed molds commit almost at first contact), and its calm hard-set accuracy is higher than the paper's 54%.
- Lamp brightness (M8, E13, player choice): the scenario's light 0.6 stands for the paper's 6600 lux; the dimmer (0.35) and brighter (0.9) options are labelled about 3900 and 9900 lux on a linear scale of the model's light, which is a game mapping, approximate. Sweeps (5 seeds each): dim, stressed median decision 0.10 h and best disc 11 of 20 on average; bright, 0.07 h and 8.4 of 20; the paper lamp in the same runs about 0.08 h and 9 to 12 of 20. The paper compared only 43 and 6600 lux, so the dose response is the model's, not the paper's.

## Sporulation (D10, DESIGN 7)

**Sources:** the DESIGN repertoire (when starved and exposed to light for a long time, the plasmodium forms stalked fruiting bodies). That a starved plasmodium needs light to sporulate is widely described for *P. polycephalum*, but no paper was read for this pass; the times below are game choices, to verify before a card cites them.

### What the game builds (M5, `qa/scenarios/d10-sporulation.json`)
- A light clock per colony (`src/sim/physarum/sporulation.ts`): it runs while the colony has eaten nothing for `sporeStarveHours` (6) and the mean light under its agents is at least `sporeLight` (0.15), and runs back down at the same rate otherwise. At `sporeLightHours` (2) an ACTIVE colony of at least `sporeMinAgents` (300) turns SPORULATING (state 4): it freezes like a sclerotium and never leaves the state. The light under each colony's agents comes from a new GPU dose counter per colony slot.
- Fruiting bodies: on the trigger the sim reads the visible thickness back (N/4), extracts the colony's network (`extractNetwork`, restricted to the colony's label cells) and places bodies at its junctions (degree 3 or more), then its other nodes, tube midpoints and the thickest cells if there are too few, at most `sporeMaxBodies` (40), spread out. The positions go to `sim.sporulations` and the harness meta; the look build plants them with `fruiting.grow(points)` (render/fruiting.ts).
- Scenario: 24 lanes of a 5 x 5 layout, conditions interleaved: 4 trigger lanes (no food, light 0.4 over the dish) and 20 non-trigger lanes (8 fed and lit, 8 starved and dark, 4 fed and dark). Times are shortened (`sporeStarveHours` 1, `sporeLightHours` 1), as D9 shortens the sclerotium cycle.
- Result (M5, 5 seeds): all 4 trigger lanes sporulated in every seed, at 2.0 sim hours (1 h starved plus 1 h lit), with 8 to 12 fruiting-body positions at the fewest; none of the 20 non-trigger lanes sporulated in any seed (100 non-trigger runs in all). D10 passed 5 of 5.

---

## Dye tracer: Taylor dispersion by shuttle streaming (Sandbox, D-018)

**Source:** Alim K, Amselem G, Peaudecerf F, Brenner MP, Pringle A (2013). Random network peristalsis in *Physarum polycephalum* organizes fluid flows across an individual. *PNAS* 110(33):13306-13311. Not re-read for this pass; the summary is from the paper's abstract as remembered, to verify before a card quotes numbers.

**In plain English:** the tubes contract in a slow peristaltic wave, so the cytoplasm inside sloshes back and forth (shuttle streaming) with a period of about two minutes. Each slosh drags fluid fast down the middle of a tube and slowly along its walls, so a dye front is smeared out along the tube far faster than molecular diffusion would spread it (Taylor dispersion), and the small net drift on top carries it across the whole organism.

### What the game builds (M5, `src/sim/physarum/dye.ts`, `dye-flow.ts`, all approximate)
- Flow field: the visible network is extracted from the gel, the tube under the drop is split at the drop point, and the Tero solver's Hagen-Poiseuille flows from there to every oat on the same network are summed (no oat reached: the three leaves farthest from the drop). Conductivity from tube thickness, D = thickness^4 (thickness taken as proportional to the radius: approximate). Mean speed in a tube is |Q| / sqrt(D) (lumen area goes as sqrt(D)), normalised so the fastest tube is 1, and rasterized along each tube with the solver raster's footprint. Recomputed every 5 sim minutes while dye is present.
- Transport: u = speed x `dyeSpeed` (0.8 half-res cells per step in the fastest tube) x (`dyeNet` 0.3 + cos(2 pi t / `oscPeriod`)), so the dye sloshes with the shuttle period (120 sim s) and drifts net toward the oats. Finite-volume upwind, mass conserving; no flux into bare agar; dye in a cell the organism leaves goes to its organism neighbours. Diffusion `dyeDiff` 0.04 per step; photobleaching `dyeDecay` 0.0006 per step (half-life about 38 sim minutes). All of these are game choices tuned to read on screen, not measured values: the real shuttle speeds (around 1 mm/s at the peak) would carry dye across a dish in minutes.
- Check (`npm run qa:dye`, `qa/results/dye.json`): after 300 steps (10 sim minutes) the dye's mass-weighted spread with flow is several times its spread with `dyeSpeed` 0 (diffusion only), and over 95% of the dye mass sits on organism cells.

---

## Microscope view: shuttle streaming in one tube (M7, DESIGN 9)

**Sources (not re-read for this pass; numbers as remembered, marked approximate until checked):** Kamiya N (1959), *Protoplasmic streaming*, Protoplasmatologia VIII/3a, Springer (velocities up to about 1.35 mm/s in large strands, period of the reversal about 1 to 3 minutes); Nakagaki T and Guy R (2008), *Soft Matter* 4:57-67 (period about 2 minutes, peak sol speed about 1 mm/s; already in "Biology numbers" above); Alim et al. 2013 (*PNAS*, above) for the peristaltic contraction of the tube wall that drives the flow.

**In plain English:** the tube is a gel wall (ectoplasm) around a channel of liquid, granular cytoplasm (endoplasm). The wall squeezes rhythmically, so the liquid streams one way, slows, stops and streams back, about once every two minutes. The middle of the channel runs fastest and the liquid at the wall barely moves (a parabolic, Poiseuille-like profile), and in big tubes the peak speed reaches about a millimetre a second, fast enough to see granules race across a microscope field.

### What the game shows (`src/render/microscope*.ts`, all approximate)
- **Width:** the tube's width is the chord across the visible gel at half coverage, minus the two texels the render blur adds, times the texel size (dish diameter, 90 mm by default, over its share of the field: about 47 um per texel on a 2048 field). Clamped to 45 to 1400 um.
- **Objective:** phase objectives 10x, 20x, 40x and 63x through a field-number 18 eyepiece (fields of 1800, 900, 450 and 286 um); the one that makes the tube span closest to half the field is used, and the scale bar is the longest round length under a quarter of the field.
- **Peak speed:** 1350 x w / (w + 300) um/s for a tube w um wide, capped at 1100 (about 340 um/s at 100 um, 900 um/s at 600 um): a game curve shaped to "up to about 1 mm/s in large tubes, slower in thin ones", not a fit. When dye is on the dish, the dye tracer's solver speed in that tube (fastest tube = 1) sets it instead, as 1 mm/s times that speed (never below a third of the size curve).
- **Reversal:** centreline velocity = peak x (0.12 + cos phase) / 1.12, with the phase taken from the colony oscillator nearest the tube (period `oscPeriod`, 120 sim s). The 0.12 is a small net drift (the forward stroke outlasts the backward one), a game choice. Each particle moves at v (1 - (r / r_endo)^2) for its radius in the circular cross-section, so depth matters as well as position. The wall contracts by about 2% with the same phase.
- **Time:** granules move at the real speed in real time (a microscope shows real motion), while the reversal follows the sim clock, capped at one cycle per 10 real seconds; above that clock speed the shown phase runs free of the sim's so it never strobes. At 1x it is locked to the sim's oscillator (a full cycle every 2 real minutes).
- **Depth of field:** the circle of confusion grows 0.085 um per um of defocus, which is far shallower in effect than the eye sees at 20x; real phase objectives have a depth of field of a few micrometres, so the game's crisp layer is a little thicker than reality to keep the picture readable.


---

## Free play: how long a plasmodium lives on a few oats (M8, D-025)

**What is known (approximate, no paper read for these numbers):** a plasmodium on plain, humid agar keeps migrating and searching for food for a day or more before it shrinks away or, as the agar dries, turns into a sclerotium; one or two oat flakes feed a culture for about a day. Starved organisms also slow their own metabolism.

### What the game builds (all approximate, game choices)
- The detector scenarios and levels keep their calibrated rates (D-020): the D1 organism burns its mass budget at 0.5 per sim hour so D1 and D9 finish inside a short harness run.
- The dishes nobody scores, which run for many sim hours (the culture behind the menus, the Sandbox, The Blob), burn at 0.06 per sim hour (`src/data/freeplay.ts`): a starving colony loses about half its mass in 12 sim hours instead of 1.4. After its last bite it keeps migrating for about 4 sim hours (`exploreHours`) before it settles and retracts.
- Measured: an unattended Sandbox dish (six oats) is still a connected network of about 50,000 agents at sim hour 24 (it died at hour 14 before); a Blob given four more oats eats every oat it can reach within about 12 sim hours and keeps a living network for about 3.5 sim days on wet agar (no keeper); in the app the drying agar puts it to sleep after about 2.4 sim days unless watered (57 sim hours, full and downscaled dish alike).

- Light (M8 release fix): free play uses the Tokyo scenario's light aversion (`wLight` 15, `lightDeath` 0.3, from qa/scenarios/d3-tokyo.json) instead of D1's 8 and 0.05. Physarum avoids light and a lit patch thins its tubes (Tero et al. 2010 used light this way to mark terrain); with D1's values an established tube ran through a projector pool for hours. Approximate, game choice.
- Field size: the Sandbox and the menu culture run on the 1024 field the detector scenarios use (it was 2048), so the Sandbox can run 30x and faster. The network keeps the D1 organism's scale on the dish.

## Data sources

| Data | Source | Licence | Used in |
|---|---|---|---|
| Coastline (land polygons) | Natural Earth 1:10m physical, `ne_10m_land` (via the natural-earth-vector GitHub repository) | Public domain | Tokyo light mask |
| Lakes | Natural Earth `ne_10m_lakes` (no Kanto lakes at this scale); Kasumigaura, Kitaura, Sotonasakaura, Inbanuma, Teganuma from OpenStreetMap | Public domain; ODbL 1.0 | Tokyo light mask |
| Rail lines and stations | OpenStreetMap via the Overpass API (`railway=rail` without a service tag, not high speed; operators JR East, JR Central, Tobu, Seibu, Keikyu, Odakyu, Tokyu, Keio, Keisei, Sotetsu, Tsukuba Express, Hokuso and the Narita access lines) | ODbL 1.0, credit "(c) OpenStreetMap contributors" | Tokyo rail graph, node positions |
| Town matching | GeoNames `cities15000` | CC BY 4.0 | Identifying the Fig. 1A dots (not shipped) |
| Urban areas (level 4) | Natural Earth 1:10m cultural `ne_10m_populated_places_simple` | Public domain | Highways food nodes |
| Country outlines (level 4) | Natural Earth 1:10m cultural `ne_10m_admin_0_countries`; lakes from `ne_10m_lakes` | Public domain | Highways light masks |
| Roads (level 4, shipped) | Natural Earth 1:10m cultural `ne_10m_roads` (fallback: Overpass was at capacity at build time) | Public domain | Highways real networks |
| Roads (level 4, preferred) | OpenStreetMap `highway=motorway` and `highway=trunk` via the Overpass API (builder ready, not yet used) | ODbL 1.0, credit "(c) OpenStreetMap contributors" | Rebuild when Overpass is free |
| Level 4 node counts and setup | Adamatzky et al. 2013 (arXiv:1203.2851) | Read and summarised in our own words | Level 4 card |
| Node and maze layout | Digitised from Tero et al. 2010 Fig. 1A and Nakagaki et al. 2000 Fig. 1 | Our own measurements | Tokyo nodes, maze |

Raw downloads are cached under `assets/build/data/` (gitignored); only the simplified results in `src/data/` are committed. The game's credits must include the OpenStreetMap ODbL attribution.

---

## Still wanted (optional)
- Vogel and Dussutour 2016 (*Proc. R. Soc. B*), learning transferred by fusion (level 7).
- PDFs of Reid 2012 and Dussutour 2010 for `docs/papers/` (read through PMC in M5), and the other campaign papers (Boisseau 2016, Saigusa 2008, Latty and Beekman 2011; the level 9 notes above come from the card, not the paper) before their milestones. Adamatzky's survey was read in M4; the per-country highway papers are still wanted.
