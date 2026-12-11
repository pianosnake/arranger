// StylePlayer: plays a Style. It schedules MIDI a little ahead of time (send(bytes, timestamp)), asks SectionFlow
// what comes next at every bar line, and moves notes to the chord being held (Transposer). No DOM, no Web MIDI:
// the clock, the timer and the output are passed in, so tests drive it with fakes.
//   new StylePlayer({ clock, timer, send, lookahead, interval, onChange })
//     clock() -> ms (performance.now in the page: the same clock as Web MIDI timestamps)
//     timer: { every(fn, ms) -> handle, cancel(handle) }
//     send(bytes, time)    time in clock ms; the page passes it to MIDIOutput.send
//     lookahead (100 ms): how far ahead events are sent; interval (25 ms): how often it looks
//     onChange()           the section, pending section or playing state changed
//   load(style, channelMap, groups?)   stops, then uses this style (groups: beat grouping, see Meter)
//   changeStyle(style, channelMap, groups?, tempo?)   while playing: the new style takes over at the next bar line,
//                                      straight into its Main A (no intro), at its own tempo (or `tempo`). Stopped:
//                                      the same as load. nextStyle is set until then.
//   start() / stop()
//   press(kind, letter)                the section buttons (SectionFlow.press). A fill or break (FILL, BREAK, or a MAIN
//                                      with auto-fill) pressed during a main cuts in at once: the fill's last bar
//                                      plays from the same place in the bar, and the next main starts at the next bar
//                                      line. Pressed up to an 8th note before a bar line, the whole fill plays from it.
//   setChord(chord)                    the held chord; while playing, sounding notes follow it (each pattern's
//                                      retrigger rule) and patterns that start playing for it come in. A chord
//                                      pressed a little early (up to an 8th note before a beat, SNAP_TICKS) takes
//                                      effect on that beat; one pressed on or after a beat, at once. pendingChord
//                                      holds an early one until its beat.
//   refreshChannel(ch)                 while playing: sends the voices of the parts on channel ch again now (after
//                                      its sound override changed in the channel map)
//   setNoteCeilings({ partId: note })  notes of that part from `note` up (as written) aren't played: Yamaha Mega Voice
//                                      guitars and basses keep strum / fret noises from C7 up, which a GM guitar plays
//                                      as shrill high notes
//   setNoteFloors({ partId: note })    notes of that part below `note` (as written in the pattern) aren't played:
//                                      Roland guitar parts use keys far below a guitar's range for strum / fret
//                                      noises, which a GM guitar plays as very low notes
//   setSoloPercussion(on, withBass)    only the drum parts play, and with withBass the bass too (the others are
//                                      silent until it's turned off); turning it on ends the other parts' sounding
//                                      notes at once. soloPercussion / soloBass: what's on
//   setTempo(bpm)                      quarter notes per minute
//   setVolume(factor)                  the style's overall volume, 0..1.5 (1 = as written): every part's volume
//                                      (CC 7: the style's own, at its start and in its patterns; 100 where it sets none)
//                                      is scaled by it. While playing, every channel of the style gets the new level.
//   position(now) -> { section, tick, bar, pulse, group, first } | null   what is sounding now, for the display
//   forget()                           the output's controllers were reset elsewhere (PANIC): what was sent is
//                                      sent again next time. A program change or controller that sets the value its
//                                      channel already has isn't sent (see flush); start() forgets too.
// Before the first chord only rhythm parts play (as on arranger keyboards).
// Every note-on it sends gets its note-off, also on stop, section changes and chord changes.
// Loaded as a classic script (window.Arranger.StylePlayer) or with require() in Node (tests).
(function () {
  'use strict';
  const isNode = typeof module !== 'undefined' && module.exports;
  const T = isNode ? require('./transposer.js') : window.Arranger.Transposer;
  const Meter = isNode ? require('./meter.js') : window.Arranger.Meter;
  const SectionFlow = isNode ? require('./section-flow.js') : window.Arranger.SectionFlow;
  const N = isNode ? require('./chord-names.js') : window.Arranger.ChordNames;

  const START_DELAY = 30;            // ms between pressing START and the first beat (the voices go out first)
  const VOICE_STEP = 2;              // ms between one part's voice setup and the next (see voices)
  const TAKE_BACK = 1;               // ms: a note-off at least this long after its note-on (see end)
  const BACKSTOP = 30;               // ms: a second note-off this long after a note ended early (see end)
  const BACKSTOP_AHEAD = 100;        // ms: a second note-off is sent this long before its time (sendBackstops)
const RECENT = 60;                 // ms: a note ended this soon after its start gets that second note-off
  const ORDER = { off: 0, ctl: 1, on: 2 };

  // Data bytes are 0-127: some broken style files have controller values above that (expression up to 229, reverb
  // 130, seen in the user's collection 2026-12-01), which would make an invalid message; they're held at 127.
  const d7 = (v) => Math.max(0, Math.min(127, v | 0));
  function eventBytes(ev, ch) {
    const c = ch - 1;
    if (ev.type === 'cc') return ev.cc >= 0 && ev.cc <= 127 ? [0xB0 | c, ev.cc, d7(ev.value)] : null;
    if (ev.type === 'program') return [0xC0 | c, d7(ev.program)];
    if (ev.type === 'pitchBend') return [0xE0 | c, ev.value & 0x7F, (ev.value >> 7) & 0x7F];
    return null;
  }

  class StylePlayer {
    constructor(o) {
      this.clock = o.clock; this.timer = o.timer; this.out = o.send;
      this.lookahead = o.lookahead || 100; this.interval = o.interval || 25;
      this.onChange = o.onChange || (() => {});
      this.style = null; this.flow = null; this.meter = null; this.map = null;
      this.tempo = 120; this.chord = null;
      this.pendingChord = null;      // { chord, time }: pressed early, takes effect on the beat at time
      this.ends = 0;                 // end()'s note-offs, numbered (keepGoing)
      this.backstops = [];           // second note-offs not sent yet: { ch, note, off, time, id } (see backstop)
      this.volume = 1;
      this.floors = {}; this.ceilings = {};
      this.soloPercussion = false; this.soloBass = false;
      this.baseVolume = {};          // channel -> the last CC 7 value the style asked for (before scaling)
      this.playing = false; this.handle = null;
      this.seg = null;               // { section, anchorTick, anchorTime, mspt, time }: the timeline being scheduled
      this.history = [];             // recent segs, for position(): what is sounding now, not what was scheduled
      this.done = 0;                 // ticks of seg.section already scheduled
      this.sounding = [];            // notes sent: { ch, note, src, on, off, pattern }
      // Notes whose note-off is sent too but that haven't started yet (flushOffs sends every off before the horizon):
      // a chord change still turns them into the new chord's. 100 ms ahead that's little, but in the background the
      // player sends 1.5 s ahead and those notes (a samba's short guitar hits) kept the old chord: the change was
      // heard about a second late (2026-11-26).
      this.ahead = [];
    }

    load(style, channelMap, groups) {
      this.stop();
      this.nextStyle = null;
      this.style = style; this.map = channelMap;
      this.parts = {};
      style.parts.forEach((p) => { this.parts[p.id] = p; });
      this.meter = new Meter(style.timeSig[0], style.timeSig[1], style.ppq, groups);
      this.baseVolume = {};
      const keep = this.flow;
      this.flow = new SectionFlow(style.order);
      if (keep) this.flow.autoFill = keep.autoFill;
      this.tempo = style.tempo;
      this.onChange();
    }

    get mspt() { return 60000 / (this.tempo * this.style.ppq); }
    tickToTime(tick) { return this.seg.anchorTime + (tick - this.seg.anchorTick) * this.seg.mspt; }
    timeToTick(time) { return this.seg.anchorTick + (time - this.seg.anchorTime) / this.seg.mspt; }
    newSeg(section, time, fromTick) {
      const tick = fromTick || 0;
      this.seg = { section, anchorTick: tick, anchorTime: time, mspt: this.mspt, time };
      this.history.push(this.seg);
      if (this.history.length > 8) this.history.shift();
      this.done = tick;
    }

    start() {
      if (this.playing || !this.style) return false;
      this.ahead = [];
      this.forget();                 // the output may have been reset or changed since: its voices go out whole
      const first = this.flow.start();
      if (!first) return false;
      const t0 = this.clock() + START_DELAY;
      const batch = [];
      this.voices(t0, batch);
      this.levels(t0 - START_DELAY, batch, true);
      this.neutral(t0 - START_DELAY, batch, true);
      this.history = [];
      this.newSeg(first, t0);
      this.playing = true;
      this.flush(batch);
      this.handle = this.timer.every(() => this.pump(), this.interval);
      this.pump();
      this.onChange();
      return true;
    }

    // pick (optional): { intro, ending } selected before for this style (SectionFlow.select).
    changeStyle(style, channelMap, groups, tempo, pick) {
      if (!this.playing) {
        this.load(style, channelMap, groups);
        if (pick) this.flow.select(pick.intro, pick.ending);
        if (tempo) this.setTempo(tempo);
        return;
      }
      this.nextStyle = { style, map: channelMap, groups, tempo, pick };
      this.onChange();
    }
    // At a bar line: the next style replaces the current one, starting at its Main A.
    applyStyle(next, at, batch) {
      this.nextStyle = null;
      const autoFill = this.flow.autoFill;
      this.style = next.style; this.map = next.map;
      this.parts = {};
      next.style.parts.forEach((p) => { this.parts[p.id] = p; });
      this.meter = new Meter(next.style.timeSig[0], next.style.timeSig[1], next.style.ppq, next.groups);
      this.flow = new SectionFlow(next.style.order);
      this.flow.autoFill = autoFill;
      if (next.pick) this.flow.select(next.pick.intro, next.pick.ending);
      this.flow.press('main', 'A');
      const intro = this.flow.intro;                 // straight into Main A (no intro); the intro stays selected
      this.flow.intro = null;
      const first = this.flow.start();
      this.flow.intro = intro;
      this.tempo = Math.max(20, Math.min(400, next.tempo || next.style.tempo));
      this.voices(at, batch);
      this.levels(at, batch, true);
      this.neutral(at, batch, true);
      if (!first) { this.releaseAll(at, batch); this.playing = false; this.stopAt = at; return false; }
      this.newSeg(first, at);
      return true;
    }

    // Every part's voice setup (bank, program, volume, pan, effects), ahead of the first beat at `at`: it starts
    // START_DELAY before, one part every VOICE_STEP ms, all before `at`. Sent with the first notes and all at once, a
    // style change mid-song crashed bismark bs-16i in AUM (2026-12-09): it loads an instrument per program change.
    voices(at, batch) {
      let t = at - START_DELAY;
      this.style.parts.forEach((p) => {
        const msgs = this.map.voiceMessages(p);
        if (!msgs.length) return;
        msgs.forEach((m) => batch.push({ time: t, kind: 'ctl', data: m }));
        t = Math.min(at - 1, t + VOICE_STEP);
      });
    }

    stop() {
      this.nextStyle = null;
      if (this.pendingChord) { this.chord = this.pendingChord.chord; this.pendingChord = null; }   // pressed: it's the chord now
      if (this.handle != null) { this.timer.cancel(this.handle); this.handle = null; }
      const was = this.playing;
      this.playing = false;
      if (this.flow) this.flow.stop();
      const batch = [];
      this.releaseAll(this.clock(), batch);
      this.ahead = [];
      if (was) this.neutral(this.clock(), batch, true);
      this.flush(batch);
      this.seg = null;
      if (was) this.onChange();
    }

    press(kind, letter) {
      if (!this.flow) return;
      this.flow.press(kind, letter);
      if (this.playing) this.cutIn();
      this.onChange();
    }
    // A fill / break queued during a main starts where scheduling has got to (at most `lookahead` ahead of now),
    // at the same place in the fill's last bar, so it ends on the next bar line. Waiting for the bar line put over a
    // bar between pressing and the next main (2026-11-30). On a bar line, or up to an 8th note before one (too little
    // of the fill would be left), it waits and the whole fill plays from the bar line.
    cutIn() {
      if (this.nextStyle) return;
      const bar = this.meter.barTicks;
      const into = this.done - Math.floor(this.done / bar + 1e-9) * bar;
      if (into < 1 || bar - into <= this.style.ppq / 2) return;
      const id = this.flow.cutIn();
      if (!id) return;
      const sec = this.style.sections[id];
      const from = Math.min(Math.max(0, sec.lengthTicks - bar) + into, sec.lengthTicks);
      const at = this.tickToTime(this.done), batch = [];
      this.flushOffs(at, batch);
      this.cut(at, batch);
      this.neutral(at, batch);
      this.newSeg(id, at, from);
      this.flush(batch);
    }

    setNoteFloors(map) { this.floors = Object.assign({}, map || {}); }
    setNoteCeilings(map) { this.ceilings = Object.assign({}, map || {}); }
    // A channel's sound sent again now (its parts' voices, or the channel's override), e.g. after the override changed.
    // Only while playing: a start sends every voice anyway.
    // A part whose voice has no program (it sets its sound with a program change in its patterns) gets that program
    // change, so turning an override off brings the style's sound back at once, not at its next program change.
    refreshChannel(ch) {
      if (!this.playing || !this.style) return;
      const now = this.clock(), batch = [];
      this.style.parts.forEach((p) => {
        if (this.map.channel(p.id) !== ch) return;
        const msgs = this.map.voiceMessages(p);
        msgs.forEach((m) => batch.push({ time: now, kind: 'ctl', data: m }));
        if (msgs.some((m) => (m[0] & 0xF0) === 0xC0)) return;
        const prog = this.patternProgram(p);
        const f = prog != null && this.map.filter(p, { type: 'program', program: prog });
        if (!f) return;
        const c = ch - 1;
        if (p.role !== 'drums') batch.push({ time: now, kind: 'ctl', data: [0xB0 | c, 0, 0] }, { time: now, kind: 'ctl', data: [0xB0 | c, 32, 0] });
        batch.push({ time: now, kind: 'ctl', data: [0xC0 | c, f.program] });
      });
      this.flush(batch);
    }
    // The program a part's patterns set: in the section playing first, else the first one anywhere in the style.
    patternProgram(part) {
      const first = (id) => {
        const sec = this.style.sections[id], t = sec && sec.tracks[part.id];
        const e = t && t.patterns[0] && t.patterns[0].events.find((x) => x.type === 'program');
        return e ? e.program : null;
      };
      const here = this.seg ? first(this.seg.section) : null;
      if (here != null) return here;
      for (const id of this.style.order) { const p = first(id); if (p != null) return p; }
      return null;
    }
    // Whether a part plays now: SOLO PERCUSSION (drums only) and MIXER's solo (map.audible; a map without it: all).
    audible(part) {
      if (this.soloPercussion && part.role !== 'drums' && !(this.soloBass && part.role === 'bass')) return false;
      return !this.map || !this.map.audible || this.map.audible(part.id);
    }
    setSoloPercussion(on, withBass) {
      this.soloPercussion = !!on;
      this.soloBass = !!on && !!withBass;
      this.silence();
    }
    // Notes of parts that no longer play end now (a solo, SOLO PERCUSSION). Parts coming back play from their next notes.
    silence() {
      if (!this.playing) return;
      const batch = [], now = this.clock();
      this.sounding.slice().forEach((s) => { if (s.part && !this.audible(s.part)) this.end(s, Math.max(now, s.on), batch); });
      this.flush(batch);
    }
    setVolume(factor) {
      const v = Math.max(0, Math.min(1.5, Number(factor)));
      if (!(v >= 0) || v === this.volume) return;
      this.volume = v;
      if (!this.playing) return;
      const batch = [];
      this.levels(this.clock(), batch, false);
      this.flush(batch);
    }
    // CC 7 on each of the style's channels at its base level scaled by the volume. onlyUnset: just the channels the
    // style's voices don't set (they get 100 scaled, so the volume reaches them too; nothing when the volume is 1).
    levels(time, batch, onlyUnset) {
      const done = {};
      this.style.parts.forEach((p) => {
        const ch = this.map.channel(p.id);
        if (!ch || done[ch]) return;
        done[ch] = true;
        const setByVoice = p.voice && p.voice.volume != null && this.map.get(p.id).program;
        if (onlyUnset && (setByVoice || this.volume === 1)) return;
        batch.push({ time, kind: 'ctl', data: [0xB0 | (ch - 1), 7, this.baseVolume[ch] != null ? this.baseVolume[ch] : 100] });
      });
    }

    setTempo(bpm) {
      const b = Math.max(20, Math.min(400, bpm));
      if (this.playing) {                       // the new tempo starts where scheduling has got to
        const at = this.tickToTime(this.done);
        this.tempo = b;
        this.seg = { section: this.seg.section, anchorTick: this.done, anchorTime: at, mspt: this.mspt, time: at };
        this.history.push(this.seg);
      } else this.tempo = b;
    }

    // Chords are usually played a little before the beat they belong to. Applied at once, the end of the old beat
    // played with the new chord, a change between beats (2026-11-26). So a chord pressed up to an 8th note before a
    // beat (a group start, as the beat counter shows: dotted quarters in 6/8) waits for that beat; one pressed on or
    // after a beat changes at once, so a late chord isn't delayed further.
    setChord(chord) {
      this.pendingChord = null;
      const old = this.chord;
      if (!this.playing || !chord || N.sameChord(old, chord)) { this.chord = chord; return; }
      const now = this.clock();
      const tick = Math.max(0, this.timeToTick(now));
      const beat = this.meter.nextBeat(tick);
      if (beat - tick <= this.style.ppq / 2) {
        const time = this.tickToTime(beat);
        if (time > this.tickToTime(this.done)) { this.pendingChord = { chord, time }; return; }   // pump() applies it
        const batch = [];                        // that beat is already scheduled: change from it now
        this.applyChord(chord, time, batch);
        this.flush(batch);
        return;
      }
      const batch = [];
      this.applyChord(chord, now, batch);
      this.flush(batch);
    }
    // The chord changes at time `at` (now, or a beat already scheduled): sounding and scheduled notes follow it,
    // and patterns that didn't play for the old chord come in: their notes already under way (a Roland style's major
    // strings when the chord goes from Dm to G), then the stretch already scheduled ahead.
    applyChord(chord, at, batch) {
      const old = this.chord;
      this.chord = chord;
      this.revoice(at, old, batch);
      const sec = this.style.sections[this.seg.section];
      const from = Math.max(0, this.timeToTick(at));
      const fresh = (pat) => !this.playedFor(pat, old);
      this.enterHeld(sec, from, at, batch, fresh);
      if (from < this.done) this.emit(sec, from, this.done, batch, fresh);
    }
    // The notes of patterns coming in (only(pat)) that started before tick from and are still going: played from now
    // for the time they have left, as re-pitched notes are (more than a 16th, and not for a 'stop' rule).
    enterHeld(sec, from, now, batch, only) {
      const minMs = this.style.ppq / 4 * this.seg.mspt;
      Object.keys(sec.tracks).forEach((pid) => {
        const part = this.parts[pid];
        const ch = part ? this.map.channel(pid) : 0;
        if (!ch || !this.audible(part)) return;
        const boost = this.map.get(pid).velocity, floor = this.floors[pid] || 0, ceil = this.ceilings[pid] || 128;
        sec.tracks[pid].patterns.forEach((pat) => {
          if (!this.playedFor(pat, this.chord) || !only(pat) || pat.rule.retrigger === 'stop') return;
          const loop = pat.loopTicks > 0 && pat.loopTicks < sec.lengthTicks ? pat.loopTicks : sec.lengthTicks;
          const base = Math.floor(from / loop) * loop;
          pat.events.forEach((e) => {
            if (e.type !== 'note' || e.note < floor || e.note >= ceil || e.tick >= loop) return;
            const tick = base + e.tick, end = Math.min(tick + e.duration, base + loop, sec.lengthTicks);
            if (tick >= from || end <= from) return;
            const off = this.tickToTime(end);
            if (off - now < minMs) return;
            const n = T.note(e.note, pat.rule, this.chord);
            const prev = this.sounding.find((s) => s.ch === ch && s.note === n && s.off > now);
            if (prev) this.end(prev, Math.max(now, prev.on), batch);
            const vel = boost ? Math.max(1, Math.min(127, e.velocity + boost)) : e.velocity;
            batch.push({ time: now, kind: 'on', data: [0x90 | (ch - 1), n, vel] });
            this.sounding.push({ ch, note: n, src: e.note, vel, on: now, off, pattern: pat, part });
          });
        });
      });
    }
    playedFor(pat, chord) {
      if (!chord) return T.rhythmOnly(pat.rule);
      return T.plays(pat.when, chord);
    }

    // Notes already sent follow the new chord: a note that changes pitch is ended and, unless its rule says stop,
    // played again at the new pitch for the time it has left (only if that's more than a 16th: short tails just end).
    revoice(now, old, batch) {
      const minMs = this.style.ppq / 4 * this.seg.mspt;
      // Not started yet, already ended (see ahead): ended at its own start (an outbox takes the note back; elsewhere
      // it's a blip) and sent again whole, at the new pitch.
      this.ahead = this.ahead.filter((s) => s.on >= now);
      this.ahead.forEach((s) => {
        if (T.rhythmOnly(s.pattern.rule)) return;
        const plays = T.plays(s.pattern.when, this.chord);
        const n = T.note(s.src, s.pattern.rule, this.chord);
        if (plays && n === s.note) return;
        const id = ++this.ends;
        batch.push({ time: s.on + TAKE_BACK, kind: 'off', data: [0x80 | (s.ch - 1), s.note, 0], ends: id, from: s.on });
        this.backstop(s.ch, s.note, s.on + TAKE_BACK, batch, id);
        if (!plays || s.pattern.rule.retrigger === 'stop') { s.gone = true; return; }
        batch.push({ time: s.on, kind: 'on', data: [0x90 | (s.ch - 1), n, s.vel] }, { time: s.off, kind: 'off', data: [0x80 | (s.ch - 1), n, 0] });
        s.note = n;
      });
      this.ahead = this.ahead.filter((s) => !s.gone);
      this.sounding.slice().forEach((s) => {
        if (s.off <= now || T.rhythmOnly(s.pattern.rule)) return;
        const plays = T.plays(s.pattern.when, this.chord);
        const n = T.note(s.src, s.pattern.rule, this.chord);
        if (plays && n === s.note) return;
        const at = Math.max(now, s.on);
        this.end(s, at, batch);
        if (!plays || s.pattern.rule.retrigger === 'stop') return;
        if (s.on <= now && s.off - at < minMs) return;
        batch.push({ time: at, kind: 'on', data: [0x90 | (s.ch - 1), n, s.vel] });
        this.sounding.push({ ch: s.ch, note: n, src: s.src, vel: s.vel, on: at, off: s.off, pattern: s.pattern, part: s.part });
      });
    }

    // Pitch bend back to the centre, the mod wheel to 0 and the sustain pedal up on the style's channels. A pattern
    // that bends or adds vibrato (Survive Disco's Intro B guitar) sets them back at its end, but not when it's cut short
    // by STOP, a style change or the next section: the channel then stayed bent / wobbling ("a siren") until the page
    // was reloaded; a pedal held down (47 styles use CC 64) left notes ringing. `full` (START, STOP, a style change):
    // the sound shaping some styles send (resonance 71, release 72, attack 73, brightness 74: 130-470 of 4,500 styles)
    // back to the middle too, so it doesn't carry over to the next style or what you play. Not between sections: a
    // section may rely on its style's earlier setting. Values already there aren't sent again (repeats).
    // 71-74 only on a channel a style has actually set them on (shaped): sent to every channel at each START, the
    // Alesis Fusion in GM mode played UK Rock'N's drums "like gunshots" (that style never sends them, 2026-12-03).
    neutral(at, batch, full) {
      const done = {};
      this.style.parts.forEach((p) => {
        const ch = this.map.get(p.id).channel;
        if (!ch || done[ch]) return;
        done[ch] = true;
        const c = ch - 1;
        batch.push({ time: at, kind: 'ctl', data: [0xE0 | c, 0, 64] }, { time: at, kind: 'ctl', data: [0xB0 | c, 1, 0] },
          { time: at, kind: 'ctl', data: [0xB0 | c, 64, 0] });
        if (full) [71, 72, 73, 74].forEach((n) => batch.push({ time: at, kind: 'ctl', data: [0xB0 | c, n, 64], shape: true }));
      });
    }

    // A note-off never goes out at its note-on's own time: at least 1 ms after (TAKE_BACK). Sent at the same time (a
    // note taken back before it starts: a chord change, STOP), the two came out of some MIDI paths in either order;
    // the off first, the note then played to its written end (the tuba of PSR-9000 Polka on Android to the
    // FluidSynth app, chromatic chord changes, 2026-11-27).
    // 1 ms apart wasn't always enough either. MIDIWeb (iPhone) to AUM delivers a message timed ahead a few ms after
    // its time, and one timed now at once: an off sent for a note just starting (taken back, or ended at a chord
    // change right after its start) came out before that note's on, sent ~100 ms before; the note then rang until
    // STOP (Terkisher118's bass, chords pressed just before the beat, 2026-12-06). So:
    //   - a note ended within RECENT of its start gets a second off BACKSTOP after: in order it ends nothing; out of
    //     order, the stray note lasts ~30 ms instead of for good. Not when another note of that pitch on the
    //     channel sounds then (it would cut that one).
    //   - a note ended where a note of the same pitch starts at that moment (the new chord shares the pitch) isn't
    //     ended at all: flush() drops that off and that on, so the note goes on and the new note's off ends it. No
    //     off is left to overtake anything.
    end(s, at, batch) {
      const k = this.sounding.indexOf(s);
      if (k >= 0) this.sounding.splice(k, 1);
      const off = Math.max(at, s.on + TAKE_BACK), id = ++this.ends;
      batch.push({ time: off, kind: 'off', data: [0x80 | (s.ch - 1), s.note, 0], ends: id, from: Math.max(at, s.on) });
      if (off - s.on < RECENT) this.backstop(s.ch, s.note, off, batch, id);
    }
    // A second off is kept here until shortly before its time (sendBackstops), not sent with its note's off: a
    // later chord change can still start that pitch again inside its 30 ms (another note of the pattern turned into
    // it), and an off sent ahead would cut that new note after 30 ms. Seen in the background (2026-12-06, a
    // simulation of Terkisher118 at 1.5 s ahead: bass notes cut short).
    backstop(ch, note, off, batch, id) {
      this.backstops.push({ ch, note, off, time: off + BACKSTOP - TAKE_BACK, id });
    }
    // The second offs due within 100 ms go out, unless a note of that pitch on the channel sounds then. One already
    // past is dropped: that happens in the background, where the timer runs about once a second and the page sends
    // the notes itself, in order (Outbox, or the built-in synth's sequencer), so nothing can overtake anything there.
    sendBackstops(batch, all) {
      if (!this.backstops.length) return;
      const now = this.clock(), until = all ? Infinity : now + BACKSTOP_AHEAD;
      const sounds = (b) => this.sounding.concat(this.ahead).some((x) => x.ch === b.ch && x.note === b.note && x.on <= b.time && x.off > b.off);
      this.backstops = this.backstops.filter((b) => {
        if (b.time > until) return true;
        if (all || (b.time >= now && !sounds(b))) batch.push({ time: b.time, kind: 'off', data: [0x80 | (b.ch - 1), b.note, 0], backstop: b.id });
        return false;
      });
    }
    // end()'s pairs: an off and an on of the same note at the moment the off's note stopped (from). Both go, with
    // that off's backstop.
    keepGoing(batch) {
      const drop = new Set();
      batch.forEach((m) => {
        if (m.ends == null || drop.has(m)) return;
        const on = batch.find((x) => x.kind === 'on' && !drop.has(x) && x.data[0] === (0x90 | (m.data[0] & 0x0F)) &&
          x.data[1] === m.data[1] && Math.abs(x.time - m.from) < 0.01);
        if (!on) return;
        drop.add(m); drop.add(on);
        this.backstops = this.backstops.filter((b) => b.id !== m.ends);
      });
      return drop.size ? batch.filter((m) => !drop.has(m)) : batch;
    }
    releaseAll(at, batch) {
      this.sounding.slice().forEach((s) => this.end(s, Math.max(at, s.on), batch));
    }
    // Notes still sounding past a section change end there.
    cut(at, batch) {
      this.sounding.slice().forEach((s) => { if (s.off > at) this.end(s, Math.max(at, s.on), batch); });
    }

    pump() {
      if (!this.playing) return;
      const horizon = this.clock() + this.lookahead;
      const batch = [];
      const bar = this.meter.barTicks;
      for (let guard = 0; this.playing && guard < 256; guard++) {
        const sec = this.style.sections[this.seg.section];
        const until = this.timeToTick(horizon);
        const boundary = Math.min((Math.floor(this.done / bar + 1e-9) + 1) * bar, sec.lengthTicks);
        // A chord waiting for its beat: schedule up to the beat with the old chord, change there, go on.
        const pc = this.pendingChord;
        if (pc) {
          const at = Math.max(this.done, Math.round(this.timeToTick(pc.time)));
          if (at < Math.min(until, boundary)) {
            this.emit(sec, this.done, at, batch); this.done = at;
            this.pendingChord = null;
            this.applyChord(pc.chord, this.tickToTime(at), batch);
            continue;
          }
        }
        // Already scheduled further than the horizon (the lookahead just went from 1.5 s down to 100 ms: the page came
        // back from the background): nothing to do. Setting done back to the horizon sent the next ~1.4 s again, every
        // note doubled for a second or two, "louder" on coming back (2026-12-06).
        if (until <= this.done) break;
        if (until < boundary) { this.emit(sec, this.done, until, batch); this.done = until; break; }
        this.emit(sec, this.done, boundary, batch);
        this.done = boundary;
        if (this.nextStyle) {                   // a style change takes over at this bar line
          const t = this.tickToTime(boundary);
          this.flushOffs(t, batch);
          this.cut(t, batch);
          if (!this.applyStyle(this.nextStyle, t, batch) && this.handle != null) { this.timer.cancel(this.handle); this.handle = null; }
          continue;
        }
        const ended = boundary >= sec.lengthTicks;
        const next = this.flow.atBar(ended);
        const at = this.tickToTime(boundary);
        if (next === 'stop') {
          this.flushOffs(at, batch);
          this.releaseAll(at, batch);
          this.neutral(at, batch, true);
          this.playing = false;
          if (this.handle != null) { this.timer.cancel(this.handle); this.handle = null; }
          this.stopAt = at;
          break;
        }
        if (next === null && !ended) continue;
        this.flushOffs(at, batch);
        this.cut(at, batch);
        if (next && next !== this.seg.section) this.neutral(at, batch);
        this.newSeg(next || this.seg.section, at);
      }
      this.flushOffs(horizon, batch);
      this.flush(batch);
      if (!this.playing) this.onChange();
      else if (this.lastSection !== this.seg.section || this.lastPending !== this.flow.pending) this.onChange();
      this.lastSection = this.seg ? this.seg.section : null;
      this.lastPending = this.flow.pending;
    }

    // The events of a section between two ticks (from included), for the patterns that play for the chord.
    emit(sec, from, to, batch, only) {
      Object.keys(sec.tracks).forEach((pid) => {
        const part = this.parts[pid];
        const ch = part ? this.map.channel(pid) : 0;
        if (!ch || !this.audible(part)) return;
        const boost = this.map.get(pid).velocity;
        const floor = this.floors[pid] || 0, ceil = this.ceilings[pid] || 128;
        sec.tracks[pid].patterns.forEach((pat) => {
          if (!this.playedFor(pat, this.chord)) return;
          if (only && !only(pat)) return;
          // A pattern shorter than its section (loopTicks) repeats until the section ends; its notes are cut at
          // each repeat and at the section's end.
          const loop = pat.loopTicks > 0 && pat.loopTicks < sec.lengthTicks ? pat.loopTicks : sec.lengthTicks;
          for (let base = Math.floor(from / loop) * loop; base < to && base < sec.lengthTicks; base += loop) {
            pat.events.forEach((e) => {
              const tick = base + e.tick;
              if (e.tick >= loop || tick < from || tick >= to || tick >= sec.lengthTicks) return;
              const time = this.tickToTime(tick);
              if (e.type === 'note') {
                if (e.note < floor || e.note >= ceil) return;
                const n = T.note(e.note, pat.rule, this.chord);
                const prev = this.sounding.find((s) => s.ch === ch && s.note === n && s.off > time);
                if (prev) this.end(prev, Math.max(time, prev.on), batch);
                const end = Math.min(tick + e.duration, base + loop, sec.lengthTicks);
                const vel = boost ? Math.max(1, Math.min(127, e.velocity + boost)) : e.velocity;
                batch.push({ time, kind: 'on', data: [0x90 | (ch - 1), n, vel] });
                this.sounding.push({ ch, note: n, src: e.note, vel, on: time, off: this.tickToTime(end), pattern: pat, part });
              } else {
                const f = this.map.filter(part, e);
                const bytes = f && eventBytes(f, ch);
                if (bytes) batch.push({ time, kind: 'ctl', data: bytes });
              }
            });
          }
        });
      });
    }

    flushOffs(until, batch) {
      const now = this.clock();
      if (this.ahead.length) this.ahead = this.ahead.filter((s) => s.on >= now);   // started: a chord can't change them
      this.sounding.slice().forEach((s) => {
        if (s.off >= until) return;
        this.end(s, s.off, batch);
        if (s.on > now) this.ahead.push(s);
      });
    }

    flush(batch) {
      batch = this.keepGoing(batch);
      this.sendBackstops(batch, !this.playing);   // stopped: the rest go now (nothing sounds any more)
      batch.forEach((m, k) => { m.k = k; });
      batch.sort((a, b) => a.time - b.time || ORDER[a.kind] - ORDER[b.kind] || a.k - b.k);
      batch.forEach((m) => {
        // Volume (CC 7): remember what the style asked for, send it scaled by the style volume.
        if (m.kind === 'ctl' && (m.data[0] & 0xF0) === 0xB0 && m.data[1] === 7) {
          const ch = (m.data[0] & 0x0F) + 1;
          this.baseVolume[ch] = m.data[2];
          if (this.volume !== 1) m.data = [m.data[0], 7, Math.max(0, Math.min(127, Math.round(m.data[2] * this.volume)))];
        }
        if (m.kind === 'ctl' && (m.data[0] & 0xF0) === 0xB0 && m.data[1] >= 71 && m.data[1] <= 74) {
          const k = (m.data[0] & 0x0F) + ':' + m.data[1], shaped = this.shaped || (this.shaped = {});
          if (m.shape) { if (!shaped[k]) return; delete shaped[k]; } else shaped[k] = true;
        }
        if (m.kind === 'ctl' && this.repeats(m.data)) return;
        this.out(m.data, m.time);
      });
    }

    // A program change or controller that sets the value its channel already has (sent since start / forget) is
    // dropped: patterns repeat their voice setup (Polca 1: program, pan, reverb, chorus and expression on every
    // channel, ~110 times each in 30 s, a quarter of all it sends), which only loads a synth (2026-11-28). Always
    // sent: bank select (and the program change after it), data entry and (N)RPN, and the mode messages (120-127;
    // 121 resets the channel's controllers, so they're sent again after it).
    repeats(d) {
      const st = d[0] & 0xF0, ch = d[0] & 0x0F;
      const sent = this.sentCtl || (this.sentCtl = {});
      if (st === 0xC0) {
        const k = ch + ':pc';
        if (sent[k] === d[1]) return true;
        sent[k] = d[1];
        return false;
      }
      if (st !== 0xB0) return false;
      const n = d[1];
      if (n === 0 || n === 32) { delete sent[ch + ':pc']; return false; }
      if (n === 6 || n === 38 || (n >= 96 && n <= 101)) return false;
      if (n >= 120) {
        if (n === 121) Object.keys(sent).forEach((k) => { if (k.indexOf(ch + ':cc') === 0) delete sent[k]; });
        return false;
      }
      const k = ch + ':cc' + n;
      if (sent[k] === d[2]) return true;
      sent[k] = d[2];
      return false;
    }
    forget() { this.sentCtl = {}; }

    position(now) {
      if (!this.history.length || (!this.playing && !(this.stopAt > now))) return null;
      let seg = null;
      for (let k = this.history.length - 1; k >= 0; k--) if (this.history[k].time <= now) { seg = this.history[k]; break; }
      if (!seg) return null;
      const tick = seg.anchorTick + (now - seg.anchorTime) / seg.mspt;
      return Object.assign({ section: seg.section, tick }, this.meter.position(tick));
    }
  }
  StylePlayer.eventBytes = eventBytes;

  if (isNode) module.exports = StylePlayer;
  else (window.Arranger = window.Arranger || {}).StylePlayer = StylePlayer;
}());
