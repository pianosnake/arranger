// Prints what the readers make of a style file: node arranger/tests/dump-style.js <file> [--events]
// With a folder, prints one line per file (sections, parts, warnings) and the files that fail.
import fs from 'fs';
import path from 'path';
import StyleFiles from '../library/style-files.js';
import Style from '../library/style.js';
import N from '../play/chord-names.js';

const args = process.argv.slice(2);
const showEvents = args.includes('--events');
const target = args.find((a) => !a.startsWith('--'));
if (!target) { console.error('usage: node dump-style.js <file or folder> [--events]'); process.exit(1); }

const read = (f) => StyleFiles.read(new Uint8Array(fs.readFileSync(f)), path.basename(f));
const types = (t) => (t === 'all' ? 'all' : t.length > 8 ? `${t.length} types` : t.map((x) => x || 'maj').join(','));
const roots = (m) => (m === 0xFFF ? 'all' : [...Array(12).keys()].filter((k) => m & (1 << k)).map((k) => N.pcName(k)).join(','));

if (fs.statSync(target).isDirectory()) {
  const files = [];
  (function walk(d) {
    fs.readdirSync(d).forEach((f) => {
      const p = path.join(d, f);
      if (fs.statSync(p).isDirectory()) walk(p);
      else if (/\.(sty|stl|sth)$/i.test(f)) files.push(p);
    });
  }(target));
  let ok = 0;
  const failed = [];
  files.forEach((f) => {
    try {
      const s = read(f);
      const problems = Style.validate(s);
      ok++;
      console.log(`${path.relative(target, f)}: ${Style.summary(s)} · ${s.order.join(' ')}${problems.length ? ' · INVALID: ' + problems[0] : ''}${s.warnings.length ? ' · ' + s.warnings.length + ' warnings' : ''}`);
    } catch (e) { failed.push(`${path.relative(target, f)}: ${e.message}`); }
  });
  console.log(`\n${ok} read, ${failed.length} failed`);
  failed.forEach((f) => console.log('  ' + f));
} else {
  const s = read(target);
  console.log(`${s.name} (${s.source} ${s.format}) · ppq ${s.ppq} · ${Style.summary(s)}`);
  console.log('parts: ' + s.parts.map((p) => `${p.id} ch${p.channel}${p.voice.program != null ? ' prg ' + p.voice.program : ''}`).join(', '));
  s.order.forEach((id) => {
    const sec = s.sections[id];
    console.log(`\n${id} (${sec.name}) · ${sec.bars} bars · ${sec.lengthTicks} ticks`);
    Object.keys(sec.tracks).forEach((pid) => sec.tracks[pid].patterns.forEach((p) => {
      const r = p.rule, notes = p.events.filter((e) => e.type === 'note').length;
      console.log(`  ${pid.padEnd(8)} ${p.source.padEnd(14)} roots ${roots(p.when.roots)} · chords ${types(p.when.chordTypes)} · src ${N.pcName(r.sourceRoot)}${r.sourceChord} ${r.ntr}/${r.ntt} hk ${N.pcName(r.highKey)} ${r.lowLimit}-${r.highLimit} ${r.retrigger} · ${notes} notes`);
      if (showEvents) p.events.forEach((e) => console.log('      ' + JSON.stringify(e)));
    }));
  });
  const problems = Style.validate(s);
  if (problems.length) console.log('\nINVALID:\n  ' + problems.join('\n  '));
  if (s.warnings.length) console.log('\nwarnings:\n  ' + s.warnings.join('\n  '));
}
