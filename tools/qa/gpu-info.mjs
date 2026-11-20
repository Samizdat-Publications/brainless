// `npm run qa:gpu`: prints the WebGPU adapter Chrome picks in both launch modes.
// Uses about:blank's secure-context sibling (a data URL is not secure), so it serves nothing.
import { launchChrome, launchChromeLowPower, assertAdapter } from './browser.mjs';
import { createServer } from 'node:http';

const server = createServer((_q, r) => { r.writeHead(200, { 'content-type': 'text/html' }); r.end('<!doctype html><title>gpu</title>'); });
await new Promise((res) => server.listen(0, '127.0.0.1', res));
const url = `http://127.0.0.1:${server.address().port}/`;
let code = 0;
for (const [name, launch, requireNvidia] of [['high-performance', launchChrome, true], ['low-power', launchChromeLowPower, false]]) {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.goto(url);
    console.log(`--- ${name}`);
    const info = await assertAdapter(page, { requireNvidia });
    console.log(`features: ${info.features.join(', ')}`);
  } catch (e) {
    console.error(`${name}: ${e.message}`);
    if (requireNvidia) code = 1;
  } finally {
    await browser.close();
  }
}
server.close();
process.exitCode = code;
