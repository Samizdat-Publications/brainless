# Changelog

## 1.0.1 (2026-12-04)
- Public release at https://brainless.stewartgregerson.workers.dev.
- Sound: a new rain recording (the first sounded like rattling static), mixed softly under the room tone; the distant-building loop stays out; the organism sonification is off by default (Settings can raise it); painted light clicks instead of dripping; the pencil sound marks a new phase instead of every status update.
- The first loading screen ends on an "Enter the lab" button, so music and the welcome line start with the menu (browsers keep a page silent until the first click).
- The release build ships the game only (the developer debug and spike pages stay on the dev server).

## 1.0.0 (2026-12-04)

The first complete version of BRAINLESS.

### The game
- **Nine experiments** from published Physarum research, each with a brief, a voice memo from the lab director, a choice for the player where the paper allows one, a results plate that sets your run beside the paper's finding, and medals: First Contact, The Maze (Nakagaki 2000), Tokyo (Tero 2010), Highways (Adamatzky), Memory Without a Brain (Reid 2012), The Balanced Diet (Dussutour 2010), Learning to Ignore (Boisseau 2016, Vogel and Dussutour 2016), It Saw That Coming (Saigusa 2008) and Haste Makes Waste (Latty and Beekman 2011).
- **Map Lab:** any region on Earth becomes a dish (towns as oats, sea and high ground as light), grown by the mold and scored against the real roads; 16 curated regions and a daily challenge; poster (3600 by 4800) and STL relief exports.
- **Beat the Mold:** draw your own network on Tokyo or any Map Lab region and compare it with the mold's on cost, travel and fault tolerance.
- **The Blob:** a persistent pet mold that lives on between visits, goes dormant if neglected and never dies; offline catch-up of up to 7 sim days and a "while you were away" time-lapse.
- **Sandbox:** every tool, a toy box (laser pointer, coin, glass beads, sugar cube, ice, toy bricks, stencils), food dye that rides the flow inside the tubes, a live stress test, and a microscope that dives into a tube to show shuttle streaming.
- **Exports:** time-lapse MP4 (H.264) or GIF from the Sandbox, Map Lab and The Blob.
- **Sound:** a designed lab-director voice for every brief and reaction, music, layered night-lab ambience, foley for every tool and control, and sonification of the organism.
- **Settings:** quality tier with an automatic benchmark, resolution scale, audio buses, reduce motion, colorblind-safe overlays, key rebinding and a frame cap; a styled page for browsers without WebGPU.

### Under the hood
- A WebGPU agent simulation (one to four million agents) sharing one GPU device with three.js 0.187, rendered as macro photography of a wet gel.
- Twelve science detectors (D1 to D12) that judge the network the player sees, five seeds each.
- A reusable simulation core (`src/core`, version 1.3.0) with save, recorder and input modules, shared with two sibling games.
- A blind critic loop (Gemini 4 Neon on gameplay videos, a Claude reviewer on contact sheets) logged in `docs/CRITIC_LOG.md`.
