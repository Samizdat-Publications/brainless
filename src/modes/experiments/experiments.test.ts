import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { LEVELS } from '../../data/levels/index.ts';
import { awardMedal, reactionFor, ruleHolds } from './medals.ts';
import { loadProgress, recordRun, saveProgress } from './progress.ts';
import { parseVoScript, spokenSeconds } from './vo.ts';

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
