# Tests

Unit tests for the arranger's classes. They run in plain Node 24 (`.nvmrc`; `nvm use` in arranger/), with no browser:

```sh
npm test            # in arranger/ (node --test tests/unit/*.test.js)
```

The page's files are ES modules (`export default ChordDetector`), so the tests import the same files the page does
(`lib('chord-detector.js')` in `unit/helpers.js`).

| File | Covers |
|---|---|
| `unit/chords.test.js` | `ChordNames`: spelling, parsing, the type table. `ChordDetector.recognise`: root position, 1-2 keys, 7ths without the 5th, inversions, ambiguous sets (C6 / Am7), slash chords. `ChordDetector`: rolled chords settling into one change, chord latch (memory) on and off, quick stabs, adding a key, unknown notes, all-off |
| `unit/input.test.js` | `KeyboardInput`: the split, channel filter and omni, note-offs following their note-on when the split moves, split learn, sustain/bend to the right hand, all notes off. `MidiPorts`: picking ports by id / name / pattern, `InputHub` routing, priority, consuming, ports going away |
| `unit/smf.test.js` | `Smf`: deltas, running status, meta and SysEx, files that aren't MIDI, SMPTE, files cut short, a track length one byte short |
| `unit/sty.test.js` | `StyReader`: sections from markers, note pairing, CASM sources to parts, chord mute / note mute, rules, CASM a byte late, long Ctabs, time signature and voices, odd meters, non-styles, SFF2. Real fixtures: Bebop, Disco, Zorba and one per odd layout. Optional: the whole collection |
| `unit/playback.test.js` | `Meter`: bar lengths and beat groups in 4/4 .. 18/4 and odd meters. `Transposer`: drums, chord / bass / bypass / melody / minor NTTs, root fixed, high key, limits, which patterns play. `SectionFlow`: intro, auto-fill, fills, breaks, endings, two-main styles, missing sections. `ChannelMap`: defaults, voices for GM, program changes off, mute. `StylePlayer` on a fake clock: timing, rhythm before the first chord, re-pitching held notes, late chords, fills cutting in mid-bar, other section changes on bar lines, 7/8, tempo changes, style changes, Bebop through intro, main and ending with every note ended |
| `unit/backup.test.js` | `LibraryBackup` and `Zip`: the backup zip (library.json + files in folders), restoring into an empty library (favourites, settings, dates), into one that has some of the styles, a plain deflated style pack with Mac extras, bad zips, same-named files |
| `unit/controls.test.js` | `Controls`: CC presses and releases, latching pedals, matching by port / channel / number, notes and program changes, two actions on one switch, MIDI learn, saved assignments. Per device: each device's own assignments working at once, clearing one device's, older saves, learning for the device pressed or any device, conflicts for one device. Gestures: PRESS at once when alone, PRESS + HOLD, PRESS + DOUBLE, all three on notes, program changes (no HOLD), learning a gesture, a clash only on the same gesture. `TapTempo` |
| `unit/stl.test.js` | `StlReader`: header, sections from slots, families as patterns, Advanced only when it differs, program / CC / pitch bend / steps / ties / lists that run into other data, non-Roland files. Real fixtures in 3/4, 7/8, 7/16, 9/8 and over 64 KB; minor patterns being minor; a Roland style through the player. STH: recognised by content, sections, instrument order, 7/8, Advanced-only styles. Optional: the whole collection |
| `unit/outbox.test.js` | `Outbox`: due messages in time order, take-backs (same time or 1 ms after), STOP, coming back late |
| `unit/synth.test.js` | `SoundFontSynth`: MIDI bytes to sequencer events; a note-off at its own note-on's tick moved just after it (FluidSynth runs offs first), a re-struck key kept off-then-on |
| `unit/virtual-list.test.js` | `VirtualList.range`: header and row offsets, only the rows in view and a margin drawn at the top, middle and end of 5,000, an empty list, scrolled past the end |
| `unit/library.test.js` | `StyleLibrary`: duplicates by content, bad files, addMany, search / favourites / meters, settings across reopening, the localStorage backend and a full storage, falling back from a broken IndexedDB |

`unit/helpers.js` has note names (`n('C3')`, `notes('C3 E3 G3')`), a fake timer, fake MIDI ports and `styBytes()`,
which builds a `.sty` file (sections, notes, CASM Ctabs) byte by byte.

## Style files

The tests in git build the style files they need byte by byte (`styBytes()`, `namedSty()` in `unit/helpers.js`,
`stlBytes()` in `unit/stl.test.js`), including the odd layouts found in real files: a CASM a byte late, long Ctabs,
`Sint`, no CASM, ppq 480 and 1920, odd meters, Roland lists that run into other data, Advanced sections. The library
and backup tests use stand-ins with the names, sections and sizes they need.

Real style files are other people's, so they aren't in git. When `fixtures/` is there (on the Mac it is), more tests
read them: Yamaha files (`fixtures/sty/`: Bebop, Disco, Zorba, Sha-lala, Detroit_ty and one per odd layout), Roland
EM files (`fixtures/stl/`, from github.com/rumenvasilev/roland-em-styles) and Roland STH files (`fixtures/sth/`).
Without it, those tests are skipped (`needs tests/fixtures/`).

A whole folder of styles can be read too:

```sh
ARRANGER_STYLES="/path/to/styles" npm test
```

`node arranger/tests/render-style.js <style> "Dm7 G7 C ." out.mid [--intro A] [--main B] [--ending A]` plays a
style over a chord progression (one chord per bar) and writes what the player sends as a MIDI file to listen to.

`node arranger/tests/dump-style.js <file>` prints what the reader makes of a style (sections, patterns, rules,
`--events` for the notes). Given a folder, it prints one line per file and lists the files that fail.
