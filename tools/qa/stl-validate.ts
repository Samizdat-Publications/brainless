// STL manifold validator (PLAN M6 exit: "STL validates manifold"). Reads a binary STL, welds and
// checks it with src/export/manifold, prints a readable report, and exits 1 if the mesh is not a
// closed, consistently outward-wound solid or if its footprint does not fit the printer bed.
//
//   npm run qa:stl -- <file.stl> [--bed 220] [--max-height 250] [--tolerance 0.0001]
//
// --bed is the square bed edge in mm (default 220, a common consumer bed); the X and Y extents must
// both fit. --max-height bounds Z (default 250).
import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { checkManifold, formatManifoldReport } from '../../src/export/manifold.js';
import { readBinaryStl } from '../../src/export/stl.js';

export interface ValidateResult {
  ok: boolean;
  text: string;
}

export function validateStlBytes(bytes: Uint8Array, bedMm: number, maxHeightMm: number, tolerance: number): ValidateResult {
  const stl = readBinaryStl(bytes);
  const r = checkManifold(stl.positions, null, { tolerance });
  const [sx, sy, sz] = r.bbox.size;
  const fits = sx <= bedMm && sy <= bedMm && sz <= maxHeightMm;
  const lines = [
    `header "${stl.header}"`,
    formatManifoldReport(r),
    fits
      ? `bed: fits a ${bedMm} x ${bedMm} mm bed (height limit ${maxHeightMm} mm)`
      : `bed: FAIL, ${sx.toFixed(2)} x ${sy.toFixed(2)} x ${sz.toFixed(2)} mm does not fit ${bedMm} x ${bedMm} x ${maxHeightMm} mm`,
  ];
  if (r.components > 1) lines.push(`note: ${r.components} separate shells (each is closed, but check this is intended)`);
  return { ok: r.ok && fits, text: lines.join('\n') };
}

function main(): number {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      bed: { type: 'string', default: '220' },
      'max-height': { type: 'string', default: '250' },
      tolerance: { type: 'string', default: '0.0001' },
    },
  });
  const file = positionals[0];
  if (!file) {
    console.error('usage: npm run qa:stl -- <file.stl> [--bed 220] [--max-height 250] [--tolerance 0.0001]');
    return 2;
  }
  const bed = Number(values.bed);
  const maxH = Number(values['max-height']);
  const tol = Number(values.tolerance);
  if (!(bed > 0) || !(maxH > 0) || !(tol > 0)) {
    console.error('--bed, --max-height and --tolerance must be positive numbers');
    return 2;
  }
  const path = resolve(file);
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(readFileSync(path));
  } catch (e) {
    console.error(`cannot read ${path}: ${(e as Error).message}`);
    return 1;
  }
  console.log(`${path} (${(statSync(path).size / 1024 / 1024).toFixed(2)} MB)`);
  let res: ValidateResult;
  try {
    res = validateStlBytes(bytes, bed, maxH, tol);
  } catch (e) {
    console.error(`not a valid binary STL: ${(e as Error).message}`);
    return 1;
  }
  console.log(res.text);
  console.log(res.ok ? 'RESULT: PASS' : 'RESULT: FAIL');
  return res.ok ? 0 : 1;
}

const invoked = process.argv[1] ? resolve(process.argv[1]) : '';
if (invoked.endsWith('stl-validate.ts') || invoked.endsWith('stl-validate.js')) process.exitCode = main();
