// Message types shared by the analysis worker and its main-thread client.

import type { ExtractParams, FoodSource } from './extract';
import type { Graph } from './graph';
import type { NetworkScore } from './metrics';

export interface AnalysisInput {
  /** Thickness grid, row-major, w * h values in 0..1. */
  grid: Float32Array;
  w: number;
  h: number;
  /** Food sources in dish units. */
  foods: FoodSource[];
  params?: ExtractParams;
}

export interface AnalysisRequest extends AnalysisInput {
  id: number;
}

export interface AnalysisResult {
  graph: Graph;
  metrics: NetworkScore;
  /** Worker-side extraction plus metrics time. */
  ms: number;
}

export type AnalysisResponse =
  | ({ id: number; ok: true } & AnalysisResult)
  | { id: number; ok: false; error: string };
