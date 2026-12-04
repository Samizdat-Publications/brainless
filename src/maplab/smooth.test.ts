import { describe, expect, it } from 'vitest';
import { chaikin, simplify, smoothGraph, smoothPath } from './smooth.ts';

const G = 1 / 320;
/** A diagonal road snapped to the grid: a staircase of cell steps. */
const stairs = (n: number): [number, number][] => {
  const out: [number, number][] = [[0, 0]];
  for (let i = 1; i <= n; i++) { out.push([i * G, (i - 1) * G]); out.push([i * G, i * G]); }
  return out;
};

describe('display smoothing of snapped roads', () => {
  it('drops the grid steps of a snapped diagonal', () => {
    const s = simplify(stairs(40), 0.8 * G);
    expect(s.length).toBeLessThanOrEqual(3);
    expect(s[0]).toEqual([0, 0]);
    expect(s[s.length - 1]).toEqual([40 * G, 40 * G]);
  });

  it('keeps real bends and the endpoints', () => {
    const bend: [number, number][] = [[0, 0], [0.1, 0], [0.1, 0.1]];
    expect(simplify(bend, 0.8 * G)).toEqual(bend);
    const c = chaikin(bend, 2);
    expect(c[0]).toEqual([0, 0]);
    expect(c[c.length - 1]).toEqual([0.1, 0.1]);
    expect(c.length).toBeGreaterThan(3);
  });

  it('smooths no step left: every turn of a smoothed staircase is gentle', () => {
    const p = smoothPath(stairs(40), 0.8 * G);
    for (let i = 1; i + 1 < p.length; i++) {
      const a = Math.atan2(p[i]![1] - p[i - 1]![1], p[i]![0] - p[i - 1]![0]);
      const b = Math.atan2(p[i + 1]![1] - p[i]![1], p[i + 1]![0] - p[i]![0]);
      expect(Math.abs(a - b)).toBeLessThan(Math.PI / 4);
    }
  });

  it('leaves nodes, lengths and topology alone', () => {
    const g = { nodes: [{ x: 0, y: 0, food: 0 }, { x: 40 * G, y: 40 * G, food: 1 }], edges: [{ a: 0, b: 1, length: 0.25, path: stairs(40) }] };
    const s = smoothGraph(g);
    expect(s.nodes).toBe(g.nodes);
    expect(s.edges[0]!.length).toBe(0.25);
    expect(s.edges[0]!.path!.length).toBeLessThan(g.edges[0]!.path.length);
  });
});
