# BRAINLESS: Science notes

Verified facts behind each level, with where they came from. Anything not read directly from a primary source is marked **approximate** or **derived**. Paper PDFs live in `docs/papers/` (gitignored: personal-use copies, never committed or shipped).

---

## Level 3, Tokyo: Tero et al. 2010

**Citation:** Tero A, Takagi S, Saigusa T, Ito K, Bebber DP, Fricker MD, Yumiki K, Kobayashi R, Nakagaki T. "Rules for biologically inspired adaptive network design." *Science* 327(5964):439-442, 22 January 2010. doi:10.1126/science.1177894

**Source read:** main paper only (`docs/papers/tero2010_science.pdf`, 4 pages). The Supporting Online Material (Figs S1 and S2) is **not yet in hand**. Items marked "SOM needed" depend on it.

### Experimental setup (read from the paper)
- 36 food sources (FS, oat flakes) at the positions of major cities in the Tokyo area. Tokyo is the starting point.
- Arena bounded by the Pacific coastline. Horizontal width of each Fig. 1 panel is **17 cm**.
- A small plasmodium starts on Tokyo at t = 0. Fig. 1 time course: 0, 5, 8, 11, 16 and **26 hr** (network essentially final at 26 hr).
- It first fills much of the available land, then thins to a network of thicker tubes linking the FSs.
- Alternative protocol: let the mold spread fully first, then present all FSs at once. Similar results.
- Excess plasmodium was allowed to drain to a large FS outside the arena ("LFS" in Fig. 2A).
- Geographic constraints: an **illumination mask** with light intensity graded to keep growth on shaded, low-altitude areas; ocean and inland lakes strongly lit so nothing grows there (Fig. 2B).
- n = 21 Physarum networks for the cost statistics.

### Metrics (read from the paper; exact formulas SOM needed)
All three are normalized to the minimum spanning tree (MST) on the same 36 nodes.
- **Cost, TL_MST:** total network length divided by MST length. MST = 1.
- **Transport efficiency, MD_MST:** the paper calls MD "minimum distance between all pairs of nodes", normalized to the MST. Read as the mean shortest-path distance over all node pairs through the network, divided by the same quantity on the MST. Lower is better, MST = 1. **Exact averaging (mean of pairs vs other) SOM needed.**
- **Fault tolerance, FT:** based on failure of a single link (each link removed in turn). The Fig. 3 caption says "the probability of disconnecting part of the network with failure of a single link", but the plot puts the MST at FT = 0 and well-linked networks near 1, so the plotted value is **derived** as FT = 1 minus the fraction of single-link failures that disconnect any node. Check with the numbers below: rail 1 - 0.04 = 0.96, and 0.96 / 1.8 = 0.53, matching the stated benefit/cost of about 0.5. Whether "fraction of links" is weighted by length is **SOM needed**.
- **Benefit/cost, alpha = FT / TL_MST.** Fig. 3C also plots MD_MST against FT / TL_MST.

### Reported values (read from the paper)
| Quantity | Real rail | Physarum | Notes |
|---|---|---|---|
| TL_MST (cost) | about 1.8 | 1.75 +/- 0.30 (n = 21) | Illuminated networks cluster slightly closer to the rail value |
| MD_MST (efficiency) | 0.85 | 0.85 +/- 0.04 | |
| Single-link failures that disconnect | 4% | 14 +/- 4% illuminated; 20 +/- 13% unconstrained | |
| FT (derived, 1 minus the above) | 0.96 | 0.86 +/- 0.04 illuminated; 0.80 +/- 0.13 unconstrained | derived |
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
- Initial state: a randomly meshed fine lattice (Fig. 4, t = 0), with small random initial fluctuations of D_ij.
- Tokyo node = an aggregate of **seven** FSs (it carries more weight as the regional center).
- Parameters: typical run **I_0 = 2, gamma = 1.8** (rail-like topology and good alpha of about 0.7, better than rail). **I_0 = 0.20, gamma = 1.15** gave networks with "remarkably similar topology and metrics" to the rail network. Fig. 3 sweeps I_0 from 0.20 to 7.19 at gamma = 1.80.
- Trends: higher I_0 adds alternative routes (lower MD, higher FT, higher cost). Lower gamma adds cross-links and Steiner points. Lower I_0 or higher gamma drives toward a cheap MST-like tree.
- Fig. 4 time scale is arbitrary units: t = 0, 1000, 3000, 29950.

### Node positions
**Not in the main paper as numbers.** Digitize from Fig. 1 and Fig. 2E (MST plot) and snap identifiable ones to real town coordinates; mark all as **approximate**. A coordinate table may be in the SOM.

### Still needed
- The SOM PDF (Science "Supporting Online Material" for 327/5964/439, Figs S1 and S2): exact MD and FT formulas, possibly node coordinates and the rail graph they used.
