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

### Proposed D3 bands (draft, to confirm when the solver runs)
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

## Data sources

| Data | Source | Licence | Used in |
|---|---|---|---|
| Coastline (land polygons) | Natural Earth 1:10m physical, `ne_10m_land` (via the natural-earth-vector GitHub repository) | Public domain | Tokyo light mask |
| Lakes | Natural Earth `ne_10m_lakes` (no Kanto lakes at this scale); Kasumigaura, Kitaura, Sotonasakaura, Inbanuma, Teganuma from OpenStreetMap | Public domain; ODbL 1.0 | Tokyo light mask |
| Rail lines and stations | OpenStreetMap via the Overpass API (`railway=rail` without a service tag, not high speed; operators JR East, JR Central, Tobu, Seibu, Keikyu, Odakyu, Tokyu, Keio, Keisei, Sotetsu, Tsukuba Express, Hokuso and the Narita access lines) | ODbL 1.0, credit "(c) OpenStreetMap contributors" | Tokyo rail graph, node positions |
| Town matching | GeoNames `cities15000` | CC BY 4.0 | Identifying the Fig. 1A dots (not shipped) |
| Node and maze layout | Digitised from Tero et al. 2010 Fig. 1A and Nakagaki et al. 2000 Fig. 1 | Our own measurements | Tokyo nodes, maze |

Raw downloads are cached under `assets/build/data/` (gitignored); only the simplified results in `src/data/` are committed. The game's credits must include the OpenStreetMap ODbL attribution.

---

## Still wanted (optional)
- Vogel and Dussutour 2016 (*Proc. R. Soc. B*), learning transferred by fusion (level 7).
- The other campaign papers (Reid 2012, Dussutour 2010, Boisseau 2016, Saigusa 2008, Latty and Beekman 2011, Adamatzky's transport bioevaluation) before their milestones.
