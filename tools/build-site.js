// Builds the site GitHub Pages publishes (.github/workflows/pages.yml): a copy of the arranger in <out> (default
// _site/), where the page's ES modules (ui/app.js and what it imports) are bundled by esbuild into one classic,
// minified arranger.min.js. Everything else is copied as it is.
//   npm run build            (node tools/build-site.js [out])
//   npm run preview          the build, served at http://localhost:8001
// Why one bundled file on the site:
//   - iOS 15 WebKit: esbuild's output is held to Safari 15 (newer syntax in the sources is lowered; missing methods
//     such as .at() are not added, so the sources still avoid them).
//   - MIDIWeb's offline save keeps only the files the HTML names, renames ?v= into file names and rewrites file-like
//     strings inside scripts. One named script with no imports survives that; a tree of imports wouldn't.
// Versions (?v=): arranger.min.js, ui/style.css and synth/sf-load.js get their content's hash, so a changed file is
// fetched again (sw.js keeps a ?v= file for good) and nobody bumps them by hand. SETTINGS shows the version, written
// into the bundle as __APP_VERSION__: package.json's major.minor and the number of commits as the patch (1.0.127), so
// each push gets a higher one. Without the whole git history (a shallow clone, no git): package.json's as it is.
// The unbuilt page (npm start) shows package.json's (1.0.0): a copy under test is told apart from the site's.
// Kept as they are:
//   - The synth frame's scripts (synth/lib/*, synth/sf-load.js): fetched by name and run in their own frame.
//   - File names written in parts on purpose (['library', 'json'].join('.')): MIDIWeb's offline save rewrites
//     file-like strings in scripts. Not 'library' + '.json': esbuild joins two literals. The build checks that no
//     joined one ended up in arranger.min.js.
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { execFileSync } from 'child_process';
import * as esbuild from 'esbuild';

const root = path.resolve(import.meta.dirname, '..');
const out = path.resolve(root, process.argv[2] || '_site');
const ENTRY = 'ui/app.js';
// Not part of the site. (tests/, dev/ and PLAN.md aren't in git either; skipped for a build on the Mac.)
const SKIP = new Set(['.git', '.github', '.gitignore', '.DS_Store', 'node_modules', 'package.json', 'package-lock.json',
  'tools', 'tests', 'dev', 'PLAN.md', path.basename(out)]);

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

const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
function appVersion() {
  try {
    const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (git('rev-parse', '--is-shallow-repository') !== 'false') return pkg.version;
    const [major, minor] = pkg.version.split('.');
    return `${major}.${minor}.${git('rev-list', '--count', 'HEAD')}`;
  } catch (e) { return pkg.version; }
}
const version = appVersion();
const result = await esbuild.build({
  entryPoints: [path.join(root, ENTRY)],
  bundle: true, format: 'iife', target: ['safari15'], minify: true, legalComments: 'none',
  define: { __APP_VERSION__: JSON.stringify(version) },
  write: false, metafile: true, logLevel: 'warning',
});
const min = result.outputFiles[0].text;
const sources = Object.keys(result.metafile.inputs).map((f) => path.resolve(process.cwd(), f));

// A file name written in parts (['sf-load', 'js'].join('.')) must not come out joined ("sf-load.js") in the bundle, and
// none may be written as 'name' + '.ext' (esbuild would join it).
let splits = 0;
for (const f of sources) {
  const text = fs.readFileSync(f, 'utf8');
  const plus = /(['"])[^'"\n]+\1\s*\+\s*(['"])\.\w+\2/.exec(text);
  if (plus) throw new Error(`${path.relative(root, f)}: ${plus[0]}: write it as [name, ext].join('.') (esbuild joins two literals)`);
  for (const m of text.matchAll(/\[(['"])([^'"\n]+)\1,\s*(['"])(\w+)\3\]\.join\((['"])\.\5\)/g)) {
    splits++;
    const joined = m[2] + '.' + m[4];
    if (min.includes(`"${joined}"`) || min.includes(`'${joined}'`) || min.includes(`\`${joined}\``)) {
      throw new Error(`${path.relative(root, f)}: "${joined}" came out joined in arranger.min.js (MIDIWeb's offline save would rewrite it)`);
    }
  }
}
if (!splits) throw new Error('No split file names found in the sources: has the check gone stale?');

const sha = (data) => crypto.createHash('sha1').update(data).digest('hex').slice(0, 10);
fs.writeFileSync(path.join(out, 'arranger.min.js'), min);
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const tag = `<script type="module" src="${ENTRY}"></script>`;
if (html.split(tag).length !== 2) throw new Error(`index.html: expected one ${tag}`);
let page = html.replace(tag, `<script src="arranger.min.js?v=${sha(min)}"></script>`);
page = page.replace(/((?:src|href)="((?:ui|synth)\/(?!lib\/)[^"?]+\.(?:css|js)))(?:\?v=[^"]*)?"/g,
  (m, ref, file) => `${ref}?v=${sha(fs.readFileSync(path.join(root, file)))}"`);
fs.writeFileSync(path.join(out, 'index.html'), page);

// The bundled modules aren't needed on the site (synth/sf-load.js and synth/lib/, the frame's scripts, stay).
for (const f of sources) {
  const rel = path.relative(root, f);
  fs.rmSync(path.join(out, rel), { force: true });
  for (let d = path.dirname(path.join(out, rel)); d !== out && !fs.readdirSync(d).length; d = path.dirname(d)) fs.rmdirSync(d);
}

const kb = (n) => (n / 1024).toFixed(0) + ' KB';
const size = sources.reduce((n, f) => n + fs.statSync(f).size, 0);
console.log(`${sources.length} modules, ${kb(size)} -> arranger.min.js, ${kb(min.length)}; version ${version}`);
