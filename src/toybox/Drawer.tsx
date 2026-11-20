// The toy box drawer (Sandbox only): a second felt drawer at the bottom right, next to the tool
// tray. Ink drawings of the toys, a laser filter picker, the tilt control, and a notebook caption
// for the toy in hand saying what the mold senses.
import './toybox.css';
import { useEffect } from 'preact/hooks';
import { sfx } from '../app/sfx.ts';
import { mode } from '../app/state.ts';
import { Chip, Label, Tip, cx, inkFlash } from '../ui/kit/kit.tsx';
import { clearToys, installToybox, setTilt } from './controller.ts';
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

function pick(t: ToyId): void {
  toybox.toy.value = toybox.toy.value === t ? null : t;
}

export function ToyDrawer() {
  useEffect(() => { installToybox(); }, []);
  if (mode.value !== 'sandbox') return null;
  const open = toybox.open.value;
  const toy = toybox.toy.value;
  const tilt = toybox.tilt.value;
  const uses = toybox.uses.value;
  const count = toybox.count.value;
  const f = toybox.filter.value;
  return (
    <div class={cx('bl-toybox', open && 'is-open')}>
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
        <button type="button" class="bl-toy-lid" aria-expanded={open} onClick={() => { toybox.open.value = !open; sfx('page'); if (open) toybox.toy.value = null; }}>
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
            <button type="button" class="bl-toy-clear" disabled={count === 0 && tilt.strength === 0} onClick={() => { clearToys(); sfx('page'); }}>Clear the toys</button>
          </>
        )}
      </div>
    </div>
  );
}
