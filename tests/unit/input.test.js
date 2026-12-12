// KeyboardInput and MidiPorts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { KeyboardInput, MidiPorts, n, fakePort } from './helpers.js';

// A KeyboardInput that records what goes to each hand.
function keyboard(opts) {
  const log = [];
  const kb = new KeyboardInput(Object.assign({
    lower: { noteOn: (x) => log.push('L+' + x), noteOff: (x) => log.push('L-' + x), allOff: () => log.push('L*') },
    upper: (d) => log.push('U ' + Array.from(d).join(' ')),
    onSplit: (x) => log.push('split ' + x),
  }, opts || {}));
  return { kb, log };
}

test('keyboard: notes below the split go to the left hand, the rest to the right', () => {
  const { kb, log } = keyboard({ split: n('G3') });
  kb.handle([0x90, n('C3'), 100]);
  kb.handle([0x90, n('G3'), 90]);
  kb.handle([0x80, n('C3'), 0]);
  kb.handle([0x90, n('G3'), 0]);                 // note-on velocity 0 = note-off
  assert.deepEqual(log, ['L+48', 'U 144 55 90', 'L-48', 'U 144 55 0']);
});

test('keyboard: channel filter, omni and non-channel messages', () => {
  const { kb, log } = keyboard({ channel: 2 });
  assert.equal(kb.handle([0x90, 40, 100]), false);          // channel 1
  assert.equal(kb.handle([0x91, 40, 100]), true);           // channel 2
  assert.equal(kb.handle([0xF8]), false);                   // clock
  assert.equal(kb.handle([0xF0, 0x7E, 0xF7]), false);       // SysEx
  assert.deepEqual(log, ['L+40']);
  kb.channel = 0;
  assert.equal(kb.handle([0x9F, 41, 100]), true);
  assert.deepEqual(log, ['L+40', 'L+41']);
});

test('keyboard: a note-off follows its note-on when the split moves', () => {
  const { kb, log } = keyboard({ split: 60 });
  kb.handle([0x90, 50, 100]);                    // left
  kb.split = 40;
  kb.handle([0x80, 50, 0]);                      // still the left hand's
  kb.handle([0x90, 50, 100]);                    // now right
  kb.split = 60;
  kb.handle([0x80, 50, 0]);
  assert.deepEqual(log, ['L+50', 'L-50', 'U 144 50 100', 'U 128 50 0']);
});

test('keyboard: learn takes the next key as the split and does not play it', () => {
  const { kb, log } = keyboard();
  kb.learn();
  kb.handle([0x90, 62, 100]);
  kb.handle([0x80, 62, 0]);
  assert.equal(kb.split, 62);
  assert.equal(kb.learning, false);
  kb.handle([0x90, 61, 100]);
  assert.deepEqual(log, ['split 62', 'L+61']);
});

test('keyboard: other channel messages go right; all notes off releases the left hand', () => {
  const { kb, log } = keyboard();
  kb.handle([0xB0, 64, 127]);
  kb.handle([0xE0, 0, 64]);
  kb.handle([0x90, 40, 100]);
  kb.handle([0xB0, 123, 0]);
  kb.handle([0x80, 40, 0]);                      // already released: goes by the split, as a plain note-off
  assert.deepEqual(log, ['U 176 64 127', 'U 224 0 64', 'L+40', 'L*', 'U 176 123 0', 'L-40']);
});

test('ports: pick by saved id, then name, then pattern, then the first', () => {
  const a = { id: 'a', name: 'IAC Bus 1' }, b = { id: 'b', name: 'Yamaha PSR' }, c = { id: 'c', name: 'Bluetooth' };
  const ports = [a, b, c];
  assert.equal(MidiPorts.pick(ports, { id: 'c', name: 'Yamaha PSR' }), c);
  assert.equal(MidiPorts.pick(ports, { id: 'gone', name: 'Yamaha PSR' }), b);
  assert.equal(MidiPorts.pick(ports, { id: 'gone', name: 'gone' }, /bluetooth/i), c);
  assert.equal(MidiPorts.pick(ports, {}), a);
  assert.equal(MidiPorts.pick(ports, { none: true }), null);
  assert.equal(MidiPorts.pick([], {}), null);
  assert.deepEqual(MidiPorts.list(new Map([['x', a], ['y', b]])), [a, b]);
});

test('ports: several called "Bluetooth" (iOS Web MIDI Browser): numbered, picked by id, not by the shared name', () => {
  const b1 = { id: 'u1', name: 'Bluetooth' }, b2 = { id: 'u2', name: 'Bluetooth' }, usb = { id: 'u3', name: 'USB MIDI' };
  const ports = [b1, b2, usb];
  assert.deepEqual(ports.map((p) => MidiPorts.label(ports, p)), ['Bluetooth 1', 'Bluetooth 2', 'USB MIDI']);
  assert.equal(MidiPorts.pick(ports, { id: 'u2', name: 'Bluetooth' }), b2);
  assert.equal(MidiPorts.pick(ports, { id: 'gone', name: 'Bluetooth' }), b1);          // the name is shared: the first port
  assert.equal(MidiPorts.pick(ports, { id: 'gone', name: 'USB MIDI' }), usb);
  // A map whose values() iterator isn't iterable (the iOS app), and a disconnected port.
  const gone = { id: 'u4', name: 'Old', state: 'disconnected' };
  const vals = [b1, gone, usb];
  const odd = { values: () => { let k = 0; return { next: () => (k < vals.length ? { value: vals[k++], done: false } : { done: true }) }; } };
  assert.deepEqual(MidiPorts.list(odd), [b1, usb]);
});

test('ports with no usable id (or a shared one): saved and found again by name and position', () => {
  const b1 = { name: 'Bluetooth' }, b2 = { name: 'Bluetooth' }, num = { id: 7, name: 'USB' };
  const ports = [b1, b2, num];
  assert.deepEqual(MidiPorts.ref(ports, b2), { id: '', name: 'Bluetooth', nth: 1 });
  assert.equal(MidiPorts.find(ports, MidiPorts.ref(ports, b2)), b2);
  assert.equal(MidiPorts.find(ports, MidiPorts.ref(ports, num)), num);          // a numeric id, saved as '7'
  const same = [{ id: 'bt', name: 'Bluetooth' }, { id: 'bt', name: 'Bluetooth' }];
  assert.equal(MidiPorts.find(same, { id: 'bt', name: 'Bluetooth', nth: 1 }), same[1]);   // a shared id: by position
  assert.equal(MidiPorts.find(ports, { id: 'x', name: 'Gone', nth: 0 }), null);
  assert.equal(MidiPorts.pick(ports, { id: 'x', name: 'Gone', nth: 0 }), b1);             // pick falls back to the first
});

test('hub: routes by port, priority and consuming', () => {
  const p1 = fakePort('1', 'Keys'), p2 = fakePort('2', 'Pedal');
  const hub = new MidiPorts.InputHub();
  const log = [];
  hub.setPorts([p1, p2]);
  assert.equal(p1.onmidimessage, null);
  hub.route('keyboard', p1, (d) => { log.push('kb ' + d[1]); return true; }, 0);
  hub.route('controls', p1, (d) => { log.push('ctl ' + d[1]); return d[0] === 0xB0; }, 10);
  assert.equal(p2.onmidimessage, null);
  p1.receive([0xB0, 64, 127]);                   // a control: consumed before the keyboard
  p1.receive([0x90, 60, 100]);                   // not a control: goes on to the keyboard
  assert.deepEqual(log, ['ctl 64', 'ctl 60', 'kb 60']);
  hub.routeAll('learn', (d, port) => { log.push('learn ' + port.id); return true; }, 100);
  p2.receive([0xB0, 1, 1]);
  assert.deepEqual(log.slice(3), ['learn 2']);
  hub.routeAll('learn', null);
  assert.equal(p2.onmidimessage, null);
  hub.route('keyboard', null); hub.route('controls', null);
  assert.equal(p1.onmidimessage, null);
});

test('hub: a port that went away loses its handler', () => {
  const p1 = fakePort('1', 'Keys'), p2 = fakePort('2', 'Keys 2');
  const hub = new MidiPorts.InputHub();
  hub.setPorts([p1, p2]);
  hub.routeAll('learn', () => true);
  assert.ok(p1.onmidimessage && p2.onmidimessage);
  hub.setPorts([p2]);
  assert.equal(p1.onmidimessage, null);
  assert.ok(p2.onmidimessage);
});

test('keyboard: bass channel notes join the left hand as the lowest note, any octave', () => {
  const { kb, log } = keyboard({ channel: 3, bassChannel: 2, split: n('C4') });
  // Roland FR-2: E bass button (ch 2, E3) + Gm chord buttons (ch 3, G2 Bb3 D3)
  assert.equal(kb.handle([0x91, n('E3'), 34]), true);
  kb.handle([0x92, n('G2'), 12]);
  kb.handle([0x81, n('E3'), 0]);
  kb.handle([0x91, n('E3'), 0]);                 // a second off changes nothing
  assert.deepEqual(log, ['L+16', 'L+43', 'L-16']);
  assert.equal(kb.handle([0xB1, 7, 100]), false);           // other bass-channel messages: not the keyboard's
});

test('keyboard: bass channel off, or the same as the chord channel: plain notes', () => {
  const off = keyboard({ channel: 2 });
  off.kb.handle([0x91, n('E3'), 50]);
  assert.deepEqual(off.log, ['L+52']);
  const same = keyboard({ channel: 2, bassChannel: 2 });
  same.kb.handle([0x91, n('E3'), 50]);
  assert.deepEqual(same.log, ['L+52']);
});
