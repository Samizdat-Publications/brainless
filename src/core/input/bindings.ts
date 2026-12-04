// Key rebinding (core 1.3.0). Generic: the game names its actions and their default keys; this module
// owns the current map, the lookup from a KeyboardEvent, conflict handling and persistence. Nothing
// here knows any game's actions.
//
// Keys are stored as normalized KeyboardEvent.key values: single characters lower-cased ('q', '1'),
// ' ' as 'Space', named keys as the browser spells them ('ArrowUp', 'Tab'). An action may have more
// than one key (a primary and alternates); rebinding replaces the primary and keeps the alternates
// unless they collide.

/** Normalizes a KeyboardEvent.key (or a stored key) to the binding form. */
export function normalizeKey(key: string): string {
  if (key === ' ' || key === 'Spacebar') return 'Space';
  if (key.length === 1) return key.toLowerCase();
  return key;
}

/** Short label for a key, for UI hints: 'q' becomes 'Q', 'Space' stays 'Space', 'ArrowUp' becomes 'Up'. */
export function keyLabel(key: string | undefined): string {
  if (!key) return '';
  if (key.length === 1) return key.toUpperCase();
  return key.replace(/^Arrow/, '');
}

/** Keys a player may not bind (the browser or the game reserves them). */
export const RESERVED_KEYS: ReadonlySet<string> = new Set(['Escape', 'Tab', 'Enter', 'F5', 'F11', 'F12', 'Meta', 'Control', 'Alt', 'Shift', 'CapsLock', 'ContextMenu', 'Dead', 'Unidentified']);

export type BindingMap<A extends string> = Record<A, string[]>;

export interface BindingStorage { get(key: string): string | null; set(key: string, value: string): void }

/** localStorage when it works, else nothing (a private window or blocked storage keeps the defaults). */
export function browserStorage(): BindingStorage | null {
  try {
    const s = typeof window === 'undefined' ? null : window.localStorage;
    if (!s) return null;
    return { get: (k) => { try { return s.getItem(k); } catch { return null; } }, set: (k, v) => { try { s.setItem(k, v); } catch { /* blocked */ } } };
  } catch { return null; }
}

export type RebindResult<A extends string> = { ok: true; swapped: A | null } | { ok: false; reason: 'reserved' | 'unknown-action' };

export class KeyBindings<A extends string> {
  private map: BindingMap<A>;
  private listeners = new Set<() => void>();

  constructor(readonly defaults: Readonly<BindingMap<A>>, private readonly storageKey: string | null = null, private readonly storage: BindingStorage | null = null) {
    this.map = KeyBindings.copy(defaults);
    this.load();
  }

  private static copy<A extends string>(m: Readonly<BindingMap<A>>): BindingMap<A> {
    const out = {} as BindingMap<A>;
    for (const k of Object.keys(m) as A[]) out[k] = [...m[k]].map(normalizeKey);
    return out;
  }

  get actions(): A[] { return Object.keys(this.defaults) as A[]; }

  /** All keys of an action (primary first). */
  keys(action: A): readonly string[] { return this.map[action] ?? []; }
  /** The primary key of an action. */
  primary(action: A): string | undefined { return this.map[action]?.[0]; }

  /** The action a key triggers, or null. */
  actionFor(key: string): A | null {
    const k = normalizeKey(key);
    for (const a of this.actions) if (this.map[a].includes(k)) return a;
    return null;
  }

  /**
   * Binds `key` as the primary key of `action`. If another action had that key, the two swap: the
   * other action takes this action's old primary (so nothing is left unbound by accident).
   */
  rebind(action: A, key: string): RebindResult<A> {
    if (!(action in this.defaults)) return { ok: false, reason: 'unknown-action' };
    const k = normalizeKey(key);
    if (RESERVED_KEYS.has(k)) return { ok: false, reason: 'reserved' };
    const old = this.map[action][0];
    let swapped: A | null = null;
    for (const a of this.actions) {
      if (a === action) continue;
      const i = this.map[a].indexOf(k);
      if (i < 0) continue;
      swapped = a;
      if (old && !this.map[a].includes(old)) this.map[a][i] = old;
      else this.map[a].splice(i, 1);
    }
    this.map[action] = [k, ...this.map[action].slice(1).filter((x) => x !== k)];
    this.save();
    this.emit();
    return { ok: true, swapped };
  }

  /** Back to the defaults (one action, or all). */
  reset(action?: A): void {
    if (action) this.map[action] = [...this.defaults[action]].map(normalizeKey);
    else this.map = KeyBindings.copy(this.defaults);
    // A reset action may collide with another rebound action: the other one gives the key up.
    if (action) for (const k of this.map[action]) for (const a of this.actions) if (a !== action) this.map[a] = this.map[a].filter((x) => x !== k);
    this.save();
    this.emit();
  }

  /** True when every action is on its default keys. */
  isDefault(): boolean {
    return this.actions.every((a) => this.map[a].join('|') === this.defaults[a].map(normalizeKey).join('|'));
  }

  /** A plain copy of the current map (for a settings page). */
  snapshot(): BindingMap<A> { return KeyBindings.copy(this.map); }

  onChange(f: () => void): () => void { this.listeners.add(f); return () => this.listeners.delete(f); }
  private emit(): void { for (const f of this.listeners) f(); }

  /** Only the actions that differ from the defaults are stored, so new defaults reach old saves. */
  serialize(): string {
    const diff: Partial<BindingMap<A>> = {};
    for (const a of this.actions) if (this.map[a].join('|') !== this.defaults[a].map(normalizeKey).join('|')) diff[a] = this.map[a];
    return JSON.stringify(diff);
  }

  /** Applies a stored diff; unknown actions and malformed entries are dropped. */
  deserialize(json: string): void {
    let raw: unknown;
    try { raw = JSON.parse(json); } catch { return; }
    if (!raw || typeof raw !== 'object') return;
    for (const [a, v] of Object.entries(raw as Record<string, unknown>)) {
      if (!(a in this.defaults) || !Array.isArray(v)) continue;
      const keys = v.filter((x): x is string => typeof x === 'string' && x.length > 0).map(normalizeKey).filter((k) => !RESERVED_KEYS.has(k));
      if (!keys.length) continue;
      // The stored key wins: any default holding it gives it up.
      for (const k of keys) for (const b of this.actions) if (b !== a) this.map[b] = this.map[b].filter((x) => x !== k);
      this.map[a as A] = keys;
    }
  }

  private load(): void {
    if (!this.storageKey || !this.storage) return;
    const s = this.storage.get(this.storageKey);
    if (s) this.deserialize(s);
  }
  private save(): void {
    if (this.storageKey && this.storage) this.storage.set(this.storageKey, this.serialize());
  }
}
