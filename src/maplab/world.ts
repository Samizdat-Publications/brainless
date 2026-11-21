// Lazy loader for the Map Lab global dataset (src/data/world, built by tools/data/build-world.ts).
// Loaded only when Map Lab opens, so the campaign bundle stays small.
import type { WorldData } from './region.ts';

let pending: Promise<WorldData> | null = null;

export function loadWorld(): Promise<WorldData> {
  pending ??= (async () => {
    const [cities, land, lakes, roads, clips, elevUrl] = await Promise.all([
      import('../data/world/cities.json'), import('../data/world/land.json'), import('../data/world/lakes.json'),
      import('../data/world/roads.json'), import('../data/world/clips.json'), import('../data/world/elev.bin?url'),
    ]);
    const res = await fetch(elevUrl.default);
    if (!res.ok) throw new Error(`elevation grid: HTTP ${res.status}`);
    return {
      cities: cities.default as unknown as WorldData['cities'],
      land: land.default as number[][], lakes: lakes.default as number[][], roads: roads.default as number[][],
      clips: clips.default as Record<string, number[]>,
      elev: new Uint8Array(await res.arrayBuffer()),
    };
  })();
  return pending;
}
