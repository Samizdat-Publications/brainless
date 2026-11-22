// Showcase film capture (docs/SHOWCASE-PLAN.md, samizdat-site SHOWCASE-MEDIA.md): renders scenes from the
// real look build frame by frame on a virtual clock (fixed sim steps and camera per frame, no wall-clock
// timing), saves JPEG sequences, then tools/showcase/cut.mjs encodes the film and the poster.
//   node tools/showcase/film.mjs [scene ...]     scenes: front, tokyo, bench (default all)
// Frames land in assets/build/showcase/<scene>/f0000.jpg (gitignored).
import { mkdirSync, rmSync } from 'node:fs';
import { withLook, runActions } from '../qa/look.mjs';

const FPS = 30;
const SECONDS = 4.2; // a little over 4 s so the cut has room
const lerp = (a, b, t) => a + (b - a) * t;
const ease = (t) => t * t * (3 - 2 * t);

const SCENES = {
  // A radial colony: veins converging into glowing trunks, the fan front spreading; slow push in.
  front: {
    query: 'preset=growth&seed=3&ov=&results=0',
    setup: [{ run: 820 }, { grain: true }],
    view: 'macro', lb: false,
    cam: (t) => ({ z: lerp(2.8, 3.3, ease(t)), x: lerp(-0.21, -0.215, t), y: lerp(0.075, 0.07, t) }),
    spf: 2,
  },
  // Tokyo's finished network on dark agar, the sea and Tokyo Bay lit; slow push in over Kanto.
  tokyo: {
    query: 'preset=tokyo&seed=2&ov=&results=0',
    setup: [{ run: 6000 }],
    view: 'macro', lb: false,
    cam: (t) => ({ z: lerp(1.18, 1.3, ease(t)), x: lerp(0.035, 0.025, t), y: lerp(0.0, 0.01, t) }),
    spf: 1,
  },
  // The dish on the bench at night: lamp, rain on the window, the network spreading.
  bench: {
    query: 'preset=growth&seed=3&ov=&results=0',
    setup: [{ run: 1500 }],
    view: 'bench', lb: false,
    cam: () => null,
    spf: 3,
  },
};

const want = process.argv.slice(2);
for (const [name, s] of Object.entries(SCENES)) {
  if (want.length && !want.includes(name)) continue;
  const dir = `assets/build/showcase/${name}`;
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  await withLook(s.query, async (page, errors) => {
    await runActions(page, s.setup);
    await page.evaluate(([v, lb]) => { const L = window.__LOOK__; L.setView(v, true); L.setLightBox(lb, true); L.simRate = null; L.paused = false; }, [s.view, s.lb]);
    const c0 = s.cam(0);
    if (c0) await page.evaluate((c) => window.__LOOK__.setZoom(c.z, c.x, c.y, true), c0);
    await page.evaluate((n) => { window.__LOOK__.spf = n; }, s.spf);
    await page.evaluate(() => window.__LOOK__.frames(45, 1 / 30)); // settle exposure, DOF and the gel EMA
    const n = Math.round(FPS * SECONDS);
    for (let i = 0; i < n; i++) {
      const c = s.cam(i / (n - 1));
      if (c) await page.evaluate((cc) => window.__LOOK__.setZoom(cc.z, cc.x, cc.y, true), c);
      await page.evaluate(() => window.__LOOK__.frames(1, 1 / 30));
      await page.locator('#c').screenshot({ path: `${dir}/f${String(i).padStart(4, '0')}.jpg`, type: 'jpeg', quality: 95 });
    }
    console.log(name, 'frames', n, errors.length ? `console: ${errors.slice(0, 2).join(' | ')}` : 'clean');
  });
}
