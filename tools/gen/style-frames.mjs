// M2 style frames: SF1 to SF8 from handoff/ART_AUDIO.md section 3, several drafts each.
// Runs the gen CLI sequentially (the ledger is a read-modify-write file, so no parallel calls).
//
//   node tools/gen/style-frames.mjs            dry run
//   node tools/gen/style-frames.mjs --yes      spend (draft tier, about $0.034 per image)
//   node tools/gen/style-frames.mjs --yes --only SF2,SF3 --drafts 4
import { spawnSync } from 'node:child_process';

const PREAMBLE = 'Photorealistic macro photograph, shallow depth of field, warm tungsten desk lamp key light, cool night ambient, nature documentary quality, tactile and wet surfaces, no people, no text.';

const FRAMES = {
  SF1: 'A university biology lab bench at night. A glass petri dish on a small LED light box, a bright yellow slime mold network spreading across pale agar inside it, scattered oat flakes, a desk lamp, an open lab notebook with pencil sketches, rain streaks on a dark window behind, bokeh lights.',
  SF2: 'Extreme top-down macro of the advancing fan-shaped edge of a yellow Physarum polycephalum slime mold on agar, glossy branching veins thickening into tubes, condensation droplets on the dish lid slightly out of focus.',
  SF3: 'The same slime mold network backlit from below on a light box, glowing translucent yellow like stained glass, a network linking oat flakes arranged like cities.',
  SF4: 'Microscope view inside a slime mold tube, granular cytoplasm streaming along the channel, golden translucent, motion blur.',
  SF5: 'A dried orange-brown slime mold sclerotium crust on cracked dry agar in a petri dish, moody side light.',
  SF6: 'Tiny stalked slime mold fruiting bodies (sporangia) rising from a starved yellow network, dark lobed heads on thin stalks, macro, magical.',
  SF7: 'An open laboratory notebook with graph paper, typed index cards taped in, a pencil-drawn network diagram, a coffee ring, flat lay, soft lamp light.',
  SF8: 'A clean scientific journal figure plate comparing two transport networks side by side, minimal, elegant, ink on off-white paper.',
};

// One variation per draft so the drafts explore composition and light, not just noise.
const VARIATIONS = [
  '',
  'Composition: strong diagonal, subject off-center on a rule-of-thirds line.',
  'Lighting: low raking key light from the left, deep shadows, high contrast.',
  'Lens: 100mm macro at f/2.8, very thin focal plane, creamy bokeh.',
  'Mood: quiet and intimate, muted cool blue-gray surroundings against saturated warm yellow.',
  'Detail: emphasise surface wetness, specular highlights and translucency.',
  'Composition: centered and symmetrical, clean negative space.',
  'Lighting: soft overhead fill with a warm rim light.',
];

const args = process.argv.slice(2);
const yes = args.includes('--yes');
const onlyIdx = args.indexOf('--only');
const only = onlyIdx >= 0 ? args[onlyIdx + 1].split(',') : Object.keys(FRAMES);
const draftsIdx = args.indexOf('--drafts');
const drafts = draftsIdx >= 0 ? Number(args[draftsIdx + 1]) : 6;
const startIdx = args.indexOf('--start');
const start = startIdx >= 0 ? Number(args[startIdx + 1]) : 1;

for (const sf of only) {
  for (let d = start; d < start + drafts; d++) {
    const id = `${sf}-${String(d).padStart(2, '0')}`;
    const variation = VARIATIONS[(d - 1) % VARIATIONS.length];
    const prompt = [PREAMBLE, FRAMES[sf], variation].filter(Boolean).join(' ');
    const cli = ['--import', 'tsx', 'tools/gen/cli.ts', 'gemini', 'image', '--id', `sf-${id}`, '--prompt', prompt,
      '--aspect', '16:9', '--size', '1K', '--milestone', 'M2', '--out', `assets/build/gen/sf/${id}.png`,
      '--notes', `style frame draft ${id}`];
    if (yes) cli.push('--yes');
    const r = spawnSync(process.execPath, cli, { stdio: 'inherit' });
    if (r.status !== 0) console.error(`failed: ${id}`);
  }
}
