// core/harness/params: parses the ?harness= URL mode.
//   index.html?harness=<scenario>&seed=<n>&ticks=<n>&speed=max|<multiplier>

export interface HarnessParams {
  /** Scenario name (file qa/scenarios/<name>.json). */
  scenario: string;
  /** Seed for this run. Default 1. */
  seed: number;
  /** Tick budget override; undefined means use the scenario's own `ticks`. */
  ticks: number | undefined;
  /** 'max' runs unthrottled in GPU-sized chunks; a number paces by the sim clock at that multiplier. */
  speed: 'max' | number;
}

/** Scenario names are plain file stems: no paths, no dots, no traversal. */
export const SCENARIO_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

/**
 * Returns null when the URL has no `harness` param (normal game boot).
 * Throws with a readable message when harness mode is requested with bad values.
 */
export function parseHarnessParams(search: string): HarnessParams | null {
  const q = new URLSearchParams(search);
  const scenario = q.get('harness');
  if (scenario === null) return null;
  if (!SCENARIO_NAME_RE.test(scenario)) throw new Error(`harness: invalid scenario name "${scenario}"`);

  const seed = parseUint(q.get('seed'), 'seed') ?? 1;
  const ticks = parseUint(q.get('ticks'), 'ticks');
  if (ticks === 0) throw new Error('harness: ticks must be >= 1');

  const rawSpeed = q.get('speed');
  let speed: 'max' | number = 'max';
  if (rawSpeed !== null && rawSpeed !== '' && rawSpeed !== 'max') {
    const v = Number(rawSpeed);
    if (!Number.isFinite(v) || v <= 0) throw new Error(`harness: speed must be "max" or a positive number, got "${rawSpeed}"`);
    speed = v;
  }
  return { scenario, seed, ticks, speed };
}

function parseUint(raw: string | null, name: string): number | undefined {
  if (raw === null || raw === '') return undefined;
  if (!/^\d+$/.test(raw)) throw new Error(`harness: ${name} must be a non-negative integer, got "${raw}"`);
  const v = Number(raw);
  if (!Number.isSafeInteger(v) || v > 0xffffffff) throw new Error(`harness: ${name} out of range: ${raw}`);
  return v;
}
