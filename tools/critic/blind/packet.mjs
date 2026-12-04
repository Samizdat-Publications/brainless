// `node tools/critic/blind/packet.mjs <round> <outDir>`
// Builds the Claude critic's folder: the round's contact sheets and stills plus README_FOR_CRITIC.md
// (framing, rubric v1 and the exact JSON answer shape, audio null). The folder must be outside the
// repo: the critic sees only footage, never code. Record its answer with
//   npm run critic:blind -- --round <round> --claude-file <outDir>/answer.json
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, isAbsolute } from 'node:path';
import { tsImport } from 'tsx/esm/api';

const [round, outArg] = process.argv.slice(2);
if (!round || !outArg || !/^[\w.-]+$/.test(round)) {
  console.error('usage: node tools/critic/blind/packet.mjs <round> <outDir>   (outDir outside the repo)');
  process.exit(1);
}
const repo = resolve(import.meta.dirname, '..', '..', '..');
const out = resolve(outArg);
const rel = relative(repo, out);
if (!rel.startsWith('..') && !isAbsolute(rel)) {
  console.error(`refusing: ${out} is inside the repo; the critic's folder must be outside it`);
  process.exit(1);
}
const { blindInstructions, tourBlurb } = await tsImport('./rubric.ts', import.meta.url);

const sheetsDir = join(repo, 'qa/critic', round, 'claude');
const stillsDir = join(repo, 'qa/video', round, 'stills');
if (!existsSync(sheetsDir)) { console.error(`no contact sheets in ${sheetsDir} (run npm run qa:film first)`); process.exit(1); }
const sheets = readdirSync(sheetsDir).filter((f) => f.endsWith('.jpg')).sort();
const stills = existsSync(stillsDir) ? readdirSync(stillsDir).filter((f) => f.endsWith('.png')).sort() : [];
mkdirSync(join(out, 'sheets'), { recursive: true });
mkdirSync(join(out, 'stills'), { recursive: true });
for (const f of sheets) copyFileSync(join(sheetsDir, f), join(out, 'sheets', f));
for (const f of stills) copyFileSync(join(stillsDir, f), join(out, 'stills', f));

const tours = [...new Set(sheets.map((f) => f.replace(/-sheet-\d+\.jpg$/, '')))];
const film = existsSync(join(repo, 'qa/video', round, 'film.json')) ? JSON.parse(readFileSync(join(repo, 'qa/video', round, 'film.json'), 'utf8')) : { tours: {} };
const mmss = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.round(s % 60)).padStart(2, '0')}`;
const tourLines = tours.map((t) => {
  const secs = film.tours?.[t]?.pacing?.seconds;
  const own = sheets.filter((f) => f.startsWith(`${t}-sheet-`));
  const st = stills.filter((f) => f.startsWith(`${t}-`));
  return `- **${t}**${secs ? ` (${mmss(secs)})` : ''}: ${tourBlurb(t)}. Sheets: ${own.map((f) => `sheets/${f}`).join(', ')}.${st.length ? ` Stills: ${st.map((f) => `stills/${f}`).join(', ')}.` : ''}`;
});
const shape = `{\n${tours.map((t) => `  "${t}": <one answer in the shape below>`).join(',\n')}\n}`;

const readme = `# Notes for the critic

${blindInstructions(false)}

## What you have

Each tour is a real-time recording of the game being played at 1920x1080. You cannot hear it and you cannot watch it move: you have contact sheets instead, one frame every 4 seconds, nine frames per sheet, read left to right and top to bottom, each frame labeled with the tour name and its time (mm:ss) in the recording. The stills are full-resolution screenshots (2560x1440) from the same sessions, named by tour.

${tourLines.join('\n')}

Judge motion only from what the frames can show (for example popping, jumps or broken transitions between neighbouring frames); say so in the summary where you cannot tell.

## Your answer

Write one JSON file, \`answer.json\`, in this folder: an object with one answer per tour,

\`\`\`
${shape}
\`\`\`

where each answer has exactly this shape ("audio" is always null for you, since you cannot hear):

\`\`\`json
${blindInstructions(false).split('\n').at(-1)}
\`\`\`

For "where", use the tour name and the mm:ss label on the frame (for example "sandbox 02:12"), or a still's file name.
`;
writeFileSync(join(out, 'README_FOR_CRITIC.md'), readme);
console.log(`packet for ${round}: ${sheets.length} sheet(s), ${stills.length} still(s), README_FOR_CRITIC.md -> ${out}`);
