import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildRegionMap, clipWindow, type WorldData } from '../../maplab/region.ts';
import { VIEW, placeLabels, regionBeatMap, tokyoBeatMap } from './context.ts';
import { scorePlayer } from './score.ts';
import { mstPairs } from '../../analysis/proximity.ts';

const dir = resolve(__dirname, '../../data/world');
const J = (n: string) => JSON.parse(readFileSync(resolve(dir, n), 'utf8'));
const world: WorldData = { cities: J('cities.json'), land: J('land.json'), lakes: J('lakes.json'), roads: J('roads.json'), clips: J('clips.json'), elev: new Uint8Array(readFileSync(resolve(dir, 'elev.bin'))) };

describe('beat the mold on any map', () => {
  it('Tokyo keeps its dish-unit frame, hand-placed labels and the paper rail values', () => {
    const t = tokyoBeatMap();
    expect(t.towns.length).toBe(36);
    expect(t.tp[0]).toEqual([t.towns[0]!.x * 1000, t.towns[0]!.y * 1000]);
    expect(t.ref.name).toBe('Rail');
    expect(t.outline).toBe('');
  });

  it('a Map Lab region fills the frame with its towns, outline and real roads', () => {
    const map = buildRegionMap({ id: 'ohio', name: 'Ohio', ...clipWindow(world, 'ohio'), clip: 'ohio', nodes: 16 }, world);
    const bm = regionBeatMap(map, 'ohio');
    expect(bm.towns.length).toBe(map.nodes.length);
    expect(bm.key).toBe('ohio');
    expect(bm.token).toBe('ohio');
    expect(bm.outline.length).toBeGreaterThan(100);
    expect(bm.ref.name).toBe('Roads');
    for (const [x, y] of bm.tp) {
      expect(x).toBeGreaterThanOrEqual(VIEW.x); expect(x).toBeLessThanOrEqual(VIEW.x + VIEW.w);
      expect(y).toBeGreaterThanOrEqual(VIEW.y); expect(y).toBeLessThanOrEqual(VIEW.y + VIEW.h);
    }
    // The town MST drawn as track scores TL 1, MD 1 on the region's own towns.
    const s = scorePlayer(mstPairs(bm.towns).map(([a, b]) => [a, b] as const), bm.towns);
    expect(s.connected).toBe(true);
    expect(s.tl).toBeCloseTo(1, 6);
  });

  it('places labels off each other when towns crowd', () => {
    const tp: [number, number][] = [[500, 500], [530, 500], [500, 515]];
    const sides = placeLabels(['Columbus', 'Westerville', 'Grove City'], tp, 0);
    expect(new Set(sides).size).toBeGreaterThan(1);
  });
});
