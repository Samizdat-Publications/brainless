# Cloud session notes (2026-11-20, evening)

Stewart was driving, so this ran in a cloud container with no GPU, no browser and no access to the
data sites (Natural Earth, GeoNames, Overpass were all refused by the network). M5 is still in progress
on the laptop, so this session stayed out of M5 code entirely and built **M6 Map Lab groundwork** as new,
pure TypeScript files with unit tests. Nothing is wired into the game, so it cannot break M5.

Branch: `claude/project-thread-gjxiik` (based on master at 2b156b4). Not merged, no PR.

## What was built

| Piece | Files | Checked by |
|---|---|---|
| STL relief export (thickness field to a watertight relief on a 150 mm round or square plate, 2 mm base, 0.8 mm minimum line width, 0.2 mm terraces, 40 MB cap) | `src/export/stl.ts` | 24 tests in `src/export/`; a 512 x 512 network gives about 188,000 triangles, 9 MB, 0.34 s |
| Manifold checker and CLI | `src/export/manifold.ts`, `tools/qa/stl-validate.ts` (`npm run qa:stl -- file.stl --bed 220`), sample `tools/qa/stl-sample.ts` | Catches holes, flipped and degenerate triangles, 3-way edges; sample STL passes |
| D12 Map Lab sanity detector with a seeded random-network baseline | `src/analysis/baseline.ts`, `src/sim/physarum/detectors/maplab.ts` (id `physarum.maplab`), `docs/maplab/D12_NOTES.md` | 19 tests on the stored UK and USA maps |
| Region projection for any window on Earth, cities to oats, terrain to light | `src/maplab/region.ts` | Reproduces every stored Level 4 node position (UK, USA, Germany, Italy, Spain) to 2e-4 dish units |
| Daily challenge (UTC-date seeded, 53-region pool, no repeats within a cycle) | `src/maplab/daily.ts` | Tests in `src/maplab/maplab.test.ts` |
| Poster template (4096 x 5120 portrait or landscape SVG, overlap-checked) | `src/maplab/poster.ts`, sample `src/maplab/poster-sample.ts` | Tests, plus previews looked at: `docs/evidence/m6/poster-sample-*.png` |
| ESLint fix | `eslint.config.js` ignores `docs/evidence/**` (the D6 `.cjs` evidence file was failing `npm run lint`) | `npm run lint` clean |

Overview table by PLAN M6 task: `docs/maplab/MAPLAB_GROUNDWORK.md`.

All checks on the branch: tsc (app and tools), eslint, lint:text, vitest 435 of 435 (was 370).

## One ruling for Stewart (D12)

Real motorways pass D12 by a wide margin and random networks fail, but the MST, RNG and Gabriel graphs
also fail: they are shorter than random networks, and the F1 similarity score rewards length. A mold that
builds a lean, Gabriel-like network would therefore fail D12 as QA.md words it. Options (details and
numbers in `docs/maplab/D12_NOTES.md`):

1. Keep F1 with the strict rule (only a road-like mold passes).
2. Compare against random networks of the same length (`baselineLocality` 2).
3. Score on precision, "how much of the mold lies near a real road", which separates good networks from random chords clearly on the UK.

Each is a one-line parameter change.

## What needs the laptop

1. **Run the real mold** in the UK and USA regions and read D12's numbers (`npm run qa:sim`). First register the detector: in `src/sim/physarum/detectors/index.ts` add `import { MAPLAB_ID, detectMapLabSanity } from './maplab';` and `registerDetector(MAPLAB_ID, detectMapLabSanity);` after the highways line. Left undone here because that file is busy with M5.
2. **Data pipeline** (M6 task 1): the global coarse dataset (cities, land, roads, DEM). The cloud could not download it.
3. **Open a sample STL in a slicer** (`npx tsx tools/qa/stl-sample.ts` writes `qa/results/sample-relief.stl`).
4. **Rasterize the poster in the browser** with the real fonts (Literata, IBM Plex Mono); the previews used a fallback font.
5. Map Lab UI: picker, daily challenge card, export buttons.

## What to run first

```powershell
cd "C:\Users\stewa\Documents\Claude\Brainless"
git fetch origin
git log --oneline master..origin/claude/project-thread-gjxiik
```

Then, when M5 is tagged, merge the branch (new files only, plus one line each in `package.json` and
`eslint.config.js`) and run `npm test`.
