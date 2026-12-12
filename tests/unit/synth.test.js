// SoundFontSynth: MIDI bytes -> sequencer events, and note-off timing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { lib } from './helpers.js';
const SoundFontSynth = lib('sf-synth.js');

test('synth: MIDI bytes as sequencer events', () => {
  const ev = SoundFontSynth.toEvent;
  assert.deepEqual(ev([0x92, 60, 100]), { type: 'noteon', channel: 2, key: 60, vel: 100 });
  assert.deepEqual(ev([0x92, 60, 0]), { type: 'noteoff', channel: 2, key: 60 });
  assert.deepEqual(ev([0x8F, 61, 64]), { type: 'noteoff', channel: 15, key: 61 });
  assert.deepEqual(ev([0xB9, 7, 90]), { type: 'controlchange', channel: 9, control: 7, value: 90 });
  assert.deepEqual(ev([0xC1, 33]), { type: 'programchange', channel: 1, preset: 33 });
  assert.deepEqual(ev([0xE0, 0, 64]), { type: 'pitchbend', channel: 0, value: 8192 });
  assert.deepEqual(ev([0xE0, 0x7F, 0x7F]), { type: 'pitchbend', channel: 0, value: 16383 });
  assert.deepEqual(ev([0xD3, 50]), { type: 'channelpressure', channel: 3, value: 50 });
  assert.deepEqual(ev([0xA0, 60, 10]), { type: 'keypressure', channel: 0, key: 60, value: 10 });
  assert.equal(ev([0xF8]), null);
  assert.equal(ev([0xF0, 1, 2, 0xF7]), null);
});

test('synth: a note-off at its own note-on tick moves just after it, a re-struck key keeps off-then-on', () => {
  const s = new SoundFontSynth({ clock: () => 0 });
  const got = [];
  s.synth = {}; s.sfontId = 1; s.offset = 1000;
  s.seq = { sendEventAt: (ev, tick) => got.push([ev.type, ev.key, tick]) };
  s.send([0x90, 60, 100], 100);                 // on and off at the same ms (an ending cutting a note)
  s.send([0x80, 60, 0], 100.2);
  s.send([0x90, 62, 100], 200);                 // a resync between on and off put the off earlier
  s.send([0x80, 62, 0], 199);
  s.send([0x90, 64, 100], 300);                 // re-struck: the old note's off, then the new on, same ms
  s.send([0x80, 64, 0], 400);
  s.send([0x90, 64, 100], 400);
  s.send([0x80, 64, 0], 500);
  s.send([0x91, 60, 100], 600);                 // another channel's key is its own
  s.send([0x80, 60, 0], 600);
  assert.deepEqual(got, [
    ['noteon', 60, 1100], ['noteoff', 60, 1101],
    ['noteon', 62, 1200], ['noteoff', 62, 1201],
    ['noteon', 64, 1300], ['noteoff', 64, 1400], ['noteon', 64, 1400], ['noteoff', 64, 1500],
    ['noteon', 60, 1600], ['noteoff', 60, 1600],
  ]);
});

test('synth: no new notes while the audio is off (they would all sound when it came back); offs and controllers go in', () => {
  const s = new SoundFontSynth({ clock: () => 0 });
  const got = [];
  s.synth = { midiNoteOn: () => got.push('now on'), midiNoteOff: () => got.push('now off'), midiControl: () => got.push('now cc') };
  s.sfontId = 1; s.offset = 1000;
  s.seq = { sendEventAt: (ev) => got.push(ev.type) };
  s.ctx = { state: 'interrupted' };
  s.send([0x90, 60, 100], 100); s.send([0x90, 61, 100]);
  s.send([0x80, 60, 0], 200); s.send([0xB0, 7, 100]);
  assert.deepEqual(got, ['noteoff', 'now cc']);
  assert.equal(s.timed(), false);
  s.ctx.state = 'running'; s.status = 'ready';
  s.send([0x90, 60, 100], 300);
  assert.deepEqual(got, ['noteoff', 'now cc', 'noteon']);
  assert.equal(s.timed(), false);             // the clock isn't measured since the audio came back yet
  s.fresh = false;
  assert.equal(s.timed(), true);
});

test('noteTick: only a note-off on its note-on\'s own tick moves after it; an earlier note of a re-struck key keeps its end', () => {
  const tick = lib('sf-synth.js').noteTick, lastOn = {};
  const on = (t) => tick(lastOn, { type: 'noteon', channel: 2, key: 53 }, t), off = (t) => tick(lastOn, { type: 'noteoff', channel: 2, key: 53 }, t);
  on(1000); on(1500);                                   // the same key twice, both sent ahead (background)
  assert.equal(off(1000), 1001);                        // ended at its own start (a chord change): just after it
  assert.equal(off(1200), 1200);                        // not moved past the next note-on (it used to be: 1501)
  assert.equal(off(1500), 1501);
});
