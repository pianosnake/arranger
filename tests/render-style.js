// Plays a style over a chord progression and writes what the player sends as a MIDI file, to listen to in any
// MIDI player (GarageBand, a SoundFont player) without the page:
//   node arranger/tests/render-style.js <style> "<chords>" <out.mid> [--intro A] [--main A] [--ending A] [--bars N]
// chords: one per bar, '.' repeats the last, '|' between bars is optional: "C Am | F G7 | C". Each chord lasts
// --bars bars (default 1). With --intro / --ending the intro plays first / the ending last.
// The output uses the arranger's channel map (drums on 10, bass 2, chords 3-4, pad 5, phrases 6-8) and starts with
// the voices (GM programs), as the page sends them.
import fs from 'fs';
import path from 'path';
import StyleFiles from '../library/style-files.js';
import StylePlayer from '../play/player.js';
import ChannelMap from '../play/channel-map.js';
import N from '../play/chord-names.js';

const args = process.argv.slice(2);
const opt = (name, def) => { const k = args.indexOf('--' + name); return k >= 0 ? args[k + 1] : def; };
const [file, progression, out] = args.filter((a, k) => !a.startsWith('--') && !(k > 0 && args[k - 1].startsWith('--')));
if (!file || !progression || !out) {
  console.error('usage: node render-style.js <style> "<chords>" <out.mid> [--intro A] [--main A] [--ending A] [--bars N]');
  process.exit(1);
}
const style = StyleFiles.read(new Uint8Array(fs.readFileSync(file)), path.basename(file));
let last = null;
const chords = progression.split(/[\s|]+/).filter(Boolean).map((t) => (t === '.' ? last : (last = N.parseChord(t))));
const barsPer = Number(opt('bars', 1));

let now = 0;
const timers = [];
const sent = [];
const player = new StylePlayer({
  clock: () => now,
  timer: { every: (fn) => { timers.push(fn); return fn; }, cancel: (fn) => { const k = timers.indexOf(fn); if (k >= 0) timers.splice(k, 1); } },
  send: (data, time) => sent.push([time, data.slice()]),
});
player.load(style, new ChannelMap());
const barMs = player.meter.barTicks * player.mspt;
const run = (ms) => { for (let t = 0; t < ms; t += 10) { now += 10; timers.slice().forEach((fn) => fn()); } };

player.setChord(chords[0]);
player.press('main', opt('main', 'A'));
if (opt('intro')) player.press('intro', opt('intro'));
player.start();
// Wait out the intro (the first main starts on a bar line), then one chord per --bars bars.
const t0 = 30;
let introMs = 0;
if (opt('intro') && player.flow.current && player.flow.current.indexOf('intro') === 0) introMs = style.sections[player.flow.current].lengthTicks * player.mspt;
run(t0 + introMs - 60);
chords.forEach((c, k) => {
  player.setChord(c);
  if (k === chords.length - 1 && opt('ending')) { run(barMs * barsPer - 200); player.press('ending', opt('ending')); run(200); }
  else run(barMs * barsPer);
});
if (opt('ending')) run(barMs * 8); else player.stop();
if (player.playing) player.stop();

// Write a format-0 MIDI file: 480 ticks per quarter at the style's tempo.
const PPQ = 480, msPerTick = 60000 / (player.tempo * PPQ);
const vlq = (v) => { const o = [v & 0x7F]; while ((v >>= 7)) o.unshift((v & 0x7F) | 0x80); return o; };
const tempo = Math.round(60000000 / player.tempo);
let track = [0, 0xFF, 0x51, 3, (tempo >> 16) & 0xFF, (tempo >> 8) & 0xFF, tempo & 0xFF,
  0, 0xFF, 0x58, 4, style.timeSig[0], Math.log2(style.timeSig[1]), 24, 8];
let lastTick = 0;
sent.sort((a, b) => a[0] - b[0]).forEach(([time, data]) => {
  const tick = Math.max(lastTick, Math.round(Math.max(0, time) / msPerTick));
  track = track.concat(vlq(tick - lastTick), data);
  lastTick = tick;
});
track = track.concat([0, 0xFF, 0x2F, 0]);
const u32 = (v) => [(v >>> 24) & 0xFF, (v >>> 16) & 0xFF, (v >>> 8) & 0xFF, v & 0xFF];
const bytes = [].concat([0x4D, 0x54, 0x68, 0x64], u32(6), [0, 0, 0, 1, PPQ >> 8, PPQ & 0xFF], [0x4D, 0x54, 0x72, 0x6B], u32(track.length), track);
fs.writeFileSync(out, Buffer.from(bytes));
const notes = sent.filter(([, d]) => (d[0] & 0xF0) === 0x90 && d[2] > 0).length;
console.log(`${style.name}: ${chords.map((c) => N.chordName(c)).join(' ')} -> ${out} (${notes} notes, ${(now / 1000).toFixed(1)} s)`);
