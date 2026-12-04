// Notebook UI kit components (PLAN M4 task 1). CSS in kit.css; all paper, tape and stamps are
// CSS and SVG (procedural grain), so they stay sharp at any resolution.
import '@fontsource/literata/latin-400.css';
import '@fontsource/literata/latin-400-italic.css';
import '@fontsource/literata/latin-600.css';
import '@fontsource/literata/latin-700.css';
import '@fontsource/ibm-plex-mono/latin-400.css';
import '@fontsource/ibm-plex-mono/latin-500.css';
import '@fontsource/ibm-plex-mono/latin-600.css';
import './kit.css';
import type { ComponentChildren, CSSProperties } from 'preact';
import { sfx } from '../../app/sfx.ts';

type Cls = string | false | null | undefined;
export const cx = (...c: Cls[]): string => c.filter(Boolean).join(' ');

/** Spawns the ink ring at the pointer inside a positioned element. */
export function inkFlash(e: { currentTarget: EventTarget | null; clientX: number; clientY: number }): void {
  const el = e.currentTarget as HTMLElement | null;
  if (!el) return;
  const r = el.getBoundingClientRect();
  const f = document.createElement('span');
  f.className = 'bl-flash';
  f.style.left = `${e.clientX - r.left}px`;
  f.style.top = `${e.clientY - r.top}px`;
  el.appendChild(f);
  window.setTimeout(() => f.remove(), 400);
}

export function PaperCard(p: { children?: ComponentChildren; class?: string; grid?: boolean; index?: boolean; tilt?: number; style?: CSSProperties }) {
  return (
    <div class={cx('bl-card', 'bl-paper', p.grid && 'bl-grid', p.index && 'bl-index', p.class)} style={{ ...(p.tilt ? { transform: `rotate(${p.tilt}deg)` } : {}), ...p.style }}>
      {p.children}
    </div>
  );
}

export function IndexCard(p: { children?: ComponentChildren; class?: string; tilt?: number; style?: CSSProperties }) {
  return <PaperCard index class={p.class} tilt={p.tilt} style={p.style}>{p.children}</PaperCard>;
}

/** A strip of masking tape, positioned by the caller (left/top in rem or %). */
export function Tape(p: { x: string; y: string; angle?: number; w?: string }) {
  return <span class="bl-tape" style={{ left: p.x, top: p.y, width: p.w, transform: `rotate(${p.angle ?? -4}deg)` }} />;
}

export function Stamp(p: { children: ComponentChildren; ink?: boolean; angle?: number; class?: string }) {
  return <span class={cx('bl-stamp', p.ink && 'is-ink', p.class)} style={p.angle !== undefined ? { transform: `rotate(${p.angle}deg)` } : undefined}>{p.children}</span>;
}

export function Pencil(p: { children: ComponentChildren; angle?: number; class?: string; style?: CSSProperties }) {
  return <span class={cx('bl-pencil', p.class)} style={{ display: 'inline-block', transform: `rotate(${p.angle ?? -1.5}deg)`, ...p.style }}>{p.children}</span>;
}

export function Label(p: { children: ComponentChildren; class?: string }) {
  return <span class={cx('bl-label', p.class)}>{p.children}</span>;
}

export function Button(p: { children: ComponentChildren; onClick?: () => void; quiet?: boolean; hotkey?: string; disabled?: boolean; class?: string; title?: string }) {
  return (
    <button
      type="button"
      class={cx('bl-btn', p.quiet && 'is-quiet', p.class)}
      disabled={p.disabled}
      aria-label={p.title}
      onPointerEnter={() => sfx('tick')}
      onPointerDown={(e) => inkFlash(e)}
      onClick={() => { sfx('tap'); p.onClick?.(); }}
    >
      {p.children}
      {p.hotkey && <span class="bl-key">{p.hotkey}</span>}
    </button>
  );
}

/** Toggle chip: overlay pills, speed chips. */
export function Chip(p: { children: ComponentChildren; on?: boolean; onClick?: () => void; disabled?: boolean; dot?: boolean; hotkey?: string; class?: string }) {
  return (
    <button
      type="button"
      class={cx('bl-chip', p.on && 'is-on', p.class)}
      aria-pressed={p.on}
      disabled={p.disabled}
      onPointerEnter={() => !p.disabled && sfx('tick')}
      onClick={() => { sfx('tick'); p.onClick?.(); }}
    >
      {p.dot && <span class="bl-dot" />}
      {p.children}
      {p.hotkey && <span class="bl-key">{p.hotkey}</span>}
    </button>
  );
}

/** Pencil tick box. */
export function Toggle(p: { label: ComponentChildren; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <label class={cx('bl-toggle', p.on && 'is-on')} onClick={(e) => { e.preventDefault(); sfx('toggle'); p.onChange(!p.on); }}>
      <span class="bl-box" role="checkbox" aria-checked={p.on} tabIndex={0}
        onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); p.onChange(!p.on); } }}>
        <svg viewBox="0 0 16 16"><path d="M3 8.5 L6.5 12 L13 4" /></svg>
      </span>
      <span>{p.label}</span>
    </label>
  );
}

export function Segmented<T extends string>(p: { value: T; options: readonly { id: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div class="bl-seg" role="radiogroup">
      {p.options.map((o) => (
        <button type="button" role="radio" aria-checked={o.id === p.value} class={cx(o.id === p.value && 'is-on')} onClick={() => { sfx('tick'); p.onChange(o.id); }}>{o.label}</button>
      ))}
    </div>
  );
}

/** Slider 0..1 (shown as a percentage), or over [min, max] with its own value label (M8: readable values beside the track). */
export function Slider(p: { label: string; value: number; onInput: (v: number) => void; min?: number; max?: number; step?: number; format?: (v: number) => string }) {
  const min = p.min ?? 0; const max = p.max ?? 1;
  const pos = Math.round(((p.value - min) / (max - min)) * 1000) / 10;
  const steps = p.step ? Math.round((max - min) / p.step) : 100;
  const raw = Math.round(((p.value - min) / (max - min)) * steps);
  return (
    <label class="bl-slider">
      <span>{p.label}</span>
      <input type="range" min={0} max={steps} value={raw} aria-valuetext={p.format ? p.format(p.value) : `${Math.round(p.value * 100)}%`} style={{ '--v': `${pos}%` } as CSSProperties}
        onInput={(e) => p.onInput(min + (Number((e.currentTarget as HTMLInputElement).value) / steps) * (max - min))}
        onChange={() => sfx('slider')} />
      <span class="bl-slider-v">{p.format ? p.format(p.value) : `${Math.round(p.value * 100)}%`}</span>
    </label>
  );
}

/** Hover or focus tooltip (paper slip), shown after a short delay. */
export function Tip(p: { text: ComponentChildren; children: ComponentChildren; up?: boolean; class?: string }) {
  return (
    <span class={cx('bl-tipwrap', p.class)}>
      {p.children}
      <span class={cx('bl-tip', p.up && 'is-up')} role="tooltip">{p.text}</span>
    </span>
  );
}
