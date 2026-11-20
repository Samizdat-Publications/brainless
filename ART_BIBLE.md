# BRAINLESS: Art Bible

Written in M2 from the chosen style frames (`assets/art/style-frames/`, picks and rationale in section 9). Every image, 3D and shader decision follows this file. Change it only with a DECISIONS entry.

## 1. The look in one sentence
Nature-documentary macro photography of a living yellow slime mold at night: a glossy, translucent, saturated yellow gel on dark, clear agar, lit by one warm desk lamp, everything else cool and quiet, shallow depth of field, tactile and wet.

## 2. Style preamble (start of every image and 3D prompt)
> Photorealistic macro photograph, shallow depth of field, warm tungsten desk lamp key light, cool night ambient, nature documentary quality, tactile and wet surfaces, no people, no text.

For ink illustrations (paper cards, results plates) use instead:
> Fine ink scientific illustration on off-white paper, single weight dark blue-black ink, stippled shading, generous margins, no color, no text.

## 3. Palette
Displayed colors (what a screenshot should measure). Shader albedos are pre-saturated where AgX desaturates them; the comment next to each constant in `src/render/floor.ts` names its target.

| Role | Hex | Notes |
|---|---|---|
| Plasmodium, thin film and fine veins | `#F6E27A` | lemon, translucent: agar shows through |
| Plasmodium, thick tube | `#E8A317` | deep yellow-orange, opaque; never red |
| Plasmodium, backlit (light box) | `#FFD95A` to `#C77A0C` | stained glass: thin glows lemon, thick glows amber |
| Slime residue (retracted trail) | `#D9CFA0` at low opacity | a faint glossy tan film, never a color you notice first |
| Sclerotium crust | `#A0522D` | matte, cracked |
| Agar under the lamp (Macro) | `#1E272C` to `#34434A` displayed (shader albedo `#6D858D`) | dark, clear, cool teal-gray: the dark light-box acrylic seen through clear agar |
| Agar backlit | `#E9F1F2` | light box on |
| Night lab shadows | `#1C2329` | never pure black (LUT lifts the toe) |
| Lamp key light | `#FFD8A0` | the only warm light source |
| Window and rim light | `#9FB6D8` | cold, low |
| Notebook paper | `#F3EEDF` | |
| Ink | `#1F2A44` | |
| Accent (medals, highlights) | `#3FA7A0` | sparingly; never on the organism |

Rule of contrast: the gel is always the warmest and most saturated thing in frame. Nothing else in the scene may be saturated yellow or orange except the lamp's own glow and oat flakes (desaturated tan).

## 4. Lighting
| Light | Setup | Purpose |
|---|---|---|
| Key | Warm spot `#FFD8A0` from upper left and slightly behind the dish (about 45 degrees elevation), soft shadow | Gives every tube a wet specular ridge and a shadow side |
| Fill | Cool hemisphere `#5A6C80` over `#161210`, low | Keeps shadows readable, cool |
| Rim | Cold directional `#9FB6D8` from the window, behind right | Separates the dish glass and props from the dark room |
| Environment | Procedural dark room with a bright warm lamp, a cool window and a faint ceiling strip (PMREM) | Reflections on gel, lid and glass |
| Light box | Cool white from below, eased in over about 300 ms; lamp dims to 20%, exposure drops, bloom rises | The network becomes stained glass |

Exposure: AgX tone mapping, exposure 1.25 (Macro, Bench), lower in Light box. Never clip the gel highlights to a flat white blob larger than a tube width.

## 5. Materials
| Material | Rules |
|---|---|
| Gel (plasmodium) | One shader for agar plus gel (`src/render/floor.ts`). Height from optical thickness; Beer-Lambert absorption (blue absorbed fastest, then green); wet clearcoat; roughness raised by normal variance (no sparkle); thin regions translucent, thick tubes opaque; shuttle-streaming pulse plus or minus 5% along tubes; a soft inner glow so tubes look alive, not painted |
| Advancing front | A broad fan: solid margin, perforating behind into a lace, consolidating into veins and tubes. Never a row of separate fingers |
| Agar | Dark, clear, cool; very low micro-relief so the lamp highlight on bare agar is soft; faint slime residue where the mold has been |
| Dish and lid glass | Clear borosilicate look: Fresnel rim highlights, no milky tint. The lid adds only reflections (droplet glints, faint haze at high humidity); it never blurs or dims the dish |
| Condensation | Droplet caps, denser and larger toward the rim; out of focus in Macro, crisp in Bench |
| Oat flakes | Rolled-oat tan `#C9B48A` to `#A8916A`, papery, slightly translucent at the edges, darkening and shrinking as eaten |
| Bench and props | Muted, dark, slightly worn: dark wood or black lab bench, brushed metal, white plastic gone gray in the dark |

## 6. Grain, noise and post
- Post order: scene (half float) to depth of field to bloom to AgX to LUT grade to chromatic aberration to vignette to grain to dither.
- Grain: luminance only, about 2.5% in the mid tones, less in shadows and highlights; static per frame for shots (seeded), moving in play.
- Dither: 1/255 triangular on the final output; no banding in gel gradients or the light box.
- Chromatic aberration: radial, only visible in the outer quarter of the frame, never on UI.
- Bloom: barely there under the lamp; stronger in Light box.
- LUT: lifted cool shadows, warm highlights, +8% saturation weighted toward warm hues.
- Procedural noise (agar relief, fan margin, droplets) is always static in dish space so nothing boils.

## 7. Camera
| View | Lens and framing | Depth of field |
|---|---|---|
| Macro | Near top-down (7 degree tilt), field of view about 38 degrees, the dish fills the frame height at zoom 1; spring-eased zoom (1 to 12) and pan | Focus on the agar; the far rim and lid droplets fall soft |
| Light box | Same as Macro | Same |
| Bench | Three-quarter view, about 32 degrees, camera above the bench edge looking down at about 25 degrees | True DOF focused on the dish; lamp, notebook and window fall into bokeh |
All camera moves ease (critically damped spring); no cuts.

## 8. Typography and UI motifs
- Two families only, both self-hosted: **Literata** (notebook headings, cards) and **IBM Plex Mono** (data labels, clock, figure axes).
- UI is a lab notebook: graph paper, typed index cards, masking tape, pencil annotations, rubber stamps. Ink `#1F2A44` on paper `#F3EEDF`.
- Results plates follow SF8: two figures side by side, generous margins, single-weight ink, no drop shadows.

## 9. Style frame picks (M2)
| Scene | Pick | Why |
|---|---|---|
| SF1 Bench | SF1-06 | Dish centered on a lit light box, lamp glow top left, notebook with network sketches at right, rain and city bokeh behind: every element of the bench story in one readable composition |
| SF2 Macro front | SF2-05 | The clearest fan: a broad lemon margin of fine veins converging into thick glossy tubes, dark clear agar, out-of-focus droplets framing it. Set the dark-agar rule above |
| SF3 Light box | SF3-06 | Glowing amber veins linking oat "cities" on a backlit plate; reads as stained glass and as a transport map at the same time |
| SF4 Microscope | SF4-01 | Critic's top pick (4.9): one translucent golden tube across the frame with granular cytoplasm and a clear wall; the M7 microscope target |
| SF5 Sclerotium | SF5-03 | Critic's top pick (4.9): an orange-brown crust ring with the ghost of the old veins on dried agar, moody side light |
| SF6 Fruiting bodies | SF6-01 | Dark lobed sporangia on thin stalks rising from a yellow network, with strong rim light |
| SF7 Notebook UI | SF7-05 | Graph paper, taped index cards, a network diagram and a coffee ring in soft lamp light: the UI kit in one image |
| SF8 Results plate | SF8-02 | Organic network beside its graph abstraction, minimal ink on off-white: the results-plate grammar |
Critic shortlists matched these picks except SF3 (the critic's 5.0 frames show oats as dark lumps that compete with the network; SF3-06 scored 4.75) and SF8 (SF8-05 scored 5.0 but its two networks are equally dense; SF8-02 at 4.75 shows the organic-versus-graph contrast the results plate needs). Critic scores for all 48 drafts: `qa/results/critic-style-frames.json` (gitignored; summary in PROGRESS M2).

## 10. Forbidden
- On-screen humans or hands, ever.
- Red or brown gel (except the sclerotium crust), neon yellow, or a flat painted look without gloss.
- Milky or blurry dish glass; condensation that hides the organism.
- Pure black shadows, clipped white highlights larger than a tube, visible banding.
- Shimmer or sparkle on thin tubes during camera moves (gated by the flicker metric).
- Placeholder or debug art in any shot; browser-default fonts.
- Text baked into generated images (all text is real UI).
- Em dashes and en dashes in any text.
