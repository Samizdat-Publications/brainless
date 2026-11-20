// Probes: small measurements a scenario records over time on the visible thickness (M3). A detector
// sees one snapshot at a time; a probe history in meta lets it compare the end state with the past
// (D2: dead-end tube length relative to its peak). The scenario runs every probe named in its
// `probes` param at each thickness readback (`thicknessEverySteps`) and keeps the series in
// meta.probes[id] as { t, v } entries.

export interface ProbeGrid { grid: Float32Array; w: number }
export type ProbeFn = (g: ProbeGrid, params: Readonly<Record<string, unknown>>) => number;
export interface ProbeSample { t: number; v: number }

const probes = new Map<string, ProbeFn>();

export function registerProbe(id: string, fn: ProbeFn): void {
  if (probes.has(id)) throw new Error(`registerProbe: "${id}" is already registered`);
  probes.set(id, fn);
}

export function getProbe(id: string): ProbeFn | undefined {
  return probes.get(id);
}

/** Probe series from a detector's meta (empty when absent). */
export function probeSeries(meta: Readonly<Record<string, unknown>> | undefined, id: string): ProbeSample[] {
  const p = meta?.probes as Record<string, ProbeSample[]> | undefined;
  const s = p?.[id];
  return Array.isArray(s) ? s : [];
}

/** One-line summary of the scenario's consolidation log (meta.consolidation), for detector details. */
export function consolidationNote(meta: Readonly<Record<string, unknown>> | undefined): string {
  const c = meta?.consolidation as { runs?: number; applied?: number; firstApplied?: number; last?: { reached?: number; terminals?: number }[] } | null | undefined;
  if (!c) return 'no consolidation';
  const last = c.last?.[c.last.length - 1];
  return `consolidation ${c.applied ?? 0}/${c.runs ?? 0} applied (first at ${c.firstApplied ?? -1}, last reached ${last?.reached ?? 0} foods)`;
}
