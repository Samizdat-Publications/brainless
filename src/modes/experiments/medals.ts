// Medal rules (src/data/levels/types.ts MedalRule) evaluated against a run's metrics. Pure.
import type { Comparison, LevelDef, MedalRule, MetricId, RefId } from '../../data/levels/index.ts';

export type MedalTier = 'gold' | 'silver' | 'bronze';
export const TIERS: readonly MedalTier[] = ['gold', 'silver', 'bronze'];

/** What a run measured, by metric id (missing metrics fail every comparison that names them). */
export type RunMetrics = Partial<Record<MetricId, number | boolean>>;
export type Refs = Partial<Record<RefId, number>>;

function compare(c: Comparison, m: RunMetrics, refs: Refs): boolean {
  const a = m[c.metric];
  if (a === undefined) return false;
  const b = typeof c.value === 'string' ? refs[c.value] : c.value;
  if (b === undefined) return false;
  if (typeof a === 'boolean' || typeof b === 'boolean') return c.op === '==' ? a === b : false;
  if (!Number.isFinite(a)) return false;
  switch (c.op) {
    case '<': return a < b;
    case '<=': return a <= b;
    case '>': return a > b;
    case '>=': return a >= b;
    case '==': return Math.abs(a - b) < 1e-9;
  }
}

/** True when every `all` comparison holds and at least n of `atLeast.of`. */
export function ruleHolds(rule: MedalRule, m: RunMetrics, refs: Refs): boolean {
  if (!rule.all.every((c) => compare(c, m, refs))) return false;
  if (rule.atLeast && rule.atLeast.of.filter((c) => compare(c, m, refs)).length < rule.atLeast.n) return false;
  return true;
}

/** How many comparisons of a rule's "at least n of" hold (for "beats it on 2 of 3"). */
export function atLeastCount(rule: MedalRule, m: RunMetrics, refs: Refs): number {
  return rule.atLeast ? rule.atLeast.of.filter((c) => compare(c, m, refs)).length : 0;
}

/** Best medal the run earned, or null. */
export function awardMedal(level: Pick<LevelDef, 'medals'>, m: RunMetrics, refs: Refs): MedalTier | null {
  for (const t of TIERS) if (ruleHolds(level.medals[t], m, refs)) return t;
  return null;
}

/** Which PI reaction fits the result (VO_SCRIPT ids end in MATCHED, BEAT or MISSED). */
export function reactionFor(medal: MedalTier | null): 'matched' | 'beat' | 'missed' {
  return medal === null ? 'missed' : medal === 'bronze' ? 'matched' : 'beat';
}

const RANK: Record<MedalTier, number> = { bronze: 1, silver: 2, gold: 3 };
/** The better of two medals. */
export function bestMedal(a: MedalTier | null, b: MedalTier | null): MedalTier | null {
  if (!a) return b;
  if (!b) return a;
  return RANK[a] >= RANK[b] ? a : b;
}
