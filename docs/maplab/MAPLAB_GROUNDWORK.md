# Map Lab (M6) groundwork

Written in a cloud session on 2026-11-20 while M5 was still in progress on the laptop. Everything here is
pure TypeScript that runs headless (no GPU, no network), with unit tests. Nothing is wired into the game
yet: no mode, no menu entry, no detector registration, so it cannot affect M5.

| PLAN M6 task | What exists now | File | What is left |
|---|---|---|---|
| 1. Data pipeline | Nothing new (the cloud container could not reach Natural Earth, GeoNames or Overpass) | | Global coarse dataset build in `tools/data/`, on the laptop |
| 2. Region picker, cities to oats, terrain to light | Projection for any window on Earth (Lambert azimuthal equal-area, forward and inverse), `citiesToOats` (population floor, merge radius, cap, spacing, water nudge, log-population oat size, inoculation at the biggest city), `terrainLight` (slope and elevation to light, water lit) | `src/maplab/region.ts` | Picker UI; feed real GeoNames or Natural Earth cities and a DEM; tune the light thresholds by eye |
| 3. Overlays and similarity | Already in `src/analysis/proximity.ts` (M3) | | Per-region personal bests |
| 4. Daily challenge | UTC-date seeded region from a curated pool of 53 populated windows, shuffle-bag so no repeats inside a cycle, small jitter, sim seed per day, time to next challenge | `src/maplab/daily.ts` | Check each pool window holds enough cities once the dataset exists; UI card |
| 5. Poster export | Print template: plan with overlap check (reuses the results-plate layout code), standalone SVG at 4096 x 5120 portrait or 5120 x 4096 landscape, scale bar, city labels, stats, credits | `src/maplab/poster.ts`, sample script `src/maplab/poster-sample.ts`, previews `docs/evidence/m6/poster-sample-*.png` | Rasterize to PNG in the browser (wait for fonts), hook to a button |
| 6. STL export and D12 | STL relief from the thickness field plus a manifold checker and CLI (`npm run qa:stl -- file.stl`); D12 detector with a seeded random-network baseline | `src/export/`, `tools/qa/stl-validate.ts`, `src/analysis/baseline.ts`, `src/sim/physarum/detectors/maplab.ts`, `docs/maplab/D12_NOTES.md` | Register D12, run it on real mold runs; open a sample STL in a slicer |
| 7. Stencils and uploads | Not started | | |

The projection is checked against the stored Level 4 maps: `laea` reproduces every non-nudged UK, USA,
Germany, Italy and Spain node position to within 2e-4 dish units, so Map Lab and Level 4 agree.

Poster fonts: the SVG names Literata and IBM Plex Mono. The cloud previews were rendered with a fallback
font, so letter widths there are only approximate; the layout leaves slack for that.
