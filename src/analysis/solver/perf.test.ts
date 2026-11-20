import { describe, expect, it } from 'vitest';
import { tokyoStandIn } from './standin';
import { TeroSolver } from './tero';

describe('Tero solver performance', () => {
  it('runs 2000 iterations on a ~3000-edge mesh well inside the worker budget', { timeout: 30000 }, () => {
    // Measured on the dev PC (Node, best of 3): about 380 ms at the default gamma 1.15 and about
    // 240 ms at gamma 1.8. The bound here is loose so the test is not flaky on a loaded machine.
    const si = tokyoStandIn({ seed: 4, spacing: 0.027 });
    expect(si.graph.edges.length).toBeGreaterThan(2800);
    expect(si.graph.edges.length).toBeLessThan(3100);
    let best = Infinity;
    for (let k = 0; k < 2; k++) {
      const t0 = performance.now();
      new TeroSolver(si.graph, { weights: si.weights }).run(2000);
      best = Math.min(best, performance.now() - t0);
    }
    expect(best).toBeLessThan(1500);
  });
});
