// Controls (MIDI-assigned buttons, learn) and TapTempo.
import test from 'node:test';
import assert from 'node:assert/strict';
import { lib } from './helpers.js';
const Controls = lib('controls.js');

const pedal = { id: 'p1', name: 'iRig BlueBoard' }, keys = { id: 'k1', name: 'Keys' };
function rig(saved) {
  const fired = [], learned = [];
  const c = new Controls(saved, { onAction: (id) => fired.push(id), onLearn: (id, a) => learned.push([id, a]) });
  return { c, fired, learned };
}

test('cc: fires on the press (rising past 64), not the release', () => {
  const { c, fired } = rig();
  c.assign('fill', { port: null, channel: 1, type: 'cc', number: 64 });
  assert.equal(c.handle([0xB0, 64, 127], pedal), true);
  assert.equal(c.handle([0xB0, 64, 0], pedal), true);            // the release: used up, but no action
  assert.equal(c.handle([0xB0, 64, 100], pedal), true);
  assert.equal(c.handle([0xB0, 64, 110], pedal), true);          // still pressed: no second action
  assert.deepEqual(fired, ['fill', 'fill']);
});

test('matching by port, channel and number; other messages pass', () => {
  const { c, fired } = rig();
  c.assign('mainB', { port: { id: 'p1', name: 'iRig BlueBoard' }, channel: 2, type: 'cc', number: 20 });
  assert.equal(c.handle([0xB1, 20, 127], keys), false);          // another port
  assert.equal(c.handle([0xB0, 20, 127], pedal), false);         // another channel
  assert.equal(c.handle([0xB1, 21, 127], pedal), false);         // another CC
  assert.equal(c.handle([0x91, 60, 100], pedal), false);         // a note
  assert.equal(c.handle([0xF8], pedal), false);                  // clock
  assert.equal(c.handle([0xB1, 20, 127], pedal), true);
  assert.deepEqual(fired, ['mainB']);
  c.assign('mainC', { port: null, channel: 0, type: 'cc', number: 30 });     // any port, any channel
  c.handle([0xBF, 30, 127], keys);
  assert.deepEqual(fired, ['mainB', 'mainC']);
  // A port saved by name only (ids change between sessions on some systems) still matches by name.
  c.assign('fill', { port: { name: 'iRig BlueBoard' }, channel: 0, type: 'cc', number: 40 });
  c.handle([0xB0, 40, 127], pedal);
  assert.deepEqual(fired, ['mainB', 'mainC', 'fill']);
});

test('notes and program changes', () => {
  const { c, fired } = rig();
  c.assign('endingA', { port: null, channel: 10, type: 'note', number: 36 });
  c.assign('introA', { port: null, channel: 1, type: 'pc', number: 4 });
  assert.equal(c.handle([0x99, 36, 90], pedal), true);
  assert.equal(c.handle([0x89, 36, 0], pedal), true);            // its note-off is used up too
  assert.equal(c.handle([0x99, 36, 0], pedal), true);            // velocity 0 = note-off: no action
  assert.equal(c.handle([0xC0, 4], pedal), true);
  assert.equal(c.handle([0xC0, 5], pedal), false);
  assert.deepEqual(fired, ['endingA', 'introA']);
});

test('one control can drive two actions', () => {
  const { c, fired } = rig();
  c.assign('start', { port: null, channel: 0, type: 'cc', number: 80 });
  c.assign('syncStart', { port: null, channel: 0, type: 'cc', number: 80 });
  c.handle([0xB0, 80, 127], pedal);
  assert.deepEqual(fired.sort(), ['start', 'syncStart']);
});

test('learn: the next CC, note or program change on any port', () => {
  const { c, fired, learned } = rig();
  c.learn('mainD');
  assert.equal(c.learning, 'mainD');
  assert.equal(c.handle([0xB2, 1, 0], pedal), false);            // a CC at 0 (a release) doesn't count
  assert.equal(c.handle([0xB2, 64, 127], pedal), true);
  assert.equal(c.learning, null);
  assert.deepEqual(learned, [['mainD', { port: { id: 'p1', name: 'iRig BlueBoard' }, channel: 3, type: 'cc', number: 64 }]]);
  assert.deepEqual(fired, []);                                    // learning doesn't fire the action
  c.handle([0xB2, 64, 0], pedal);
  c.handle([0xB2, 64, 127], pedal);
  assert.deepEqual(fired, ['mainD']);
  c.learn('tapTempo');
  c.handle([0x90, 48, 100], keys);
  assert.deepEqual(c.get('tapTempo'), { port: { id: 'k1', name: 'Keys' }, channel: 1, type: 'note', number: 48 });
  assert.equal(c.handle([0x80, 48, 0], keys), true);              // the learnt note's release is used up
  c.learn('fill'); c.cancelLearn();
  assert.equal(c.handle([0xB0, 1, 1], pedal), false);
  assert.equal(c.get('fill'), null);
});

test('saved assignments come back; unknown actions are dropped; describe', () => {
  const a = new Controls();
  a.assign('mainA', { port: null, channel: 1, type: 'cc', number: 64, latch: true });   // saved before LATCH went
  a.assign('nope', { port: null, channel: 1, type: 'cc', number: 1 });
  const b = new Controls(a.toJSON().concat([{ action: 'bogus', port: null, channel: 0, type: 'cc', number: 2 }]));
  assert.deepEqual(b.toJSON().map((x) => x.action), ['mainA']);
  assert.equal(Controls.describe(b.get('mainA')), 'CC 64 · ch 1');
  assert.equal(b.get('mainA').latch, undefined);
  assert.equal(Controls.describe({ type: 'pc', number: 0, channel: 0 }), 'PC 1 · any ch');
  assert.equal(Controls.describe({ type: 'note', number: 36, channel: 10 }), 'Note 36 · ch 10');
  assert.equal(Controls.describe(null), '—');
  b.clear('mainA');
  assert.equal(b.get('mainA'), null);
  assert.equal(Controls.ACTIONS.length, 26);
  assert.ok(Controls.ACTIONS.some((a) => a.id === 'soloPercBass' && a.name === 'Solo Percussion and Bass'));
  assert.ok(Controls.ACTIONS.some((a) => a.id === 'playNext' && a.name === 'Start; Next Var'));
  assert.ok(Controls.ACTIONS.some((a) => a.id === 'breakFill' && a.name === 'Break; Fill'));
  assert.ok(Controls.ACTIONS.some((a) => a.id === 'soloPerc' && a.name === 'Solo Percussion'));
  assert.ok(Controls.ACTIONS.some((a) => a.id === 'nextMain' && a.name === 'Next Main Var'));
  assert.ok(Controls.ACTIONS.some((a) => a.id === 'prevMain' && a.name === 'Prev. Main Var'));
  assert.deepEqual(Controls.ACTIONS.slice(0, 4).map((a) => a.id), ['start', 'stop', 'ending', 'startEnding']);
  assert.equal(Controls.ACTIONS[1].name, 'Immediate Stop');
  // START / STOP saved before they were split: kept as START.
  const old = new Controls([{ action: 'startStop', port: null, channel: 1, type: 'cc', number: 80 }]);
  assert.deepEqual(old.toJSON().map((x) => x.action), ['start']);
  assert.deepEqual(new Controls({ startStop: { port: null, channel: 1, type: 'cc', number: 80 } }).toJSON().map((x) => x.action), ['start']);
});

test('each device has its own assignments, all at once; one device\'s are cleared alone', () => {
  const { c, fired } = rig();
  c.assign('fill', { port: pedal, channel: 1, type: 'cc', number: 64 });
  c.assign('fill', { port: keys, channel: 1, type: 'note', number: 36 });
  c.assign('fill', { port: pedal, channel: 1, type: 'cc', number: 65 });            // a second switch on the pedal's input
  assert.deepEqual(c.all('fill', pedal).map((a) => a.number), [64, 65]);
  assert.deepEqual(c.get('fill', keys), { port: keys, channel: 1, type: 'note', number: 36 });
  assert.equal(c.get('fill', null), null);                                           // nothing for any device
  c.handle([0xB0, 64, 127], pedal); c.handle([0xB0, 65, 127], pedal); c.handle([0x90, 36, 90], keys);
  assert.deepEqual(fired, ['fill', 'fill', 'fill']);
  c.remove('fill', { port: pedal, channel: 1, type: 'cc', number: 64 });
  assert.deepEqual(c.all('fill', pedal).map((a) => a.number), [65]);
  assert.equal(c.handle([0xB0, 64, 0], pedal), false);                              // gone: passes to the keyboard
  assert.equal(c.handle([0x90, 36, 90], pedal), false);                              // the keys' note, on the pedal
  c.clear('fill', keys);
  assert.equal(c.get('fill', keys), null);
  assert.ok(c.get('fill', pedal));
  assert.deepEqual(c.devices(), [pedal]);
});

test('a device is the same by id, else by name and position; it keeps its assignments while unplugged', () => {
  const S = Controls.sameDevice;
  assert.ok(S({ id: 'a', name: 'X' }, { id: 'a', name: 'Y' }));
  assert.ok(!S({ id: 'a', name: 'X' }, { id: 'b', name: 'X' }));
  assert.ok(S({ id: '', name: 'Bluetooth', nth: 1 }, { name: 'Bluetooth', nth: 1 }));
  assert.ok(!S({ id: '', name: 'Bluetooth', nth: 0 }, { name: 'Bluetooth', nth: 1 }));
  assert.ok(S(null, null) && !S(null, pedal));
  const c = new Controls([{ action: 'mainA', port: pedal, channel: 1, type: 'cc', number: 20 }]);
  assert.deepEqual(c.devices(), [pedal]);                                            // saved: there with no ports at all
});

test('older saves ({ action: assignment }) come back under their devices', () => {
  const c = new Controls({ mainA: { port: pedal, channel: 1, type: 'cc', number: 20 }, fill: { port: null, channel: 0, type: 'cc', number: 64 } });
  assert.deepEqual(c.get('mainA', pedal), { port: pedal, channel: 1, type: 'cc', number: 20 });
  assert.deepEqual(c.get('fill', null), { port: null, channel: 0, type: 'cc', number: 64 });
  assert.deepEqual(c.devices(), [pedal, null]);
});

test('learn: for the device pressed (another device\'s assignment stays), or for any device', () => {
  const { c, learned } = rig();
  c.assign('mainA', { port: keys, channel: 1, type: 'note', number: 40 });
  c.learn('mainA');
  c.handle([0xB0, 20, 127], pedal);
  assert.deepEqual(learned[0], ['mainA', { port: pedal, channel: 1, type: 'cc', number: 20 }]);
  assert.ok(c.get('mainA', keys));
  c.learn('fill', true);
  c.handle([0xB0, 21, 127], pedal);
  assert.deepEqual(c.get('fill', null), { port: null, channel: 1, type: 'cc', number: 21 });
});

test('the same action on one switch for this device and for any device fires once', () => {
  const { c, fired } = rig();
  c.assign('fill', { port: pedal, channel: 0, type: 'cc', number: 64 });
  c.assign('fill', { port: null, channel: 0, type: 'cc', number: 64 });
  c.handle([0xB0, 64, 127], pedal);
  assert.deepEqual(fired, ['fill']);
  assert.deepEqual(c.conflicts(), {});                                               // the same action: no clash
});

test('Solo Percussion latches: each press of a momentary pedal fires once, the release does nothing', () => {
  const fired = [];
  const c = new Controls(null, { onAction: (id) => fired.push(id) });
  c.assign('soloPerc', { port: null, channel: 0, type: 'cc', number: 80 });
  c.handle([0xB0, 80, 127], pedal); c.handle([0xB0, 80, 0], pedal);      // press, release: on
  c.handle([0xB0, 80, 127], pedal); c.handle([0xB0, 80, 0], pedal);      // press, release: off
  assert.deepEqual(fired, ['soloPerc', 'soloPerc']);                      // the page toggles on each
});

test('conflicts: the same switch on two actions, any channel / port overlapping', () => {
  const c = new Controls();
  c.assign('fill', { port: { id: 'p1', name: 'Pedal' }, channel: 1, type: 'cc', number: 64 });
  c.assign('break', { port: { id: 'p1', name: 'Pedal' }, channel: 1, type: 'cc', number: 64 });
  c.assign('mainA', { port: { id: 'p1', name: 'Pedal' }, channel: 2, type: 'cc', number: 64 });   // another channel
  c.assign('mainB', { port: { id: 'p2', name: 'Pads' }, channel: 1, type: 'cc', number: 64 });    // another port
  c.assign('mainC', { port: null, channel: 0, type: 'cc', number: 65 });
  c.assign('mainD', { port: { id: 'p1', name: 'Pedal' }, channel: 3, type: 'cc', number: 65 });   // any port / channel overlaps
  c.assign('introA', { port: null, channel: 0, type: 'note', number: 64 });                       // a note, not a CC
  assert.deepEqual(Object.keys(c.conflicts()).sort(), ['break', 'fill', 'mainC', 'mainD']);
  assert.deepEqual(Object.keys(c.conflicts({ id: 'p1', name: 'Pedal' })).sort(), ['break', 'fill', 'mainD']);  // that device's only
  assert.deepEqual(Object.keys(c.conflicts(null)), ['mainC']);
});

test('tap tempo: the average of the last taps; a long gap starts over', () => {
  const t = new Controls.TapTempo();
  assert.equal(t.tap(0), null);
  assert.equal(t.tap(500), 120);
  assert.equal(t.tap(1000), 120);
  assert.equal(t.tap(1600), 112);                                 // 533.3 ms a beat
  assert.equal(t.tap(5000), null);                                // more than 2 s: a new first tap
  assert.equal(t.tap(5600), 100);
  for (let k = 1; k <= 10; k++) t.tap(5600 + k * 400);
  assert.equal(t.tap(5600 + 11 * 400), 150);                     // only the last 4 intervals count
});

// ---------- gestures: press, double, hold ----------
import { fakeTimer } from './helpers.js';
function timed() {
  const fired = [], t = fakeTimer();
  const c = new Controls(null, { onAction: (id) => fired.push(id), timer: t, holdMs: 500, doubleMs: 300 });
  return { c, fired, t };
}
const down = (c) => c.handle([0xB0, 64, 127], pedal), up = (c) => c.handle([0xB0, 64, 0], pedal);

test('gestures: only PRESS on a switch fires at once, as before', () => {
  const { c, fired, t } = timed();
  c.assign('fill', { port: null, channel: 1, type: 'cc', number: 64 });
  down(c);
  assert.deepEqual(fired, ['fill']);
  up(c); t.advance(1000);
  assert.deepEqual(fired, ['fill']);
  assert.equal(t.pending, 0);
});

test('gestures: PRESS and HOLD on one switch', () => {
  const { c, fired, t } = timed();
  c.assign('fill', { port: null, channel: 1, type: 'cc', number: 64 });
  c.assign('break', { port: null, channel: 1, type: 'cc', number: 64, gesture: 'hold' });
  down(c); t.advance(200);
  assert.deepEqual(fired, []);
  up(c);                                                         // short: the press, on the release
  assert.deepEqual(fired, ['fill']);
  down(c); t.advance(499);
  assert.deepEqual(fired, ['fill']);
  t.advance(1);                                                  // held: only HOLD, while still down
  assert.deepEqual(fired, ['fill', 'break']);
  t.advance(2000); up(c);                                        // the release after a hold does nothing
  assert.deepEqual(fired, ['fill', 'break']);
  assert.deepEqual(c.conflicts(), {});                           // other gestures: no clash
});

test('gestures: PRESS and DOUBLE on one switch', () => {
  const { c, fired, t } = timed();
  c.assign('fill', { port: null, channel: 1, type: 'cc', number: 64 });
  c.assign('nextMain', { port: null, channel: 1, type: 'cc', number: 64, gesture: 'double' });
  down(c); up(c); t.advance(299);
  assert.deepEqual(fired, []);
  t.advance(1);                                                  // no second press in time: the press
  assert.deepEqual(fired, ['fill']);
  down(c); up(c); t.advance(150); down(c);                       // a second press in time: the double, at once
  assert.deepEqual(fired, ['fill', 'nextMain']);
  up(c); t.advance(1000);
  assert.deepEqual(fired, ['fill', 'nextMain']);
  down(c); t.advance(1000); up(c); t.advance(1000);              // pressed long with no HOLD action: one press
  assert.deepEqual(fired, ['fill', 'nextMain', 'fill']);
});

test('gestures: all three on one switch; notes and program changes', () => {
  const { c, fired, t } = timed();
  c.assign('fill', { port: null, channel: 1, type: 'note', number: 36 });
  c.assign('nextMain', { port: null, channel: 1, type: 'note', number: 36, gesture: 'double' });
  c.assign('break', { port: null, channel: 1, type: 'note', number: 36, gesture: 'hold' });
  const on = () => c.handle([0x90, 36, 100], pedal), off = () => c.handle([0x80, 36, 0], pedal);
  on(); t.advance(100); off(); t.advance(300);
  on(); t.advance(100); off(); t.advance(100); on(); off(); t.advance(1000);
  on(); t.advance(600); off(); t.advance(1000);
  assert.deepEqual(fired, ['fill', 'nextMain', 'break']);
  // A program change has no release: HOLD is never fired, DOUBLE works.
  c.assign('mainA', { port: null, channel: 1, type: 'pc', number: 3 });
  c.assign('mainB', { port: null, channel: 1, type: 'pc', number: 3, gesture: 'double' });
  c.assign('mainC', { port: null, channel: 1, type: 'pc', number: 3, gesture: 'hold' });
  c.handle([0xC0, 3], pedal); t.advance(1000);
  c.handle([0xC0, 3], pedal); t.advance(100); c.handle([0xC0, 3], pedal); t.advance(1000);
  assert.deepEqual(fired.slice(3), ['mainA', 'mainB']);
});

test('gestures: learn keeps the gesture; saved and cleared like the rest', () => {
  const { c } = timed();
  c.learn('break', false, 'hold');
  c.handle([0xB0, 64, 127], pedal);
  assert.equal(c.get('break', pedal).gesture, 'hold');
  c.learn('fill', false, 'press');
  c.handle([0xB0, 65, 127], pedal);
  assert.equal('gesture' in c.get('fill', pedal), false);         // a plain press isn't written
  const back = new Controls(JSON.parse(JSON.stringify(c.toJSON())));
  assert.equal(back.get('break', pedal).gesture, 'hold');
  c.assign('mainA', { port: null, channel: 1, type: 'cc', number: 64, gesture: 'hold' });
  assert.deepEqual(c.conflicts(), { break: true, mainA: true });  // the same switch and gesture: a clash
});

test('a reversed pedal (0 when pressed, 127 when let go) is learnt as one and works the right way round', () => {
  const { c, fired, t } = timed();
  const L = [];
  c.on.onLearn = (id, a) => L.push(a);
  c.learn('fill');
  assert.equal(c.handle([0xB0, 64, 0], pedal), false);           // pressed: 0 alone learns nothing yet
  assert.equal(c.learning, 'fill');
  c.handle([0xB0, 64, 127], pedal);                              // let go: learnt, reversed
  assert.equal(c.learning, null);
  assert.equal(L[0].invert, true);
  assert.equal(Controls.describe(L[0]), 'CC 64 · ch 1 · reversed');
  assert.deepEqual(fired, []);
  c.handle([0xB0, 64, 0], pedal);                                // pressed
  assert.deepEqual(fired, ['fill']);
  c.handle([0xB0, 64, 127], pedal);                              // let go: nothing
  assert.deepEqual(fired, ['fill']);
  // With HOLD on the same switch, the hold is timed from the press (0), not the release.
  c.assign('break', { port: null, channel: 1, type: 'cc', number: 64, gesture: 'hold', invert: true });
  c.handle([0xB0, 64, 0], pedal); t.advance(600);
  assert.deepEqual(fired, ['fill', 'break']);
  c.handle([0xB0, 64, 127], pedal); t.advance(1000);
  c.handle([0xB0, 64, 0], pedal); t.advance(100); c.handle([0xB0, 64, 127], pedal);
  assert.deepEqual(fired, ['fill', 'break', 'fill']);
  // A normal pedal learnt the usual way has no invert; it survives a save.
  c.learn('mainA');
  c.handle([0xB0, 65, 127], pedal);
  assert.equal('invert' in c.get('mainA', pedal), false);
  assert.equal(new Controls(JSON.parse(JSON.stringify(c.toJSON()))).get('fill', pedal).invert, true);
});

test('several switches for one action on one input (AUM): learn adds, the same switch again replaces; one gesture', () => {
  const { c, fired, t } = timed();
  c.learn('breakFill', false, 'hold');
  c.handle([0xB0, 64, 127], pedal); c.handle([0xB0, 64, 0], pedal);         // the pedal
  c.learn('breakFill', false, 'hold');
  c.handle([0x90, 60, 100], pedal); c.handle([0x80, 60, 0], pedal);         // a button on the accordion, same input
  assert.deepEqual(c.all('breakFill', pedal).map((a) => a.type + a.number + a.gesture), ['cc64hold', 'note60hold']);
  c.learn('breakFill', false, 'hold');
  c.handle([0xB0, 64, 127], pedal); c.handle([0xB0, 64, 0], pedal);         // the pedal again: replaced, not added
  assert.equal(c.all('breakFill', pedal).length, 2);
  c.handle([0x90, 60, 100], pedal); t.advance(600); c.handle([0x80, 60, 0], pedal);
  c.handle([0xB0, 64, 127], pedal); t.advance(600); c.handle([0xB0, 64, 0], pedal);
  assert.deepEqual(fired, ['breakFill', 'breakFill']);
  c.setGesture('breakFill', pedal, 'press');
  assert.deepEqual(c.all('breakFill', pedal).map((a) => 'gesture' in a), [false, false]);
  assert.deepEqual(c.conflicts(), {});                                       // one action's own switches don't clash
});
