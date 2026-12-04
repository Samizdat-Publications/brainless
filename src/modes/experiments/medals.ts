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

/**
 * Which PI reaction fits the result (VO_SCRIPT ids end in MATCHED, BEAT or MISSED). The recorded lines make
 * claims ("right on the paper's eight-hour schedule", "a cleaner split than the paper"), so BEAT is chosen
 * only when the run's own numbers back every claim in that level's line (BEAT_HOLDS). Without a level id
 * the medal alone decides: bronze matched, silver or gold beat.
 */
export function reactionFor(medal: MedalTier | null, levelId?: string, m: RunMetrics = {}): 'matched' | 'beat' | 'missed' {
  if (medal === null) return 'missed';
  const holds = levelId ? BEAT_HOLDS[levelId] : undefined;
  if (!holds) return medal === 'bronze' ? 'matched' : 'beat';
  return holds(medal, m) ? 'beat' : 'matched';
}

const numOf = (v: number | boolean | undefined): number => (typeof v === 'number' ? v : Number.NaN);
const atLeastTier = (medal: MedalTier, t: MedalTier): boolean => RANK[medal] >= RANK[t];

/** Per level: the run backs every claim of the BEAT line (docs/VO_SCRIPT.md). */
const BEAT_HOLDS: Record<string, (medal: MedalTier, m: RunMetrics) => boolean> = {
  // "Fast, and lean too": gold is joined early with TL at most 1.6.
  level1: (medal) => medal === 'gold',
  // "A single tube, dead ends gone, and right on the paper's eight-hour schedule": gold asks for one tube,
  // 95% of the dead ends gone and the single tube 4 to 12 hours after the food (the paper: about 8).
  level2: (medal) => medal === 'gold',
  // "Cheaper, or faster, or tougher than the actual rail network": silver beats it on two of three.
  level3: (medal) => atLeastTier(medal, 'silver'),
  // "Cheaper and better connected than the real roads on at least two counts".
  level4: (medal) => atLeastTier(medal, 'silver'),
  // "Nearly every fresh-agar mold escaped ... a cleaner split than the paper" (96% against 33%, 2.9 times).
  level5: (medal, m) => medal === 'gold' && numOf(m['memory.escapeFresh']) >= 0.9 && numOf(m['memory.escapeFresh']) >= 2.9 * numOf(m['memory.escapeCoated']),
  // "Right on two to one, and it mixed that from foods that were each wrong on their own": gold, no 2:1 food.
  level6: (medal) => medal === 'gold',
  // "Half the hesitation gone, and the naive mold crossed like a veteran": silver halves the delay.
  level7: (medal) => atLeastTier(medal, 'silver'),
  // "One pulse later brought the rhythm back": gold is the one-shot recall.
  level8: (medal) => medal === 'gold',
  // "Faster under stress, and wrong more often for it": gold has the accuracy cost.
  level9: (medal) => medal === 'gold',
};

const RANK: Record<MedalTier, number> = { bronze: 1, silver: 2, gold: 3 };
/** The better of two medals. */
export function bestMedal(a: MedalTier | null, b: MedalTier | null): MedalTier | null {
  if (!a) return b;
  if (!b) return a;
  return RANK[a] >= RANK[b] ? a : b;
}
