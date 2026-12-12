// ChordNames and ChordDetector.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ChordNames as N, ChordDetector, named, notes, n, fakeTimer } from './helpers.js';

test('chord names: spelling, parse and back', () => {
  assert.equal(N.pcName(1), 'C#'); assert.equal(N.pcName(3), 'Eb'); assert.equal(N.pcName(10), 'Bb');
  assert.equal(N.pcName(10, 'sharps'), 'A#'); assert.equal(N.pcName(6, 'flats'), 'Gb');
  assert.equal(N.noteName(60), 'C4'); assert.equal(N.noteName(55), 'G3'); assert.equal(N.noteName(21), 'A0');
  ['C', 'Am', 'Bbm7/F', 'F#7b9', 'Ebsus4', 'G/B', 'Dm7b5', 'C5', 'AbM7#11'].forEach((name) => {
    assert.equal(N.chordName(N.parseChord(name)), name);
  });
  assert.deepEqual(N.parseChord('A#m7'), { root: 10, type: 'm7', bass: null });
  assert.deepEqual(N.parseChord('C/C'), { root: 0, type: '', bass: null });
  assert.throws(() => N.parseChord('Cfoo'), /Unknown chord/);
  assert.equal(N.chordName(null), '');
  assert.deepEqual(N.chordPcs(N.parseChord('Am7')), [9, 0, 4, 7]);
});

test('chord types: ids unique, intervals start at the root, optional notes are in the chord', () => {
  const ids = N.TYPES.map((t) => t.id);
  assert.equal(new Set(ids).size, ids.length);
  N.TYPES.forEach((t) => {
    assert.equal(t.iv[0], 0, t.id);
    t.opt.forEach((o) => assert.ok(t.iv.includes(o), t.id));
  });
});

test('recognise: root position chords', () => {
  const cases = {
    'C3 E3 G3': 'C', 'A2 C3 E3': 'Am', 'G2 B2 D3 F3': 'G7', 'D3 F3 A3 C4': 'Dm7', 'F2 A2 C3 E3': 'FM7',
    'C3 E3 G3 A3': 'C6', 'A2 C3 E3 F#3': 'Am6', 'D3 G3 A3': 'Dsus4', 'G2 C3 D3 F3': 'G7sus4', 'B2 D3 F3': 'Bdim',
    'B2 D3 F3 Ab3': 'Bdim7', 'C3 E3 G#3': 'Caug', 'B2 D3 F3 A3': 'Bm7b5', 'C3 Eb3 G3 B3': 'CmM7',
    'C3 D3 E3 G3': 'Cadd9', 'C3 E3 G3 Bb3 D4': 'C9', 'G2 B2 D3 F3 Ab3': 'G7b9', 
    'Eb3 G3 Bb3': 'Eb', 'F#2 A#2 C#3': 'F#', 'Bb2 Db3 F3': 'Bbm',
  };
  Object.keys(cases).forEach((v) => assert.equal(named(v), cases[v], v));
});

test('recognise: one note is no chord; a major / minor third is a major / minor chord', () => {
  assert.equal(named('D3'), '');
  assert.equal(named('D2 D3'), '');                // octaves of one note
  assert.equal(named('C3 E3'), 'C');               // major third
  assert.equal(named('A2 C3'), 'Am');              // minor third
  assert.equal(named('A2 C3 A3'), 'Am');           // doubled
  assert.equal(named('C3 E4'), 'C');               // a tenth: still a third above the lowest
  assert.equal(named('C3 G3'), '');                // a fifth: no chord
  assert.equal(named('C3 D3'), '');                // a second
  assert.equal(named('E2 C3'), '');                // an inverted third (minor sixth): no chord
  assert.equal(named('C3 G3 C4 E4'), 'C');
});

test('recognise: the 5th may be left out of 7th chords', () => {
  assert.equal(named('C3 E3 Bb3'), 'C7');
  assert.equal(named('D3 F3 C4'), 'Dm7');
  assert.equal(named('F2 A2 E3'), 'FM7');
});

test('recognise: inversions keep the bass', () => {
  assert.equal(named('E2 G2 C3'), 'C/E');
  assert.equal(named('G2 C3 E3'), 'C/G');
  assert.equal(named('C3 F3 A3'), 'F/C');
  assert.equal(named('B2 D3 F3 G3'), 'G7/B');
});

test('recognise: a full triad in inversion beats a 6th chord without its 5th', () => {
  assert.equal(named('F2 A2 D3'), 'Dm/F');            // not F6 (no C)
  assert.equal(named('F2 D3 A3'), 'Dm/F');
  assert.equal(named('A2 D3 F3'), 'Dm/A');
  assert.equal(named('C3 E3 A3'), 'Am/C');            // not C6 (no G)
  assert.equal(named('G2 B2 E3'), 'Em/G');            // not G6 (no D)
  assert.equal(named('F2 A2 C3 D3'), 'F6');           // with the 5th it's still F6
  assert.equal(named('C3 Eb3 A3'), 'Cm6');            // only major / minor triads: not Adim/C
  assert.equal(named('D3 G3 C4'), 'D7sus4');          // not Gsus4/D
});

test('recognise: ambiguous sets follow the bass, then the type order', () => {
  assert.equal(named('C3 E3 G3 A3'), 'C6');
  assert.equal(named('A2 C3 E3 G3'), 'Am7');
  assert.equal(named('E2 G2 A2 C3'), 'Am7/E');      // C6/E and Am7/E both fit: m7 comes first
  assert.equal(named('C3 D3 G3'), 'Csus2');
  assert.equal(named('G2 C3 D3'), 'Gsus4');
});

test('recognise: a bass outside the chord makes a slash chord', () => {
  assert.equal(named('D2 C3 E3 G3'), 'Cadd9/D');
  assert.equal(named('F#2 D3 F#3 A3'), 'D/F#');      // an inversion with a doubled bass, not a slash
  assert.equal(named('Bb2 C3 E3 G3'), 'C7/Bb');      // Bb is the 7th: an inversion
});

test('recognise: no notes or nonsense gives null', () => {
  assert.equal(ChordDetector.recognise([]), null);
  assert.equal(ChordDetector.recognise(notes('C3 C#3 D3 D#3')), null);
});

// A detector with a fake timer that records its callbacks.
function detector(opts) {
  const timer = fakeTimer(), log = [];
  const d = new ChordDetector(Object.assign({
    timer,
    onChord: (c) => log.push(['chord', N.chordName(c)]),
    onPress: (c) => log.push(['press', N.chordName(c)]),
  }, opts || {}));
  const play = (s) => notes(s).forEach((x) => d.noteOn(x));
  const lift = (s) => notes(s).forEach((x) => d.noteOff(x));
  return { d, timer, log, play, lift };
}

test('detector: a rolled chord gives one change, after it settles', () => {
  const { d, timer, log } = detector();
  d.noteOn(n('C3')); timer.advance(6);                       // keys up to 10 ms apart (settleMs) are one chord
  d.noteOn(n('E3')); timer.advance(6);
  d.noteOn(n('G3'));
  assert.deepEqual(log, []);
  timer.advance(9); assert.deepEqual(log, []);
  timer.advance(1);
  assert.deepEqual(log, [['chord', 'C'], ['press', 'C']]);
  assert.equal(N.chordName(d.chord), 'C');
});

test('detector: memory keeps the chord after release; lifting one key changes nothing', () => {
  const { d, timer, log, play, lift } = detector();
  play('A2 C3 E3'); timer.advance(30);
  lift('E3'); timer.advance(100);
  lift('A2 C3'); timer.advance(100);
  assert.deepEqual(log, [['chord', 'Am'], ['press', 'Am']]);
  assert.equal(N.chordName(d.chord), 'Am');
  play('A2 C3 E3'); timer.advance(30);                       // the same chord again: a press, no change
  assert.deepEqual(log.slice(2), [['press', 'Am']]);
});

test('detector: memory off clears the chord on release', () => {
  const { d, timer, log, play, lift } = detector({ memory: false });
  play('G2 B2 D3'); timer.advance(30);
  lift('G2 B2 D3');
  assert.deepEqual(log, [['chord', 'G'], ['press', 'G'], ['chord', '']]);
  assert.equal(d.chord, null);
});

test('detector: a stab released before it settles still counts', () => {
  const { timer, log, play, lift } = detector();
  play('D3 F#3 A3'); timer.advance(10);
  lift('D3 F#3 A3');
  assert.deepEqual(log, [['chord', 'D'], ['press', 'D']]);
  assert.equal(timer.pending, 0);
});

test('detector: a key added to a held chord reads it again', () => {
  const { timer, log, play } = detector();
  play('C3 E3 G3'); timer.advance(30);
  play('Bb3'); timer.advance(30);
  assert.deepEqual(log.map((x) => x.join(' ')), ['chord C', 'press C', 'chord C7', 'press C7']);
});

test('detector: unrecognised notes keep the last chord', () => {
  const { d, timer, log, play, lift } = detector();
  play('F2 A2 C3'); timer.advance(30); lift('F2 A2 C3');
  play('C3 C#3'); timer.advance(30);
  assert.equal(N.chordName(d.chord), 'F');
  assert.equal(log.length, 2);
});

test('detector: settleMs 0 reads at once; allOff releases everything', () => {
  const { d, log } = detector({ settleMs: 0, memory: false });
  d.noteOn(n('E3'));
  assert.deepEqual(log, []);                       // one key: no chord yet
  d.noteOn(n('G#3'));
  assert.deepEqual(log, [['chord', 'E'], ['press', 'E']]);   // a major third: E
  d.noteOn(n('B3'));
  assert.deepEqual(d.held(), [n('E3'), n('G#3'), n('B3')]);
  d.allOff();
  assert.deepEqual(d.held(), []);
  assert.deepEqual(log[log.length - 1], ['chord', '']);
});

test('detector: turning memory off while nothing is held clears the chord', () => {
  const { d, timer, log, play, lift } = detector();
  play('C3 E3 G3'); timer.advance(30); lift('C3 E3 G3');
  d.setMemory(false);
  assert.equal(d.chord, null);
  assert.deepEqual(log[log.length - 1], ['chord', '']);
});

test('detector: play() (the CHORDS pad) sets the chord with the same callbacks as keys', () => {
  const chords = [], presses = [];
  const d = new ChordDetector({ settleMs: 0, onChord: (c) => chords.push(c && N.chordName(c)), onPress: (c) => presses.push(N.chordName(c)) });
  d.play({ root: 7, type: '7', bass: null });
  d.play({ root: 7, type: '7', bass: null });            // the same pad again: a press (SYNC START), no new chord
  assert.deepEqual(chords, ['G7']);
  assert.deepEqual(presses, ['G7', 'G7']);
  d.noteOn(n('C3')); d.noteOn(n('E3')); d.noteOn(n('G3'));   // keys take over
  assert.equal(N.chordName(d.chord), 'C');
  d.play(null);                                          // nothing: ignored
  assert.equal(N.chordName(d.chord), 'C');
});
