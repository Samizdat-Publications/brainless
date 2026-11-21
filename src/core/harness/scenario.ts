// core/harness/scenario: scenario JSON shape, its type guard, the loader, and
// the registry of scenario kinds.
//
// A scenario file (qa/scenarios/<name>.json) says WHAT to run and how to judge
// it. Its `kind` names a factory registered by game code (outside core) that
// builds the GPU work. Core never knows what a kind simulates.

import type { GpuContext } from '../gpu/device';
import { DETECTOR_MODES, type DetectorMode } from '../detectors/aggregate';
import { SCENARIO_NAME_RE } from './params';

export interface ScenarioDetectorConfig {
  id: string;
  /** How per-snapshot results fold into one verdict. Default 'final'. */
  mode: DetectorMode;
}

export interface ScenarioConfig {
  name: string;
  kind: string;
  description?: string;
  /** Tick budget per run. */
  ticks: number;
  /** Seeds the QA runner uses. 5 seeds means the 4-of-5 rule applies; otherwise all must pass. */
  seeds: number[];
  /** Take a readback for detectors every N ticks (plus always at the final tick). */
  readbackEveryTicks: number;
  detectors: ScenarioDetectorConfig[];
  /** Free-form parameters for the scenario kind and its detectors. */
  params: Record<string, unknown>;
  /** Optional runner timeout per seed, read by tools/qa/sim.mjs. */
  timeoutMs?: number;
  /** Optional per-frame step budget for paced (non-max) runs. Default 16. */
  maxStepsPerFrame?: number;
  /** Optional sim seconds per tick for paced runs. Default 1/60. */
  dt?: number;
  /**
   * Optional fixed chunk size for max-speed runs: every chunk is this many ticks (or fewer at a stop), so a
   * scenario whose CPU integrators run once per chunk sees the same cadence on any GPU. Default: adaptive.
   */
  chunkTicks?: number;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isPosInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 1;
const isUint = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= 0xffffffff;

/**
 * Validates and normalizes raw JSON into a ScenarioConfig. Returns the list of
 * problems instead of throwing so the caller can report all of them at once.
 */
export function parseScenarioConfig(raw: unknown): { config: ScenarioConfig | null; problems: string[] } {
  const p: string[] = [];
  if (!isObj(raw)) return { config: null, problems: ['scenario must be a JSON object'] };
  const { name, kind, description, ticks, seeds, readbackEveryTicks, detectors, params, timeoutMs, maxStepsPerFrame, dt, chunkTicks } = raw;
  if (typeof name !== 'string' || !SCENARIO_NAME_RE.test(name)) p.push('name must be a lowercase file-stem string');
  if (typeof kind !== 'string' || kind.length === 0) p.push('kind must be a non-empty string');
  if (description !== undefined && typeof description !== 'string') p.push('description must be a string');
  if (!isPosInt(ticks)) p.push('ticks must be an integer >= 1');
  if (!Array.isArray(seeds) || seeds.length === 0 || !seeds.every(isUint)) p.push('seeds must be a non-empty array of u32 integers');
  if (!isPosInt(readbackEveryTicks)) p.push('readbackEveryTicks must be an integer >= 1');
  if (params !== undefined && !isObj(params)) p.push('params must be an object');
  if (timeoutMs !== undefined && !isPosInt(timeoutMs)) p.push('timeoutMs must be an integer >= 1');
  if (maxStepsPerFrame !== undefined && !isPosInt(maxStepsPerFrame)) p.push('maxStepsPerFrame must be an integer >= 1');
  if (dt !== undefined && !(typeof dt === 'number' && dt > 0 && Number.isFinite(dt))) p.push('dt must be a positive number');
  if (chunkTicks !== undefined && !isPosInt(chunkTicks)) p.push('chunkTicks must be an integer >= 1');

  const dets: ScenarioDetectorConfig[] = [];
  if (!Array.isArray(detectors) || detectors.length === 0) {
    p.push('detectors must be a non-empty array');
  } else {
    detectors.forEach((d: unknown, i) => {
      if (typeof d === 'string' && d.length > 0) { dets.push({ id: d, mode: 'final' }); return; }
      if (isObj(d) && typeof d.id === 'string' && d.id.length > 0) {
        const mode = d.mode ?? 'final';
        if (typeof mode === 'string' && (DETECTOR_MODES as readonly string[]).includes(mode)) {
          dets.push({ id: d.id, mode: mode as DetectorMode });
          return;
        }
        p.push(`detectors[${i}].mode must be one of ${DETECTOR_MODES.join(', ')}`);
        return;
      }
      p.push(`detectors[${i}] must be an id string or { id, mode }`);
    });
  }
  if (p.length > 0) return { config: null, problems: p };

  const config: ScenarioConfig = {
    name: name as string,
    kind: kind as string,
    ticks: ticks as number,
    seeds: seeds as number[],
    readbackEveryTicks: readbackEveryTicks as number,
    detectors: dets,
    params: (params as Record<string, unknown> | undefined) ?? {},
  };
  if (typeof description === 'string') config.description = description;
  if (typeof timeoutMs === 'number') config.timeoutMs = timeoutMs;
  if (typeof maxStepsPerFrame === 'number') config.maxStepsPerFrame = maxStepsPerFrame;
  if (typeof chunkTicks === 'number') config.chunkTicks = chunkTicks;
  if (typeof dt === 'number') config.dt = dt;
  return { config, problems: [] };
}

/** Type guard form of parseScenarioConfig. */
export function isScenarioConfig(raw: unknown): raw is ScenarioConfig {
  return parseScenarioConfig(raw).problems.length === 0;
}

/** Fetches and validates qa/scenarios/<name>.json (served by Vite from the repo root). */
export async function loadScenarioConfig(
  name: string,
  fetchFn: (url: string) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }> = (u) => fetch(u),
  baseUrl = '/qa/scenarios/',
): Promise<ScenarioConfig> {
  if (!SCENARIO_NAME_RE.test(name)) throw new Error(`invalid scenario name "${name}"`);
  const res = await fetchFn(`${baseUrl}${name}.json`);
  if (!res.ok) throw new Error(`scenario "${name}" not found (HTTP ${res.status})`);
  let raw: unknown;
  try {
    raw = await res.json();
  } catch (e) {
    throw new Error(`scenario "${name}" is not valid JSON: ${e instanceof Error ? e.message : String(e)}`, { cause: e });
  }
  const { config, problems } = parseScenarioConfig(raw);
  if (!config) throw new Error(`scenario "${name}" is invalid: ${problems.join('; ')}`);
  if (config.name !== name) throw new Error(`scenario file "${name}.json" declares name "${config.name}"`);
  return config;
}

// ---------------------------------------------------------------------------
// Scenario kinds

/** A GPU buffer the harness copies from for detector snapshots. */
export interface ReadbackSource {
  buffer: GPUBuffer;
  /** Bytes to copy from offset 0. Must be a multiple of 4. Keep it downsampled. */
  byteLength: number;
}

/** A live scenario built by a kind factory. */
export interface ScenarioInstance {
  /**
   * Encodes and submits `n` sim ticks. Must not await GPU completion; the
   * runner awaits between chunks. Must keep sim state consistent for any n >= 1.
   */
  step(n: number): void;
  /** The buffer detectors read. Called whenever a snapshot is due. */
  readback(): ReadbackSource;
  /** Frees GPU resources. */
  destroy(): void;
  /**
   * Optional CPU-side work between chunks (after the GPU is idle): readbacks for
   * game logic, state machines, uploads. Awaited by the runner.
   */
  update?(): Promise<void>;
  /** Optional CPU-side state captured with each snapshot and handed to detectors as `meta`. */
  meta?(): Record<string, unknown>;
}

export interface ScenarioContext {
  gpu: GpuContext;
  config: ScenarioConfig;
  seed: number;
}

export type ScenarioFactory = (ctx: ScenarioContext) => ScenarioInstance | Promise<ScenarioInstance>;

const kinds = new Map<string, ScenarioFactory>();

export function registerScenarioKind(kind: string, factory: ScenarioFactory): void {
  if (kinds.has(kind)) throw new Error(`registerScenarioKind: "${kind}" is already registered`);
  kinds.set(kind, factory);
}

export function getScenarioKind(kind: string): ScenarioFactory | undefined {
  return kinds.get(kind);
}

export function listScenarioKinds(): string[] {
  return [...kinds.keys()].sort();
}
