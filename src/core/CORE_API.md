# simcore: the reusable core of BRAINLESS

`src/core` is generic GPU simulation plumbing with no slime mold code and no three.js. SUPERORGANISM and ACCESSION copy this folder and record the BRAINLESS commit they copied plus `VERSION`. ESLint enforces the boundary: nothing in `src/core` may import three or anything outside `src/core`.

Version: see `VERSION`. Changes after the freeze go in the changelog at the bottom with a version bump (minor for additions, major for breaking changes).

## gpu
- `createGpu(opts?) -> GpuContext`: creates the `GPUDevice` with every feature three.js would request plus raised limits (big agent buffers). Captures uncaptured errors with `addEventListener` (three overwrites `onuncapturederror`). `GpuContext`: `adapter`, `device`, `info` (`GpuAdapterSummary`: vendor, architecture, device, description, `isSoftware`), `features`, `hasTimestamps`, `errors` (every uncaptured error message), `lost`, `onError(cb)`.
- Hand the device to a renderer, for example `new THREE.WebGPURenderer({ device: gpu.device })`, and assert the renderer really runs on WebGPU (DECISIONS D-002).
- `TimestampProfiler(device, slots?, ring?)`: `beginFrame()`, `writes(name)` gives timestamp writes for a pass, `resolve(enc)` returns a function to call after `queue.submit`, `onSample(cb)` delivers `{ ms: {name: ms}, spanMs }` a few frames later without stalling. `spanMs` covers the earliest to the latest timestamp of the frame, so a marker pass submitted after another renderer's work measures the whole frame (D-017).
- `Percentiles(max?)`: rolling p50/p95/p99.
- Hardware note: 16 storage buffers per shader stage on the RTX 5070 Ti Laptop (Chrome 158). Big kernels bind field arenas, not one buffer per field.

## fields
- `FieldSet(device, size, specs)`: named 2D channels (`{ name, div, kind }`, `div` 1, 2, 4, 8 or 16 relative to `size`, `kind` `'f32'` or `'u32'`). All channels of a kind share one arena buffer (`arenaF32`, `arenaU32`) at 256-byte aligned offsets. `get(name)` gives a `Field` (`w`, `h`, `div`, `kind`, `buffer`, `offset` in elements, `byteOffset`, `bytes`); `binding(name)` gives a buffer-range binding; `clear(enc, name)`, `upload(name, data)`, `fill(name, v)`, `names()`, `totalBytes()`.
- `FieldOps(device, fields)`:
  - `diffuser(name, { rate, decay, floor?, barrier?, deposit?, depositScale? })`: tiled 3x3 diffusion plus decay, barrier aware (walls hold 0 and block flux), optional u32 fixed-point deposit resolved in the same pass (caller clears the deposit channel after). Returns `{ encode(enc), set(patch) }`.
  - `boxFilter(src, dst, radius, scale?)`: separable box mean from a u32 or f32 channel into an f32 channel of the same size. `{ encode, setRadius }`.
  - `downsampler(src, k, 'mean' | 'max')`: into a caller-readable buffer of `(w / k)^2` floats for readbacks. `{ buffer, w, bytes, encode }`.
  - `paint(painter)`: immediate. `FieldPainter = { channel, shape, value, mode, feather? }`, shapes `circle [cx, cy, r]`, `capsule [x0, y0, x1, y1, r]`, `polygon [[x, y], ...]` (up to 32 vertices), `image { rect, texture }`; modes `set`, `add`, `max`, `multiply`. Positions in field units (0 to 1 across the whole field). Every object a player drops in a dish is a painter plus game logic.

## agents
- `AgentBuffers(device, capacity, maxBirthsPerStep?)`: SoA storage (`pos` vec2f, `heading` f32, `state` u32: bit 0 alive, bits 1 to 7 lane, 8 to 15 game group, 16 to 31 free), a `counters` buffer (alive, free-list top, birth requests, births failed) and a GPU free-list. `reset(seeds)` replaces the population from the CPU; `encodeBirths(enc)` turns queued birth requests into live agents; `encodeCounterCopy(enc, dst)`.
- `AGENT_WGSL_LIB`: WGSL `agentKill(i)` and `agentRequestBirth(x, y, heading, state, maxReq)`; the kernel declares `counters`, `freeList` and `births` with those names.
- RNG convention: stateless PCG hash of (agent index, GPU step counter, seed, salt); keep the step counter on the GPU and advance it every step.

## lanes
- `makeLaneLayout(size, side?, radiusFrac?)`: `side x side` independent dishes in one field, each with its own circle and parameter block. `laneCount`, `laneAt`, `dishToCells`, `cellsToDish`, `dishToField`, `laneDish`, and `LANES_WGSL` (`laneOf`, `laneCenter`).

## time
- `SimClock({ dt, speed, maxStepsPerFrame })`: fixed-step clock, `advance(realMs)` returns whole steps for this frame, honest `achievedSpeed`, `setSpeed`, `setStepBudget`. Refresh-rate independent.

## detectors
- `registerDetector(id, fn)`, `getDetector`, `hasDetector`, `listDetectors`, `runDetector` (never throws). A detector gets `{ tick, seed, data, params, meta? }` and returns `{ passed, value, detail }`. `aggregateDetector('final' | 'any' | 'all', samples)`. The same detectors drive automated QA and the in-game discovery journal.

## harness
- URL mode `?harness=<scenario>&seed=<n>&ticks=<n>&speed=max|<x>`. `runHarness(params)` loads `qa/scenarios/<name>.json`, builds the scenario kind registered with `registerScenarioKind(kind, factory)`, runs it in GPU-watchdog-safe chunks, snapshots `readback()` through a non-stalling `ReadbackRing`, runs detectors, and writes `window.__HARNESS_RESULT__`. `ScenarioInstance = { step(n), readback(), destroy(), update?(), meta?() }`: `update()` runs between chunks with the GPU idle, `meta()` hands CPU-side state to detectors. `tools/qa/sim.mjs` drives every scenario and seed in Chrome and applies the 4-of-5 rule.

## save
Persistence for long-lived GPU simulations (one import: `src/core/save/index.ts`; depends on `fflate`).
- `captureGpu(device, buffers, textures?, { chunkBytes? }) -> Promise<Record<name, Uint8Array>>`: the caller lists `BufferSpec { name, buffer, offset?, size? }` (needs COPY_SRC) and `TextureSpec { name, texture, bytesPerTexel }` (2D, mip 0). Everything is copied into one shadow buffer in a single submit (a consistent point in time), then read back in chunks (default 8 MB) through one staging buffer; texture rows come back tightly packed.
- `restoreGpu(device, data, buffers, textures?) -> Promise<{ missing }>`: writes the bytes back (chunked `writeBuffer`, `writeTexture`), checks sizes first, resolves after `onSubmittedWorkDone`.
- `watchDeviceLoss(lostPromise, onLost)`: calls `onLost(info)` unless the reason is `'destroyed'` (an explicit dispose), so the game can rebuild and restore its last snapshot.
- `encodeState(value) -> { tree, blobs }`, `decodeState(tree, blobs)`: JSON-safe tagged codec for CPU state (objects, arrays, Infinity and NaN, undefined, Map, Set, Date, every typed array and ArrayBuffer as binary blobs). `assignState(target, data, keys)` restores in place (typed arrays copied into existing mirrors, arrays, Maps and Sets refilled). `stateEntries(prefix, value)` and `stateFromEntries(prefix, entries)` put a state tree into snapshot entries.
- `Snapshot = { meta, entries }`. `packSnapshot(snap, { magic, level?, sync? }) -> Uint8Array` and `unpackSnapshot(bytes, { magic })`: one self-describing container (8-byte magic chosen by the game, container version, JSON header with meta and the entry table, deflate payloads via fflate, compressed in a worker unless `sync`). `peekSnapshot` reads the header only. Foreign, newer or truncated files throw.
- `SaveStore.open(dbName)`: IndexedDB, versioned schema (`SAVE_SCHEMA_VERSION`, store `slots`), `put(key, { formatVersion, savedAt, meta, bytes })` with strict durability, `get`, `delete`, `keys`, `close`; `SaveStore.available()`.
- `SnapshotScheduler({ intervalMs, save, onError? })`: `start()` saves every `intervalMs`, on `visibilitychange` to hidden and on `pagehide` (best effort); saves never overlap (a trigger during a save runs once more after it); `trigger(reason)`, `count`, `lastAt`, `lastReason`, `stop()`.
- `downloadBytes(bytes, filename, type?)`, `pickFile(accept)`, `readFileBytes(file)`: the save file's extension and name are the game's.

## Not in core yet (planned)
`input` (pointer and key rebinding, M4), `recorder` (WebCodecs MP4 and GIF, M7). The readback ring may move from `harness` to `gpu` when a second user needs it.

## Changelog
- 1.0.0 (M1 freeze): first frozen API.
- 1.1.0 (M7): `save` added (GPU capture and restore, state codec, snapshot container, IndexedDB store, snapshot scheduler, device-loss hook, file helpers). New dependency: fflate 0.8.3.
