// `npm run qa:sim`: runs every harness scenario (qa/scenarios/*.json) for each
// of its seeds in real Chrome on the NVIDIA adapter, and collects the results.
//
//   node tools/qa/sim.mjs [--scenario <name>] [--seed <n>] [--timeout <ms>]
//
// - Starts its own Vite dev server (Vite JS API) on a free port from 5201 up,
//   so it never collides with a dev server already running on 5199.
// - Each scenario/seed is one fresh page: index.html?harness=<name>&seed=<n>&speed=max
// - A run fails on: detector failure, any error in the result, any console
//   error / page error / failed request, or no result before the timeout.
// - Pass rule: a scenario with exactly 5 seeds passes when 4 of 5 pass
//   (emergent phenomena, STUDIO_PIPELINE 6.1); otherwise every seed must pass.
// - Writes qa/results/<scenario>-seed<n>.json and qa/results/summary.json.
// - Exits 1 on any failure.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createServer } from 'vite';
import { assertAdapter, launchChrome, openPage } from './browser.mjs';

const ROOT = resolve(import.meta.dirname, '..', '..');
const SCEN_DIR = join(ROOT, 'qa', 'scenarios');
const OUT_DIR = join(ROOT, 'qa', 'results');
const DEFAULT_TIMEOUT_MS = 120_000;

function parseArgs(argv) {
  const out = { scenario: null, seed: null, timeout: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const v = argv[i + 1];
    if (a === '--scenario') { out.scenario = v; i++; }
    else if (a === '--seed') { out.seed = Number(v); i++; }
    else if (a === '--timeout') { out.timeout = Number(v); i++; }
    else if (a === '--help' || a === '-h') {
      console.log('usage: node tools/qa/sim.mjs [--scenario <name>] [--seed <n>] [--timeout <ms>]');
      process.exit(0);
    } else {
      throw new Error(`unknown argument: ${a}`);
    }
  }
  return out;
}

function loadScenarios(only) {
  const files = readdirSync(SCEN_DIR).filter((f) => f.endsWith('.json')).sort();
  const list = [];
  for (const f of files) {
    const name = f.slice(0, -5);
    if (only && name !== only) continue;
    const json = JSON.parse(readFileSync(join(SCEN_DIR, f), 'utf8'));
    const seeds = Array.isArray(json.seeds) && json.seeds.length > 0 ? json.seeds : [1];
    list.push({ name, seeds, timeoutMs: json.timeoutMs ?? DEFAULT_TIMEOUT_MS });
  }
  if (only && list.length === 0) throw new Error(`no scenario named "${only}" in qa/scenarios`);
  if (list.length === 0) throw new Error('qa/scenarios has no *.json scenarios');
  return list;
}

/** 4 of 5 when there are exactly 5 seeds, otherwise all. */
export function requiredPasses(seedCount) {
  return seedCount === 5 ? 4 : seedCount;
}

function fmt(v, digits = 0) {
  return typeof v === 'number' && Number.isFinite(v) ? v.toFixed(digits) : '-';
}

async function runOne(browser, baseUrl, scenario, seed, timeoutMs) {
  const url = `${baseUrl}?harness=${encodeURIComponent(scenario)}&seed=${seed}&speed=max`;
  const t0 = Date.now();
  const { page, errors, logs, context } = await openPage(browser, url);
  let result = null;
  try {
    await page.waitForFunction(() => window.__HARNESS_RESULT__ !== undefined, null, { timeout: timeoutMs, polling: 100 });
    result = await page.evaluate(() => window.__HARNESS_RESULT__);
  } catch (e) {
    errors.push(`timeout: no __HARNESS_RESULT__ after ${timeoutMs} ms (${e.message.split('\n')[0]})`);
  }
  // Let any trailing console errors land before judging.
  await page.waitForTimeout(100);
  await context.close();

  const runErrors = [...(result?.errors ?? []), ...errors];
  const record = {
    ...(result ?? { scenario, seed, passed: false, detectors: [], timings: {}, adapter: null, errors: [] }),
    errors: runErrors,
    pageErrors: errors,
    passed: Boolean(result?.passed) && runErrors.length === 0,
    wallMs: Date.now() - t0,
    url,
  };
  if (!record.passed) record.consoleTail = logs.slice(-30);
  writeFileSync(join(OUT_DIR, `${scenario}-seed${seed}.json`), `${JSON.stringify(record, null, 2)}\n`);
  return record;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const scenarios = loadScenarios(args.scenario);
  mkdirSync(OUT_DIR, { recursive: true });

  const server = await createServer({
    root: ROOT,
    logLevel: 'warn',
    clearScreen: false,
    server: { port: Number(process.env.BRAINLESS_QA_PORT ?? 5201), strictPort: false, host: '127.0.0.1', hmr: false },
  });
  await server.listen();
  const baseUrl = server.resolvedUrls?.local?.[0] ?? `http://127.0.0.1:${server.config.server.port}/`;
  console.log(`qa:sim: vite at ${baseUrl}`);

  let browser;
  const summary = { startedAt: new Date().toISOString(), adapter: null, scenarios: [], passed: false };
  try {
    browser = await launchChrome();
    // Adapter gate once, on the plain game page, before any scenario runs.
    // A cold Vite server can time out or fail the first load while it optimizes deps: try again.
    let probe = null;
    for (let i = 0; i < 3 && !probe; i++) probe = await openPage(browser, baseUrl).catch((e) => { console.log(`probe load retry: ${String(e).split(String.fromCharCode(10))[0]}`); return null; });
    if (!probe) throw new Error('could not load the game page');
    const adapter = await assertAdapter(probe.page, { requireNvidia: true });
    summary.adapter = { vendor: adapter.vendor, architecture: adapter.architecture, device: adapter.device, description: adapter.description };
    await probe.context.close();

    for (const s of scenarios) {
      const seeds = args.seed !== null ? [args.seed] : s.seeds;
      const timeoutMs = args.timeout ?? s.timeoutMs;
      const runs = [];
      for (const seed of seeds) {
        const r = await runOne(browser, baseUrl, s.name, seed, timeoutMs);
        runs.push(r);
        const d = r.detectors?.map((x) => `${x.id}=${x.passed ? 'ok' : 'FAIL'}`).join(' ') ?? '';
        console.log(`  ${r.passed ? 'PASS' : 'FAIL'} ${s.name} seed ${seed} (${r.wallMs} ms) ${d}${r.passed ? '' : `\n    ${r.errors.slice(0, 3).join('\n    ') || r.detectors?.find((x) => !x.passed)?.detail || ''}`}`);
      }
      const passes = runs.filter((r) => r.passed).length;
      const required = requiredPasses(seeds.length);
      summary.scenarios.push({
        scenario: s.name,
        seeds,
        passes,
        required,
        rule: seeds.length === 5 ? '4 of 5' : 'all',
        passed: passes >= required,
        runs: runs.map((r) => ({
          seed: r.seed, passed: r.passed, wallMs: r.wallMs,
          ticks: r.ticksRun ?? null, ticksPerSecond: r.timings?.ticksPerSecond ?? null,
          maxChunkMs: r.timings?.maxChunkMs ?? null, errors: r.errors.length,
        })),
      });
    }
  } finally {
    await browser?.close();
    await server.close();
  }

  summary.passed = summary.scenarios.length > 0 && summary.scenarios.every((s) => s.passed);
  summary.finishedAt = new Date().toISOString();
  writeFileSync(join(OUT_DIR, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);

  console.log('');
  console.log('scenario              seed  result  ticks   ticks/s    maxChunkMs  wall ms');
  for (const s of summary.scenarios) {
    for (const r of s.runs) {
      console.log(`${s.scenario.padEnd(20)}  ${String(r.seed).padStart(4)}  ${(r.passed ? 'PASS' : 'FAIL').padEnd(6)}  ${fmt(r.ticks).padStart(5)}  ${fmt(r.ticksPerSecond).padStart(9)}  ${fmt(r.maxChunkMs, 1).padStart(10)}  ${String(r.wallMs).padStart(7)}`);
    }
    console.log(`${s.scenario.padEnd(20)}  => ${s.passed ? 'PASS' : 'FAIL'} (${s.passes}/${s.seeds.length} passed, rule ${s.rule})`);
  }
  console.log(`\nqa:sim ${summary.passed ? 'PASS' : 'FAIL'}; results in qa/results/`);
  return summary.passed ? 0 : 1;
}

main().then((code) => process.exit(code), (e) => {
  console.error(`qa:sim error: ${e?.stack ?? e}`);
  process.exit(1);
});
