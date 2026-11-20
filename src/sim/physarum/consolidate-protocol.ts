// Messages between the look build and the consolidation worker (consolidate-worker.ts).
import type { Graph } from '../../analysis/graph';
import type { NetworkScore } from '../../analysis/metrics';
import type { Similarity } from '../../analysis/proximity';
import type { ConsolidateInput, ConsolidateOptions, ConsolidateStats } from './consolidate.ts';

export type ConsolidateWorkerRequest =
  | { type: 'init'; opts: ConsolidateOptions; seed: number; params: Record<string, unknown> }
  | { type: 'reset' }
  | { type: 'run'; id: number; input: ConsolidateInput; foodWeights: number[]; measure: MeasureKind | null };

/** Which detector-style measurement the worker runs on every consolidation's thickness grid. */
export type MeasureKind = 'd2' | 'd3' | 'highways';

/** Detector-style score of the same thickness grid (D3 for Tokyo, physarum.highways for level 4). */
export interface LiveNetworkMeasure { kind: 'd3' | 'highways'; score: NetworkScore; graph: Graph; w: number; reached: number; missing: string[]; waterFraction: number; ms: number; similarity?: Similarity }

/** D2 on the maze's thickness grid (the dead-end peak is tracked by the caller). */
export interface LiveMazeMeasure {
  kind: 'd2'; graph: Graph; w: number; ms: number;
  connected: boolean; pathMm: number; optimalMm: number; ratio: number; alpha1: number; alpha2: number; deadEndMm: number;
  /** Fraction of the alpha1 centreline covered by ANY visible tube (a surviving second route). */
  alpha1Network: number;
}

export type LiveMeasure = LiveNetworkMeasure | LiveMazeMeasure;

export type ConsolidateWorkerReply =
  | { id: number; ok: true; stats: ConsolidateStats; visible: Graph; field: { guide: Float32Array; keep: Float32Array } | null; measure: LiveMeasure | null }
  | { id: number; ok: false; error: string };
