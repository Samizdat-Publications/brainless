// Physarum detectors (D1, D2, D3, D4, D5, D6, D7, D8, D9, D10, D11, Highways), registered from outside core, plus the probes they read.
import { registerDetector } from '../../../core/detectors';
import { registerProbe } from '../probes';
import { D1_ID, detectD1 } from './d1';
import { D2_ID, PROBE_D2_DEAD_ENDS, detectD2, probeD2DeadEnds } from './d2';
import { D3_ID, detectD3 } from './d3';
import { D4_ID, detectD4 } from './d4';
import { D5_ID, detectD5 } from './d5';
import { D6_ID, detectD6 } from './d6';
import { D7_ID, detectD7 } from './d7';
import { D8_ID, detectD8 } from './d8';
import { D9_ID, detectD9 } from './d9';
import { D10_ID, detectD10 } from './d10';
import { D11_ID, detectD11 } from './d11';
import { HIGHWAYS_ID, detectHighways } from './highways';
import { D12_ID, detectD12 } from './d12';

export { D1_ID, detectD1, measureD1 } from './d1';
export { D2_ID, PROBE_D2_DEAD_ENDS, detectD2, measureD2, deadEndLengthMm, probeD2DeadEnds } from './d2';
export { D3_ID, D3_BANDS, detectD3, measureD3 } from './d3';
export { D4_ID, detectD4, measureD4, laneEscape } from './d4';
export { D5_ID, detectD5, measureD5Lane, metricsD5 } from './d5';
export { D6_ID, detectD6, measureD6, metricsD6, sessionDelay } from './d6';
export { D7_ID, detectD7, measureD7, metricsD7, pulseTrains, ratioSeries, dipAt } from './d7';
export { D8_ID, detectD8, measureD8, metricsD8, firstChoices } from './d8';
export { D9_ID, detectD9, measureD9 } from './d9';
export { D10_ID, detectD10, measureD10 } from './d10';
export { D11_ID, detectD11, measureD11, blendH } from './d11';
export { HIGHWAYS_ID, detectHighways, measureHighways, highwaysOptions, highwaysPassed, litMask } from './highways';
export { D12_ID, detectD12, measureD12, randomNetwork } from './d12';
export * from './meta';

let registered = false;

/** Registers physarum.d1, d2, d3, d4, d5, d6, d7, d8, d9, d10, d11 and highways and the D2 dead-end probe (idempotent). */
export function registerPhysarumDetectors(): void {
  if (registered) return;
  registered = true;
  registerDetector(D1_ID, detectD1);
  registerDetector(D2_ID, detectD2);
  registerDetector(D3_ID, detectD3);
  registerDetector(D4_ID, detectD4);
  registerDetector(D5_ID, detectD5);
  registerDetector(D6_ID, detectD6);
  registerDetector(D7_ID, detectD7);
  registerDetector(D8_ID, detectD8);
  registerDetector(D9_ID, detectD9);
  registerDetector(D10_ID, detectD10);
  registerDetector(D11_ID, detectD11);
  registerDetector(HIGHWAYS_ID, detectHighways);
  registerDetector(D12_ID, detectD12);
  registerProbe(PROBE_D2_DEAD_ENDS, probeD2DeadEnds);
}
