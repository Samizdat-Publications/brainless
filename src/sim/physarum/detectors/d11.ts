// D11 Split and fuse (QA.md D11, M1_DESIGN section 14).
//
// Pass when:
//   1. after the `cut` event the labels show exactly 2 significant colonies
//      (history entry with n == 2; see SIGNIFICANT_FRACTION in meta.ts),
//   2. the scenario's setH gave the two halves different h values,
//   3. a later merge joined a colony carrying the left half's h with one
//      carrying the right half's h, and the merged colony's h equals the
//      mass-weighted blend of its parents' h (weights = the alive counts the
//      tracker used at that labeling, captured by the scenario), pulled toward
//      the most habituated parent by the merge's fusion bias (fuseH, TECH 2.3;
//      M5), within `d11Tolerance` (default 0.05, relative to the expected blend),
//   4. at or after that merge the labels show exactly 1 significant colony.
// Cross-snapshot memory: meta.history, meta.merges and meta.setH accumulate
// over the run, so this is a pure function evaluated in mode `final`.

import type { DetectorInput, DetectorResult } from '../../../core/detectors';
import { asPhysarumMeta, eventsOf, type MergeEntry, type PhysarumMeta } from './meta';
import { fuseH } from '../colonies/tracker';

export const D11_ID = 'physarum.d11';

export interface D11Measure {
  splitAt: number;
  setHAt: number;
  /** The judged merge, or null. */
  merge: MergeEntry | null;
  expectedH: number;
  measuredH: number;
  /** |measured - expected| / |expected|. */
  relError: number;
  singleAt: number;
}

export function blendH(parents: readonly { h: number; alive: number }[], bias = 0): number {
  // fuseH: mass-weighted, pulled toward the most habituated parent by the fusion bias the merge used (fuseBias).
  return fuseH(parents.map((p) => ({ h: p.h, w: p.alive })), bias);
}

export function measureD11(meta: PhysarumMeta, cutTick: number): D11Measure {
  const m: D11Measure = { splitAt: -1, setHAt: -1, merge: null, expectedH: Number.NaN, measuredH: Number.NaN, relError: Number.NaN, singleAt: -1 };
  const split = meta.history.find((e) => e.t > cutTick && e.n === 2);
  if (!split) return m;
  m.splitAt = split.t;
  const sh = meta.setH.find((e) => e.t > cutTick && e.assigned.some((a) => a.side === 'left') && e.assigned.some((a) => a.side === 'right'));
  if (!sh) return m;
  m.setHAt = sh.t;
  const { hLeft, hRight } = sh;
  const side = (h: number): 'left' | 'right' => (Math.abs(h - hLeft) <= Math.abs(h - hRight) ? 'left' : 'right');
  for (const e of meta.merges) {
    if (e.t <= sh.t) continue;
    const sides = new Set(e.parents.filter((p) => p.alive > 0).map((p) => side(p.h)));
    if (sides.size < 2) continue;
    m.merge = e;
    m.expectedH = blendH(e.parents, e.bias ?? 0);
    m.measuredH = e.child.h;
    m.relError = Math.abs(m.measuredH - m.expectedH) / Math.max(1e-9, Math.abs(m.expectedH));
    break;
  }
  if (!m.merge) return m;
  const mt = m.merge.t;
  const single = meta.history.find((e) => e.t >= mt && e.n === 1);
  if (single) m.singleAt = single.t;
  return m;
}

export function detectD11(input: DetectorInput): DetectorResult {
  const r = judgeD11(input);
  const meta = asPhysarumMeta(input.meta);
  if (input.params.debugMeta !== true || !meta) return r;
  // Debug aid (params.debugMeta): append the history near the cut, setH, merges and the colony table.
  const cutTick = eventsOf(input.params).find((e) => e.action === 'cut')?.tick ?? 0;
  const hist = meta.history.filter((e) => e.t >= cutTick - 100 && e.t <= cutTick + 600).map((e) => `${e.t}:s${e.s}/n${e.n}/a${e.a}`).join(' ');
  const cols = meta.colonies.map((c) => `#${c.id}(${c.cells}c,${Math.round(c.alive)}a,h${c.h.toFixed(2)},@${c.cx.toFixed(2)},${c.cy.toFixed(2)})`).join(' ');
  return { ...r, detail: `${r.detail} | hist ${hist} | setH ${JSON.stringify(meta.setH)} | merges ${JSON.stringify(meta.merges.slice(0, 6))} | colonies ${cols}` };
}

function judgeD11(input: DetectorInput): DetectorResult {
  const meta = asPhysarumMeta(input.meta);
  if (!meta) return { passed: false, value: Number.NaN, detail: 'no physarum meta (scenario must provide meta())' };
  const cut = eventsOf(input.params).find((e) => e.action === 'cut');
  if (!cut) return { passed: false, value: Number.NaN, detail: 'scenario has no cut event' };
  const tol = typeof input.params.d11Tolerance === 'number' ? input.params.d11Tolerance : 0.05;
  const m = measureD11(meta, cut.tick);
  const maxN = Math.max(0, ...meta.history.filter((e) => e.t > cut.tick).map((e) => e.n));
  if (m.splitAt < 0) {
    return { passed: false, value: Number.NaN, detail: `no labeling after the cut at ${cut.tick} showed exactly 2 colonies (max significant colonies seen ${maxN})` };
  }
  if (m.setHAt < 0) return { passed: false, value: Number.NaN, detail: `split seen at step ${m.splitAt} but setH did not assign both sides` };
  if (!m.merge) return { passed: false, value: Number.NaN, detail: `split at step ${m.splitAt}, setH at ${m.setHAt}; the halves never merged by step ${meta.step}` };
  const mergeTxt = `split at ${m.splitAt}, merged at ${m.merge.t}: h ${m.measuredH.toFixed(4)} vs blend ${m.expectedH.toFixed(4)} (error ${(m.relError * 100).toFixed(2)}%; parents ${m.merge.parents.map((q) => `#${q.id} h ${q.h.toFixed(2)} x ${Math.round(q.alive)}`).join(', ')})`;
  if (!(m.relError <= tol)) return { passed: false, value: m.relError, detail: `${mergeTxt} exceeds ${(tol * 100).toFixed(1)}%` };
  if (m.singleAt < 0) return { passed: false, value: m.relError, detail: `${mergeTxt}; but never down to 1 significant colony` };
  return { passed: true, value: m.relError, detail: `${mergeTxt}; 1 colony at step ${m.singleAt}` };
}
