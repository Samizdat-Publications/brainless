# D12 Map Lab sanity: notes (groundwork, CPU only)

QA.md D12: "For the UK and USA regions, the similarity score to the real network beats a random-network
baseline by a clear margin, and the network stays inside the land mask."

Code: `src/analysis/baseline.ts` (random baseline and margin rule), `src/sim/physarum/detectors/maplab.ts`
(detector `physarum.maplab`, reuses `measureHighways`), tests in `src/sim/physarum/detectors/maplab.test.ts`.

## Ruling (Stewart, 2026-11-20)

Compare against random networks of the same total length: `baselineLocality` now defaults to 2 (short chords
preferred), so the random networks spend about the mold's length. The F1 rule and margin are unchanged. The
road overlap ("how much of the mold lies near a real road", similarity `aNearB`) is reported as a bonus stat
(`roadOverlap` on the measure, and in the detail line) for the poster and the results plate; it does not
decide the pass.

One limit of "same length": no random spanning tree can be shorter than the MST, so for a network near MST
length the baseline still spends more (UK Gabriel 1.29 against about 1.86). Under the ruling, real roads pass
(z 5.2 UK, 13.7 USA) and random networks fail; the proximity graphs still fall short of the margin (Gabriel
z 0.5 UK, 1.7 USA). Whether the real mold passes is the open question for the laptop runs; if it lands just
under, `marginK` and `marginAbs` are the knobs.

## The rule

The detector passes when all three hold:

1. Every urban area is on one connected network (as Level 4, Highways).
2. At most `maxWater` (default 1%) of the network length lies on lit ground (the eroded light mask).
3. The mold's similarity F1 to the real motorway network clears the random baseline:
   `F1 >= mean + max(k * std, absMargin)`, defaults `k = 2`, `absMargin = 0.05`.

The baseline is 64 random networks on the same food nodes (seed 1, fixed so runs compare). Each is a random
spanning tree (straight chords in a random order, Kruskal style) plus random extra chords while they fit
under the mold network's total length, so both spend the same length when they can. Chords that touch lit
ground are rejected (the mold cannot cross water either) unless the tree needs one to connect. Each random
network is scored with the same `similarity` at the same `bufferDish` (0.015).

Why this margin rule: `k * std` asks for a result well outside the random spread (about the 98th percentile
if the spread were normal); the absolute floor of 0.05 F1 stops a very tight baseline (USA std is about
0.02) from passing a network that is better by a hair. The z-score and percentile are reported too.

All of `baselineN`, `baselineSeed`, `baselineLocality`, `baselineAvoidLit`, `marginK` and `marginAbs` are
detector params, so a ruling is a one-line change.

## Measured numbers before the ruling (11/20/2026, uniform chord order, 256 x 256 grid)

Each network was drawn into the thickness grid and measured through the real detector path. "Length" is
the extracted network length in dish units; the baseline's length budget is the same number.

| Map | Network | F1 | Length | Baseline mean | Baseline std | z | Beats baseline | Water |
|---|---|---|---|---|---|---|---|---|
| UK | Real roads | 1.000 | 2.23 | 0.792 | 0.035 | 6.0 | yes | 0.0% |
| UK | Gabriel | 0.771 | 1.29 | 0.792 | 0.035 | -0.6 | no | 0.3% |
| UK | RNG | 0.747 | 1.13 | 0.792 | 0.035 | -1.3 | no | 0.3% |
| UK | MST | 0.705 | 1.00 | 0.792 | 0.035 | -2.5 | no | 0.4% |
| UK | Random tree | 0.731 | 2.45 | 0.792 | 0.035 | -1.8 | no | 0.0% |
| UK | Roads plus a North Sea link | 0.920 | | 0.792 | 0.035 | 3.7 | yes | 9.5% (fails) |
| USA | Real roads | 1.000 | 7.59 | 0.723 | 0.023 | 12.2 | yes | 0.0% |
| USA | Gabriel | 0.666 | 3.69 | 0.730 | 0.021 | -3.1 | no | 3.1% (fails) |
| USA | RNG | 0.545 | 2.09 | 0.730 | 0.021 | -8.8 | no | 0.5% |
| USA | MST | 0.530 | 1.89 | 0.730 | 0.021 | -9.5 | no | 0.5% |
| USA | Random tree | 0.667 | 4.98 | 0.730 | 0.021 | -3.0 | no | 0.0% |
| USA | Roads plus a Gulf link | 0.987 | | 0.727 | 0.023 | 11.4 | yes | 2.7% (fails) |

The baseline for N = 64 takes about 150 ms on the USA map in Node (less on the UK); the whole detector, extraction
included, about 50 to 200 ms.

## What the numbers said before the ruling

- The real roads pass with a huge margin and a random network fails, as required.
- The proximity graphs (MST, RNG, Gabriel) do **not** clear the margin on either map. This is not tuned
  away. They are far more precise than random chords (UK: 0.95 of their length near a real road against
  0.76 for random; USA: 0.86 to 0.89 against 0.79), but much shorter, and F1 rewards recall, which length
  buys. Random chords between cities also lie near the real roads surprisingly often, because the stored
  road graph is city to city and roads run close to the straight line at this buffer.
- At the default uniform chord order a random spanning tree is long (UK about 3.5 dish units, USA about
  8.7), longer than a short mold network, so the baseline then spends more length than the mold. That
  makes the test stricter for networks near MST length. With `baselineLocality = 2` (short chords
  preferred) the trees are about TL 1.8 and the length budget matches much better:

| Map | Network | F1 | Baseline mean (locality 2) | std | z |
|---|---|---|---|---|---|
| UK | Real roads | 1.000 | 0.774 | 0.043 | 5.2 |
| UK | Gabriel | 0.771 | 0.749 | 0.043 | 0.5 |
| UK | MST | 0.705 | 0.749 | 0.043 | -1.0 |
| USA | Real roads | 1.000 | 0.727 | 0.020 | 13.7 |
| USA | Gabriel | 0.666 | 0.627 | 0.023 | 1.7 |
| USA | MST | 0.530 | 0.617 | 0.033 | -2.6 |

  Even length-matched, the proximity graphs stay inside the random spread.
- Consequence: a mold that draws a Gabriel-like network (what the Adamatzky papers mostly report) would
  fail D12 as worded. A mold that grows a longer, road-hugging network can pass. Open question for
  Stewart: keep F1 with the strict rule, switch to length-matched baselines (locality 2), or score on
  precision ("mold near real") instead, which separates proximity graphs from random chords clearly on
  the UK map.

## What still needs the GPU

Everything above is CPU only, on networks drawn from graphs. The real check is the actual mold in Map Lab
regions: run the UK and USA regions on Stewart's laptop with `npm run qa:sim`, read the `physarum.maplab`
detail lines (f1, baseline mean and std, z, water), and add the measured mold rows to the table above.
That needs the detector registered and wired to the Map Lab scenarios (see the registry line in the
handoff); until then it runs only in vitest.
