// D10 Sporulation (QA.md D10; DESIGN 7: long starvation plus light makes stalked fruiting bodies).
//
// The scenario runs lane groups side by side: a trigger group (no food, lit) and non-trigger groups (fed and lit,
// starved and dark, fed and dark). The sim turns a colony SPORULATING when its light clock (starved and lit) reaches
// sporeLightHours and records the fruiting-body positions at its network's junctions (meta.sporulations).
//
// Pass when at least `d10MinTriggerRate` (default 1: all) of the trigger lanes sporulated with at least
// `d10MinBodies` (default 1) fruiting-body positions, no lane of any other group sporulated, and the other groups
// hold at least `d10MinControls` (default 20) lanes ("never otherwise across 20 non-trigger runs").
// Group names: `d10Trigger` (default "trigger"); every other lane group is a non-trigger condition.

import type { DetectorInput, DetectorResult } from '../../../core/detectors';
import { asPhysarumMeta, type PhysarumMeta, type SporulationRow } from './meta';

export const D10_ID = 'physarum.d10';

export interface D10Measure {
  triggerLanes: number;
  /** Trigger lanes that sporulated with enough fruiting bodies. */
  triggered: number;
  /** Step of the first sporulation per triggered lane, ascending. */
  steps: number[];
  /** Fewest fruiting bodies over the triggered lanes (0 when none). */
  minBodies: number;
  controlLanes: number;
  /** Non-trigger lanes that sporulated (lane numbers). */
  falseLanes: number[];
  /** Sporulations per non-trigger group. */
  byGroup: { name: string; lanes: number; sporulated: number }[];
}

export function measureD10(meta: PhysarumMeta, triggerName = 'trigger', minBodies = 1): D10Measure {
  const spores: SporulationRow[] = meta.sporulations ?? [];
  const groups = meta.lanes?.groups ?? [];
  const trig = groups.find((g) => g.name === triggerName)?.lanes ?? [];
  const byLane = new Map<number, SporulationRow[]>();
  for (const s of spores) { const l = byLane.get(s.lane) ?? []; l.push(s); byLane.set(s.lane, l); }
  const steps: number[] = [];
  let mb = Infinity;
  for (const l of trig) {
    const list = (byLane.get(l) ?? []).filter((s) => s.points.length >= minBodies);
    if (list.length === 0) continue;
    steps.push(Math.min(...list.map((s) => s.t)));
    mb = Math.min(mb, Math.max(...list.map((s) => s.points.length)));
  }
  steps.sort((a, b) => a - b);
  const others = groups.filter((g) => g.name !== triggerName);
  const falseLanes = others.flatMap((g) => g.lanes.filter((l) => byLane.has(l)));
  return {
    triggerLanes: trig.length, triggered: steps.length, steps, minBodies: Number.isFinite(mb) ? mb : 0,
    controlLanes: others.reduce((a, g) => a + g.lanes.length, 0), falseLanes: falseLanes.sort((a, b) => a - b),
    byGroup: others.map((g) => ({ name: g.name, lanes: g.lanes.length, sporulated: g.lanes.filter((l) => byLane.has(l)).length })),
  };
}

export function detectD10(input: DetectorInput): DetectorResult {
  const meta = asPhysarumMeta(input.meta);
  if (!meta?.lanes) return { passed: false, value: 0, detail: 'no lanes in physarum meta (D10 needs a laneGroups scenario)' };
  const p = input.params;
  const triggerName = typeof p.d10Trigger === 'string' ? p.d10Trigger : 'trigger';
  const minRate = typeof p.d10MinTriggerRate === 'number' ? p.d10MinTriggerRate : 1;
  const minBodies = typeof p.d10MinBodies === 'number' ? p.d10MinBodies : 1;
  const minControls = typeof p.d10MinControls === 'number' ? p.d10MinControls : 20;
  const m = measureD10(meta, triggerName, minBodies);
  if (m.triggerLanes === 0) return { passed: false, value: 0, detail: `no "${triggerName}" lanes` };
  const rate = m.triggered / m.triggerLanes;
  const sps = meta.secondsPerStep ?? 2;
  const passed = rate >= minRate - 1e-9 && m.falseLanes.length === 0 && m.controlLanes >= minControls;
  const detail = `${triggerName}: ${m.triggered}/${m.triggerLanes} sporulated (first at ${m.steps.map((s) => (s * sps / 3600).toFixed(1)).join(', ')} h, `
    + `fewest bodies ${m.minBodies}); non-trigger: ${m.byGroup.map((g) => `${g.name} ${g.sporulated}/${g.lanes}`).join(', ')} `
    + `(${m.controlLanes} lanes, need at least ${minControls} and none sporulating${m.falseLanes.length ? `; sporulated: lanes ${m.falseLanes.join(', ')}` : ''}) by step ${meta.step}`;
  return { passed, value: rate, detail };
}
