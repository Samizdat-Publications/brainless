// Automated playthrough of Beat the Mold on Tokyo (PLAN M4 task 10), in real Chrome.
//   node tools/qa/play-beat.mjs
// Opens the mode from the main menu, draws the town MST plus three loops through the pen page's
// pointer events (clicks and drags), lifts a stray line, hands the network in, runs the mold to hour
// 26 at 1000x, and asserts the results plate shows both scores with no console errors. Shots of the
// drawing phase and the result go to qa/shots/m4/.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { withApp, waitFor, shot } from './app.mjs';

const TOKYO = JSON.parse(readFileSync(new URL('../../src/data/tokyo.json', import.meta.url), 'utf8'));
const pts = TOKYO.nodes.map((n) => ({ x: n.x, y: n.y }));
const dist = (a, b) => Math.hypot(pts[a].x - pts[b].x, pts[a].y - pts[b].y);

/** Prim's MST in visiting order, so consecutive edges mostly chain (the pen rests on the last town). */
function mst() {
  const n = pts.length; const inT = new Array(n).fill(false); const best = new Array(n).fill(Infinity); const par = new Array(n).fill(-1);
  best[0] = 0; const out = [];
  for (let k = 0; k < n; k++) {
    let u = -1; for (let i = 0; i < n; i++) if (!inT[i] && (u < 0 || best[i] < best[u])) u = i;
    inT[u] = true; if (par[u] >= 0) out.push([par[u], u]);
    for (let v = 0; v < n; v++) if (!inT[v] && dist(u, v) < best[v]) { best[v] = dist(u, v); par[v] = u; }
  }
  return out;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = [];
const result = { date: new Date().toISOString(), checks: [], values: null };
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${msg}`); result.checks.push({ ok, msg }); if (!ok) fail.push(msg); };

await withApp('', async (page, errors) => {
  const state = () => page.evaluate(() => {
    const b = window.__BEAT__.beat;
    return { edges: b.edges.value.length, pending: b.pending.value, phase: b.phase.value, hours: b.moldHours.value, mold: !!b.mold.value };
  });
  const center = async (i) => {
    const box = await page.locator(`[data-town="${i}"] .bl-bm-dot`).boundingBox();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const liftPen = async () => { if ((await state()).pending !== null) await page.keyboard.press('Escape'); };

  // 1. Menu entry to the mode.
  await page.getByRole('button', { name: /Beat the Mold/ }).click();
  await waitFor(page, () => window.__APP__.mode.value === 'beat' && !window.__APP__.loading.value.visible, 300000, errors);
  check(true, 'Beat the Mold opened from the main menu');
  await sleep(600);

  // 2. Draw the MST: clicks town to town, every fifth length as a drag (the touch path).
  const tree = mst();
  let pen = null;
  for (let k = 0; k < tree.length; k++) {
    const [a, b] = tree[k];
    const A = await center(a); const B = await center(b);
    if (k % 5 === 4) {
      await page.mouse.move(A.x, A.y); await page.mouse.down();
      await page.mouse.move((A.x + B.x) / 2, (A.y + B.y) / 2, { steps: 4 });
      await page.mouse.move(B.x, B.y, { steps: 4 }); await page.mouse.up();
    } else {
      if (pen !== a) { await liftPen(); await page.mouse.click(A.x, A.y); }
      await page.mouse.click(B.x, B.y);
    }
    pen = b;
  }
  let s = await state();
  check(s.edges === tree.length, `MST drawn through the UI: ${s.edges} of ${tree.length} edges`);

  // 3. Three loops: the shortest town pairs not already joined.
  const key = (a, b) => (a < b ? `${a}-${b}` : `${b}-${a}`);
  const have = new Set(tree.map(([a, b]) => key(a, b)));
  const extra = [];
  for (let a = 0; a < pts.length; a++) for (let b = a + 1; b < pts.length; b++) if (!have.has(key(a, b))) extra.push([a, b]);
  extra.sort((p, q) => dist(...p) - dist(...q));
  for (const [a, b] of extra.slice(0, 3)) { await liftPen(); await page.mouse.click(...Object.values(await center(a))); await page.mouse.click(...Object.values(await center(b))); }
  await liftPen();
  s = await state();
  check(s.edges === tree.length + 3, `three loops added: ${s.edges} edges`);

  // 4. A stray line, then lift it by clicking its middle.
  const stray = [TOKYO.nodes.findIndex((n) => n.id === 'hitachi'), TOKYO.nodes.findIndex((n) => n.id === 'odawara')];
  const P = await center(stray[0]); const Q = await center(stray[1]);
  await page.mouse.click(P.x, P.y); await page.mouse.click(Q.x, Q.y); await liftPen();
  const withStray = (await state()).edges;
  const mid = { x: P.x + (Q.x - P.x) * 0.43, y: P.y + (Q.y - P.y) * 0.43 };
  await page.mouse.click(mid.x, mid.y);
  s = await state();
  check(withStray === tree.length + 4 && s.edges === tree.length + 3, `stray line drawn (${withStray}) and lifted (${s.edges})`);

  // 5. Shot of the drawing phase once the mold is under way (default 10x: about 50 s for 8 hours).
  await waitFor(page, () => window.__BEAT__.beat.moldHours.value >= 8, 300000, errors);
  check(!(await state()).mold, 'the mold is still growing when the network is handed in');
  await page.mouse.move(10, 10);
  await sleep(800);
  await shot(page, 'qa/shots/m4/beat-1-drawing.png');

  // 6. Hand in, run the mold to hour 26 at max speed.
  await page.getByRole('button', { name: /Hand in my network/ }).click();
  s = await state();
  check(s.phase === 'sealed' || s.phase === 'results', `network handed in (phase ${s.phase})`);
  if (s.phase === 'sealed') {
    await page.getByRole('button', { name: /Fast forward the mold/ }).click();
    check(await page.evaluate(() => window.__BEAT__.beat.fastForwarding.value || window.__BEAT__.beat.phase.value === 'results'), 'fast forward running');
  }
  const t0 = Date.now();
  await waitFor(page, () => !!document.querySelector('[data-beat-results]') && window.__BEAT__.beat.phase.value === 'results', 600000, errors);
  console.log(`mold reached its result ${((Date.now() - t0) / 1000).toFixed(1)} s after the hand-in`);

  // 7. The plate shows both scores on all three axes.
  const vals = await page.evaluate(() => {
    const q = (sel) => document.querySelector(sel)?.textContent ?? '';
    const r = window.__BEAT__.beat.result.value;
    return {
      you: ['tl', 'md', 'ft'].map((m) => q(`[data-you="${m}"]`)), mold: ['tl', 'md', 'ft'].map((m) => q(`[data-mold="${m}"]`)),
      verdict: q('.bl-bm-verdict'), figs: document.querySelectorAll('[data-beat-results] .bl-bm-figsvg').length,
      reached: r?.mold.reached, step: r?.mold.step, connected: r?.you.connected,
    };
  });
  console.log(JSON.stringify(vals));
  result.values = vals;
  const num = (v) => Number.isFinite(Number(v)) && v !== '';
  check(vals.you.every(num), `your scores shown: TL ${vals.you[0]}, MD ${vals.you[1]}, FT ${vals.you[2]}`);
  check(vals.mold.every(num), `mold scores shown: TL ${vals.mold[0]}, MD ${vals.mold[1]}, FT ${vals.mold[2]} (${vals.reached} of 36 towns)`);
  check(vals.step === 6000, `mold read at the detector's step: ${vals.step}`);
  check(/beat the mold|mold wins/i.test(vals.verdict), `verdict stamp: "${vals.verdict}"`);
  check(vals.figs === 2, 'two network figures on the plate');
  await sleep(900);
  await shot(page, 'qa/shots/m4/beat-2-results.png');

  const errs = errors.filter((x) => !x.includes('404'));
  check(errs.length === 0, `no console errors${errs.length ? `: ${errs.slice(0, 5).join(' | ')}` : ''}`);
}, { width: 2560, height: 1440 });

console.log(fail.length ? `play-beat: ${fail.length} FAILED` : 'play-beat: all checks passed');
mkdirSync('qa/results', { recursive: true });
writeFileSync('qa/results/play-beat.json', JSON.stringify({ ...result, ok: fail.length === 0 }, null, 2));
process.exit(fail.length ? 1 : 0);
