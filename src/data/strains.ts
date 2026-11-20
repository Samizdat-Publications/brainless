// Strain presets (DESIGN section 8): organism parameter genomes with a tint and a field note.
// Data in ./strains.json; each genome is a set of overrides on the physarum parameter table
// (src/sim/physarum/params.ts), applied with withOverrides. `validateStrains` reports keys that do
// not exist, values outside a parameter's range, bad tints and duplicate ids.
import raw from './strains.json';
import { PARAM_DEFS, defaultParams, withOverrides, type ParamKey, type Params } from '../sim/physarum/params.ts';

export type MedalTierId = 'bronze' | 'silver' | 'gold';

export interface Strain {
  id: string;
  name: string;
  /** Gel tint, sRGB hex (bright yellow to deep orange; never red: ART_BIBLE 3). */
  tint: string;
  /** The medal that earns it (null = available from the start). */
  unlock: { level: string; tier: MedalTierId } | null;
  genome: Partial<Record<ParamKey, number>>;
  fieldNote: string;
}

export const STRAINS: readonly Strain[] = (raw as unknown as { strains: Strain[] }).strains;
export const DEFAULT_STRAIN = 'default';

export function strainById(id: string): Strain | undefined {
  return STRAINS.find((s) => s.id === id);
}

/** A strain's parameters: the defaults (or `base`) with its genome applied. Unknown ids throw. */
export function strainParams(id: string, base: Params = defaultParams()): Params {
  const s = strainById(id);
  if (!s) throw new Error(`unknown strain "${id}"`);
  return withOverrides(base, s.genome).params;
}

/** Tint as 0..1 sRGB components (convert to linear for a shader), for UI swatches and the gel. */
export function tintRgb(s: Strain): [number, number, number] {
  const n = parseInt(s.tint.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

const RANGES = new Map<string, { min: number; max: number }>(PARAM_DEFS.map((d) => [d.key, { min: d.min, max: d.max }]));

/** Problems with a strain list (empty when valid). */
export function validateStrains(list: readonly Strain[]): string[] {
  const errs: string[] = [];
  const seen = new Set<string>();
  if (!list.some((s) => s.id === DEFAULT_STRAIN)) errs.push(`no "${DEFAULT_STRAIN}" strain`);
  for (const s of list) {
    if (!s.id || seen.has(s.id)) errs.push(`duplicate or empty id "${s.id}"`);
    seen.add(s.id);
    if (!s.name) errs.push(`${s.id}: name missing`);
    if (!/^#[0-9A-Fa-f]{6}$/.test(s.tint)) errs.push(`${s.id}: tint must be #RRGGBB`);
    if (!s.fieldNote || s.fieldNote.length < 40) errs.push(`${s.id}: field note missing or too short`);
    if (s.unlock !== null && (!/^level[1-9]$/.test(s.unlock.level) || !['bronze', 'silver', 'gold'].includes(s.unlock.tier))) errs.push(`${s.id}: bad unlock`);
    for (const [k, v] of Object.entries(s.genome)) {
      const r = RANGES.get(k);
      if (!r) { errs.push(`${s.id}: unknown parameter ${k}`); continue; }
      if (typeof v !== 'number' || !Number.isFinite(v) || v < r.min || v > r.max) errs.push(`${s.id}: ${k} = ${String(v)} outside ${r.min} to ${r.max}`);
    }
  }
  return errs;
}
