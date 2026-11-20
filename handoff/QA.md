# BRAINLESS: QA Plan

Uses the shared framework in `STUDIO_PIPELINE.md` section 6. This file lists the project-specific detectors, scenarios, shots and perf targets.

---

## 1. Detectors (each one also unlocks a notebook "discovery" in-game)

| ID | Detector | Pass condition (4 of 5 seeds) |
|---|---|---|
| D1 | **Network formed** | The tube graph connects all food nodes within the scenario's tick budget |
| D2 | **Maze solved** | The final path between the two food blocks is within 1.05x of the optimal maze path (for Nakagaki's maze: only the routes through alpha2; see D-016), and at least 90% of dead-end tube length has retracted |
| D3 | **Tokyo replicated** | Cost, efficiency and fault tolerance each fall within a band around the paper's reported values (bands recorded in SCIENCE_NOTES), and the network passes the light-mask constraints (nothing crosses the masked sea) |
| D4 | **External memory** | U-trap escape rate on fresh agar is at least 2x the rate on pre-coated agar (across 10 trials per condition) |
| D5 | **Nutrient balance** | The colony's cumulative P:C intake ratio converges to about 2:1, within plus or minus 0.3 |
| D6 | **Habituation and transfer** | Bridge crossing delay falls on each successive "day" (monotone over at least 3 days), and the fused naive colony's delay is within 20% of the trained colony's |
| D7 | **Anticipation** | After pulses stop, locomotion speed dips by at least 15% at the next expected pulse time in at least 1 of the next 2 cycles, vs control |
| D8 | **Speed vs accuracy** | Under light stress, time-to-commit drops by at least 25% and correct-choice rate drops measurably vs control (20 trials per condition) |
| D9 | **Sclerotium cycle** | No food plus dry conditions leads to a sclerotium within the budget. Water leads to revival with growth resumed. |
| D10 | **Sporulation** | Triggers only under starvation plus light, and never otherwise across 20 non-trigger runs |
| D11 | **Split and fuse** | A cut produces 2 colony IDs. Contact merges them into 1 with a blended state. |
| D12 | **Map Lab sanity** | For the UK and USA regions, the similarity score to the real network beats a random-network baseline by a clear margin, and the network stays inside the land mask |

## 2. Shot list (`npm run qa:shots`)

| Shot | View | State |
|---|---|---|
| S1 | Bench | Mid-growth network, lamp on, rain on |
| S2 | Macro | Advancing fan front close-up |
| S3 | Light box | Final Tokyo network |
| S4 | Macro | Tokyo with real-rail overlay and results panel |
| S5 | Macro | Maze, solved |
| S6 | Microscope | Streaming, mid-reversal |
| S7 | Macro | Sclerotium |
| S8 | Macro | Fruiting bodies |
| S9 | UI | Notebook main menu |
| S10 | UI | Results figure plate (Tokyo) |
| S11 | Map Lab | Ohio network vs interstates overlay |
| S12 | Blob | The "while you were away" time-lapse frame |

Sign-off shots per milestone are listed in MILESTONES.md.

## 3. Brainless-specific jank watchlist
- Thin tubes shimmering or aliasing during camera moves (test with a slow pan capture: `qa:shots` records a 3-second pan as frames, and the critic checks frame-to-frame flicker).
- The mold "teleporting" when time compression changes speed (it must look continuous).
- Banding in the gel gradient (use 16-bit targets plus dithering).
- Food placement that sinks into or floats over the agar.
- Results figures with overlapping labels (render to canvas with a layout check).

## 4. Performance
- `qa:perf` captures 30 seconds at 1x and 30 seconds at maximum time compression in Sandbox with 2M agents on High.
- Pass: p95 frame time of 16.6 ms or less at 1x. At max compression the frame time can stay at budget while the achieved speed drops. The clock must show the real speed.
