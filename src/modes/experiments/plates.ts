// Builds the results plate (src/ui/results/plate.tsx) for a finished level run. Pure: the run record
// comes from the level runner (runner.ts), the references from the level, map and paper data.
import type { Graph } from '../../analysis/graph.ts';
import { mstGraph } from '../../analysis/proximity.ts';
import type { LevelDef } from '../../data/levels/index.ts';
import type { HighwayMap } from '../../data/maps/index.ts';
import { MAZE } from '../../data/maze.ts';
import { TOKYO } from '../../data/tokyo.ts';
import { fmtV, type PlateAxis, type PlateData, type PlateMap, type Vec2 } from '../../ui/results/plate.tsx';
import type { MedalTier, RunMetrics } from './medals.ts';
import type { LabRecord } from './labs.ts';
import { CORRIDOR, SHORTEST_PAPER_MM, routeLabel, type MazeRouteInfo } from './maze-score.ts';

export interface RunRecord {
  levelId: string;
  simHours: number;
  pass: boolean;
  metrics: RunMetrics;
  /** The visible network at the end of the run (dish units), when it was extracted. */
  graph: Graph | null;
  medal: MedalTier | null;
  /** Level 1: oats on the network, hour when they were all joined. */
  oatsReached?: number;
  joinedHour?: number;
  /** Level 1: set when the plate's network is the one from the hour all oats joined (the end-of-run one had no tubes). */
  networkAt?: number;
  /** Level 2. */
  maze?: {
    pathMm: number; optimalMm: number; ratio: number; retracted: number; hoursAfterFood: number; routes: number; peakMm: number;
    /** The corridors the scored tube follows and that route's length in the paper (maze-score.ts). */
    route?: MazeRouteInfo | null;
    /** The scored food-to-food tube (dish units), drawn thick in Fig. 1a. */
    tube?: Vec2[] | null;
  };
  /** Levels 3 and 4: towns on the network, fraction of its length over water or lit ground. */
  reached?: number;
  water?: number;
  similarity?: number;
  /** Level 3: strokes of light the player added (docs/AGENCY.md). */
  lightStrokes?: number;
  /** Level 9: the lamp brightness the player chose, in words (docs/AGENCY.md). */
  lamp?: string;
  /** Levels 5 to 9: the detector's numbers and the two lanes Fig. 1 shows. */
  lab?: LabRecord;
}

const TIER_WORD: Record<MedalTier, string> = { gold: 'Gold medal', silver: 'Silver medal', bronze: 'Bronze medal' };
const sentences = (s: string, n: number): string => (s.match(/[^.!?]+[.!?]+/g) ?? [s]).slice(0, n).join(' ').trim();
const pct = (v: number | undefined): string => (v === undefined || !Number.isFinite(v) ? 'n/a' : `${(v * 100).toFixed(v < 0.1 ? 1 : 0)}%`);
const n2 = (v: number | boolean | undefined): number => (typeof v === 'number' ? v : Number.NaN);

function stampOf(level: LevelDef, medal: MedalTier | null): PlateData['stamp'] {
  if (!medal) return { text: 'Not yet', sub: 'No medal', tier: null };
  return { text: level.medals[medal].label, sub: TIER_WORD[medal], tier: medal };
}

function lines(polys: readonly (readonly Vec2[])[]): Graph {
  const g: Graph = { nodes: [], edges: [] };
  for (const p of polys) {
    if (p.length < 2) continue;
    const a = g.nodes.push({ x: p[0]![0], y: p[0]![1], food: -1 }) - 1;
    const b = g.nodes.push({ x: p[p.length - 1]![0], y: p[p.length - 1]![1], food: -1 }) - 1;
    g.edges.push({ a, b, length: 0, path: p.map((q) => [q[0], q[1]] as [number, number]) });
  }
  return g;
}

/** Level 9: the lamp the player chose (docs/AGENCY.md), for the caption. */
const lampWord = (run: RunRecord): string => (run.lamp ? ` (${run.lamp})` : '');

const LAB_LEVELS = new Set(['level5', 'level6', 'level7', 'level8', 'level9']);
// Fig. 2 values are passed unclamped: the axis pins an out-of-range dot to its end, and the label still prints the true value (E3).
const hrs = (v: number): string => (Number.isFinite(v) ? `hour ${v.toFixed(1)}` : 'none');
const mins = (v: number): string => (Number.isFinite(v) ? `${v.toFixed(0)} min` : 'n/a');

/** Levels 5 to 9: two lanes of the multi-trial dish in Fig. 1, the detector's numbers in Fig. 2. */
function labPlate(level: LevelDef, run: RunRecord, stamp: PlateData['stamp'], finding: string, citation: string, hour: string): PlateData {
  const v = run.lab?.values ?? {};
  const val = (k: string): number => v[k] ?? Number.NaN;
  const pan = run.lab?.panels ?? [];
  const lanes = run.lab?.lanes ?? [0, 1];
  const map = (i: 0 | 1, title: string): PlateMap => ({ title, graph: pan[i]?.graph ?? null, nodes: pan[i]?.nodes ?? [], yours: true });
  const n = (i: 0 | 1): number => (lanes[i] ?? i) + 1;
  // E12: Fig. 1 is the run's dish photographed at two moments (a) and the paper's kind of figure with the
  // run's series (b), when the runner captured them; older records fall back to the two lanes' networks.
  const figs = (a: string, b: string, fallback: [PlateMap, PlateMap]): [PlateMap, PlateMap] => {
    const lab = run.lab;
    if (!lab?.tiles?.length || !lab.chart) return fallback;
    return [{ title: a, graph: null, nodes: [], yours: true, tiles: lab.tiles }, { title: b, graph: null, nodes: [], yours: true, chart: lab.chart }];
  };
  const common = { citation, finding, stamp, verdict: labVerdict(level.id, v, run.metrics), footnote: 'Every trial ran side by side on the one dish, and every trial was scored the same way, from what grew on the agar.' };
  switch (level.id) {
    case 'level5': return {
      plate: 5, title: 'Memory Without a Brain: the slime trail', subtitle: `Your run, ${hour}. U-shaped traps, half of them on agar coated in old slime.`,
      maps: figs('Your traps, fresh and coated', 'Escapes over time', [map(0, `Fresh agar (trial ${n(0)})`), map(1, `Slime-coated agar (trial ${n(1)})`)]),
      caption: `Your dish (a): a trap on fresh agar (top) and one on coated agar (bottom), the food beyond the wall, at two moments. The share of traps escaped over the run (b), as the paper counted them; diamonds are its 96% and 33%, after up to 120 hours.`,
      axes: [
        { id: 'fresh', label: 'Fresh', note: 'trials that reached the food', min: 0, max: 1, ticks: [0, 0.25, 0.5, 0.75, 1], ref: { value: 0.96, label: 'paper' }, you: val('fresh'), fmt: 'pct' },
        { id: 'coated', label: 'Coated', note: 'trials that reached the food', min: 0, max: 1, ticks: [0, 0.25, 0.5, 0.75, 1], ref: { value: 0.33, label: 'paper' }, you: val('coated'), fmt: 'pct' },
        { id: 'ratio', label: 'Ratio', note: 'fresh over coated', min: 0, max: 4, ticks: [0, 1, 2, 3, 4], limit: { value: 2, label: 'pass 2x' }, ref: { value: 2.9, label: 'paper' }, you: val('ratio'), fmt: 'x1' },
      ],
      stats: [
        { label: 'Fresh escaped', value: Number.isFinite(val('freshN')) ? `${val('freshN')} of ${val('freshOf')}` : 'n/a' },
        { label: 'Coated escaped', value: Number.isFinite(val('coatedN')) ? `${val('coatedN')} of ${val('coatedOf')}` : 'n/a' },
        { label: 'Median escape', value: hrs(val('freshHours')) },
      ],
      ...common,
    };
    case 'level6': {
      const target = Number.isFinite(val('target')) ? val('target') : 2; const tol = Number.isFinite(val('tol')) ? val('tol') : 0.5;
      return {
        plate: 6, title: 'The Balanced Diet: mixing its own meal', subtitle: `Your run, ${hour}. Two unbalanced foods per dish, with and without nutrient balancing.`,
        maps: figs('Your dishes, two moments', 'Protein and carbohydrate eaten', [map(0, `Balancing mold (dish ${n(0)})`), map(1, `Control, no balancing (dish ${n(1)})`)]),
        caption: 'Your dish (a): a balancing mold (top) and a control (bottom), early and at the end. Intake drawn as the paper drew it (b): each food is a faint rail, and a balancing mold eats between them onto the 2 to 1 rail.',
        axes: [
          { id: 'pc', label: 'P:C', note: 'protein per carbohydrate eaten', min: 0.5, max: 4, ticks: [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4], band: { lo: target - tol, hi: target + tol, label: 'pass' }, ref: { value: 2, label: 'paper' }, you: val('ratio'), fmt: 'x2' },
          { id: 'control', label: 'Control', note: 'P:C without balancing', min: 0.5, max: 4, ticks: [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4], ref: { value: 2, label: 'target' }, you: val('control'), fmt: 'x2' },
          { id: 'drift', label: 'Drift', note: 'P:C range over the last quarter', min: 0, max: 1, ticks: [0, 0.25, 0.5, 0.75, 1], limit: { value: Math.min(1, 2 * tol), label: 'band' }, you: val('drift'), fmt: 'x2' },
        ],
        stats: [
          { label: 'Balanced P:C', value: Number.isFinite(val('ratio')) ? val('ratio').toFixed(2) : 'n/a' },
          { label: 'Control P:C', value: Number.isFinite(val('control')) ? val('control').toFixed(2) : 'n/a' },
          { label: 'A 2:1 food offered', value: val('mixed') === 1 ? 'no' : val('mixed') === 0 ? 'yes' : 'n/a' },
        ],
        ...common,
      };
    }
    case 'level7': {
      const tol = Number.isFinite(val('tol')) ? val('tol') : 0.25;
      const hi = Math.max(Number.isFinite(val('first')) ? val('first') : 0, Number.isFinite(val('last')) ? val('last') : 0);
      const top = Math.min(180, Math.max(60, Math.ceil(hi / 30) * 30));
      const step = top <= 90 ? 15 : 30;
      const ticks = Array.from({ length: Math.floor(top / step) + 1 }, (_, i) => i * step);
      return {
        plate: 7, title: 'Learning to Ignore: the bitter bridge', subtitle: `Your run, ${hour}. Three days across a quinine bridge, then a trained piece fused with a naive one.`,
        maps: figs('Your dishes, day 1 and day 3', 'Time to cross, day by day', [map(0, `Trained mold (dish ${n(0)})`), map(1, `Fused trained and naive (dish ${n(1)})`)]),
        caption: 'Your dish (a): a trained mold (top) and the fused pair (bottom) on day 1 and day 3. The delay before crossing the quinine bridge (b), the measure the paper tracked: it falls as the mold learns, and the fused pair crosses like the trained one.',
        axes: [
          { id: 'first', label: 'Day 1', note: 'crossing delay, sim minutes', min: 0, max: top, ticks, you: val('first'), fmt: 'int' },
          { id: 'last', label: 'Last day', note: 'crossing delay, sim minutes', min: 0, max: top, ticks, you: val('last'), fmt: 'int' },
          { id: 'fused', label: 'Fused', note: 'fused delay over trained', min: 0, max: 2, ticks: [0, 0.5, 1, 1.5, 2], band: { lo: 1 - tol, hi: 1 + tol, label: 'pass' }, ref: { value: 1, label: 'trained' }, you: val('fusedRatio'), fmt: 'x2' },
        ],
        stats: [
          { label: 'Delay drop', value: pct(val('drop')) },
          { label: 'Training days', value: Number.isFinite(val('days')) ? String(val('days')) : 'n/a' },
          { label: 'Fused delay', value: mins(val('fused')) },
        ],
        ...common,
      };
    }
    case 'level8': {
      const minDip = Number.isFinite(val('minDip')) ? val('minDip') : 0.15;
      return {
        plate: 8, title: 'It Saw That Coming: keeping time', subtitle: `Your run, ${hour}. Three cold, dry pulses on the trained lanes, then none.`,
        maps: figs('Your lanes, pulsed and control', 'Speed through the run', [map(0, `Pulsed lane (lane ${n(0)})`), map(1, `Control lane (lane ${n(1)})`)]),
        caption: 'Your dish (a): a pulsed lane (top) and a control lane (bottom) at two moments. Speed over the run (b), as the paper plotted it: shaded bars are the pulses, dashed lines the times the next one was due.',
        axes: [
          { id: 'hits', label: 'On time', note: 'expected times with a slowdown', min: 0, max: 1, ticks: [0, 0.25, 0.5, 0.75, 1], limit: { value: 0.5, label: 'silver' }, you: val('hitRate'), fmt: 'pct' },
          { id: 'dip', label: 'Slowdown', note: 'largest unprompted slowdown', min: 0, max: 0.6, ticks: [0, 0.15, 0.3, 0.45, 0.6], limit: { value: minDip, label: 'pass' }, you: val('bestDip'), fmt: 'pct' },
          { id: 'recall', label: 'Recall', note: 'slowdown after one new pulse', min: 0, max: 0.6, ticks: [0, 0.15, 0.3, 0.45, 0.6], limit: { value: minDip, label: 'gold' }, you: val('recall'), fmt: 'pct' },
        ],
        stats: [
          { label: 'Interval', value: mins(val('intervalMin')) },
          { label: 'Control slowdown', value: pct(val('controlDip')) },
          { label: 'One-shot recall', value: run.metrics['anticipate.recall'] === true ? 'yes' : 'no' },
        ],
        ...common,
      };
    }
    default: {
      const maxRatio = Number.isFinite(val('maxRatio')) ? val('maxRatio') : 0.9;
      const gap = val('calmAcc') - val('stressedAcc');
      return {
        plate: 9, title: 'Haste Makes Waste: speed against accuracy', subtitle: `Your run, ${hour}. Three oatmeal discs close in quality, half the dishes under a lamp.`,
        maps: figs('Your dishes, calm and lamp', 'Decisions over time', [map(0, `Calm, in the dark (dish ${n(0)})`), map(1, `Stressed, under light (dish ${n(1)})`)]),
        caption: `Your dish (a): a calm mold (top) and one under the lamp${lampWord(run)} (bottom), discs of 10, 8 and 6 percent oatmeal, the richest drawn large. The share of molds committed to a disc over time (b), the timing the paper measured.`,
        axes: [
          { id: 'time', label: 'Time', note: 'stressed over calm decision time', min: 0, max: 1.5, ticks: [0, 0.25, 0.5, 0.75, 1, 1.25, 1.5], limit: { value: maxRatio, label: 'pass' }, ref: { value: 1, label: 'same' }, you: val('timeRatio'), fmt: 'x2' },
          { id: 'calm', label: 'Calm', note: 'chose the richest disc', min: 0, max: 1, ticks: [0, 0.25, 0.5, 0.75, 1], ref: { value: 0.54, label: 'paper' }, you: val('calmAcc'), fmt: 'pct' },
          { id: 'stressed', label: 'Stressed', note: 'chose the richest disc', min: 0, max: 1, ticks: [0, 0.25, 0.5, 0.75, 1], ref: { value: 0.54, label: 'paper' }, you: val('stressedAcc'), fmt: 'pct' },
        ],
        stats: [
          { label: 'Calm decided', value: hrs(val('calmHours')) },
          { label: 'Stressed decided', value: hrs(val('stressedHours')) },
          { label: 'Accuracy gap', value: Number.isFinite(gap) ? `${Math.round(gap * 100)} points` : 'n/a' },
        ],
        ...common,
      };
    }
  }
}

const footnote = 'Your network is traced from the tubes on your agar at the end of the run, and measured the same way for every run.';

const pctS = (v: number): string => fmtV(v, 'pct');
const x2 = (v: number): string => fmtV(v, 'x2');

/** One plain sentence of the run's own numbers for the result card (levels 5 to 9), formatted as Fig. 2 shows them. */
function labVerdict(id: string, v: Readonly<Record<string, number>>, m: RunMetrics): string {
  const val = (k: string): number => v[k] ?? Number.NaN;
  switch (id) {
    case 'level5': return `On fresh agar ${pctS(val('fresh'))} of the molds reached the food, on coated agar ${pctS(val('coated'))} (the paper: 96% and 33%).`;
    case 'level6': return `The balancing mold ate protein to carbohydrate at ${x2(val('ratio'))} to 1; the control at ${x2(val('control'))} (target 2 to 1).`;
    case 'level7': return `The crossing delay fell ${pctS(val('drop'))} over ${Number.isFinite(val('days')) ? val('days') : 'the'} days, and the fused mold took ${x2(val('fusedRatio'))} times the trained mold's delay.`;
    case 'level8': return `It slowed on its own at ${pctS(val('hitRate'))} of the times a pulse was due${m['anticipate.recall'] === true ? ', and one new pulse brought the rhythm back' : ''}.`;
    default: return `Stressed molds took ${x2(val('timeRatio'))} times as long as calm ones to decide; ${pctS(val('calmAcc'))} of calm and ${pctS(val('stressedAcc'))} of stressed molds chose the richest disc.`;
  }
}

/** The maze's run, in the paper's terms. */
function mazeVerdict(mz: RunRecord['maze']): string {
  if (!mz) return 'The two food blocks never went in.';
  const r = mz.route;
  const tube = !r ? 'No tube joined the two food blocks'
    : r.paperMm === r.shortestMm ? `The tube takes the shortest route, ${routeLabel(r)}, ${r.paperMm} mm in the paper`
      : `The tube runs through ${routeLabel(r)}, ${r.paperMm} mm in the paper against the shortest ${r.shortestMm} mm`;
  const hrs = Number.isFinite(mz.hoursAfterFood) ? `, and it was down to one tube ${fmtV(mz.hoursAfterFood, 'x1')} hours after the food (the paper: about 8)` : '';
  const onTime = Number.isFinite(mz.hoursAfterFood) && mz.hoursAfterFood >= 4 && mz.hoursAfterFood <= 8;
  const goldHint = r && r.paperMm === r.shortestMm && mz.retracted >= 0.95 && !onTime ? ' Gold also asks for the single tube 4 to 8 hours after the food, on the paper schedule.' : '';
  return `${tube}; ${pctS(mz.retracted)} of the dead-end tube is gone${hrs}.${goldHint}`;
}

const routeText = (r: MazeRouteInfo | null | undefined): string => (r ? routeLabel(r) : 'not joined');

export function buildPlate(level: LevelDef, run: RunRecord, map?: HighwayMap | null): PlateData {
  const stamp = stampOf(level, run.medal);
  const finding = sentences(level.card.finding, 2);
  const citation = level.card.citations[0]?.text ?? level.basedOn;
  const hour = `sim hour ${Math.round(run.simHours)}`;
  const m = run.metrics;
  const youMap = (title: string, nodes: PlateMap['nodes'], extra: Partial<PlateMap> = {}): PlateMap => ({ title, graph: run.graph, nodes, yours: true, ...extra });

  if (level.id === 'level1') {
    const oats: Vec2[] = ((level.setup.kind === 'scenario' ? level.setup.overrides?.foodNodes : null) as Vec2[] | null) ?? [];
    const nodes = oats.map(([x, y]) => ({ x, y }));
    const axes: PlateAxis[] = [
      { id: 'oats', label: 'Oats', note: 'joined in one network', min: 0, max: 5, ticks: [0, 1, 2, 3, 4, 5], limit: { value: 5, label: 'pass: all 5' }, you: run.oatsReached ?? Number.NaN, fmt: 'int' },
      { id: 'budget', label: 'Time', note: 'share of the run used', min: 0, max: 1, ticks: [0, 0.25, 0.5, 0.75, 1], limit: { value: 0.6, label: 'silver: 60%' }, you: n2(m.budgetFraction), fmt: 'pct' },
      { id: 'tl', label: 'TL', note: 'length / MST (cost)', min: 1, max: 3, ticks: [1, 1.5, 2, 2.5, 3], limit: { value: 1.6, label: 'gold: 1.6' }, ref: { value: 1, label: 'MST' }, you: n2(m['net.tl']) },
    ];
    return {
      plate: 1, title: 'First Contact: a network from a crust', subtitle: `Your run, ${hour}. A revived sclerotium and five oat flakes.`,
      maps: [youMap(run.networkAt !== undefined ? `Your network at hour ${run.networkAt.toFixed(1)}` : 'Your network', nodes), { title: 'Minimum spanning tree (cheapest link)', graph: mstGraph(nodes), nodes, yours: false }],
      caption: 'The revived plasmodium (a) against the shortest set of straight links that joins the same five oats (b). Real molds keep a few loops: a little longer than the tree, much harder to cut.',
      axes,
      stats: [
        { label: 'Oats reached', value: `${run.oatsReached ?? 0} of 5` },
        { label: 'All joined at', value: run.joinedHour !== undefined ? `hour ${run.joinedHour.toFixed(1)}` : 'not yet' },
        { label: 'Tubes', value: String(run.graph?.edges.length ?? 0) },
      ],
      citation, finding, stamp, footnote,
      verdict: `${run.oatsReached ?? 0} of 5 oats joined${run.joinedHour !== undefined ? ` by hour ${run.joinedHour.toFixed(1)}, ${pctS(n2(m.budgetFraction))} of the run` : ''}${Number.isFinite(n2(m['net.tl'])) ? `; the network is ${x2(n2(m['net.tl']))} times the length of the cheapest tree` : ''}.`,
    };
  }

  if (level.id === 'level2') {
    const mz = run.maze;
    const walls = MAZE.walls.map((w) => w.capsule);
    const blocks = MAZE.foodBlocks.map((b) => b.rect);
    const nodes = MAZE.foodNodes.map(([x, y]) => ({ x, y }));
    const route = lines([MAZE.leads.in.path, ...MAZE.optimal.route.map((r) => MAZE.routes[r].path), MAZE.leads.out.path]);
    const r = mz?.route ?? null;
    const shortest = MAZE.optimal.route.map((id) => CORRIDOR[id]).join(' + ');
    const axes: PlateAxis[] = [
      // The route the tube follows, by its length in the paper (maze-score.ts): the same record as the stats and the medal text.
      { id: 'path', label: 'Route', note: 'its length in the paper / shortest', min: 0.95, max: 1.2, ticks: [0.95, 1, 1.05, 1.1, 1.15, 1.2], limit: { value: 1.05, label: 'limit 1.05x' }, ref: { value: 1, label: 'shortest' }, you: r ? r.ratio : Number.NaN },
      { id: 'dead', label: 'Dead ends', note: 'tube retracted since the food went in', min: 0, max: 1, ticks: [0, 0.25, 0.5, 0.75, 1], limit: { value: 0.9, label: 'pass 90%' }, ref: { value: 1, label: 'paper' }, you: mz?.retracted ?? Number.NaN, fmt: 'pct' },
      { id: 'hours', label: 'Hours', note: 'from the food to one tube', min: 0, max: 10, ticks: [0, 2, 4, 6, 8, 10], band: { lo: 4, hi: 8, label: 'gold 4 to 8' }, ref: { value: 8, label: 'paper about' }, you: mz?.hoursAfterFood ?? Number.NaN, fmt: 'x1' },
    ];
    return {
      plate: 2, title: 'The Maze: the shortest way through', subtitle: `Your run, ${hour}. Food blocks at the two exits after the maze filled.`,
      maps: [youMap('Your tube', nodes, { walls, blocks, route: mz?.tube ?? null }), { title: 'Shortest route (Nakagaki et al. 2000)', graph: route, nodes, walls, blocks, yours: false }],
      caption: `Your scored tube between the blocks, drawn bold, with any strands still left in the maze drawn thin (a), against the shortest of the four routes, ${shortest}, ${SHORTEST_PAPER_MM} mm in the paper (b).`,
      axes,
      stats: [
        { label: 'Route taken', value: routeText(r) },
        { label: 'Its length', value: r ? `${r.paperMm} mm` : 'n/a' },
        { label: 'Still open', value: mz ? `${mz.routes} ${mz.routes === 1 ? 'route' : 'routes'}` : 'n/a' },
      ],
      citation, finding, stamp, verdict: mazeVerdict(mz),
      footnote: 'Route lengths are the paper\'s corridor lengths. Your tube is traced from the agar at the end of the run.',
    };
  }

  if (level.id === 'level3') {
    const nodes = TOKYO.nodes.map((n) => ({ x: n.x, y: n.y, big: !!n.hub }));
    const r = level.refs ?? {};
    const axes: PlateAxis[] = [
      { id: 'tl', label: 'TL', note: 'length / MST (cost, lower is cheaper)', min: 1, max: 3, ticks: [1, 1.5, 2, 2.5, 3], band: { lo: 1.45, hi: 2.05, label: 'Physarum' }, ref: { value: r['paper.tl'] ?? 1.8, label: 'JR rail' }, you: n2(m['net.tl']) },
      { id: 'md', label: 'MD', note: 'trip length / MST (lower is faster)', min: 0.6, max: 1.1, ticks: [0.6, 0.7, 0.8, 0.9, 1, 1.1], band: { lo: 0.81, hi: 0.89, label: 'Physarum' }, ref: { value: r['paper.md'] ?? 0.85, label: 'JR rail' }, you: n2(m['net.md']) },
      { id: 'ft', label: 'FT', note: 'fault tolerance (higher is tougher)', min: 0.5, max: 1, ticks: [0.5, 0.6, 0.7, 0.8, 0.9, 1], band: { lo: 0.78, hi: 0.98, label: 'Physarum' }, ref: { value: r['paper.ft'] ?? 0.96, label: 'JR rail' }, you: n2(m['net.ft']) },
    ];
    const tl = n2(m['net.tl']); const ft = n2(m['net.ft']);
    return {
      plate: 3, title: 'Tokyo: the mold against the railway', subtitle: `Your run, ${hour}. Thirty-six oats at the towns, the sea and lakes lit.`,
      maps: [youMap('Your network', nodes, { mask: TOKYO.mask.polygons }), { title: 'Real rail (OpenStreetMap)', graph: TOKYO.rail.graph, nodes, mask: TOKYO.mask.polygons, yours: false }],
      caption: 'The mold network (a) and the real rail (b) on the same towns. Diamonds in Fig. 2 are the rail values the paper reports; shaded bands are the range its molds reached.',
      axes,
      stats: [
        { label: 'Alpha (FT / TL)', value: Number.isFinite(tl) && Number.isFinite(ft) && tl > 0 ? (ft / tl).toFixed(2) : 'n/a' },
        { label: 'Over water', value: pct(run.water) },
        { label: 'Towns linked', value: `${run.reached ?? 0} of 36` },
      ],
      citation, finding, stamp, footnote: `${footnote} The rail graph keeps private lines, so its own length runs above the paper's 1.8.`,
      verdict: `${run.reached ?? 0} of 36 towns linked${run.lightStrokes ? ` with ${run.lightStrokes} ${run.lightStrokes === 1 ? 'stroke' : 'strokes'} of your own light` : ''}; TL ${x2(tl)}, MD ${x2(n2(m['net.md']))}, FT ${x2(ft)}, against the rail's ${x2(r['paper.tl'] ?? 1.8)}, ${x2(r['paper.md'] ?? 0.85)} and ${x2(r['paper.ft'] ?? 0.96)}.`,
    };
  }

  if (LAB_LEVELS.has(level.id)) return labPlate(level, run, stamp, finding, citation, hour);

  // Level 4, Highways.
  const mp = map!;
  const nodes = mp.nodes.map((n) => ({ x: n.x, y: n.y, big: n.id === mp.capital }));
  const real = mp.roads.metrics;
  const b = mp.baselines;
  const tlMax = Math.max(3, Math.ceil(real.tl + 0.5));
  const axes: PlateAxis[] = [
    { id: 'f1', label: 'Match', note: 'overlap with the motorways (F1)', min: 0, max: 1, ticks: [0, 0.25, 0.5, 0.75, 1], limit: { value: 0.5, label: 'bronze 0.5' }, marks: [{ value: b.mst.f1, label: 'MST' }, { value: b.rng.f1, label: 'RNG' }, { value: b.gabriel.f1, label: 'Gabriel' }], you: run.similarity ?? Number.NaN },
    { id: 'tl', label: 'TL', note: 'length / MST (cost, lower is cheaper)', min: 1, max: tlMax, ticks: Array.from({ length: tlMax }, (_, i) => i + 1), ref: { value: real.tl, label: 'motorways' }, you: n2(m['net.tl']) },
    { id: 'ft', label: 'FT', note: 'fault tolerance (higher is tougher)', min: 0, max: 1, ticks: [0, 0.25, 0.5, 0.75, 1], ref: { value: real.ft, label: 'motorways' }, marks: [{ value: b.rng.ft, label: 'RNG' }, { value: b.gabriel.ft, label: 'Gabriel' }], you: n2(m['net.ft']) },
  ];
  const md = n2(m['net.md']);
  return {
    plate: 4, title: `Highways: ${mp.country}`, subtitle: `Your run, ${hour}. ${mp.nodes.length} urban areas as oats, the mold started in ${mp.nodes.find((n) => n.id === mp.capital)?.name ?? 'the capital'}.`,
    maps: [youMap('Your network', nodes, { mask: mp.mask.polygons }), { title: mp.roads.fallback ? 'Real motorways (Natural Earth)' : 'Real motorways (OpenStreetMap)', graph: mp.roads.graph, nodes, mask: mp.mask.polygons, yours: false }],
    caption: 'The mold network (a) and the motorway and trunk network (b) between the same urban areas. Fig. 2 ticks are three textbook graphs on the same cities.',
    axes,
    stats: [
      { label: 'Trip length MD', value: Number.isFinite(md) ? `${md.toFixed(2)} vs ${real.md.toFixed(2)}` : 'n/a' },
      { label: 'Cities linked', value: `${run.reached ?? 0} of ${mp.nodes.length}` },
      { label: 'On lit ground', value: pct(run.water) },
    ],
    citation: mp.countryPaper.citation, finding, stamp, footnote,
    verdict: `${run.reached ?? 0} of ${mp.nodes.length} cities linked${run.lightStrokes ? ` with ${run.lightStrokes} ${run.lightStrokes === 1 ? 'stroke' : 'strokes'} of your own light` : ''}, motorway match ${x2(run.similarity ?? Number.NaN)}; TL ${x2(n2(m['net.tl']))}, MD ${x2(md)}, FT ${x2(n2(m['net.ft']))}, against the roads' ${x2(real.tl)}, ${x2(real.md)} and ${x2(real.ft)}.`,
  };
}
