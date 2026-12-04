# Blind critic round r01

Rubric v1, scores 1 to 10, overall 0 to 100. Commit b3f650b, 2026-12-04.
The critics see only footage of the game (Gemini: the tour videos with sound and stills; Claude: contact sheets and stills, no sound).

## Gemini (video and sound)

pending

## Claude (contact sheets, no sound)

Model claude (subagent, contact sheets), 5 tour(s), no cash cost.

| Tour | visual | clarity | polish | motion | ui | first | audio | buy | overall |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| blob | 4 | 2 | 2 | 5 | 6 | 3 | n/a | 2 | 22 |
| level | 7 | 5 | 4 | 6 | 6 | 5 | n/a | 6 | 52 |
| maplab | 7 | 5 | 5 | 6 | 6 | 6 | n/a | 6 | 57 |
| menu | 8 | 7 | 6 | 6 | 7 | 5 | n/a | 6 | 64 |
| sandbox | 7 | 5 | 5 | 6 | 5 | 7 | n/a | 6 | 57 |
| **mean** | **6.60** | **4.80** | **4.40** | **5.80** | **6** | **5.20** | **n/a** | **5.20** | **50.40** |

### Issues, most severe first

- **blocker** `organism-never-appears` (blob 00:12): From 00:12 to 01:12 the dish holds only three oats; no plasmodium is ever visible, so the mode named after the blob shows no blob. Fix: Spawn and show the starting plasmodium as soon as the dish opens, behind or beside the naming card.
- **blocker** `naming-card-never-dismisses` (blob 00:12): The 'A culture of your own' card covers the centre of the dish for the entire tour; NAME IT stays greyed out with no hint that typing a name is required. Fix: Focus the name field automatically, offer a default name, and let the player start without naming.
- **blocker** `grown-still-is-loading-screen` (blob-03-grown.png): The screenshot meant to show the grown culture is the loading card reading 'Preparing the shaders 94%'. Fix: Make sure the culture actually grows and the capture shows it.
- **major** `loading-on-every-mode-entry` (blob 00:04, seen in 4 places: blob, level, maplab, menu): Another 'Preparing the shaders' loading card before the dish appears. Fix: Compile shaders once at startup or in the background on the menu.
- **major** `quarter-size-frame` (blob 01:12, seen in 2 places: blob, level): The whole game is drawn in the top left quarter of the frame with the rest black. Fix: Fix the canvas resize so it always fills the window.
- **major** `clock-contradiction` (blob-02-dish.png): The 100x speed button is selected but the label reads 'running at 0x' and the clock never leaves Hour 0. Fix: Show the real reason time is stopped (waiting for a name) or let time run while naming.
- **major** `modal-not-modal` (blob 00:24): Tools stay live behind the naming card: the player places an oat and toggles the light box while the card still blocks the view, so it is unclear whether the game has started. Fix: Either block input behind the card or move the card aside so the dish is usable.
- **major** `broken-brief-illustration` (level-01-brief.png): The brief shows a broken image box with the raw alt text 'Ink illustration for The Maze' instead of the drawing (it did load in the menu tour). Fix: Preload the illustration and never show alt text to the player.
- **major** `exits-not-obvious` (level 00:40): From 00:40 to 01:08 the player holds the tweezers and fails to place food; the 'glowing exits' are only faint pale rectangles and a soft vignette, and the camera even wanders to the bench view. Fix: Make the drop zones pulse with a strong outline and snap the block on hover.
- **major** `medal-logic-unclear` (level-03-results.png): The run passes every stated criterion (route 1.00, 98% dead ends gone) yet earns Silver; the 'gold 4 to 8' hours band seems to punish being faster than the paper, which the brief never mentioned. Fix: List the gold, silver and bronze conditions on the brief and say on the result exactly what was missed.
- **major** `score-card-poster-mismatch` (maplab-04-poster.png): At hour 48 the side card still shows 51% and Mold 2.43 / 0.85 / 0.97 while its own 'Still growing' line says 56% and the poster says 56% with 2.39 / 0.85 / 0.96. Fix: Show one set of numbers and clearly label which is the judged day-one score and which is live.
- **major** `overlay-jargon` (maplab-02-judged.png): Overlay buttons MST, Gabriel, RNG, Delaunay and actions like STL RELIEF are never explained to a newcomer. Fix: Use plain names (shortest network, nearest neighbours) with a one-line tooltip each.
- **major** `score-meaning-unclear` (maplab-02-judged.png): '51% of its town links matched the real roads when judged at hour 26' gives no sense of whether that is good, and hour 26 is arbitrary to the player. Fix: Add a target or rating band and explain why judging happens at that hour.
- **major** `long-cold-start-loading` (menu 00:00): The game shows a loading card from 00:00 to about 00:18 before the menu appears. Fix: Show the interactive menu immediately and warm up shaders in the background.
- **major** `lightbox-hides-organism` (sandbox-03-lightbox.png): With the light box on in Bench view the slime almost disappears; the dish looks empty apart from tiny oat dots. Fix: Render the organism as a strong dark silhouette when backlit.
- **major** `light-paint-flat-smear` (sandbox-02-grown.png): Projector light is an opaque flat grey sausage with hard edges, and tubes keep running straight through it, so it reads as a paint stroke the organism ignores. Fix: Draw light as a soft glow and show the slime visibly retreating from it.
- **major** `status-text-contradicts-picture` (sandbox-02-grown.png): The card says unused tubes are being pruned while the dish is a uniform dense mesh; later it says all 10 oats are eaten bare (sandbox 01:48) while the oats still look whole at sandbox 02:12. Fix: Make pruning and feeding visible (thinning tubes, oats darkening and shrinking) or change the text.
- **major** `speed-buttons-cannot-be-honored` (sandbox-01-start.png): 10x is selected but the label says 'running at 6.3x, the top speed here'; Max is only about 6x, so after two and a half minutes the culture has only reached hour 14. Fix: Hide speeds the machine cannot reach and optimise the sandbox sim.
- **major** `tool-overload` (sandbox-01-start.png): Eleven tools (Tablets, Bitter bridge, Fuse, Environment, Strains and more), a toy box, stress test, time-lapse and jargon overlays are all shown at once with no guidance. Fix: Introduce tools a few at a time or give each a short hover explanation and an example.
- **minor** `overlays-on-empty-dish` (blob-02-dish.png): The MST, Gabriel, RNG and Delaunay overlay panel is shown on a dish with nothing to measure, and the terms are never explained. Fix: Hide overlays until there is a network and add plain-language tooltips.
- **minor** `light-box-no-visible-effect` (blob 00:56): Turning the light box on only greys out an empty dish, so the player cannot tell what it is for. Fix: Disable or explain the light box until there is an organism to backlight.
- **minor** `voice-memo-no-duration` (level-01-brief.png): The voice memo player reads '0:00 / -:--', so the length is unknown. Fix: Load the audio metadata before showing the player.
- **minor** `end-run-offered-too-early` (level 00:28): 'End the run and see the results' is offered at hour 0.4 before food is even placed, inviting a pointless fail. Fix: Only offer ending the run once the scoring conditions can be met.
- **minor** `brief-wall-of-text` (level-01-brief.png): Three dense cards plus a monospaced data table must be read before any play; the actual task is buried in the third card. Fix: Lead with one line of what to do and fold the paper details behind a toggle.
- **minor** `results-hud-clutter` (level-03-results.png): Sim time and view bars stay visible behind the dimmed results, and the speed button label changes from 'Max' to 'Max 61x'. Fix: Hide the play HUD on the results screen and keep speed labels stable.
- **minor** `spongy-early-slime` (level 00:28): The early plasmodium filling the maze has a bubbly, holey texture that reads as cheese or foam rather than slime. Fix: Smooth the early sheet into a continuous glossy fan before it breaks into veins.
- **minor** `food-blocks-look-flat` (level 01:12): The agar food blocks are flat beige rectangles that look like cardboard. Fix: Give the blocks some thickness, gloss and visible oat flakes.
- **minor** `tooltip-covers-status` (maplab-02-judged.png): The speed tooltip sits on top of the 'running at' status line, cutting it to 'runni'. Fix: Position tooltips below the status text or hide the status while hovering.
- **minor** `faded-objective-card` (maplab-02-judged.png): The top left objective card is rendered at very low opacity and looks disabled or glitched. Fix: Finish the fade quickly or keep the card fully opaque.
- **minor** `city-label-crowding` (maplab-02-judged.png): Cleveland, Strongsville, Lorain and Akron labels crowd together and sit on top of tubes; on the poster Cleveland and Strongsville overlap. Fix: Add label collision avoidance with leader lines.
- **minor** `real-roads-hard-to-see` (maplab-03-overlays.png): The real-road overlay is a thin grey line that disappears against the orange tubes and dark agar. Fix: Draw the roads in a contrasting colour and weight.
- **minor** `poster-overlaps-tray` (maplab-04-poster.png): The poster preview's bottom edge overlaps the tool tray, whose labels show beneath it. Fix: Hide the tray or dim it fully when the poster preview is open.
- **minor** `speed-label-drift` (maplab 00:44): The Max button label keeps changing (Max 79x, Max 169x, Max 192x), which reads like a bug. Fix: Keep the button label fixed and show the measured speed elsewhere.
- **minor** `loading-card-ready-at-97` (menu 00:16): The loading card says 'Ready' while the bar shows 97%. Fix: Only show Ready at 100% or drop the percentage.
- **minor** `loading-card-text-tiny` (menu 00:04): The loading status line and percentage are tiny and hard to read at 1080p. Fix: Increase the status text size.
- **minor** `credits-raw-urls` (menu 00:52): Credits list raw asset URLs with long hash strings in very small type. Fix: Show author and licence names and move links behind a single 'sources' link.
- **minor** `no-progress-markers` (menu-03-experiments.png): All nine experiments show the same SET UP button with no completed, medal or recommended-first marker. Fix: Show medals earned and highlight the first experiment for new players.
- **minor** `vague-settings-controls` (menu-02-settings.png): 'TEST AGAIN' has no explanation of what it tests, and the page header reads 'p. 41' on a two-page menu. Fix: Label the button (for example 'Re-run graphics benchmark') and fix the page number.
- **minor** `tooltip-overlaps-buttons` (sandbox-03-lightbox.png): The light box tooltip covers the STRESS TEST button (clipped to 'RESS TEST'), and the speed tooltip covers the running line in sandbox-02-grown.png. Fix: Place tooltips where they do not cover other controls.
- **minor** `sugar-halo-looks-like-lens` (sandbox 01:04): The sugar cube's gradient is drawn as a large glassy bubble that looks like a magnifier, not a spreading sweetness. Fix: Show the gradient as a soft tinted diffusion on the agar.
- **minor** `toy-box-panel-covers-dish` (sandbox 00:52): The toy box drawer opens over the right side of the dish with very small labels. Fix: Dock the drawer outside the dish and enlarge its text.
- **minor** `food-dye-effect-tiny` (sandbox 01:40): Food dye shows only as a small purple squiggle, while its info card covers the lower dish. Fix: Make the dye pulse visibly along the tubes and move the card off the dish.
- **minor** `salt-crystals-invisible` (sandbox 00:44): Dropped salt is just a faint circle, easy to miss. Fix: Render visible crystals with a clear repellent halo.
- **minor** `oats-not-engulfed` (sandbox-02-grown.png): Oats sit on top of the network as clean flakes; the slime never wraps or covers them. Fix: Have tubes swell around and over oats they are feeding on.

### What it said

- **blob**: The pet mode never gets going: a naming card sits over the middle of an empty dish for the whole tour, the clock stays at hour 0 and no organism ever appears. The still labelled as the grown culture is actually a loading screen. Motion cannot really be judged because nothing moves except the light box toggle, and the last frame is drawn at a quarter of the screen.
- **level**: The maze experiment looks good once the slime fills the corridors and collapses to one tube, and the results plate comparing your run to the paper is a smart idea. It is let down by a broken image on the brief, a long confused stretch trying to place the food, medal logic that is never explained, and a final frame drawn at quarter size. Frame-to-frame motion looks fine where visible, but contact sheets cannot show stutter.
- **maplab**: Growing a slime network across Ohio and comparing it with the real interstates is the most store-page-worthy feature here, and the exported poster looks great. But the score panel is full of unexplained jargon, its numbers disagree with the poster, and there is another long load between the picker and the map. Motion between frames looks steady, though the sheets cannot show frame pacing.
- **menu**: The title screen is lovely: a moody night lab bench with a live culture under a lamp and a spiral lab notebook as the menu, with clear sections and real citations. The first impression is hurt by 20 seconds of loading card before anything happens, and another long load when an experiment is opened. Transitions look like simple cuts and fades from the sheets; smoothness cannot be judged from stills.
- **sandbox**: The free-play dish opens straight onto a striking amber vein network spreading toward oats, which is the best first look in the game. The tools are many but their effects are hard to read: painted light is a flat grey smear the tubes ignore, the status text claims pruning and eating the picture does not show, and the light box makes the organism nearly vanish. From the sheets growth looks continuous with no jumps, but frame pacing cannot be judged.
