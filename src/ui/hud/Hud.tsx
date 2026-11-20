// In-run HUD in the notebook style (PLAN M4 tasks 3 and 4, ANTIGRAVITY_COMPARISON items 2 and 3):
// guidance card (top left), lab clock with speed chips (top centre), view switcher and overlay pills
// (top right), tool tray of physical objects (bottom), plus the dish effects layer (click flashes,
// the scalpel line, the tool cursor) and city labels.
import './hud.css';
import { useEffect, useRef, useState } from 'preact/hooks';
import { hud, guidance, resultsSlot, ALL_TOOLS, type PillId, type ToolId } from '../../app/state.ts';
import { SPEEDS, clockParts, formatX } from '../../app/speed.ts';
import { TOOL_KEY_OF, currentExperimentId, getCanvas, getLook, goToMenu, listExperiments, onDishFrame, onDishFx, selectTool, setOverlay, setSpeed, setView, toggleLightBox, type CutLine } from '../../app/shell.ts';
import { dishToScreen } from '../../app/tools.ts';
import { sfx } from '../../app/sfx.ts';
import { Button, Chip, Label, Tip, cx, inkFlash } from '../kit/kit.tsx';
import { ToolDrawing } from '../kit/icons.tsx';

function GuidanceCard() {
  const g = guidance.value;
  const expId = currentExperimentId();
  const exp = expId ? listExperiments().find((x) => x.id === expId) : null;
  return (
    <div class="bl-guide bl-card bl-paper bl-index">
      <span class="bl-tape bl-guide-tape" />
      <div class="bl-guide-head">
        <Label>{exp ? `Experiment ${exp.number}: ${exp.title}` : 'Sandbox'}</Label>
      </div>
      {g && (
        <div key={g.phase} class="bl-enter">
          <div class="bl-guide-phase"><span class="bl-guide-dot" />{g.phase}</div>
          <p class="bl-guide-line">{g.line}</p>
          {g.action && <Button quiet onClick={g.action.run}>{g.action.label}</Button>}
        </div>
      )}
    </div>
  );
}

function ClockFace(p: { hours: number }) {
  const a = ((p.hours % 12) / 12) * 360;
  const m = ((p.hours % 1) * 360);
  return (
    <svg class="bl-dial" viewBox="0 0 48 48" aria-hidden="true">
      <circle cx="24" cy="24" r="21" />
      {Array.from({ length: 12 }, (_, i) => { const t = (i / 12) * Math.PI * 2; return <line x1={24 + Math.sin(t) * 17.5} y1={24 - Math.cos(t) * 17.5} x2={24 + Math.sin(t) * (i % 3 ? 19.5 : 20.5)} y2={24 - Math.cos(t) * (i % 3 ? 19.5 : 20.5)} />; })}
      <line class="bl-dial-h" x1="24" y1="24" x2={24 + Math.sin((a * Math.PI) / 180) * 11} y2={24 - Math.cos((a * Math.PI) / 180) * 11} />
      <line class="bl-dial-m" x1="24" y1="24" x2={24 + Math.sin((m * Math.PI) / 180) * 16} y2={24 - Math.cos((m * Math.PI) / 180) * 16} />
      <circle cx="24" cy="24" r="1.6" class="bl-dial-pin" />
    </svg>
  );
}

function LabClock() {
  const s = hud.simSeconds.value;
  const { hour, minute } = clockParts(s);
  const speed = hud.speed.value;
  const x = hud.achievedX.value;
  const asked = SPEEDS.find((q) => q.id === speed)?.x ?? 0;
  const short = asked > 0 && x > 0 && x < asked * 0.9;
  return (
    <div class="bl-clock bl-card bl-paper">
      <ClockFace hours={s / 3600} />
      <div class="bl-clock-time">
        <Label>Sim time</Label>
        <div class="bl-clock-hour">Hour {hour}<span class="bl-clock-min">:{String(minute).padStart(2, '0')}</span></div>
      </div>
      <div class="bl-clock-speeds">
        <div class="bl-chips">
          {SPEEDS.map((q) => (
            <Chip on={speed === q.id} onClick={() => setSpeed(q.id)} class={q.id === 'pause' ? 'bl-pause' : undefined}>
              {q.id === 'pause' ? <svg viewBox="0 0 10 10" class="bl-pause-ico"><rect x="2" y="1.5" width="2" height="7" /><rect x="6" y="1.5" width="2" height="7" /></svg> : q.label}
            </Chip>
          ))}
        </div>
        <Tip text="Measured from the sim clock over the last second. The graphics card caps how many steps fit in a frame, so the top speeds may run short." up={false}>
          <span class={cx('bl-achieved', short && 'is-short')}>{speed === 'pause' ? 'paused' : `running at ${formatX(x)}`}</span>
        </Tip>
      </div>
    </div>
  );
}

const PILLS: readonly { id: PillId; label: string; tip: string }[] = [
  { id: 'rail', label: 'Real rail', tip: 'The real rail network over the same towns (OpenStreetMap).' },
  { id: 'mst', label: 'MST', tip: 'Minimum spanning tree: the shortest set of links that joins every oat. The cheapest possible network.' },
  { id: 'gabriel', label: 'Gabriel', tip: 'Gabriel graph: two oats are linked if no other oat sits inside the circle between them.' },
  { id: 'rng', label: 'RNG', tip: 'Relative neighbourhood graph: two oats are linked if no third oat is closer to both.' },
  { id: 'delaunay', label: 'Delaunay', tip: 'Delaunay triangulation: every natural neighbour link. The most connected of the four.' },
  { id: 'light', label: 'Light mask', tip: 'Show where light falls on the agar. The mold avoids it.' },
  { id: 'labels', label: 'City labels', tip: 'Name the towns each oat stands for.' },
];

function TopRight() {
  const v = hud.view.value; const lb = hud.lightBox.value;
  const o = hud.overlays.value; const avail = hud.pillsAvailable.value;
  const highways = getLook()?.level === 'highways';
  return (
    <div class="bl-topright">
      <div class="bl-views bl-card bl-paper">
        <Label>View</Label>
        <div class="bl-chips">
          <Chip on={v === 'bench'} hotkey="1" onClick={() => setView('bench')}>Bench</Chip>
          <Chip on={v === 'macro'} hotkey="2" onClick={() => setView('macro')}>Macro</Chip>
          <Chip on={lb} hotkey="L" onClick={() => toggleLightBox()}>Light box</Chip>
        </div>
        <span class="bl-views-sep" />
        <Button quiet hotkey="Esc" onClick={() => goToMenu()}>Notebook</Button>
      </div>
      <div class="bl-pills bl-card bl-paper">
        <Label>Overlays</Label>
        <div class="bl-chips is-wrap">
          {PILLS.map((p) => (
            <Tip text={avail.has(p.id) ? (p.id === 'rail' && highways ? 'The real motorway and trunk roads between the same cities.' : p.tip) : 'Not on this dish: it needs a map level.'}>
              <Chip dot on={o[p.id] && avail.has(p.id)} disabled={!avail.has(p.id)} onClick={() => setOverlay(p.id, !o[p.id])}>{p.id === 'rail' && highways ? 'Motorways' : p.label}</Chip>
            </Tip>
          ))}
        </div>
      </div>
    </div>
  );
}

const TOOL_INFO: Record<ToolId, { name: string; verb: string; tip: string }> = {
  tweezers: { name: 'Tweezers', verb: 'place an oat', tip: 'Click the agar to drop an oat flake. Food draws the mold in.' },
  pipette: { name: 'Pipette', verb: 'drip water', tip: 'Drag to wet the agar. Water keeps it active and wakes a dried sclerotium.' },
  projector: { name: 'Projector', verb: 'paint light', tip: 'Drag to paint light on the agar. The mold pulls away from light.' },
  salt: { name: 'Salt', verb: 'drop a crystal', tip: 'Click to drop a salt crystal. The mold avoids salty agar.' },
  scalpel: { name: 'Scalpel', verb: 'cut tubes', tip: 'Drag a line across tubes to cut them. Watch the network reroute.' },
};

function ToolTray() {
  const tool = hud.tool.value; const allowed = hud.toolsAllowed.value;
  const uses = hud.toolUses.value;
  return (
    <div class="bl-tray">
      <div class="bl-tray-felt">
        {ALL_TOOLS.map((t) => {
          const ok = allowed.includes(t);
          const on = tool === t;
          return (
            <Tip up text={ok ? TOOL_INFO[t].tip : 'Unlocked later in the campaign.'}>
              <button type="button" class={cx('bl-tool', on && 'is-on', !ok && 'is-locked')} aria-pressed={on} disabled={!ok}
                onPointerEnter={() => ok && sfx('tick')} onPointerDown={(e) => ok && inkFlash(e)}
                onClick={() => { sfx('tap'); selectTool(t); }}>
                <span class="bl-tool-glow" />
                <ToolDrawing tool={t} />
                <span class="bl-tool-name">{TOOL_INFO[t].name}<span class="bl-key">{TOOL_KEY_OF[t]}</span></span>
                {on && <span key={uses} class="bl-tool-used" />}
              </button>
            </Tip>
          );
        })}
      </div>
      <div class={cx('bl-tray-hint', tool && 'is-on')}>
        {tool ? <>In hand: <b>{TOOL_INFO[tool].name}</b>, {TOOL_INFO[tool].verb} on the dish. <span class="bl-key">Esc</span> puts it down.</> : 'Pick up a tool from the tray.'}
      </div>
    </div>
  );
}

/** Click flashes, the scalpel line and the cursor ring over the dish. */
function DishFx() {
  const layer = useRef<HTMLDivElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  const [cut, setCut] = useState<CutLine | null>(null);
  useEffect(() => onDishFx((kind, x, y, c) => {
    if (kind === 'cut') { setCut(c ?? null); return; }
    const el = layer.current; if (!el) return;
    const f = document.createElement('span');
    f.className = 'bl-dish-flash';
    f.style.left = `${x}px`; f.style.top = `${y}px`;
    el.appendChild(f);
    window.setTimeout(() => f.remove(), 520);
  }), []);
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const r = ring.current; if (!r) return;
      const show = !!hud.tool.value && e.target === getCanvas();
      r.style.opacity = show ? '1' : '0';
      r.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
    };
    window.addEventListener('pointermove', move);
    return () => window.removeEventListener('pointermove', move);
  }, []);
  const t = hud.tool.value;
  return (
    <div class="bl-fx" ref={layer}>
      <div ref={ring} class={cx('bl-cursor', t && `is-${t}`)}><span /></div>
      {cut && <svg class="bl-cut"><line x1={cut.a.x} y1={cut.a.y} x2={cut.b.x} y2={cut.b.y} /></svg>}
    </div>
  );
}

/** Town names over the oats of a map level (Tokyo, Highways), projected every frame. */
function CityLabels() {
  const box = useRef<HTMLDivElement>(null);
  const on = hud.overlays.value.labels && hud.pillsAvailable.value.has('labels');
  const places = on ? (getLook()?.places ?? []) : [];
  useEffect(() => {
    if (!on) return;
    return onDishFrame((look) => {
      const el = box.current; const c = getCanvas(); if (!el || !c) return;
      const kids = el.children;
      look.places.forEach((n, i) => {
        const k = kids[i] as HTMLElement | undefined; if (!k) return;
        const s = dishToScreen(look, c, { x: n.x, y: n.y });
        if (!s) { k.style.opacity = '0'; return; }
        k.style.opacity = '1';
        k.style.transform = `translate(${s.x}px, ${s.y}px)`;
      });
    });
  }, [on]);
  if (!on) return null;
  return <div class="bl-labels" ref={box}>{places.map((n) => <span>{n.name}</span>)}</div>;
}

export function Hud() {
  return (
    <div class="bl-hud">
      <DishFx />
      <CityLabels />
      <GuidanceCard />
      <LabClock />
      <TopRight />
      <ToolTray />
    </div>
  );
}

/** Where a level flow's results plate appears (set resultsSlot). */
export function ResultsLayer() {
  const r = resultsSlot.value;
  return <div class={cx('bl-results-slot', r !== null && 'is-on')}>{r !== null && <div class="bl-enter">{r}</div>}</div>;
}
