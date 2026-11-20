// `npm run lint:text`: repo hygiene scans over every tracked, staged or
// untracked (not ignored) file. Ported from keeper.
//   (a) no en or em dashes in any text file (Stewart's rule)
//   (b) no process.env or API key names in browser code (src/, index.html, public/)
//   (c) no tracked .env
//   (d) no file over 20 MB
// Usage: node tools/guards/run.mjs [--root <dir>]
// Exits 1 and prints file:line for every problem.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAX_FILE_BYTES, isForbiddenEnvFile, isText, norm, scanFileContent } from './scan.mjs';

function gitList(root, args) {
  const out = execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return out.split('\0').filter(Boolean);
}

export function listFiles(root) {
  const tracked = gitList(root, ['ls-files', '-z']);
  const staged = gitList(root, ['diff', '--cached', '--name-only', '-z', '--diff-filter=ACMR']);
  const untracked = gitList(root, ['ls-files', '-z', '--others', '--exclude-standard']);
  return [...new Set([...tracked, ...staged, ...untracked].map(norm))].sort();
}

export function runGuards(root) {
  const problems = [];
  const files = listFiles(root);
  for (const file of files) {
    if (isForbiddenEnvFile(file)) {
      problems.push({ file, line: 0, rule: 'tracked-env', message: '.env files must never be tracked' });
      continue; // never read a .env
    }
    const abs = join(root, file);
    if (!existsSync(abs)) continue;
    const st = statSync(abs);
    if (!st.isFile()) continue;
    if (st.size > MAX_FILE_BYTES) {
      problems.push({ file, line: 0, rule: 'file-size', message: `file is ${(st.size / 1024 / 1024).toFixed(1)} MB, over the 20 MB limit` });
      continue;
    }
    const buf = readFileSync(abs);
    if (!isText(buf)) continue;
    problems.push(...scanFileContent(file, buf.toString('utf8')));
  }
  return { files: files.length, problems };
}

function main() {
  const argv = process.argv.slice(2);
  const i = argv.indexOf('--root');
  const root = i >= 0 && argv[i + 1] ? resolve(argv[i + 1]) : process.cwd();
  const { files, problems } = runGuards(root);
  if (problems.length === 0) {
    console.log(`lint:text ok (${files} files scanned)`);
    return 0;
  }
  for (const p of problems) {
    const where = p.line > 0 ? `${p.file}:${p.line}` : p.file;
    console.error(`${where}: [${p.rule}] ${p.message}`);
  }
  console.error(`lint:text: ${problems.length} problem(s) in ${files} files`);
  return 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
