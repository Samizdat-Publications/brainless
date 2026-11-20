import { describe, expect, it } from 'vitest';
import { labelComponents } from './label';
import { ColonyState, ColonyTracker, mostActiveState, type ColonyRecord } from './tracker';
import { COLONY_FIELD, COLONY_TABLE_FLOATS, COLONY_TABLE_STRIDE, packColonyTable } from './table';
import { grid } from './test-helpers';

function step(t: ColonyTracker, rows: string[], alivePerSlot?: ArrayLike<number>) {
  const g = grid(rows);
  const l = labelComponents(g.occ, g.w, g.h, 0.5, { connectivity: 4 });
  return t.update(l.labels, l.components, alivePerSlot ? { alivePerSlot } : {});
}

function bySlot(cols: ColonyRecord[], values: Record<number, number>): Float32Array {
  const a = new Float32Array(64);
  for (const c of cols) {
    const v = values[c.id];
    if (v !== undefined) a[c.slot] = v;
  }
  return a;
}

const WHOLE = [
  '....................',
  '..################..',
  '..################..',
  '..################..',
  '..################..',
  '....................',
];
// Cut at columns 7 and 8: left piece 5 columns (20 cells), right 9 columns (36 cells).
const CUT = [
  '....................',
  '..#####..#########..',
  '..#####..#########..',
  '..#####..#########..',
  '..#####..#########..',
  '....................',
];

describe('ColonyTracker', () => {
  it('steady state keeps ids, slots and state with no events', () => {
    const t = new ColonyTracker();
    const r1 = step(t, WHOLE);
    expect(r1.events).toEqual([{ type: 'new', id: 1 }]);
    const c = t.get(1) as ColonyRecord;
    expect(c.slot).toBe(1);
    c.h = 0.4;
    const r2 = step(t, WHOLE);
    expect(r2.events).toEqual([]);
    expect(r2.colonies.map((x) => x.id)).toEqual([1]);
    expect(t.get(1)?.h).toBe(0.4);
    expect(t.get(1)?.slot).toBe(1);
    // A blob that drifts by one cell still overlaps and keeps its id.
    const shifted = WHOLE.map((r) => '.' + r.slice(0, -1));
    const r3 = step(t, shifted);
    expect(r3.events).toEqual([]);
    expect(r3.colonies[0]?.id).toBe(1);
    expect(r3.slotGrid[1 * 20 + 3]).toBe(1);
    expect(r3.slotGrid[0]).toBe(0);
  });

  it('a cut gives two ids, the largest piece keeps the id, mass is conserved', () => {
    const t = new ColonyTracker();
    step(t, WHOLE);
    const c = t.get(1) as ColonyRecord;
    Object.assign(c, { massBudget: 1000, intakeP: 56, intakeC: 28, h: 0.3, oscPhase: 1.25, state: ColonyState.DRYING, strain: 2 });
    const r = step(t, CUT);
    expect(r.colonies.map((x) => x.id)).toEqual([1, 2]);
    expect(r.events).toEqual([{ type: 'split', parent: 1, children: [2, 1] }]);
    const right = t.get(1) as ColonyRecord;
    const left = t.get(2) as ColonyRecord;
    expect(right.cells).toBe(36);
    expect(left.cells).toBe(20);
    expect(right.massBudget + left.massBudget).toBeCloseTo(1000, 9);
    expect(right.massBudget).toBeCloseTo((1000 * 36) / 56, 9);
    expect(right.intakeP + left.intakeP).toBeCloseTo(56, 9);
    expect(left.intakeC).toBeCloseTo((28 * 20) / 56, 9);
    for (const p of [left, right]) {
      expect(p.h).toBe(0.3);
      expect(p.oscPhase).toBe(1.25);
      expect(p.state).toBe(ColonyState.DRYING);
      expect(p.strain).toBe(2);
    }
    expect(right.slot).toBe(1);
    expect(left.slot).toBe(2);
    expect(r.slotGrid[1 * 20 + 3]).toBe(2);
    expect(r.slotGrid[1 * 20 + 12]).toBe(1);
  });

  it('regrowth after a cut merges back to one id with h the mass-weighted blend (D11)', () => {
    const t = new ColonyTracker();
    step(t, WHOLE);
    (t.get(1) as ColonyRecord).massBudget = 1000;
    const r = step(t, CUT);
    const right = t.get(1) as ColonyRecord;
    const left = t.get(2) as ColonyRecord;
    right.h = 0.8;
    left.h = 0.2;
    // GPU alive counts per slot, as of the table uploaded after the split.
    const alive = bySlot(r.colonies, { 1: 700, 2: 300 });
    const r2 = step(t, WHOLE, alive);
    expect(r2.colonies.map((x) => x.id)).toEqual([1]);
    expect(r2.events).toEqual([{ type: 'merge', parents: [1, 2], child: 1 }]);
    const m = t.get(1) as ColonyRecord;
    const expected = (700 * 0.8 + 300 * 0.2) / (700 + 300);
    expect(Math.abs(m.h - expected)).toBeLessThan(1e-6);
    expect(m.massBudget).toBeCloseTo(1000, 9);
    expect(m.alive).toBeCloseTo(1000, 9);
    expect(m.slot).toBe(1);
  });

  it('merge weights fall back to cells when no alive counts are given', () => {
    const t = new ColonyTracker();
    step(t, WHOLE);
    step(t, CUT);
    (t.get(1) as ColonyRecord).h = 0.8;
    (t.get(2) as ColonyRecord).h = 0.2;
    step(t, WHOLE);
    const expected = (36 * 0.8 + 20 * 0.2) / 56;
    expect(Math.abs((t.get(1) as ColonyRecord).h - expected)).toBeLessThan(1e-6);
  });

  it('blends oscPhase as a circular mean across the 0 / 2pi wrap', () => {
    const t = new ColonyTracker();
    step(t, WHOLE);
    step(t, CUT);
    (t.get(1) as ColonyRecord).oscPhase = 2 * Math.PI - 0.1;
    (t.get(2) as ColonyRecord).oscPhase = 0.1;
    // Equal weights: the circular mean is 0, a linear mean would be pi.
    const r = step(t, WHOLE, bySlot(t.colonies, { 1: 500, 2: 500 }));
    const p = r.colonies[0]?.oscPhase as number;
    expect(p).toBeGreaterThanOrEqual(0);
    expect(p).toBeLessThan(2 * Math.PI);
    expect(Math.min(p, 2 * Math.PI - p)).toBeLessThan(1e-9);

    // Unequal weights: 3 parts at 0.3 and 1 part at -0.3 (as 2pi - 0.3).
    const rc = step(t, CUT);
    const [l2, r2c] = [...rc.colonies].sort((x, y) => x.cells - y.cells) as [ColonyRecord, ColonyRecord];
    r2c.oscPhase = 2 * Math.PI - 0.3;
    l2.oscPhase = 0.3;
    const r2 = step(t, WHOLE, bySlot(rc.colonies, { [r2c.id]: 100, [l2.id]: 300 }));
    const want = Math.atan2(3 * Math.sin(0.3) - Math.sin(0.3), 3 * Math.cos(0.3) + Math.cos(0.3));
    expect(r2.colonies[0]?.oscPhase).toBeCloseTo(want, 12);
  });

  it('three-way merge: one id, extensive sums, most active state, blended fields', () => {
    const three = [
      '.................',
      '.###...####..###.',
      '.###...####..###.',
      '.................',
      '.................',
    ];
    const joined = [
      '.................',
      '.###...####..###.',
      '.###...####..###.',
      '.###############.',
      '.................',
    ];
    const t = new ColonyTracker();
    const r = step(t, three);
    expect(r.colonies.map((c) => c.cells)).toEqual([6, 8, 6]);
    const [a, b, c] = r.colonies as [ColonyRecord, ColonyRecord, ColonyRecord];
    Object.assign(a, { state: ColonyState.SCLEROTIUM, massBudget: 10, intakeP: 1, dryness: 0.9, oscPeriod: 60 });
    Object.assign(b, { state: ColonyState.DRYING, massBudget: 20, intakeP: 2, dryness: 0.5, oscPeriod: 120 });
    Object.assign(c, { state: ColonyState.REVIVING, massBudget: 30, intakeP: 3, dryness: 0.1, oscPeriod: 90 });
    const r2 = step(t, joined);
    expect(r2.colonies.length).toBe(1);
    const m = r2.colonies[0] as ColonyRecord;
    expect(m.id).toBe(b.id); // most cells survives
    expect(r2.events).toEqual([{ type: 'merge', parents: [1, 2, 3], child: 2 }]);
    expect(m.state).toBe(ColonyState.REVIVING);
    expect(m.massBudget).toBeCloseTo(60, 9);
    expect(m.intakeP).toBeCloseTo(6, 9);
    expect(m.dryness).toBeCloseTo((6 * 0.9 + 8 * 0.5 + 6 * 0.1) / 20, 9);
    expect(m.oscPeriod).toBeCloseTo((6 * 60 + 8 * 120 + 6 * 90) / 20, 9);
  });

  it('mostActiveState ranks ACTIVE > REVIVING > DRYING > SCLEROTIUM', () => {
    const { ACTIVE, REVIVING, DRYING, SCLEROTIUM } = ColonyState;
    expect(mostActiveState([SCLEROTIUM, DRYING])).toBe(DRYING);
    expect(mostActiveState([DRYING, REVIVING, SCLEROTIUM])).toBe(REVIVING);
    expect(mostActiveState([REVIVING, ACTIVE])).toBe(ACTIVE);
  });

  it('a lost colony frees its slot one update later, then the slot is reused', () => {
    const t = new ColonyTracker();
    const r1 = step(t, ['##..##', '##..##', '......', '......']);
    expect(r1.colonies.map((c) => [c.id, c.slot])).toEqual([[1, 1], [2, 2]]);
    // B vanishes and C appears in the same update: C must not take B's slot yet.
    const r2 = step(t, ['##....', '##....', '......', '....##']);
    expect(r2.events).toEqual([{ type: 'new', id: 3 }, { type: 'lost', id: 2 }]);
    expect(t.get(3)?.slot).toBe(3);
    // Next update a new colony D gets the freed slot 2.
    const r3 = step(t, ['##....', '##....', '.....#', '#...##']);
    expect(r3.events).toEqual([{ type: 'new', id: 4 }]);
    expect(t.get(4)?.slot).toBe(2);
    expect(t.get(1)?.slot).toBe(1);
    expect(t.get(3)?.slot).toBe(3);
  });

  it('more than 63 colonies: the smallest extras get slot 0 and are counted', () => {
    // 70 blobs on a 3-cell lattice: 63 of 2 cells, 7 of 1 cell.
    const W = 30;
    const H = 21;
    const rows: string[][] = Array.from({ length: H }, () => Array<string>(W).fill('.'));
    let k = 0;
    for (let y = 0; y < H; y += 3) {
      for (let x = 0; x < W; x += 3) {
        const row = rows[y] as string[];
        row[x] = '#';
        if (k >= 7) row[x + 1] = '#';
        k++;
      }
    }
    const t = new ColonyTracker();
    const r = step(t, rows.map((r) => r.join('')));
    expect(r.colonies.length).toBe(70);
    expect(r.slotOverflow).toBe(7);
    const unslotted = r.colonies.filter((c) => c.slot === 0);
    expect(unslotted.length).toBe(7);
    for (const c of unslotted) expect(c.cells).toBe(1);
    const slots = new Set(r.colonies.filter((c) => c.slot > 0).map((c) => c.slot));
    expect(slots.size).toBe(63);
    expect(Math.max(...slots)).toBe(63);
  });
});

describe('packColonyTable', () => {
  it('writes 64 rows of 16 floats, row = slot, documented field order', () => {
    const t = new ColonyTracker();
    step(t, ['##..##', '##..##']);
    const a = t.get(1) as ColonyRecord;
    Object.assign(a, { massBudget: 500, alive: 400, h: 0.25, oscPhase: 1.5, oscPeriod: 110, state: ColonyState.REVIVING, starveSeconds: 30, dryness: 0.4, intakeP: 7, intakeC: 8, strain: 3 });
    const extra: ColonyRecord = { ...a, id: 99, slot: 0 };
    const table = packColonyTable([...t.colonies, extra]);
    expect(table.length).toBe(COLONY_TABLE_FLOATS);
    expect(COLONY_TABLE_FLOATS).toBe(64 * 16);
    for (let i = 0; i < COLONY_TABLE_STRIDE; i++) expect(table[i]).toBe(0);
    const o = a.slot * COLONY_TABLE_STRIDE;
    expect(Array.from(table.subarray(o, o + 16))).toEqual([
      500, 400, 0.25, 1.5,
      110, a.cx, a.cy, ColonyState.REVIVING,
      30, Math.fround(0.4), 7, 8,
      3, 4, 1, 1,
    ]);
    const b = t.get(2) as ColonyRecord;
    expect(table[b.slot * COLONY_TABLE_STRIDE + COLONY_FIELD.id]).toBe(2);
    expect(table[b.slot * COLONY_TABLE_STRIDE + COLONY_FIELD.occupied]).toBe(1);
    // The slot-0 colony is not written anywhere and unused rows stay empty.
    expect(table[3 * COLONY_TABLE_STRIDE + COLONY_FIELD.occupied]).toBe(0);
    expect(Array.from(table).includes(99)).toBe(false);
  });
});
