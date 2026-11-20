import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { D1_ID } from '../../sim/physarum/detectors/d1';
import { D2_ID } from '../../sim/physarum/detectors/d2';
import { D3_BANDS, D3_ID } from '../../sim/physarum/detectors/d3';
import { HIGHWAY_COUNTRIES } from '../maps/index';
import { TOKYO } from '../tokyo';
import { LEVELS, levelById, validateLevel } from './index';

const ROOT = resolve(__dirname, '..', '..', '..');
const DASHES = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);

describe('campaign levels 1 to 4', () => {
  it('has four levels in order with unique ids', () => {
    expect(LEVELS.map((l) => l.number)).toEqual([1, 2, 3, 4]);
    expect(LEVELS.map((l) => l.title)).toEqual(['First Contact', 'The Maze', 'Tokyo', 'Highways']);
    expect(new Set(LEVELS.map((l) => l.id)).size).toBe(4);
    expect(levelById('level3')?.title).toBe('Tokyo');
  });

  it.each(LEVELS.map((l) => [l.id, l] as const))('%s validates against the level type', (_id, level) => {
    expect(validateLevel(level)).toEqual([]);
  });

  it('the validator catches broken levels', () => {
    const bad = JSON.parse(JSON.stringify(LEVELS[2])) as Record<string, unknown>;
    (bad.medals as Record<string, { all: unknown[] }>).gold!.all.push({ metric: 'net.nope', op: '<', value: 'paper.zz' });
    bad.tools = ['tweezers', 'flamethrower'];
    delete bad.card;
    const errs = validateLevel(bad);
    expect(errs.some((e) => e.includes('unknown metric'))).toBe(true);
    expect(errs.some((e) => e.includes('unknown ref'))).toBe(true);
    expect(errs.some((e) => e.includes('flamethrower'))).toBe(true);
    expect(errs).toContain('card missing');
    expect(validateLevel(null)).toEqual(['level is not an object']);
  });

  it('setups point at real scenarios and maps, and success uses the right detectors', () => {
    for (const l of LEVELS) {
      const scen = l.setup.kind === 'scenario' ? l.setup.scenario : l.setup.baseScenario;
      expect(existsSync(resolve(ROOT, scen)), scen).toBe(true);
    }
    expect(levelById('level1')!.success.detectors[0]!.id).toBe(D1_ID);
    expect(levelById('level2')!.setup).toMatchObject({ kind: 'scenario', scenario: 'qa/scenarios/d2-maze.json' });
    expect(levelById('level2')!.success.detectors[0]!.id).toBe(D2_ID);
    expect(levelById('level3')!.setup).toMatchObject({ kind: 'scenario', scenario: 'qa/scenarios/d3-tokyo.json' });
    expect(levelById('level3')!.success.detectors[0]!.id).toBe(D3_ID);
    const l4 = levelById('level4')!;
    expect(l4.setup.kind).toBe('highways');
    if (l4.setup.kind === 'highways') expect([...l4.setup.countries].sort()).toEqual([...HIGHWAY_COUNTRIES].sort());
    expect(l4.refsFromMap).toBe(true);
  });

  it('level 1 has five oats and starts from a sclerotium the pipette revives', () => {
    const l1 = levelById('level1')!;
    if (l1.setup.kind !== 'scenario') throw new Error('level 1 is a scenario level');
    const o = l1.setup.overrides as { food: unknown[]; foodNodes: unknown[]; inoculum: { startState: string } };
    expect(o.food).toHaveLength(5);
    expect(o.foodNodes).toHaveLength(5);
    expect(o.inoculum.startState).toBe('sclerotium');
    expect(l1.events.some((e) => e.action === 'pauseUntil' && e.tool === 'pipette')).toBe(true);
    expect(l1.unlocks).toEqual(expect.arrayContaining(['tweezers', 'pipette', 'lightBox']));
  });

  it('level 3 medals compare with the paper rail values and the text quotes the D3 bands', () => {
    const l3 = levelById('level3')!;
    expect(l3.refs).toEqual({ 'paper.tl': TOKYO.rail.paper.tl, 'paper.md': TOKYO.rail.paper.md, 'paper.ft': TOKYO.rail.paper.ft });
    expect(l3.medals.bronze.label).toBe('Matches JR');
    expect(l3.medals.silver.atLeast?.n).toBe(2);
    expect(l3.medals.gold.all).toHaveLength(4);
    for (const [lo, hi] of [D3_BANDS.tl, D3_BANDS.md, D3_BANDS.ft]) expect(l3.success.description).toContain(`${lo} to ${hi}`);
  });

  it('level 2 uses the 1.05x rule of D-016', () => {
    expect(levelById('level2')!.success.description).toContain('1.05');
  });

  it('cards cite their papers, use no em or en dashes, and have their VO lines and illustrations', () => {
    const vo = readFileSync(resolve(ROOT, 'docs', 'VO_SCRIPT.md'), 'utf8');
    for (const l of LEVELS) {
      expect(DASHES.test(JSON.stringify(l)), l.id).toBe(false);
      expect(l.card.citations.length).toBeGreaterThan(0);
      for (const id of Object.values(l.vo)) expect(vo, id).toContain(`[${id}]`);
      expect(existsSync(resolve(ROOT, l.card.illustration)), l.card.illustration).toBe(true);
    }
  });
});
