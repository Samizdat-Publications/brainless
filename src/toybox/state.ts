// Toy box UI state (signals). The controller (controller.ts) acts on these; the drawer edits them.
import { signal } from '@preact/signals';
import type { FilterId, TiltDir, ToyId } from './toys.ts';

export const toybox = {
  /** Drawer open (Sandbox only). Starts closed: only its lid shows above the tray (critic r00). */
  open: signal(false),
  /** Toy in hand, or null. Picking up a tray tool puts the toy down, and the other way round. */
  toy: signal<ToyId | null>(null),
  /** Laser filter. */
  filter: signal<FilterId>('blue'),
  /** Dish tilt: downhill direction and strength (0 = level, 1 gentle, 2 steep). */
  tilt: signal<{ dir: TiltDir; strength: number }>({ dir: 'right', strength: 0 }),
  /** Toys on the dish (the drawer's count and the Clear button). */
  count: signal(0),
  /** Increments on every placement (the drawer flashes the active toy). */
  uses: signal(0),
};
