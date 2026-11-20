// GPU colony table (M1_DESIGN section 7).
//
// 64 rows (slot index = row; row 0 = no colony, always zero), 16 f32 per row,
// grouped as four vec4f so WGSL can read it as array<array<vec4f, 4>, 64> or
// as a struct of 16 f32. Everything is stored as float, including state and
// strain (cast back with u32(x) in WGSL).
//
// Field order per row:
//   vec4 0:  0 massBudget   1 alive        2 h            3 oscPhase
//   vec4 1:  4 oscPeriod    5 cx           6 cy           7 state
//   vec4 2:  8 starveSeconds 9 dryness    10 intakeP     11 intakeC
//   vec4 3: 12 strain      13 cells       14 id          15 occupied (1 or 0)
//
// cx and cy are in label-grid units (cell centers); multiply by the label
// downsample factor (8 at N/8) for field cells. Colonies with slot 0 are not
// written. Ids are exact as floats up to 2^24.

import type { ColonyRecord } from './tracker';

export const COLONY_TABLE_ROWS = 64;
export const COLONY_TABLE_STRIDE = 16;
export const COLONY_TABLE_FLOATS = COLONY_TABLE_ROWS * COLONY_TABLE_STRIDE;

export const COLONY_FIELD = {
  massBudget: 0,
  alive: 1,
  h: 2,
  oscPhase: 3,
  oscPeriod: 4,
  cx: 5,
  cy: 6,
  state: 7,
  starveSeconds: 8,
  dryness: 9,
  intakeP: 10,
  intakeC: 11,
  strain: 12,
  cells: 13,
  id: 14,
  occupied: 15,
} as const;

export function packColonyTable(colonies: readonly ColonyRecord[], out?: Float32Array): Float32Array {
  const t = out ?? new Float32Array(COLONY_TABLE_FLOATS);
  if (t.length < COLONY_TABLE_FLOATS) throw new Error(`packColonyTable: output needs ${COLONY_TABLE_FLOATS} floats`);
  t.fill(0, 0, COLONY_TABLE_FLOATS);
  for (const c of colonies) {
    if (c.slot <= 0 || c.slot >= COLONY_TABLE_ROWS) continue;
    const o = c.slot * COLONY_TABLE_STRIDE;
    t[o + COLONY_FIELD.massBudget] = c.massBudget;
    t[o + COLONY_FIELD.alive] = c.alive;
    t[o + COLONY_FIELD.h] = c.h;
    t[o + COLONY_FIELD.oscPhase] = c.oscPhase;
    t[o + COLONY_FIELD.oscPeriod] = c.oscPeriod;
    t[o + COLONY_FIELD.cx] = c.cx;
    t[o + COLONY_FIELD.cy] = c.cy;
    t[o + COLONY_FIELD.state] = c.state;
    t[o + COLONY_FIELD.starveSeconds] = c.starveSeconds;
    t[o + COLONY_FIELD.dryness] = c.dryness;
    t[o + COLONY_FIELD.intakeP] = c.intakeP;
    t[o + COLONY_FIELD.intakeC] = c.intakeC;
    t[o + COLONY_FIELD.strain] = c.strain;
    t[o + COLONY_FIELD.cells] = c.cells;
    t[o + COLONY_FIELD.id] = c.id;
    t[o + COLONY_FIELD.occupied] = 1;
  }
  return t;
}
