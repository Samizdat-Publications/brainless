// Builds the "Making of BRAINLESS" page from docs/making-of/timeline.json.
// Writes docs/making-of/site/index.html (data inlined) and
// docs/making-of/site/files.json (published image path -> repo path) for the
// Artifact publish. Images are not copied; they are published from docs/evidence.
// Usage: node tools/making-of/build.mjs
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, basename } from 'node:path';

const root = process.cwd();
const t = JSON.parse(readFileSync(join(root, 'docs/making-of/timeline.json'), 'utf8'));
const files = {};
const missing = [];
for (const ch of t.chapters) {
  ch.images = (ch.images ?? []).map(([src, caption]) => {
    if (!existsSync(join(root, src))) missing.push(src);
    const pub = `img/${ch.id}-${basename(src)}`;
    files[pub] = src;
    return [pub, caption];
  });
}
if (missing.length) { console.error('missing images:\n  ' + missing.join('\n  ')); process.exit(1); }
const dash = new RegExp('[' + String.fromCharCode(0x2013, 0x2014) + ']');
if (dash.test(JSON.stringify(t))) { console.error('timeline.json contains an em or en dash'); process.exit(1); }

const data = JSON.stringify(t).replace(/</g, '\\u003c');
const html = readFileSync(join(root, 'tools/making-of/template.html'), 'utf8').replace('/*__DATA__*/null', data);
mkdirSync(join(root, 'docs/making-of/site'), { recursive: true });
writeFileSync(join(root, 'docs/making-of/site/index.html'), html);
writeFileSync(join(root, 'docs/making-of/site/files.json'), JSON.stringify(files, null, 2) + '\n');
console.log(`built docs/making-of/site/index.html with ${t.chapters.length} chapters and ${Object.keys(files).length} images`);
