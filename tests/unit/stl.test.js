// StlReader (Roland .stl): built files, and real ones from tests/fixtures/stl (github.com/rumenvasilev/roland-em-styles,
// MIT) and tests/fixtures/sth when they're there (not in git, so those tests are skipped elsewhere). The whole collection is read when ARRANGER_STYLES points at a folder of styles.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { lib, text, fixture as fixtureBytes, needs } from './helpers.js';
const StlReader = lib('stl-reader.js'), StyleFiles = lib('style-files.js'), Style = lib('style.js');
const StylePlayer = lib('player.js'), ChannelMap = lib('channel-map.js'), N = lib('chord-names.js');

const fixture = (f) => StyleFiles.read(fixtureBytes('stl/' + f), f);
const valid = (s) => assert.deepEqual(Style.validate(s), []);

// A Roland file byte by byte. lists: [{ ins, arr, slot, fam (0 maj, 1 min, 2 7th; or [..] sharing one list), events }]
// with events as 6-byte arrays [delta, type, part, d1, d2, d3]; delta is the wait after the event.
function stlBytes(o) {
  const head = new Array(0x3A + 8 * 192).fill(0);
  text((o.sig || 'G8') + (o.name || 'TEST').padEnd(16).slice(0, 16)).forEach((x, k) => { head[k] = x; });
  const tf = Math.round(500000 / (o.tempo || 120));
  head[0x14] = tf >> 8; head[0x15] = tf & 0xFF; head[0x16] = 0; head[0x17] = 120;
  head[0x18] = (o.timeSig || [4, 4])[0]; head[0x19] = Math.log2((o.timeSig || [4, 4])[1]);
  for (let k = 0x3A; k < head.length; k += 4) { head[k] = 0xCE; head[k + 1] = 0x66; head[k + 2] = 0xC1; head[k + 3] = 0xD9; }
  let body = [];
  (o.lists || []).forEach((l) => {
    const at = head.length + body.length;
    body = body.concat([].concat.apply([], l.events), [0, 0x8F, 0, 0, 0, 0]);
    [].concat(l.fam == null ? 0 : l.fam).forEach((fam) => {
      const p = 0x3A + l.ins * 192 + (l.arr || 0) * 96 + l.slot * 12 + fam * 4;
      head[p] = at & 0xFF; head[p + 1] = (at >> 8) & 0xFF; head[p + 2] = (at >> 16) & 0xFF; head[p + 3] = at >>> 24;
    });
  });
  return Uint8Array.from(head.concat(body));
}
const note = (delta, n, vel, dur, flags) => [delta, n, 0, vel, ((flags || 0) << 6) | (dur >> 8), dur & 0xFF];
const step = (delta) => [delta, 0x80, 0, 0, 0, 0];
const kick4 = [note(120, 36, 100, 1), note(120, 36, 100, 1), note(120, 36, 100, 1), note(120, 36, 100, 1)];

test('header, sections from slots, families as patterns', () => {
  const bytes = stlBytes({ name: 'Polka', tempo: 140, timeSig: [2, 4], lists: [
    { ins: 0, slot: 1, fam: [0, 1, 2], events: [note(120, 36, 100, 1), note(120, 38, 90, 1)] },            // Main A drums
    { ins: 1, slot: 1, fam: 0, events: [note(120, 36, 100, 100), note(120, 43, 100, 100)] },              // bass, major
    { ins: 1, slot: 1, fam: [1, 2], events: [note(120, 36, 100, 100), note(120, 43, 100, 100)] },         // minor + 7th share one
    { ins: 0, slot: 2, fam: 0, events: [note(240, 42, 80, 1)] },                                            // Main B
    { ins: 0, slot: 4, fam: 0, events: [note(240, 49, 80, 1)] },                                            // fill to original
    { ins: 0, slot: 7, fam: 0, events: [note(240, 57, 80, 1), step(240)] },                                 // ending, 2 bars
    { ins: 0, slot: 0, fam: 0, events: [note(240, 51, 80, 1)] },                                            // intro
  ] });
  const s = StlReader.parse(bytes, 'POLKA.STL');
  valid(s);
  assert.deepEqual([s.name, s.source, s.format, s.ppq, Math.round(s.tempo)], ['Polka', 'stl', 'G8', 120, 140]);
  assert.deepEqual(s.timeSig, [2, 4]);
  assert.deepEqual(s.order, ['introA', 'mainA', 'mainB', 'fillAA', 'endingA']);
  assert.deepEqual(s.parts.map((p) => [p.id, p.channel, p.role]), [['drums', 10, 'drums'], ['bass', 2, 'bass']]);
  assert.equal(s.sections.endingA.bars, 2);
  const bass = s.sections.mainA.tracks.bass.patterns;
  assert.equal(bass.length, 2);
  assert.deepEqual([bass[0].rule.sourceChord, bass[1].rule.sourceChord], ['', 'm']);
  assert.ok(bass[0].when.chordTypes.indexOf('M7') >= 0 && bass[0].when.chordTypes.indexOf('m') < 0);
  assert.ok(bass[1].when.chordTypes.indexOf('m7') >= 0 && bass[1].when.chordTypes.indexOf('9') >= 0);
  assert.equal(s.sections.mainA.tracks.drums.patterns[0].when.chordTypes, 'all');
  assert.equal(s.sections.mainA.tracks.drums.patterns[0].rule.ntr, 'rootFixed');
  assert.deepEqual(s.warnings, []);
});

test('Advanced sections become C / D only when they differ from Basic', () => {
  const s = StlReader.parse(stlBytes({ lists: [
    { ins: 0, slot: 1, arr: 0, events: kick4 }, { ins: 0, slot: 1, arr: 1, events: kick4.concat([]).map((e, k) => (k === 1 ? note(120, 38, 100, 1) : e)) },
    { ins: 0, slot: 2, arr: 0, events: kick4 }, { ins: 0, slot: 2, arr: 1, events: kick4 },               // the same: no Main D
    { ins: 0, slot: 4, arr: 0, events: [note(240, 49, 80, 1), step(240)] }, { ins: 0, slot: 4, arr: 1, events: [note(240, 49, 80, 1), step(240)] },
    { ins: 0, slot: 5, arr: 1, events: [note(240, 49, 80, 1), step(240)] },                                // only an Advanced fill to variation
  ] }));
  valid(s);
  // The Advanced-only fill to variation plays as Main B's fill (Fill In BB), as any slot that only Advanced has.
  assert.deepEqual(s.order, ['mainA', 'mainC', 'mainB', 'fillAA', 'fillCC', 'fillBB']);
});

test('events: program, controllers, pitch bend, steps, ties, cut lists', () => {
  const s = StlReader.parse(stlBytes({ lists: [
    { ins: 0, slot: 1, events: kick4 },
    { ins: 2, slot: 1, events: [
      [0, 0xE5, 0, 2, 25, 0], [0, 0xE6, 0, 255, 7, 100], [0, 0xE6, 0, 255, 10, 40],
      note(0, 60, 90, 255), [0, 0xEA, 0, 72, 24, 38],
      step(255), [0, 60, 0, 0xC0, 0, 255],                   // velocity 0xC0: C4 carried on, not struck again
      note(10, 64, 80, 30, 1),                               // flag 0x40: an ordinary note
      [0, 0xEB, 0, 128, 0, 64],
      [100, 0x33, 0x86, 1, 2, 3], note(0, 67, 80, 30),       // a part byte of 0x86: the list has run into other data
    ] },
  ] }));
  valid(s);
  const ev = s.sections.mainA.tracks.acc1.patterns[0].events;
  assert.deepEqual(ev.filter((e) => e.type !== 'note'), [
    { tick: 0, type: 'program', program: 25 }, { tick: 0, type: 'cc', cc: 7, value: 100 }, { tick: 0, type: 'cc', cc: 10, value: 40 },
    { tick: 265, type: 'pitchBend', value: 8192 }]);   // after E4's 10-tick wait
  // C4 at 0 for 255 ticks, continued at 255 for 255 more (510, cut at the 1-bar section end, 480); E4 at 255.
  assert.deepEqual(ev.filter((e) => e.type === 'note').map((e) => [e.tick, e.note, e.duration]), [[0, 60, 480], [255, 64, 30]]);
  assert.deepEqual(s.parts.find((p) => p.id === 'acc1').voice, { program: 25, volume: 100, pan: 40 });
  assert.match(s.warnings.join(), /run into other data/);
});

test('not Roland, cut short, no mains', () => {
  assert.throws(() => StlReader.parse(Uint8Array.from(text('MThd....'))), /Not a Roland/);
  assert.throws(() => StlReader.parse(Uint8Array.from(text('G8short'))), /cut short/);
  assert.throws(() => StlReader.parse(stlBytes({ lists: [{ ins: 0, slot: 0, events: kick4 }] })), /No playable sections/);
  assert.equal(StyleFiles.kind(stlBytes({})), 'stl');
});

// ---------- real files ----------
test('fixtures: meters, signatures, sizes, sections', needs('stl/PIRAMIDI.STL', 'stl/KARADENZ.STL', 'stl/ZIMBEKI_.STL', 'stl/RACHEN2_.STL', 'stl/__S_WAL_.STL', 'stl/MUS_____.STL', 'stl/RODOPSKO.STL', 'stl/S_KUCHEK.STL'), () => {
  const cases = {
    'PIRAMIDI.STL': (s) => { assert.equal(s.format, 'EV'); assert.deepEqual(s.timeSig, [9, 8]); assert.equal(s.sections.mainA.lengthTicks, 540); },
    'KARADENZ.STL': (s) => { assert.equal(s.format, 'G8'); assert.deepEqual(s.timeSig, [7, 8]); assert.deepEqual(s.order, ['introA', 'mainA', 'mainB', 'fillAA', 'fillBB', 'endingA']); },
    'ZIMBEKI_.STL': (s) => { assert.deepEqual(s.timeSig, [9, 8]); assert.match(s.warnings.join(), /run into other data/); },
    'RACHEN2_.STL': (s) => assert.deepEqual(s.timeSig, [7, 16]),
    '__S_WAL_.STL': (s) => assert.deepEqual(s.timeSig, [3, 4]),
    // Advanced intro and mains differ from Basic; its ending is a copy, so there's no Ending B.
    'MUS_____.STL': (s) => assert.deepEqual(s.order, ['introA', 'introB', 'mainA', 'mainC', 'mainB', 'mainD', 'fillAA', 'fillCC', 'fillBB', 'fillDD', 'endingA']),
    'RODOPSKO.STL': (s) => assert.deepEqual(s.order, ['mainA', 'mainC', 'mainB']),
    'S_KUCHEK.STL': (s) => assert.ok(s.parts.length >= 6),                       // 74 KB: offsets past 64 KB
  };
  Object.keys(cases).forEach((f) => {
    const s = fixture(f);
    assert.deepEqual(Style.validate(s), [], f);
    cases[f](s);
  });
});

test('fixture: minor patterns are minor, 7th patterns have the 7th', needs('stl/S_KUCHEK.STL'), () => {
  const s = fixture('S_KUCHEK.STL');
  const pcs = (fam) => {
    const count = {};
    s.order.forEach((id) => Object.keys(s.sections[id].tracks).filter((p) => p !== 'drums').forEach((pid) => {
      s.sections[id].tracks[pid].patterns.filter((p) => p.source.endsWith(' ' + fam)).forEach((p) => p.events.forEach((e) => {
        if (e.type === 'note') count[e.note % 12] = (count[e.note % 12] || 0) + 1;
      }));
    }));
    return count;
  };
  const min = pcs('min'), maj = pcs('maj');
  assert.ok((min[3] || 0) > (min[4] || 0) * 5, 'Eb over E in minor');
  assert.ok((maj[4] || 0) > (maj[3] || 0) * 5, 'E over Eb in major');
});

test('fixture: a Roland style plays through the player with no hanging notes', needs('stl/KARADENZ.STL'), () => {
  const style = fixture('KARADENZ.STL');                                       // 7/8, with an intro and an ending
  let now = 0;
  const timers = [], sent = [];
  const player = new StylePlayer({
    clock: () => now,
    timer: { every: (fn) => { timers.push(fn); return fn; }, cancel: (fn) => { const k = timers.indexOf(fn); if (k >= 0) timers.splice(k, 1); } },
    send: (d) => sent.push(d.slice()),
  });
  player.load(style, new ChannelMap());
  player.setChord(N.parseChord('Am'));
  player.press('intro', 'A');
  player.start();
  const run = (ms) => { for (let t = 0; t < ms; t += 25) { now += 25; timers.slice().forEach((fn) => fn()); } };
  run(8000); player.setChord(N.parseChord('E7')); player.press('main', 'B'); run(8000);
  player.press('ending', 'A'); run(20000);
  assert.equal(player.playing, false);
  const open = {};
  sent.forEach((d) => {
    const k = (d[0] & 15) + ':' + d[1];
    if ((d[0] & 0xF0) === 0x90 && d[2] > 0) open[k] = (open[k] || 0) + 1;
    if ((d[0] & 0xF0) === 0x80) open[k] = Math.max(0, (open[k] || 0) - 1);   // the player's second offs end nothing
  });
  assert.deepEqual(Object.keys(open).filter((k) => open[k] > 0), []);
  assert.ok(sent.filter((d) => (d[0] & 0xF0) === 0x90).length > 50);
  // Minor and 7th chords pick their own patterns: the bass plays E on E7, A on Am.
  assert.ok(sent.some((d) => d[0] === 0x91 && d[1] % 12 === 4));
});

// ---------- Roland STH ----------
const sth = (f) => StyleFiles.read(fixtureBytes('sth/' + f), f);

test('STH: recognised by content and read with the same reader', needs('sth/HORA_1.STH'), () => {
  const s = sth('HORA_1.STH');
  valid(s);
  assert.deepEqual([s.name, s.source, s.format, s.ppq, Math.round(s.tempo)], ['HORA 1', 'stl', 'STH', 120, 90]);
  // Its "fills" are 4-bar copies of the mains: not used as fills.
  assert.deepEqual(s.order, ['introA', 'introB', 'mainA', 'mainC', 'mainB', 'mainD', 'endingA', 'endingB']);
  assert.match(s.warnings.join(), /Fill In AA is 4 bars long: not used as a fill/);
  assert.ok(StlReader.isSth(fixtureBytes('sth/HORA_1.STH')));
  assert.equal(StlReader.isSth(stlBytes({})), false);
  // Instruments in the STL order: drums low-mid, bass low.
  const median = (pid) => {
    const n = [];
    s.order.forEach((id) => { const t = s.sections[id].tracks[pid]; if (t) t.patterns.forEach((p) => p.events.forEach((e) => { if (e.type === 'note') n.push(e.note); })); });
    n.sort((x, y) => x - y);
    return n[n.length >> 1];
  };
  assert.ok(median('bass') < 48, 'bass median ' + median('bass'));
  assert.ok(median('acc1') > 52, 'acc1 median ' + median('acc1'));
});

test('tracks of different lengths loop within their section; empty sections are dropped', () => {
  const s = StlReader.parse(stlBytes({ lists: [
    { ins: 0, slot: 1, fam: [0, 1, 2], events: kick4 },                                                    // drums: 1 bar
    { ins: 1, slot: 1, fam: [0, 1], events: [note(240, 36, 100, 200), note(240, 43, 100, 200), note(240, 36, 100, 200), note(240, 43, 100, 200)] },  // bass: 2 bars
    { ins: 1, slot: 1, fam: 2, events: [note(240, 36, 100, 200), note(240, 40, 100, 200), note(240, 43, 100, 200), note(240, 46, 100, 200), note(240, 48, 100, 200), note(240, 46, 100, 200)] },  // 7th: 3 bars
    { ins: 0, slot: 2, events: [step(240), step(240)] },                                                   // Main B: no notes
    { ins: 2, slot: 1, events: [step(240), step(240), step(240), step(240), step(240), step(240), step(240), step(240)] },  // a 4-bar empty list: ignored
    { ins: 0, slot: 4, events: [note(240, 49, 80, 1), step(240), step(240), step(240), step(240), step(240), step(240), step(240)] },  // a 4-bar "fill"
  ] }));
  valid(s);
  assert.deepEqual(s.order, ['mainA']);
  assert.equal(s.sections.mainA.bars, 2);                                    // the longest major list with notes: the bass
  assert.equal(s.sections.mainA.tracks.acc1, undefined);
  assert.equal(s.sections.mainA.tracks.drums.patterns[0].loopTicks, 480);    // 1 bar, played twice
  assert.equal(s.sections.mainA.tracks.bass.patterns[0].loopTicks, undefined);
  assert.equal(s.sections.mainA.tracks.bass.patterns[1].events.length, 4);   // the 3-bar 7th list is cut at 2 bars
  assert.match(s.warnings.join(), /Fill In AA is 4 bars long/);
  // The player plays the 1-bar drums in both bars.
  let now = 0;
  const timers = [], sent = [];
  const p = new StylePlayer({ clock: () => now, timer: { every: (fn) => { timers.push(fn); return fn; }, cancel: () => {} }, send: (d, t) => sent.push([t, d.slice()]) });
  p.load(s, new ChannelMap());
  p.start();
  for (let t = 0; t < 2100; t += 25) { now += 25; timers.forEach((fn) => fn()); }
  const kicks = sent.filter(([, d]) => d[0] === 0x99 && d[1] === 36 && d[2] > 0).map(([t]) => Math.round(t));
  assert.deepEqual(kicks.slice(0, 8), [30, 530, 1030, 1530, 2030, 2530, 3030, 3530].slice(0, kicks.length >= 8 ? 8 : kicks.length));
  assert.ok(kicks.length >= 4);
});

test('STH: 7/8, and a style with only an Advanced main plays it as Main A', needs('sth/GEAMPAR1.STH', 'sth/ARDEAL_1.STH'), () => {
  const g = sth('GEAMPAR1.STH');
  valid(g);
  assert.deepEqual(g.timeSig, [7, 8]);
  assert.equal(g.sections.mainA.lengthTicks % 420, 0);                      // whole 7/8 bars of 420 ticks
  const a = sth('ARDEAL_1.STH');
  valid(a);
  assert.deepEqual(a.order, ['mainA']);
  assert.deepEqual(a.parts.map((p) => p.id), ['drums', 'bass', 'acc1', 'acc2', 'acc3', 'acc4']);   // Acc 6's list has no notes
});

const DIR = process.env.ARRANGER_STYLES;
test('every .stl / .sth in ARRANGER_STYLES reads and validates', { skip: !DIR && 'set ARRANGER_STYLES to a folder of styles' }, () => {
  const files = [];
  (function walk(d) {
    fs.readdirSync(d).forEach((f) => {
      const p = path.join(d, f);
      if (fs.statSync(p).isDirectory()) walk(p);
      else if (/\.(stl|sth)$/i.test(f)) files.push(p);
    });
  }(DIR));
  files.forEach((f) => {
    const s = StyleFiles.read(new Uint8Array(fs.readFileSync(f)), path.basename(f));
    assert.deepEqual(Style.validate(s), [], f);
  });
  assert.ok(files.length > 0);
});
