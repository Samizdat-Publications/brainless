// Git commit-msg hook (installed by simple-git-hooks, see package.json).
// Rejects en or em dashes anywhere in the commit message (comment lines excepted).
import { readFileSync } from 'node:fs';
import { scanDashes } from '../guards/scan.mjs';

const file = process.argv[2];
if (!file) {
  console.error('commit-msg: no message file given');
  process.exit(1);
}
const text = readFileSync(file, 'utf8')
  .split('\n')
  .map((line) => (line.startsWith('#') ? '' : line))
  .join('\n');
const problems = scanDashes('commit message', text);
if (problems.length > 0) {
  for (const p of problems) console.error(`commit message line ${p.line}: ${p.message}`);
  console.error('commit-msg: commit blocked.');
  process.exitCode = 1;
}
