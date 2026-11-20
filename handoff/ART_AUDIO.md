# BRAINLESS: Art and Audio Plan

Follow `STUDIO_PIPELINE.md` sections 2 to 5 for the tools and process. This file says **what** to make.

---

## 1. Look in one sentence

Nature-documentary macro photography of a real slime mold on a lab bench at night: warm lamp light, glossy saturated yellow against cool blue-gray agar, shallow depth of field, everything tactile and slightly wet.

**Reference touchstones (for mood, not to copy):** macro time-lapse slime mold footage from nature documentaries, scientific journal figure plates, vintage lab notebooks.

## 2. Draft palette (finalize in ART_BIBLE.md)

| Role | Color |
|---|---|
| Plasmodium, thin | `#F6E27A` |
| Plasmodium, thick tube | `#E8A317` |
| Sclerotium crust | `#A0522D` |
| Agar | `#C9D3D6` (backlit: `#E9F1F2`) |
| Night lab shadows | `#1C2329` |
| Lamp key light | `#FFD8A0` |
| Notebook paper | `#F3EEDF` |
| Ink | `#1F2A44` |
| Accent (medals, highlights) | `#3FA7A0` |

Typography: one humanist serif for notebook headings (for example Source Serif or Literata) and one mono for data labels (for example IBM Plex Mono). Both must be self-hosted web fonts.

## 3. Style frames (Gemini). Generate these first, before anything else.

Every prompt starts with this **style preamble**:
> "Photorealistic macro photograph, shallow depth of field, warm tungsten desk lamp key light, cool night ambient, nature documentary quality, tactile and wet surfaces, no people, no text."

| Frame | Prompt body |
|---|---|
| SF1 Bench | "A university biology lab bench at night. A glass petri dish on a small LED light box, a bright yellow slime mold network spreading across pale agar inside it, scattered oat flakes, a desk lamp, an open lab notebook with pencil sketches, rain streaks on a dark window behind, bokeh lights." |
| SF2 Macro front | "Extreme top-down macro of the advancing fan-shaped edge of a yellow Physarum polycephalum slime mold on agar, glossy branching veins thickening into tubes, condensation droplets on the dish lid slightly out of focus." |
| SF3 Light box | "The same slime mold network backlit from below on a light box, glowing translucent yellow like stained glass, a network linking oat flakes arranged like cities." |
| SF4 Microscope | "Microscope view inside a slime mold tube, granular cytoplasm streaming along the channel, golden translucent, motion blur." |
| SF5 Sclerotium | "A dried orange-brown slime mold sclerotium crust on cracked dry agar in a petri dish, moody side light." |
| SF6 Fruiting bodies | "Tiny stalked slime mold fruiting bodies (sporangia) rising from a starved yellow network, dark lobed heads on thin stalks, macro, magical." |
| SF7 Notebook UI | "An open laboratory notebook with graph paper, typed index cards taped in, a pencil-drawn network diagram, a coffee ring, flat lay, soft lamp light." |
| SF8 Results plate | "A clean scientific journal figure plate comparing two transport networks side by side, minimal, elegant, ink on off-white paper." |

Pick the winners, then write ART_BIBLE.md from them. These frames also become the README hero images and the loading screen art.

## 4. Asset list

| ID | Asset | Tool path | Notes |
|---|---|---|---|
| A1 | Lab bench environment (bench, wall, window with rain, shelf) | Blender scene, with props from Meshy/Sketchfab, lightmaps baked, glTF | Seen only in Bench view and the soft background. Keep it to about 150k tris. |
| A2 | Props: macro camera on a copy stand, desk lamp, LED light box, microscope, pipette, pipette tip box, oat canister, salt shaker, tweezers, scalpel, beaker, coffee mug, notebook, pencil, stacked petri dishes with handwritten labels | Gemini concept, then Meshy image-to-3D, remesh, then rematerial in Blender | Tool tray icons are rendered from these same models (consistent look) |
| A3 | Petri dish and lid | Built procedurally in three.js (cylinder plus transmission material) | The lid's condensation comes from A4 |
| A4 | Condensation droplet normal/refraction maps (3 densities) | Blender particle render or procedural generator | Tileable |
| A5 | Agar surface detail maps (scratches, bubbles, dry-crack variant) | Gemini texture, then convert to normals in Blender | Tileable, 2K |
| A6 | Oat flakes (12 variants), food tablets (5 ratios, color-coded), salt crystals (6) | Gemini macro photo, then Meshy image-to-3D, or normal-mapped cards | Must read clearly at macro zoom |
| A7 | Bitter bridge agar strip, plastic maze walls (modular pieces) | Procedural plus Blender material | |
| A8 | Notebook UI kit: paper, graph paper, index cards, tape, paper clips, pencil marks, stamps ("CONFIRMED", "REPLICATED") | Gemini textures, cleaned in code | 9-slice where needed |
| A9 | Paper card illustrations for each experiment (ink-drawn diagrams of the original setup) | Gemini in an "ink scientific illustration" style with a fixed preamble | 9 cards |
| A10 | Loading screen and README hero art | From the style frames | |
| A11 | Fruiting body meshes (3 variants) for the sporulation event | Blender procedural (stalk plus lobed head) | Instanced at network nodes |

## 5. Audio

### Ambience (layered stems, crossfaded)
| Stem | ElevenLabs SFX prompt idea |
|---|---|
| Room tone | "quiet university laboratory at night, low HVAC hum, very subtle electrical buzz, no voices" |
| Incubator / fridge | "laboratory incubator compressor cycling on and off, soft hum" (an occasional event, not constant) |
| Rain on window | "gentle rain on a large window, heard from indoors, soft" (toggle in settings) |
| Distant building | "distant empty hallway, a far door closing, building creaks, very sparse" (rare random events) |

### SFX (3 to 5 variants each)
Tweezers placing an oat on agar, pipette drip, petri lid lift and set (glass clink), light box click on/off, salt sprinkle, scalpel slice through gel (soft, wet), maze wall placement (plastic tick), notebook page turn, pencil scribble, stamp thunk, camera shutter (photo mode), time-lapse start/stop, medal award chime, discovery chime (subtle, warm).

### Organism sonification (subtle, default volume low, with its own slider)
- A soft granular "living gel" texture whose density follows growth rate.
- A slow swell synced to the shuttle-streaming oscillator, so you can *hear* it breathe.
- Retraction gets a faint dry rustle.

### Music (Eleven Music)
| Cue | Brief |
|---|---|
| Main theme / menu | "Sparse, warm ambient: felt piano, soft analog pads, gentle marimba motifs, curious and wondrous, 72 bpm, loopable" |
| Lab loop A and B | Lower-intensity variations for long sessions, loopable |
| Results stinger (3 variants: matched, beat it, missed) | 4 to 8 seconds each |
| Discovery stinger | 3 seconds, warm, bright |
| Blob "welcome back" | 6 seconds, tender |

### Voice: the PI's voice memos
- **Voice Design description:** "A middle-aged research scientist, warm and dryly funny, clearly fond of the organism, speaking quietly late at night into a handheld voice recorder. Natural pacing, slight smile in the voice, mid-Atlantic accent." Generate 3 candidates and pick one. Lines go through TTS with that voice.
- Apply a light "handheld recorder" EQ in post (FFmpeg filter chain), plus a soft click at start and end.
- **Lines:** 9 level briefs (45 to 75 seconds each), 27 results reactions (3 per level), 6 Blob lines (welcome back, it went dormant, it bloomed, and so on), 5 Map Lab lines. Write the scripts first in `docs/VO_SCRIPT.md` with no em dashes. Claude writes them, and the critic reviews them for accuracy and charm.

## 6. Spend estimate (soft budgets per milestone are in MILESTONES.md)
The heaviest spend is Meshy props (about 20 models with retries) and the ElevenLabs voice lines (about 50). Draft everything at low cost first.
