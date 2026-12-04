# Blind critic loop: build notes

The scoreboard and the how-to live in `docs/CRITIC_LOG.md`. This file holds the longer notes on how the tooling works and what to watch for.

## Pieces

| File | What it does |
| --- | --- |
| `tools/qa/film.mjs` (`npm run qa:film`) | Builds the production bundle, serves it with vite preview, and films each tour in a fresh headed Chrome (1920x1080 CSS px, device scale 1, vsync on). Writes the MP4s, 2560x1440 stills, `film.json` (frame pacing, audio offset, still times) and the contact sheets. |
| `src/audio/engine.ts` (film tap) | Only with `?film=1`: the master bus also feeds a `MediaStreamAudioDestinationNode`; `window.__FILM__.start()` arms a `MediaRecorder` (Opus in WebM) that starts the moment the audio context runs, `stop()` hands the recording back as base64 with its wall-clock times. Without `film=1` nothing is created. |
| `tools/critic/blind/rubric.ts` | Rubric v1, the shared framing, the store-page line, tour blurbs and the answer shape. |
| `tools/critic/blind/validate.ts` | Strict JSON validation (scores 1 to 10, audio null rules, overall 0 to 100, issue fields and severities), means and issue ranking. |
| `tools/critic/blind/cost.ts` | Token estimate (300 tokens per second of video, 2100 per still, the prompt) and the cash guard: a call runs only when spent plus its worst case (the full 12,000-token output cap) stays inside `--max-usd`. |
| `tools/critic/blind/files.ts` | Gemini Files API: resumable upload, poll until ACTIVE, delete. |
| `tools/critic/blind/gemini.ts` (`npm run critic:blind`) | One call per tour (video plus that tour's stills), strict JSON with one retry, uploads deleted after, ledger row in `assets/ledger.json`, `gemini.json` and `summary.md`. `--claude-file` validates and records the Claude critic's answer. |
| `tools/critic/blind/packet.mjs` | Copies sheets and stills to a folder outside the repo with `README_FOR_CRITIC.md` (refuses a folder inside the repo). |

## How the film stays honest

- **Timing.** Every screencast frame is written with its compositor swap timestamp. ffmpeg's concat demuxer gives each frame a duration equal to the gap to the next frame, then `fps=30` resamples to constant frame rate. A 300 ms hitch in the game is a 300 ms frozen picture in the MP4. `film.json` reports frames, mean fps, p50, p95 and max frame gap and how many gaps passed 100 ms and 250 ms, so a stutter the critic reports can be checked against the numbers.
- **Audio sync.** MediaRecorder's start event fires late in Chrome (seconds after `start()`), so the recording is anchored at its end: the first sample is at `stoppedAt` minus the decoded length. `anchorCheckS` in `film.json` is the difference from the `start()` call time (a cross-check; it should be well under half a second). The audio is delayed by its offset from the first video frame and muxed as AAC. Before the first click the game is silent by design (browsers only allow sound after a gesture), and the film is silent there too.
- **Real UI.** Every action is a real pointer event aimed at a real element (or at a dish point projected to the screen), with eased mouse glides, hovers and dwell times. The tools read app state only to know when to act (a level reaching its results, the Map Lab judgement), never to drive the game.
- **Production build.** The film shows what a player would download, not the dev server (`--dev` switches).

## Known limits

- Stills come from `Page.captureScreenshot` with a 4/3 clip scale, then a lanczos resize to 2560x1440: the dish canvas renders at 1920x1080, so in the stills the 3D scene is upscaled while the DOM text is re-rastered sharp. They are a sharper look at the same frame, not a 1440p render.
- The screencast is capped at 1920x1080 JPEG q90. The headed window composites at the display's DPI (150% on this PC), and Chrome downscales to the cap.
- A still capture can cost the screencast a frame or two; `film.json` records each still's time so a hitch there can be told from a game hitch.
- Other builder agents share the GPU while a round films; frame pacing numbers are evidence of what the critic saw, not performance claims.
- Contact sheets cannot show motion; the Claude critic is told to judge motion only from what neighbouring frames can show.

## Round r00 film facts (qa/video/r00/film.json)

| Tour | Length | Frames | Mean fps | p95 frame gap | Gaps over 100 ms | Audio starts at |
| --- | --- | --- | --- | --- | --- | --- |
| menu | 93.3 s | 3418 | 36.7 | 29.3 ms | 22 | 30.0 s (first click) |
| level | 108.1 s | 5268 | 48.7 | 35.7 ms | 28 | 3.1 s |
| sandbox | 142.3 s | 5787 | 40.7 | 33.4 ms | 10 | 3.8 s |
| maplab | 93.5 s | 4854 | 51.9 | 29.1 ms | 19 | 3.5 s |

The screencast only sends a frame when the picture changes, so mean fps on calm menu pages is low by design; the gaps over 100 ms are mostly the loading screens and dish loads. Audio anchors agreed within 0.3 to 0.75 s (end anchoring used). Filming took three tries for sandbox (a toy-box locator, then a run starved by other GPU work at 15.7 fps) and four for maplab (length, a pause chip with no text, overlays already on); only the final takes are in the round.
