import { describe, expect, it } from 'vitest';
import { MAZE, type MazeRouteId, type Vec2, pathLengthMm } from './maze';

const PAPER: Record<MazeRouteId, number> = { alpha1: 41, alpha2: 33, beta1: 44, beta2: 45 };

function pointSegDist(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

function segSegDist(a: Vec2, b: Vec2, c: Vec2, d: Vec2): number {
  const o = (p: Vec2, q: Vec2, r: Vec2): number => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const o1 = o(a, b, c);
  const o2 = o(a, b, d);
  const o3 = o(c, d, a);
  const o4 = o(c, d, b);
  if (o1 * o2 < 0 && o3 * o4 < 0) return 0;
  return Math.min(pointSegDist(a, c, d), pointSegDist(b, c, d), pointSegDist(c, a, b), pointSegDist(d, a, b));
}

describe('maze-nakagaki2000', () => {
  const ids = Object.keys(PAPER) as MazeRouteId[];

  it('route lengths from the polylines match the stored lengths and the paper times the scale (2%)', () => {
    for (const id of ids) {
      const r = MAZE.routes[id];
      const len = pathLengthMm(r.path);
      expect(Math.abs(len - r.lengthMm) / r.lengthMm).toBeLessThan(0.02);
      expect(Math.abs(len - PAPER[id] * MAZE.scale) / (PAPER[id] * MAZE.scale)).toBeLessThan(0.02);
      expect(r.paperMm).toBe(PAPER[id]);
    }
  });

  it('keeps the paper ratios (2%)', () => {
    const L = (id: MazeRouteId): number => pathLengthMm(MAZE.routes[id].path);
    const ratio = (a: number, b: number): number => a / b;
    expect(Math.abs(ratio(L('alpha2'), L('alpha1')) / (33 / 41) - 1)).toBeLessThan(0.02);
    expect(Math.abs(ratio(L('beta1'), L('beta2')) / (44 / 45) - 1)).toBeLessThan(0.02);
    expect(Math.abs(ratio(L('alpha1'), L('beta1')) / (41 / 44) - 1)).toBeLessThan(0.02);
    // alpha2 is about 22% shorter than alpha1 (paper text)
    expect(1 - L('alpha2') / L('alpha1')).toBeGreaterThan(0.18);
    expect(1 - L('alpha2') / L('alpha1')).toBeLessThan(0.22);
  });

  it('optimal is alpha2 + beta1 and only the alpha2 routes pass D2 (1.05x)', () => {
    const L = (id: MazeRouteId): number => pathLengthMm(MAZE.routes[id].path);
    const opt = L('alpha2') + L('beta1');
    expect(MAZE.optimal.route).toEqual(['alpha2', 'beta1']);
    expect(Math.abs(MAZE.optimal.lengthMm - opt) / opt).toBeLessThan(0.02);
    expect((L('alpha2') + L('beta2')) / opt).toBeLessThan(1.05);
    expect((L('alpha1') + L('beta1')) / opt).toBeGreaterThan(1.05);
    expect((L('alpha1') + L('beta2')) / opt).toBeGreaterThan(1.05);
    // the free taut start-to-end path is the optimal one
    expect(Math.abs(MAZE.optimal.tautStartToEndMm - opt) / opt).toBeLessThan(0.01);
  });

  it('routes connect start, junction and end', () => {
    const near = (a: Vec2, b: Vec2): boolean => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-5;
    for (const id of ['alpha1', 'alpha2'] as const) {
      const p = MAZE.routes[id].path;
      expect(near(p[0]!, MAZE.start)).toBe(true);
      expect(near(p[p.length - 1]!, MAZE.junction)).toBe(true);
    }
    for (const id of ['beta1', 'beta2'] as const) {
      const p = MAZE.routes[id].path;
      expect(near(p[0]!, MAZE.junction)).toBe(true);
      expect(near(p[p.length - 1]!, MAZE.end)).toBe(true);
    }
  });

  it('walls never cross a route centreline (clearance more than the wall radius)', () => {
    for (const id of ids) {
      const p = MAZE.routes[id].path;
      for (const w of MAZE.walls) {
        const [x0, y0, x1, y1, r] = w.capsule;
        for (let i = 1; i < p.length; i++) {
          const d = segSegDist(p[i - 1]!, p[i]!, [x0, y0], [x1, y1]);
          expect(d, `${id} vs ${w.id}`).toBeGreaterThan(r);
        }
      }
    }
  });

  it('everything sits inside the dish and the painters are well formed', () => {
    const inDish = (p: Vec2): boolean => Math.hypot(p[0] - 0.5, p[1] - 0.5) < 0.47;
    for (const w of MAZE.walls) {
      expect(inDish([w.capsule[0], w.capsule[1]])).toBe(true);
      expect(inDish([w.capsule[2], w.capsule[3]])).toBe(true);
    }
    for (const b of MAZE.foodBlocks) for (const v of b.polygon) expect(inDish(v)).toBe(true);
    for (const id of ids) for (const v of MAZE.routes[id].path) expect(inDish(v)).toBe(true);
    for (const pt of MAZE.paint) {
      expect(pt.channel).toBe('barrier');
      if ('polygon' in pt.shape) expect(pt.shape.polygon.length).toBeLessThanOrEqual(32);
      else expect(pt.shape.capsule.length).toBe(5);
    }
    // the food blocks are 1 x 2 cm at the paper scale
    for (const b of MAZE.foodBlocks) {
      const w = Math.abs(b.rect[2] - b.rect[0]) * MAZE.mmPerUnit;
      const h = Math.abs(b.rect[3] - b.rect[1]) * MAZE.mmPerUnit;
      expect([Math.min(w, h), Math.max(w, h)].map((v) => Math.round((v / MAZE.scale) * 10) / 10)).toEqual([10, 20]);
    }
  });

  it('route centrelines stay off the plastic outside the frame', () => {
    for (const id of ids) {
      for (const v of MAZE.routes[id].path) {
        for (const poly of MAZE.plastic) {
          const xs = poly.map((q) => q[0]);
          const ys = poly.map((q) => q[1]);
          const inside = v[0] > Math.min(...xs) && v[0] < Math.max(...xs) && v[1] > Math.min(...ys) && v[1] < Math.max(...ys);
          expect(inside).toBe(false);
        }
      }
    }
  });
});
