import { describe, expect, it } from 'vitest';
import { mstPairs } from '../../analysis/proximity.ts';
import { TOWNS, TOWN_MST, compare, hasEdge, largestLinked, mergeBests, parseBests, playerGraph, reachedTowns, scorePlayer, trackLength, verdict, type Edge } from './score.ts';

const mst: Edge[] = mstPairs(TOWNS).map(([a, b]) => [a, b] as const);

describe('beat the mold scoring', () => {
  it('scores the town MST as TL 1, MD 1, FT 0, connected', () => {
    const s = scorePlayer(mst);
    expect(s.connected).toBe(true);
    expect(s.tl).toBeCloseTo(1, 6);
    expect(s.md).toBeCloseTo(1, 6);
    expect(s.ft).toBe(0);
    expect(trackLength(mst)).toBeCloseTo(TOWN_MST, 9);
    expect(largestLinked(mst)).toBe(36);
  });

  it('a loop raises cost and fault tolerance', () => {
    const extra: Edge[] = [...mst, [0, 35], [2, 30]];
    const s = scorePlayer(extra);
    expect(s.tl).toBeGreaterThan(1);
    expect(s.ft).toBeGreaterThan(0);
    expect(s.md).toBeLessThanOrEqual(1 + 1e-9);
  });

  it('counts linked towns and the mold reach', () => {
    expect(largestLinked([])).toBe(0);
    expect(largestLinked([[0, 1], [1, 2], [5, 6]])).toBe(3);
    expect(reachedTowns(playerGraph([[0, 1], [1, 2], [5, 6]]))).toBe(3);
    expect(hasEdge([[3, 4]], 4, 3)).toBe(true);
  });

  it('compares with ties and writes the verdict', () => {
    const you = { tl: 1.4, md: 0.9, ft: 0.5, alpha: 0, connected: true };
    const mold = { tl: 1.6, md: 0.902, ft: 0.7, alpha: 0, connected: true };
    const c = compare(you, mold);
    expect(c.wins).toEqual(['tl']);
    expect(c.ties).toEqual(['md']);
    expect(c.losses).toEqual(['ft']);
    expect(verdict(c)).toBe('You beat the mold on 1 of 3');
    expect(verdict(compare({ ...you, md: 0.8, ft: 0.9 }, mold))).toBe('You beat the mold on all 3');
    expect(verdict(compare({ tl: 2, md: 1, ft: 0.1, alpha: 0, connected: true }, mold))).toBe('The mold wins on all 3');
  });

  it('keeps personal bests per metric', () => {
    const a = mergeBests({ runs: 0 }, { tl: 1.5, md: 0.9, ft: 0.4, alpha: 0, connected: true }, 1);
    expect(a.improved.sort()).toEqual(['ft', 'md', 'tl', 'wins']);
    const b = mergeBests(a.next, { tl: 1.3, md: 0.95, ft: 0.4, alpha: 0, connected: true }, 1);
    expect(b.improved).toEqual(['tl']);
    expect(b.next).toMatchObject({ tl: 1.3, md: 0.9, ft: 0.4, wins: 1, runs: 2 });
    expect(parseBests(JSON.stringify(b.next))).toEqual(b.next);
    expect(parseBests('not json')).toEqual({ runs: 0 });
  });
});
