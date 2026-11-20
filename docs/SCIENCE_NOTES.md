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

## Fusion (Hsu and Schaposnik 2021, background only)
- Agent-style "CELL" model simulations, not lab data. Findings in that model: merge time grows linearly with distance; nearest cells merge first; smaller cells move faster and mix cytoplasm better.
- Fine as a sanity check for the split and fuse feel. **Do not cite as experimental fact** on in-game cards; level 7's fusion claim must come from Vogel and Dussutour 2016.

---

## Still wanted (optional)
- Vogel and Dussutour 2016 (*Proc. R. Soc. B*), learning transferred by fusion (level 7).
- The other campaign papers (Reid 2012, Dussutour 2010, Boisseau 2016, Saigusa 2008, Latty and Beekman 2011, Adamatzky's transport bioevaluation) before their milestones.
