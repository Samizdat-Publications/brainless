import { describe, expect, it } from 'vitest';
import { KeyBindings, keyLabel, normalizeKey, type BindingStorage } from './index.ts';

const DEF = { left: ['a', 'ArrowLeft'], right: ['d'], jump: [' '], fire: ['f'] } as const;
type A = keyof typeof DEF;
const defs = (): Record<A, string[]> => ({ left: [...DEF.left], right: [...DEF.right], jump: [...DEF.jump], fire: [...DEF.fire] });

function memory(): BindingStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, get: (k) => data.get(k) ?? null, set: (k, v) => { data.set(k, v); } };
}

describe('core input bindings', () => {
  it('normalizes keys and labels', () => {
    expect(normalizeKey('Q')).toBe('q');
    expect(normalizeKey(' ')).toBe('Space');
    expect(normalizeKey('ArrowUp')).toBe('ArrowUp');
    expect(keyLabel('q')).toBe('Q');
    expect(keyLabel('ArrowLeft')).toBe('Left');
    expect(keyLabel(undefined)).toBe('');
  });

  it('looks up actions from keys, case-insensitively, with alternates', () => {
    const b = new KeyBindings<A>(defs());
    expect(b.actionFor('A')).toBe('left');
    expect(b.actionFor('ArrowLeft')).toBe('left');
    expect(b.actionFor(' ')).toBe('jump');
    expect(b.actionFor('z')).toBeNull();
  });

  it('rebinds, swapping with the action that held the key', () => {
    const b = new KeyBindings<A>(defs());
    const r = b.rebind('fire', 'd');
    expect(r).toEqual({ ok: true, swapped: 'right' });
    expect(b.primary('fire')).toBe('d');
    expect(b.primary('right')).toBe('f');
    expect(b.actionFor('d')).toBe('fire');
    expect(b.isDefault()).toBe(false);
  });

  it('keeps alternates and refuses reserved keys', () => {
    const b = new KeyBindings<A>(defs());
    b.rebind('left', 'j');
    expect(b.keys('left')).toEqual(['j', 'ArrowLeft']);
    expect(b.rebind('left', 'Escape')).toEqual({ ok: false, reason: 'reserved' });
    expect(b.primary('left')).toBe('j');
  });

  it('persists only the differences and reloads them', () => {
    const s = memory();
    const b = new KeyBindings<A>(defs(), 'k', s);
    b.rebind('jump', 'w');
    expect(JSON.parse(s.data.get('k')!)).toEqual({ jump: ['w'] });
    const c = new KeyBindings<A>(defs(), 'k', s);
    expect(c.primary('jump')).toBe('w');
    expect(c.actionFor('w')).toBe('jump');
    c.reset();
    expect(c.isDefault()).toBe(true);
    expect(JSON.parse(s.data.get('k')!)).toEqual({});
  });

  it('drops malformed or unknown stored entries', () => {
    const s = memory();
    s.data.set('k', JSON.stringify({ nope: ['x'], left: [3, 'Escape'], right: ['a'] }));
    const b = new KeyBindings<A>(defs(), 'k', s);
    expect(b.primary('left')).toBe('ArrowLeft'); // 'a' went to right, reserved Escape dropped
    expect(b.primary('right')).toBe('a');
    s.data.set('k', '{not json');
    expect(new KeyBindings<A>(defs(), 'k', s).isDefault()).toBe(true);
  });

  it('notifies listeners on change', () => {
    const b = new KeyBindings<A>(defs());
    let n = 0;
    const off = b.onChange(() => n++);
    b.rebind('fire', 'g'); b.reset('fire');
    off(); b.rebind('fire', 'h');
    expect(n).toBe(2);
  });
});
