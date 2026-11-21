# The making of BRAINLESS

A private progress page for Stewart, published as a claude.ai Artifact:
https://claude.ai/artifact/JPgL3bQvLR9gC5t44PPyMK

## Update it at every milestone checkpoint
1. Edit `docs/making-of/timeline.json`: add a chapter at the top of `chapters` (id, date, title, summary, 3 to 5 bullets, 2 to 4 images from `docs/evidence/mN/`), and refresh `updated`, `status`, `milestones`, `detectors` and `numbers`.
2. Write it as progress (what was built, what tests and critics found, what changed), never as anyone's instructions: no "Stewart said or asked", no quoted prompts. No em or en dashes.
3. Run `node tools/making-of/build.mjs` (it fails on a missing image or a dash).
4. Republish with the Artifact tool: `file_path` = `docs/making-of/site/index.html`, `url` = the link above (read it first with `action: "read"` if this session has not published it), `files` = the contents of `docs/making-of/site/files.json`.
5. Commit `docs/making-of/`.

The page template is `tools/making-of/template.html` (the game's dark bench palette, Literata and IBM Plex Mono).
