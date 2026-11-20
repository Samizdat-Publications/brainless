// Writes sample Map Lab posters (portrait and landscape) from the stored USA Level 4 map into
// qa/results/ (gitignored), so the layout can be checked by eye before the Map Lab UI exists.
// Run: npx tsx src/maplab/poster-sample.ts (dev only, not imported by the game)
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { HighwayMap } from '../data/maps/index';
import { posterSvg, type PosterData } from './poster';
import usa from '../data/maps/usa.json' with { type: 'json' };

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = resolve(ROOT, 'qa', 'results');
mkdirSync(OUT, { recursive: true });

const m: HighwayMap = usa as unknown as HighwayMap;
const data: PosterData = {
  region: 'United States, lower 48',
  subtitle: `Sample poster: the real motorway graph stands in for the mold network. ${m.nodes.length} urban areas.`,
  network: { ...m.roads.graph, edges: m.roads.graph.edges.map((e, i) => ({ ...e, thickness: 0.2 + 0.7 * ((i * 37) % 10) / 10 })) },
  real: m.roads.graph,
  water: m.mask.polygons,
  oats: m.nodes.map((n) => ({ x: n.x, y: n.y, r: 0.006 + 0.006 * Math.min(1, Math.log10(n.pop / 4e5)), name: n.name })),
  scores: [{ label: 'Similarity', value: '0.58' }, { label: 'Cost TL', value: '1.62' }, { label: 'Delay MD', value: '0.86' }, { label: 'Fault FT', value: '0.81' }],
  date: '2027-03-14',
  kmPerUnit: m.kmPerUnit,
  credits: ['Cities and outlines: Natural Earth (public domain). Roads: ' + m.roads.source + '.', 'After Adamatzky et al. 2013 and Tero et al. 2010.'],
  plate: 1,
};
for (const orientation of ['portrait', 'landscape'] as const) {
  const file = resolve(OUT, `poster-sample-${orientation}.svg`);
  writeFileSync(file, posterSvg(data, { orientation }));
  console.log(`wrote ${file}`);
}
