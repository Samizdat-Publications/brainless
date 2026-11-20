import { describe, expect, it } from 'vitest';
import { detectD1, measureD1 } from './d1';

const W = 64;
function blank(): Float32Array { return new Float32Array(W * W); }
function line(g: Float32Array, x0: number, y0: number, x1: number, y1: number, v = 1): void {
  const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
  for (let k = 0; k <= n; k++) {
    const x = Math.round(x0 + ((x1 - x0) * k) / n); const y = Math.round(y0 + ((y1 - y0) * k) / n);
    g[y * W + x] = v;
  }
}
const nodes: [number, number][] = [[0.25, 0.25], [0.75, 0.25], [0.5, 0.75]];
const opts = { threshold: 0.5, snapRadius: 0.05 };
const input = (g: Float32Array) => ({ tick: 100, seed: 1, data: g.buffer as ArrayBuffer, params: { foodNodes: nodes, d1Threshold: 0.5, d1SnapRadius: 0.05 } });

describe('D1 network formed', () => {
  it('passes when tubes join every food node', () => {
    const g = blank();
    line(g, 16, 16, 48, 16); line(g, 48, 16, 32, 48);
    const m = measureD1(g, nodes, opts);
    expect(m.connected).toBe(3);
    expect(detectD1(input(g)).passed).toBe(true);
  });

  it('fails when one node is on a separate piece', () => {
    const g = blank();
    line(g, 16, 16, 48, 16);
    line(g, 30, 40, 34, 50);
    const r = detectD1(input(g));
    expect(r.passed).toBe(false);
    expect(r.value).toBe(2);
  });

  it('diagonal steps connect (8-connectivity) and subthreshold cells do not', () => {
    const g = blank();
    line(g, 16, 16, 48, 16);
    line(g, 48, 16, 32, 48);
    g[(16 * W) + 30] = 0.4; // break the top tube with a subthreshold cell
    expect(measureD1(g, nodes, opts).connected).toBe(1);
  });

  it('snaps a node to a tube passing within the radius', () => {
    const g = blank();
    // Tubes run 2 cells below each node.
    line(g, 16, 18, 48, 18); line(g, 48, 18, 32, 50);
    expect(measureD1(g, nodes, opts).connected).toBe(3);
    expect(measureD1(g, nodes, { threshold: 0.5, snapRadius: 0.01 }).connected).toBe(0);
  });

  it('reports a bad config instead of passing', () => {
    expect(detectD1({ tick: 0, seed: 1, data: blank().buffer as ArrayBuffer, params: {} }).passed).toBe(false);
  });
});
