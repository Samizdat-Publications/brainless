// Per-mode furniture for the HUD (POLISH_BACKLOG E8): which overlay pills a dish offers and how a tool
// is described on it. A mode (an experiment level, Map Lab) sets this when its dish starts and clears it
// when it leaves; the tray itself only ever shows the tools hud.toolsAllowed lists.
import { signal } from '@preact/signals';
import type { PillId, ToolId } from '../../app/state.ts';

export interface TrayConfig {
  /** Overlay pills this dish offers (null: every pill the dish can draw). */
  pills: readonly PillId[] | null;
  /** Tray hint verb per tool ("place a food block at an exit"), replacing the generic one. */
  verbs: Partial<Record<ToolId, string>>;
  /** Tooltip per tool, replacing the generic one. */
  tips: Partial<Record<ToolId, string>>;
}

export const NO_TRAY_CONFIG: TrayConfig = { pills: null, verbs: {}, tips: {} };
export const trayConfig = signal<TrayConfig>(NO_TRAY_CONFIG);
