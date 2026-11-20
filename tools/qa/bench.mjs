// `npm run qa:bench`: M0 spike runner. Starts its own Vite server, opens the
// spike pages in installed Chrome on the NVIDIA adapter, and collects
// window.__SPIKE_RESULT__ into qa/results/spike/.
// Usage:
//   node tools/qa/bench.mjs                 full matrix (raw bench, three perf, frame-ID, mip)
//   node tools/qa/bench.mjs --only <name>   one run by name (see RUNS below)
//   node tools/qa/bench.mjs --soak [sec]    the soak test (default 600 s)
import { createServer } from 'vite';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launchChrome, openPage, assertAdapter } from './browser.mjs';

const OUT = join(process.cwd(), 'qa', 'results', 'spike');
mkdirSync(OUT, { recursive: true });

const RUNS = [
  { name: 'raw-1M-even', page: 'bench', q: 'agents=1000000&start=even' },
  { name: 'raw-1M-clustered', page: 'bench', q: 'agents=1000000&start=clustered' },
  { name: 'raw-2M-even', page: 'bench', q: 'agents=2000000&start=even' },
  { name: 'raw-2M-clustered', page: 'bench', q: 'agents=2000000&start=clustered' },
  { name: 'raw-4M-even', page: 'bench', q: 'agents=4000000&start=even' },
  { name: 'raw-4M-clustered', page: 'bench', q: 'agents=4000000&start=clustered' },
  { name: 'three-1M-perf', page: 'scene', q: 'test=perf&agents=1000000&start=even' },
  { name: 'three-1M-nopost', page: 'scene', q: 'test=perf-nopost&agents=1000000&start=even' },
  { name: 'three-2M-perf', page: 'scene', q: 'test=perf&agents=2000000&start=even' },
  { name: 'three-1M-alpha0', page: 'scene', q: 'test=perf&agents=1000000&alpha=0' },
  { name: 'three-1M-noglass', page: 'scene', q: 'test=perf&agents=1000000&glass=0' },
  { name: 'three-1M-alpha0-noglass', page: 'scene', q: 'test=perf&agents=1000000&alpha=0&glass=0' },
  { name: 'three-1M-free', page: 'scene', q: 'test=perf&agents=1000000&pace=0&ts=0' },
  { name: 'three-1M-nopost-free', page: 'scene', q: 'test=perf-nopost&agents=1000000&pace=0&ts=0' },
  { name: 'three-1M-free-vsync', page: 'scene', q: 'test=perf&agents=1000000&pace=0&ts=0' },
  { name: 'frameid', page: 'scene', q: 'test=frameid' },
  { name: 'mip', page: 'scene', q: 'test=mip' },
];

const argv = process.argv.slice(2);
const only = argv.includes('--only') ? argv[argv.indexOf('--only') + 1] : null;
const soakIdx = argv.indexOf('--soak');
let runs = only ? RUNS.filter((r) => r.name === only) : RUNS;
if (soakIdx >= 0) {
  const sec = Number(argv[soakIdx + 1]) || 600;
  runs = [{ name: 'soak', page: 'scene', q: `test=soak&soak=${sec}`, timeoutMs: (sec + 180) * 1000 }];
}
if (runs.length === 0) { console.error(`no run named ${only}`); process.exit(2); }

const server = await createServer({ server: { port: 5202, strictPort: false, host: '127.0.0.1', hmr: false }, logLevel: 'error' });
await server.listen();
const base = server.resolvedUrls.local[0].replace(/\/$/, '');
const browser = await launchChrome();
const summary = {};
let failed = false;
try {
  for (const run of runs) {
    const url = `${base}/spike/${run.page}.html?${run.q}`;
    process.stdout.write(`${run.name} ... `);
    const { page, errors, context } = await openPage(browser, url, { width: 2600, height: 1500 });
    try {
      await assertAdapter(page, { requireNvidia: true });
      await page.waitForFunction(() => window.__SPIKE_RESULT__ !== undefined, null, { timeout: run.timeoutMs ?? 300_000, polling: 500 });
      const result = await page.evaluate(() => window.__SPIKE_RESULT__);
      result.consoleErrors = errors;
      writeFileSync(join(OUT, `${run.name}.json`), JSON.stringify(result, null, 2));
      summary[run.name] = result;
      const bad = result.error || errors.length > 0 || (result.errors?.length ?? 0) > 0 || result.result?.passed === false;
      if (bad) failed = true;
      console.log(bad ? `FAIL ${result.error ?? ''} ${errors.slice(0, 3).join(' | ')}` : 'ok');
    } catch (e) {
      failed = true;
      console.log(`FAIL ${e.message}`);
      summary[run.name] = { error: e.message, consoleErrors: errors };
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
  await server.close();
}
writeFileSync(join(OUT, soakIdx >= 0 ? 'soak-summary.json' : only ? `summary-${only}.json` : 'summary.json'), JSON.stringify(summary, null, 2));
process.exitCode = failed ? 1 : 0;
