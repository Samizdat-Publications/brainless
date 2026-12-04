// The Blob (PLAN M7 part 1): one persistent organism. This module owns its record (name, birth, journal,
// last seen), the live stepping in harness order, snapshots to IndexedDB (every BLOB_SNAPSHOT_MS of real
// time, on tab hide and on pagehide, through core/save), .blob export and import, device-loss recovery,
// and the catch-up hook on load. The dish itself is the 'blob' preset (src/data/blob.ts, D-022).
import { effect, signal } from '@preact/signals';
import {
  SaveStore, SnapshotScheduler, assignState, captureGpu, downloadBytes, packSnapshot, pickFile, restoreGpu,
  stateEntries, stateFromEntries, unpackSnapshot, watchDeviceLoss, type Snapshot, type SnapshotReason,
} from '../../core/save/index.ts';
import { hud, mode } from '../../app/state.ts';
import { getLook, goToMenu, onDishFrame, paintLightVisual, setToolHook, showToast, startBlobDish } from '../../app/shell.ts';
import type { Look } from '../../app/tools.ts';
import { simRateFor } from '../../app/speed.ts';
import { ColonyState, type ColonyRecord } from '../../sim/physarum/colonies/tracker.ts';
import type { FoodKind } from '../../render/food.ts';
import { BLOB_DRY_HUMIDITY, BLOB_DRY_TAU_HOURS, BLOB_FLOOR_AGENTS, BLOB_FLOOR_GRACE_HOURS, BLOB_SNAPSHOT_MS } from '../../data/blob.ts';
import { catchUp, type CatchUpResult } from './catchup.ts';

/** Snapshot format of the Blob (bump on any change to the saved fields; old saves are refused with a message). */
export const BLOB_FORMAT = 1;
/** File signature of .blob files and IndexedDB records (8 ASCII characters). */
export const BLOB_MAGIC = 'BRNBLOB1';
const DB_NAME = 'brainless';
const SLOT = 'blob';
/** Starving this long (sim seconds) reads as hungry, before the state machine starts drying it. */
const HUNGRY_AFTER = 2 * 3600;
/** Repeats of the same kind of event within this many sim seconds fold into one journal line. */
const FOLD_SECONDS = 30 * 60;
/** A colony this big (agents) counts as a piece of the Blob in split and fuse events. */
const PIECE_AGENTS = 1500;
const MAX_EVENTS = 400;
/** Most steps one pump call may run (keeps the frame responsive at 100x). */
const PUMP_MAX = 600;

export type BlobEventKind = 'born' | 'named' | 'fed' | 'watered' | 'lit' | 'dormant' | 'revived' | 'split' | 'fused' | 'sporulated' | 'exported' | 'imported';
export interface BlobEvent { kind: BlobEventKind; simSeconds: number; realMs: number; count?: number; note?: string }
export interface BlobRecord {
  format: number;
  name: string;
  /** Real time it was named (ms since the epoch). */
  bornAt: number;
  /** Real time of the last snapshot (ms since the epoch); the catch-up hook measures time away from it. */
  lastSeen: number;
  simSeconds: number;
  stepIndex: number;
  events: BlobEvent[];
}
export type BlobStatus = 'active' | 'hungry' | 'drying' | 'dormant' | 'reviving' | 'empty';
export type BlobPhase = 'idle' | 'loading' | 'naming' | 'live' | 'error';

export const bl = {
  phase: signal<BlobPhase>('idle'),
  record: signal<BlobRecord | null>(null),
  status: signal<BlobStatus>('active'),
  alive: signal(0),
  simSeconds: signal(0),
  /** Real time of the last finished snapshot (0 = none this session). */
  lastSaved: signal(0),
  saves: signal(0),
  busy: signal<string | null>(null),
  error: signal<string | null>(null),
  /** The last catch-up on load (for the while-you-were-away line). */
  away: signal<CatchUpResult | null>(null),
  /** Sim step and seconds the last restore put back (QA compares them with the snapshot's record). */
  restored: signal<{ step: number; simSeconds: number; alive: number } | null>(null),
};

let liveLook: Look | null = null;
let store: SaveStore | null = null;
let scheduler: SnapshotScheduler | null = null;

async function openStore(): Promise<SaveStore | null> {
  if (store) return store;
  if (!SaveStore.available()) return null;
  try { store = await SaveStore.open(DB_NAME); } catch (e) { console.warn('Blob store unavailable', e); store = null; }
  return store;
}

// ---------- journal ----------
function addEvent(kind: BlobEventKind, note?: string): void {
  const rec = bl.record.value;
  if (!rec) return;
  const t = liveLook?.sim.simSeconds ?? rec.simSeconds;
  const events = rec.events.slice();
  const last = events[events.length - 1];
  const foldable = kind === 'fed' || kind === 'watered' || kind === 'lit' || kind === 'split' || kind === 'fused';
  // Splits and fusions come in bursts (a strand pinching off and rejoining): one line per 3 sim hours of them.
  const shape = kind === 'split' || kind === 'fused';
  const prevShape = shape ? [...events].reverse().find((e) => e.kind === kind) : undefined;
  if (prevShape && t - prevShape.simSeconds <= 3 * 3600) {
    const i = events.lastIndexOf(prevShape);
    events[i] = { ...prevShape, count: (prevShape.count ?? 1) + 1 };
  } else if (foldable && last && last.kind === kind && t - last.simSeconds <= FOLD_SECONDS) {
    events[events.length - 1] = { ...last, count: (last.count ?? 1) + 1, simSeconds: t };
  } else {
    events.push({ kind, simSeconds: t, realMs: Date.now(), ...(note ? { note } : {}) });
  }
  while (events.length > MAX_EVENTS) events.splice(1, 1); // keep the birth line
  bl.record.value = { ...rec, events };
}

// ---------- status ----------
function biggest(cols: readonly ColonyRecord[]): ColonyRecord | undefined {
  let b: ColonyRecord | undefined;
  for (const c of cols) if (!b || c.alive > b.alive) b = c;
  return b;
}

/** The Blob's state for the HUD, from its colonies (the D9 state machine). */
export function readStatus(l: Look): BlobStatus {
  const sim = l.sim;
  const cols = sim.tracker.colonies.filter((c) => c.alive > 0);
  if (cols.length === 0) return sim.aliveTotal > 0 || sim.stepIndex < 400 ? 'active' : 'empty';
  const main = biggest(cols)!;
  if (cols.every((c) => c.state === ColonyState.SCLEROTIUM)) return 'dormant';
  if (main.state === ColonyState.REVIVING) return 'reviving';
  if (main.state === ColonyState.SCLEROTIUM) return 'dormant';
  if (main.state === ColonyState.DRYING) return 'drying';
  if (main.starveSeconds >= HUNGRY_AFTER) return 'hungry';
  return 'active';
}

/**
 * The never-dies rule (DESIGN 4, D-022). The D9 state machine dries a colony only after starveHours with no
 * bite at all; a Blob that nibbles a little while its budget burns down would fade to nothing first. So
 * below BLOB_FLOOR_AGENTS, outside the grace after waking, every active colony encysts (the D9 end state:
 * dryness 1, budget kept at scleroMassFraction of its agents) and the agar under it dries, so it stays a
 * sclerotium until the player waters it.
 */
function neverDies(l: Look, st: BlobStatus): void {
  const sim = l.sim;
  const rec = bl.record.value;
  if (!rec || st === 'dormant' || st === 'reviving' || sim.aliveTotal >= BLOB_FLOOR_AGENTS) return;
  const cols = sim.tracker.colonies.filter((c) => c.alive > 0);
  if (cols.length === 0) return;
  const woke = [...rec.events].reverse().find((e) => e.kind === 'revived' || e.kind === 'born' || e.kind === 'imported');
  if (woke && sim.simSeconds - woke.simSeconds < BLOB_FLOOR_GRACE_HOURS * 3600) return;
  const p = sim.params[0]!;
  const lw = sim.size / 8; // label grid width
  for (const c of cols) {
    if (c.state !== ColonyState.ACTIVE && c.state !== ColonyState.DRYING) continue;
    c.state = ColonyState.SCLEROTIUM; c.dryness = 1;
    c.massBudget = Math.max(1, c.alive * p.scleroMassFraction);
    sim.paint({ channel: 'humidity', shape: { circle: [c.cx / lw, c.cy / lw, 0.07] }, value: BLOB_DRY_HUMIDITY, mode: 'set' });
  }
  lastStatus = 'dormant';
  addEvent('dormant', 'too hungry to keep moving');
}

let lastStatus: BlobStatus | null = null;
let lastLabelStep = -1;
const prevSizes = new Map<number, number>();
let lastRelaxSim = 0;
/** After every colony update while stepping: agar drying, status changes and split and fuse events. */
function afterUpdate(l: Look): void {
  const sim = l.sim;
  const dtH = (sim.simSeconds - lastRelaxSim) / 3600;
  if (dtH > 0) { sim.relaxHumidity(BLOB_DRY_HUMIDITY, 1 - Math.exp(-dtH / BLOB_DRY_TAU_HOURS)); lastRelaxSim = sim.simSeconds; }
  const st = readStatus(l);
  if (lastStatus && st !== lastStatus) {
    if (st === 'dormant') addEvent('dormant');
    else if (st === 'reviving' && lastStatus === 'dormant') addEvent('revived');
  }
  lastStatus = st;
  neverDies(l, st);
  if (sim.lastLabeling && sim.lastLabelingStep !== lastLabelStep) {
    lastLabelStep = sim.lastLabelingStep;
    const size = (id: number) => sim.tracker.get(id)?.alive ?? 0;
    // Pieces must have been big at the previous labeling too, so a speck flickering on and off is not news.
    for (const e of sim.lastLabeling.events) {
      if (e.type === 'split' && e.children.filter((c) => size(c) >= PIECE_AGENTS).length >= 2) addEvent('split');
      else if (e.type === 'merge' && e.parents.filter((p) => (prevSizes.get(p) ?? 0) >= PIECE_AGENTS).length >= 2) addEvent('fused');
    }
    prevSizes.clear();
    for (const c of sim.tracker.colonies) prevSizes.set(c.id, c.alive);
  }
  if (sim.sporulations.length > 0 && !bl.record.value?.events.some((e) => e.kind === 'sporulated')) addEvent('sporulated');
}

// ---------- stepping (harness order, like Map Lab) ----------
let stepDebt = 0;
let pumping: Promise<void> | null = null;
let holdPump = false;
let statusClock = 0;
onDishFrame((l, dt) => {
  if (l !== liveLook) return;
  l.externalStepping = true; // the Blob never free-runs: it steps here, or not at all
  if (mode.value !== 'blob' || bl.phase.value !== 'live') return;
  statusClock += dt;
  if (statusClock >= 0.25) {
    statusClock = 0;
    bl.status.value = readStatus(l); bl.alive.value = l.sim.aliveTotal; bl.simSeconds.value = l.sim.simSeconds;
  }
  const speed = hud.speed.value;
  const sps = l.sim.params[0]?.secondsPerStep ?? 2;
  if (speed === 'pause') { stepDebt = 0; return; }
  stepDebt = Math.min(PUMP_MAX, stepDebt + (simRateFor(speed) * dt) / sps);
  if (holdPump || pumping) return;
  const n = Math.floor(stepDebt);
  if (n <= 0) return;
  stepDebt -= n;
  pumping = l.runSteps(n, { keepHistory: true, onUpdate: () => afterUpdate(l) })
    .catch((e: unknown) => console.warn('Blob step failed', e))
    .finally(() => { pumping = null; });
});

async function pumpIdle(): Promise<void> { while (pumping) await pumping; }

// ---------- snapshots ----------
/** Captures the dish and record into a Snapshot (the pump holds while the GPU copy is taken). */
async function capture(): Promise<Snapshot | null> {
  const l = liveLook; const rec = bl.record.value;
  if (!l || !rec || l !== getLook()) return null;
  holdPump = true;
  try {
    await pumpIdle();
    const gpu = await captureGpu(l.device, l.sim.persistBuffers());
    const cpu = {
      sim: l.sim.persistCpu(),
      run: l.run ? { foodWeights: l.run.foodWeights, setHLog: l.run.setHLog } : null,
      foodKinds: [...l.foodKinds],
      relax: lastRelaxSim,
    };
    const entries = { ...gpu, ...stateEntries('cpu', cpu) }; // encodes (copies) the CPU state now
    const next: BlobRecord = { ...rec, lastSeen: Date.now(), simSeconds: l.sim.simSeconds, stepIndex: l.sim.stepIndex };
    bl.record.value = next;
    return { meta: { format: BLOB_FORMAT, blob: next }, entries };
  } finally { holdPump = false; }
}

async function pack(snap: Snapshot): Promise<Uint8Array> { return packSnapshot(snap, { magic: BLOB_MAGIC, level: 1 }); }

async function writeStore(bytes: Uint8Array, rec: BlobRecord): Promise<void> {
  const s = await openStore();
  if (!s) return;
  await s.put(SLOT, { formatVersion: BLOB_FORMAT, savedAt: Date.now(), meta: { name: rec.name, simSeconds: rec.simSeconds, lastSeen: rec.lastSeen }, bytes });
}

/** Snapshots now: GPU capture, compression in a worker, IndexedDB write. */
export async function saveNow(_reason: SnapshotReason = 'manual'): Promise<Uint8Array | null> {
  const snap = await capture();
  if (!snap) return null;
  const bytes = await pack(snap);
  await writeStore(bytes, snap.meta.blob as BlobRecord);
  bl.saves.value++; bl.lastSaved.value = Date.now();
  return bytes;
}

function startScheduler(): void {
  if (scheduler) return;
  scheduler = new SnapshotScheduler({
    intervalMs: snapshotMs(),
    save: async (r) => { if (bl.phase.value === 'live') await saveNow(r); },
  });
  scheduler.start();
}
function stopScheduler(): void { scheduler?.stop(); scheduler = null; }
/** Snapshot interval: BLOB_SNAPSHOT_MS, or ?blobsnap=<ms> for QA. */
function snapshotMs(): number {
  const q = Number(new URLSearchParams(location.search).get('blobsnap'));
  return Number.isFinite(q) && q >= 1000 ? q : BLOB_SNAPSHOT_MS;
}

// ---------- restore ----------
function check(snap: Snapshot): BlobRecord {
  const f = Number(snap.meta.format);
  if (!(f >= 1)) throw new Error('This file is not a Blob.');
  if (f > BLOB_FORMAT) throw new Error('This Blob was saved by a newer build of the game.');
  const rec = snap.meta.blob as BlobRecord | undefined;
  if (!rec || typeof rec.name !== 'string') throw new Error('This Blob file has no record.');
  return rec;
}

/** Writes a snapshot into a freshly built Blob dish (same preset, size and capacity). */
async function restoreInto(l: Look, snap: Snapshot): Promise<BlobRecord> {
  const rec = check(snap);
  l.externalStepping = true;
  await restoreGpu(l.device, snap.entries, l.sim.persistBuffers());
  const cpu = stateFromEntries('cpu', snap.entries) as { sim: Record<string, unknown>; run: Record<string, unknown> | null; foodKinds: [number, FoodKind][]; relax?: number };
  l.sim.restoreCpu(cpu.sim, assignState);
  bl.restored.value = { step: l.sim.stepIndex, simSeconds: l.sim.simSeconds, alive: l.sim.aliveTotal };
  if (l.run && cpu.run) assignState(l.run, cpu.run, ['foodWeights', 'setHLog']);
  l.foodKinds.clear();
  for (const [id, k] of cpu.foodKinds ?? []) l.foodKinds.set(id, k);
  lastRelaxSim = cpu.relax ?? l.sim.simSeconds;
  // Player light: redraw it on the agar from the restored light channel.
  const f32 = snap.entries['gpu.fieldsF32'];
  if (f32) {
    const lf = l.sim.fields.get('light');
    const vals = new Float32Array(f32.buffer, f32.byteOffset + lf.byteOffset, lf.w * lf.h);
    const lit = new Uint8Array(lf.w * lf.h);
    let any = false;
    for (let i = 0; i < lit.length; i++) if ((vals[i] ?? 0) > 0.3) { lit[i] = 1; any = true; }
    if (any) paintLightVisual(lit, lf.w);
  }
  l.gel.resetHistory();
  l.syncFood();
  lastStatus = readStatus(l); lastLabelStep = l.sim.lastLabelingStep;
  bl.status.value = lastStatus; bl.alive.value = l.sim.aliveTotal; bl.simSeconds.value = l.sim.simSeconds;
  return rec;
}

async function loadSaved(): Promise<Snapshot | null> {
  const s = await openStore();
  if (!s) return null;
  const rec = await s.get(SLOT);
  if (!rec) return null;
  return unpackSnapshot(rec.bytes, { magic: BLOB_MAGIC });
}

/** Applies the time away since the record's lastSeen (the catch-up hook), then snapshots. */
async function applyAway(l: Look): Promise<void> {
  const rec = bl.record.value;
  if (!rec) return;
  const ms = Math.max(0, Date.now() - rec.lastSeen);
  const res = await catchUp({ look: l, sim: l.sim, log: (k, note) => addEvent(k, note) }, ms);
  bl.away.value = res;
  if (res.wentDormant) showToast(`${rec.name} dried into a sclerotium while you were away. A few drops of water will wake it.`);
}

function installHooks(l: Look): void {
  setToolHook((tool) => {
    if (mode.value !== 'blob' || bl.phase.value !== 'live') return false;
    if (tool === 'tweezers') addEvent('fed');
    else if (tool === 'pipette') addEvent('watered');
    else if (tool === 'projector') addEvent('lit');
    return false; // the tool still acts on the dish
  });
  watchDeviceLoss(l.deviceLost, () => {
    if (liveLook !== l) return;
    console.warn('GPU device lost: restoring the Blob from its last snapshot');
    liveLook = null; bl.phase.value = 'idle';
    void openBlob();
  });
}

// ---------- entry points ----------
let opening = false;
/** Opens The Blob from the menu: restores the saved organism (or asks for a name the first time). */
export async function openBlob(): Promise<void> {
  if (opening) return;
  opening = true;
  try {
    const cur = getLook();
    if (cur && cur === liveLook && bl.record.value && bl.phase.value === 'live') {
      await startBlobDish();
      await applyAway(cur);
      startScheduler();
      return;
    }
    stopScheduler();
    bl.phase.value = 'loading'; bl.error.value = null; bl.away.value = null;
    let snap: Snapshot | null = null;
    try { snap = await loadSaved(); } catch (e) { console.warn('Blob save unreadable', e); bl.error.value = 'The saved Blob could not be read, so a fresh dish was set out.'; }
    const l = await startBlobDish(true);
    if (!l) { bl.phase.value = 'error'; return; }
    liveLook = l; l.externalStepping = true;
    installHooks(l);
    if (snap) {
      bl.record.value = await restoreInto(l, snap);
      bl.phase.value = 'live';
      await applyAway(l);
      startScheduler();
      void saveNow('manual');
    } else {
      bl.record.value = null;
      lastRelaxSim = l.sim.simSeconds;
      bl.phase.value = 'naming';
    }
  } catch (e) {
    console.error(e);
    bl.phase.value = 'error'; bl.error.value = e instanceof Error ? e.message : String(e);
  } finally { opening = false; }
}

/** Names a new Blob (first visit) and starts its life. */
export async function nameBlob(name: string): Promise<void> {
  const l = liveLook;
  const clean = name.replace(/\s+/g, ' ').trim().slice(0, 24);
  if (!l || !clean) return;
  const now = Date.now();
  bl.record.value = { format: BLOB_FORMAT, name: clean, bornAt: now, lastSeen: now, simSeconds: l.sim.simSeconds, stepIndex: l.sim.stepIndex, events: [] };
  addEvent('born');
  addEvent('named', clean);
  lastStatus = readStatus(l);
  bl.phase.value = 'live';
  startScheduler();
  await saveNow('manual');
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'blob';

/** Saves the Blob as a .blob file (and to IndexedDB). */
export async function exportBlob(): Promise<void> {
  const rec = bl.record.value;
  if (!rec || bl.busy.value) return;
  bl.busy.value = 'Packing the dish';
  try {
    addEvent('exported');
    const bytes = await saveNow('manual');
    if (!bytes) return;
    downloadBytes(bytes, `${slug(rec.name)}.blob`);
    showToast(`Saved ${rec.name} as a .blob file (${(bytes.byteLength / 1048576).toFixed(1)} MB).`);
  } finally { bl.busy.value = null; }
}

/** Replaces the current Blob with one from .blob bytes. */
export async function importBytes(bytes: Uint8Array): Promise<void> {
  bl.busy.value = 'Unpacking the dish';
  try {
    const snap = await unpackSnapshot(bytes, { magic: BLOB_MAGIC });
    check(snap);
    stopScheduler();
    bl.phase.value = 'loading';
    const l = await startBlobDish(true);
    if (!l) { bl.phase.value = 'error'; return; }
    liveLook = l; l.externalStepping = true;
    installHooks(l);
    bl.record.value = await restoreInto(l, snap);
    addEvent('imported');
    bl.phase.value = 'live';
    startScheduler();
    await saveNow('manual');
    showToast(`${bl.record.value?.name ?? 'The Blob'} is back on the bench.`);
  } catch (e) {
    showToast(e instanceof Error ? e.message : 'That file could not be read as a Blob.');
    if (!liveLook) bl.phase.value = 'error';
    else if (bl.phase.value === 'loading') bl.phase.value = bl.record.value ? 'live' : 'naming';
  } finally { bl.busy.value = null; }
}

/** Opens the file picker for a .blob file. */
export async function importBlob(): Promise<void> {
  const f = await pickFile('.blob');
  if (f) await importBytes(f.bytes);
}

/** Back to the notebook (snapshots first). */
export function leaveBlob(): void {
  if (bl.phase.value === 'live') void scheduler?.trigger('manual');
  goToMenu();
}

// Leaving the Blob (Esc, the Notebook button, another mode): one last snapshot, then the clock stops for
// it; the time until it is opened again counts as time away.
let wasBlob = false;
effect(() => {
  const m = mode.value;
  if (wasBlob && m !== 'blob' && bl.phase.value === 'live' && scheduler) {
    const s = scheduler;
    void s.trigger('manual').finally(() => { if (mode.value !== 'blob' && scheduler === s) stopScheduler(); });
  }
  wasBlob = m === 'blob';
});

// QA hook (tools/qa/blob.mjs).
declare global { interface Window { __BLOB__?: Record<string, unknown> } }
if (typeof window !== 'undefined') window.__BLOB__ = { bl, openBlob, nameBlob, saveNow, exportBlob, importBytes, readStatus, getScheduler: () => scheduler };
