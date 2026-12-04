# Blind critic round r03-audio

Rubric v1, scores 1 to 10, overall 0 to 100. Commit 9d29580, 2026-12-04.
The critics see only footage of the game (Gemini: the tour videos with sound and stills; Claude: contact sheets and stills, no sound).

## Gemini (video and sound)

Model gemini-4-neon, 2 tour(s), about $0.23.

| Tour | visual | clarity | polish | motion | ui | first | audio | buy | overall |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| menu | 7 | 7 | 5 | 6 | 8 | 5 | 6 | 7 | 64 |
| sandbox | 8 | 7 | 6 | 8 | 6 | 9 | 7 | 7 | 73 |
| **mean** | **7.50** | **7** | **5.50** | **7** | **7** | **7** | **6.50** | **7** | **68.50** |

### Issues, most severe first

- **major** `silent-launch-delayed-vo` (menu 00:09): The loading screen and the first 19 seconds of the title screen play in complete silence, and the welcome voiceover and music only trigger once the player clicks into Settings at 00:28. Fix: Initialize audio automatically on startup so the title music and intro narration play on the title screen rather than inside submenus.
- **major** `slow-shader-prewarm-loads` (menu 00:03): Both the initial startup and loading into Experiment 2 at 01:06 stall for 4 to 5 seconds around 90% on Prewarming the shaders and Waking the graphics card. Fix: Cache compiled shaders after initial startup so entering an experiment does not repeat the shader prewarm stall.
- **major** `macro-dish-occluded` (sandbox 00:25): In Macro view, the petri dish extends behind both the top SIM TIME bar and the bottom tool tray, hiding an oat and blocking clicks with an error message saying the spot is under the tray. Fix: Zoom the Macro camera out slightly so the entire petri dish rim fits cleanly between the top and bottom HUD bars.
- **major** `toybox-overlaps-overlays` (sandbox 01:02): When the Toy Box is expanded and an item like Glass Beads or Blue LED is selected, its description panel grows upward and covers the OVERLAYS box on the right. Fix: Anchor the Toy Box panel to avoid the OVERLAYS area or collapse OVERLAYS automatically when the Toy Box is open.
- **minor** `briefing-conflicts-with-hud` (menu 01:11): When Experiment 2 opens, the large briefing cards cover the petri dish while the bottom tool tray is already visible and prompts the player to pick up a tool from the tray. Fix: Hide or disable the tool tray and its prompt until the player clicks Begin the Experiment to dismiss the briefing overlay.
- **minor** `missing-display-mode-options` (menu-02-settings.png): The Display settings tab omits standard PC options like fullscreen or windowed mode and includes a Test Again button with no explanation of what it tests. Fix: Add a display mode selector and label the Test Again button to clarify that it reruns a graphics benchmark.
- **minor** `no-page-turn-animation` (menu 00:28): Switching between Contents, Settings, Credits, and Experiments plays a paper page-turn sound while the notebook page content snaps instantaneously without any animation. Fix: Add a quick page-flip or fade transition to the notebook pages so the motion matches the paper sound effect.
- **minor** `dense-briefing-text` (menu 01:11): The Experiment 2 briefing immediately presents two dense cards of small text covering the dish before the player gets a clear look at the maze. Fix: Increase the briefing font size slightly and move the longer academic excerpt into the optional notebook tab.
- **minor** `faint-credits-urls` (menu 00:42): Asset URLs and license notes on the Credits page are rendered in very small, low-contrast gray text over the notebook grid lines. Fix: Darken and slightly enlarge the secondary text on the Credits page so it remains legible over the graph paper.
- **minor** `tooltip-overlaps-controls` (sandbox-03-lightbox.png): Hover tooltips for top-bar buttons overlap adjacent UI elements, such as the Light box tooltip covering the STRESS TEST button and the Max speed tooltip covering the speed readout in sandbox-02-grown.png. Fix: Offset tooltips away from neighboring buttons or place them in a dedicated status area so they never obscure active controls.
- **minor** `speed-button-vanishes` (sandbox-02-grown.png): The 100x speed button disappears mid-session when performance drops, shifting the bar layout, and the Max tooltip references your graphics card like debug text. Fix: Keep the speed buttons in fixed positions and explain speed caps in plain, in-world language without hardware jargon.
- **minor** `faint-dye-and-led-feedback` (sandbox 01:37): Food dye dropped onto a tube is very faint and hard to follow as it streams, and the placed Blue LED loses its visible glow almost immediately at sandbox 01:12. Fix: Increase the visual contrast and duration of food dye streaming through tubes and keep placed LEDs visibly lit on the dish.
- **minor** `unexplained-overlay-jargon` (sandbox-01-start.png): The OVERLAYS panel lists technical graph terms like MST, Gabriel, RNG, and Delaunay without plain-language explanations for newcomers. Fix: Add brief plain-English labels or tooltips explaining what each network overlay shows.
- **minor** `repetitive-high-speed-audio` (sandbox 00:35): At Max simulation speed, the rhythmic pulsing sound becomes loud and monotonous, competing with the calm ambient soundtrack. Fix: Lower the volume and smooth out the looping pulse sound when the simulation is running at high speed.

### What it said

- **menu**: Brainless makes a strong visual impression with its crisp lab notebook UI, nocturnal desk atmosphere, and live growing petri dish. However, the cold boot is hurt by 28 seconds of dead silence that causes the welcome narration to trigger awkwardly inside the Settings menu, alongside repeated shader-prewarm loading stalls. The premise and presentation look appealing for $15, but the rough audio initialization and sluggish scene transitions undermine the polish.
- **sandbox**: BRAINLESS makes a strong first impression with its moody night-lab aesthetic, tactile notebook interface, and convincing slime mold simulation. However, the Macro view is zoomed in too tightly so the HUD cuts off the top and bottom of the dish, and several UI panels and tooltips collide with each other. With a layout and polish pass on the HUD, this would be an easy recommendation at $15.

## Claude (contact sheets, no sound)

pending
