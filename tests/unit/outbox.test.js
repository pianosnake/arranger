import test from 'node:test';
import assert from 'node:assert';
import { lib } from './helpers.js';
const Outbox = lib('outbox.js');

const port = () => { const sent = []; return { sent, send: (d, t) => sent.push(t === undefined ? [d] : [d, t]) }; };

test('outbox: sends what is due, in time order, without timestamps', () => {
  const o = new Outbox(), p = port();
  o.push(p, [0x90, 60, 100], 120); o.push(p, [0x90, 62, 100], 100); o.push(p, [0x80, 60, 0], 130); o.push(p, [0xF8], 110);
  assert.equal(o.flush(99), 0);
  assert.equal(o.flush(115), 2);
  assert.deepEqual(p.sent, [[[0x90, 62, 100]], [[0xF8]]]);
  o.flush(200);
  assert.deepEqual(p.sent.slice(2), [[[0x90, 60, 100]], [[0x80, 60, 0]]]);
  assert.equal(o.size, 0);
});

test('outbox: STOP drops the waiting note-ons, keeps note-offs and the rest; all() sends the rest with timestamps', () => {
  const o = new Outbox(), p = port();
  o.push(p, [0x99, 36, 100], 500); o.push(p, [0x89, 36, 0], 510); o.push(p, [0xB0, 7, 90], 520); o.push(p, [0x90, 60, 0], 530);
  o.dropNotes();
  assert.equal(o.size, 3);                                                         // a note-on at velocity 0 is a note-off
  o.all();
  assert.deepEqual(p.sent, [[[0x89, 36, 0], 510], [[0xB0, 7, 90], 520], [[0x90, 60, 0], 530]]);
});

test('outbox: a note-off at the same time as a waiting note-on takes it back (a chord change before the note starts)', () => {
  const o = new Outbox(), p = port(), q = port();
  o.push(p, [0x92, 53, 90], 900); o.push(p, [0x82, 53, 0], 1200);                 // F3, as first sent
  o.push(q, [0x92, 53, 90], 900);                                                  // another port: not touched
  o.push(p, [0x82, 53, 0], 900); o.push(p, [0x92, 55, 90], 900);                  // revoiced before it started: G3
  o.flush(2000, true);
  assert.deepEqual(p.sent, [[[0x92, 55, 90], 900], [[0x82, 53, 0], 1200]]);        // F3's own off still goes: harmless
  assert.deepEqual(q.sent, [[[0x92, 53, 90], 900]]);
});

test('outbox: all(late) drops note-ons that are already late, sends the rest', () => {
  const o = new Outbox(), p = port();
  o.push(p, [0x90, 60, 100], 100); o.push(p, [0x80, 60, 0], 150); o.push(p, [0x90, 62, 100], 400);
  o.all(300);
  assert.deepEqual(p.sent, [[[0x80, 60, 0], 150], [[0x90, 62, 100], 400]]);
});

test('outbox: a note-off up to 1 ms after a waiting note-on takes it back too (the player puts it 1 ms after)', () => {
  const o = new Outbox(), p = port();
  o.push(p, [0x92, 53, 90], 900); o.push(p, [0x82, 53, 0], 901);
  assert.equal(o.size, 0);
  o.push(p, [0x92, 53, 90], 900); o.push(p, [0x82, 53, 0], 902);                 // 2 ms after: a real, short note
  assert.equal(o.size, 2);
});
