// Main menu (shot S9): an open lab notebook over the dimmed live dish on the bench. The left page is
// the title page; the right page is the contents and the pages it opens (Experiments, Settings,
// Credits) and opens the modes.
import './menu.css';
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { signal } from '@preact/signals';
import { menuPage, mode, hud, settings, updateSettings, type FrameCap, type MenuPage, type QualityTier, type Settings as SettingsT } from '../../app/state.ts';
import { benchmarkQuality, listExperiments, setKeyCapture, startExperiment, startSandbox, goToMenu } from '../../app/shell.ts';
import { ACTION_LABELS, keyHint, keys, keysVersion, type GameAction } from '../../app/keys.ts';
import { keyLabel, normalizeKey } from '../../core/input/index.ts';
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

const QUALITY: readonly { id: QualityTier; label: string }[] = [{ id: 'low', label: 'Low' }, { id: 'medium', label: 'Medium' }, { id: 'high', label: 'High' }, { id: 'ultra', label: 'Ultra' }];
const CAPS: readonly { id: string; label: string }[] = [{ id: '0', label: 'Off' }, { id: '30', label: '30' }, { id: '60', label: '60' }, { id: '120', label: '120' }];

const SOUND: readonly { id: BusId; label: string }[] = [
  { id: 'master', label: 'Master' }, { id: 'music', label: 'Music' }, { id: 'ambience', label: 'Ambience' },
  { id: 'sfx', label: 'Effects' }, { id: 'voice', label: 'Voice' }, { id: 'organism', label: 'Organism' },
];

type SetTab = 'display' | 'sound' | 'keys';
const SET_TABS: readonly { id: SetTab; label: string }[] = [{ id: 'display', label: 'Display' }, { id: 'sound', label: 'Sound' }, { id: 'keys', label: 'Keys' }];
const setTab = signal<SetTab>('display');
const benchBusy = signal(false);

function qualityNote(s: SettingsT): string {
  if (benchBusy.value) return 'Timing the graphics card for 3 seconds...';
  if (s.qualitySource === 'auto' && s.benchMs !== null) return `Picked by the 3 second test: a frame took ${s.benchMs.toFixed(1)} ms at High.`;
  if (s.qualitySource === 'user') return s.benchMs !== null ? `Your choice. The 3 second test measured ${s.benchMs.toFixed(1)} ms a frame at High.` : 'Your choice.';
  return 'Lower tiers draw the dish at a smaller size, for slower graphics cards. Ultra draws it larger than the screen and scales it down.';
}

function DisplaySettings() {
  const s = settings.value;
  const rerun = async () => { if (benchBusy.value) return; benchBusy.value = true; try { await benchmarkQuality(); } finally { benchBusy.value = false; } };
  return (
    <>
      <div class="bl-set-row"><span class="bl-set-label">Quality</span><Segmented value={s.quality} options={QUALITY} onChange={(q) => updateSettings({ quality: q, qualitySource: 'user' })} /></div>
      <div class="bl-set-bench">
        <Pencil class="bl-set-note">{qualityNote(s)}</Pencil>
        <Button quiet disabled={benchBusy.value} onClick={() => void rerun()}>Test again</Button>
      </div>
      <Slider label="Resolution" value={s.resScale} min={0.5} max={1} step={0.05} format={(v) => `${Math.round(v * 100)}%`} onInput={(v) => updateSettings({ resScale: Math.round(v * 20) / 20 })} />
      <div class="bl-set-row"><span class="bl-set-label">Frame cap</span><Segmented value={String(s.frameCap)} options={CAPS} onChange={(c) => updateSettings({ frameCap: Number(c) as FrameCap })} /></div>
      <Pencil class="bl-set-note">A cap saves power and fan noise on laptops. Off follows the display.</Pencil>
      <Toggle label="Reduce motion (camera cuts instead of glides, no drifting backdrops)" on={s.reduceMotion} onChange={(on) => updateSettings({ reduceMotion: on })} />
      <Toggle label="Colorblind-safe overlays (blue, sky blue and pink lines, wider)" on={s.colorblind} onChange={(on) => updateSettings({ colorblind: on })} />
    </>
  );
}

function SoundSettings() {
  const vol = volumes.value;
  return (
    <>
      <div class="bl-set-sound">
        {SOUND.map((b) => <Slider label={b.label} value={vol[b.id]} onInput={(v) => setVolume(b.id, v)} />)}
      </div>
      <Pencil class="bl-set-note">Organism is the quiet sound of the mold itself: a wet crackle as it spreads, a low swell with its streaming, a rustle when it pulls back. It starts low.</Pencil>
    </>
  );
}

function KeySettings() {
  void keysVersion.value;
  const [wait, setWait] = useState<GameAction | null>(null);
  const [note, setNote] = useState<string>('Click a key, then press the new one. Esc always steps back and cannot be rebound.');
  useEffect(() => {
    if (!wait) return;
    setKeyCapture(true);
    const on = (e: KeyboardEvent) => {
      e.preventDefault(); e.stopPropagation();
      if (e.key === 'Escape') { setWait(null); setNote('Left as it was.'); return; }
      const r = keys.rebind(wait, e.key);
      if (!r.ok) { setNote(`${keyLabel(normalizeKey(e.key))} is kept for the browser or the game. Try another key.`); return; }
      sfx('toggle');
      const label = ACTION_LABELS.find((x) => x.id === wait)?.label ?? wait;
      const other = r.swapped ? ACTION_LABELS.find((x) => x.id === r.swapped)?.label ?? r.swapped : null;
      setNote(other ? `${label} is now ${keyHint(wait)}; ${other} moved to ${keyHint(r.swapped!)}.` : `${label} is now ${keyHint(wait)}.`);
      setWait(null);
    };
    window.addEventListener('keydown', on, { capture: true });
    return () => { window.removeEventListener('keydown', on, { capture: true }); setKeyCapture(false); };
  }, [wait]);
  return (
    <>
      <Pencil class="bl-set-note bl-keys-note">{wait ? `Press the new key for ${ACTION_LABELS.find((x) => x.id === wait)?.label ?? wait} (Esc to cancel).` : note}</Pencil>
      <ul class="bl-keys">
        {ACTION_LABELS.map((a) => (
          <li>
            <span class="bl-keys-label">{a.label}</span>
            <button type="button" class={cx('bl-keycap', wait === a.id && 'is-wait')} data-action={a.id} onPointerEnter={() => sfx('tick')}
              onClick={() => { sfx('tap'); setWait(wait === a.id ? null : a.id); }}>{wait === a.id ? '...' : keyHint(a.id)}</button>
          </li>
        ))}
      </ul>
      <div class="bl-keys-foot"><Button quiet disabled={keys.isDefault()} onClick={() => { keys.reset(); setNote('Every key is back to the original layout.'); }}>Reset all keys</Button></div>
    </>
  );
}

function Settings() {
  const t = setTab.value;
  return (
    <div class="bl-page-body">
      <div class="bl-page-head"><Back /><span class="bl-folio">p. 41</span></div>
      <h2 class="bl-h2">Settings</h2>
      <div class="bl-set-tabs" role="tablist">
        {SET_TABS.map((x) => (
          <button type="button" role="tab" aria-selected={t === x.id} class={cx('bl-set-tab', t === x.id && 'is-on')} data-tab={x.id}
            onPointerEnter={() => sfx('tick')} onClick={() => { sfx('page'); setTab.value = x.id; }}>{x.label}</button>
        ))}
      </div>
      <div key={t} class="bl-settings bl-scroll bl-fade-edges bl-enter">
        {t === 'display' ? <DisplaySettings /> : t === 'sound' ? <SoundSettings /> : <KeySettings />}
      </div>
    </div>
  );
}

function Credits() {
  return (
    <div class="bl-page-body">
      <div class="bl-page-head"><Back /><span class="bl-folio">p. 42</span></div>
      <h2 class="bl-h2">Credits</h2>
      <div class="bl-credits bl-scroll bl-fade-edges">
        <p class="bl-credit-made">Made by Samizdat Publications. Every asset that ships and its licence.</p>
        {CREDITS.map((g) => (
          <section>
            <h3 class="bl-credit-h">{g.heading}</h3>
            <ul>
              {g.items.map((i) => (
                <li>
                  <span class="bl-c-what">{i.what}</span>
                  <span class="bl-c-who">{i.who}</span>
                  <span class="bl-c-meta"><span class="bl-c-lic">{i.licence}</span>{i.url && <span class="bl-c-url">{i.url}</span>}</span>
                </li>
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
