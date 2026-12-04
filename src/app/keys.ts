// Game key bindings (M8 S3) over the generic core rebinding (src/core/input). Escape is fixed: it always
// steps back (tool down, microscope out, menu page back, back to the notebook).
import { signal } from '@preact/signals';
import { KeyBindings, browserStorage, keyLabel } from '../core/input/index.ts';
import type { ToolId } from './state.ts';

export type GameAction =
  | 'tweezers' | 'pipette' | 'projector' | 'salt' | 'scalpel' | 'tablets' | 'bridge' | 'fuse' | 'env' | 'strain' | 'dye'
  | 'viewBench' | 'viewMacro' | 'microscope' | 'lightBox' | 'pause';

export const DEFAULT_KEYS: Record<GameAction, string[]> = {
  tweezers: ['q'], pipette: ['w'], projector: ['e'], salt: ['r'], scalpel: ['t'], tablets: ['y'], bridge: ['u'], fuse: ['i'], env: ['o'], strain: ['p'], dye: ['a'],
  viewBench: ['1'], viewMacro: ['2'], microscope: ['3', 'm'], lightBox: ['l'], pause: [' '],
};

/** Settings page rows, in order, with plain names. */
export const ACTION_LABELS: readonly { id: GameAction; label: string }[] = [
  { id: 'viewBench', label: 'Bench view' }, { id: 'viewMacro', label: 'Macro view' }, { id: 'microscope', label: 'Microscope' },
  { id: 'lightBox', label: 'Light box' }, { id: 'pause', label: 'Pause and resume' },
  { id: 'tweezers', label: 'Tweezers (oats)' }, { id: 'tablets', label: 'Food tablets' }, { id: 'pipette', label: 'Pipette (water)' },
  { id: 'projector', label: 'Light projector' }, { id: 'salt', label: 'Salt' }, { id: 'bridge', label: 'Bitter bridge' },
  { id: 'scalpel', label: 'Scalpel' }, { id: 'fuse', label: 'Fuse' }, { id: 'dye', label: 'Dye' },
  { id: 'env', label: 'Environment controller' }, { id: 'strain', label: 'Strain selector' },
];

export const TOOL_ACTIONS: readonly ToolId[] = ['tweezers', 'pipette', 'projector', 'salt', 'scalpel', 'tablets', 'bridge', 'fuse', 'env', 'strain', 'dye'];

/** localStorage slot for the player's bindings (only the changes from the defaults are stored). */
const BINDINGS_SLOT = ['brainless', 'keys', 'v1'].join('.');
export const keys = new KeyBindings<GameAction>(DEFAULT_KEYS, BINDINGS_SLOT, browserStorage());
/** Bumps on every rebind, so hint labels re-render. */
export const keysVersion = signal(0);
keys.onChange(() => { keysVersion.value++; });

/** The hint label of an action's primary key ('Q', 'Space'). */
export function keyHint(a: GameAction): string { void keysVersion.value; return keyLabel(keys.primary(a)); }
