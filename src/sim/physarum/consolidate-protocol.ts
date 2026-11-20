// Messages between the look build and the consolidation worker (consolidate-worker.ts).
import type { Graph } from '../../analysis/graph';
import type { NetworkScore } from '../../analysis/metrics';
import type { ConsolidateInput, ConsolidateOptions, ConsolidateStats } from './consolidate.ts';

export type ConsolidateWorkerRequest =
  | { type: 'init'; opts: ConsolidateOptions; seed: number; params: Record<string, unknown> }
  | { type: 'reset' }
  | { type: 'run'; id: number; input: ConsolidateInput; foodWeights: number[]; measure: 'd3' | null };

/** Detector-style score of the same thickness grid (D3 for Tokyo). */
export interface LiveMeasure { kind: 'd3'; score: NetworkScore; graph: Graph; w: number; reached: number; missing: string[]; waterFraction: number; ms: number }

export type ConsolidateWorkerReply =
  | { id: number; ok: true; stats: ConsolidateStats; visible: Graph; field: { guide: Float32Array; keep: Float32Array } | null; measure: LiveMeasure | null }
  | { id: number; ok: false; error: string };
