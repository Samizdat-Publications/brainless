// Builds the results plate (src/ui/results/plate.tsx) for a finished level run. Pure: the run record
// comes from the level runner (runner.ts), the references from the level, map and paper data.
import type { Graph } from '../../analysis/graph.ts';
import { mstGraph } from '../../analysis/proximity.ts';
import type { LevelDef } from '../../data/levels/index.ts';
import type { HighwayMap } from '../../data/maps/index.ts';
import { MAZE } from '../../data/maze.ts';
import { TOKYO } from '../../data/tokyo.ts';
import type { PlateAxis, PlateData, PlateMap, Vec2 } from '../../ui/results/plate.tsx';
import type { MedalTier, RunMetrics } from './medals.ts';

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
  /** Level 2. */
  maze?: { pathMm: number; optimalMm: number; ratio: number; retracted: number; hoursAfterFood: number; routes: number; peakMm: number };
  /** Levels 3 and 4: towns on the network, fraction of its length over water or lit ground. */
  reached?: number;
  water?: number;
  similarity?: number;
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

const footnote = 'Your network is the tube network extracted from the gel you see, scored by the same detector the QA harness runs.';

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
      maps: [youMap('Your network', nodes), { title: 'Minimum spanning tree (cheapest link)', graph: mstGraph(nodes), nodes, yours: false }],
      caption: 'The revived plasmodium (a) against the shortest set of straight links that joins the same five oats (b). Real molds keep a few loops: a little longer than the tree, much harder to cut.',
      axes,
      stats: [
        { label: 'Oats reached', value: `${run.oatsReached ?? 0} of 5` },
        { label: 'All joined at', value: run.joinedHour !== undefined ? `hour ${run.joinedHour.toFixed(1)}` : 'not yet' },
        { label: 'Tubes', value: String(run.graph?.edges.length ?? 0) },
      ],
      citation, finding, stamp, footnote,
    };
  }

  if (level.id === 'level2') {
    const mz = run.maze;
    const walls = MAZE.walls.map((w) => w.capsule);
    const blocks = MAZE.foodBlocks.map((b) => b.rect);
    const nodes = MAZE.foodNodes.map(([x, y]) => ({ x, y }));
    const route = lines([MAZE.leads.in.path, ...MAZE.optimal.route.map((r) => MAZE.routes[r].path), MAZE.leads.out.path]);
    const axes: PlateAxis[] = [
      { id: 'path', label: 'Path', note: 'tube length / shortest route', min: 0.9, max: 1.5, ticks: [0.9, 1, 1.1, 1.2, 1.3, 1.4, 1.5], limit: { value: 1.05, label: 'limit 1.05x' }, ref: { value: 1, label: 'paper' }, you: mz?.ratio ?? Number.NaN },
      { id: 'dead', label: 'Dead ends', note: 'tube retracted since the food went in', min: 0, max: 1, ticks: [0, 0.25, 0.5, 0.75, 1], limit: { value: 0.9, label: 'pass 90%' }, ref: { value: 1, label: 'paper' }, you: mz?.retracted ?? Number.NaN, fmt: 'pct' },
      { id: 'hours', label: 'Hours', note: 'from food to one tube', min: 0, max: 12, ticks: [0, 2, 4, 6, 8, 10, 12], ref: { value: 8, label: 'paper about' }, you: mz?.hoursAfterFood ?? Number.NaN, fmt: 'x1' },
    ];
    return {
      plate: 2, title: 'The Maze: the shortest way through', subtitle: `Your run, ${hour}. Food blocks at the two exits after the maze filled.`,
      maps: [youMap('Your tube', nodes, { walls, blocks }), { title: 'Shortest route (Nakagaki et al. 2000)', graph: route, nodes, walls, blocks, yours: false }],
      caption: 'The tube left in the maze (a) against the shortest of the four routes (b). The paper saw the dead ends empty by about 4 hours and one thick tube by about 8.',
      axes,
      stats: [
        { label: 'Tube length', value: mz && Number.isFinite(mz.pathMm) ? `${mz.pathMm.toFixed(0)} mm` : 'no tube' },
        { label: 'Shortest route', value: `${MAZE.optimal.blockToBlockMm.toFixed(0)} mm` },
        { label: 'Routes left', value: mz ? String(mz.routes) : 'n/a' },
      ],
      citation, finding, stamp, footnote,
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
    };
  }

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
  };
}
