# Blind critic log

Two critics that see only footage of the game, never code, score the same fixed rubric every round, so polish iterations show up as scores that climb (or do not). Newest round section at the bottom; the rounds table is the scoreboard.

- **Gemini** (`gemini-4-neon`, `tools/critic/blind/gemini.ts`) watches each tour video with its sound, plus about three 2560x1440 stills per tour.
- **Claude** (a subagent pointed at a folder outside the repo, built by `tools/critic/blind/packet.mjs`) reads contact sheets (one frame per 4 s, 3x3 per sheet, time-labeled) and the same stills. It cannot hear, so its audio score is always null.

Both get the same framing, word for word: "You are a player and a store-page reviewer seeing this game for the first time. You know nothing about how it was made." The only other thing they are told is what a store page would show (title, one-line pitch, about $15) and what each tour is in player terms (for example "a first-time player trying the free-play bench and its tools").

## Rubric v1 (fixed)

Integer scores 1 to 10 (`tools/critic/blind/rubric.ts`):

| Key | Item |
| --- | --- |
| visual | Visual appeal (art, lighting, how good the organism and the scene look) |
| clarity | Clarity (a newcomer can tell what is happening and what to do) |
| polish | Polish (no bugs, placeholders, glitches, debug text or rough edges) |
| motion | Feel in motion (smooth frame pacing, eased transitions, no stutter, popping or jumps) |
| ui | UI legibility (text readable, aligned, consistent, nothing clipped or overlapping) |
| first | First impression (the first 10 seconds) |
| audio | Audio (music, sound, voice, and their sync with the picture); null when the critic cannot hear |
| buy | Would you buy it (at about $15 on a store page) |

Plus `overall` 0 to 100 and an `issues` array of `{id, severity: "blocker" | "major" | "minor", where, what, fix}`, where `where` is the tour name plus mm:ss, or a still's file name. A changed rubric is v2 and starts new columns; never edit v1 in place.

## How a round runs

From the repo root, on the build being judged (commit first, so the round names a commit):

1. Film the tours (headed Chrome, about 10 minutes; do not use the PC while it films, a focus change can stall a frame):
   `npm run qa:film -- --round r01 --tours menu,level,sandbox,maplab`
   Writes `qa/video/r01/<tour>.mp4`, `qa/video/r01/stills/*.png`, `qa/video/r01/film.json` (frame pacing per tour) and the contact sheets in `qa/critic/r01/claude/`.
2. Gemini critic (cash; the cap is checked before every call):
   `npm run critic:blind -- --round r01 --max-usd 3`
   Writes `qa/critic/r01/gemini.json` and `qa/critic/r01/summary.md`, and a ledger row in `assets/ledger.json`.
3. Claude critic: build its folder outside the repo, point a fresh subagent at only that folder ("read README_FOR_CRITIC.md and do what it says"), then record its `answer.json`:
   `node tools/critic/blind/packet.mjs r01 C:\Users\stewa\Documents\Claude\_critic\brainless-r01`
   `npm run critic:blind -- --round r01 --claude-file C:\Users\stewa\Documents\Claude\_critic\brainless-r01\answer.json`
4. Add the round to the table below and a section for it; commit `qa/critic/r01/*.json`, `summary.md` and this file (videos, stills and sheets stay local, they are gitignored).

## Rounds

| Round | Date | Commit | Gemini overall | Gemini visual / clarity / polish / motion / ui / first / audio / buy | Claude overall | Claude visual / clarity / polish / motion / ui / first / audio / buy | Top fixes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| r00 | 2026-12-04 | 444d0cc | 57.75 | 7.25 / 6 / 4.5 / 6.5 / 6.25 / 7 / 3 / 5.25 | 49.5 | 5.75 / 4.5 / 4 / 5 / 5.5 / 5.25 / n/a / 4.5 | Music and ambience everywhere (only UI clicks are audible); remove the "QA harness" footnote and fix the clipped tape time and the contradictory numbers on the results plate; make 100x and 1000x reach their speed (or relabel); keep the toy box off the tool tray; make the food dye visible |
| r01 | 2026-12-04 | b3f650b | 60.25 (4 tours) | 7.25 / 6.5 / 5 / 6.75 / 6.75 / 6.5 / 3.75 / 5.5 | 50.4 (57.5 without the broken blob take) | 6.6 / 4.8 / 4.4 / 5.8 / 6 / 5.2 / n/a / 5.2 | Shader loading on every mode entry; Blob name card not modal; light box in Bench hides the slime; projector light reads as a grey smear; eaten oats look whole; Sandbox tops out near 6x; Map Lab card and poster disagree; maze exits hard to see |
| r02 (release) | 2026-12-04 | 632f7a9 | 58.8 | 7.4 / 6.2 / 5 / 7.2 / 6.8 / 6.4 / 3.2 / 5.4 | 66 | 7.6 / 5.6 / 6.2 / 6 / 6 / 6.6 / n/a / 7 | Harsh sound under the music (rain stem, building clangs, organism buzz, a pencil scribble on every status update); long first loads; maze drop zones too heavy; HUD covers parts of the dish |

## r00: baseline (2026-12-04)

Build: commit 444d0cc (the M6 build plus the critic tooling; no game changes). Tours filmed from the production bundle: menu 1:33, level (The Maze) 1:48, sandbox 2:22, maplab (Ohio) 1:34. Gemini cost about $0.46 (cap $3). Full answers: `qa/critic/r00/gemini.json`; readable version: `qa/critic/r00/summary.md`.

Gemini per tour (visual, clarity, polish, motion, ui, first, audio, buy; overall):

- menu: 8, 7, 5, 6, 8, 6, 3, 6; 62
- level: 7, 6, 4, 7, 5, 8, 4, 5; 57
- sandbox: 7, 6, 4, 7, 5, 7, 3, 5; 56
- maplab: 7, 5, 5, 6, 7, 7, 2, 5; 56

What it liked: the night desk, the notebook look and the organism (visual 7 to 8). What holds it back, in its words: near silence, polish slips a buyer notices, and a fast-forward that does not go fast.

Top issues (all "major"; 19 major and 16 minor in total, no blockers):

1. No music or ambience anywhere, only UI clicks (all four tours); the voice reactions sound dry.
2. Results plate: a footnote mentions "the QA harness", the tape time 0:09 / 0:09 clips out of its card, and the numbers contradict each other (tube 102 mm against a 107 mm shortest route, 97% against 95% dead ends).
3. 100x and 1000x read "capped" at 6x to 73x. Part of this is the shared GPU (other builders were running while it filmed), but the label is what a player sees; fix the cap or say less.
4. The toy box overlaps the right end of the tool tray (Strains); its lower text is dark on dark.
5. Food dye shows no visible ink in the film; salt crystals are nearly invisible.

Also worth a look: the maze's bottom exit sits under the tool tray in Macro; the Map Lab road overlay is stair-stepped; "Motorways" and "Real roads" are two toggles for one thing; the Map Lab card's "Now, at hour" lags the clock; The Blob says "later build" on the main menu; jargon (MST, Gabriel, RNG, Delaunay, Fault tol.) has no plain explanation; loading sits at 96% and at "Ready 100%" for a few seconds.

Claude critic: pending.

Claude per tour (contact sheets and stills, no sound; visual, clarity, polish, motion, ui, first, buy; overall):

- level: 5, 4, 3, 4, 5, 5, 4; 44
- maplab: 6, 5, 5, 6, 6, 6, 5; 55
- menu: 7, 6, 5, 5, 7, 5, 5; 57
- sandbox: 5, 3, 3, 5, 4, 5, 4; 42

Claude is harsher than Gemini (49.5 against 57.75) and looks closer at the organism: stamped star-shaped slime at the start of the maze, square slime patches with hard edges, flat food blocks, the title culture withering, the light box hiding the slime, toys that read as smudges, and a status line that contradicts the dish. Both agree on the results plate (QA harness text, clipped tape time, numbers that contradict), the capped fast-forward, the toy box over the tray, the invisible dye and the jagged road overlay.

Already fixed before r01 was filmed: the audio pass (music, ambience, 74 SFX and UI sounds, all VO) and The Blob is no longer a "later build" (both merged after r00 was filmed). The speed caps were filmed while four other builders shared the GPU, so r01 will be filmed with the GPU otherwise idle.

## r01: after M7 and the M8 tracks (2026-12-04)

Build: commit b3f650b (M7 done; M8 tracks T1 to T5, T2b and the reload fix merged). Five tours filmed from the production bundle with the GPU otherwise idle: menu, level (The Maze), sandbox, maplab (Ohio, refilmed once because the tour script still expected a direct poster download), and the first blob tour.

Gemini per tour (visual, clarity, polish, motion, ui, first, audio, buy; overall), about $0.46: menu 7, 8, 5, 7, 8, 5, 4, 6; 63. level 7, 6, 4, 6, 7, 7, 4, 5; 56. sandbox 7, 6, 5, 7, 6, 7, 3, 5; 58. maplab 8, 6, 6, 7, 6, 7, 4, 6; 64. The blob call failed on the network ("fetch failed") and the run wrote no answer file, so its issue lists were lost; only these scores (from the run's log) survive. The audio tracks were checked: every video carries the game's sound for the whole tour (mean about -29 dB, peaks -5.5 to -9.9 dB), so the audio scores judge the sound itself.

Claude per tour (no sound): menu 64, maplab 57, sandbox 57, level 52, blob 22 (mean 50.4). Three of its blob blockers and its "quarter-size frame" came from the film tool, not the game: the blob tour checked for the name card before it had loaded and so never typed a name, and a still captured mid-tour briefly resized the screencast so a few frames showed the page shrunk into one corner. Both are fixed in qa:film (it now waits for the card and drops resized frames). The broken Maze illustration was a localhost connection timeout during filming (the asset is in the build); page loads in QA now retry.

Real issues it found, being fixed for the release round: about 18 s of cold start and 8 to 12 s of shader loading on every mode entry; the Blob's tools stay live behind its name card; the light box in Bench view hides the slime; painted light reads as a flat grey smear the tubes ignore; eaten oats look whole while the status says they are eaten; the Sandbox tops out near 6x; the Map Lab card and poster quote different numbers; the maze exits are hard to see; gold in The Maze needs a schedule the brief never mentions.

## r02: the release round (2026-12-04)

Build: commit 632f7a9 (every M8 track plus the release fixes: one GPU device across dishes, the modal Blob name card, Bench light box contrast, projector light, eaten oats, Sandbox up to 49x, Map Lab card and poster agree, maze drop zones and medal rules, level 5's wall start dropped). Five tours from the production bundle, GPU otherwise idle; the level and Map Lab tours were filmed twice because the preview server shared the film tool's process and dropped page requests (now its own process).

Gemini (video and sound), $0.59: menu 54, level 62, sandbox 64, maplab 58, blob 56; mean 58.8. Visual 7.4 and motion 7.2 are its best scores yet; audio 3.2 is its worst, and every major audio issue named a harsh buzz, rattle or static under the music.

Claude (contact sheets, no sound): menu 70, blob 67, sandbox 66, maplab 64, level 63; mean 66 (r00 49.5, r01 50.4). Its top issues: long loading cards, the maze food step (drop zones oversized and spilling over the walls), the HUD covering parts of a grown dish, tooltips over live HUD text, and speed labels that read like lag warnings.

Fixes after r02, each checked:
- **Audio.** The audio tracks were measured first (real signal, mean about -29 dB), so the critic was judging the sound itself. A listening pass with Gemini audio on every stem found the rain stem was rattling static from start to end and the distant-building stem had loud metallic clangs; both are out of the mix. The organism sonification is off by default (Settings can raise it) and silent while paused, and the pencil scribble now marks a new guidance phase only (it had played on every live status update, every few seconds).
- **Maze drop zones** are a slim amber frame just outside each block.

Audio spot checks on the Sandbox tour (Gemini only, same rubric): after the organism and ambience-level change 68 (audio 5, buy 7); after removing the rain and building stems 66 (audio 4; it still heard a chatter every 10 to 15 s, which was the pencil scribble); after the pencil fix 71 (visual 8, first 8, audio 7, buy 7), with no harsh sound left in its notes; its one remaining sound note (light tools played the pipette's wet drip) was fixed by giving painted light the light box's switch click. The r02 row above is the release round; these spot checks are Gemini only and Sandbox only.
