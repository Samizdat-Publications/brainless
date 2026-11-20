// Git pre-commit hook (installed by simple-git-hooks, see package.json).
// 1. gitleaks scans the staged changes for secrets.
// 2. No en or em dashes in any staged text file, and no staged .env.
// Ported from keeper.
import { execFileSync, spawnSync } from 'node:child_process';
import { isForbiddenEnvFile, isText, scanDashes } from '../guards/scan.mjs';

const INSTALL_HINT =
  String.raw`cd "C:\Users\stewa\Documents\Claude\Brainless"; winget install --id Gitleaks.Gitleaks --exact`;

function runGitleaks() {
  const probe = spawnSync('gitleaks', ['version'], { encoding: 'utf8' });
  if (probe.error || probe.status !== 0) {
    console.error('pre-commit: gitleaks is not installed or not on PATH. Install it with:');
    console.error(`  ${INSTALL_HINT}`);
    return false;
  }
  const res = spawnSync('gitleaks', ['git', '--pre-commit', '--staged', '--redact', '--no-banner'], {
    stdio: 'inherit',
  });
  if (res.status !== 0) {
    console.error('pre-commit: gitleaks found a possible secret in the staged changes. Commit blocked.');
    return false;
  }
  return true;
}

function stagedFiles() {
  const out = execFileSync('git', ['diff', '--cached', '--name-only', '-z', '--diff-filter=ACMR'], {
    encoding: 'utf8',
  });
  return out.split('\0').filter(Boolean);
}

function checkDashes() {
  const problems = [];
  for (const file of stagedFiles()) {
    if (isForbiddenEnvFile(file)) {
      problems.push(`${file}: .env files must never be committed`);
      continue;
    }
    const buf = execFileSync('git', ['show', `:${file}`], { maxBuffer: 64 * 1024 * 1024 });
    if (!isText(buf)) continue;
    for (const p of scanDashes(file, buf.toString('utf8'))) {
      problems.push(`${p.file}:${p.line}: ${p.message}`);
    }
  }
  if (problems.length > 0) {
    for (const p of problems) console.error(p);
    console.error('pre-commit: staged files contain en or em dashes (or a .env). Commit blocked.');
    return false;
  }
  return true;
}

const ok = runGitleaks() && checkDashes();
process.exitCode = ok ? 0 : 1;
