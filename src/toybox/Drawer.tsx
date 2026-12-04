// The toy box drawer (Sandbox only): a second felt drawer at the bottom right, next to the tool
// tray. Ink drawings of the toys, a laser filter picker, the tilt control, and a notebook caption
// for the toy in hand saying what the mold senses.
import './toybox.css';
import { useEffect, useRef } from 'preact/hooks';
import { sfx } from '../app/sfx.ts';
import { mode } from '../app/state.ts';
import { Chip, Label, Tip, cx, inkFlash } from '../ui/kit/kit.tsx';
import { clearToys, installToybox, setTilt } from './controller.ts';
import { layStencil, showToast } from '../app/shell.ts';
import { STENCIL_W, stencilFood, stencilFromFile, stencilFromText, stencilLight } from './stencil.ts';
import { signal } from '@preact/signals';
import { toybox } from './state.ts';
import { TiltDrawing, ToyDrawing } from './ToyIcons.tsx';
import { ACTION_SPECTRUM, PLACE_TOYS, TILT_CAPTION, TOY_INFO, type FilterId, type TiltDir, type ToyId } from './toys.ts';

const FILTERS: readonly { id: FilterId; label: string; color: string }[] = [
  { id: 'blue', label: 'Blue', color: '#3f6bff' },
  { id: 'green', label: 'Green', color: '#35c45a' },
  { id: 'red', label: 'Red', color: '#e5392c' },
  { id: 'none', label: 'White', color: '#f3eedf' },
];
const DIRS: readonly { id: TiltDir; label: string }[] = [
  { id: 'left', label: '←' }, { id: 'up', label: '↑' }, { id: 'down', label: '↓' }, { id: 'right', label: '→' },
];

const stencil = { word: signal('BRAINLESS'), as: signal<'food' | 'light'>('food'), invert: signal(false) };

async function lay(grey: Promise<Float32Array>): Promise<void> {
  const g = await grey;
  const inv = stencil.invert.value;
  if (stencil.as.value === 'light') {
    const n = layStencil(stencilLight(g, STENCIL_W, inv), STENCIL_W, []);
    showToast(n ? 'The stencil is lit from below. It will keep to the dark parts.' : 'Nothing bright enough in that stencil to light.');
  } else {
    const n = layStencil(null, STENCIL_W, stencilFood(g, STENCIL_W, inv));
    showToast(n ? `${n} oat crumbs laid along the stencil. Watch it trace them.` : 'Nothing bright enough in that stencil to feed it.');
  }
  sfx('drop');
}

function StencilCard() {
  const as = stencil.as.value;
  return (
    <div class="bl-toy-stencil">
      <Tip up text="Type a word, or upload a picture, and lay it on the agar as a line of oat crumbs (it traces them) or as light (it keeps to the dark parts). Invert swaps light and dark.">
        <span class="bl-toy-k bl-toy-help">Stencil: a word or picture on the agar</span>
      </Tip>
      <input class="bl-toy-word" type="text" maxLength={14} value={stencil.word.value} aria-label="Word to lay as a stencil"
        onInput={(e) => { stencil.word.value = (e.target as HTMLInputElement).value; }} />
      <div class="bl-chips">
        <Chip on={as === 'food'} onClick={() => { stencil.as.value = 'food'; sfx('tick'); }}>As food</Chip>
        <Chip on={as === 'light'} onClick={() => { stencil.as.value = 'light'; sfx('tick'); }}>As light</Chip>
        <Chip on={stencil.invert.value} onClick={() => { stencil.invert.value = !stencil.invert.value; sfx('tick'); }}>Invert</Chip>
      </div>
      <div class="bl-chips">
        <Chip onClick={() => void lay(stencilFromText(stencil.word.value))}>Lay the word</Chip>
        <label class="bl-chip bl-toy-upload">Upload an image
          <input type="file" accept="image/*" onChange={(e) => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) void lay(stencilFromFile(f)).catch(() => showToast('That file could not be read as an image.')); (e.target as HTMLInputElement).value = ''; }} />
        </label>
      </div>
    </div>
  );
}

function pick(t: ToyId): void {
  toybox.toy.value = toybox.toy.value === t ? null : t;
}

/**
 * Docks the drawer above the tool tray at the right and bounds its height so it never reaches the
 * top-right panels (T5: it used to open over the tray's last tiles). Re-measured on resize and while
 * the panels above change (the stress test panel, the time-lapse card).
 */
function useDock(box: { current: HTMLDivElement | null }): void {
  useEffect(() => {
    const fit = () => {
      const el = box.current; if (!el) return;
      const host = el.parentElement?.getBoundingClientRect();
      const felt = document.querySelector('.bl-tray-felt')?.getBoundingClientRect();
      const tr = document.querySelector('.bl-topright')?.getBoundingClientRect();
      if (!host || !felt) return;
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const bottom = host.bottom - felt.top + 0.6 * rem;
      const top = tr ? tr.bottom - host.top + 0.75 * rem : rem;
      el.style.bottom = `${bottom}px`;
      el.style.maxHeight = `${Math.max(6 * rem, host.height - bottom - top)}px`;
    };
    fit();
    const iv = window.setInterval(fit, 400);
    window.addEventListener('resize', fit);
    return () => { window.clearInterval(iv); window.removeEventListener('resize', fit); };
  }, []);
}

export function ToyDrawer() {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { installToybox(); }, []);
  useDock(box);
  if (mode.value !== 'sandbox') return null;
  const open = toybox.open.value;
  const toy = toybox.toy.value;
  const tilt = toybox.tilt.value;
  const uses = toybox.uses.value;
  const count = toybox.count.value;
  const f = toybox.filter.value;
  return (
    <div ref={box} class={cx('bl-toybox', open && 'is-open', open && (toy || tilt.strength > 0) && 'has-caption')}>
      {open && (toy ? (
        <div key={toy} class="bl-toy-caption bl-card bl-paper bl-enter">
          <Label>Notebook</Label>
          <p class="bl-toy-caption-line">{TOY_INFO[toy].caption}</p>
          {toy === 'laser' && (
            <div class="bl-chips is-wrap">
              {FILTERS.map((x) => (
                <Tip up text={`Filter weight on the light: ${ACTION_SPECTRUM[x.id]} (approximate).`}>
                  <Chip on={f === x.id} onClick={() => { toybox.filter.value = x.id; sfx('tick'); }}><span class="bl-swatch" style={{ background: x.color }} />{x.label}</Chip>
                </Tip>
              ))}
            </div>
          )}
          <p class="bl-toy-caption-hint">In hand: <b>{TOY_INFO[toy].name}</b>, {TOY_INFO[toy].verb}. Right-click a toy to pick it up. <span class="bl-key">Esc</span> puts it down.</p>
        </div>
      ) : tilt.strength > 0 ? (
        <div class="bl-toy-caption bl-card bl-paper bl-enter"><Label>Notebook</Label><p class="bl-toy-caption-line">{TILT_CAPTION}</p></div>
      ) : null)}
      <div class="bl-toy-felt">
        <button type="button" class="bl-toy-lid" aria-expanded={open} onClick={() => { toybox.open.value = !open; sfx(open ? 'close' : 'open'); if (open) toybox.toy.value = null; }}>
          <span>Toy box</span><span class="bl-toy-count">{count > 0 ? `${count} on the dish` : open ? 'close' : 'open'}</span>
        </button>
        {open && (
          <>
            <div class="bl-toy-grid">
              {[...PLACE_TOYS, 'pickup' as const].map((t) => {
                const on = toy === t;
                return (
                  <Tip up text={TOY_INFO[t].caption}>
                    <button type="button" class={cx('bl-toy', on && 'is-on')} aria-pressed={on}
                      onPointerEnter={() => sfx('tick')} onPointerDown={(e) => inkFlash(e)}
                      onClick={() => { sfx('tap'); pick(t); }}>
                      <ToyDrawing toy={t} />
                      <span class="bl-toy-name">{TOY_INFO[t].name}</span>
                      {on && <span key={uses} class="bl-tool-used" />}
                    </button>
                  </Tip>
                );
              })}
            </div>
            <div class="bl-toy-tilt">
              <TiltDrawing dir={tilt.dir} strength={tilt.strength} />
              <div class="bl-toy-tilt-ctl">
                <span class="bl-toy-k">Tilt</span>
                <div class="bl-chips">
                  {[0, 1, 2].map((s) => <Chip on={tilt.strength === s} onClick={() => setTilt(tilt.dir, s)}>{s === 0 ? 'Level' : s === 1 ? 'Gentle' : 'Steep'}</Chip>)}
                </div>
                <div class="bl-chips">
                  {DIRS.map((d) => (
                    <Tip up text={`Low side: ${d.id}. Water pools there.`}>
                      <Chip on={tilt.dir === d.id} onClick={() => setTilt(d.id, Math.max(1, tilt.strength))}>{d.label}</Chip>
                    </Tip>
                  ))}
                </div>
              </div>
            </div>
            <StencilCard />
            <button type="button" class="bl-toy-clear" disabled={count === 0 && tilt.strength === 0} onClick={() => { clearToys(); sfx('page'); }}>Clear the toys</button>
          </>
        )}
      </div>
    </div>
  );
}
