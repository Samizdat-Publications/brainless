import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { D1_ID } from '../../sim/physarum/detectors/d1';
import { D2_ID } from '../../sim/physarum/detectors/d2';
import { D3_BANDS, D3_ID } from '../../sim/physarum/detectors/d3';
import { HIGHWAY_COUNTRIES } from '../maps/index';
import { TOKYO } from '../tokyo';
import { LEVELS, levelById, validateLevel } from './index';
import { LAB_KINDS, LAB_LEVEL, labDetectorParams, labScenarioParams } from './lab-params';

const ROOT = resolve(__dirname, '..', '..', '..');
const DASHES = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);

describe('campaign levels 1 to 9', () => {
  it('has nine levels in order with unique ids', () => {
    expect(LEVELS.map((l) => l.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(LEVELS.map((l) => l.title)).toEqual(['First Contact', 'The Maze', 'Tokyo', 'Highways', 'Memory Without a Brain', 'The Balanced Diet', 'Learning to Ignore', 'It Saw That Coming', 'Haste Makes Waste']);
    expect(new Set(LEVELS.map((l) => l.id)).size).toBe(9);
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
      expect(l.pending, l.id).toBeUndefined();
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

  it('levels 5 to 9 are playable, use the D4 to D8 detectors, and unlock the DESIGN section 5 equipment', () => {
    const want: [string, string, string[]][] = [
      ['level5', 'physarum.d4', ['slimeView']],
      ['level6', 'physarum.d5', ['foodTablets']],
      ['level7', 'physarum.d6', ['scalpel', 'fuse']],
      ['level8', 'physarum.d7', ['environmentController']],
      ['level9', 'physarum.d8', ['strainSelector']],
    ];
    for (const [id, det, unlocks] of want) {
      const l = levelById(id)!;
      expect(l.pending, id).toBeUndefined();
      expect(l.setup.kind).toBe('scenario');
      expect(l.success.detectors.map((d) => d.id)).toEqual([det]);
      expect(l.success.detectors.every((d) => d.pending === undefined)).toBe(true);
      expect(l.unlocks).toEqual(expect.arrayContaining(unlocks));
      // Every number on the card says whether it is approximate, and approximate ones say "about".
      for (const n of l.card.numbers) if (n.approximate) expect(n.value, `${id} ${n.label}`).toMatch(/about/);
      for (const c of l.card.citations) expect(c.doi, `${id} doi`).toMatch(/^10\./);
    }
    expect(levelById('level9')!.unlocks).not.toContain('nextLevel');
    // The level 5 scenario is written by the behavior work; once it exists it must be the U-trap.
    const d4 = resolve(ROOT, 'qa/scenarios/d4-memory.json');
    if (existsSync(d4)) expect(readFileSync(d4, 'utf8')).toContain('d4-memory');
  });

  it('cards for 5 to 9 quote the headline numbers of the papers', () => {
    expect(levelById('level5')!.card.finding).toMatch(/23 of 24.*96%.*8 of 24.*33%/s);
    expect(levelById('level6')!.success.description).toContain('2 to 1');
    expect(levelById('level7')!.card.setup).toMatch(/quinine at 4 mM.*caffeine at 1 mM/s);
    expect(levelById('level8')!.card.numbers.find((n) => n.label.startsWith('Pulses'))?.value).toBe('3');
    expect(levelById('level9')!.card.finding).toMatch(/79%.*54%/s);
  });

  it('a detector marked pending needs a pending level', () => {
    const bad = JSON.parse(JSON.stringify(levelById('level5'))) as Record<string, unknown>;
    (bad.success as { detectors: Record<string, unknown>[] }).detectors[0]!.pending = true;
    expect(validateLevel(bad).some((e) => e.includes('pending'))).toBe(true);
    bad.pending = true;
    expect(validateLevel(bad)).toEqual([]);
    bad.pending = 'yes';
    expect(validateLevel(bad)).toContain('pending must be a boolean');
  });

  it('lab levels map their detector params onto the scenario keys the detectors read', () => {
    expect(labDetectorParams('memory', { minRatio: 2 })).toEqual({ d4MinRatio: 2 });
    expect(labDetectorParams('diet', { targetPC: 2, tolerance: 0.5 })).toEqual({ d5Target: 2, d5Tol: 0.5 });
    expect(labDetectorParams('ignore', { minDays: 3, fusedTolerance: 0.25 })).toEqual({ d6MinDays: 3, d6FusedTol: 0.25 });
    expect(labDetectorParams('anticipate', { pulses: 3, window: 0.2 })).toEqual({ d7Window: 0.2 });
    expect(labDetectorParams('haste', { difficulty: 'hard', maxTimeRatio: 0.9, requireAccuracy: false })).toEqual({ maxTimeRatio: 0.9, requireAccuracy: false });
    for (const k of LAB_KINDS) {
      const p = labScenarioParams(k);
      const det = LAB_LEVEL[k].success.detectors[0]!.params ?? {};
      for (const [key, v] of Object.entries(labDetectorParams(k, det))) expect(p[key], `${k} ${key}`).toBe(v);
      expect(typeof p.labTicks).toBe('number');
      expect(p.labUpdateEvery).toBe(4);
    }
    // Level 8: the environment controller starts the pulse train; the one-shot recall pulse stays scheduled.
    const ev = labScenarioParams('anticipate').events as { tick: number; action: string }[];
    expect(ev.filter((e) => e.action === 'pulses').map((e) => e.tick)).toEqual([16200]);
    expect(labScenarioParams('ignore').d6FusedTol).toBe(0.25);
  });
});
