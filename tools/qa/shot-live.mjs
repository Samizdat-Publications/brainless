// Runs spike/live.html in batch mode and saves a screenshot plus the status JSON.
// node tools/qa/shot-live.mjs "<query>" <out.png>
import { createServer } from 'vite';
import { writeFileSync } from 'node:fs';
import { launchChrome, openPage } from './browser.mjs';
const query = process.argv[2] ?? 'steps=2000';
const out = process.argv[3] ?? 'qa/shots/live.png';
const server = await createServer({ server: { port: 5204, strictPort: false, host: '127.0.0.1', hmr: false }, logLevel: 'error' });
await server.listen();
const base = server.resolvedUrls.local[0].replace(/\/$/, '');
const b = await launchChrome();
try {
  const { page, errors } = await openPage(b, `${base}/spike/live.html?${query}`, { width: 1100, height: 1100 });
  await page.waitForFunction(() => window.__LIVE_DONE__ !== undefined, null, { timeout: 600000, polling: 500 });
  const res = await page.evaluate(() => window.__LIVE_DONE__);
  await page.locator('#c').screenshot({ path: out });
  writeFileSync(out.replace(/\.png$/, '.json'), JSON.stringify({ ...res, consoleErrors: errors }, null, 2));
  if (res.history) for (const h of res.history) console.log('  ' + h.slice(0, 160));
  console.log(res.info ?? res.error);
  if (errors.length) console.log('console errors:', errors.slice(0, 5).join(' | '));
  if (res.errors?.length) console.log('gpu errors:', res.errors.slice(0, 5).join(' | '));
} finally {
  await b.close();
  await server.close();
}
