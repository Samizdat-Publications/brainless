// Captures a still of the spike scene: node tools/qa/shot-spike.mjs "<extra query>" <out.png>
import { createServer } from 'vite';
import { launchChrome, openPage } from './browser.mjs';
const extra = process.argv[2] ?? '';
const out = process.argv[3] ?? 'qa/shots/m0-spike-scene.png';
const server = await createServer({ server: { port: 5203, strictPort: false, host: '127.0.0.1', hmr: false }, logLevel: 'error' });
await server.listen();
const base = server.resolvedUrls.local[0].replace(/\/$/, '');
const b = await launchChrome();
try {
  const { page } = await openPage(b, `${base}/spike/scene.html?test=perf&frames=30&w=2560&h=1440&${extra}`, { width: 2560, height: 1440 });
  await page.waitForFunction(() => window.__SPIKE_RESULT__ !== undefined, null, { timeout: 240000 });
  await page.evaluate(() => document.getElementById('status')?.remove());
  await page.locator('#c').screenshot({ path: out });
  console.log(`saved ${out}`);
} finally {
  await b.close();
  await server.close();
}
