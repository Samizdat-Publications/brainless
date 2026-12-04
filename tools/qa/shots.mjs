// Shot list, flicker metric and perf (handoff/QA.md section 2, PLAN 2.4, STUDIO_PIPELINE 6).
//   npm run qa:shots            S1, S2, S3 (M2), S4, S5 (M3), S8 (M5), S6 and its reversal sequence (M7), S9 and S10 (M4) at 2560x1440 plus flicker and perf
//   npm run qa:shots -- --only S2
//   npm run qa:perf             perf only (growth preset, then the maze and Tokyo scenarios while consolidating)
//   npm run qa:shots -- --only perfcons   perf while consolidating only
// Writes qa/shots/m2/*.png (S1 to S3), qa/shots/m3/*.png (S4, S5) and qa/results/m2-shots.json.
import { mkdirSync, writeFileSync } from 'node:fs';
import { withLook, runActions } from './look.mjs';
import { withApp, goState, shot } from './app.mjs';

const args = process.argv.slice(2);
const only = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : null;
const perfOnly = args.includes('--perf-only');
const W = 2560; const H = 1440;
const OUT = 'qa/shots/m2';
mkdirSync(OUT, { recursive: true });
mkdirSync('qa/shots/m3', { recursive: true });
mkdirSync('qa/results', { recursive: true });

// Each shot: dish preset, sim steps to reach the state, then camera actions.
const SHOTS = [
  { id: 'S1', name: 'bench', query: 'preset=growth&seed=3', actions: [{ run: 1600 }, { view: 'bench', snap: true }, { frames: 40 }] },
  { id: 'S2', name: 'macro-front', query: 'preset=growth&seed=3', actions: [{ run: 900 }, { zoom: 3.4, px: -0.17, py: 0.075, snap: true }, { frames: 40 }] },
  { id: 'S3', name: 'lightbox-network', query: 'preset=cities&seed=2', actions: [{ run: 2600 }, { lb: true, snap: true }, { zoom: 1.3, px: 0.0, py: 0.02, snap: true }, { frames: 40 }] },
  // M3. The maze and tokyo presets run the harness scenarios (d2-maze, d3-tokyo) including the
  // consolidation solver, so these are the detector-judged runs as the player sees them.
  // S4: Tokyo at 26 sim hours (6000 steps at 15.6 s) with the real-rail overlay and the results panel
  // (live D3 measurement). The dish sits left of centre so the panel at the right does not cover it.
  { id: 'S4', name: 'tokyo-rail-results', out: 'qa/shots/m3', query: 'preset=tokyo&seed=2&ov=rail', actions: [{ run: 6000 }, { zoom: 1.0, px: 0.12, py: 0.0, snap: true }, { frames: 30 }, { analyze: true }, { frames: 10 }] },
  // S5: the maze solved, 8 sim hours after the food blocks went in (6000 steps at 7.2 s; food at 2000).
  { id: 'S5', name: 'maze', out: 'qa/shots/m3', query: 'preset=maze&seed=1', actions: [{ run: 6000 }, { zoom: 1.08, px: -0.06, py: 0.0, snap: true }, { frames: 40 }] },
];

// M5. S8: fruiting bodies in Macro on a grown network (planted at network junctions, where sporulation.ts puts them;
// the trigger itself is proven by D10). Grown for 7 s so the stalks and sporangia finish.
const SHOTS_M5 = [
  { id: 'S8', name: 'fruiting-bodies', out: 'qa/shots/m5', query: 'preset=growth&seed=3', actions: [{ run: 1600 }, { fruit: 80 }, { zoom: 6, px: -0.12, py: 0.03, snap: true }, { frames: 420, dt: 1 / 60 }] },
];
SHOTS.push(...SHOTS_M5);
// M7. S6: the microscope on a tube of the grown growth dish (the tube nearest 250 um wide: the 40x phase objective),
// mid-reversal: the shuttle has just stopped and turned (phase a little past the zero of 0.12 + cos phase).
const REV = Math.acos(-0.12);
const S6_SETUP = [{ run: 1600 }, { frames: 10 }, { micro: { prefer: 250, phase: REV + 0.12 } }];
SHOTS.push({ id: 'S6', name: 'microscope', out: 'qa/shots/m7', query: 'preset=growth&seed=3', actions: [...S6_SETUP, { frames: 40 }] });
// S6 sequence: 8 frames across one reversal (fast one way, slowing, stopped, turning, fast the other way), 0.25 s apart.
const S6_SEQ = Array.from({ length: 8 }, (_, k) => REV - 0.9 + (k * 1.8) / 7);
SHOTS.push({ id: 'S6seq', name: 'reversal', out: 'qa/shots/m7/seq', query: 'preset=growth&seed=3', seq: true,
  actions: [...S6_SETUP, { frames: 30 }, ...S6_SEQ.flatMap((ph, k) => [{ microPhase: ph }, { frames: 15 }, { shot: `qa/shots/m7/seq/S6-${String(k + 1).padStart(2, '0')}.png` }])] });
// M4. S9: the game's main menu (app shell over the live bench dish), whole page with the DOM UI.
const APP_SHOTS = [
  { id: 'S9', name: 'main-menu', out: 'qa/shots/m4', state: 'menu' },
  // S10: the Tokyo experiment played to its results plate (level flow, src/modes/experiments).
  { id: 'S10', name: 'tokyo-results', out: 'qa/shots/m4', state: 'tokyo-results' },
];

const results = { date: new Date().toISOString(), size: [W, H], shots: [], flicker: null, perf: null };

if (!perfOnly) {
  for (const s of SHOTS) {
    if (only && !only.includes(s.id)) continue;
    const path = s.seq ? `${s.out}/` : `${s.out ?? OUT}/${s.id}-${s.name}.png`;
    mkdirSync(s.out ?? OUT, { recursive: true });
    const r = await withLook(s.query, (page, errors) => runActions(page, s.seq ? s.actions : [...s.actions, { shot: path }]).then((o) => ({ ...o, consoleErrors: errors.filter((e) => !e.includes('404')) })), { width: W, height: H });
    results.shots.push({ id: s.id, path, ...r.info, live: r.live, consoleErrors: r.consoleErrors });
    console.log(s.id, path, JSON.stringify(r.info));
  }
}

if (!perfOnly) {
  for (const s of APP_SHOTS) {
    if (only && !only.includes(s.id)) continue;
    const path = `${s.out}/${s.id}-${s.name}.png`;
    const r = await withApp('', async (page, errors) => {
      await goState(page, s.state);
      await shot(page, path);
      return { consoleErrors: errors.filter((e) => !e.includes('404')) };
    }, { width: W, height: H });
    results.shots.push({ id: s.id, path, consoleErrors: r.consoleErrors });
    console.log(s.id, path, r.consoleErrors.length ? `console: ${r.consoleErrors.join(' | ')}` : '');
  }
}

if (!only || only.includes('flicker')) {
  // Flicker metric at 1280x720 (CPU-side L* math), zoom 3 over the advancing front.
  const r = await withLook('preset=growth&seed=3', (page) => runActions(page, [{ run: 900 }, { frames: 10 }, { flicker: { zoom: 3, px: -0.08, py: 0.02, frames: 16 } }], () => {}), { width: 1280, height: 720 });
  // Second case: zoomed out (minification, where the mips and coverage prefiltering matter).
  const r1 = await withLook('preset=cities&seed=2', (page) => runActions(page, [{ run: 2000 }, { frames: 10 }, { flicker: { zoom: 1.2, px: 0, py: 0, frames: 16 } }], () => {}), { width: 1280, height: 720 });
  results.flicker = r.flicker;
  results.flickerWide = r1.flicker;
  const g = r1.flicker;
  console.log(`flicker wide pan: ours ${g.pan.ours.mean.toFixed(3)} ref ${g.pan.ref.mean.toFixed(3)} ceil ${g.pan.ceil.mean.toFixed(3)}; zoom excess ours ${g.zoom_.ours.mean.toFixed(3)} ceil ${g.zoom_.ceil.mean.toFixed(3)}`);
  const f = r.flicker;
  const ratio = (a, b) => (b > 0 ? a / b : Infinity);
  console.log(`flicker pan: ours ${f.pan.ours.mean.toFixed(3)} ref ${f.pan.ref.mean.toFixed(3)} ceil ${f.pan.ceil.mean.toFixed(3)} (ours/ref ${ratio(f.pan.ours.mean, f.pan.ref.mean).toFixed(2)})`);
  console.log(`flicker zoom (excess vs ref): ours ${f.zoom_.ours.mean.toFixed(3)} ceil ${f.zoom_.ceil.mean.toFixed(3)}`);
  console.log(`flicker static: frozen ${f.static.frozen.mean.toFixed(3)} running ${f.static.ours.mean.toFixed(3)} no EMA ${f.static.noEma.mean.toFixed(3)}`);
}

if (!only || only.includes('perf') || perfOnly) {
  // Perf: 1440p, 1M-agent capacity, sim at 4 steps per frame, Macro and Light box.
  const r = await withLook('preset=growth&seed=3', (page) => runActions(page, [{ run: 900 }, { frames: 30 }, { perf: 240 }], () => {}), { width: W, height: H });
  const r2 = await withLook('preset=growth&seed=3', (page) => runActions(page, [{ run: 900 }, { view: 'bench', snap: true }, { frames: 30 }, { perf: 240 }], () => {}), { width: W, height: H });
  results.perf = { macro: r.perf, bench: r2.perf };
  console.log('perf macro', JSON.stringify(r.perf));
  console.log('perf bench', JSON.stringify(r2.perf));
}

if (!only || only.includes('perfcons') || perfOnly) {
  // Perf while consolidating (Macro, 1440p): the scenario presets with the solver running in its worker.
  const rt = await withLook('preset=tokyo&seed=2&ov=rail', (page) => runActions(page, [{ run: 2400 }, { frames: 30 }, { perf: 240 }], () => {}), { width: W, height: H });
  const rm = await withLook('preset=maze&seed=1', (page) => runActions(page, [{ run: 2200 }, { frames: 30 }, { perf: 240 }], () => {}), { width: W, height: H });
  results.perfConsolidating = { tokyo: rt.perf, maze: rm.perf };
  console.log('perf tokyo consolidating', JSON.stringify(rt.perf));
  console.log('perf maze consolidating', JSON.stringify(rm.perf));
}

writeFileSync('qa/results/m2-shots.json', JSON.stringify(results, null, 2));
console.log('wrote qa/results/m2-shots.json');
