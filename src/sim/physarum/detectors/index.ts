// Physarum detectors (D1, D9, D11), registered from outside core.
import { registerDetector } from '../../../core/detectors';
import { D1_ID, detectD1 } from './d1';
import { D9_ID, detectD9 } from './d9';
import { D11_ID, detectD11 } from './d11';

export { D1_ID, detectD1, measureD1 } from './d1';
export { D9_ID, detectD9, measureD9 } from './d9';
export { D11_ID, detectD11, measureD11, blendH } from './d11';
export * from './meta';

let registered = false;

/** Registers physarum.d1, physarum.d9 and physarum.d11 (idempotent). */
export function registerPhysarumDetectors(): void {
  if (registered) return;
  registered = true;
  registerDetector(D1_ID, detectD1);
  registerDetector(D9_ID, detectD9);
  registerDetector(D11_ID, detectD11);
}
