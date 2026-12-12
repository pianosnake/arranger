// Shared helpers for the unit tests: the page's own files, note names and a fake timer.
import fs from 'fs';
import path from 'path';
// lib('player.js'): a page module's default export, by file name, from whichever folder it's in (library/, play/,
// synth/, ui/). They're all imported here first (top-level await), so lib() is synchronous in the tests.
const ROOT = path.join(import.meta.dirname, '../..');
const MODULES = {
  library: null, play: null, synth: ['sf-synth.js'], ui: ['virtual-list.js'],   // not app.js (the page), not sf-load.js
};
const loaded = {};
for (const [dir, only] of Object.entries(MODULES)) {
  for (const f of only || fs.readdirSync(path.join(ROOT, dir)).filter((x) => x.endsWith('.js'))) {
    loaded[f] = (await import(path.join(ROOT, dir, f))).default;
  }
}
const lib = (f) => { if (!(f in loaded)) throw new Error('no page module ' + f); return loaded[f]; };
const ChordNames = lib('chord-names.js'), ChordDetector = lib('chord-detector.js');
const KeyboardInput = lib('keyboard-input.js'), MidiPorts = lib('midi-ports.js');

// A MIDI note from its name, C4 = 60: n('C3') = 48, n('F#2') = 42, n('Bb3') = 58.
function n(name) {
  const m = /^([A-G])([#b]?)(-?\d)$/.exec(name);
  if (!m) throw new Error('bad note ' + name);
  return ChordNames.PC[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + (Number(m[3]) + 1) * 12;
}
// Notes from a string of names: notes('C3 E3 G3') = [48, 52, 55].
const notes = (s) => s.split(/\s+/).filter(Boolean).map(n);
// The name ChordDetector.recognise gives a voicing, '' for none: named('E2 C3 G3') = 'C/E'.
const named = (s) => ChordNames.chordName(ChordDetector.recognise(notes(s)));

// A timer the test moves by hand: advance(ms) runs what became due, in order.
function fakeTimer() {
  let now = 0, seq = 0;
  const due = [];
  return {
    set(fn, ms) { const h = ++seq; due.push({ h, at: now + ms, fn }); return h; },
    clear(h) { const k = due.findIndex((d) => d.h === h); if (k >= 0) due.splice(k, 1); },
    advance(ms) {
      const until = now + ms;
      for (;;) {
        due.sort((a, b) => a.at - b.at);
        if (!due.length || due[0].at > until) break;
        const d = due.shift(); now = d.at; d.fn();
      }
      now = until;
    },
    get pending() { return due.length; },
  };
}

// A fake MIDI port with a way to deliver a message to it.
function fakePort(id, name) {
  return { id, name, onmidimessage: null, receive(data) { if (this.onmidimessage) this.onmidimessage({ data: Uint8Array.from(data) }); } };
}

// ---------- building style files byte by byte ----------
const vlq = (v) => { const out = [v & 0x7F]; while ((v >>= 7)) out.unshift((v & 0x7F) | 0x80); return out; };
const u32 = (v) => [(v >>> 24) & 0xFF, (v >>> 16) & 0xFF, (v >>> 8) & 0xFF, v & 0xFF];
const text = (s) => Array.from(s).map((c) => c.charCodeAt(0));
const chunk = (tag, data) => text(tag).concat(u32(data.length), data);

// A MIDI file from absolute-time events: [tick, bytes]. Meta and SysEx bytes as in a file (FF type len data...).
function smfBytes(events, opts) {
  const o = opts || {};
  const sorted = events.slice().sort((a, b) => a[0] - b[0]);
  let last = 0, track = [];
  sorted.forEach(([tick, bytes]) => { track = track.concat(vlq(tick - last), bytes); last = tick; });
  track = track.concat(vlq(0), [0xFF, 0x2F, 0x00]);
  return chunk('MThd', [0, o.format || 0, 0, 1, (o.ppq || 96) >> 8, (o.ppq || 96) & 0xFF]).concat(chunk('MTrk', track));
}
const meta = (type, data) => [0xFF, type].concat(vlq(data.length), data);
const marker = (s) => meta(0x06, text(s));

// A 27-byte SFF1 Ctab. chordTypes: Yamaha chord indexes that play (default all 34); roots: 12-bit mask.
function ctab(o) {
  const c = new Array(27).fill(0);
  c[0] = o.source - 1;
  text((o.name || 'Part').padEnd(8).slice(0, 8)).forEach((x, k) => { c[1 + k] = x; });
  c[9] = o.dest - 1; c[10] = 1;
  const roots = o.roots == null ? 0xFFF : o.roots;
  c[11] = roots >> 8; c[12] = roots & 0xFF;
  (o.chordTypes || Array.from({ length: 34 }, (_, k) => k)).forEach((i) => { c[17 - (i >> 3)] |= 1 << (i & 7); });
  c[18] = o.sourceRoot || 0; c[19] = o.sourceChord == null ? 2 : o.sourceChord;
  c[20] = o.ntr || 0; c[21] = o.ntt || 0; c[22] = o.highKey == null ? 5 : o.highKey;
  c[23] = o.lowLimit || 0; c[24] = o.highLimit == null ? 127 : o.highLimit; c[25] = o.rtr == null ? 1 : o.rtr;
  return c.concat(o.extra || []);
}
// A 47-byte SFF2 Ctb2: the Ctab fields, then the middle note range 0-127 and its rule at 28-33 (o.ntt is the raw
// byte: bit 0x80 = bass on).
function ctb2(o) {
  const c = ctab(o).slice(0, 20).concat(new Array(27).fill(0));
  c[20] = 0; c[21] = 127;
  [22, 28, 34].forEach((at) => {
    c[at] = o.ntr || 0; c[at + 1] = o.ntt || 0; c[at + 2] = o.highKey == null ? 5 : o.highKey;
    c[at + 3] = o.lowLimit || 0; c[at + 4] = o.highLimit == null ? 127 : o.highLimit; c[at + 5] = o.rtr == null ? 1 : o.rtr;
  });
  return c;
}
// A whole .sty: sections [{ name, bars, notes: [[tick in section, ch, note, vel, dur]] }], casm [{ names: [..], tabs: [ctab opts] }].
function styBytes(o) {
  const ppq = o.ppq || 96, ts = o.timeSig || [4, 4];
  const bar = ts[0] * ppq * 4 / ts[1];
  const us = Math.round(60000000 / (o.tempo || 120));
  const ev = [[0, marker(o.sff || 'SFF1')], [0, marker('SInt')], [0, meta(0x51, [us >> 16, (us >> 8) & 0xFF, us & 0xFF])],
    [0, meta(0x58, [ts[0], Math.log2(ts[1]), 24, 8])]].concat(o.init || []);
  let at = o.initTicks == null ? bar : o.initTicks;
  (o.sections || []).forEach((s) => {
    ev.push([at, marker(s.name)]);
    (s.notes || []).forEach(([t, ch, note, vel, dur]) => {
      ev.push([at + t, [0x90 | (ch - 1), note, vel]]);
      ev.push([at + t + dur, [0x80 | (ch - 1), note, 0]]);
    });
    at += (s.bars || 1) * bar;
  });
  ev.push([at, meta(0x01, text('end'))]);
  let bytes = smfBytes(ev, { ppq });
  if (o.casm) {
    const segs = [].concat.apply([], o.casm.map((seg) => chunk('CSEG',
      chunk('Sdec', text(seg.names.join(','))).concat([].concat.apply([], seg.tabs.map((t) => (t.v2 ? chunk('Ctb2', ctb2(t)) : chunk('Ctab', ctab(t)))))))));
    bytes = bytes.concat(o.gap || [], chunk('CASM', segs));
  }
  return Uint8Array.from(bytes);
}

// The real style files the tests can also read (tests/fixtures/: other people's styles, kept out of git). fixture(f)
// is null when it isn't there; needs(...files) is a test option that skips the test then.
const FIXTURES = path.join(ROOT, 'tests/fixtures');
const fixture = (f) => (fs.existsSync(path.join(FIXTURES, f)) ? new Uint8Array(fs.readFileSync(path.join(FIXTURES, f))) : null);
const needs = (...files) => ({ skip: files.some((f) => !fs.existsSync(path.join(FIXTURES, f))) && 'needs tests/fixtures/ (not in git)' });

// Stand-ins for real styles in the library and backup tests: a named .sty with these sections (default: the 15 of
// a Yamaha style with 4 mains), a tempo and `notes` notes spread over Main A (to make a file of some size).
const SECTIONS_15 = ['Main A', 'Fill In AA', 'Intro C', 'Ending C', 'Main B', 'Fill In BB', 'Fill In BA', 'Intro A', 'Ending A',
  'Main C', 'Fill In CC', 'Intro B', 'Ending B', 'Main D', 'Fill In DD'];
function namedSty(name, o) {
  const opt = o || {};
  const sections = (opt.sections || SECTIONS_15).map((s, k) => ({ name: s, bars: 1,
    notes: k ? [[0, 10, 36, 100, 10]] : Array.from({ length: opt.notes || 8 }, (_, j) => [j % 384, 10 + (j % 4), 36 + (j % 40), 100, 10]) }));
  return styBytes({ tempo: opt.tempo, timeSig: opt.timeSig, init: [[0, meta(0x03, text(name))]], sections });
}
const NOT_A_STYLE = Uint8Array.from(text('Not a style: a text file someone named .sty'));

export { lib, fixture, needs, namedSty, NOT_A_STYLE, ChordNames, ChordDetector, KeyboardInput, MidiPorts, n, notes, named, fakeTimer, fakePort,
  vlq, smfBytes, meta, marker, ctab, ctb2, styBytes, text };
