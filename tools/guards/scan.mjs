// Pure scanning functions shared by tools/guards/run.mjs and tools/hooks/*.
// Ported from keeper (which ported it from Disclosure Day). Each scanner
// returns a list of { file, line, rule, message } problems.

export const EN_DASH = String.fromCharCode(0x2013);
export const EM_DASH = String.fromCharCode(0x2014);

export const MAX_FILE_BYTES = 20 * 1024 * 1024;

/** API key variable names that may only ever appear under tools/ and in .env.example. */
export const KEY_NAMES = ['GEMINI_API_KEY', 'MESHY_API_KEY', 'ELEVENLABS_API_KEY', 'SKETCHFAB_API_TOKEN'];

/** Folders whose files ship to the browser: never process.env or a key name. */
export const NO_SECRET_PREFIXES = ['src/', 'index.html', 'public/'];

/** True when the buffer looks like text (no NUL byte in the first 8 KB). */
export function isText(buf) {
  const n = Math.min(buf.length, 8192);
  for (let i = 0; i < n; i++) if (buf[i] === 0) return false;
  return true;
}

/** Normalizes a path to forward slashes. */
export function norm(p) {
  return p.split(String.fromCharCode(92)).join('/');
}

/** (a) en or em dashes in any text file. */
export function scanDashes(file, text) {
  const out = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.includes(EM_DASH) || line.includes(EN_DASH)) {
      const kind = line.includes(EM_DASH) ? 'em dash (U+2014)' : 'en dash (U+2013)';
      out.push({ file, line: i + 1, rule: 'dash', message: `${kind} found; use a comma, colon, period or parentheses` });
    }
  }
  return out;
}

/** (b) process.env or API key names in shipped (browser) code. */
export function scanSecretsInShipped(file, text) {
  const out = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/process\.env/.test(line)) {
      out.push({ file, line: i + 1, rule: 'no-env-in-client', message: 'process.env is banned in browser code (only tools/ may read .env)' });
    }
    for (const key of KEY_NAMES) {
      if (line.includes(key)) {
        out.push({ file, line: i + 1, rule: 'no-key-names-in-client', message: `${key} must not appear in browser code` });
      }
    }
  }
  return out;
}

/** (c) a tracked .env file (anything named .env or .env.* except .env.example). */
export function isForbiddenEnvFile(file) {
  const base = norm(file).split('/').pop() ?? '';
  if (base === '.env.example') return false;
  return base === '.env' || base.startsWith('.env.');
}

/** Runs every content rule that applies to one file. */
export function scanFileContent(file, text) {
  const f = norm(file);
  const out = [...scanDashes(f, text)];
  if (NO_SECRET_PREFIXES.some((p) => f.startsWith(p))) out.push(...scanSecretsInShipped(f, text));
  return out;
}
