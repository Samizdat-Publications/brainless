// M2 shot list, flicker metric and perf (handoff/QA.md section 2, PLAN 2.4, STUDIO_PIPELINE 6).
//   npm run qa:shots            S1, S2, S3 at 2560x1440 plus flicker and perf
//   npm run qa:shots -- --only S2
//   npm run qa:perf             perf only
// Writes qa/shots/m2/*.png and qa/results/m2-shots.json.
import { mkdirSync, writeFileSync } from 'node:fs';
import { withLook, runActions } from './look.mjs';

const args = process.argv.slice(2);
const only = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : null;
const perfOnly = args.includes('--perf-only');
const W = 2560; const H = 1440;
const OUT = 'qa/shots/m2';
mkdirSync(OUT, { recursive: true });
mkdirSync('qa/results', { recursive: true });

// Each shot: dish preset, sim steps to reach the state, then camera actions.
const SHOTS = [
  { id: 'S1', name: 'bench', query: 'preset=growth&seed=3', actions: [{ run: 1600 }, { view: 'bench', snap: true }, { frames: 40 }] },
  { id: 'S2', name: 'macro-front', query: 'preset=growth&seed=3', actions: [{ run: 900 }, { zoom: 3.4, px: -0.17, py: 0.075, snap: true }, { frames: 40 }] },
  { id: 'S3', name: 'lightbox-network', query: 'preset=cities&seed=2', actions: [{ run: 2600 }, { lb: true, snap: true }, { zoom: 1.5, px: 0.0, py: 0.02, snap: true }, { frames: 40 }] },
];

const results = { date: new Date().toISOString(), size: [W, H], shots: [], flicker: null, perf: null };

if (!perfOnly) {
  for (const s of SHOTS) {
    if (only && !only.includes(s.id)) continue;
    const path = `${OUT}/${s.id}-${s.name}.png`;
    const r = await withLook(s.query, (page, errors) => runActions(page, [...s.actions, { shot: path }]).then((o) => ({ ...o, consoleErrors: errors.filter((e) => !e.includes('404')) })), { width: W, height: H });
    results.shots.push({ id: s.id, path, ...r.info, consoleErrors: r.consoleErrors });
    console.log(s.id, path, JSON.stringify(r.info));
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

writeFileSync('qa/results/m2-shots.json', JSON.stringify(results, null, 2));
console.log('wrote qa/results/m2-shots.json');
