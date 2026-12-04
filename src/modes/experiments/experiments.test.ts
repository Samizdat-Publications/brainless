import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { LEVELS } from '../../data/levels/index.ts';
import { awardMedal, reactionFor, ruleHolds } from './medals.ts';
import { loadProgress, recordRun, saveProgress } from './progress.ts';
import { parseVoScript, spokenSeconds } from './vo.ts';
import { classifyRoute, routeLabel } from './maze-score.ts';
import { buildPlate, type RunRecord } from './plates.ts';
import { MAZE } from '../../data/maze.ts';
import { fmtV, planPlate } from '../../ui/results/plate.tsx';

const L = (id: string) => LEVELS.find((l) => l.id === id)!;

describe('medals', () => {
  it('level 3: pass alone is bronze, beating rail on 2 of 3 is silver, all 3 gold', () => {
    const l = L('level3');
    const refs = l.refs ?? {};
    expect(awardMedal(l, { pass: false, 'net.tl': 1.5, 'net.md': 0.8, 'net.ft': 0.97 }, refs)).toBeNull();
    expect(awardMedal(l, { pass: true, 'net.tl': 1.9, 'net.md': 0.88, 'net.ft': 0.9 }, refs)).toBe('bronze');
    expect(awardMedal(l, { pass: true, 'net.tl': 1.7, 'net.md': 0.84, 'net.ft': 0.9 }, refs)).toBe('silver');
    expect(awardMedal(l, { pass: true, 'net.tl': 1.7, 'net.md': 0.84, 'net.ft': 0.97 }, refs)).toBe('gold');
  });

  it('level 4 reads real.* refs from the map', () => {
    const l = L('level4');
    const refs = { 'real.tl': 2.6, 'real.md': 0.86, 'real.ft': 0.94 };
    const m = { pass: true, 'net.connected': true, 'similarity.f1': 0.6, 'net.tl': 1.6, 'net.md': 0.9, 'net.ft': 0.8 };
    expect(awardMedal(l, m, refs)).toBe('bronze');
    expect(awardMedal(l, { ...m, 'net.md': 0.8 }, refs)).toBe('silver');
    expect(awardMedal(l, { ...m, 'similarity.f1': 0.4 }, refs)).toBeNull();
  });

  it('missing metrics never hold', () => {
    expect(ruleHolds(L('level1').medals.gold, { pass: true }, {})).toBe(false);
    expect(reactionFor(null)).toBe('missed');
    expect(reactionFor('bronze')).toBe('matched');
    expect(reactionFor('gold')).toBe('beat');
  });
});

describe('one source of truth (E3)', () => {
  it('the PI only says "beat it" when the run backs every claim of that line', () => {
    // Level 2 gold now needs the paper's timeline; a one-hour collapse is silver and gets the matched line.
    const l2 = L('level2');
    const fast = { pass: true, 'maze.pathRatio': 0.96, 'maze.deadEndRetracted': 0.98, 'maze.routes': 1, 'maze.hoursAfterFood': 1 };
    expect(awardMedal(l2, fast, {})).toBe('silver');
    expect(reactionFor('silver', 'level2', fast)).toBe('matched');
    const paper = { ...fast, 'maze.hoursAfterFood': 7.5 };
    expect(awardMedal(l2, paper, {})).toBe('gold');
    expect(reactionFor('gold', 'level2', paper)).toBe('beat');
    // Level 5: gold at 90% against 40% is close to the paper, not "a cleaner split than the paper".
    expect(reactionFor('gold', 'level5', { 'memory.escapeFresh': 0.9, 'memory.escapeCoated': 0.4 })).toBe('matched');
    expect(reactionFor('gold', 'level5', { 'memory.escapeFresh': 1, 'memory.escapeCoated': 0.1 })).toBe('beat');
    // Level 9: silver has no accuracy cost, so not "wrong more often for it".
    expect(reactionFor('silver', 'level9', {})).toBe('matched');
    expect(reactionFor('silver', 'level3', {})).toBe('beat');
  });

  it('the maze plate reports the route in the paper\'s lengths, never below the shortest', () => {
    const tube = [MAZE.leads.in.path, MAZE.routes.alpha2.path, MAZE.routes.beta1.path, MAZE.leads.out.path].flat() as [number, number][];
    const r = classifyRoute(tube, 2);
    expect(r).toMatchObject({ alpha: 'alpha2', beta: 'beta1', paperMm: 77, shortestMm: 77 });
    expect(r.ratio).toBe(1);
    const long = classifyRoute([MAZE.routes.alpha1.path, MAZE.routes.beta2.path].flat() as [number, number][], 2);
    expect(long).toMatchObject({ alpha: 'alpha1', beta: 'beta2', paperMm: 86 });
    expect(routeLabel(r)).toBe('α₂ + β₁');
    const rec: RunRecord = { levelId: 'level2', simHours: 12, pass: true, metrics: {}, graph: null, medal: 'silver', maze: { pathMm: 102, optimalMm: 107, ratio: 0.95, retracted: 0.976, hoursAfterFood: 1, routes: 1, peakMm: 130, route: r, tube } };
    const plate = buildPlate(L('level2'), rec);
    expect(plate.axes.find((a) => a.id === 'path')!.you).toBe(1);
    expect(plate.stats.map((s) => s.value)).toEqual(['α₂ + β₁', '77 mm', '1 route']);
    // The sentence beside the plate prints the dead ends exactly as Fig. 2 rounds them.
    expect(plate.verdict).toContain(`${fmtV(0.976, 'pct')} of the dead-end tube`);
    expect(plate.footnote).not.toMatch(/harness|detector/i);
    expect(planPlate(plate).overlaps).toEqual([]);
  });
});

describe('progress', () => {
  it('keeps the best medal and survives broken storage', () => {
    const mem = new Map<string, string>();
    const s = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); } };
    let p = loadProgress(s);
    p = recordRun(p, 'level3', 'silver', ['lightProjector']);
    p = recordRun(p, 'level3', 'bronze', []);
    saveProgress(p, s);
    const q = loadProgress(s);
    expect(q.levels.level3).toMatchObject({ medal: 'silver', runs: 2 });
    expect(q.unlocks).toContain('lightProjector');
    const broken = { getItem: (): string | null => { throw new Error('blocked'); }, setItem: (): void => { throw new Error('blocked'); } };
    expect(loadProgress(broken).levels).toEqual({});
    expect(() => saveProgress(q, broken)).not.toThrow();
  });
});

describe('VO script', () => {
  it('has a brief and three reactions for every level, without stage directions', () => {
    const vo = parseVoScript(readFileSync('docs/VO_SCRIPT.md', 'utf8'));
    for (const l of LEVELS) {
      for (const k of ['brief', 'matched', 'beat', 'missed'] as const) {
        const line = vo.get(l.vo[k]);
        expect(line, l.vo[k]).toBeDefined();
        expect(line!.text).not.toMatch(/\(click\)/);
        expect(line!.text.length).toBeGreaterThan(40);
      }
    }
    expect(spokenSeconds(vo.get('L1-BRIEF')!.text)).toBeGreaterThan(30);
  });
});
