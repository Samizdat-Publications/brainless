// Dish setups for the look build and the qa:shots list. Positions in dish units (0..1).
// The maze and tokyo presets run the harness scenarios qa/scenarios/d2-maze.json and d3-tokyo.json
// (same dish, events and consolidation, via src/sim/physarum/run.ts) for the look build and shots S4, S5.
import type { FieldPainter } from '../core/fields/ops.ts';
import D2_MAZE from '../../qa/scenarios/d2-maze.json';
import D3_TOKYO from '../../qa/scenarios/d3-tokyo.json';
import D1_NETWORK from '../../qa/scenarios/d1-network.json';
import LEVEL1 from '../data/levels/level1.json';
import LEVEL4 from '../data/levels/level4.json';
import type { Graph } from '../analysis/graph.ts';
import type { MeasureKind } from '../sim/physarum/consolidate-protocol.ts';
import { labScenarioParams } from '../data/levels/lab-params.ts';
import { BLOB_SCENARIO } from '../data/blob.ts';
import { smoothGraph } from '../maplab/smooth.ts';
import { FREE_PLAY_OVERRIDES } from '../data/freeplay.ts';
import { HIGHWAY_COUNTRIES, highwayMaskPainters, loadHighwayMap, type HighwayCountryId, type HighwayMap, type Vec2 } from '../data/maps/index.ts';

export type LevelId = 'maze' | 'tokyo' | 'highways';

export interface Preset {
  /** Field size in cells when there is no scenario (default 2048; the URL's size= overrides it). */
  fieldSize?: number;
  capacity?: number;
  humidity?: number;
  spf?: number;
  warm?: number;
  params?: Record<string, number>;
  inoculum: { x: number; y: number; radius: number; agents: number }[];
  food: { x: number; y: number; r: number; P: number; C: number; hidden?: boolean }[];
  paint?: FieldPainter[];
  /** Level props and overlays the look build adds (maze walls, light mask, rail overlay, results panel). */
  level?: LevelId;
  /** Harness scenario params (qa/scenarios/*.json `params`): when set, the dish is built from them and inoculum, food, paint, params and capacity are ignored. */
  scenario?: Record<string, unknown>;
  /** Food drawn by the level props, not as oats (the maze's agar blocks). */
  hideFood?: boolean;
  /** Live detector-style score on every consolidation ('d3' Tokyo, 'd2' maze, 'highways' level 4). */
  measure?: MeasureKind;
  /** Light-mask polygons for the level props (highways: everything outside the mainland). */
  maskPolygons?: Vec2[][];
  /** The real network drawn by the 'rail' overlay when the level is not Tokyo (highways: motorways). */
  realGraph?: Graph;
  /** Map Lab: geography drawn on the agar (outline crisp, coasts and lake shores faint). */
  geoLines?: { outline: Graph; shores: Graph };
  /** Named places for the city labels (dish units). */
  places?: { name: string; x: number; y: number }[];
  /** Render-only scale on drawn oat radii (the sim keeps the scenario's food radius). Default 1. */
  oatScale?: number;
}

const oat = (x: number, y: number, r = 0.012, amt = 90) => ({ x, y, r, P: (amt * 2) / 3, C: amt / 3 });

/**
 * A level preset runs a harness scenario's dish exactly (src/sim/physarum/run.ts builds both): its
 * layout, inoculum, food timing, params, steps per sim hour and consolidation. The look only adds the
 * level props, overlays and the results panel.
 */
const scenarioPreset = (level: LevelId, cfg: { params: Record<string, unknown> }, spf: number, extra: Partial<Preset> = {}): Preset => ({
  warm: 0, level, spf, inoculum: [], food: [], scenario: cfg.params, ...extra,
});

export const PRESETS = {
  /** Mid-growth: inoculum at the left, oats spread to the right, so a broad front advances. */
  growth: {
    warm: 0,
    // 1024, the detector scenarios' field (D1): at 2048 one step cost about 1.8 ms on the RTX laptop and
    // the Sandbox topped out near 6x to 14x (M8 release fix). A quarter of the cells and agents per step
    // lets it run 30x and more while the network keeps the D1 organism's own scale.
    fieldSize: 1024,
    // The culture behind the menus and the Sandbox: the free-play calibration (src/data/freeplay.ts).
    params: { ...FREE_PLAY_OVERRIDES },
    inoculum: [{ x: 0.3, y: 0.52, radius: 0.035, agents: 6000 }],
    food: [oat(0.22, 0.4), oat(0.5, 0.3), oat(0.62, 0.6), oat(0.78, 0.42), oat(0.45, 0.75), oat(0.75, 0.75, 0.014)],
  },
  /** A network linking oats arranged like towns (light-box showcase, S3). */
  cities: {
    warm: 0,
    inoculum: [{ x: 0.5, y: 0.5, radius: 0.035, agents: 6000 }],
    food: [
      oat(0.5, 0.5, 0.016), oat(0.36, 0.42), oat(0.62, 0.38), oat(0.66, 0.6), oat(0.42, 0.66), oat(0.26, 0.55),
      oat(0.3, 0.3), oat(0.5, 0.22), oat(0.74, 0.28), oat(0.8, 0.5), oat(0.72, 0.76), oat(0.52, 0.8), oat(0.28, 0.74), oat(0.18, 0.42),
    ],
  },
  /** Nakagaki 2000 maze: qa/scenarios/d2-maze.json (fill 2000 steps, food blocks, 8 h of consolidation). */
  maze: scenarioPreset('maze', D2_MAZE, 4, { hideFood: true, measure: 'd2' }),
  /** Tero 2010 Tokyo: qa/scenarios/d3-tokyo.json (spread, then consolidation; network read at 26 h). */
  // Oats drawn at 0.4x the solver's food radius: about real oat size on the 170 mm arena (the earlier
  // visual preset's size); the sim's 0.009 radius is a snap and feeding radius, not the flake.
  tokyo: scenarioPreset('tokyo', D3_TOKYO, 4, { measure: 'd3', oatScale: 0.4 }),
  /**
   * Level 1, First Contact: the D1 scenario's dish with level1.json's overrides (drier agar, five oats
   * around the inoculum). The level flow turns the inoculum into a sclerotium before the run starts.
   */
  'first-contact': {
    warm: 0, spf: 4, inoculum: [], food: [], oatScale: 1,
    scenario: { ...D1_NETWORK.params, ...(LEVEL1.setup.overrides as Record<string, unknown>) },
  },
  /**
   * Levels 5 to 9 (lab levels): the D4 to D8 scenarios' multi-lane dishes exactly, with the level's
   * detector params mapped on and the player-triggered events left out (src/data/levels/lab-params.ts).
   */
  /** The Blob (M7, D-022): one persistent dish, the D1 dish with three oats on dry agar (src/data/blob.ts). */
  blob: { warm: 0, spf: 4, inoculum: [], food: [], oatScale: 1, scenario: BLOB_SCENARIO },
  memory: { warm: 0, spf: 4, inoculum: [], food: [], scenario: labScenarioParams('memory') },
  diet: { warm: 0, spf: 4, inoculum: [], food: [], scenario: labScenarioParams('diet') },
  ignore: { warm: 0, spf: 4, inoculum: [], food: [], scenario: labScenarioParams('ignore') },
  anticipate: { warm: 0, spf: 4, inoculum: [], food: [], scenario: labScenarioParams('anticipate') },
  haste: { warm: 0, spf: 4, inoculum: [], food: [], scenario: labScenarioParams('haste') },
} satisfies Record<string, Preset>;

/** Level 4 sim settings (level4.json setup.params) over the Tokyo scenario's (its base scenario). */
const HW = LEVEL4.setup.params as unknown as { oatRadius: number; capitalRadius: number; inoculum: { radius: number; agents: number }; light: number; consolidate: Record<string, unknown> };

export const isHighwayCountry = (c: string | null): c is HighwayCountryId => !!c && (HIGHWAY_COUNTRIES as readonly string[]).includes(c);

/**
 * Level 4, Highways, for one country: the Tokyo scenario's sim settings (scale, light response,
 * consolidation schedule) on the country's map: the urban areas become oats (the capital bigger and
 * the inoculum), everything outside the mainland is light. The map object rides along in the scenario
 * params for the live physarum.highways measurement in the consolidation worker.
 */
export async function highwaysPreset(country: string | null): Promise<Preset> {
  const id: HighwayCountryId = isHighwayCountry(country) ? country : 'uk';
  return presetFromMap(await loadHighwayMap(id));
}

/**
 * Any HighwayMap (a Level 4 country or a Map Lab region) as a dish: the Tokyo scenario's sim settings
 * with the map's urban areas as oats, its light mask painted, and the map riding along for scoring.
 */
export function presetFromMap(map: HighwayMap): Preset {
  return {
    warm: 0, spf: 4, inoculum: [], food: [], level: 'highways', scenario: mapScenarioParams(map), measure: 'highways', oatScale: 0.4,
    // Drawn smooth: the scoring graph is snapped to a 1/320 grid and would draw as stair steps (M8 M1).
    maskPolygons: map.mask.polygons, realGraph: smoothGraph(map.roads.graph),
    ...(map.geo ? { geoLines: { outline: linesGraph(map.geo.outline), shores: linesGraph(map.geo.shores) } } : {}),
    places: map.nodes.map((n) => ({ name: n.name, x: n.x, y: n.y })),
  };
}

/** Polylines as a drawable graph (one edge per polyline). */
function linesGraph(lines: readonly Vec2[][]): Graph {
  const g: Graph = { nodes: [], edges: [] };
  for (const l of lines) {
    if (l.length < 2) continue;
    const a = g.nodes.length;
    g.nodes.push({ x: l[0]![0], y: l[0]![1], food: -1 }, { x: l[l.length - 1]![0], y: l[l.length - 1]![1], food: -1 });
    g.edges.push({ a, b: a + 1, length: 0, path: l.map(([x, y]) => [x, y] as [number, number]) });
  }
  return g;
}

/** Harness scenario params for a map (Level 4 and Map Lab dishes, and D12). */
export function mapScenarioParams(map: HighwayMap): Record<string, unknown> {
  const { layout: _layout, ...base } = D3_TOKYO.params as Record<string, unknown>;
  const cap = map.nodes.find((n) => n.id === map.capital) ?? map.nodes[0]!;
  const tokyoCons = base.consolidate as Record<string, unknown>;
  const food = map.nodes.map((n) => {
    const hub = n.id === map.capital;
    return { x: n.x, y: n.y, radius: hub ? HW.capitalRadius : HW.oatRadius, P: hub ? 180 : 60, C: hub ? 90 : 30, weight: 1 };
  });
  return {
    ...base,
    inoculum: { x: cap.x, y: cap.y, radius: HW.inoculum.radius, agents: HW.inoculum.agents },
    food,
    paint: highwayMaskPainters(map).map((p) => ({ ...p, value: HW.light })),
    consolidate: { ...tokyoCons, ...HW.consolidate },
    foodNodes: map.foodNodes,
    highwayMap: map,
  };
}
