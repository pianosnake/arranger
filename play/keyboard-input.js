// KeyboardInput: the keyboard's MIDI messages, split into the left hand (chords) and the right hand.
//   handle(data)   one MIDI message (array of bytes). Returns true if it was the keyboard's (right channel).
//                  Notes below `split` go to lower.noteOn / noteOff; the rest, and every other channel message
//                  (sustain, bend, ...), go to upper(data), for the right-hand pass-through. A note-off goes where
//                  its note-on went, even if the split moved in between, so nothing hangs. CC 123 / 120 (all notes
//                  off / all sound off) also release the left hand.
//   channel        the chord channel: 1-16, or 0 = any (omni)
//   bassChannel    1-16, or 0 = off. Its notes, whatever octave they come in, join the left hand as the chord's
//                  lowest note (sent as octave 0, C0-B0): a Roland accordion sends its bass buttons apart from the chord
//                  buttons, and an octave above them (E bass + Gm buttons = Em7b5, not Gm6). Off when it's the chord
//                  channel. Its other messages are treated as before (the chord channel's, or not the keyboard's).
//   split          the lowest right-hand note (MIDI number); default 55 (G3, C4 = 60)
//   learn()        the next key pressed becomes the split (and isn't played); onSplit(note) is called
// An ES module (export default KeyboardInput), also imported by the Node tests.

class KeyboardInput {
  constructor(opts) {
    const o = opts || {};
    this.channel = o.channel || 0;
    this.bassChannel = o.bassChannel || 0;
    this.bassDown = {};    // bass-channel note -> the note sent to the left hand, for the ones held now
    this.split = o.split == null ? 55 : o.split;
    this.lower = o.lower || { noteOn() {}, noteOff() {}, allOff() {} };
    this.upper = o.upper || (() => {});
    this.onSplit = o.onSplit || (() => {});
    this.learning = false;
    this.down = {};        // note -> 'lower' | 'upper' | 'learn', for the notes held now
  }
  learn() { this.learning = true; }
  cancelLearn() { this.learning = false; }

  handle(data) {
    if (!data || !data.length) return false;
    const status = data[0];
    if (status < 0x80 || status >= 0xF0) return false;
    if (this.bass(data)) return true;
    if (this.channel && (status & 0x0F) + 1 !== this.channel) return false;
    const type = status & 0xF0, note = data[1];
    if (type === 0x90 && data[2] > 0) {
      if (this.learning) {
        this.learning = false; this.split = note; this.down[note] = 'learn';
        this.onSplit(note);
      } else if (note < this.split) { this.down[note] = 'lower'; this.lower.noteOn(note); }
      else { this.down[note] = 'upper'; this.upper(data); }
      return true;
    }
    if (type === 0x80 || type === 0x90) {
      const went = this.down[note] || (note < this.split ? 'lower' : 'upper');
      delete this.down[note];
      if (went === 'lower') this.lower.noteOff(note);
      else if (went === 'upper') this.upper(data);
      return true;
    }
    if (type === 0xB0 && (data[1] === 123 || data[1] === 120)) {
      Object.keys(this.down).forEach((n) => { if (this.down[n] === 'lower') delete this.down[n]; });
      this.bassDown = {};
      if (this.lower.allOff) this.lower.allOff();
    }
    this.upper(data);
    return true;
  }

  // A note on the bass channel: to the left hand as the lowest note (its pitch class in octave 0). True if it was one.
  bass(data) {
    const ch = (data[0] & 0x0F) + 1, type = data[0] & 0xF0, note = data[1];
    if (!this.bassChannel || ch !== this.bassChannel || ch === this.channel) return false;
    if (type === 0x90 && data[2] > 0) {
      if (this.bassDown[note] != null) return true;
      this.bassDown[note] = 12 + (note % 12);
      this.lower.noteOn(this.bassDown[note]);
      return true;
    }
    if (type === 0x80 || type === 0x90) {
      if (this.bassDown[note] != null) { this.lower.noteOff(this.bassDown[note]); delete this.bassDown[note]; }
      return true;
    }
    return false;
  }
}
export default KeyboardInput;
