// Smf: the MIDI file reader.
import test from 'node:test';
import assert from 'node:assert/strict';
import { lib, smfBytes, meta, vlq, text } from './helpers.js';
const Smf = lib('smf.js');

test('smf: vlq deltas, channel messages, meta and sysex', () => {
  const bytes = smfBytes([
    [0, meta(0x51, [0x07, 0xA1, 0x20])],
    [0, [0xF0, 0x03, 0x7E, 0x7F, 0xF7]],
    [0, [0x90, 60, 100]],
    [96, [0x80, 60, 0]],
    [200, [0xC2, 5]],
    [20000, [0xE0, 0, 64]],
  ], { ppq: 480 });
  const s = Smf.parse(bytes);
  assert.equal(s.ppq, 480);
  assert.equal(s.format, 0);
  assert.equal(s.end, bytes.length);
  assert.deepEqual(s.warnings, []);
  const ev = s.tracks[0];
  assert.deepEqual(ev[0], { tick: 0, delta: 0, meta: 0x51, data: [0x07, 0xA1, 0x20] });
  assert.deepEqual(ev[1].sysex, [0xF0, 0x7E, 0x7F, 0xF7]);
  assert.deepEqual([ev[2].tick, ev[2].status, ev[2].data], [0, 0x90, [60, 100]]);
  assert.deepEqual([ev[3].tick, ev[3].status], [96, 0x80]);
  assert.deepEqual([ev[4].tick, ev[4].status, ev[4].data], [200, 0xC2, [5]]);
  assert.deepEqual([ev[5].tick, ev[5].delta, ev[5].data], [20000, 19800, [0, 64]]);
  assert.equal(ev[6].meta, 0x2F);
});

test('smf: running status', () => {
  const track = [0, 0x90, 60, 100, 10, 64, 100, 10, 60, 0, 0, 0xFF, 0x2F, 0];
  const bytes = text('MThd').concat([0, 0, 0, 6, 0, 0, 0, 1, 0, 96], text('MTrk'), [0, 0, 0, track.length], track);
  const ev = Smf.parse(bytes).tracks[0];
  assert.deepEqual(ev.slice(0, 3).map((e) => [e.tick, e.status, e.data[0], e.data[1]]),
    [[0, 0x90, 60, 100], [10, 0x90, 64, 100], [20, 0x90, 60, 0]]);
});

test('smf: not MIDI, SMPTE, a data byte without status', () => {
  assert.throws(() => Smf.parse(text('STYL0000000000')), /Not a MIDI file/);
  assert.throws(() => Smf.parse(text('MThd').concat([0, 0, 0, 6, 0, 0, 0, 1, 0xE7, 0x28])), /SMPTE/);
  const track = [0, 60, 100, 0, 0xFF, 0x2F, 0];
  assert.throws(() => Smf.parse(text('MThd').concat([0, 0, 0, 6, 0, 0, 0, 1, 0, 96], text('MTrk'), [0, 0, 0, track.length], track)),
    /data byte without a status/);
  assert.deepEqual(vlq(0x0FFFFFFF), [0xFF, 0xFF, 0xFF, 0x7F]);
});

test('smf: a file cut short keeps its events and warns', () => {
  const full = smfBytes([[0, [0x90, 60, 100]], [96, [0x80, 60, 0]], [192, [0x90, 62, 100]]]);
  const cut = full.slice(0, full.length - 6);
  const s = Smf.parse(cut);
  assert.equal(s.tracks[0].length, 2);
  assert.equal(s.warnings.length, 2);
  assert.match(s.warnings[0], /cut short/);
});

test('smf: a track length one byte short only cuts the end-of-track event: no warning', () => {
  const full = smfBytes([[0, [0x90, 60, 100]], [96, [0x80, 60, 0]]]);
  full[21] -= 1;                                    // MTrk length (low byte)
  const s = Smf.parse(full);
  assert.deepEqual(s.warnings, []);
  assert.equal(s.end, full.length - 1);
  assert.equal(s.tracks[0].length, 2);
});
