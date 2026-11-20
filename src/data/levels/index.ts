// The campaign's level definitions (DESIGN section 5), levels 1 to 4 so far. Shapes and the
// validator are in ./types.ts.
import level1 from './level1.json';
import level2 from './level2.json';
import level3 from './level3.json';
import level4 from './level4.json';
import type { LevelDef } from './types';

export * from './types';

export const LEVELS: readonly LevelDef[] = [level1, level2, level3, level4] as unknown as LevelDef[];

export function levelById(id: string): LevelDef | undefined {
  return LEVELS.find((l) => l.id === id);
}
