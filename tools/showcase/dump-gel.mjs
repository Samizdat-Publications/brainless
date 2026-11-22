// Dumps the gel coverage grid of a grown look-build dish to assets/build/showcase/gel-<name>.bin
// (Float32, w x w, with a JSON header file), for the showcase model (tools/blender/build_network_model.py).
//   node tools/showcase/dump-gel.mjs <name> "<look query>" <steps>
import { Buffer } from 'node:buffer';
import { mkdirSync, writeFileSync } from 'node:fs';
import { withLook, runActions } from '../qa/look.mjs';
const [name = 'tokyo', query = 'preset=tokyo&seed=2&ov=&results=0', steps = '6000'] = process.argv.slice(2);
mkdirSync('assets/build/showcase', { recursive: true });
await withLook(query, async (page) => {
  await runActions(page, [{ run: Number(steps) }, { frames: 60, dt: 1 / 30 }]);
  const r = await page.evaluate(async () => {
    const g = await window.__LOOK__.gelGrid();
    const foods = window.__LOOK__.sim.food.map((f) => [f.x / window.__LOOK__.sim.size, f.y / window.__LOOK__.sim.size, f.r / window.__LOOK__.sim.size]);
    return { w: g.w, data: Array.from(g.grid, (v) => Math.round(v * 1000)), foods };
  });
  writeFileSync(`assets/build/showcase/gel-${name}.bin`, Buffer.from(new Float32Array(r.data.map((v) => v / 1000)).buffer));
  writeFileSync(`assets/build/showcase/gel-${name}.json`, JSON.stringify({ w: r.w, foods: r.foods }));
  console.log(name, 'grid', r.w, 'foods', r.foods.length);
});
