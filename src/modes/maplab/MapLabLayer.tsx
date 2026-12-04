// Map Lab screens: the picker (a world map to drop a window anywhere, the daily challenge, the curated
// regions, a preview of the towns) and the live panel beside the growing dish (score against the real
// roads, personal best, poster and STL exports).
import { useEffect, useRef } from 'preact/hooks';
import { Button, Chip, Label, Pencil, Stamp, Tape, Tip, cx } from '../../ui/kit/kit.tsx';
import { goToMenu, setOverlay } from '../../app/shell.ts';
import { hud } from '../../app/state.ts';
import { clockParts } from '../../app/speed.ts';
import { startBeat } from '../beat/state.ts';
import { sfx } from '../../app/sfx.ts';
import { CURATED, utcDate } from '../../maplab/regions.ts';
import type { WorldData } from '../../maplab/region.ts';
import { JUDGE_HOURS, choose, chooseCustom, closePoster, exportPoster, exportStl, grow, ml, openMapLab, savePoster, todaySpecName, todayToken } from './state.ts';
import { TimelapseControl } from '../../ui/hud/Timelapse.tsx';
import './maplab.css';

const pct = (v: number) => `${Math.round(v * 100)}%`;
const f2 = (v: number) => (Number.isFinite(v) ? v.toFixed(2) : '-');

/** Points of a circle of `rKm` around (lat, lon) on the sphere, as [lon, lat]. */
function circleLL(lat: number, lon: number, rKm: number): [number, number][] {
  const d = rKm / 6371; const p1 = (lat * Math.PI) / 180; const l1 = (lon * Math.PI) / 180;
  const out: [number, number][] = [];
  for (let k = 0; k <= 64; k++) {
    const b = (k / 64) * Math.PI * 2;
    const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b));
    const l2 = l1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
    out.push([((((l2 * 180) / Math.PI + 540) % 360) - 180), (p2 * 180) / Math.PI]);
  }
  return out;
}

function WorldMap({ world }: { world: WorldData }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const preview = ml.preview.value;
  const custom = ml.custom.value;
  useEffect(() => {
    const c = ref.current; if (!c) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = c.clientWidth, H = c.clientHeight;
    c.width = Math.round(W * dpr); c.height = Math.round(H * dpr);
    const g = c.getContext('2d')!; g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const X = (lon: number) => ((lon + 180) / 360) * W; const Y = (lat: number) => ((84 - lat) / 144) * H; // 84N to 60S
    g.clearRect(0, 0, W, H);
    g.strokeStyle = 'rgba(31, 42, 68, 0.08)'; g.lineWidth = 1;
    for (let lo = -180; lo <= 180; lo += 30) { g.beginPath(); g.moveTo(X(lo), 0); g.lineTo(X(lo), H); g.stroke(); }
    for (let la = -60; la <= 84; la += 30) { g.beginPath(); g.moveTo(0, Y(la)); g.lineTo(W, Y(la)); g.stroke(); }
    g.fillStyle = 'rgba(31, 42, 68, 0.16)'; g.strokeStyle = 'rgba(31, 42, 68, 0.55)'; g.lineWidth = 0.8;
    for (const f of world.land) {
      g.beginPath();
      for (let i = 0; i + 1 < f.length; i += 2) { const x = X(f[i]! / 100), y = Y(f[i + 1]! / 100); if (i) g.lineTo(x, y); else g.moveTo(x, y); }
      g.closePath(); g.fill(); g.stroke();
    }
    // curated regions
    for (const r of CURATED) {
      const m = r.clip ? null : [r.lat!, r.lon!];
      if (!m) continue;
      g.fillStyle = 'rgba(176, 106, 20, 0.8)'; g.beginPath(); g.arc(X(m[1]!), Y(m[0]!), 2.5, 0, Math.PI * 2); g.fill();
    }
    // the chosen window: its circle, its towns, and a pin with the region's name, so every pick (the daily
    // challenge, a region from the index, a click) shows where on Earth it is (M8 M7)
    const p = preview?.projection;
    if (p) {
      const rKm = (0.47 * 0.92) * p.kmPerUnit;
      const pts = circleLL(p.lat0, p.lon0, rKm);
      g.strokeStyle = '#b06a14'; g.lineWidth = 2; g.fillStyle = 'rgba(232, 168, 48, 0.25)';
      g.beginPath();
      pts.forEach(([lo, la], i) => { const x = X(lo), y = Y(la); if (i && Math.abs(lo - pts[i - 1]![0]) > 180) g.moveTo(x, y); else if (i) g.lineTo(x, y); else g.moveTo(x, y); });
      g.fill(); g.stroke();
      g.fillStyle = '#1f2a44';
      for (const n of preview.nodes) { g.beginPath(); g.arc(X(n.lon), Y(n.lat), 1.6, 0, Math.PI * 2); g.fill(); }
      const px = X(p.lon0), py = Y(p.lat0);
      g.strokeStyle = 'rgba(31, 42, 68, 0.45)'; g.lineWidth = 1; g.setLineDash([3, 3]);
      g.beginPath(); g.moveTo(px, 0); g.lineTo(px, H); g.moveTo(0, py); g.lineTo(W, py); g.stroke();
      g.setLineDash([]);
      g.fillStyle = '#b06a14'; g.strokeStyle = '#fffcf0'; g.lineWidth = 2;
      g.beginPath(); g.arc(px, py, 5.5, 0, Math.PI * 2); g.fill(); g.stroke();
      g.font = '600 13px Literata, serif';
      const label = preview.title; const tw = g.measureText(label).width;
      const lx = px + 12 + tw + 10 > W ? px - 12 - tw - 10 : px + 12;
      const ly = Math.max(14, Math.min(H - 6, py - 10));
      g.fillStyle = 'rgba(255, 252, 240, 0.92)'; g.strokeStyle = 'rgba(31, 42, 68, 0.55)'; g.lineWidth = 1;
      g.beginPath(); g.rect(lx - 0.5, ly - 13.5, tw + 10, 19); g.fill(); g.stroke();
      g.fillStyle = '#1f2a44'; g.fillText(label, lx + 5, ly + 1);
    }
  }, [world, preview]);
  const pick = (e: MouseEvent) => {
    const c = ref.current; if (!c) return;
    const r = c.getBoundingClientRect();
    const lon = ((e.clientX - r.left) / r.width) * 360 - 180;
    const lat = 84 - ((e.clientY - r.top) / r.height) * 144;
    chooseCustom(lat, lon, custom?.radiusKm ?? 350);
    sfx('drop');
  };
  return <canvas ref={ref} class="bl-ml-world" onClick={pick} aria-label="World map: click to centre a window" />;
}

export function MapLabPicker() {
  const world = ml.world.value;
  const pv = ml.preview.value;
  const token = ml.token.value;
  const custom = ml.custom.value;
  const today = todayToken();
  const best = pv ? ml.bests.value[pv.id] : undefined;
  return (
    <div class="bl-ml">
      <div class="bl-ml-card bl-card bl-paper bl-grid bl-enter">
        <Tape x="46%" y="-0.7rem" angle={-2} />
        <div class="bl-ml-head">
          <div><Label>Map Lab</Label><h2 class="bl-h2">Pick a window on Earth</h2></div>
          <Button quiet onClick={() => goToMenu()} hotkey="Esc">Back to the notebook</Button>
        </div>
        <p class="bl-ml-lede">Towns become oats. Sea, lakes and high ground become light, which it avoids. Click the map anywhere, or take a region from the index.</p>
        <div class="bl-ml-body">
          <div class="bl-ml-left">
            {world ? <WorldMap world={world} /> : <div class="bl-ml-world bl-ml-wait">{ml.busy.value ?? 'Unrolling the world map'}</div>}
            <div class="bl-ml-radius">
              <Label>Window radius</Label>
              <input type="range" min={80} max={2500} step={10} value={custom?.radiusKm ?? 350} disabled={!custom}
                onInput={(e) => { const v = Number((e.target as HTMLInputElement).value); if (custom) chooseCustom(custom.lat, custom.lon, v); }} />
              <span class="bl-ml-mono">{custom ? `${Math.round(custom.radiusKm)} km` : 'click the map first'}</span>
            </div>
          </div>
          <div class="bl-ml-right">
            <button class={cx('bl-ml-daily', token === today && 'is-on')} onClick={() => { void choose(today); sfx('page'); }}>
              <Stamp ink angle={-6}>Daily</Stamp>
              <span class="bl-ml-daily-t">{utcDate()}: {todaySpecName() || 'loading'}</span>
              <span class="bl-ml-daily-s">The same region for everyone today (UTC).</span>
            </button>
            <div class="bl-ml-list">
              {CURATED.map((r) => (
                <button key={r.id} class={cx('bl-ml-item', token === r.id && 'is-on')} onClick={() => { void choose(r.id); sfx('tick'); }}>
                  <span class="bl-ml-item-t">{r.name}{ml.bests.value[r.id] ? <span class="bl-ml-best"> best {pct(ml.bests.value[r.id]!.road)}</span> : null}</span>
                  <span class="bl-ml-item-s">{r.blurb}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
        <div class="bl-ml-foot">
          <div class="bl-ml-preview">
            {ml.previewError.value ? <Pencil>{ml.previewError.value}</Pencil>
              : pv ? <><b>{pv.title}</b>: {pv.nodes.length} towns ({pv.nodes.slice(0, 6).map((n) => n.name).join(', ')}{pv.nodes.length > 6 ? ', ...' : ''}); real roads {pv.roads.metrics.connected ? 'link every town' : 'leave some towns unlinked'}.{best ? ` Your best: ${pct(best.road)} of town links match.` : ''}</>
              : <Pencil>Choose a region.</Pencil>}
          </div>
          <div class="bl-ml-go">
            <Tip text="Draw your own road network over these towns while the mold grows its own, then compare them side by side." up>
              <Button quiet onClick={() => { sfx('page'); void startBeat(token); }} disabled={!pv}>Beat the mold here</Button>
            </Tip>
            <Button onClick={() => { sfx('page'); void grow(); }} disabled={!pv}>Grow it</Button>
          </div>
        </div>
      </div>
    </div>
  );
}

const TIPS = {
  score: 'Of the direct town-to-town links in the mold\'s network, the share the real roads also make (and the other way round). Higher is closer to the real roads.',
  cost: 'Cost: total tube length over the shortest tree joining the same towns. 1.00 is the cheapest possible; lower is cheaper.',
  travel: 'Travel: the average trip between towns over the same trip on the shortest tree. Lower is quicker.',
  ft: 'Fault tolerance: the share of links you can cut without cutting a town off. Higher is sturdier.',
  roads: 'Draw the real expressways and major highways between the same towns (Natural Earth).',
  poster: 'Print this network as a 3600 by 4800 pixel plate with its scores. You see it before you save it.',
  stl: 'Save the network as a 3D-printable relief: an STL file of the tubes raised on a 150 mm plate.',
  beat: 'Draw your own road network over these towns on a fresh dish and race the mold to hour 26.',
} as const;

function PosterPreview() {
  const p = ml.poster.value;
  if (!p) return null;
  return (
    <div class="bl-ml-poster" role="dialog" aria-label="Poster preview">
      <div class="bl-ml-poster-card bl-card bl-paper bl-enter">
        <Tape x="46%" y="-0.7rem" angle={-2} />
        <div class="bl-ml-poster-head"><Label>Poster</Label><span class="bl-ml-mono">3600 x 4800 PNG</span></div>
        <img src={p.url} alt="The printed poster: the network on its plate with the scores" class="bl-ml-poster-img" />
        <p class="bl-ml-poster-note">It saves to your browser's downloads folder as <b>{p.name}</b>.</p>
        <div class="bl-ml-poster-actions">
          <Button quiet hotkey="Esc" onClick={() => closePoster()}>Close</Button>
          <Button onClick={() => { sfx('page'); savePoster(); closePoster(); }}>Save poster</Button>
        </div>
      </div>
    </div>
  );
}

export function MapLabPanel() {
  const map = ml.map.value;
  useEffect(() => {
    if (!ml.poster.value) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); closePoster(); } };
    window.addEventListener('keydown', key, { capture: true });
    return () => window.removeEventListener('keydown', key, { capture: true });
  }, [ml.poster.value]);
  if (!map) return null;
  const s = ml.live.value; const fin = ml.final.value;
  const best = ml.bests.value[map.id];
  const r = map.roads.metrics;
  const roadsOn = hud.overlays.value.rail;
  // One clock: the panel's hour is the lab clock's hour, rounded the same way (M8 M3).
  const hour = clockParts(hud.simSeconds.value).hour;
  const judge = JUDGE_HOURS.toFixed(0);
  // The day-one judgement is the headline once it is in; the live value is secondary (M8 M2).
  const head = fin ?? s;
  const prog = ml.progress.value;
  const bl = ml.baseline.value;
  return (
    <>
      <div class="bl-ml-panel bl-card bl-paper bl-index">
        <div class="bl-ml-panel-head"><Label>Map Lab</Label>{fin ? <Stamp angle={-5}>Day one</Stamp> : null}</div>
        <h3 class="bl-ml-panel-t">{map.title}</h3>
        <Tip text={TIPS.score}>
          <div class="bl-ml-score" data-ml-headline={fin ? 'judged' : 'live'}>
            <span class="bl-ml-big">{head ? pct(head.road) : '-'}</span>
            <span class="bl-ml-big-l">{fin
              ? <>of its town links matched the real roads when judged at hour {judge} ({fin.reached} of {fin.towns} towns linked)</>
              : <>of its town links match the real roads so far{s ? ` (${s.reached} of ${s.towns} towns linked)` : ''}</>}</span>
          </div>
        </Tip>
        {fin && s ? <div class="bl-ml-live" data-ml-live>Still growing: {pct(s.road)} now, at hour {hour}</div> : null}
        <table class="bl-ml-table">
          <thead><tr><th />
            <th><Tip text={TIPS.cost}><span class="bl-ml-th">Cost</span></Tip></th>
            <th><Tip text={TIPS.travel}><span class="bl-ml-th">Travel</span></Tip></th>
            <th><Tip text={TIPS.ft}><span class="bl-ml-th">Fault tol.</span></Tip></th>
          </tr></thead>
          <tbody>
            {fin ? <tr data-ml-row="day-one"><td>Mold, hour {judge} (day one)</td><td>{f2(fin.tl)}</td><td>{f2(fin.md)}</td><td>{f2(fin.ft)}</td></tr> : null}
            {fin && s ? <tr data-ml-row="now"><td>Mold, now (hour {hour})</td><td>{f2(s.tl)}</td><td>{f2(s.md)}</td><td>{f2(s.ft)}</td></tr> : null}
            {!fin ? <tr data-ml-row="live"><td>Mold, so far</td><td>{s ? f2(s.tl) : '-'}</td><td>{s ? f2(s.md) : '-'}</td><td>{s ? f2(s.ft) : '-'}</td></tr> : null}
            <tr class="is-real"><td>Roads</td><td>{f2(r.tl)}</td><td>{f2(r.md)}</td><td>{f2(r.ft)}</td></tr>
          </tbody>
        </table>
        {bl ? <div class="bl-ml-context" data-ml-context>For scale on this region: random networks match {pct(bl.rand)}, the shortest tree {pct(bl.mst)}. Hour {judge} is when the Tokyo paper read its network.</div> : null}
        <div class="bl-ml-better">lower cost and travel are better; higher fault tolerance is better</div>
        <Pencil class="bl-ml-note">{fin ? 'The day-one network is recorded.' : `Live. It is judged at hour ${judge} and keeps growing after.`}{best ? ` Your best day one: ${pct(best.road)}.` : ''}</Pencil>
        <div class="bl-ml-actions">
          <Tip text={TIPS.roads}><Chip dot on={roadsOn} onClick={() => setOverlay('rail', !roadsOn)}>Real roads</Chip></Tip>
          <Tip text={TIPS.poster}><Button quiet onClick={() => void exportPoster()} disabled={!!ml.busy.value}>Poster</Button></Tip>
          <Tip text={TIPS.stl}><Button quiet onClick={() => void exportStl()} disabled={!!ml.busy.value}>STL relief</Button></Tip>
          <Tip text={TIPS.beat}><Button quiet onClick={() => { sfx('page'); void startBeat(ml.token.value); }}>Beat the mold here</Button></Tip>
          <Button quiet onClick={() => { sfx('page'); void openMapLab(); }}>Other region</Button>
        </div>
        <TimelapseControl label={`Map Lab: ${map.title}`} slug="maplab" />
        {ml.busy.value ? (
          <div class="bl-ml-busy" data-ml-busy>
            <span>{ml.busy.value}...</span>
            {prog !== null && <span class="bl-ml-prog"><span style={{ transform: `scaleX(${prog})` }} /></span>}
          </div>
        ) : null}
      </div>
      <PosterPreview />
    </>
  );
}
