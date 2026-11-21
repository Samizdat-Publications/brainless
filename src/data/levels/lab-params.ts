// Levels 5 to 9 run their harness scenario's dish exactly (qa/scenarios/d4 to d8): the same lanes, food,
// events and params the detectors were tuned on. This module turns a level JSON into the scenario params
// the look builds the dish from (src/render/presets.ts) and the level runner judges with:
// - the level's own detector params are mapped onto the keys the detectors read (level 8 `window` is
//   D7's `d7Window`, and so on), so the level text and the judgement agree;
// - events the player triggers with a tool are taken out of the schedule (level 8: the environment
//   controller starts the pulses, so the scenario's tick 0 pulse train is left to the player);
// - `labTicks` carries the scenario's run length and `labUpdateEvery` the colony update cadence. The
//   harness updates the colonies after every GPU chunk (core/harness/runner.ts, chunks of about 25 ms),
//   which in the qa:sim results for D5 to D8 averaged 3.2 to 5.7 steps; the choice, hunger and
//   habituation integrators are sensitive to it (D8 at 500 steps per update never committed under light),
//   so the level updates every LAB_UPDATE_EVERY steps.
import D4 from '../../../qa/scenarios/d4-memory.json';
import D5 from '../../../qa/scenarios/d5-diet.json';
import D6 from '../../../qa/scenarios/d6-habituation.json';
import D7 from '../../../qa/scenarios/d7-anticipation.json';
import D8 from '../../../qa/scenarios/d8-speed-accuracy.json';
import level5 from './level5.json';
import level6 from './level6.json';
import level7 from './level7.json';
import level8 from './level8.json';
import level9 from './level9.json';
import type { LevelDef } from './types';

export type LabKind = 'memory' | 'diet' | 'ignore' | 'anticipate' | 'haste';
export const LAB_KINDS: readonly LabKind[] = ['memory', 'diet', 'ignore', 'anticipate', 'haste'];

/** Steps between colony updates in a lab level (the harness's typical chunk, see the header). */
export const LAB_UPDATE_EVERY = 4;

interface ScenarioJson { name: string; ticks: number; readbackEveryTicks?: number; params: Record<string, unknown> }

export const LAB_SCENARIO: Record<LabKind, ScenarioJson> = {
  memory: D4 as ScenarioJson, diet: D5 as ScenarioJson, ignore: D6 as ScenarioJson, anticipate: D7 as ScenarioJson, haste: D8 as ScenarioJson,
};
export const LAB_LEVEL: Record<LabKind, LevelDef> = {
  memory: level5 as unknown as LevelDef, diet: level6 as unknown as LevelDef, ignore: level7 as unknown as LevelDef,
  anticipate: level8 as unknown as LevelDef, haste: level9 as unknown as LevelDef,
};
/** Detector id of each lab level (registry ids). */
export const LAB_DETECTOR: Record<LabKind, string> = {
  memory: 'physarum.d4', diet: 'physarum.d5', ignore: 'physarum.d6', anticipate: 'physarum.d7', haste: 'physarum.d8',
};

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * The level JSON's detector params (success.detectors[0].params) as the scenario keys the detector reads.
 * Unknown keys are dropped. Level 9's `difficulty` is not a detector input: the D8 scenario is the hard set
 * (10, 8 and 6 percent), so it is accepted and ignored; level 9 judges speed alone (`requireAccuracy` false unless the level says true,
 * as its success text says), and accuracy is a gold medal metric.
 */
export function labDetectorParams(kind: LabKind, p: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const map = (from: string, to: string) => { if (isNum(p[from])) out[to] = p[from]; };
  switch (kind) {
    case 'memory': map('minRatio', 'd4MinRatio'); map('minFresh', 'd4MinFresh'); break;
    case 'diet': map('targetPC', 'd5Target'); map('tolerance', 'd5Tol'); break;
    case 'ignore': map('minDays', 'd6MinDays'); map('fusedTolerance', 'd6FusedTol'); break;
    case 'anticipate': map('window', 'd7Window'); map('minDip', 'd7MinDip'); break;
    case 'haste': map('maxTimeRatio', 'maxTimeRatio'); out.requireAccuracy = p.requireAccuracy === true; break;
  }
  return out;
}

/** Pulses the player sends before the test (level 8 detector param `pulses`, default 3). */
export function labPulseCount(level: LevelDef): number {
  const v = level.success.detectors[0]?.params?.pulses;
  return isNum(v) && v >= 2 ? Math.round(v) : 3;
}

/** Scenario params the level's dish is built from. */
export function labScenarioParams(kind: LabKind): Record<string, unknown> {
  const s = LAB_SCENARIO[kind];
  const level = LAB_LEVEL[kind];
  const overrides = level.setup.kind === 'scenario' ? level.setup.overrides ?? {} : {};
  const det = labDetectorParams(kind, level.success.detectors[0]?.params ?? {});
  let events = Array.isArray(s.params.events) ? (s.params.events as Record<string, unknown>[]) : undefined;
  if (kind === 'anticipate' && events) events = events.filter((e) => !(e.action === 'pulses' && e.tick === 0));
  const ticks = isNum(overrides.ticks) ? overrides.ticks : s.ticks;
  return {
    ...s.params, ...overrides, ...det,
    ...(events ? { events } : {}),
    labTicks: ticks,
    labUpdateEvery: LAB_UPDATE_EVERY,
  };
}

/** The scenario's own tick 0 pulse train (level 8): what the environment controller replaces. */
export function labDefaultPulses(): Record<string, unknown> | null {
  const ev = (D7.params.events as Record<string, unknown>[]).find((e) => e.action === 'pulses' && e.tick === 0);
  return ev ?? null;
}
