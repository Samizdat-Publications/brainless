// Spend gate. Pure functions: nothing here touches the network or the disk.
// Cash (USD) is capped per milestone; prepaid credits (Meshy, ElevenLabs) are tracked
// as credits and only need --yes.
import { DEFAULT_MAX_USD, MILESTONE_CEILINGS_USD } from './config.js';
import type { LedgerFile } from './ledger.js';
import type { Cost } from './prices.js';
import { round6 } from './prices.js';

export interface GateInput {
  ledger: LedgerFile;
  cost: Cost;
  /** Milestone label such as M2. When set and known, its ceiling applies to cumulative spend. */
  milestone?: string | undefined;
  /** Explicit cap from --max-usd. Overrides the milestone ceiling and the default. */
  maxUsd?: number | undefined;
  yes: boolean;
}

export interface GateDecision {
  allowed: boolean;
  capUsd: number;
  /** Cash already spent in this scope (the milestone, or 0 for a batch with no milestone). */
  spentUsd: number;
  batchUsd: number;
  afterUsd: number;
  reason: string;
}

/** The cash cap that applies: --max-usd, else the milestone ceiling, else the default. */
export function effectiveCapUsd(milestone: string | undefined, maxUsd: number | undefined): number {
  if (maxUsd !== undefined) return maxUsd;
  if (milestone !== undefined) {
    const c = MILESTONE_CEILINGS_USD[milestone];
    if (c !== undefined) return c;
  }
  return DEFAULT_MAX_USD;
}

/** Cash spent so far under a milestone (credit rows have usd 0). */
export function spentUsdFor(ledger: LedgerFile, milestone: string | undefined): number {
  if (milestone === undefined) return 0;
  let t = 0;
  for (const e of ledger.entries) if (e.milestone === milestone) t += e.usd;
  return round6(t);
}

export function evaluateGate(input: GateInput): GateDecision {
  const capUsd = effectiveCapUsd(input.milestone, input.maxUsd);
  const spentUsd = spentUsdFor(input.ledger, input.milestone);
  const batchUsd = round6(input.cost.usd);
  const afterUsd = round6(spentUsd + batchUsd);
  const base = { capUsd, spentUsd, batchUsd, afterUsd };
  if (afterUsd > capUsd + 1e-9) {
    return { ...base, allowed: false, reason: `stops: $${afterUsd.toFixed(2)} after this batch is above the $${capUsd} cap; raise --max-usd only with Stewart's say-so` };
  }
  if (!input.yes) {
    return { ...base, allowed: false, reason: `dry run: inside the $${capUsd} cap ($${afterUsd.toFixed(2)} after this batch); pass --yes to spend` };
  }
  return { ...base, allowed: true, reason: `inside the $${capUsd} cap ($${afterUsd.toFixed(2)} after this batch)` };
}
