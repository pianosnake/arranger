// Meter, Transposer, SectionFlow, ChannelMap and StylePlayer.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { lib, ChordNames as N, fixture, needs } from './helpers.js';
const Meter = lib('meter.js'), T = lib('transposer.js'), SectionFlow = lib('section-flow.js');
const ChannelMap = lib('channel-map.js'), StylePlayer = lib('player.js'), StyleFiles = lib('style-files.js');

const C = (name) => N.parseChord(name);
const nn = (n) => N.noteName(n);

// ---------- Meter ----------
test('meter: bar and pulse lengths in any time signature', () => {
  const cases = [[4, 4, 96, 384, 96], [3, 4, 120, 360, 120], [6, 8, 480, 1440, 240], [10, 8, 96, 480, 48],
    [11, 8, 96, 528, 48], [7, 16, 480, 840, 120], [18, 4, 96, 1728, 96]];
  cases.forEach(([n, d, ppq, bar, pulse]) => {
    const m = new Meter(n, d, ppq);
    assert.equal(m.barTicks, bar, `${n}/${d}`);
    assert.equal(m.pulseTicks, pulse, `${n}/${d}`);
  });
});

test('meter: default and custom groupings, positions', () => {
  assert.deepEqual(Meter.defaultGroups(4, 4), [1, 1, 1, 1]);
  assert.deepEqual(Meter.defaultGroups(6, 8), [3, 3]);
  assert.deepEqual(Meter.defaultGroups(12, 8), [3, 3, 3, 3]);
  assert.deepEqual(Meter.defaultGroups(5, 8), [3, 2]);
  assert.deepEqual(Meter.defaultGroups(7, 8), [3, 2, 2]);
  assert.deepEqual(Meter.defaultGroups(10, 8), [3, 3, 2, 2]);
  assert.deepEqual(Meter.defaultGroups(11, 8), [3, 3, 3, 2]);
  assert.deepEqual(Meter.defaultGroups(7, 16), [3, 2, 2]);
  const m = new Meter(11, 8, 96);
  assert.deepEqual(m.position(0), { bar: 0, pulse: 0, group: 0, first: true });
  assert.deepEqual(m.position(48 * 3), { bar: 0, pulse: 3, group: 1, first: true });
  assert.deepEqual(m.position(48 * 10 + 5), { bar: 0, pulse: 10, group: 3, first: false });
  assert.deepEqual(m.position(528 + 48), { bar: 1, pulse: 1, group: 0, first: false });
  const balkan = new Meter(7, 8, 96, [2, 2, 3]);
  assert.deepEqual(balkan.groups, [2, 2, 3]);
  assert.equal(balkan.position(48 * 4).first, true);
  assert.deepEqual(new Meter(7, 8, 96, [2, 2]).groups, [3, 2, 2]);      // groups that don't add up: the default
});

// ---------- Transposer ----------
const rule = (o) => Object.assign({ sourceRoot: 0, sourceChord: 'M7', ntr: 'rootTrans', ntt: 'chord', highKey: 11, lowLimit: 0, highLimit: 127 }, o);
// A CM7 arpeggio C E G B played over a chord, as note names.
const arp = (r, chord, notes) => (notes || [48, 52, 55, 59]).map((n) => nn(T.note(n, r, C(chord))));

test('transposer: drums and no chord change nothing', () => {
  const drums = rule({ ntr: 'rootFixed', ntt: 'bypass' });
  assert.ok(T.rhythmOnly(drums));
  assert.equal(T.note(36, drums, C('F#m7')), 36);
  assert.equal(T.note(50, rule(), null), 50);
});

test('transposer: chord NTT keeps each note\'s role', () => {
  assert.deepEqual(arp(rule(), 'C'), ['C3', 'E3', 'G3', 'C4']);             // no 7th: the 7th becomes the root above
  assert.deepEqual(arp(rule(), 'F'), ['F3', 'A3', 'C4', 'F4']);
  assert.deepEqual(arp(rule(), 'Am'), ['A3', 'C4', 'E4', 'A4']);
  assert.deepEqual(arp(rule(), 'G7'), ['G3', 'B3', 'D4', 'F4']);
  assert.deepEqual(arp(rule(), 'Dm7'), ['D3', 'F3', 'A3', 'C4']);
  assert.deepEqual(arp(rule(), 'C6'), ['C3', 'E3', 'G3', 'A3']);            // the 7th becomes the 6th
  assert.deepEqual(arp(rule(), 'Bdim7'), ['B3', 'D4', 'F4', 'Ab4']);         // high key B: nothing drops an octave
  assert.deepEqual(arp(rule(), 'Csus4'), ['C3', 'F3', 'G3', 'C4']);
  assert.deepEqual(arp(rule(), 'Caug'), ['C3', 'E3', 'Ab3', 'C4']);
});

test('transposer: high key drops the pattern an octave for higher roots', () => {
  const r = rule({ highKey: 5 });                                           // up to F, then down
  assert.equal(nn(T.note(48, r, C('F'))), 'F3');
  assert.equal(nn(T.note(48, r, C('F#'))), 'F#2');
  assert.equal(nn(T.note(48, r, C('B'))), 'B2');
  assert.equal(T.rootDelta(r, C('G')), -5);
});

test('transposer: root fixed keeps the register', () => {
  const r = rule({ ntr: 'rootFixed' });
  assert.deepEqual(arp(r, 'G7'), ['G2', 'B2', 'D3', 'F3']);                 // each note to the nearest note of its role
  assert.deepEqual(arp(r, 'Am'), ['A2', 'C3', 'E3', 'A3']);
});

test('transposer: bypass shifts by the root only, bass NTT plays the slash bass', () => {
  assert.deepEqual(arp(rule({ ntt: 'bypass' }), 'Dm'), ['D3', 'F#3', 'A3', 'C#4']);
  const bass = rule({ ntt: 'bass' });
  assert.equal(nn(T.note(36, bass, C('C/E'))), 'E2');
  assert.equal(nn(T.note(43, bass, C('C/E'))), 'G2');                      // the 5th stays the 5th
  assert.equal(nn(T.note(36, bass, C('Am7/G'))), 'G2');
  assert.equal(nn(T.note(36, rule(), C('C/E'))), 'C2');                    // chord NTT ignores the bass
});

test('transposer: melody keeps scale degrees', () => {
  const r = rule({ ntt: 'melody' });
  const scale = [48, 50, 52, 53, 55, 57, 59];                                // C major from C3
  assert.deepEqual(arp(r, 'Am', scale), ['A3', 'B3', 'C4', 'D4', 'E4', 'F#4', 'G4']);   // A dorian
  assert.deepEqual(arp(r, 'G7', scale), ['G3', 'A3', 'B3', 'C4', 'D4', 'E4', 'F4']);    // G mixolydian
  assert.deepEqual(arp(rule({ ntt: 'harmonicMinor' }), 'Am', scale), ['A3', 'B3', 'C4', 'D4', 'E4', 'F4', 'Ab4']);
  assert.deepEqual(arp(rule({ ntt: 'melodicMinor' }), 'Am', scale), ['A3', 'B3', 'C4', 'D4', 'E4', 'F#4', 'Ab4']);
  assert.equal(nn(T.note(49, r, C('F'))), 'F#3');                           // a chromatic note stays a half step above its degree
});

test('transposer: limits fold by octaves', () => {
  const r = rule({ lowLimit: 40, highLimit: 60 });
  assert.equal(T.note(59, r, C('G7')), 53);                                 // F4 (65) folds to F3
  assert.equal(T.fold(30, 40, 60), 42);
  assert.equal(T.fold(70, 65, 68), 70);                                    // a range under an octave: left alone
});

test('transposer: which patterns play for a chord', () => {
  const minor = { roots: 0xFFF, chordTypes: ['m', 'm7'] };
  assert.equal(T.plays(minor, C('Am')), true);
  assert.equal(T.plays(minor, C('A7')), false);
  assert.equal(T.plays({ roots: 1 << 9, chordTypes: 'all' }, C('A')), true);
  assert.equal(T.plays({ roots: 1 << 9, chordTypes: 'all' }, C('Bb')), false);
});

// ---------- SectionFlow ----------
const FULL = ['introA', 'introB', 'mainA', 'mainB', 'mainC', 'mainD', 'fillAA', 'fillBB', 'fillCC', 'fillDD', 'breakAA', 'endingA', 'endingB'];

test('flow: start with an intro, then the main; a main loops', () => {
  const f = new SectionFlow(FULL);
  f.press('main', 'B');
  assert.equal(f.intro, 'introA');                  // the first intro is selected from the start
  f.press('intro', 'B');
  assert.equal(f.intro, 'introB');
  f.press('intro', 'B');                            // again: no intro
  assert.equal(f.intro, null);
  f.press('intro', 'A');
  assert.equal(f.start(), 'introA');
  assert.equal(f.atBar(false), null);
  assert.equal(f.atBar(true), 'mainB');
  assert.equal(f.atBar(true), null);
  assert.equal(f.current, 'mainB');
});

test('flow: START plays the selected intro each time; STOP plays the selected ending', () => {
  const f = new SectionFlow(FULL);
  assert.equal(f.ending, 'endingA');
  f.press('intro', 'B'); f.press('ending', 'B');
  assert.equal(f.start(), 'introB');
  f.atBar(true);                                    // mainA
  assert.equal(f.requestStop(), false);
  assert.equal(f.pending, 'endingB');
  assert.equal(f.requestStop(), true);              // STOP again during the ending: at once
  f.stop();
  assert.equal(f.start(), 'introB');                // still selected for the next start
  f.atBar(true);
  f.press('ending', 'A');                           // an ending pressed while playing becomes the selection
  assert.equal(f.ending, 'endingA');
  f.stop();
  f.press('ending', 'A');                           // the selected one again: STOP stops at once
  assert.equal(f.ending, null);
  f.start();
  assert.equal(f.requestStop(), true);
});

test('flow: main changes with and without auto-fill', () => {
  const f = new SectionFlow(FULL);
  f.press('intro', 'A');                            // no intro
  f.start();
  f.press('main', 'C');
  assert.equal(f.pending, 'fillCC');
  assert.equal(f.atBar(false), 'fillCC');
  assert.equal(f.atBar(true), 'mainC');
  f.autoFill = false;
  f.press('main', 'D');
  assert.equal(f.atBar(false), 'mainD');
});

test('flow: fill, break and ending; the last press before the bar line wins', () => {
  const f = new SectionFlow(FULL);
  f.intro = null;
  f.start();
  f.press('fill');
  f.press('break');
  assert.equal(f.atBar(false), 'breakAA');
  assert.equal(f.atBar(true), 'mainA');
  f.press('ending', 'B');
  assert.equal(f.atBar(false), 'endingB');
  assert.equal(f.atBar(false), null);
  assert.equal(f.atBar(true), 'stop');
  assert.equal(f.playing, false);
});

test('flow: extra numbered breaks play in turn, per main', () => {
  const f = new SectionFlow(['mainA', 'mainB', 'fillAA', 'breakAA', 'breakAA2', 'breakAA3', 'breakBB', 'breakBB2']);
  assert.deepEqual(f.breaksFor('A'), ['breakAA', 'breakAA2', 'breakAA3']);
  f.start();
  const play = () => { f.press('break'); const id = f.atBar(false); f.atBar(true); return id; };
  assert.deepEqual([play(), play(), play(), play()], ['breakAA', 'breakAA2', 'breakAA3', 'breakAA']);
  f.press('break'); f.press('break');               // pressed twice before the bar line: one variant
  assert.equal(f.atBar(false), 'breakAA2'); f.atBar(true);
  f.press('main', 'B'); f.atBar(false); f.atBar(true);
  assert.deepEqual([play(), play(), play()], ['breakBB', 'breakBB2', 'breakBB']);
});

test('flow: a main pressed during a fill changes where it goes', () => {
  const f = new SectionFlow(FULL);
  f.intro = null;
  f.start();
  f.press('main', 'B');
  f.atBar(false);                                   // fillBB playing
  f.press('main', 'D');
  assert.equal(f.atBar(true), 'mainD');
});

test('flow: older two-main styles use Fill In AB / BA; missing sections fall back', () => {
  const f = new SectionFlow(['mainA', 'mainB', 'fillAA', 'fillBB', 'fillAB', 'fillBA', 'introA', 'endingA']);
  f.intro = null;
  f.start();
  f.press('main', 'B');
  assert.equal(f.pending, 'fillAB');
  f.atBar(false); f.atBar(true);
  f.press('main', 'A');
  assert.equal(f.pending, 'fillBA');
  f.press('main', 'D');                              // no Main D: Main B, the nearest
  assert.equal(f.main, 'B');
  f.press('ending', 'C');                            // no Ending C: Ending A
  assert.equal(f.pending, 'endingA');
  const bare = new SectionFlow(['mainA']);
  bare.press('intro', 'A');
  assert.equal(bare.intro, null);
  assert.equal(bare.start(), 'mainA');
  bare.press('fill');
  assert.equal(bare.pending, null);
});

test('flow: newer four-main Yamaha styles play Fill In BA as the BREAK', () => {
  const ids = ['mainA', 'mainB', 'mainC', 'mainD', 'fillAA', 'fillBB', 'fillCC', 'fillDD', 'fillBA', 'introA', 'endingA'];
  assert.equal(SectionFlow.breakAlias(ids), 'fillBA');
  const f = new SectionFlow(ids);
  f.intro = null;
  f.start();
  f.press('break');
  assert.equal(f.pending, 'fillBA');
  assert.equal(f.roleOf('fillBA'), 'break');
  assert.equal(f.atBar(false), 'fillBA');
  assert.equal(f.currentKind, 'break');
  f.press('main', 'B');                              // during the break: only where it goes next
  assert.equal(f.atBar(true), 'mainB');
  f.press('main', 'A');                              // B to A: the fill into A, not the break
  assert.equal(f.pending, 'fillAA');
  // Older two-main styles (with Fill In AB) and styles with a real break are unchanged.
  assert.equal(SectionFlow.breakAlias(['mainA', 'mainB', 'fillAA', 'fillBB', 'fillAB', 'fillBA']), null);
  assert.equal(SectionFlow.breakAlias(['mainA', 'mainB', 'fillAA', 'fillBA', 'breakAA']), null);
  const old = new SectionFlow(['mainA', 'mainB', 'fillAA', 'fillBB', 'fillAB', 'fillBA']);
  old.start(); old.press('break');
  assert.equal(old.pending, null);
});

// ---------- ChannelMap ----------
test('channel map: Yamaha Mega Voices (bank MSB 8) go to GM guitars and basses, not pianos and organs', () => {
  const m = new ChannelMap();
  const gm = ChannelMap.gmProgram;
  assert.deepEqual([0, 1, 2, 3, 5, 12].map((p) => gm(8, p, 'chord')), [24, 25, 26, 27, 29, 27]);
  assert.deepEqual([16, 17, 18, 19, 25].map((p) => gm(8, p, 'bass')), [33, 33, 34, 35, 33]);
  assert.equal(gm(8, 1, 'bass'), 33);                                      // a bass part on a guitar number: a bass
  assert.equal(gm(8, 48, 'pad'), 48);                                      // 32 and up: as GM
  assert.equal(gm(0, 1, 'chord'), 1);                                      // other banks: unchanged
  assert.equal(gm(104, 17, 'chord'), 17);
  const chord2 = { id: 'chord2', role: 'chord', voice: { msb: 8, lsb: 0, program: 1 } };   // Perle Polka's chord 2
  assert.deepEqual(m.voiceMessages(chord2), [[0xB3, 0, 0], [0xB3, 32, 0], [0xC3, 25]]);
  const bass = { id: 'bass', role: 'bass', voice: { msb: 8, lsb: 0, program: 17 } };
  assert.deepEqual(m.voiceMessages(bass).find((d) => d[0] === 0xC1), [0xC1, 33]);
  // A pattern's bank select (not sent) then program change: mapped with that bank.
  const phrase = { id: 'phrase1', role: 'phrase', voice: { msb: 0, program: 56 } };
  assert.equal(m.filter(phrase, { type: 'cc', cc: 0, value: 8 }), null);
  assert.equal(m.filter(phrase, { type: 'program', program: 2 }).program, 26);
  assert.equal(m.filter(chord2, { type: 'program', program: 3 }).program, 27);   // the voice's bank when none came
});

test('channel map: a channel\'s sound override replaces every part\'s sound there, and the style\'s program changes', () => {
  const m = new ChannelMap(null, { 3: 40, 10: 25, 5: 300, x: 1 });          // bad entries dropped
  assert.deepEqual(m.soundsJSON(), { 3: 40, 10: 25 });
  const chord1 = { id: 'chord1', role: 'chord', voice: { program: 4, volume: 90 } };
  const acc1 = { id: 'acc1', role: 'chord', voice: { program: 11 } };      // also on channel 3
  const kit = { id: 'rhythm2', role: 'drums', voice: { program: 0 } };
  assert.deepEqual(m.voiceMessages(chord1), [[0xB2, 0, 0], [0xB2, 32, 0], [0xC2, 40], [0xB2, 7, 90]]);
  assert.deepEqual(m.voiceMessages(acc1), [[0xB2, 0, 0], [0xB2, 32, 0], [0xC2, 40]]);
  assert.deepEqual(m.voiceMessages(kit), [[0xC9, 25]]);                     // channel 10: a kit
  assert.equal(m.filter(chord1, { type: 'program', program: 7 }), null);   // the style's own change: dropped
  m.set('chord1', { program: false });
  assert.deepEqual(m.voiceMessages(chord1), [[0xB2, 0, 0], [0xB2, 32, 0], [0xC2, 40]]);   // the override still goes out
  m.setSound(3, null);
  assert.deepEqual(m.voiceMessages(chord1), []);
  assert.deepEqual(m.filter(acc1, { type: 'program', program: 7 }), { type: 'program', program: 7 });
  m.set('acc1', { mute: true });
  m.setSound(3, 12);
  assert.deepEqual(m.voiceMessages(acc1), []);                              // muted: nothing on its channel
  assert.equal(m.isDrumChannel(10), true);
});

test('channel map: effects off drops the style\'s reverb and chorus, from the voice and the patterns', () => {
  const m = new ChannelMap();
  const kit = { id: 'drums', role: 'drums', voice: { program: 0, volume: 100, pan: 64, reverb: 100, chorus: 10 } };
  assert.deepEqual(m.voiceMessages(kit), [[0xC9, 0], [0xB9, 7, 100], [0xB9, 10, 64], [0xB9, 91, 100], [0xB9, 93, 10]]);   // on by default
  m.effects = false;
  assert.deepEqual(m.voiceMessages(kit), [[0xC9, 0], [0xB9, 7, 100], [0xB9, 10, 64]]);
  assert.equal(m.filter(kit, { type: 'cc', cc: 91, value: 80 }), null);
  assert.equal(m.filter(kit, { type: 'cc', cc: 93, value: 20 }), null);
  assert.deepEqual(m.filter(kit, { type: 'cc', cc: 10, value: 40 }), { type: 'cc', cc: 10, value: 40 });
});

test('channel map: GM defaults, changes, voices', () => {
  const m = new ChannelMap();
  assert.deepEqual(['rhythm1', 'rhythm2', 'bass', 'chord1', 'chord2', 'pad', 'phrase1', 'phrase2'].map((id) => m.channel(id)), [10, 10, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(['drums', 'acc1', 'acc6'].map((id) => m.channel(id)), [10, 3, 8]);
  const bass = { id: 'bass', role: 'bass', voice: { msb: 0, lsb: 112, program: 33, volume: 100, pan: 64 } };
  assert.deepEqual(m.voiceMessages(bass), [[0xB1, 0, 0], [0xB1, 32, 0], [0xC1, 33], [0xB1, 7, 100], [0xB1, 10, 64]]);
  const kit = { id: 'rhythm2', role: 'drums', voice: { msb: 127, lsb: 0, program: 124 } };
  assert.deepEqual(m.voiceMessages(kit), [[0xC9, 0]]);                       // not a GM kit: the standard kit
  assert.deepEqual(m.voiceMessages({ id: 'rhythm2', role: 'drums', voice: { program: 25 } }), [[0xC9, 25]]);
  m.set('rhythm2', { program: false });
  assert.deepEqual(m.voiceMessages(kit), []);
  assert.equal(m.filter(kit, { type: 'program', program: 3 }), null);
  assert.deepEqual(m.filter(bass, { type: 'cc', cc: 0, value: 8 }), null);
  assert.deepEqual(m.filter(bass, { type: 'cc', cc: 11, value: 90 }), { type: 'cc', cc: 11, value: 90 });
  m.set('pad', { mute: true });
  assert.equal(m.channel('pad'), 0);
  m.set('bass', { channel: 12 });
  const again = new ChannelMap(m.toJSON());
  assert.equal(again.channel('bass'), 12);
  assert.equal(again.get('rhythm2').program, false);
});

// ---------- StylePlayer ----------
// A player on a fake clock. advance(ms) moves time in timer-interval steps; sent: [time, bytes] in order.
function rig(style, opts) {
  let now = 1000;
  const timers = [];
  const sent = [];
  const player = new StylePlayer(Object.assign({
    clock: () => now,
    timer: { every: (fn, ms) => { const h = { fn, ms }; timers.push(h); return h; }, cancel: (h) => { const k = timers.indexOf(h); if (k >= 0) timers.splice(k, 1); } },
    send: (data, time) => sent.push([Math.round(time * 1000) / 1000, data.slice()]),
  }, opts || {}));
  player.load(style, new ChannelMap());
  const advance = (ms) => { for (let t = 0; t < ms; t += 25) { now += 25; timers.slice().forEach((h) => h.fn()); } };
  return { player, sent, advance, now: () => now };
}

// A tiny style: 4/4, ppq 96 (at 120 bpm a tick is 5.208 ms, a bar 2000 ms). Main A: kick on every beat and a CM7
// chord tone C3 on beat 1 (chord NTT). Main B: snare on beat 1. Fill In BB: a hi-hat on every beat. Ending A: one crash.
function tinyStyle(timeSig) {
  const ts = timeSig || [4, 4];
  const bar = ts[0] * 96 * 4 / ts[1];
  const drums = { ntr: 'rootFixed', ntt: 'bypass', sourceRoot: 0, sourceChord: 'M7', highKey: 11, lowLimit: 0, highLimit: 127, retrigger: 'pitchShift' };
  const chord = Object.assign({}, drums, { ntr: 'rootTrans', ntt: 'chord' });
  const all = { roots: 0xFFF, chordTypes: 'all' };
  const notes = (list) => list.map(([tick, note, duration]) => ({ tick, type: 'note', note, velocity: 100, duration: duration || 10 }));
  const sec = (id, kind, bars, tracks) => ({ id, kind, name: id, lengthTicks: bars * bar, bars, tracks });
  const beats = Array.from({ length: ts[0] }, (_, k) => [k * 96, 36]);
  return {
    name: 'Tiny', source: 'sty', format: 'SFF1', ppq: 96, tempo: 120, timeSig: ts, warnings: [],
    parts: [{ id: 'rhythm2', name: 'Rhythm 2', role: 'drums', channel: 10, voice: { program: 0 } },
      { id: 'chord1', name: 'Chord 1', role: 'chord', channel: 12, voice: { program: 4 } }],
    order: ['mainA', 'mainB', 'fillBB', 'endingA'],
    sections: {
      mainA: sec('mainA', 'main', 1, {
        rhythm2: { patterns: [{ when: all, rule: drums, events: notes(beats) }] },
        chord1: { patterns: [{ when: all, rule: chord, events: notes([[0, 48, 300]]) }] },
      }),
      mainB: sec('mainB', 'main', 1, { rhythm2: { patterns: [{ when: all, rule: drums, events: notes([[0, 38]]) }] } }),
      fillBB: sec('fillBB', 'fill', 1, { rhythm2: { patterns: [{ when: all, rule: drums, events: notes(beats.map(([t]) => [t, 42])) }] } }),
      endingA: sec('endingA', 'ending', 1, { rhythm2: { patterns: [{ when: all, rule: drums, events: notes([[0, 49, 50]]) }] } }),
    },
  };
}
const ons = (sent) => sent.filter(([, d]) => (d[0] & 0xF0) === 0x90 && d[2] > 0);
const offs = (sent) => sent.filter(([, d]) => (d[0] & 0xF0) === 0x80);
// Notes left on, in time order (a MIDI port plays timestamps in order): 'channel:note' of each note-on with no later
// note-off. Extra offs (the player's backstop after a note taken back) end nothing.
function hanging(sent) {
  const open = {};
  sent.map((m, k) => [m[0], k, m[1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).forEach(([, , d]) => {
    const st = d[0] & 0xF0, key = (d[0] & 0x0F) + ':' + d[1];
    if (st === 0x90 && d[2] > 0) open[key] = (open[key] || 0) + 1;
    else if (st === 0x80 || st === 0x90) open[key] = Math.max(0, (open[key] || 0) - 1);
  });
  return Object.keys(open).filter((k) => open[k] > 0);
}

test('player: voices first, then the beat on time; rhythm only before the first chord', () => {
  const { player, sent, advance } = rig(tinyStyle());
  player.start();
  // Drums ch 10, then chord1 ch 3 2 ms later (one part at a time), all before the first beat at 1030.
  const voice = sent.filter(([, d]) => (d[0] & 0xF0) === 0xC0 || ((d[0] & 0xF0) === 0xB0 && (d[1] === 0 || d[1] === 32)));
  assert.deepEqual(voice, [[1000, [0xC9, 0]], [1002, [0xB2, 0, 0]], [1002, [0xB2, 32, 0]], [1002, [0xC2, 4]]]);
  assert.ok(sent.indexOf(voice[3]) < sent.findIndex(([, d]) => (d[0] & 0xF0) === 0x90));
  advance(2100);
  const kicks = ons(sent).filter(([, d]) => d[1] === 36).map(([t]) => t);
  assert.deepEqual(kicks.slice(0, 5), [1030, 1530, 2030, 2530, 3030]);       // 120 bpm: a beat every 500 ms, looping
  assert.equal(ons(sent).filter(([, d]) => d[0] === 0x92).length, 0);        // no chord yet: chord1 silent
  player.stop();
  assert.deepEqual(hanging(sent), []);
});

test('player: the chord part follows the chord; held notes are re-pitched', () => {
  const { player, sent, advance } = rig(tinyStyle());
  player.setChord(C('F'));
  player.start();
  advance(200);
  assert.deepEqual(ons(sent).filter(([, d]) => d[0] === 0x92).map(([t, d]) => [t, d[1]]), [[1030, 53]]);     // F3 on beat 1
  player.setChord(C('G'));                                                   // while the 300-tick note sounds
  const chordNotes = sent.filter(([, d]) => (d[0] & 0x0F) === 2 && (d[0] & 0xE0) === 0x80);
  assert.deepEqual(chordNotes.map(([, d]) => [d[0] & 0xF0, d[1]]), [[0x90, 53], [0x80, 53], [0x90, 55]]);
  player.stop();
  assert.deepEqual(hanging(sent), []);
});

// A chord pressed a little before a beat takes effect on the beat; on or after a beat, at once.
test('player: a chord pressed up to an 8th before a beat changes on that beat; a late one at once', () => {
  const { player, sent, advance, now } = rig(tinyStyle());
  player.setChord(C('F'));
  player.start();                                                            // beats at 1030, 1530, 2030, ... (500 ms)
  advance(1800);                                                             // 2800: 230 ms before beat 1 of bar 2 (3030)
  assert.equal(now(), 2800);
  player.setChord(C('G'));
  assert.equal(player.pendingChord && player.pendingChord.time, 3030);       // beyond what's scheduled: waits
  assert.equal(player.chord.root, 7 - 2);                                    // still F until the beat
  advance(400);
  const chord1 = ons(sent).filter(([, d]) => d[0] === 0x92).map(([t, d]) => [t, d[1]]);
  assert.deepEqual(chord1, [[1030, 53], [3030, 55]]);                        // bar 2's chord tone is G (G3), on the beat
  assert.equal(player.pendingChord, null);
  // Two early chords before the same beat: the last one wins, on the beat.
  advance(1675);                                                             // 4875: 155 ms before bar 3 (5030)
  player.setChord(C('D'));
  advance(25);                                                               // 4900
  player.setChord(C('E'));                                                   // 130 ms before: replaces D
  advance(200);
  assert.deepEqual(ons(sent).filter(([, d]) => d[0] === 0x92).map(([t, d]) => [t, d[1]]).slice(2), [[5030, 52]]);
  // Late: 70 ms after beat 2 of bar 3 (5530): at once.
  advance(375);                                                              // 5600
  player.setChord(C('A'));
  assert.equal(player.pendingChord, null);
  assert.equal(player.chord.root, 9);
  // Early but more than an 8th before the beat (250 ms at 120 bpm): at once too.
  advance(25);                                                               // 5625: 405 ms before the beat at 6030
  player.setChord(C('C'));
  assert.equal(player.pendingChord, null);
  player.stop();
  assert.deepEqual(hanging(sent), []);
});

test('player: an early chord in 6/8 waits for the dotted-quarter beat; STOP keeps it as the chord', () => {
  const { player, advance, now } = rig(tinyStyle([6, 8]));
  player.setChord(C('F'));
  player.start();                                                            // 6/8 at 120: an 8th is 250 ms, beats every 750 ms
  advance(650);                                                              // 1650: 130 ms before the second beat (1780)
  assert.equal(now(), 1650);
  player.setChord(C('D'));
  assert.equal(player.pendingChord && player.pendingChord.time, 1780);
  player.stop();
  assert.equal(player.pendingChord, null);
  assert.equal(player.chord.root, 2);
});

// Roland styles have separate major / minor / 7th patterns. A chord change that switches pattern (Dm -> G) brings the
// new pattern's held notes in at once, not only at its next note (the strings of 70's Groove were silent for 2 bars).
test('player: a chord change to another pattern family starts that pattern\'s held notes', () => {
  const style = tinyStyle();
  const rule = style.sections.mainA.tracks.chord1.patterns[0].rule;
  const long = (note) => [{ tick: 0, type: 'note', note, velocity: 90, duration: 380 }];
  style.sections.mainA.tracks.chord1 = { patterns: [
    { when: { roots: 0xFFF, chordTypes: [''] }, rule, events: long(48) },
    { when: { roots: 0xFFF, chordTypes: ['m'] }, rule: Object.assign({}, rule, { sourceChord: 'm' }), events: long(48) },
  ] };
  const { player, sent, advance, now } = rig(style);
  player.setChord(C('Dm'));
  player.start();
  advance(600);
  const at = now();
  player.setChord(C('G'));                                                   // mid-note: 1400 ms of it left
  const ch3 = sent.filter(([, d]) => (d[0] & 0x0F) === 2 && (d[0] & 0xE0) === 0x80).map(([t, d]) => [t, d[0] & 0xF0, d[1]]);
  assert.deepEqual(ch3, [[1030, 0x90, 50], [at, 0x80, 50], [at, 0x90, 55]]);   // D3 ends, G3 comes in at once
  // Near its end (less than a 16th left) the note isn't started again.
  advance(1300);
  const late = now();
  player.setChord(C('Am'));
  assert.equal(sent.filter(([t, d]) => t === late && d[0] === 0x92 && d[2] > 0).length, 0);
  player.stop();
  assert.deepEqual(hanging(sent), []);
});

// A pattern that bends or adds vibrato and is cut short (STOP, or the next section) leaves the channel neutral:
// Survive Disco's Intro B guitar, stopped mid-bend, left channel 4 wobbling like a siren until a reload.
test('player: STOP and section changes put pitch bend and the mod wheel back on the style\'s channels', () => {
  const style = tinyStyle();
  style.sections.mainA.tracks.chord1.patterns[0].events.push(
    { tick: 20, type: 'pitchBend', value: 12000 }, { tick: 20, type: 'cc', cc: 1, value: 90 });
  const { player, sent, advance } = rig(style);
  player.setChord(C('C'));
  player.start();
  advance(300);                                                               // past the bend, mid-bar
  const bent = sent.filter(([, d]) => d[0] === 0xE2 && d[1] + (d[2] << 7) === 12000).length;
  assert.equal(bent, 1);
  const before = sent.length;
  player.stop();
  const after = sent.slice(before).map(([, d]) => d);
  assert.ok(after.some((d) => d[0] === 0xE2 && d[1] === 0 && d[2] === 64), 'chord1 (ch 3) bend centred');
  assert.ok(after.some((d) => d[0] === 0xB2 && d[1] === 1 && d[2] === 0), 'chord1 mod wheel to 0');
  assert.ok(after.some((d) => d[0] === 0xE9 && d[2] === 64), 'drums (ch 10) too');
  // and a section change does it at the bar line
  const { player: p2, sent: s2, advance: adv2 } = rig(style);
  p2.setChord(C('C')); p2.start(); adv2(300);
  p2.press('main', 'B'); p2.flow.autoFill = false;
  adv2(2500);
  const centred = s2.filter(([t, d]) => d[0] === 0xE2 && d[2] === 64 && t > 1300).map(([t]) => t);
  assert.ok(centred.length >= 1, 'bend centred at the section change');
});

// A held sustain pedal and a style's sound shaping (resonance, release, attack, brightness) don't outlive the style;
// controller values past 127 from broken files go out as 127.
test('player: STOP lifts the sustain pedal and centres CC 71-74 where a style set them; data bytes stay within 0-127', () => {
  const style = tinyStyle();
  style.sections.mainA.tracks.chord1.patterns[0].events.push(
    { tick: 20, type: 'cc', cc: 64, value: 127 }, { tick: 20, type: 'cc', cc: 74, value: 20 }, { tick: 20, type: 'cc', cc: 11, value: 229 });
  const { player, sent, advance } = rig(style);
  player.setChord(C('C'));
  player.start();
  advance(300);
  assert.ok(!sent.some(([, d]) => (d[0] & 0xF0) === 0xB0 && d[1] >= 71 && d[1] <= 74 && d[2] === 64),
    'START sends no 71-74 to channels no style has shaped (the Alesis Fusion\'s drums, UK Rock\'N)');
  assert.ok(sent.some(([, d]) => d[0] === 0xB2 && d[1] === 11 && d[2] === 127), 'expression 229 sent as 127');
  assert.ok(sent.every(([, d]) => d.slice(1).every((b) => b >= 0 && b <= 127)), 'every data byte 0-127');
  const before = sent.length;
  player.stop();
  const after = sent.slice(before).map(([, d]) => d);
  assert.ok(after.some((d) => d[0] === 0xB2 && d[1] === 64 && d[2] === 0), 'chord1 pedal up');
  assert.ok(after.some((d) => d[0] === 0xB2 && d[1] === 74 && d[2] === 64), 'chord1 brightness to the middle');
  assert.ok(!after.some((d) => d[0] === 0xB9 && d[1] === 74), 'drums never had it set to anything else: not sent again');
});

test('section flow: select() restores a saved intro / ending; unknown ids keep the defaults', () => {
  const f = new SectionFlow(['introA', 'introB', 'mainA', 'mainB', 'endingA', 'endingC']);
  assert.equal(f.intro, 'introA'); assert.equal(f.ending, 'endingA');
  f.select('introB', '');
  assert.equal(f.intro, 'introB'); assert.equal(f.ending, null);             // '' = none
  f.select('introC', 'mainA');                                                 // not this style's / not an ending
  assert.equal(f.intro, 'introB'); assert.equal(f.ending, null);
  f.select(undefined, 'endingC');
  assert.equal(f.intro, 'introB'); assert.equal(f.ending, 'endingC');
});

test('player: a chord arriving after start brings the chord part in at once', () => {
  const { player, sent, advance } = rig(tinyStyle());
  player.start();
  advance(1950);                                                              // just before bar 2 (3030 ms)
  player.setChord(C('A'));
  advance(100);
  assert.deepEqual(ons(sent).filter(([, d]) => d[0] === 0x92).map(([t, d]) => [t, d[1]]), [[3030, 57]]);
});

test('player: a fill cuts in mid-bar, the next main starts at the next bar line; an ending stops', () => {
  const { player, sent, advance } = rig(tinyStyle());
  let changes = 0;
  player.onChange = () => { changes++; };
  player.start();
  advance(700);
  player.press('main', 'B');                                                  // auto-fill: Fill In BB, then Main B
  assert.equal(player.flow.current, 'fillBB');                                // at once, not at the bar line
  advance(2000);
  // Pressed at 1700 (scheduled to ~1800, past beat 2 of the bar at 1030): the fill's beats 3 and 4, then Main B.
  const hats = ons(sent).filter(([, d]) => d[1] === 42).map(([t]) => t);
  assert.deepEqual(hats, [2030, 2530]);
  const kicks = ons(sent).filter(([, d]) => d[1] === 36).map(([t]) => t);
  assert.deepEqual(kicks, [1030, 1530]);                                      // Main A stops where the fill comes in
  assert.deepEqual(ons(sent).filter(([, d]) => d[1] === 38).map(([t]) => t), [3030]);
  const pos = player.position(2030 + 1);
  assert.equal(pos.section, 'fillBB');
  assert.equal(pos.pulse, 2);                                                 // the display shows beat 3
  advance(1500);
  player.press('ending', 'A');                                                // an ending still waits for the bar line
  advance(4000);
  assert.equal(player.playing, false);
  const crash = ons(sent).filter(([, d]) => d[1] === 49).map(([t]) => t);
  assert.deepEqual(crash, [7030]);
  assert.deepEqual(hanging(sent), []);
  assert.ok(changes >= 3);
});

test('player: a fill pressed up to an 8th note before a bar line plays whole from the bar line', () => {
  const { player, sent, advance } = rig(tinyStyle());
  player.start();
  advance(1850);                                                              // scheduled to ~2950: 80 ms before 3030
  player.press('main', 'B');
  assert.equal(player.flow.pending, 'fillBB');
  advance(2500);
  assert.deepEqual(ons(sent).filter(([, d]) => d[1] === 42).map(([t]) => t), [3030, 3530, 4030, 4530]);
  assert.deepEqual(ons(sent).filter(([, d]) => d[1] === 38).map(([t]) => t), [5030]);   // then Main B
});

test('player: odd meters: 7/8 bars and section changes on the 7/8 bar line', () => {
  const { player, sent, advance } = rig(tinyStyle([7, 8]));
  player.start();
  advance(700);
  player.press('main', 'B');                                                  // mid-bar: the fill cuts in at once
  advance(2500);
  // 7/8 at 120 bpm (quarter) = 3.5 quarters = 1750 ms a bar: the fill's beats 3 and 4 of the first bar (1030 +
  // 2 and 3 quarters), then Main B on the 7/8 bar line at 1030 + 1750.
  assert.deepEqual(ons(sent).filter(([, d]) => d[1] === 42).map(([t]) => t), [2030, 2530]);
  assert.equal(ons(sent).filter(([, d]) => d[1] === 38).map(([t]) => t)[0], 2780);
  const pos = player.position(2530 + 1);
  assert.equal(pos.section, 'fillBB');
  assert.deepEqual([pos.bar, pos.pulse, pos.group], [0, 6, 2]);              // 3+2+2: the 7th eighth is in group 3
});

test('player: tempo changes keep the beat continuous', () => {
  const { player, sent, advance } = rig(tinyStyle());
  player.start();
  advance(400);
  player.setTempo(60);                                                        // from where scheduling has got to
  advance(3000);
  const kicks = ons(sent).filter(([, d]) => d[1] === 36).map(([t]) => t);
  assert.equal(kicks[0], 1030);
  // Scheduled up to 1500 ms (tick 90) at 120; from there 60 bpm: the 2nd beat 6 ticks later at 10.4 ms a tick.
  assert.equal(kicks[1], 1560);
  assert.equal(Math.round(kicks[2] - kicks[1]), 1000);
});

test('channel map: velocity boost per part, kept in 1-127', () => {
  const m = new ChannelMap();
  assert.equal(m.get('bass').velocity, 0);
  m.set('bass', { velocity: 20 });
  assert.deepEqual([m.velocityOf('bass', 100), m.velocityOf('bass', 120), m.velocityOf('pad', 100)], [120, 127, 100]);
  m.set('pad', { velocity: -40 });
  assert.equal(m.velocityOf('pad', 30), 1);
  assert.equal(new ChannelMap(m.toJSON()).get('bass').velocity, 20);
  m.set('drums', { velocity: 999 });
  assert.equal(m.get('drums').velocity, 80);
  m.set('drums', { velocity: -80 });
  assert.equal(m.velocityOf('drums', 100), 20);
});

test('player: the velocity boost changes the notes sent', () => {
  const r = rig(tinyStyle());
  r.player.map.set('rhythm2', { velocity: -30 });
  r.player.start();
  r.advance(200);
  assert.deepEqual(ons(r.sent).filter(([, d]) => d[0] === 0x99).map(([, d]) => d[2]), [70]);   // 100 - 30
});

test('player: style volume scales every part\'s CC 7, also while playing', () => {
  const style = tinyStyle();
  style.parts[0].voice = { program: 0, volume: 100 };            // drums set a volume; chord1 sets none
  style.sections.mainA.tracks.rhythm2.patterns[0].events.unshift({ tick: 0, type: 'cc', cc: 7, value: 80 });
  const { player, sent, advance } = rig(style);
  player.setVolume(0.5);
  player.start();
  advance(100);
  const cc7 = () => sent.filter(([, d]) => (d[0] & 0xF0) === 0xB0 && d[1] === 7).map(([, d]) => [(d[0] & 15) + 1, d[2]]);
  // Start: drums' voice 100 -> 50, chord1 (no volume of its own) 100 -> 50, then the pattern's 80 -> 40.
  assert.deepEqual(cc7(), [[10, 50], [3, 50], [10, 40]]);
  player.setVolume(1.5);
  assert.deepEqual(cc7().slice(3), [[10, 120], [3, 127]]);       // drums' last level 80 * 1.5, chord1 100 * 1.5 (max 127)
  player.setVolume(1);
  assert.deepEqual(cc7().slice(5), [[10, 80], [3, 100]]);
});

test('player: note floors skip a part\'s notes below a key (guitar noise keys)', () => {
  const style = tinyStyle();
  style.sections.mainA.tracks.chord1.patterns[0].events.push({ tick: 96, type: 'note', note: 16, velocity: 100, duration: 10 });
  const r = rig(style);
  r.player.setChord(C('C'));
  r.player.setNoteFloors({ chord1: 24 });
  r.player.start();
  r.advance(600);
  assert.deepEqual(ons(r.sent).filter(([, d]) => d[0] === 0x92).map(([, d]) => d[1]), [48]);   // C3 plays, E0 doesn't
});

test('player: solo percussion plays only the drums, and ends the other parts\' notes', () => {
  const r = rig(tinyStyle());
  r.player.setChord(C('C'));
  r.player.start();
  r.advance(100);                                           // the chord1 note (C3, 300 ticks) is sounding
  r.player.setSoloPercussion(true);
  assert.equal(offs(r.sent).filter(([, d]) => d[0] === 0x82).length, 1);
  r.advance(2100);
  assert.equal(ons(r.sent).filter(([, d]) => d[0] === 0x92).length, 1);     // no new chord1 notes
  assert.ok(ons(r.sent).filter(([, d]) => d[0] === 0x99).length > 4);       // the drums go on
  r.player.setSoloPercussion(false);
  r.advance(2100);
  assert.ok(ons(r.sent).filter(([, d]) => d[0] === 0x92).length >= 2);
});

test('channel map: solo lets only soloed parts play, mute still wins, and it isn\'t saved', () => {
  const m = new ChannelMap();
  assert.ok(m.audible('bass') && m.audible('drums'));
  m.setSolo('bass', true);
  assert.equal(m.soloCount(), 1);
  assert.ok(m.audible('bass') && !m.audible('drums'));
  assert.equal(m.channel('drums'), 10);                              // its channel stays (the MIXER's menus still work)
  m.set('bass', { mute: true });
  assert.ok(!m.audible('bass'));
  m.setSolo('bass', false);
  assert.ok(m.audible('drums') && m.soloCount() === 0);
  m.setSolo('drums', true);
  assert.equal(new ChannelMap(m.toJSON()).soloCount(), 0);
});

test('player: a solo ends the other parts\' notes and plays only the soloed part; off brings them back', () => {
  const r = rig(tinyStyle());
  r.player.setChord(C('C'));
  r.player.start();
  r.advance(100);                                           // the chord1 note (C3, 300 ticks) is sounding
  r.player.map.setSolo('rhythm2', true);
  r.player.silence();
  assert.equal(offs(r.sent).filter(([, d]) => d[0] === 0x82).length, 1);
  r.advance(2100);
  assert.equal(ons(r.sent).filter(([, d]) => d[0] === 0x92).length, 1);     // no new chord1 notes
  assert.ok(ons(r.sent).filter(([, d]) => d[0] === 0x99).length > 4);       // the soloed drums go on
  r.player.map.setSolo('rhythm2', false);
  r.advance(2100);
  assert.ok(ons(r.sent).filter(([, d]) => d[0] === 0x92).length >= 2);
});

test('player: muted parts and parts set to off send nothing', () => {
  const r = rig(tinyStyle());
  r.player.map.set('rhythm2', { mute: true });
  r.player.setChord(C('C'));
  r.player.start();
  r.advance(500);
  assert.equal(ons(r.sent).filter(([, d]) => d[0] === 0x99).length, 0);
  assert.equal(ons(r.sent).filter(([, d]) => d[0] === 0x92).length, 1);
});

test('player: changing style while playing goes to its Main A at the next bar line', () => {
  const a = tinyStyle(), b = tinyStyle([3, 4]);
  b.name = 'Waltzy'; b.tempo = 90;
  b.order = ['introA', 'mainA'];
  b.sections = { introA: Object.assign({}, b.sections.endingA, { id: 'introA', kind: 'intro' }), mainA: Object.assign({}, b.sections.mainB, { id: 'mainA' }) };
  const { player, sent, advance } = rig(a);
  player.start();
  advance(700);
  player.changeStyle(b, new ChannelMap());
  assert.ok(player.nextStyle);
  advance(3600);
  assert.equal(player.style.name, 'Waltzy');
  assert.equal(player.tempo, 90);
  assert.equal(player.flow.current, 'mainA');
  // The new style's Main A (a snare) starts on Tiny's next bar line at 3030 ms; its intro (a crash) never plays.
  assert.deepEqual(ons(sent).filter(([, d]) => d[1] === 38).map(([t]) => t).slice(0, 2), [3030, 3030 + 3 * 60000 / 90]);
  assert.equal(ons(sent).filter(([, d]) => d[1] === 49).length, 0);
  assert.equal(player.position(3100).section, 'mainA');
  player.stop();
  assert.deepEqual(hanging(sent), []);
});

test('player: a style change sends the new voices before its first notes, one part at a time', () => {
  const a = tinyStyle(), b = tinyStyle();
  b.name = 'Other';
  b.parts = b.parts.map((p) => Object.assign({}, p, { voice: { program: p.role === 'drums' ? 8 : 25 } }));
  const { player, sent, advance } = rig(a);
  player.setChord(C('C'));
  player.start();
  advance(700);
  player.changeStyle(b, new ChannelMap());
  advance(3000);
  // Tiny's next bar line is at 3030 ms: the new programs go out 30 ms before it, 2 ms apart, before any note there.
  const pcs = sent.filter(([t, d]) => (d[0] & 0xF0) === 0xC0 && t > 2000);
  assert.deepEqual(pcs.map(([t, d]) => [t, d[0] & 0x0F, d[1]]), [[3000, 9, 8], [3002, 2, 25]]);
  const firstOn = ons(sent).find(([t]) => t >= 2990);
  assert.equal(firstOn[0], 3030);
  // Sent in time order, notes ending before the switch included.
  const after = sent.filter(([t]) => t >= 2990);
  for (let k = 1; k < after.length; k++) assert.ok(after[k][0] >= after[k - 1][0]);
  player.stop();
  assert.deepEqual(hanging(sent), []);
});

test('player: changing style while stopped just loads it', () => {
  const { player } = rig(tinyStyle());
  const b = tinyStyle([3, 4]); b.name = 'Other';
  player.changeStyle(b, new ChannelMap(), null, 100);
  assert.equal(player.style.name, 'Other');
  assert.equal(player.tempo, 100);
  assert.equal(player.nextStyle, null);
  assert.equal(player.playing, false);
});

test('player: a real style plays every section without hanging notes', needs('sty/Bebop.sty'), () => {
  const style = StyleFiles.read(fixture('sty/Bebop.sty'), 'Bebop.sty');
  const { player, sent, advance } = rig(style);
  player.setChord(C('Dm7'));
  player.press('intro', 'A');
  player.start();
  advance(6000);
  player.setChord(C('G7'));
  player.press('main', 'C');
  advance(8000);
  player.setChord(C('CM7'));
  player.press('ending', 'A');
  advance(20000);
  assert.equal(player.playing, false);
  assert.ok(ons(sent).length > 100);
  // Every note-on has a later note-off on the same channel and note.
  const open = {};
  sent.forEach(([, d]) => {
    const key = (d[0] & 0x0F) + ':' + d[1];
    if ((d[0] & 0xF0) === 0x90 && d[2] > 0) open[key] = (open[key] || 0) + 1;
    else if ((d[0] & 0xF0) === 0x80) open[key] = Math.max(0, (open[key] || 0) - 1);   // a backstop off: nothing open
  });
  assert.deepEqual(Object.keys(open).filter((k) => open[k] > 0), []);
  // Times only go forward.
  for (let k = 1; k < sent.length; k++) assert.ok(sent[k][0] >= sent[k - 1][0] - 101, 'times out of order at ' + k);
});

test('player: in the background (timer about once a second, 1.5 s ahead) the beat stays on time; a chord still comes in', () => {
  // Short chord hits on every beat (like a samba's guitar), so some are sent whole, note-off too, before they start.
  const style = tinyStyle();
  style.sections.mainA.tracks.chord1.patterns[0].events = [0, 96, 192, 288].map((tick) => ({ tick, type: 'note', note: 48, velocity: 100, duration: 20 }));
  const { player, sent } = rig(style, { lookahead: 1500 });
  // rig's advance() runs the timer every 25 ms; here it runs once a second, as iOS lets a hidden page's timer run.
  let fns = [];
  player.timer = { every: (fn) => { fns.push(fn); return fn; }, cancel: () => { fns = []; } };
  const clockAt = (() => { let t = 1000; player.clock = () => t; return (ms) => { t += ms; }; })();
  const late = [];                                                           // notes sent after their own time
  const out = player.out; player.out = (data, time) => { if ((data[0] & 0xF0) === 0x90 && time < player.clock()) late.push(time); out(data, time); };
  player.setChord(C('F'));
  player.start();
  for (let k = 0; k < 6; k++) { clockAt(1000); fns.slice().forEach((f) => f()); }
  assert.deepEqual(late, []);
  const kicks = ons(sent).filter(([, d]) => d[1] === 36).map(([t]) => t);
  assert.deepEqual(kicks.slice(0, 12), [1030, 1530, 2030, 2530, 3030, 3530, 4030, 4530, 5030, 5530, 6030, 6530]);
  // A chord change: every chord note from now on is G3, also the ones already sent with their note-off (1.5 s ahead).
  const from = sent.length, now = player.clock();
  player.setChord(C('G'));
  const after = sent.slice(from).filter(([t, d]) => (d[0] & 0xF0) === 0x90 && d[0] === 0x92 && d[2] > 0 && t >= now);
  assert.ok(after.length > 0 && after.every(([, d]) => d[1] === 55));
  const fOns = sent.filter(([t, d]) => d[0] === 0x92 && d[1] === 53 && d[2] > 0 && t >= now).map(([t]) => t);
  const fOffs = sent.slice(from).filter(([t, d]) => d[0] === 0x82 && d[1] === 53).map(([t]) => t);
  fOns.forEach((t) => assert.ok(fOffs.indexOf(t + 1) >= 0, 'the F3 at ' + t + ' is ended 1 ms after its start'));
  player.stop();
  // Nothing hangs: each key's last message is an off (a note taken back gets one more off than it had ons).
  const last = {};
  sent.forEach(([, d]) => { if ((d[0] & 0xE0) === 0x80) last[(d[0] & 0x0F) * 128 + d[1]] = (d[0] & 0xF0) === 0x90 && d[2] > 0; });
  assert.deepEqual(Object.keys(last).filter((k) => last[k]), []);
});

test('player: a channel\'s sound override at start, and refreshChannel sends the change while playing', () => {
  const { player, sent, advance } = rig(tinyStyle());
  const chordCh = player.map.channel('chord1') - 1;
  player.map.setSound(chordCh + 1, 40);
  player.start();
  const progs = () => sent.filter(([, d]) => d[0] === (0xC0 | chordCh)).map(([, d]) => d[1]);
  assert.deepEqual(progs(), [40]);
  advance(200);
  player.map.setSound(chordCh + 1, null);
  player.refreshChannel(chordCh + 1);
  assert.deepEqual(progs(), [40, 4]);                                     // back to the style's sound, at once
  player.map.setSound(chordCh + 1, 19);
  player.refreshChannel(chordCh + 1);
  assert.deepEqual(progs(), [40, 4, 19]);
  player.stop();
  const n = sent.length;
  player.refreshChannel(chordCh + 1);                                      // stopped: nothing (start sends the voices)
  assert.equal(sent.length, n);
});

test('player: turning an override off brings back a sound the style sets only in its patterns', () => {
  const style = tinyStyle();
  const chord = style.parts.find((p) => p.id === 'chord1');
  chord.voice = {};                                                          // no program in the voice
  Object.keys(style.sections).forEach((id) => {
    const t = style.sections[id].tracks.chord1;
    if (t) t.patterns[0].events.unshift({ tick: 0, type: 'program', program: 22 });
  });
  const { player, sent, advance } = rig(style);
  const ch = player.map.channel('chord1');
  player.map.setSound(ch, 40);
  player.start();
  advance(300);
  const progs = () => sent.filter(([, d]) => d[0] === (0xC0 | (ch - 1))).map(([, d]) => d[1]);
  assert.ok(progs().every((p) => p === 40), 'only the override while it is on: ' + progs());
  player.map.setSound(ch, null);
  player.refreshChannel(ch);
  assert.equal(progs()[progs().length - 1], 22);
});

test('player: note ceilings: a part\'s notes written from the ceiling up are not played (Mega Voice noise keys)', () => {
  const run = (ceilings) => {
    const style = tinyStyle();
    style.sections.mainA.tracks.chord1.patterns[0].events.push({ tick: 0, type: 'note', note: 98, velocity: 90, duration: 10 });
    const { player, sent, advance } = rig(style);
    player.setNoteCeilings(ceilings);
    player.setChord(C('C'));
    player.start();
    advance(2500);
    const ch = player.map.channel('chord1') - 1;
    return sent.filter(([, d]) => d[0] === (0x90 | ch) && d[2] > 0).length;
  };
  const all = run({}), cut = run({ chord1: 96 }), above = run({ chord1: 99 });
  assert.equal(above, all);                                                // 98 is under a ceiling of 99
  assert.ok(cut < all && cut > 0, `the written 98 is dropped, the rest plays: ${cut} of ${all}`);
});

test('player: a note taken back before it starts is ended 1 ms after its note-on, never at the same time', () => {
  // Chromatic chord changes while notes are already sent ahead: every off of a note must come after its own on, so a
  // MIDI path that mixes up messages with equal times can't deliver the off first (and the note ring on).
  const { player, sent, advance } = rig(tinyStyle());
  player.setChord(C('C'));
  player.start();
  ['C#', 'D', 'Eb', 'E', 'F', 'F#', 'G'].forEach((c) => { advance(110); player.setChord(C(c)); });
  advance(500);
  player.stop();
  const lastOn = {};
  sent.forEach(([t, d]) => {
    const st = d[0] & 0xF0, k = (d[0] & 15) * 128 + d[1];
    if (st === 0x90 && d[2] > 0) lastOn[k] = t;
    else if ((st === 0x80 || st === 0x90) && lastOn[k] != null) assert.ok(t !== lastOn[k], 'an off at its own on\'s time: key ' + k + ' at ' + t);
  });
});

test('player: a note taken back before it starts gets a second off 30 ms later, unless that pitch sounds then', () => {
  // MIDIWeb to AUM delivered a take-back off ahead of its note-on (sent ~100 ms before), and the bass rang on
  // (2026-12-06). The second off ends such a stray note; if the two came in order it ends nothing.
  const { player, sent, advance } = rig(tinyStyle());
  player.setChord(C('F'));
  player.start();
  advance(1950);                                                             // 2980: bar 2's F3 (3030) already sent
  assert.ok(ons(sent).some(([t, d]) => t === 3030 && d[0] === 0x92 && d[1] === 53));
  player.setChord(C('G'));                                                   // 50 ms before the beat: taken back
  advance(30);                                                               // the second off goes out 100 ms before its time
  const f3 = sent.filter(([, d]) => d[0] === 0x82 && d[1] === 53).map(([t]) => t);
  assert.ok(f3.includes(3031), 'the take-back off, 1 ms after the on: ' + f3);
  assert.ok(f3.includes(3060), 'the second off, 30 ms after the on: ' + f3);
  // A stray F3 that arrived after its take-back off is ended by the second one.
  const reordered = sent.map(([t, d]) => [t === 3030 && d[0] === 0x92 && d[1] === 53 ? 3031.5 : t, d]);   // the on after its off
  assert.ok(!hanging(reordered).includes('2:53'));
  player.stop();
  assert.deepEqual(hanging(sent), []);
});

test('player: a program change or controller that repeats its channel\'s value isn\'t sent again', () => {
  const { player, sent } = rig(tinyStyle());
  const ctl = (data) => ({ time: 0, kind: 'ctl', data });
  const out = () => sent.splice(0).map(([, d]) => d.join(' '));
  player.flush([ctl([0xC2, 5]), ctl([0xB2, 91, 40]), ctl([0xB2, 93, 0]), ctl([0xB3, 91, 40])]);
  assert.deepEqual(out(), ['194 5', '178 91 40', '178 93 0', '179 91 40']);              // channel 4's 91 is its own
  player.flush([ctl([0xC2, 5]), ctl([0xB2, 91, 40]), ctl([0xB2, 93, 10]), ctl([0xC2, 6])]);
  assert.deepEqual(out(), ['178 93 10', '194 6']);                                       // only what changed
  // Bank select always goes out, and the program change after it even if it's the same number.
  player.flush([ctl([0xB2, 0, 8]), ctl([0xB2, 32, 0]), ctl([0xC2, 6])]);
  assert.deepEqual(out(), ['178 0 8', '178 32 0', '194 6']);
  // Data entry / RPN always; 121 (reset all controllers) makes the channel's controllers go out again.
  player.flush([ctl([0xB2, 101, 0]), ctl([0xB2, 101, 0]), ctl([0xB2, 6, 2]), ctl([0xB2, 6, 2]), ctl([0xB2, 121, 0]), ctl([0xB2, 91, 40])]);
  assert.deepEqual(out(), ['178 101 0', '178 101 0', '178 6 2', '178 6 2', '178 121 0', '178 91 40']);
  // forget() (the page's PANIC) and start(): everything goes out again.
  player.forget();
  player.flush([ctl([0xC2, 6]), ctl([0xB2, 91, 40])]);
  assert.deepEqual(out(), ['194 6', '178 91 40']);
  // Notes are never skipped.
  player.flush([{ time: 0, kind: 'on', data: [0x92, 60, 90] }, { time: 1, kind: 'off', data: [0x82, 60, 0] }, { time: 2, kind: 'on', data: [0x92, 60, 90] }]);
  assert.equal(out().length, 3);
});

test('player: a style that repeats its voice setup every pattern sends it once (Polca 1)', () => {
  const file = path.join(import.meta.dirname, '../../defaults/styles/WORLD/Polca 1.STL');
  if (!fs.existsSync(file)) return;
  const style = StyleFiles.read(new Uint8Array(fs.readFileSync(file)), 'Polca 1.STL');
  const { player, sent, advance } = rig(style);
  player.setChord(C('C')); player.press('main', 'A'); player.start();
  advance(30000);
  const pcs = sent.filter(([, d]) => (d[0] & 0xF0) === 0xC0).length;
  const notes = sent.filter(([, d]) => (d[0] & 0xF0) === 0x90 && d[2] > 0).length;
  assert.ok(notes > 500, `it plays: ${notes} notes`);
  assert.ok(pcs <= 12, `program changes in 30 s: ${pcs} (112 before)`);
});

test('player: the lookahead going from 1.5 s back to 100 ms (back from the background) sends nothing twice', () => {
  // Coming back, the player set its schedule back to 100 ms ahead and sent the next ~1.4 s again: every note doubled,
  // the style louder for a second or two (Chrome, built-in synth, PLAY IN BACKGROUND, 2026-12-06).
  const { player, sent, advance } = rig(tinyStyle());
  player.setChord(C('C'));
  player.start();
  advance(500);
  player.lookahead = 1500; advance(2000);     // hidden
  player.lookahead = 100; player.pump(); advance(3000);   // back
  player.stop();
  const seen = new Set();
  ons(sent).forEach(([t, d]) => { const k = t + ':' + d.join(' '); assert.ok(!seen.has(k), 'sent twice: ' + k); seen.add(k); });
});

test('player: solo percussion and bass keeps the bass with the drums', () => {
  const r = rig(tinyStyle());
  const drums = { id: 'rhythm1', role: 'drums' }, bass = { id: 'bass', role: 'bass' }, chord = { id: 'chord1', role: 'chord' };
  r.player.setSoloPercussion(true, true);
  assert.deepEqual([drums, bass, chord].map((p) => r.player.audible(p)), [true, true, false]);
  r.player.setSoloPercussion(true);
  assert.deepEqual([drums, bass, chord].map((p) => r.player.audible(p)), [true, false, false]);
  assert.equal(r.player.soloBass, false);
  r.player.setSoloPercussion(false, true);                  // off: no bass flag left behind
  assert.equal(r.player.soloBass, false);
  assert.deepEqual([drums, bass, chord].map((p) => r.player.audible(p)), [true, true, true]);
});
