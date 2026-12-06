#!/usr/bin/env node
// Builds the site GitHub Pages publishes (.github/workflows/pages.yml): a copy of the arranger in <out> (default
// _site/) with the page's own scripts, the <script src> lines at the end of index.html, combined in their order into
// one minified arranger.min.js?v=<content hash>. Everything else is copied as it is.
//   node tools/build-site.js [out]
// Needs Node 18+ and npx (terser is fetched by npx, pinned below; nothing is installed in the repo).
// Kept as they are:
//   - The synth frame's scripts (synth/lib/*, synth/sf-load.js): fetched by name and run in their own frame.
//   - Strings split in two on purpose ('sf-load' + '.js', 'library' + '.json'): MIDIWeb's offline save rewrites
//     file-like strings in scripts. terser's `evaluate` would join them, so it's off; the build checks they stay split.
//   - Top-level names: each file is its own function wrapper, so terser only renames inside them.
//   - iOS 15 WebKit: terser's output is held to ES2020 (no ||=, no class fields it didn't get).
// The service worker (sw.js) reads the files to keep from index.html, so it picks up arranger.min.js by itself.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const TERSER = 'terser@5.51.4';
const root = path.resolve(__dirname, '..');
const out = path.resolve(root, process.argv[2] || '_site');
// Not part of the site. (tests/, dev/ and PLAN.md aren't in git either; skipped for a build on the Mac.)
const SKIP = new Set(['.git', '.github', '.DS_Store', 'node_modules', 'tools', 'tests', 'dev', 'PLAN.md', path.basename(out)]);

function copy(from, to) {
  for (const name of fs.readdirSync(from)) {
    if (SKIP.has(name) && from === root) continue;
    if (name === '.DS_Store') continue;
    const a = path.join(from, name), b = path.join(to, name);
    if (fs.statSync(a).isDirectory()) { fs.mkdirSync(b, { recursive: true }); copy(a, b); }
    else fs.copyFileSync(a, b);
  }
}

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
copy(root, out);

// The block of script lines: one or more `<script src="x.js?v=N"></script>` lines in a row.
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const block = html.match(/(?:^[ \t]*<script src="[^"]+"><\/script>[ \t]*\r?\n)+/m);
if (!block) throw new Error('No <script src> lines found in index.html');
const files = [...block[0].matchAll(/<script src="([^"?]+)(?:\?[^"]*)?"><\/script>/g)].map((m) => m[1]);
if (files.length < 2) throw new Error('Expected the page\'s scripts, found ' + files.length);

const joined = files.map((f) => `// ${f}\n` + fs.readFileSync(path.join(root, f), 'utf8').trim() + '\n;').join('\n');
const tmp = path.join(out, 'arranger.joined.js');
fs.writeFileSync(tmp, joined);
const minFile = path.join(out, 'arranger.min.js');
execFileSync('npx', ['--yes', TERSER, tmp, '--ecma', '2020', '--compress', 'evaluate=false,passes=2', '--mangle',
  '--comments', 'false', '--output', minFile], { stdio: 'inherit' });
fs.rmSync(tmp);
const min = fs.readFileSync(minFile, 'utf8');

// The split strings ('name' + '.ext') must still be split, as many times as in the sources.
const splits = {};
for (const m of joined.matchAll(/(['"])([^'"\n]+)\1\s*\+\s*(['"])(\.\w+)\3/g)) {
  const k = `"${m[2]}"+"${m[4]}"`; splits[k] = (splits[k] || 0) + 1;
}
if (!Object.keys(splits).length) throw new Error('No split file names found in the sources: has the check gone stale?');
for (const [k, n] of Object.entries(splits)) {
  const found = min.split(k).length - 1;
  if (found !== n) throw new Error(`${k}: ${n} in the sources, ${found} in arranger.min.js (MIDIWeb's offline save would rewrite a joined one)`);
}
try { new Function(min); } catch (e) { throw new Error('arranger.min.js does not parse: ' + e.message); }

const hash = crypto.createHash('sha1').update(min).digest('hex').slice(0, 10);
const indent = block[0].match(/^[ \t]*/)[0];
const page = html.replace(block[0], `${indent}<script src="arranger.min.js?v=${hash}"></script>\n`);
fs.writeFileSync(path.join(out, 'index.html'), page);
// The combined files aren't needed on the site any more.
files.forEach((f) => {
  fs.rmSync(path.join(out, f));
  for (let d = path.dirname(path.join(out, f)); d !== out && !fs.readdirSync(d).length; d = path.dirname(d)) fs.rmdirSync(d);
});

const kb = (n) => (n / 1024).toFixed(0) + ' KB';
console.log(`${files.length} scripts, ${kb(Buffer.byteLength(joined))} -> arranger.min.js?v=${hash}, ${kb(min.length)}`);
