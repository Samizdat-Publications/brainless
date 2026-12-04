// In-run HUD in the notebook style (PLAN M4 tasks 3 and 4, ANTIGRAVITY_COMPARISON items 2 and 3):
// guidance card (top left), lab clock with speed chips (top centre), view switcher and overlay pills
// (top right), tool tray of physical objects (bottom), plus the dish effects layer (click flashes,
// the scalpel line, the tool cursor) and city labels.
import './hud.css';
import { useEffect, useRef, useState } from 'preact/hooks';
import { hud, guidance, mode, resultsSlot, ALL_TOOLS, PANEL_TOOLS, LINE_TOOLS, type PillId, type PulseSchedule, type ToolId } from '../../app/state.ts';
import { keyHint } from '../../app/keys.ts';
import { SPEEDS, clockParts, formatX, offeredSpeeds } from '../../app/speed.ts';
import { TOOL_KEY_OF, applyPulseSchedule, applyStrain, currentExperimentId, exitMicroscope, getCanvas, getLook, goToMenu, listExperiments, microHover, onDishFrame, onDishFx, selectTool, setOverlay, setSpeed, setView, toggleLightBox, toggleMicroscope, type CutLine } from '../../app/shell.ts';
import { dishToScreen, hasPulseHook } from '../../app/tools.ts';
import { STRAINS } from '../../data/strains.ts';
import { sfx } from '../../app/sfx.ts';
import { Button, Chip, Label, Segmented, Tip, cx, inkFlash } from '../kit/kit.tsx';
import { ToolDrawing } from '../kit/icons.tsx';
import { ToyDrawer } from '../../toybox/Drawer.tsx';
import { StressPanel } from './StressPanel.tsx';
import { BLOB_SPEEDS } from '../../data/blob.ts';
import { TimelapseControl } from './Timelapse.tsx';
import { trayConfig } from './tray-config.ts';

function GuidanceCard() {
  const g = guidance.value;
  const expId = currentExperimentId();
  const exp = expId ? listExperiments().find((x) => x.id === expId) : null;
  return (
    <div class="bl-guide bl-card bl-paper bl-index">
      <span class="bl-tape bl-guide-tape" />
      <div class="bl-guide-head">
        <Label>{exp ? `Experiment ${exp.number}: ${exp.title}` : mode.value === 'mapgrow' ? 'Map Lab' : 'Sandbox'}</Label>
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
  // Honest chips (T8): only speeds this dish reaches, then a top chip labelled by what it achieves.
  const chips = offeredSpeeds(hud.speedCeiling.value, mode.value === 'blob' ? BLOB_SPEEDS : SPEEDS.map((q) => q.id));
  const top = chips[chips.length - 1]!.id;
  const offered = chips.some((c) => c.id === speed);
  return (
    <div class="bl-clock bl-card bl-paper">
      <ClockFace hours={s / 3600} />
      <div class="bl-clock-time">
        <Label>Sim time</Label>
        <div class="bl-clock-hour">Hour {hour}<span class="bl-clock-min">:{String(minute).padStart(2, '0')}</span></div>
      </div>
      <div class="bl-clock-speeds">
        <div class="bl-chips">
          {chips.map((q) => (
            <Tip text={q.tip} up={false}>
              <Chip on={speed === q.id || (!offered && speed !== 'pause' && q.id === top)} onClick={() => setSpeed(q.id)} class={q.id === 'pause' ? 'bl-pause' : undefined}>
                {q.id === 'pause' ? <svg viewBox="0 0 10 10" class="bl-pause-ico"><rect x="2" y="1.5" width="2" height="7" /><rect x="6" y="1.5" width="2" height="7" /></svg> : q.label}
              </Chip>
            </Tip>
          ))}
        </div>
        <Tip text="Measured from the sim clock over the last second. Every step moves each agent on the dish, and the graphics card fits only so many steps in a frame, so Max is as fast as this dish can go on this machine." up={false}>
          <span class={cx('bl-achieved', short && 'is-short')}>{speed === 'pause' ? 'paused' : short ? `running at ${formatX(x)}, the top speed here` : `running at ${formatX(x)}`}</span>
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
  const micro = hud.micro.value !== 'off';
  const o = hud.overlays.value; const avail = hud.pillsAvailable.value;
  const highways = getLook()?.level === 'highways';
  // Only the overlays this dish can draw and this mode uses; none at all hides the card (E8).
  const want = trayConfig.value.pills;
  // Map Lab has its own Real roads switch on its panel: one road toggle, not two (M8).
  const pills = PILLS.filter((p) => avail.has(p.id) && (!want || want.includes(p.id)) && !(p.id === 'rail' && mode.value === 'mapgrow'));
  return (
    <div class="bl-topright">
      <div class="bl-views bl-card bl-paper">
        <Label>View</Label>
        {/* One view at a time (Bench, Macro, Microscope); the light box is a separate switch under either (T6). */}
        <div class="bl-chips" role="group" aria-label="View">
          <Chip on={!micro && v === 'bench'} hotkey={keyHint('viewBench')} onClick={() => setView('bench')}>Bench</Chip>
          <Chip on={!micro && v === 'macro'} hotkey={keyHint('viewMacro')} onClick={() => setView('macro')}>Macro</Chip>
          <Tip text="Click a tube on the dish to watch the cytoplasm stream inside it, under a phase-contrast objective.">
            <Chip on={micro} hotkey={keyHint('microscope')} onClick={() => { sfx('tap'); toggleMicroscope(); }}>Microscope</Chip>
          </Tip>
        </div>
        <span class="bl-views-sep" />
        <Tip text="Switch the lamp off and light the dish from below. Works in Bench and Macro.">
          <Chip dot class="bl-lb-toggle" on={!micro && lb} hotkey={keyHint('lightBox')} disabled={micro} onClick={() => toggleLightBox()}>Light box</Chip>
        </Tip>
        <span class="bl-views-sep" />
        <Button quiet hotkey="Esc" onClick={() => goToMenu()}>Notebook</Button>
      </div>
      {mode.value === 'sandbox' && !hud.stressOpen.value && (
        <Tip text="Opens a live meter of the network (how well it joins the oats and how much tube it spends). Then cut it, salt it or light it and watch how fast it recovers.">
          <div class="bl-stress-open bl-card bl-paper"><Button quiet onClick={() => { hud.stressOpen.value = true; }}>Stress test</Button></div>
        </Tip>
      )}
      {mode.value === 'sandbox' && hud.stressOpen.value && <StressPanel />}
      {mode.value === 'sandbox' && <TimelapseControl label="Sandbox" slug="sandbox" />}
      {pills.length > 0 && (
        <div class="bl-pills bl-card bl-paper">
          <Label>Overlays</Label>
          <div class="bl-chips is-wrap">
            {pills.map((p) => (
              <Tip text={p.id === 'rail' && highways ? 'The real motorway and trunk roads between the same cities.' : p.tip}>
                <Chip dot on={o[p.id]} onClick={() => setOverlay(p.id, !o[p.id])}>{p.id === 'rail' && highways ? 'Motorways' : p.label}</Chip>
              </Tip>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

const TOOL_INFO: Record<ToolId, { name: string; verb: string; tip: string }> = {
  tweezers: { name: 'Tweezers', verb: 'place an oat', tip: 'Click the agar to drop an oat flake. Food draws the mold in.' },
  pipette: { name: 'Pipette', verb: 'drip water', tip: 'Drag to wet the agar. Water keeps it active and wakes a dried sclerotium.' },
  projector: { name: 'Projector', verb: 'paint light', tip: 'Drag to paint light on the agar. The mold pulls away from light.' },
  salt: { name: 'Salt', verb: 'drop a crystal', tip: 'Click to drop a salt crystal. The mold avoids salty agar.' },
  scalpel: { name: 'Scalpel', verb: 'cut tubes', tip: 'Drag a line across tubes to cut them. Watch the network reroute.' },
  tablets: { name: 'Tablets', verb: 'place a food tablet', tip: 'Food tablets in five protein to carbohydrate ratios, color coded from sugary blue to protein-rich red. Pick a ratio, then click the agar.' },
  bridge: { name: 'Bitter bridge', verb: 'drag a bitter strip', tip: 'Drag to lay a narrow agar strip laced with quinine. The mold hates it at first, and gets used to it with practice.' },
  fuse: { name: 'Fuse', verb: 'drag from one plasmodium to another', tip: 'Drag between two plasmodia to bring them together. Once a vein joins them they become one, and share what they have learned.' },
  env: { name: 'Environment', verb: 'set the pulse schedule', tip: 'Schedule short cold or dry pulses at a fixed interval. Each pulse slows the mold down. Then stop them and watch.' },
  strain: { name: 'Strains', verb: 'choose a strain', tip: 'Switch the culture to another strain: a different appetite for exploring, speed and color. Each comes with a field note.' },
  dye: { name: 'Food dye', verb: 'drop blue dye on a tube', tip: 'Click a tube to drop blue food colouring into it. Watch the ink slosh back and forth with each pulse and race along the network far faster than it could spread on its own.' },
};

/** Food tablet ratios (mirrors TABLET_RATIOS in src/render/food.ts; kept here so the HUD does not load three). */
export const TABLETS: readonly { label: string; color: string; tip: string }[] = [
  { label: '1:3', color: '#2f6fd0', tip: 'One part protein to three parts carbohydrate: sugary.' },
  { label: '1:2', color: '#1f9e9a', tip: 'One part protein to two parts carbohydrate.' },
  { label: '1:1', color: '#6f5fd0', tip: 'Equal protein and carbohydrate.' },
  { label: '2:1', color: '#b04fae', tip: 'Two parts protein to one: the mix it grows best on (Dussutour et al. 2010).' },
  { label: '3:1', color: '#d04a72', tip: 'Three parts protein to one: protein-rich.' },
];

function TabletCard() {
  const r = hud.tabletRatio.value;
  return (
    <div class="bl-toolcard bl-card bl-paper bl-enter">
      <Label>Tablet ratio, protein : carbohydrate</Label>
      <div class="bl-chips">
        {TABLETS.map((t, i) => (
          <Tip up text={t.tip}>
            <Chip on={r === i} onClick={() => { hud.tabletRatio.value = i; }}><span class="bl-swatch" style={{ background: t.color }} />{t.label}</Chip>
          </Tip>
        ))}
      </div>
    </div>
  );
}

const INTERVALS = [15, 30, 45, 60, 75, 90] as const;
const DURATIONS = [5, 10, 15] as const;
const COUNTS = [1, 2, 3, 5, 0] as const;

function EnvCard() {
  const s = hud.pulse.value;
  const [hooked, setHooked] = useState(() => hasPulseHook(getLook()));
  const set = (p: Partial<PulseSchedule>) => {
    hud.pulse.value = { ...hud.pulse.value, ...p };
    if (hud.pulse.value.running) setHooked(applyPulseSchedule());
  };
  const run = (on: boolean) => { hud.pulse.value = { ...hud.pulse.value, running: on }; setHooked(applyPulseSchedule()); };
  return (
    <div class="bl-toolcard bl-card bl-paper bl-enter">
      <Label>Environment controller</Label>
      <div class="bl-toolcard-row"><span class="bl-toolcard-k">Every</span><div class="bl-chips">{INTERVALS.map((m) => <Chip on={s.intervalMin === m} onClick={() => set({ intervalMin: m })}>{m} min</Chip>)}</div></div>
      <div class="bl-toolcard-row"><span class="bl-toolcard-k">For</span><div class="bl-chips">{DURATIONS.map((m) => <Chip on={s.durationMin === m} onClick={() => set({ durationMin: m })}>{m} min</Chip>)}</div></div>
      <div class="bl-toolcard-row"><span class="bl-toolcard-k">Pulse</span><Segmented value={s.kind} options={[{ id: 'cold', label: 'Cold' }, { id: 'dry', label: 'Dry' }, { id: 'both', label: 'Cold and dry' }]} onChange={(k) => set({ kind: k })} /></div>
      <div class="bl-toolcard-row"><span class="bl-toolcard-k">Pulses</span><div class="bl-chips">{COUNTS.map((n) => <Chip on={s.count === n} onClick={() => set({ count: n })}>{n === 0 ? 'until stopped' : String(n)}</Chip>)}</div></div>
      <div class="bl-toolcard-row">
        {s.running ? <Button onClick={() => run(false)}>Stop the pulses</Button> : <Button onClick={() => run(true)}>Start the pulses</Button>}
        <span class="bl-toolcard-note">{hooked ? (s.running ? `Pulsing every ${s.intervalMin} min.` : 'Off.') : 'The pulse hardware is not wired to this dish yet.'}</span>
      </div>
    </div>
  );
}

function StrainCard() {
  const cur = hud.strain.value;
  const s = STRAINS.find((x) => x.id === cur) ?? STRAINS[0]!;
  return (
    <div class="bl-toolcard bl-card bl-paper bl-enter">
      <Label>Strain</Label>
      <div class="bl-chips is-wrap">
        {STRAINS.map((x) => <Chip on={x.id === cur} onClick={() => applyStrain(x.id)}><span class="bl-swatch" style={{ background: x.tint }} />{x.name}</Chip>)}
      </div>
      <p class="bl-toolcard-note is-field">{s.fieldNote}</p>
    </div>
  );
}

/** The food dye card: what the dropper shows, in plain English, with the source. */
function DyeCard() {
  return (
    <div class="bl-toolcard bl-card bl-paper bl-enter">
      <Label>Food dye</Label>
      <p class="bl-toolcard-note is-field">The cytoplasm in the tubes streams back and forth about once every two minutes, and the tubes squeeze in a travelling wave. Each slosh smears a drop of dye along the tube, so it spreads through the whole network far faster than plain diffusion would carry it.</p>
      <p class="bl-toolcard-note">Alim, Amselem, Peaudecerf, Brenner and Pringle 2013, PNAS: random network peristalsis organizes fluid flows across an individual.</p>
    </div>
  );
}

function Toast() {
  const t = hud.toast.value;
  return t ? <div key={t} class="bl-toast bl-card bl-paper bl-enter">{t}</div> : null;
}

const KEY_ORDER = 'QWERTYUIOPA';

function ToolTray() {
  const tool = hud.tool.value; const allowed = hud.toolsAllowed.value;
  const uses = hud.toolUses.value;
  const cfg = trayConfig.value;
  // Only the tools this dish uses (E8), in the order of their keys (Q W E R T Y U I O P A) so the hotkeys read left to right.
  const tray = ALL_TOOLS.filter((t) => allowed.includes(t)).sort((a, b) => KEY_ORDER.indexOf(TOOL_KEY_OF[a]) - KEY_ORDER.indexOf(TOOL_KEY_OF[b]));
  const verb = (t: ToolId): string => cfg.verbs[t] ?? TOOL_INFO[t].verb;
  // One info surface at a time (T5): while a tool card is open the tray's tooltips stay hidden.
  const card = tool === 'tablets' || tool === 'env' || tool === 'strain' || tool === 'dye';
  return (
    <div class={cx('bl-tray', card && 'has-card')}>
      {tool === 'tablets' && <TabletCard />}
      {tool === 'env' && <EnvCard />}
      {tool === 'strain' && <StrainCard />}
      {tool === 'dye' && <DyeCard />}
      <Toast />
      {tray.length > 0 && (
        <div class={cx('bl-tray-felt', tray.length > 6 && 'is-dense')}>
          {tray.map((t) => {
            const on = tool === t;
            return (
              <Tip up text={cfg.tips[t] ?? TOOL_INFO[t].tip}>
                <button type="button" class={cx('bl-tool', on && 'is-on')} aria-pressed={on}
                  onPointerEnter={() => sfx('tick')} onPointerDown={(e) => inkFlash(e)}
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
      )}
      {(tray.length > 0 || hud.micro.value === 'pick') && (
        <div class={cx('bl-tray-hint', (tool || hud.micro.value === 'pick') && 'is-on')}>
          {hud.micro.value === 'pick' ? <>Microscope: click a <b>tube</b> on the dish to look inside it. <span class="bl-key">Esc</span> cancels.</> : tool ? (PANEL_TOOLS.has(tool)
            ? <>Open: <b>{TOOL_INFO[tool].name}</b>, {verb(tool)} above. <span class="bl-key">Esc</span> closes it.</>
            : <>In hand: <b>{TOOL_INFO[tool].name}</b>, {verb(tool)} on the dish. <span class="bl-key">Esc</span> puts it down.</>) : 'Pick up a tool from the tray.'}
        </div>
      )}
    </div>
  );
}

/** Click flashes, the scalpel line and the cursor ring over the dish. */
function DishFx() {
  const layer = useRef<HTMLDivElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  const scope = useRef<HTMLDivElement>(null);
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
      // Microscope armed: an objective reticle that locks on over tubes.
      const sc = scope.current; if (!sc) return;
      const picking = hud.micro.value === 'pick' && e.target === getCanvas();
      sc.style.opacity = picking ? '1' : '0';
      sc.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
      sc.classList.toggle('is-tube', picking && microHover(e.clientX, e.clientY));
    };
    window.addEventListener('pointermove', move);
    return () => window.removeEventListener('pointermove', move);
  }, []);
  const t = hud.tool.value;
  return (
    <div class="bl-fx" ref={layer}>
      <div ref={ring} class={cx('bl-cursor', t && `is-${t}`)}><span /></div>
      <div ref={scope} class="bl-scope" aria-hidden="true">
        <svg viewBox="-24 -24 48 48"><circle r="15" /><circle r="21" class="bl-scope-outer" /><line x1="-21" y1="0" x2="-9" y2="0" /><line x1="9" y1="0" x2="21" y2="0" /><line x1="0" y1="-21" x2="0" y2="-9" /><line x1="0" y1="9" x2="0" y2="21" /></svg>
      </div>
      {cut && <svg class={cx('bl-cut', t && LINE_TOOLS.has(t) && `is-${t}`)}><line x1={cut.a.x} y1={cut.a.y} x2={cut.b.x} y2={cut.b.y} /></svg>}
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
    // Decluttered (M8 M10): places come biggest first; each label takes the first of four spots around its
    // town that clears the labels already placed, and a town with no free spot goes unlabelled until
    // the camera zooms in far enough to make room.
    let sizes: [number, number][] = [];
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    return onDishFrame((look) => {
      const el = box.current; const c = getCanvas(); if (!el || !c) return;
      const kids = el.children;
      if (sizes.length !== kids.length) sizes = Array.from(kids, (k) => [(k as HTMLElement).offsetWidth, (k as HTMLElement).offsetHeight]);
      const placed: [number, number, number, number][] = [];
      const pad = 3;
      look.places.forEach((n, i) => {
        const k = kids[i] as HTMLElement | undefined; if (!k) return;
        const s = dishToScreen(look, c, { x: n.x, y: n.y });
        if (!s) { k.style.opacity = '0'; return; }
        const [w, h] = sizes[i] ?? [0, 0];
        // Offsets from the CSS spot (above right of the town): above left, below right, below left.
        const spots: [number, number][] = [[0, 0], [-w - 0.7 * rem, 0], [0, 1.55 * rem + 0.35 * rem], [-w - 0.7 * rem, 1.9 * rem]];
        let pick: [number, number] | null = null;
        for (const [dx, dy] of spots) {
          const x0 = s.x + 0.35 * rem + dx; const y0 = s.y - 1.55 * rem + dy;
          if (placed.some(([a, b, cc, d]) => x0 < cc + pad && x0 + w + pad > a && y0 < d + pad && y0 + h + pad > b)) continue;
          placed.push([x0, y0, x0 + w, y0 + h]); pick = [dx, dy]; break;
        }
        k.style.opacity = pick ? '1' : '0';
        const [dx, dy] = pick ?? [0, 0];
        k.style.transform = `translate(${s.x + dx}px, ${s.y + dy}px)`;
      });
    });
  }, [on]);
  if (!on) return null;
  return <div class="bl-labels" ref={box}>{places.map((n) => <span>{n.name}</span>)}</div>;
}

/** Effect labels pinned to the dish (T3), projected every frame, faded out when their time is up. */
function DishTags() {
  const box = useRef<HTMLDivElement>(null);
  const tags = hud.tags.value;
  useEffect(() => {
    if (!tags.length) return;
    return onDishFrame((look) => {
      const el = box.current; const c = getCanvas(); if (!el || !c) return;
      const now = performance.now();
      tags.forEach((t, i) => {
        const k = el.children[i] as HTMLElement | undefined; if (!k) return;
        const s = dishToScreen(look, c, { x: t.x, y: t.y });
        const left = (t.until - now) / 1000;
        k.style.opacity = !s || left <= 0 ? '0' : String(Math.min(1, left / 0.8));
        if (s) k.style.transform = `translate(${s.x}px, ${s.y}px)`;
      });
      if (tags.every((t) => t.until <= now)) hud.tags.value = [];
    });
  }, [tags]);
  if (!tags.length) return null;
  return <div class="bl-tags" ref={box}>{tags.map((t) => <span key={t.key}>{t.text}</span>)}</div>;
}

/** Under the microscope: what you are looking at, and the way back. */
function MicroCard() {
  const m = hud.micro.value;
  if (m !== 'on' && m !== 'enter') return null;
  const t = getLook()?.microscope.tube;
  return (
    <div class="bl-micro-card bl-card bl-paper bl-enter">
      <Label>Microscope</Label>
      <p class="bl-micro-line">{t ? `A tube about ${Math.round(t.widthUm / 10) * 10} um wide under the ${t.objective.mag}x phase objective. The cytoplasm streams one way, slows, stops and turns back, about once every two minutes of sim time.` : 'Focusing.'}</p>
      <Button quiet hotkey="Esc" onClick={() => exitMicroscope()}>Back to the dish</Button>
    </div>
  );
}

export function Hud() {
  const m = hud.micro.value;
  return (
    <div class={cx('bl-hud', (m === 'enter' || m === 'on' || m === 'exit') && 'is-micro', m === 'pick' && 'is-pick')}>
      <MicroCard />
      <DishFx />
      <CityLabels />
      <DishTags />
      {mode.value !== 'blob' && <GuidanceCard />}
      <LabClock />
      <TopRight />
      <ToolTray />
      <ToyDrawer />
    </div>
  );
}

/** Where a level flow's results plate appears (set resultsSlot). */
export function ResultsLayer() {
  const r = resultsSlot.value;
  return <div class={cx('bl-results-slot', r !== null && 'is-on')}>{r !== null && <div class="bl-enter">{r}</div>}</div>;
}
