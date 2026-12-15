// StyReader (Yamaha .sty), StyleFiles and Style.validate: built files, and real ones from tests/fixtures/sty when it's
// there (other people's styles: not in git, so those tests are skipped elsewhere).
// The whole collection is read when ARRANGER_STYLES points at a folder of styles.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { lib, styBytes, meta, text, fixture as fixtureBytes, needs, NOT_A_STYLE } from './helpers.js';
const StyReader = lib('sty-reader.js'), StyleFiles = lib('style-files.js'), Style = lib('style.js');

const fixture = (f) => StyleFiles.read(fixtureBytes('sty/' + f), f);
const valid = (s) => assert.deepEqual(Style.validate(s), []);

test('sections from markers, notes paired, lengths in bars', () => {
  const s = StyReader.parse(styBytes({
    sections: [
      { name: 'Main A', bars: 2, notes: [[0, 10, 36, 100, 24], [96, 11, 36, 90, 300], [700, 11, 40, 80, 200]] },
      { name: 'Fill In AA', bars: 1, notes: [[0, 10, 38, 100, 24]] },
      { name: 'Ending A', bars: 1, notes: [[0, 12, 60, 100, 96]] },
    ],
  }), 'Test.sty');
  valid(s);
  assert.equal(s.name, 'Test');
  assert.equal(s.format, 'SFF1');
  assert.equal(s.tempo, 120);
  assert.deepEqual(s.timeSig, [4, 4]);
  assert.deepEqual(s.order, ['mainA', 'fillAA', 'endingA']);
  assert.deepEqual(['mainA', 'fillAA', 'endingA'].map((id) => [s.sections[id].kind, s.sections[id].bars]),
    [['main', 2], ['fill', 1], ['ending', 1]]);
  assert.deepEqual(s.parts.map((p) => [p.id, p.channel, p.role]), [['rhythm2', 10, 'drums'], ['bass', 11, 'bass'], ['chord1', 12, 'chord']]);
  const bass = s.sections.mainA.tracks.bass.patterns[0];
  assert.deepEqual(bass.events.map((e) => [e.tick, e.note, e.velocity, e.duration]), [[96, 36, 90, 300], [700, 40, 80, 68]]);  // the last one cut at the section end
  assert.equal(bass.rule.ntt, 'bass');                // no CASM: default rules
  assert.equal(s.sections.mainA.tracks.rhythm2.patterns[0].rule.ntr, 'rootFixed');
  assert.match(s.warnings.join(), /No CASM/);
});

test('marker names: case, breaks, fills, unknown markers', () => {
  assert.deepEqual(StyReader.sectionOf('Main A'), { id: 'mainA', kind: 'main' });
  assert.deepEqual(StyReader.sectionOf('fill in ba'), { id: 'fillBA', kind: 'fill' });
  assert.deepEqual(StyReader.sectionOf('Break AA'), { id: 'breakAA', kind: 'break' });
  assert.deepEqual(StyReader.sectionOf('Break B'), { id: 'breakB', kind: 'break' });
  assert.deepEqual(StyReader.sectionOf('Break AA2'), { id: 'breakAA2', kind: 'break' });
  assert.deepEqual(StyReader.sectionOf('Break CC 3'), { id: 'breakCC3', kind: 'break' });
  assert.equal(StyReader.sectionOf('Break AA1'), null);
  assert.deepEqual(StyReader.sectionOf('Intro  C'), { id: 'introC', kind: 'intro' });
  assert.equal(StyReader.sectionOf('Sint'), 'init');
  assert.equal(StyReader.sectionOf('Triplet'), null);
  assert.equal(StyReader.sectionOf('Main E'), null);
});

test('CASM: sources mapped to parts, chord mute and note mute, rules', () => {
  const MINOR = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18];
  const MAJOR = Array.from({ length: 34 }, (_, k) => k).filter((k) => MINOR.indexOf(k) < 0);
  const s = StyReader.parse(styBytes({
    sections: [{ name: 'Main A', bars: 1, notes: [[0, 1, 36, 100, 48], [0, 2, 39, 100, 48], [0, 3, 60, 100, 48]] }],
    casm: [{ names: ['Main A'], tabs: [
      { source: 1, dest: 11, name: 'Maj Bass', chordTypes: MAJOR, ntt: 3, highKey: 7, lowLimit: 28, highLimit: 70, rtr: 2 },
      { source: 2, dest: 11, name: 'min Bass', chordTypes: MINOR, sourceChord: 14 },
      { source: 3, dest: 12, name: 'Guitar', roots: 0x0F0, ntr: 1, ntt: 2, sourceChord: 0, sourceRoot: 2 },
      { source: 4, dest: 7, name: 'Unused' },
    ] }],
  }));
  valid(s);
  const bass = s.sections.mainA.tracks.bass.patterns;
  assert.equal(bass.length, 2);
  assert.equal(bass[0].source, 'ch 1 Maj Bass');
  assert.ok(bass[0].when.chordTypes.indexOf('') >= 0 && bass[0].when.chordTypes.indexOf('7') >= 0);
  assert.ok(bass[0].when.chordTypes.indexOf('m') < 0 && bass[0].when.chordTypes.indexOf('dim7') < 0);
  assert.deepEqual(bass[1].when.chordTypes.sort(), ['dim', 'dim7', 'm', 'm11', 'm6', 'm69', 'm7', 'm7b5', 'm9', 'mM7', 'mM9', 'madd9'].sort());
  assert.deepEqual(bass[0].rule, { sourceRoot: 0, sourceChord: 'M7', ntr: 'rootTrans', ntt: 'bass', highKey: 7, lowLimit: 28, highLimit: 70, retrigger: 'pitchShiftToRoot' });
  assert.equal(bass[1].rule.sourceChord, 'm11');
  const gtr = s.sections.mainA.tracks.chord1.patterns[0];
  assert.equal(gtr.when.chordTypes, 'all');
  assert.equal(gtr.when.roots, 0x0F0);
  assert.deepEqual([gtr.rule.ntr, gtr.rule.ntt, gtr.rule.sourceRoot, gtr.rule.sourceChord], ['rootFixed', 'chord', 2, '']);
  assert.deepEqual(s.parts.map((p) => p.id), ['bass', 'chord1']);
  assert.deepEqual(s.warnings, []);
});

test('CASM a byte late, a long Ctab, unknown blocks', () => {
  const bytes = styBytes({
    sections: [{ name: 'Main A', bars: 1, notes: [[0, 11, 36, 100, 48]] }],
    gap: [0],
    casm: [{ names: ['Main A'], tabs: [{ source: 11, dest: 11, ntt: 3, extra: [1, 2, 3, 4] }] }],
  });
  const s = StyReader.parse(bytes);
  valid(s);
  assert.equal(s.sections.mainA.tracks.bass.patterns[0].rule.ntt, 'bass');
  assert.deepEqual(s.warnings, []);
});

test('time signature, tempo, setup voices, the last section rounded up to whole bars', () => {
  const s = StyReader.parse(styBytes({
    timeSig: [3, 4], ppq: 480,
    init: [[0, [0xBA, 0, 0]], [0, [0xBA, 32, 0]], [0, [0xCA, 33]], [0, [0xBA, 7, 100]], [0, meta(0x03, text('Waltz'))]],
    sections: [{ name: 'Main A', bars: 2, notes: [[0, 11, 36, 100, 100]] }, { name: 'Ending A', bars: 1, notes: [[0, 11, 36, 100, 3000]] }],
  }));
  valid(s);
  assert.equal(s.name, 'Waltz');
  assert.deepEqual(s.timeSig, [3, 4]);
  assert.equal(Style.barTicks(s.timeSig, s.ppq), 1440);
  assert.equal(s.sections.mainA.lengthTicks, 2880);
  // The ending's last note (3000 ticks) runs past its bar: the section is 3 bars, not 2.08.
  assert.equal(s.sections.endingA.lengthTicks, 4320);
  assert.equal(s.sections.endingA.bars, 3);
  assert.deepEqual(s.parts[0].voice, { msb: 0, lsb: 0, program: 33, volume: 100 });
});

test('odd meters: 11/8 and 7/16 bars', () => {
  assert.equal(Style.barTicks([11, 8], 96), 528);
  assert.equal(Style.barTicks([7, 16], 480), 840);
  const s = StyReader.parse(styBytes({ timeSig: [11, 8], sections: [{ name: 'Main A', bars: 2, notes: [[0, 10, 36, 100, 10]] }] }));
  assert.equal(s.sections.mainA.lengthTicks, 1056);
  assert.equal(s.sections.mainA.bars, 2);
});

test('files that are not styles', () => {
  assert.throws(() => StyleFiles.read(new Uint8Array(0)), /empty/);
  assert.throws(() => StyleFiles.read(Uint8Array.from(text('hello world'))), /Not a Yamaha/);
  assert.throws(() => StyReader.parse(Uint8Array.from(text('STYL00000000000'))), /starts with “STYL”/);
  assert.throws(() => StyleFiles.read(NOT_A_STYLE, 'Strong1.sty'), /Not a Yamaha/);
  const plain = styBytes({ sections: [] });
  assert.throws(() => StyReader.parse(plain), /No style sections/);
  assert.equal(StyleFiles.kind(Uint8Array.from(text('G8#BEGUIN'))), 'stl');
  assert.equal(StyleFiles.kind(plain), 'sty');
});

test('SFF2: Ctb2 rules (the middle note range), bass on, NTT table, Guitar NTR', () => {
  const s = StyReader.parse(styBytes({
    sff: 'SFF2', ppq: 1920,
    sections: [{ name: 'Main A', bars: 1, notes: [[0, 11, 36, 100, 480], [0, 12, 60, 100, 480], [0, 13, 64, 100, 480], [0, 10, 36, 100, 100]] }],
    casm: [{ names: ['Main A'], tabs: [
      { v2: true, source: 11, dest: 11, ntt: 0x81, highKey: 3, lowLimit: 28, highLimit: 54, rtr: 2 },   // melody + bass on
      { v2: true, source: 12, dest: 12, ntt: 2 },                                                       // chord
      { v2: true, source: 13, dest: 13, ntt: 7, ntr: 2 },                                               // harmonic minor, Guitar
      { v2: true, source: 10, dest: 10, ntr: 1, ntt: 0 },                                               // drums
    ] }],
  }));
  valid(s);
  assert.equal(s.format, 'SFF2');
  const r = (pid) => s.sections.mainA.tracks[pid].patterns[0].rule;
  assert.deepEqual(r('bass'), { sourceRoot: 0, sourceChord: 'M7', ntr: 'rootTrans', ntt: 'bass', highKey: 3, lowLimit: 28, highLimit: 54, retrigger: 'pitchShiftToRoot' });
  assert.equal(r('chord1').ntt, 'chord');
  assert.deepEqual([r('chord2').ntt, r('chord2').ntr], ['harmonicMinor', 'rootTrans']);
  assert.deepEqual([r('rhythm2').ntr, r('rhythm2').ntt], ['rootFixed', 'bypass']);
  assert.match(s.warnings.join(), /Guitar/);
});

// ---------- real files ----------
test('fixture Bebop: 4 mains, major and minor bass sources, voices from the source tracks', needs('sty/Bebop.sty'), () => {
  const s = fixture('Bebop.sty');
  valid(s);
  assert.equal(s.name, 'Bebop');
  assert.equal(Math.round(s.tempo), 140);
  assert.deepEqual(s.order, ['mainA', 'fillAA', 'introC', 'endingC', 'mainB', 'fillBB', 'fillBA', 'introA', 'endingA', 'mainC', 'fillCC', 'introB', 'endingB', 'mainD', 'fillDD']);
  assert.equal(s.parts.find((p) => p.id === 'bass').voice.program, 32);      // Acoustic Bass, from source channels 1-2
  const intro = s.sections.introC;
  assert.deepEqual(Object.keys(intro.tracks), ['rhythm2']);                    // a drums-only intro
  const main = s.sections.mainA.tracks;
  assert.equal(main.chord1.patterns.length, 2);                                 // Guitar + GuitRoot
  assert.deepEqual(s.warnings, []);
});

test('fixtures Sha-lala and Detroit (SFF2, ppq 1920)', needs('sty/Sha-lala.sty', 'sty/Detroit_ty.sty'), () => {
  const a = fixture('Sha-lala.sty'), d = fixture('Detroit_ty.sty');
  [a, d].forEach(valid);
  assert.deepEqual([a.format, a.ppq, Math.round(a.tempo)], ['SFF2', 1920, 125]);
  assert.deepEqual(a.order.filter((id) => /^main/.test(id)), ['mainA', 'mainB', 'mainC', 'mainD']);
  assert.equal(a.sections.mainA.tracks.bass.patterns[0].rule.ntt, 'bass');
  assert.deepEqual(a.warnings, []);
  // Detroit's channel 4 "Chord1" is one repeated high note (an effect): root fixed + bypass, as the file says.
  const fx = d.sections.mainA.tracks.chord1.patterns.find((p) => p.source === 'ch 4 Chord1');
  assert.deepEqual([fx.rule.ntr, fx.rule.ntt], ['rootFixed', 'bypass']);
});

test('fixture Disco and Zorba: all parts, rules, no warnings', needs('sty/Disco.sty', 'sty/Zorba.sty'), () => {
  const d = fixture('Disco.sty');
  valid(d);
  assert.deepEqual(d.parts.map((p) => p.id), ['rhythm2', 'bass', 'chord1', 'chord2', 'pad', 'phrase1', 'phrase2']);
  assert.equal(Object.keys(d.sections).length, 15);
  const z = fixture('Zorba.sty');
  valid(z);
  assert.equal(z.name, 'Zorba the Greek');
  assert.deepEqual(z.order, ['mainA', 'fillAA', 'introA', 'endingA', 'mainB', 'fillBB']);
  assert.ok(z.parts.some((p) => p.id === 'rhythm1'));
});

test('fixtures with odd layouts all read', needs('sty/Waltz.sty', 'sty/Y_xmas06.sty', 'sty/march2.sty', 'sty/foxtrot2.sty', 'sty/sw-balad.sty', 'sty/Backro_1.sty', 'sty/Imagine.sty'), () => {
  const cases = {
    'Waltz.sty': (s) => assert.deepEqual(s.timeSig, [3, 4]),
    'Y_xmas06.sty': (s) => assert.equal(s.ppq, 480),
    'march2.sty': (s) => assert.equal(s.parts.length, 8),                    // Ctabs longer than 27 bytes
    'foxtrot2.sty': (s) => assert.match(s.warnings.join(), /No CASM/),
    'sw-balad.sty': (s) => assert.ok(s.parts.length > 0),                     // 'Sint', no CASM
    'Backro_1.sty': (s) => assert.deepEqual(s.warnings, []),                  // track length 1 short, CASM 1 byte late
    'Imagine.sty': (s) => assert.match(s.warnings.join(), /No chord rules for Main B/),
  };
  Object.keys(cases).forEach((f) => {
    const s = fixture(f);
    assert.deepEqual(Style.validate(s), [], f);
    cases[f](s);
  });
});

// ---------- the whole collection (optional) ----------
const DIR = process.env.ARRANGER_STYLES;
test('every .sty in ARRANGER_STYLES reads or fails with a message', { skip: !DIR && 'set ARRANGER_STYLES to a folder of styles' }, () => {
  const files = [];
  (function walk(d) {
    fs.readdirSync(d).forEach((f) => {
      const p = path.join(d, f);
      if (fs.statSync(p).isDirectory()) walk(p);
      else if (/\.sty$/i.test(f)) files.push(p);
    });
  }(DIR));
  let read = 0;
  const failed = [];
  files.forEach((f) => {
    let s;
    try { s = StyleFiles.read(new Uint8Array(fs.readFileSync(f)), path.basename(f)); } catch (e) {
      assert.ok(e instanceof Error && e.message.length > 10, f);
      failed.push(path.basename(f));
      return;
    }
    assert.deepEqual(Style.validate(s), [], f);
    read++;
  });
  assert.ok(read > 0);
  // In the 873-file collection: 7 aren't MIDI files, 2 have a wrong track-name length, 1 has no sections.
  assert.ok(failed.length <= files.length * 0.02, `${failed.length} of ${files.length} failed: ${failed.join(', ')}`);
});
