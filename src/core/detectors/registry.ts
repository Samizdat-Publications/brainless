// core/detectors/registry: named detector functions over downsampled readbacks.
//
// A detector is a small pure function that looks at one snapshot of sim state
// (raw bytes read back from the GPU, usually at most about 1 Hz) and answers
// "is the phenomenon there?". The same detectors power the QA harness and the
// in-game discoveries journal. Games register their own detectors from outside
// core; core only owns the registry and the aggregation rules.

/** One snapshot handed to a detector. */
export interface DetectorInput {
  /** Sim tick at which the snapshot was taken (steps completed). */
  tick: number;
  /** Seed of the current run. */
  seed: number;
  /** Raw bytes copied from the readback buffer. Detectors build their own typed views. */
  data: ArrayBuffer;
  /** Free-form per-scenario parameters from the scenario JSON. */
  params: Readonly<Record<string, unknown>>;
  /** CPU-side scenario state captured with the snapshot (ScenarioInstance.meta), if the scenario provides it. */
  meta?: Readonly<Record<string, unknown>>;
}

/** What a detector returns for one snapshot. */
export interface DetectorResult {
  passed: boolean;
  /** The headline measured number (for tables and trend tracking). */
  value: number;
  /** Short human-readable explanation. */
  detail: string;
}

export type DetectorFn = (input: DetectorInput) => DetectorResult;

const registry = new Map<string, DetectorFn>();

const ID_RE = /^[a-z0-9][a-z0-9._-]*$/;

/** Registers a detector. Ids are lowercase, unique, and stable (they appear in result files). */
export function registerDetector(id: string, fn: DetectorFn): void {
  if (!ID_RE.test(id)) throw new Error(`registerDetector: invalid id "${id}" (lowercase letters, digits, . _ -)`);
  if (registry.has(id)) throw new Error(`registerDetector: "${id}" is already registered`);
  registry.set(id, fn);
}

export function getDetector(id: string): DetectorFn | undefined {
  return registry.get(id);
}

export function hasDetector(id: string): boolean {
  return registry.has(id);
}

export function listDetectors(): string[] {
  return [...registry.keys()].sort();
}

/** Test helper: removes one detector, or all when no id is given. */
export function unregisterDetector(id?: string): void {
  if (id === undefined) registry.clear();
  else registry.delete(id);
}

/**
 * Runs a detector safely: unknown ids and thrown errors become failed results
 * instead of crashing the caller.
 */
export function runDetector(id: string, input: DetectorInput): DetectorResult {
  const fn = registry.get(id);
  if (!fn) return { passed: false, value: Number.NaN, detail: `unknown detector "${id}"` };
  try {
    const r = fn(input);
    if (typeof r?.passed !== 'boolean') return { passed: false, value: Number.NaN, detail: 'detector returned no result' };
    return { passed: r.passed, value: typeof r.value === 'number' ? r.value : Number.NaN, detail: String(r.detail ?? '') };
  } catch (e) {
    return { passed: false, value: Number.NaN, detail: `detector threw: ${e instanceof Error ? e.message : String(e)}` };
  }
}
