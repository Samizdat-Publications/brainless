// Main menu (shot S9): an open lab notebook over the dimmed live dish on the bench. The left page is
// the title page; the right page is the contents and the pages it opens (Experiments, Settings,
// Credits) and opens the modes.
import './menu.css';
import type { ComponentChildren } from 'preact';
import { menuPage, mode, hud, settings, updateSettings, type MenuPage, type QualityTier } from '../../app/state.ts';
import { listExperiments, startExperiment, startSandbox, goToMenu } from '../../app/shell.ts';
import { openBlob } from '../../modes/blob/state.ts';
import { openMapLab } from '../../modes/maplab/state.ts';
import { clockParts } from '../../app/speed.ts';
import { sfx } from '../../app/sfx.ts';
import { Button, Label, Pencil, Segmented, Slider, Stamp, Tape, Toggle, cx, inkFlash } from '../kit/kit.tsx';
import { CREDITS } from './credits.ts';
import { volumes, setVolume, type BusId } from '../../audio/index.ts';
import { startBeat } from '../../modes/beat/state.ts';
import { progress } from '../../modes/experiments/index.tsx';

const MEDAL_NAME = { gold: 'Gold', silver: 'Silver', bronze: 'Bronze' } as const;

function go(p: MenuPage) { sfx('page'); menuPage.value = p; }

function Entry(p: { n: string; title: string; note: string; onClick: () => void; later?: boolean; small?: boolean }) {
  return (
    <li>
      <button type="button" class={cx('bl-entry', p.small && 'is-small')} onPointerEnter={() => sfx('tick')}
        onPointerDown={(e) => inkFlash(e)} onClick={() => { sfx('tap'); p.onClick(); }}>
        <span class="bl-entry-n">{p.n}</span>
        <span class="bl-entry-body">
          <span class="bl-entry-title">{p.title}<svg class="bl-underline" viewBox="0 0 200 8" preserveAspectRatio="none"><path d="M2 5 C40 2 90 7 140 4 S190 3 198 5" /></svg></span>
          {!p.small && <span class="bl-entry-note">{p.note}</span>}
        </span>
        <span class="bl-leader" />
        {p.later ? <span class="bl-entry-later">later build</span> : <span class="bl-entry-arrow" aria-hidden="true">&#8594;</span>}
      </button>
    </li>
  );
}

function Contents() {
  return (
    <div class="bl-page-body">
      <div class="bl-page-head"><Label>Contents</Label><span class="bl-folio">p. 1</span></div>
      <ol class="bl-entries">
        <Entry n="I" title="Experiments" note="Nine published studies, set up on your bench" onClick={() => go('experiments')} />
        <Entry n="II" title="Sandbox" note="One living dish and every tool on the tray" onClick={() => void startSandbox()} />
        <Entry n="III" title="Map Lab" note="Cities become oats, mountains and sea become light" onClick={() => void openMapLab()} />
        <Entry n="IV" title="The Blob" note="A culture of your own to feed and keep" onClick={() => void openBlob()} />
        <Entry n="V" title="Beat the Mold" note="Draw a rail network against it, same cities" onClick={() => void startBeat()} />
      </ol>
      <ol class="bl-entries is-minor">
        <Entry n="" title="Settings" note="" small onClick={() => go('settings')} />
        <Entry n="" title="Credits" note="" small onClick={() => go('credits')} />
      </ol>
    </div>
  );
}

function Back() {
  return <button type="button" class="bl-back" onPointerEnter={() => sfx('tick')} onClick={() => go('home')}><span aria-hidden="true">&#8592;</span> Contents <span class="bl-key">Esc</span></button>;
}

function Experiments() {
  return (
    <div class="bl-page-body">
      <div class="bl-page-head"><Back /><span class="bl-folio">p. 3</span></div>
      <h2 class="bl-h2">Experiments</h2>
      <p class="bl-pencil bl-lede">Each one recreates a published study. Match what the scientists saw, then try to beat it.</p>
      <ol class="bl-exp">
        {listExperiments().map((x) => {
          // Completion and the best medal per row, from the saved campaign progress (E10).
          const lp = progress.value.levels[`level${x.number}`];
          const medal = lp?.medal ?? null;
          return (
            <li class={cx(!x.preset && 'is-closed', medal && `has-${medal}`)}>
              <span class="bl-exp-n">{String(x.number).padStart(2, '0')}</span>
              <span class="bl-exp-body"><span class="bl-exp-title">{x.title}</span><span class="bl-exp-src">{x.source}</span></span>
              <span class={cx('bl-exp-medal', medal && `is-${medal}`)} title={medal ? `${MEDAL_NAME[medal]} medal` : lp?.runs ? 'Run, no medal yet' : 'Not run yet'}>
                {medal ? <><svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.2" /></svg>{MEDAL_NAME[medal]}</> : lp?.runs ? 'tried' : null}
              </span>
              {x.preset
                ? <Button quiet onClick={() => void startExperiment(x.id)}>Set up</Button>
                : <Pencil class="bl-exp-wip">still being written up</Pencil>}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

const QUALITY: readonly { id: QualityTier; label: string }[] = [{ id: 'low', label: 'Low' }, { id: 'medium', label: 'Medium' }, { id: 'high', label: 'High' }];

const SOUND: readonly { id: BusId; label: string }[] = [
  { id: 'master', label: 'Master' }, { id: 'music', label: 'Music' }, { id: 'ambience', label: 'Ambience' },
  { id: 'sfx', label: 'Effects' }, { id: 'voice', label: 'Voice' }, { id: 'organism', label: 'Organism' },
];

function Settings() {
  const s = settings.value;
  const vol = volumes.value;
  return (
    <div class="bl-page-body">
      <div class="bl-page-head"><Back /><span class="bl-folio">p. 41</span></div>
      <h2 class="bl-h2">Settings</h2>
      <div class="bl-settings">
        <div class="bl-set-row"><span class="bl-set-label">Quality</span><Segmented value={s.quality} options={QUALITY} onChange={(q) => updateSettings({ quality: q })} /></div>
        <Pencil class="bl-set-note">Lower quality draws the dish at a smaller size, for slower graphics cards.</Pencil>
        <div class="bl-set-sound">
          {SOUND.map((b) => <Slider label={b.label} value={vol[b.id]} onInput={(v) => setVolume(b.id, v)} />)}
        </div>
        <Pencil class="bl-set-note">Organism is the quiet sound of the mold itself, kept low by default.</Pencil>
        <Toggle label="Reduce motion" on={s.reduceMotion} onChange={(on) => updateSettings({ reduceMotion: on })} />
      </div>
    </div>
  );
}

function Credits() {
  return (
    <div class="bl-page-body">
      <div class="bl-page-head"><Back /><span class="bl-folio">p. 42</span></div>
      <h2 class="bl-h2">Credits</h2>
      <div class="bl-credits bl-scroll">
        <p class="bl-credit-made">Made by Samizdat Publications.</p>
        {CREDITS.map((g) => (
          <section>
            <Label>{g.heading}</Label>
            <ul>
              {g.items.map((i) => (
                <li><span class="bl-c-what">{i.what}</span><span class="bl-c-who">{i.who}</span><span class="bl-c-lic">{i.licence}</span>{i.url && <span class="bl-c-url">{i.url}</span>}</li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

/** Pencil sketch on the title page: a few oats joined the way the mold joins them. */
function Sketch() {
  const n: [number, number][] = [[30, 40], [92, 22], [150, 52], [118, 104], [52, 112], [176, 120], [210, 70]];
  const e: [number, number][] = [[0, 1], [1, 2], [2, 3], [3, 4], [4, 0], [2, 6], [3, 5], [5, 6], [1, 3]];
  return (
    <svg class="bl-sketch" viewBox="0 0 240 150" aria-hidden="true">
      {e.map(([a, b]) => { const p = n[a]!; const q = n[b]!; const mx = (p[0] + q[0]) / 2 + (a % 2 ? 4 : -3); const my = (p[1] + q[1]) / 2 + (b % 2 ? -3 : 4); return <path d={`M${p[0]} ${p[1]} Q${mx} ${my} ${q[0]} ${q[1]}`} />; })}
      {n.map(([x, y]) => <ellipse cx={x} cy={y} rx="5.5" ry="4.2" />)}
    </svg>
  );
}

function TitlePage() {
  const { hour } = clockParts(hud.simSeconds.value);
  return (
    <div class="bl-page-body bl-title-page">
      <div class="bl-page-head"><Label>Lab notebook, vol. 3</Label><span class="bl-folio">P. polycephalum</span></div>
      <h1 class="bl-title">BRAINLESS</h1>
      <p class="bl-sub">Experiments with a single cell that solves mazes, lays out railways and remembers where it has been, all without a brain.</p>
      <div class="bl-specimen">
        <Tape x="-1.4rem" y="-0.6rem" angle={-8} />
        <Tape x="calc(100% - 3.8rem)" y="calc(100% - 0.9rem)" angle={-5} />
        <dl>
          <dt>Specimen</dt><dd><i>Physarum polycephalum</i>, plasmodium</dd>
          <dt>Medium</dt><dd>plain agar, kept dark and damp</dd>
          <dt>Diet</dt><dd>rolled oats</dd>
        </dl>
      </div>
      <div class="bl-sketch-wrap">
        <Sketch />
        <Pencil class="bl-sketch-note" angle={-4}>tubes thicken where food flows, the rest fade</Pencil>
      </div>
      <div class="bl-title-foot">
        <Pencil angle={-2}>culture on the bench: hour {hour}</Pencil>
        <Stamp angle={-8}>Live culture</Stamp>
      </div>
    </div>
  );
}

function RightPage() {
  const p = menuPage.value;
  const body: Record<MenuPage, () => ComponentChildren> = { home: Contents, experiments: Experiments, settings: Settings, credits: Credits };
  const B = body[p];
  return <div key={p} class="bl-swap bl-enter"><B /></div>;
}

export function MainMenu() {
  return (
    <div class="bl-menu">
      <div class="bl-spread">
        <div class="bl-sheet bl-left bl-paper bl-grid"><TitlePage /></div>
        <div class="bl-rings" aria-hidden="true">{Array.from({ length: 17 }, () => <span />)}</div>
        <div class="bl-sheet bl-right bl-paper bl-grid"><RightPage /></div>
      </div>
    </div>
  );
}

const STUBS: Record<'maplab' | 'beat', { title: string; body: string; note: string }> = {
  maplab: {
    title: 'Map Lab',
    body: 'Pick any region on Earth. Its cities become oat flakes, its mountains and sea become light the mold avoids, and the network it grows can be laid over the real roads and rail.',
    note: 'This page opens in a later build.',
  },
  beat: {
    title: 'Beat the Mold',
    body: 'You draw a rail network with a pen while the mold grows its own on the same cities. Both are scored on cost, travel time and how well they survive a cut. Tokyo comes first.',
    note: 'The pen is being sharpened for a later build.',
  },
};

export function StubPage() {
  const m = mode.value;
  if (m !== 'beat') return null;
  const s = STUBS[m];
  return (
    <div class="bl-stub">
      <div key={m} class="bl-stub-card bl-card bl-paper bl-index bl-enter">
        <Tape x="42%" y="-0.7rem" angle={-3} />
        <div class="bl-stub-head"><Label>Notebook page</Label><Stamp ink angle={-7}>Later build</Stamp></div>
        <h2 class="bl-h2">{s.title}</h2>
        <p class="bl-stub-body">{s.body}</p>
        <Pencil class="bl-stub-note">{s.note}</Pencil>
        <div class="bl-stub-actions"><Button onClick={() => goToMenu()} hotkey="Esc">Back to the notebook</Button></div>
      </div>
    </div>
  );
}
