// `node tools/qa/stl-check.mjs <file.stl> [...]`: validates binary STL files as watertight,
// consistently wound 2-manifolds (every edge shared by exactly two faces in opposite directions,
// no degenerate faces, Euler characteristic 2, positive volume) and prints their size in mm.
// Uses the same checker as the game's exporter (src/maplab/stl.ts) through tsx. Exits 1 on failure.
import { readFileSync } from 'node:fs';
import { tsImport } from 'tsx/esm/api';

const { checkStl } = await tsImport('../../src/maplab/stl.ts', import.meta.url);
const files = process.argv.slice(2);
if (files.length === 0) { console.error('usage: node tools/qa/stl-check.mjs <file.stl> [...]'); process.exit(2); }
let bad = 0;
for (const f of files) {
  const b = readFileSync(f);
  const c = checkStl(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  const size = c.size.map((v) => v.toFixed(1)).join(' x ');
  console.log(`${c.ok ? 'OK  ' : 'FAIL'} ${f}: ${c.triangles} triangles, ${c.vertices} vertices, euler ${c.euler}, boundary ${c.boundaryEdges}, non-manifold ${c.nonManifoldEdges}, flipped ${c.flippedEdges}, degenerate ${c.degenerate}, volume ${(c.volumeMm3 / 1000).toFixed(1)} cm3, size ${size} mm`);
  if (!c.ok) bad++;
}
process.exit(bad ? 1 : 0);
