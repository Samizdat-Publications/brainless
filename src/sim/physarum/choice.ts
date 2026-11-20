// Food choice under light stress (level 9, D8; Latty and Beekman 2011, Proc R Soc B). Pure helpers used by
// PhysarumSim (sim.ts updateChoices). Each food in a lane accumulates evidence, its lead in intake rate (bites times
// quality, as a share of the lane's agent-steps) over the best rival food, integrated over sim hours (a drift-diffusion style accumulator, floored at
// 0); the lane commits to the first food whose evidence reaches a threshold, and light lowers the threshold (a shorter
// commitment time under stress: the speed-accuracy trade-off read as a lower decision threshold). See
// docs/M1_DESIGN.md Changes and docs/SCIENCE_NOTES.md (Level 9).

/** A lane's commitment to one food. */
export interface LaneChoice {
  lane: number;
  /** Food id (PhysarumSim.food[].id). */
  food: number;
  /** Step of the update that saw the commitment. */
  step: number;
  /** Quality of the chosen food and the best quality in the lane. */
  quality: number;
  bestQuality: number;
  /** True when the chosen food has the best quality in its lane. */
  best: boolean;
  /** Intake share of the food over the update that committed (bites times quality over lane agent-steps), its evidence and the threshold it crossed. */
  share: number;
  evidence: number;
  threshold: number;
  /** Mean light under the lane's agents at commitment (0..1). */
  light: number;
}

/** Commitment threshold: commitEvidence lowered by light, commitEvidence / (1 + lightCommit * light). */
export function commitThreshold(commitEvidence: number, lightCommit: number, light: number): number {
  return commitEvidence / (1 + Math.max(0, lightCommit) * Math.max(0, light));
}

/**
 * Evidence update (drift-diffusion): each food gains (its share - the largest other share) * dtH plus perception noise
 * noise * presence * sqrt(dtH) * gauss, floored at 0. `shares` are the foods' intake rates (bites times quality) as
 * shares of the lane's agent-steps over the last update interval, `presence` their bites alone as shares (noise only
 * where the mold is), `gauss` one standard normal draw per food. Returns the new evidence array.
 */
export function accumulateEvidence(
  evidence: readonly number[], shares: readonly number[], dtH: number,
  noise = 0, presence: readonly number[] = shares, gauss: readonly number[] = [],
): number[] {
  const sq = Math.sqrt(Math.max(0, dtH));
  return shares.map((s, i) => {
    let rival = 0;
    for (let j = 0; j < shares.length; j++) if (j !== i) rival = Math.max(rival, shares[j] ?? 0);
    return Math.max(0, (evidence[i] ?? 0) + (s - rival) * dtH + noise * (presence[i] ?? 0) * sq * (gauss[i] ?? 0));
  });
}

/** Standard normal draw from a 32-bit hash of the integers given (deterministic, Box-Muller). */
export function hashGauss(...keys: number[]): number {
  let h = 0x811c9dc5;
  const mix = (v: number): void => { h = Math.imul(h ^ (v >>> 0), 0x01000193) >>> 0; h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d) >>> 0; h ^= h >>> 12; };
  for (const k of keys) mix(k);
  const u1 = ((h >>> 0) + 1) / 4294967297;
  mix(0x9e3779b9);
  const u2 = (h >>> 0) / 4294967296;
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

/** Index of the food the lane commits to: the largest value at or above the threshold (-1 when none). Ties: lowest index. */
export function pickCommit(shares: readonly number[], threshold: number): number {
  let best = -1;
  for (let i = 0; i < shares.length; i++) {
    const s = shares[i] ?? 0;
    if (s >= threshold && (best < 0 || s > (shares[best] ?? 0))) best = i;
  }
  return best;
}

/**
 * Preference term a food reads in a choice lane (added to its nutrient balancing preference b): before commitment
 * qualityGain times its quality above or below the lane mean (the mold tastes patch quality on contact); after
 * commitment +pull on the chosen food and -pull on the others, so the mold settles on its choice.
 */
export function choicePreference(quality: number, meanQuality: number, qualityGain: number, committedTo: number | null, foodId: number, pull: number): number {
  if (committedTo !== null) return foodId === committedTo ? pull : -pull;
  return qualityGain * (quality - meanQuality);
}
