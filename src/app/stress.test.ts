import { describe, expect, it } from 'vitest';
import { AttackLog, clock, scoreReached } from './stress';

const s = (t: number, ft: number) => ({ t, ft, tl: 1, tubes: 10 });

describe('stress test attack log', () => {
  it('formats the lab clock', () => {
    expect(clock(12 * 3600 + 4 * 60 + 30)).toBe('12:04');
    expect(clock(26 * 3600)).toBe('26:00');
  });

  it('logs FT before, the low after, and the recovery', () => {
    const log = new AttackLog();
    log.add(s(43000, 0.9));
    log.add(s(43440, 0.86));
    log.attack('cut', 12 * 3600 + 4 * 60);
    expect(log.lines()[0]).toBe('Cut 12:04: FT 0.86, measuring');
    log.add(s(43500, 0.75));
    log.add(s(43560, 0.71));
    expect(log.lines()[0]).toBe('Cut 12:04: FT 0.86 to 0.71');
    log.add(s(43800, 0.8));
    log.add(s(12 * 3600 + 40 * 60, 0.84));
    expect(log.lines()[0]).toBe('Cut 12:04: FT 0.86 to 0.71, recovered to 0.84 by 12:40');
    // A later dip below the low resets the recovery.
    log.add(s(46000, 0.6));
    expect(log.lines()[0]).toBe('Cut 12:04: FT 0.86 to 0.60');
  });

  it('keeps one line per attack, newest first, and only the latest attack moves', () => {
    const log = new AttackLog();
    log.add(s(0, 0.5));
    log.attack('salt', 60);
    log.add(s(120, 0.4));
    log.attack('light', 3600);
    log.add(s(3700, 0.3));
    const lines = log.lines();
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe('Light 1:00: FT 0.40 to 0.30');
    expect(lines[1]).toBe('Salt 0:01: FT 0.50 to 0.40');
  });

  it('scores against the oats the network has linked', () => {
    // A triangle of three linked oats plus one unreached oat elsewhere.
    const g = {
      nodes: [{ x: 0, y: 0, food: 0 }, { x: 1, y: 0, food: 1 }, { x: 0.5, y: 0.8, food: 2 }, { x: 5, y: 5, food: 3 }],
      edges: [{ a: 0, b: 1, length: 1 }, { a: 1, b: 2, length: 0.94 }, { a: 2, b: 0, length: 0.94 }],
    };
    const s = scoreReached(g)!;
    expect(s.connected).toBe(true);
    expect(s.ft).toBe(1);
    expect(s.tl).toBeGreaterThan(1);
    expect(scoreReached({ nodes: [{ x: 0, y: 0, food: 0 }], edges: [] })).toBeNull();
  });

  it('says so when nothing was measured before the attack', () => {
    const log = new AttackLog();
    log.attack('cut', 10);
    expect(log.lines()[0]).toBe('Cut 0:00: no reading before it yet');
  });

  it('labels FT 0 as a network without loops', () => {
    const log = new AttackLog();
    log.add(s(0, 0));
    log.attack('cut', 10);
    log.add(s(20, 0));
    log.add(s(4000, 0.5));
    expect(log.lines()[0]).toBe('Cut 0:00: FT 0.00 (no loops) to 0.00 (no loops), recovered to 0.50 by 1:06');
  });
});
