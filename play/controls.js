// Controls: the arranger's buttons played from other MIDI devices (a foot switch, pads, a controller). No DOM.
//   new Controls(saved, { onAction(action), onLearn(action, assignment), holdMs, doubleMs, timer: { set, clear } })
//   ACTIONS                 [{ id, name }]: start, immediate stop, ending (the selected one, then stop), start/ending
//                           (the space bar's), play / next var (starts; while playing, the next main), intros, mains, previous /
//                           next main variation, fill, break, break / fill (the fill when the
//                           style has no break), endings, sync start, solo percussion (drums only; and bass:
//                           each press turns it on / off, it latches), auto fill, tap tempo, tempo down / up
//   Each device (input port) has its own assignments, and they all work at once: an action can be on a foot switch
//   and on a pad controller. A device keeps them while it's unplugged. port null: any device.
//   get(id, port) / all(id, port) / assign(id, a) / remove(id, a) / clear(id, port) / setGesture(id, port, g) / toJSON()
//     assignment { port: { id, name, nth } | null (any port), channel: 1-16 | 0 (any), type: 'cc' | 'note' | 'pc',
//                  number, gesture: 'double' | 'hold' (left out: a plain press), invert: true (a reversed CC pedal) }
//     An action can have several switches on one device (a pedal and a button that both come in on AUM's one input).
//     get(id, port): that device's first assignment of the action (port undefined: any device); all(): every one.
//     assign adds a switch to the action, or replaces the one on the same device, kind, channel and number (learning
//     the same switch again). remove(id, a): that one switch. clear(id, port): that device's (undefined: all).
//     setGesture: the gesture of all the action's switches on that device (one menu per action).
//     toJSON(): [{ action, port, channel, type, number }]; the constructor also reads the older { action: assignment }
//   devices()               the ports that have assignments (null for any port), in the order first assigned
//   sameDevice(a, b)        two saved ports are the same device (null = any port: only the same as null)
//   handle(data, port) -> true when the message belongs to an assignment (it is used up: the keyboard and the
//                         chord detector never see it)
//     cc:   a press is the value going up past 64, a release going back below it. A reversed (normally closed)
//           pedal sends 127 when let go and 0 when pressed: its assignment has invert, and the other way round counts.
//     note: a press is the note-on, a release its note-off.
//     pc:   a press, with no release (so it can't be held).
//   Gestures: one switch can have an action for each of PRESS, DOUBLE (two presses within doubleMs, 300 ms) and
//   HOLD (down for holdMs, 500 ms; it fires while still down). A switch with only PRESS actions fires on the press,
//   at once. With a HOLD action its press fires on a short release; with a DOUBLE action its press waits until no
//   second press came. So the extra gestures make that one switch's plain press a little later, no other switch's.
//   learn(id, anyPort, gesture)  the next CC (value above 0), note-on or program change on any port becomes the
//                           assignment for the device it came from, with its channel (anyPort: for any device), as
//                           that gesture. A CC that goes to 0 first and then up past 64 is a reversed pedal (pressed,
//                           then let go): it's learnt on the release, with invert. A CC at 0 alone learns nothing.
//                           cancelLearn(); learning = the id or null.
//   describe(a)             'CC 64 · ch 1' for the settings (the gesture is shown apart: GESTURES [{ id, name }])
//   conflicts(port)         { actionId: true } for assignments that share a switch and gesture with another action (port given:
//                           only that device's assignments are marked)
// Loaded as a classic script (window.Arranger.Controls) or with require() in Node (tests).
(function () {
  'use strict';

  const ACTIONS = [
    { id: 'start', name: 'Start' }, { id: 'stop', name: 'Immediate Stop' }, { id: 'ending', name: 'End' }, { id: 'startEnding', name: 'Start; End' },
    { id: 'playNext', name: 'Start; Next Var' },
    { id: 'introA', name: 'Intro A' }, { id: 'introB', name: 'Intro B' }, { id: 'introC', name: 'Intro C' },
    { id: 'mainA', name: 'Main A' }, { id: 'mainB', name: 'Main B' }, { id: 'mainC', name: 'Main C' }, { id: 'mainD', name: 'Main D' },
    { id: 'prevMain', name: 'Prev. Main Var' }, { id: 'nextMain', name: 'Next Main Var' },
    { id: 'fill', name: 'Fill' }, { id: 'break', name: 'Break' }, { id: 'breakFill', name: 'Break; Fill' },
    { id: 'endingA', name: 'End A' }, { id: 'endingB', name: 'End B' }, { id: 'endingC', name: 'End C' },
    { id: 'syncStart', name: 'Sync Start' }, { id: 'soloPerc', name: 'Solo Percussion' },
    { id: 'soloPercBass', name: 'Solo Percussion and Bass' },
    { id: 'tapTempo', name: 'Tap Tempo' }, { id: 'tempoDown', name: 'Tempo down' }, { id: 'tempoUp', name: 'Tempo up' },
  ];
  const GESTURES = [{ id: 'press', name: 'Press' }, { id: 'double', name: 'Double' }, { id: 'hold', name: 'Hold' }];
  const gestureOf = (a) => (a && (a.gesture === 'double' || a.gesture === 'hold') ? a.gesture : 'press');
  const RENAMED = { startStop: 'start' };   // saved before START / STOP were split (2026-12-09)
  const BY_ID = {};
  ACTIONS.forEach((a) => { BY_ID[a.id] = a; });

  // A control's port: by id (compared as text: some browsers give numbers), or by name when it was saved without one.
  const samePort = (want, port) => !want || (port && ((want.id && port.id != null && String(want.id) === String(port.id)) || (!want.id && want.name === port.name)));
  const copy = (a) => JSON.parse(JSON.stringify(a));
  // Two saved ports are the same device: by id when both have one, else by name (and position among ports of that
  // name, when both know it). null is any port.
  function sameDevice(a, b) {
    if (!a || !b) return !a && !b;
    if (a.id && b.id) return String(a.id) === String(b.id);
    return a.name === b.name && (a.nth == null || b.nth == null || a.nth === b.nth);
  }
  const strip = (a) => {   // latch: gone
    const o = copy(a); delete o.action; delete o.latch; if (o.port === undefined) o.port = null;
    if (gestureOf(o) === 'press') delete o.gesture;
    if (!o.invert) delete o.invert;
    return o;
  };

  class Controls {
    constructor(saved, on) {
      this.on = on || {};
      this.list = [];               // { action, port, channel, type, number }, in the order assigned
      const known = (id) => RENAMED[id] || id;
      if (Array.isArray(saved)) saved.forEach((a) => { if (a && BY_ID[known(a.action)]) this.assign(known(a.action), a); });
      else if (saved) Object.keys(saved).forEach((id) => { if (BY_ID[known(id)] && saved[id]) this.assign(known(id), saved[id]); });
      this.learning = null;
      this.learnAny = false;
      this.high = {};               // 'port:cc:channel:number' -> its last value was >= 64
      this.sw = {};
      this.learnLow = {};           // while learning: CCs seen at 0 (a reversed pedal being pressed)                 // the same key -> a switch waiting to tell press, double and hold apart
      this.holdMs = this.on.holdMs || 500;
      this.doubleMs = this.on.doubleMs || 300;
      this.timer = this.on.timer || { set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h) };
    }
    find(id, port) { return this.list.findIndex((a) => a.action === id && (port === undefined || sameDevice(a.port, port))); }
    get(id, port) {
      const k = this.find(id, port);
      return k < 0 ? null : strip(this.list[k]);
    }
    all(id, port) { return this.list.filter((a) => a.action === id && (port === undefined || sameDevice(a.port, port))).map(strip); }
    // The same switch: device, kind, channel and number.
    sameSwitch(a, b) { return sameDevice(a.port, b.port) && a.type === b.type && a.number === b.number && (a.channel || 0) === (b.channel || 0); }
    assign(id, a) {
      if (!BY_ID[id]) return;
      const item = Object.assign(strip(a), { action: id });
      const k = this.list.findIndex((x) => x.action === id && this.sameSwitch(x, item));
      if (k >= 0) this.list[k] = item; else this.list.push(item);
    }
    remove(id, a) { this.list = this.list.filter((x) => !(x.action === id && this.sameSwitch(x, strip(a)))); }
    setGesture(id, port, gesture) {
      this.list.forEach((x) => {
        if (x.action !== id || !sameDevice(x.port, port)) return;
        if (gestureOf({ gesture }) === 'press') delete x.gesture; else x.gesture = gesture;
      });
    }
    clear(id, port) { this.list = this.list.filter((a) => !(a.action === id && (port === undefined || sameDevice(a.port, port)))); }
    toJSON() { return copy(this.list); }
    devices() {
      const out = [];
      this.list.forEach((a) => { if (!out.some((p) => sameDevice(p, a.port))) out.push(a.port ? copy(a.port) : null); });
      return out;
    }
    // The actions whose assignment overlaps another's: the same kind (CC, note, program change) and number, on
    // channels and ports that can meet (any channel / any port overlaps every one). One press would fire them all.
    conflicts(port) {
      const out = {}, l = this.list;
      const meet = (p, q) => !p || !q || sameDevice(p, q) || (!!p.name && p.name === q.name && !(p.id && q.id));
      const mark = (a) => { if (port === undefined || sameDevice(a.port, port)) out[a.action] = true; };
      for (let i = 0; i < l.length; i++) {
        for (let j = i + 1; j < l.length; j++) {
          const a = l[i], b = l[j];
          if (a.action === b.action || a.type !== b.type || a.number !== b.number) continue;
          if (gestureOf(a) !== gestureOf(b)) continue;
          if (a.channel && b.channel && a.channel !== b.channel) continue;
          if (!meet(a.port, b.port)) continue;
          mark(a); mark(b);
        }
      }
      return out;
    }
    learn(id, anyPort, gesture) { this.learning = BY_ID[id] ? id : null; this.learnAny = !!anyPort; this.learnGesture = gestureOf({ gesture }); this.learnLow = {}; }
    cancelLearn() { this.learning = null; }

    handle(data, port) {
      if (!data || data.length < 2) return false;
      const status = data[0];
      if (status < 0x80 || status >= 0xF0) return false;
      const type = status & 0xF0, ch = (status & 0x0F) + 1;
      const kind = type === 0xB0 ? 'cc' : (type === 0x90 || type === 0x80) ? 'note' : type === 0xC0 ? 'pc' : null;
      if (!kind) return false;
      const number = data[1], value = data.length > 2 ? data[2] : 0;
      const isOn = kind === 'pc' || (kind === 'note' && type === 0x90 && value > 0) || (kind === 'cc' && value > 0);

      const swKey = [port ? port.id : '', kind, ch, number].join(':');
      if (this.learning && kind === 'cc' && value === 0) this.learnLow[swKey] = true;
      if (this.learning && isOn) {
        const id = this.learning;
        const a = { port: port && !this.learnAny ? { id: port.id == null ? '' : String(port.id), name: port.name } : null, channel: ch, type: kind, number };
        if (this.learnGesture !== 'press') a.gesture = this.learnGesture;
        const inverted = kind === 'cc' && value >= 64 && !!this.learnLow[swKey];
        if (inverted) a.invert = true;
        this.assign(id, a);
        this.learning = null;
        this.learnLow = {};
        if (kind === 'cc') this.high[swKey] = !inverted;   // a reversed pedal was just let go: up
        if (this.on.onLearn) this.on.onLearn(id, copy(a));
        return true;
      }

      // A switch's state is read once per message, so several actions on one control all see the press. high: down.
      let used = false, inv = false;
      const by = { press: [], double: [], hold: [] };    // an action twice (this device and any device) fires once
      this.list.forEach((a) => {
        if (a.type !== kind || a.number !== number) return;
        if (a.channel && a.channel !== ch) return;
        if (!samePort(a.port, port)) return;
        used = true;
        if (a.invert) inv = true;
        const g = gestureOf(a);
        if (kind === 'pc' && g === 'hold') return;          // a program change has no release: it can't be held
        if (by[g].indexOf(a.action) < 0) by[g].push(a.action);
      });
      if (!used) return false;
      const wasHigh = !!this.high[swKey], nowHigh = inv ? value < 64 : value >= 64;
      if (kind === 'cc') this.high[swKey] = nowHigh;
      const press = kind === 'cc' ? nowHigh && !wasHigh : kind === 'note' ? isOn : true;
      const release = kind === 'cc' ? !nowHigh && wasHigh : kind === 'note' && !isOn;
      if (press) this.pressed(swKey, by);
      else if (release) this.released(swKey);
      return true;
    }
    // A switch goes down: a second press in time is a double; with nothing but PRESS actions they fire now; with HOLD
    // actions a timer fires them if it stays down; with only DOUBLE besides, the press waits out the double window.
    pressed(key, by) {
      const s = this.sw[key];
      if (s && s.waiting) { this.timer.clear(s.waiting); delete this.sw[key]; this.fireAll(s.by.double); return; }
      if (s && s.holding) this.timer.clear(s.holding);
      delete this.sw[key];
      if (!by.double.length && !by.hold.length) { this.fireAll(by.press); return; }
      const t = this.sw[key] = { by, down: true, holding: null, waiting: null, held: false };
      if (by.hold.length) t.holding = this.timer.set(() => { t.holding = null; t.held = true; this.fireAll(by.hold); }, this.holdMs);
      else this.waitDouble(key, t);
    }
    // It comes up: after a HOLD nothing more; a short press fires its PRESS actions, or waits for a double.
    released(key) {
      const s = this.sw[key];
      if (!s || !s.down) return;
      s.down = false;
      if (s.holding) { this.timer.clear(s.holding); s.holding = null; }
      if (s.held) { delete this.sw[key]; return; }
      if (s.by.double.length) { if (!s.waiting) this.waitDouble(key, s); return; }
      delete this.sw[key];
      this.fireAll(s.by.press);
    }
    waitDouble(key, s) {
      s.waiting = this.timer.set(() => {
        s.waiting = null;
        if (this.sw[key] === s) delete this.sw[key];        // still down: its release is ignored
        this.fireAll(s.by.press);
      }, this.doubleMs);
    }
    fireAll(ids) { ids.forEach((id) => this.fire(id)); }
    fire(id) { if (this.on.onAction) this.on.onAction(id); }

    static describe(a) {
      if (!a) return '—';
      const what = a.type === 'cc' ? `CC ${a.number}` : a.type === 'pc' ? `PC ${a.number + 1}` : `Note ${a.number}`;
      return `${what} · ${a.channel ? 'ch ' + a.channel : 'any ch'}${a.invert ? ' · reversed' : ''}`;
    }
  }
  Controls.ACTIONS = ACTIONS;
  Controls.sameDevice = sameDevice;
  Controls.GESTURES = GESTURES;

  // TapTempo: tap(time ms) -> quarter notes per minute from the last taps (up to 4 intervals), or null for the
  // first tap. A gap of more than 2 s starts over.
  class TapTempo {
    constructor() { this.times = []; }
    tap(t) {
      const last = this.times[this.times.length - 1];
      if (last != null && t - last > 2000) this.times = [];
      this.times.push(t);
      if (this.times.length > 5) this.times.shift();
      if (this.times.length < 2) return null;
      const span = this.times[this.times.length - 1] - this.times[0];
      return Math.round(60000 / (span / (this.times.length - 1)));
    }
  }
  Controls.TapTempo = TapTempo;

  if (typeof module !== 'undefined' && module.exports) module.exports = Controls;
  else (window.Arranger = window.Arranger || {}).Controls = Controls;
}());
