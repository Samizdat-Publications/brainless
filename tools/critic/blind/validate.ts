// Strict validation of a blind critic's JSON answer (rubric v1). Used for Gemini's answers and for the
// Claude critic's answer file, so both land in the same shape.
import { BLIND_KEYS, SCORE_MAX, SCORE_MIN, SEVERITIES } from './rubric.js';
import type { BlindKey, Severity } from './rubric.js';

export interface BlindIssue {
  id: string;
  severity: Severity;
  where: string;
  what: string;
  fix: string;
}

export interface BlindResult {
  scores: Record<BlindKey, number | null>;
  overall: number;
  summary: string;
  issues: BlindIssue[];
}

export class BlindParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BlindParseError';
  }
}

function stripFence(text: string): string {
  const t = text.trim();
  const m = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(t);
  return m?.[1] ?? t;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export interface ParseOptions {
  /** True for a critic that hears the audio (audio must then be an integer or null); false forces null. */
  canHear: boolean;
}

/** Parses and validates one answer. Throws BlindParseError naming the first problem. */
export function parseBlindJson(text: string, opts: ParseOptions): BlindResult {
  let raw: unknown;
  try {
    raw = JSON.parse(stripFence(text));
  } catch {
    throw new BlindParseError('answer is not valid JSON');
  }
  if (!isObj(raw)) throw new BlindParseError('answer is not a JSON object');
  const s = raw.scores;
  if (!isObj(s)) throw new BlindParseError('missing "scores" object');
  const scores = {} as Record<BlindKey, number | null>;
  for (const k of BLIND_KEYS) {
    const v = s[k];
    if (k === 'audio') {
      if (!opts.canHear) {
        if (v !== null) throw new BlindParseError('score "audio" must be null for a critic that cannot hear');
        scores.audio = null;
        continue;
      }
      if (v === null) { scores.audio = null; continue; }
    }
    if (typeof v !== 'number' || !Number.isInteger(v) || v < SCORE_MIN || v > SCORE_MAX) {
      throw new BlindParseError(`score "${k}" must be an integer from ${SCORE_MIN} to ${SCORE_MAX}`);
    }
    scores[k] = v;
  }
  const extra = Object.keys(s).filter((k) => !(BLIND_KEYS as readonly string[]).includes(k));
  if (extra.length > 0) throw new BlindParseError(`unexpected score keys: ${extra.join(', ')}`);
  const overall = raw.overall;
  if (typeof overall !== 'number' || !Number.isInteger(overall) || overall < 0 || overall > 100) {
    throw new BlindParseError('"overall" must be an integer from 0 to 100');
  }
  const summary = raw.summary === undefined ? '' : raw.summary;
  if (typeof summary !== 'string') throw new BlindParseError('"summary" must be a string');
  if (!Array.isArray(raw.issues)) throw new BlindParseError('"issues" must be an array');
  const issues: BlindIssue[] = raw.issues.map((it: unknown, i: number) => {
    if (!isObj(it)) throw new BlindParseError(`issue ${i} is not an object`);
    for (const f of ['id', 'severity', 'where', 'what', 'fix'] as const) {
      if (typeof it[f] !== 'string' || (it[f] as string).trim() === '') throw new BlindParseError(`issue ${i} needs a non-empty string "${f}"`);
    }
    if (!(SEVERITIES as readonly string[]).includes(it.severity as string)) {
      throw new BlindParseError(`issue ${i} severity must be one of ${SEVERITIES.join(', ')}`);
    }
    return { id: it.id as string, severity: it.severity as Severity, where: it.where as string, what: it.what as string, fix: it.fix as string };
  });
  return { scores, overall, summary, issues };
}

export interface BlindMeans {
  scores: Record<BlindKey, number | null>;
  overall: number;
  /** How many results went into each mean. */
  n: number;
}

const round2 = (x: number): number => Math.round(x * 100) / 100;

/** Mean of each key across results (audio over the non-null ones; null when none). */
export function meanScores(results: readonly BlindResult[]): BlindMeans {
  if (results.length === 0) throw new Error('no results to average');
  const scores = {} as Record<BlindKey, number | null>;
  for (const k of BLIND_KEYS) {
    const vals = results.map((r) => r.scores[k]).filter((v): v is number => v !== null);
    scores[k] = vals.length ? round2(vals.reduce((a, b) => a + b, 0) / vals.length) : null;
  }
  return { scores, overall: round2(results.reduce((a, r) => a + r.overall, 0) / results.length), n: results.length };
}

const SEV_RANK: Record<Severity, number> = { blocker: 0, major: 1, minor: 2 };

/** Issues across tours, most severe first, grouped by id (the first occurrence keeps its text). */
export function rankIssues(byTour: ReadonlyArray<{ tour: string; issues: readonly BlindIssue[] }>): Array<BlindIssue & { tours: string[]; count: number }> {
  const map = new Map<string, BlindIssue & { tours: string[]; count: number }>();
  for (const { tour, issues } of byTour) {
    for (const is of issues) {
      const cur = map.get(is.id);
      if (!cur) { map.set(is.id, { ...is, tours: [tour], count: 1 }); continue; }
      cur.count++;
      if (!cur.tours.includes(tour)) cur.tours.push(tour);
      if (SEV_RANK[is.severity] < SEV_RANK[cur.severity]) cur.severity = is.severity;
    }
  }
  return [...map.values()].sort((a, b) => SEV_RANK[a.severity] - SEV_RANK[b.severity] || b.count - a.count);
}
