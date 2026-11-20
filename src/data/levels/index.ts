// The campaign's level definitions (DESIGN section 5), levels 1 to 9. Levels 5 to 9 are `pending`
// until their scenarios and detectors (D4 to D8) land. Shapes and the
// validator are in ./types.ts.
import level1 from './level1.json';
import level2 from './level2.json';
import level3 from './level3.json';
import level4 from './level4.json';
import level5 from './level5.json';
import level6 from './level6.json';
import level7 from './level7.json';
import level8 from './level8.json';
import level9 from './level9.json';
import type { LevelDef } from './types';

export * from './types';

export const LEVELS: readonly LevelDef[] = [level1, level2, level3, level4, level5, level6, level7, level8, level9] as unknown as LevelDef[];

export function levelById(id: string): LevelDef | undefined {
  return LEVELS.find((l) => l.id === id);
}
