import { describe, expect, it } from 'vitest';
import { judgeLab, labPanels, labStatus, laneTile } from './labs';
import { awardMedal } from './medals';
import { levelById } from '../../data/levels/index';
import type { FoodRow, PhysarumMeta } from '../../sim/physarum/detectors/meta';
import type { Graph } from '../../analysis/graph';

const groups = [{ name: 'fresh', lanes: [0, 2] }, { name: 'coated', lanes: [1, 3] }];
const food: FoodRow[] = [0, 1, 2, 3].map((lane) => {
  const t = laneTile(lane, 2);
  return { id: lane + 1, x: t.x + 0.5 * t.s, y: t.y + 0.25 * t.s, remaining: 1, lane, firstBite: lane === 0 || lane === 2 ? 9000 : -1 };
});
const meta: PhysarumMeta = { step: 24000, simSeconds: 0, aliveTotal: 0, colonies: [], food, history: [], merges: [], setH: [], lanes: { side: 2, groups, intake: [] }, secondsPerStep: 2 };

describe('lab levels', () => {
  it('lane tiles are laid out row by row', () => {
    expect(laneTile(0, 2)).toEqual({ x: 0, y: 0, s: 0.5 });
    expect(laneTile(3, 2)).toEqual({ x: 0.5, y: 0.5, s: 0.5 });
  });

  it('level 5 judges D4 and fills the memory metrics for the medals', () => {
    const j = judgeLab('memory', meta, { d4MinRatio: 2 });
    expect(j.pass).toBe(true);
    expect(j.metrics['memory.escapeFresh']).toBe(1);
    expect(j.metrics['memory.escapeCoated']).toBe(0);
    expect(j.lab.lanes).toEqual([0, 1]);
    expect(j.lab.values.freshHours).toBeCloseTo(5, 9);
    expect(awardMedal(levelById('level5')!, j.metrics, {})).toBe('gold');
  });

  it('crops the whole-field network to each lane in its own units', () => {
    const g: Graph = { nodes: [{ x: 0.1, y: 0.1, food: -1 }, { x: 0.4, y: 0.4, food: -1 }, { x: 0.9, y: 0.9, food: -1 }], edges: [{ a: 0, b: 1, length: 0.4 }, { a: 1, b: 2, length: 0.7 }] };
    const [a, b] = labPanels([0, 3], meta, g);
    expect(a!.graph!.edges).toHaveLength(1);
    expect(a!.graph!.nodes[1]).toMatchObject({ x: 0.8, y: 0.8 });
    expect(a!.nodes[0]).toEqual({ x: 0.5, y: 0.25 });
    expect(b!.graph!.edges).toHaveLength(0);
  });

  it('narrates escapes from the sim logs', () => {
    const sim = { stepIndex: 9000, food: food.map((f) => ({ lane: f.lane ?? 0, firstBite: f.firstBite ?? -1 })), laneIntake: [], laneSessions: [], pulseLog: [], choices: [], params: [{ secondsPerStep: 2 }] };
    expect(labStatus('memory', sim, groups, {}, 9000).line).toContain('2 of 2 on fresh agar, 0 of 2');
  });
});
