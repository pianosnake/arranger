// Controls: the arranger's buttons played from other MIDI devices (a foot switch, pads, a controller). No DOM.
//   new Controls(saved, { onAction(action), onLearn(action, assignment) })
//   ACTIONS                 [{ id, name }]: start/stop, start/ending (the space bar's), intros, mains, previous /
//                           next main variation, fill, break, endings, sync start, solo percussion (drums only:
//                           each press turns it on / off, it latches), auto fill, tap tempo, tempo down / up
//   Each device (input port) has its own assignments, and they all work at once: an action can be on a foot switch
//   and on a pad controller. A device keeps them while it's unplugged. port null: any device.
//   get(id, port) / assign(id, a) / clear(id, port) / toJSON()
//     assignment { port: { id, name, nth } | null (any port), channel: 1-16 | 0 (any), type: 'cc' | 'note' | 'pc',
//                  number }
//     get(id, port): that device's assignment of the action (port undefined: the first one, any device).
//     assign replaces the action's assignment on the same device. clear(id, port): that device's (undefined: all).
//     toJSON(): [{ action, port, channel, type, number }]; the constructor also reads the older { action: assignment }
//   devices()               the ports that have assignments (null for any port), in the order first assigned
//   sameDevice(a, b)        two saved ports are the same device (null = any port: only the same as null)
//   handle(data, port) -> true when the message belongs to an assignment (it is used up: the keyboard and the
//                         chord detector never see it)
//     cc:   fires when the value goes up past 64 (a momentary switch's press; its release is ignored).
//     note: fires on note-on; its note-off is used up too.
//     pc:   fires on that program change.
//   learn(id, anyPort)      the next CC (value above 0), note-on or program change on any port becomes the
//                           assignment for the device it came from, with its channel (anyPort: for any device).
//                           cancelLearn(); learning = the id or null.
//   describe(a)             'CC 64 · ch 1' for the settings
//   conflicts(port)         { actionId: true } for assignments that share a switch with another action (port given:
//                           only that device's assignments are marked)
// Loaded as a classic script (window.Arranger.Controls) or with require() in Node (tests).
(function () {
  'use strict';

  const ACTIONS = [
    { id: 'startStop', name: 'Start / Stop' }, { id: 'startEnding', name: 'Start / Ending' },
    { id: 'introA', name: 'Intro A' }, { id: 'introB', name: 'Intro B' }, { id: 'introC', name: 'Intro C' },
    { id: 'mainA', name: 'Main A' }, { id: 'mainB', name: 'Main B' }, { id: 'mainC', name: 'Main C' }, { id: 'mainD', name: 'Main D' },
    { id: 'prevMain', name: 'Prev. Main Var' }, { id: 'nextMain', name: 'Next Main Var' },
    { id: 'fill', name: 'Fill' }, { id: 'break', name: 'Break' },
    { id: 'endingA', name: 'Ending A' }, { id: 'endingB', name: 'Ending B' }, { id: 'endingC', name: 'Ending C' },
    { id: 'syncStart', name: 'Sync Start' }, { id: 'soloPerc', name: 'Solo Percussion' }, { id: 'autoFill', name: 'Auto Fill' },
    { id: 'tapTempo', name: 'Tap Tempo' }, { id: 'tempoDown', name: 'Tempo down' }, { id: 'tempoUp', name: 'Tempo up' },
  ];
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
  const strip = (a) => { const o = copy(a); delete o.action; delete o.latch; if (o.port === undefined) o.port = null; return o; };   // latch: gone

  class Controls {
    constructor(saved, on) {
      this.on = on || {};
      this.list = [];               // { action, port, channel, type, number }, in the order assigned
      if (Array.isArray(saved)) saved.forEach((a) => { if (a && BY_ID[a.action]) this.assign(a.action, a); });
      else if (saved) Object.keys(saved).forEach((id) => { if (BY_ID[id] && saved[id]) this.assign(id, saved[id]); });
      this.learning = null;
      this.learnAny = false;
      this.high = {};               // 'port:cc:channel:number' -> its last value was >= 64
    }
    find(id, port) { return this.list.findIndex((a) => a.action === id && (port === undefined || sameDevice(a.port, port))); }
    get(id, port) {
      const k = this.find(id, port);
      return k < 0 ? null : strip(this.list[k]);
    }
    assign(id, a) {
      if (!BY_ID[id]) return;
      const item = Object.assign(strip(a), { action: id });
      const k = this.find(id, item.port);
      if (k >= 0) this.list[k] = item; else this.list.push(item);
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
          if (a.channel && b.channel && a.channel !== b.channel) continue;
          if (!meet(a.port, b.port)) continue;
          mark(a); mark(b);
        }
      }
      return out;
    }
    learn(id, anyPort) { this.learning = BY_ID[id] ? id : null; this.learnAny = !!anyPort; }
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

      if (this.learning && isOn) {
        const id = this.learning;
        const a = { port: port && !this.learnAny ? { id: port.id == null ? '' : String(port.id), name: port.name } : null, channel: ch, type: kind, number };
        this.assign(id, a);
        this.learning = null;
        if (kind === 'cc') this.high[[port ? port.id : '', kind, ch, number].join(':')] = value >= 64;
        if (this.on.onLearn) this.on.onLearn(id, copy(a));
        return true;
      }

      // A switch's state is read once per message, so several actions on one control all see the press.
      const swKey = [port ? port.id : '', kind, ch, number].join(':');
      const wasHigh = !!this.high[swKey], nowHigh = value >= 64;
      let used = false;
      const fired = {};             // an action on this switch twice (this device and any device) fires once
      this.list.forEach((a) => {
        if (a.type !== kind || a.number !== number) return;
        if (a.channel && a.channel !== ch) return;
        if (!samePort(a.port, port)) return;
        used = true;
        if (fired[a.action]) return;
        const go = kind === 'cc' ? nowHigh && !wasHigh : kind === 'note' ? isOn : true;
        if (go) { fired[a.action] = true; this.fire(a.action); }
      });
      if (kind === 'cc' && used) this.high[swKey] = nowHigh;
      return used;
    }
    fire(id) { if (this.on.onAction) this.on.onAction(id); }

    static describe(a) {
      if (!a) return '—';
      const what = a.type === 'cc' ? `CC ${a.number}` : a.type === 'pc' ? `PC ${a.number + 1}` : `Note ${a.number}`;
      return `${what} · ${a.channel ? 'ch ' + a.channel : 'any ch'}`;
    }
  }
  Controls.ACTIONS = ACTIONS;
  Controls.sameDevice = sameDevice;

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
