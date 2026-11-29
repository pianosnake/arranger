// VirtualList: a long list (the style library) with only the items in view in the page, so drawing it costs about the
// same with 50 styles or 5,000 (a redraw of thousands of rows held up the page and the playing style stuttered,
// 2026-11-28). Items are group headers and rows, each kind one fixed height (measured from the page's CSS, again when
// the list's width changes): rows are one line high, cut with an ellipsis. The page has a spacer, the items in view
// (and some to each side), and another spacer, so the scroll bar keeps the whole length. The header of the group at
// the top is always put just above its first row in view, so it stays stuck at the top (position: sticky).
//   new VirtualList(el, draw)   el: the scrolling element; draw(item) -> HTML for an item
//   set(items, empty)           items: [{ head: true, ... } | { ... }] in order (a row belongs to the last head
//                               before it); empty: HTML shown when there are none. Keeps the scroll position.
//   indexOf(fn)                 the first item index where fn(item)
//   scrollTo(i, block)          brings item i into view: 'center' (the loaded style) or 'nearest'
//   refresh()                   draws again (after the list was shown or changed size)
//   VirtualList.range(n, heads, hHead, hRow, top, height, extra) -> { first, last, from, to, offsets, total }: the
//   items in view (first..last) and to draw (from..to-1) for that scroll position, as a plain function (tests)
(function () {
  'use strict';

  const EXTRA = 12;                 // items drawn above and below the visible ones

  // Offsets of every item (heads[i]: is item i a header), and which to draw for the visible stretch [top, top+height).
  function layout(heads, hHead, hRow) {
    const offsets = new Array(heads.length + 1);
    let y = 0;
    for (let i = 0; i < heads.length; i++) { offsets[i] = y; y += heads[i] ? hHead : hRow; }
    offsets[heads.length] = y;
    return offsets;
  }
  function firstBelow(offsets, n, y) {          // the first item whose bottom is below y
    let lo = 0, hi = n;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (offsets[mid + 1] <= y) lo = mid + 1; else hi = mid; }
    return lo;
  }
  function range(n, heads, hHead, hRow, top, height, extra, offsetsIn) {
    const offsets = offsetsIn || layout(heads, hHead, hRow);
    const ex = extra == null ? EXTRA : extra;
    if (!n) return { first: 0, last: -1, from: 0, to: 0, offsets, total: 0 };
    const first = Math.min(n - 1, firstBelow(offsets, n, Math.max(0, top)));
    const last = Math.min(n - 1, firstBelow(offsets, n, top + Math.max(height, 1) - 0.01));
    return { first, last, from: Math.max(0, first - ex), to: Math.min(n, last + 1 + ex), offsets, total: offsets[n] };
  }

  function VirtualList(el, draw) {
    this.el = el; this.draw = draw;
    this.items = []; this.heads = []; this.headOf = []; this.empty = '';
    this.hHead = 0; this.hRow = 0; this.width = -1;
    this.drawn = null;              // { from, to } last drawn
    this.queued = false;
    el.addEventListener('scroll', () => this.later(), { passive: true });
    window.addEventListener('resize', () => { this.width = -1; this.later(); });
    // Shown or resized without a window resize (a pane opening, the layout changing): measured and drawn again.
    if (window.ResizeObserver) new ResizeObserver(() => { if (el.clientWidth !== this.width || !this.hRow) { this.width = -1; this.later(); } }).observe(el);
  }
  VirtualList.range = range;
  VirtualList.prototype.later = function () {
    if (this.queued) return;
    this.queued = true;
    const go = () => { this.queued = false; this.render(false); };
    if (window.requestAnimationFrame) window.requestAnimationFrame(go); else setTimeout(go, 16);
  };
  // The heights of a header and a row in this layout, measured from samples of the real items.
  VirtualList.prototype.measure = function () {
    const head = this.items.find((x) => x.head), row = this.items.find((x) => !x.head);
    if (!row) return;
    this.el.innerHTML = (head ? this.draw(head) : '') + this.draw(row);
    const kids = this.el.children;
    const h = (k) => (kids[k] ? kids[k].getBoundingClientRect().height : 0);
    const hh = head ? h(0) : 0, hr = h(head ? 1 : 0);
    if (hr > 0) { this.hRow = hr; this.hHead = hh || this.hHead || hr; this.width = this.el.clientWidth; }
    this.drawn = null;
  };
  VirtualList.prototype.set = function (items, empty) {
    this.items = items; this.empty = empty || '';
    this.heads = items.map((x) => !!x.head);
    let h = -1;
    this.headOf = items.map((x, i) => { if (x.head) h = i; return h; });
    this.offsets = null;
    this.render(true);
  };
  VirtualList.prototype.refresh = function () { this.width = -1; this.render(true); };
  VirtualList.prototype.render = function (force) {
    const el = this.el, n = this.items.length;
    if (!n) { el.innerHTML = this.empty; this.drawn = null; return; }
    if (this.width !== el.clientWidth || !this.hRow) {
      const keep = el.scrollTop;
      this.measure();
      this.offsets = null;
      el.scrollTop = keep;
      force = true;
    }
    if (!this.hRow) {                                   // not shown yet (no size): draw the first items plainly
      el.innerHTML = this.items.slice(0, 40).map(this.draw).join('');
      this.drawn = null;
      return;
    }
    if (!this.offsets) this.offsets = layout(this.heads, this.hHead, this.hRow);
    const r = range(n, this.heads, this.hHead, this.hRow, el.scrollTop, el.clientHeight || 600, EXTRA, this.offsets);
    // Scrolling: drawn again only when the items in view come within a few of either end of what's drawn.
    const d = this.drawn, MARGIN = 3;
    if (!force && d && (d.from === 0 || r.first - d.from >= MARGIN) && (d.to === n || d.to - 1 - r.last >= MARGIN)) return;
    const o = r.offsets;
    let html = '', top = o[r.from];
    // The header of the first drawn row's group, just above it (so it sticks at the top), unless it's drawn anyway.
    const g = this.headOf[r.from];
    if (g >= 0 && g < r.from) { top -= this.hHead; html += this.draw(this.items[g]); }
    for (let i = r.from; i < r.to; i++) html += this.draw(this.items[i]);
    const bottom = r.total - o[r.to];
    const st = el.scrollTop;
    el.innerHTML = `<div class="vspace" style="height:${Math.max(0, top)}px"></div>` + html + `<div class="vspace" style="height:${Math.max(0, bottom)}px"></div>`;
    if (el.scrollTop !== st) el.scrollTop = st;
    this.drawn = { from: r.from, to: r.to };
  };
  VirtualList.prototype.indexOf = function (fn) { return this.items.findIndex(fn); };
  VirtualList.prototype.scrollTo = function (i, block) {
    if (i < 0 || i >= this.items.length) return;
    if (!this.hRow) this.render(true);
    if (!this.hRow) return;
    if (!this.offsets) this.offsets = layout(this.heads, this.hHead, this.hRow);
    const el = this.el, y = this.offsets[i], h = this.heads[i] ? this.hHead : this.hRow, vh = el.clientHeight;
    if (block === 'center') el.scrollTop = Math.max(0, y - (vh - h) / 2);
    else if (y < el.scrollTop + this.hHead) el.scrollTop = Math.max(0, y - this.hHead);
    else if (y + h > el.scrollTop + vh) el.scrollTop = y + h - vh;
    this.render(true);
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = VirtualList;
  else (window.Arranger = window.Arranger || {}).VirtualList = VirtualList;
}());
