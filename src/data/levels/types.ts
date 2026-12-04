// Level definitions for the Experiments campaign (DESIGN section 5). Each level is a JSON file
// in this folder (level1.json to level9.json); the level framework (src/app) reads them through
// `LEVELS` in ./index.ts. `validateLevel` checks a parsed file against this shape (used by the
// tests and safe to call at load time).

/** Equipment the player can hold. Names match the tool tray (DESIGN section 6). */
export const TOOL_IDS = [
  'tweezers', 'pipette', 'lightBox', 'mazeEditor', 'lightProjector', 'networkOverlay', 'mapLab',
  'foodTablets', 'saltCrystal', 'bitterBridge', 'heatPlate', 'environmentController', 'scalpel', 'fuse', 'strainSelector', 'camera',
  // A view, like lightBox and camera: the extracellular slime trail drawn on the agar (level 5 unlock).
  'slimeView',
] as const;
export type ToolId = (typeof TOOL_IDS)[number];

/** Overlays the results and run views can toggle. */
export const OVERLAY_IDS = ['realNetwork', 'mst', 'gabriel', 'rng', 'delaunay', 'lightMask', 'paperFigure'] as const;
export type OverlayId = (typeof OVERLAY_IDS)[number];

/**
 * Numbers a medal rule can test. The level framework fills them from the detector results:
 * - `pass`: the level's success detectors all passed.
 * - `net.*`: Tero metrics of the visible network (TL_MST, MD_MST, FT, all food nodes connected).
 * - `water`: fraction of network length over lit (masked) area.
 * - `budgetFraction`: sim steps used when the detector first passed, over the scenario budget.
 * - `oatsReached`: food sources on the network.
 * - `maze.*`: D2 path ratio (visible path over the optimal route), dead-end tube retracted
 *   fraction (0 to 1), sim hours from the food going in to the pass, surviving routes count.
 * - `similarity.f1`: buffer-overlap F1 between the mold network and the real network.
 * Levels 5 to 9 (filled by D4 to D8 once those detectors land; until then the levels are `pending`):
 * - `memory.*` (D4, Reid 2012): fraction of U-trap trials that reached the food on fresh agar and on
 *   slime-coated agar, and fresh over coated.
 * - `diet.pcRatio` (D5, Dussutour 2010): protein over carbohydrate of everything eaten (2 = 2:1);
 *   `diet.mixed`: true when the spread held no 2:1 tablet (the mold had to mix its own diet).
 * - `habit.*` (D6, Boisseau 2016 and Vogel 2016): crossing-delay drop from the first to the last
 *   training day (0 to 1), days the delay fell, and the fused naive mold's delay over the trained one's.
 * - `anticipate.*` (D7, Saigusa 2008): fraction of expected pulse times after the pulses stopped
 *   with a spontaneous slowdown, and whether one later pulse brought the slowdowns back.
 * - `speed.*` (D8, Latty and Beekman 2011): stressed over calm decision time on the hard choice,
 *   and calm minus stressed fraction choosing the best patch.
 */
export const METRIC_IDS = [
  'pass', 'net.tl', 'net.md', 'net.ft', 'net.connected', 'water', 'budgetFraction', 'oatsReached',
  'maze.pathRatio', 'maze.deadEndRetracted', 'maze.hoursAfterFood', 'maze.routes', 'similarity.f1',
  'memory.escapeFresh', 'memory.escapeCoated', 'memory.ratio',
  'diet.pcRatio', 'diet.mixed',
  'habit.delayDrop', 'habit.daysImproved', 'habit.fusedRatio',
  'anticipate.hitRate', 'anticipate.recall',
  'speed.timeRatio', 'speed.accuracyGap',
] as const;
export type MetricId = (typeof METRIC_IDS)[number];

/** A reference value a rule can compare against instead of a literal (from the level's data). */
export const REF_IDS = ['real.tl', 'real.md', 'real.ft', 'paper.tl', 'paper.md', 'paper.ft'] as const;
export type RefId = (typeof REF_IDS)[number];

export interface Comparison {
  metric: MetricId;
  op: '<' | '<=' | '>' | '>=' | '==';
  value: number | boolean | RefId;
}

export interface MedalRule {
  /** Shown on the medal ("Matches JR"). */
  label: string;
  description: string;
  /** Every one of these must hold. */
  all: Comparison[];
  /** And at least `n` of `of` (for "beats it on 2 of 3"). */
  atLeast?: { n: number; of: Comparison[] };
}

export type LevelSetup =
  | {
    kind: 'scenario';
    /** Harness scenario whose dish the level runs exactly (qa/scenarios/...). */
    scenario: string;
    /** Changes to the scenario's params for play (merged shallowly). */
    overrides?: Record<string, unknown>;
  }
  | {
    kind: 'highways';
    /** Countries the player picks from (src/data/maps/<id>.json). */
    countries: string[];
    defaultCountry: string;
    /** Base scenario whose sim settings are reused (scale, light response, consolidation). */
    baseScenario: string;
    params: Record<string, unknown>;
  };

export interface ScriptedEvent {
  /** When: a sim step, or a named moment of the run. */
  at: { tick: number } | { moment: 'start' | 'afterBrief' | 'firstToolUse' | 'detectorPass' | 'results' };
  /**
   * What: `prompt` shows a notebook note (and may wait for a tool); `scenarioEvent` applies one of
   * the scenario's own actions (for example layoutFood); `autoAction` runs if the player has not
   * acted by `tick`; `pauseUntil` holds the clock until the player uses `tool`.
   */
  action: 'prompt' | 'scenarioEvent' | 'autoAction' | 'pauseUntil' | 'unlockOverlay';
  text?: string;
  tool?: ToolId;
  scenarioAction?: string;
  overlay?: OverlayId;
}

export interface Citation {
  text: string;
  doi?: string;
}

export interface CardNumber {
  label: string;
  value: string;
  approximate: boolean;
}

export interface PaperCard {
  title: string;
  /** Plain English, written fresh (DESIGN accuracy note). */
  setup: string;
  finding: string;
  /** What this level asks of the player, and how it is judged. */
  inGame: string;
  /** The player's own decision in this run, in one line (docs/AGENCY.md); shown on the brief. */
  agency?: string;
  numbers: CardNumber[];
  citations: Citation[];
  /** Ink illustration (ART_AUDIO A9). */
  illustration: string;
}

export interface LevelDef {
  id: string;
  /**
   * Content written ahead of its sim side (levels 5 to 9 in M5): the scenario file or detectors may
   * not exist yet. The level flow lists a pending level but does not open it.
   */
  pending?: boolean;
  number: number;
  title: string;
  basedOn: string;
  setup: LevelSetup;
  /** Tools in the tray for this level. */
  tools: ToolId[];
  overlays: OverlayId[];
  events: ScriptedEvent[];
  success: {
    /** Detector ids (registry ids such as physarum.d1). */
    detectors: { id: string; mode: 'any' | 'final'; params?: Record<string, unknown>; pending?: boolean }[];
    description: string;
  };
  /** Reference values the medal rules may name (real network, paper). */
  refs?: Partial<Record<RefId, number>>;
  /** The real.* refs come from the chosen country's map data at run time (level 4). */
  refsFromMap?: boolean;
  medals: { bronze: MedalRule; silver: MedalRule; gold: MedalRule };
  card: PaperCard;
  /** Tools and modes unlocked by completing the level. */
  unlocks: (ToolId | 'nextLevel')[];
  /** Line ids in docs/VO_SCRIPT.md. */
  vo: { brief: string; matched: string; beat: string; missed: string };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0;

function checkComparison(c: unknown, where: string, refs: Partial<Record<string, number>> | 'map' | undefined, errs: string[]): void {
  if (!isObj(c)) { errs.push(`${where}: not an object`); return; }
  if (!(METRIC_IDS as readonly string[]).includes(String(c.metric))) errs.push(`${where}: unknown metric ${String(c.metric)}`);
  if (!['<', '<=', '>', '>=', '=='].includes(String(c.op))) errs.push(`${where}: bad op ${String(c.op)}`);
  const v = c.value;
  if (typeof v === 'string') {
    if (!(REF_IDS as readonly string[]).includes(v)) errs.push(`${where}: unknown ref ${v}`);
    else if (refs !== 'map' && (!refs || typeof refs[v] !== 'number')) errs.push(`${where}: ref ${v} has no value in refs`);
  } else if (typeof v !== 'number' && typeof v !== 'boolean') errs.push(`${where}: value must be a number, boolean or ref`);
}

function checkMedal(m: unknown, where: string, refs: Partial<Record<string, number>> | 'map' | undefined, errs: string[]): void {
  if (!isObj(m)) { errs.push(`${where}: missing`); return; }
  if (!isStr(m.label)) errs.push(`${where}.label missing`);
  if (!isStr(m.description)) errs.push(`${where}.description missing`);
  if (!Array.isArray(m.all) || m.all.length === 0) errs.push(`${where}.all must be a non-empty array`);
  else m.all.forEach((c, i) => checkComparison(c, `${where}.all[${i}]`, refs, errs));
  if (m.atLeast !== undefined) {
    const a = m.atLeast;
    if (!isObj(a) || typeof a.n !== 'number' || !Array.isArray(a.of) || a.n < 1 || a.n > a.of.length) errs.push(`${where}.atLeast is malformed`);
    else a.of.forEach((c, i) => checkComparison(c, `${where}.atLeast.of[${i}]`, refs, errs));
  }
}

/** Returns a list of problems (empty when the level is valid). */
export function validateLevel(raw: unknown): string[] {
  const errs: string[] = [];
  if (!isObj(raw)) return ['level is not an object'];
  const l = raw;
  for (const k of ['id', 'title', 'basedOn'] as const) if (!isStr(l[k])) errs.push(`${k} missing`);
  if (typeof l.number !== 'number' || l.number < 1) errs.push('number missing');
  if (l.pending !== undefined && typeof l.pending !== 'boolean') errs.push('pending must be a boolean');
  const s = l.setup;
  if (!isObj(s)) errs.push('setup missing');
  else if (s.kind === 'scenario') { if (!isStr(s.scenario)) errs.push('setup.scenario missing'); }
  else if (s.kind === 'highways') {
    if (!Array.isArray(s.countries) || s.countries.length === 0 || !s.countries.every(isStr)) errs.push('setup.countries missing');
    else if (!(s.countries as string[]).includes(String(s.defaultCountry))) errs.push('setup.defaultCountry not in countries');
    if (!isStr(s.baseScenario)) errs.push('setup.baseScenario missing');
    if (!isObj(s.params)) errs.push('setup.params missing');
  } else errs.push(`setup.kind unknown: ${String(s.kind)}`);
  for (const [k, ids] of [['tools', TOOL_IDS], ['overlays', OVERLAY_IDS]] as const) {
    const v = l[k];
    if (!Array.isArray(v)) errs.push(`${k} missing`);
    else for (const t of v) if (!(ids as readonly string[]).includes(String(t))) errs.push(`${k}: unknown ${String(t)}`);
  }
  if (!Array.isArray(l.events)) errs.push('events missing');
  else l.events.forEach((e, i) => {
    if (!isObj(e) || !isObj(e.at) || !isStr(e.action)) { errs.push(`events[${i}] malformed`); return; }
    if (!['prompt', 'scenarioEvent', 'autoAction', 'pauseUntil', 'unlockOverlay'].includes(e.action)) errs.push(`events[${i}].action unknown`);
    if (e.tool !== undefined && !(TOOL_IDS as readonly string[]).includes(String(e.tool))) errs.push(`events[${i}].tool unknown`);
    if (e.action === 'pauseUntil' && e.tool === undefined) errs.push(`events[${i}] pauseUntil needs a tool`);
    if (e.action === 'scenarioEvent' && !isStr(e.scenarioAction)) errs.push(`events[${i}] scenarioEvent needs scenarioAction`);
  });
  const su = l.success;
  if (!isObj(su) || !Array.isArray(su.detectors) || su.detectors.length === 0 || !isStr(su.description)) errs.push('success malformed');
  else su.detectors.forEach((d, i) => {
    if (!isObj(d) || !isStr(d.id) || !['any', 'final'].includes(String(d.mode))) errs.push(`success.detectors[${i}] malformed`);
    else if (d.pending === true && l.pending !== true) errs.push(`success.detectors[${i}] is pending but the level is not`);
  });
  const refs = l.refsFromMap === true ? 'map' : isObj(l.refs) ? (l.refs as Partial<Record<string, number>>) : undefined;
  if (!isObj(l.medals)) errs.push('medals missing');
  else for (const tier of ['bronze', 'silver', 'gold'] as const) checkMedal(l.medals[tier], `medals.${tier}`, refs, errs);
  const c = l.card;
  if (!isObj(c)) errs.push('card missing');
  else {
    for (const k of ['title', 'setup', 'finding', 'inGame', 'illustration'] as const) if (!isStr(c[k])) errs.push(`card.${k} missing`);
    if (!Array.isArray(c.citations) || c.citations.length === 0 || !c.citations.every((x) => isObj(x) && isStr(x.text))) errs.push('card.citations missing');
    if (!Array.isArray(c.numbers) || !c.numbers.every((x) => isObj(x) && isStr(x.label) && isStr(x.value) && typeof x.approximate === 'boolean')) errs.push('card.numbers malformed');
  }
  if (!Array.isArray(l.unlocks)) errs.push('unlocks missing');
  else for (const u of l.unlocks) if (u !== 'nextLevel' && !(TOOL_IDS as readonly string[]).includes(String(u))) errs.push(`unlocks: unknown ${String(u)}`);
  const vo = l.vo;
  if (!isObj(vo) || !(['brief', 'matched', 'beat', 'missed'] as const).every((k) => isStr(vo[k]))) errs.push('vo malformed');
  return errs;
}
