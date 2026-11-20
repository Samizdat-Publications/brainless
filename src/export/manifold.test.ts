// export/manifold: the checker passes closed meshes and catches holes, flips and non-manifold edges.
import { describe, expect, it } from 'vitest';
import { checkManifold, formatManifoldReport } from './manifold';

/** Unit cube, 12 triangles wound counter-clockwise seen from outside. */
function cube(s = 1, ox = 0): { positions: number[]; indices: number[] } {
  const positions: number[] = [];
  for (let i = 0; i < 8; i++) positions.push(ox + (i & 1 ? s : 0), i & 2 ? s : 0, i & 4 ? s : 0);
  const indices = [
    0, 2, 1, 1, 2, 3, // z = 0, normal -z
    4, 5, 6, 5, 7, 6, // z = s, normal +z
    0, 1, 4, 1, 5, 4, // y = 0, normal -y
    2, 6, 3, 3, 6, 7, // y = s, normal +y
    0, 4, 2, 2, 4, 6, // x = 0, normal -x
    1, 3, 5, 3, 7, 5, // x = s, normal +x
  ];
  return { positions, indices };
}

/** Indexed mesh to an unindexed soup (as an STL file stores it). */
function soup(positions: number[], indices: number[]): Float32Array {
  const out = new Float32Array(indices.length * 3);
  indices.forEach((v, i) => { for (let d = 0; d < 3; d++) out[3 * i + d] = positions[3 * v + d]!; });
  return out;
}

describe('export/manifold', () => {
  it('passes a closed cube, indexed and as a soup, with the right volume and topology', () => {
    const { positions, indices } = cube(2);
    for (const r of [checkManifold(positions, indices), checkManifold(soup(positions, indices))]) {
      expect(r.ok, r.problems.join('; ')).toBe(true);
      expect(r.vertices).toBe(8);
      expect(r.edges).toBe(18);
      expect(r.euler).toBe(2);
      expect(r.genus).toBe(0);
      expect(r.components).toBe(1);
      expect(r.volume).toBeCloseTo(8, 9);
      expect(r.bbox.size).toEqual([2, 2, 2]);
    }
    expect(formatManifoldReport(checkManifold(positions, indices))).toMatch(/manifold: OK/);
  });

  it('welds vertices within the tolerance', () => {
    const { positions, indices } = cube();
    const s = soup(positions, indices);
    for (let i = 0; i < s.length; i++) s[i] = s[i]! + (i % 7 === 0 ? 2e-5 : 0);
    expect(checkManifold(s).ok).toBe(true);
  });

  it('catches a hole (one triangle removed)', () => {
    const { positions, indices } = cube();
    const r = checkManifold(positions, indices.slice(3));
    expect(r.ok).toBe(false);
    expect(r.openEdges).toBe(3);
    expect(formatManifoldReport(r)).toMatch(/open edge/);
  });

  it('catches a flipped triangle', () => {
    const { positions, indices } = cube();
    const flipped = indices.slice();
    [flipped[1], flipped[2]] = [flipped[2]!, flipped[1]!];
    const r = checkManifold(positions, flipped);
    expect(r.ok).toBe(false);
    expect(r.openEdges).toBe(0);
    expect(r.inconsistentEdges).toBe(3);
  });

  it('catches a non-manifold edge (three triangles on one edge)', () => {
    const { positions, indices } = cube();
    const p = positions.concat([0.5, -1, -1]);
    const r = checkManifold(p, indices.concat([0, 1, 8]));
    expect(r.ok).toBe(false);
    expect(r.nonManifoldEdges).toBe(1);
  });

  it('catches inward winding (negative volume) and degenerate triangles', () => {
    const { positions, indices } = cube();
    const inward: number[] = [];
    for (let t = 0; t < indices.length; t += 3) inward.push(indices[t]!, indices[t + 2]!, indices[t + 1]!);
    const r = checkManifold(positions, inward);
    expect(r.ok).toBe(false);
    expect(r.inconsistentEdges).toBe(0);
    expect(r.volume).toBeLessThan(0);

    const d = checkManifold(positions, indices.concat([0, 0, 1]));
    expect(d.ok).toBe(false);
    expect(d.degenerate).toBe(1);
  });

  it('counts separate shells', () => {
    const a = cube(1), b = cube(1, 3);
    const r = checkManifold(a.positions.concat(b.positions), a.indices.concat(b.indices.map((v) => v + 8)));
    expect(r.ok).toBe(true);
    expect(r.components).toBe(2);
    expect(r.euler).toBe(4);
  });

  it('fails an empty mesh', () => {
    expect(checkManifold(new Float32Array(0)).ok).toBe(false);
  });
});
