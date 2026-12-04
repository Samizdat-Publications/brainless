// Shared Playwright launcher for every QA tool (qa:sim, qa:bench, qa:shots, qa:perf).
// Ported from Golden Record's tools/harness/browser.mjs.
// - Uses the INSTALLED Chrome (channel 'chrome'); never run `playwright install`,
//   the bundled Chromium does not spawn on this PC (DECISIONS D-001).
// - Real GPU flags. High-tier runs must land on the NVIDIA adapter; a software
//   adapter (SwiftShader, WARP) is always a hard failure.
// - BRAINLESS_HEADED=1 shows the window; BRAINLESS_BROWSER=msedge uses Edge.
// - BRAINLESS_VSYNC=1 keeps vsync and the frame-rate limit (real-display frame pacing; use with HEADED).
import { chromium } from 'playwright';

const GPU_ARGS = [
  '--ignore-gpu-blocklist',
  '--enable-unsafe-webgpu',
  '--enable-features=Vulkan',
  '--autoplay-policy=no-user-gesture-required',
  '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding',
  '--disable-background-timer-throttling',
  '--disable-frame-rate-limit',
  '--disable-gpu-vsync',
];

function gpuArgs() {
  if (process.env.BRAINLESS_VSYNC !== '1') return GPU_ARGS;
  return GPU_ARGS.filter((a) => a !== '--disable-frame-rate-limit' && a !== '--disable-gpu-vsync');
}

function channel() {
  return process.env.BRAINLESS_BROWSER === 'msedge' ? 'msedge' : 'chrome';
}

function headless() {
  return process.env.BRAINLESS_HEADED !== '1';
}

/** Installed Chrome on the high-performance adapter (the RTX 5070 Ti Laptop GPU on this PC). */
export function launchChrome(opts = {}) {
  const head = opts.headed ? false : headless();
  const drop = new Set(opts.dropArgs ?? []);
  return chromium.launch({ channel: channel(), headless: head, args: [...gpuArgs().filter((a) => !drop.has(a)), '--force_high_performance_gpu', ...(opts.args ?? [])] });
}

/**
 * Installed Chrome with a persistent profile in `dir` (the GPU shader disk cache survives between
 * launches, as it does for a real player's second visit). Returns a BrowserContext.
 */
export function launchChromePersistent(dir, opts = {}) {
  return chromium.launchPersistentContext(dir, {
    channel: channel(), headless: headless(), args: [...gpuArgs(), '--force_high_performance_gpu'],
    viewport: { width: opts.width ?? 1920, height: opts.height ?? 1080 }, deviceScaleFactor: 1,
  });
}

/**
 * Installed Chrome on the LOW-POWER adapter (the Intel Arc iGPU on this PC), the Medium-tier
 * "decent laptop" stand-in. Chrome on Windows ignores the JS powerPreference; --force_low_power_gpu
 * with --use-angle=d3d11 yields the Intel adapter (verified in Golden Record and Excavator Sim).
 */
export function launchChromeLowPower() {
  return chromium.launch({ channel: channel(), headless: headless(), args: [...gpuArgs(), '--force_low_power_gpu', '--use-angle=d3d11'] });
}

/**
 * Opens a URL in a fresh page and collects console errors.
 * @param {import('playwright').Browser} browser
 * @param {string} url
 * @param {{ width?: number, height?: number }} [opts]
 */
export async function openPage(browser, url, opts = {}) {
  const context = await browser.newContext({
    viewport: { width: opts.width ?? 1440, height: opts.height ?? 900 },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  const errors = [];
  const logs = [];
  page.on('console', (m) => {
    const text = m.text();
    logs.push(`${m.type()}: ${text.slice(0, 500)}`);
    if (m.type() !== 'error') return;
    if (/^WebSocket connection to 'ws:\/\/127\.0\.0\.1:\d+\/.*' failed/.test(text)) return;
    if (/\[vite\]/.test(text)) return;
    errors.push(`console.error: ${text.slice(0, 500)}`);
  });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('requestfailed', (r) => errors.push(`requestfailed: ${r.url().slice(0, 200)}`));
  // Localhost page loads on this PC sometimes fail with ERR_CONNECTION_TIMED_OUT under load; one flake
  // must not end a long QA batch, so a failed navigation is retried twice.
  for (let attempt = 1; ; attempt++) {
    try { await page.goto(url, { waitUntil: 'load' }); break; } catch (e) {
      if (attempt >= 3 || !/ERR_CONNECTION|Timeout|ERR_EMPTY_RESPONSE/.test(String(e?.message))) throw e;
      console.log(`openPage: ${String(e.message).split(/\r?\n/)[0]}; retry ${attempt} of 2`);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  return { page, errors, logs, context };
}

/**
 * Reads the WebGPU adapter in the page and fails loudly on a software adapter.
 * With `requireNvidia`, also fails unless the vendor is NVIDIA (High-tier runs).
 * @param {import('playwright').Page} page
 * @param {{ requireNvidia?: boolean }} [opts]
 */
export async function assertAdapter(page, opts = {}) {
  const info = await page.evaluate(async () => {
    if (!navigator.gpu) return { ok: false, reason: 'navigator.gpu missing' };
    const a = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!a) return { ok: false, reason: 'requestAdapter returned null' };
    const i = a.info;
    return {
      ok: true,
      vendor: i.vendor, architecture: i.architecture, device: i.device, description: i.description,
      isFallbackAdapter: Boolean(i.isFallbackAdapter),
      features: [...a.features].sort(),
    };
  });
  if (!info.ok) throw new Error(`WebGPU unavailable: ${info.reason}`);
  const blob = `${info.vendor} ${info.architecture} ${info.device} ${info.description}`;
  console.log(`GPUAdapterInfo: vendor=${info.vendor} arch=${info.architecture} device=${info.device} desc=${info.description} fallback=${info.isFallbackAdapter}`);
  if (info.isFallbackAdapter || /swiftshader|warp|llvmpipe|software|basic render/i.test(blob)) {
    throw new Error(`Software GPU adapter detected (${blob}); refusing to run.`);
  }
  if (opts.requireNvidia && !/nvidia/i.test(blob)) {
    throw new Error(`High-tier run requires the NVIDIA adapter, got: ${blob}`);
  }
  return info;
}
