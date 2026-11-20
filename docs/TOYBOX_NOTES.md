# Toy box notes (PLAN M5 task 10, DESIGN 6b, DECISIONS D-018)

The toy box is a drawer next to the tool tray in Sandbox. Every toy is a field painter plus a small behavior on sim time, and a prop rendered on the agar. Code: `src/toybox/` (data, controller, drawer), `src/render/toybox.ts` (props). Dev shots: `node tools/qa/toybox-shots.mjs`.

## How each toy acts on the sim

| Toy | Channel | Behavior |
|---|---|---|
| Laser pointer | `light` (add) | A dot of light (2.3 mm) painted along the drag, weighted by the filter. The segment under the held dot stays lit; once the dot moves on, each segment fades out over 6 sim minutes in 4 equal stages (the light channel does not decay, so the toy paints the exact negative). |
| Copper coin (16 mm) | `barrier` (add), `repel` (max) | The coin is a wall; a feathered repellent halo out to 1.5 coin radii is topped up every sim minute (copper keeps leaching). Picked up, the wall goes and the halo decays with the channel. |
| Glass beads (4 mm) | `barrier` (add) | Inert obstacles. Click, or drag to scatter a row. |
| Sugar cube (10 mm) | `chemo` (add) | Emits attractant every step for 2 sim hours, faster while the cube is big; the emitting patch widens and the cube shrinks as it dissolves. The mold does not eat it (no food object; see open issues). |
| Ice cube (10 mm) | `temperature` (add), `humidity` (add) | Melts over 1 sim hour into a spreading cold, wet patch; the cold fades over the next hour and 40 percent of the wetness stays. The first ice cube on a dish whose strain has no temperature response sets `temperatureSpeed` to 1.5 so cold slows the mold (assumed default). |
| Toy bricks (1 x 4) | `barrier` (add, polygon) | Walls 31.8 x 7.8 mm, laid along the drag. |
| Tilt | `humidity` (add, 32 bands) | Level, gentle or steep toward one of four sides: up to +0.12 or +0.24 humidity on the low edge, the same less on the high edge. |
| Pick up | | Click (or right-click with anything in hand) removes a toy and paints back its walls and live fields. |

Tap the bench (mechanical stimulation) is not built: it needs a sim hook that disturbs the shuttle streaming. Left for the sim side.

## Light action spectrum (approximate)

Filter weights on the painted light: blue 1.0, white (no filter) 0.75, green 0.3, red 0.05. All approximate.

- Photoavoidance in the plasmodium is driven mainly by blue light; Hato et al. (1976, Cell Structure and Function 1:269) found blue (peak about 490 nm) and far red (about 720 nm) light caused negative phototaxis, while red light (about 650 nm) caused weak positive taxis. Red attraction is not modeled; red is set near zero instead.
- An action spectrum for sporulation and photoavoidance (Photochemistry and Photobiology, 1996, "Action spectrum for sporulation and photoavoidance in the plasmodium of Physarum polycephalum, as modified differentially by temperature and starvation") and a Hokkaido University thesis (Nakagaki) report responses to UVC, UVA, blue and far red. Not read in full; the exact peak values are unverified.
- Sources found: https://www.jstage.jst.go.jp/article/csf1975/1/3/1_3_269/_article , https://eprints.lib.hokudai.ac.jp/dspace/bitstream/2115/34739/3/nakagaki.pdf , https://arxiv.org/pdf/1312.4139 (colour recognition by Physarum).

## Other approximate claims

- Sugar as an attractant: glucose and other sugars are reported chemoattractants for the plasmodium (Carlile 1970; Knowles and Carlile 1978). Unverified here; marked approximate.
- Copper toxicity to the plasmodium: copper ions are a standard repellent in Physarum experiments. Unverified strength; the halo size is a game choice.
- Cold slowing streaming: protoplasmic streaming and migration slow at low temperature. The speed factor is a game choice.
