// VirtualList.range: which items of a long list (headers and rows) are drawn for a scroll position.
import test from 'node:test';
import assert from 'node:assert/strict';
import VirtualList from '../../ui/virtual-list.js';

const heads = (n, every) => Array.from({ length: n }, (_, i) => i % every === 0);   // a header, then every-1 rows

test('virtual list: offsets add up the header and row heights', () => {
  const h = heads(7, 3);                                         // H r r H r r H
  const r = VirtualList.range(7, h, 20, 40, 0, 1000, 0);
  assert.deepEqual(r.offsets, [0, 20, 60, 100, 120, 160, 200, 220]);
  assert.equal(r.total, 220);
  assert.equal(r.first, 0); assert.equal(r.last, 6);
});

test('virtual list: only the items in view and a margin are drawn, wherever the list is scrolled', () => {
  const n = 5000, h = heads(n, 100);
  const top = VirtualList.range(n, h, 30, 40, 0, 400, 12);
  assert.equal(top.first, 0); assert.ok(top.last < 12); assert.equal(top.from, 0); assert.ok(top.to < 30);
  const y = top.offsets[2500];
  const mid = VirtualList.range(n, h, 30, 40, y, 400, 12, top.offsets);
  assert.equal(mid.first, 2500);
  assert.ok(mid.to - mid.from < 40, `drawn: ${mid.to - mid.from}`);
  assert.equal(mid.from, 2500 - 12);
  const end = VirtualList.range(n, h, 30, 40, top.total - 400, 400, 12, top.offsets);
  assert.equal(end.last, n - 1); assert.equal(end.to, n);
});

test('virtual list: an empty list, and a scroll position past the end', () => {
  const r = VirtualList.range(0, [], 20, 40, 0, 400);
  assert.deepEqual([r.from, r.to, r.total], [0, 0, 0]);
  const p = VirtualList.range(3, [false, false, false], 20, 40, 9999, 400, 2);
  assert.equal(p.first, 2); assert.equal(p.to, 3);
});
