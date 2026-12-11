// Arranger page: the DOM and Web MIDI wiring. The logic lives in the classes it loads (chord-detector.js,
// keyboard-input.js, midi-ports.js, ...), which have no DOM and are tested in Node.
// Plain JS, no libraries or network (only the page's own files, e.g. defaults/): it must run unmodified in desktop Chrome and inside the MIDI Charmer AUv3
// (iPad, iOS 15 WebKit: no class fields, no .at(), no container queries).
(function () {
  'use strict';
  const A = window.Arranger;
  const N = A.ChordNames;
  const $ = (id) => document.getElementById(id);
  // A file's prefetch link in index.html (by data-file: its whole name, else its last part, for a name a saver
  // rewrote, e.g. midiweb://…/library/library.json). Its href is the file's address, also in a saved copy.
  function linkFor(path) {
    const links = Array.from(document.querySelectorAll('link[rel="prefetch"][data-file]'));
    const last = (p) => String(p).split('/').pop();
    return links.find((x) => x.getAttribute('data-file') === path) || links.find((x) => last(x.getAttribute('data-file')) === last(path)) || null;
  }
  const linked = (path) => { const l = linkFor(path); return l ? l.href : undefined; };
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const STORE = 'arranger-settings';

  // ---------- settings ----------
  function load() { try { return JSON.parse(localStorage.getItem(STORE) || '{}') || {}; } catch (e) { return {}; } }
  const saved = load();
  const state = {
    kbPort: saved.kbPort || {},                  // { id, name } of the keyboard input, or { none: true }
    channel: saved.channel == null ? 0 : saved.channel,
    split: saved.split == null ? 55 : saved.split,
    // KEYBOARD's CHANNEL and SPLIT for each input used, like the controls' assignments: [{ port: ref, channel, split }].
    // Choosing a port (or finding it again at start) brings its own back; channel and split above are the ones in use.
    kbDevices: Array.isArray(saved.kbDevices) ? saved.kbDevices : [],
    memory: saved.memory == null ? true : !!saved.memory,
    styleId: saved.styleId || null,              // the style last loaded from the library
    outPort: saved.outPort || {},                // { id, name } of the output, or { none: true }
    outMode: saved.outMode === 'midi' ? 'midi' : 'synth', // OUTPUT › SOUND: the built-in SoundFont synth (default: it has a bank, FreeFont) or a MIDI port
    // The default PARTS setup is the built-in one (ChannelMap defaults). Older versions saved PARTS changes here for
    // every style (a part muted once stayed muted everywhere); that saved setup is dropped. A style's own changes are
    // in its settings (parts), kept by its music hash.
    channelMap: {},
    chordStart: !!saved.chordStart,              // a chord played while stopped starts the style
    controls: saved.controls || [],              // Controls.toJSON(): [{ action, port, channel, type, number }] (older: an object)
    controlsDevice: saved.controlsDevice || null, // CONTROLS › DEVICE shown: a port ref, { any: true }, or null (pick one)
    collapsed: saved.collapsed || {},            // style list: group -> collapsed (a folder's name, or 'tag:disco', 'bpm:80', …)
    partsOpen: !!saved.partsOpen,                // the PARTS table shown (the bar opens / closes it)
    padOpen: !!saved.padOpen,                    // the CHORDS pad shown (its tab opens / closes it)
    padKey: Number.isInteger(saved.padKey) ? saved.padKey : 0,   // the pad's key, a pitch class (0 = C)
    // Pad index -> its quality where the quality bar changed it ('', '7', 'M7', 'm', 'm7', 'm9', 'm7b5', 'dim7'), the
    // same in every key: V set to 7 stays V7 when the key moves. Older saves: padTypes kept one set per key (the set
    // of the key shown is kept), and before that padType held one set.
    padQualities: saved.padQualities ||
      (saved.padTypes ? saved.padTypes[Number.isInteger(saved.padKey) ? saved.padKey : 0] : saved.padType) || {},
    padSel: Number.isInteger(saved.padSel) ? saved.padSel : 2,   // the pad the quality bar shows (the last one pressed; I at first)
    // SORT (the lines by the star): the style list grouped by folder, tag, meter, bpm or main variations, or 'none' (A to Z). Older versions had
    // LAYOUT › SHOW FOLDERS: off there is A to Z here.
    browse: saved.browse === 'genre' ? 'tag' : ['folder', 'tag', 'meter', 'bpm', 'mains', 'none'].indexOf(saved.browse) >= 0 ? saved.browse
      : saved.showFolders === false ? 'none' : 'folder',
    styleFx: !!saved.styleFx,                    // OUTPUT › STYLE REVERB / CHORUS: send the style's CC 91 / 93 (off: the synth keeps its own)
    playInBackground: !!saved.playInBackground,  // OUTPUT › PLAY IN BACKGROUND: don't stop when the page is hidden
    defaultsAdded: !!saved.defaultsAdded,        // the built-in styles (defaults/) were offered (older versions: once)
    defaultsVersion: saved.defaultsVersion || 0, // the newest built-in styles offered ("since" in defaults/library.json)
  };
  function save() {
    try { localStorage.setItem(STORE, JSON.stringify(state)); } catch (e) { /* private mode, full storage */ }
  }

  // ---------- chords and keyboard ----------
  const detector = new A.ChordDetector({
    memory: state.memory,
    onChord: (c) => { if (c) endSoloPerc(); renderChord(c); player.setChord(c); fromKeys(); markPad(); },     // null (memory off, keys up): rhythm only
    // SYNC START (once) or CHORD STARTS STYLE (always): a chord while stopped starts the style.
    onPress: () => {
      endSoloPerc();                               // the same chord again (no chord change) counts too
      if (fromKeys()) markPad();
      if (!current || player.playing || !(sync.armed || state.chordStart)) return;
      sync.armed = false;
      startStop();
    },
  });
  const sync = { armed: false };
  // SOLO PERCUSSION ends when a chord is played (keys, the CHORDS pad): the other parts come back with it.
  function endSoloPerc() {
    if (!player.soloPercussion) return;
    player.setSoloPercussion(false);
    setStatus('Solo percussion off: a chord was played.');
  }
  const keyboard = new A.KeyboardInput({
    channel: state.channel, split: state.split,
    lower: detector,   // the keys from the split up aren't played: the player's own synth or app plays the right hand
    onSplit: (note) => {
      state.split = note; rememberKb(); save();
      $('kb-split').value = String(note);
      $('kb-learn').setAttribute('aria-pressed', 'false');
    },
  });

  // The chord name, shrunk to fit its box when it's long (Bbm7b5/Ab): from the full size down in 4 px steps, 28 px at
  // the least.
  // Chord names are spelled with flats (Db, Gb, not C#, F#). As shown: flats and sharps as the music signs, major 7
  // as a triangle (C△, Am△ for mM7), half-diminished as ø (Bø, Bø/F). The signs are drawn (small SVGs sized with the
  // text), not typed: symbol characters come out tiny or low on the iPad. M7#11 and the like keep their letters.
  const TRI7_SVG = '<svg class="tri7" viewBox="0 0 14 14" aria-label="major 7"><path d="M7 1.8 12.6 12H1.4z"/></svg>';
  const FLAT_SVG = '<svg class="acc" viewBox="0 0 8 16" aria-label="flat"><path d="M2 .8v14c3.6-1.7 5.2-3.7 5.2-5.4 0-1.5-1-2.3-2.3-2.3-1.1 0-2.2.6-2.9 1.6"/></svg>';
  const SHARP_SVG = '<svg class="acc sharp" viewBox="0 0 10 16" aria-label="sharp"><path d="M3.6 1.5v13.2M6.6 1v13.2"/><path class="bar" d="M1.4 6.6 8.8 4.9M1.4 11.2l7.4-1.7"/></svg>';
  const DIM_SVG = '<svg class="dimo" viewBox="0 0 10 10" aria-label="diminished"><circle cx="5" cy="5" r="3.4"/></svg>';
  // Text with b / # (and markers for the triangle and the diminished circle) as HTML: every other character escaped.
  const accHtml = (text) => text.split('').map((ch) => (ch === 'b' ? FLAT_SVG : ch === '#' ? SHARP_SVG : ch === '\u0001' ? TRI7_SVG
    : ch === '\u0002' ? DIM_SVG : esc(ch))).join('');
  // Diminished as a small raised circle: B°7 (dim7), B° (dim).
  const chordHtml = (name) => accHtml(name.replace(/m7b5(?=\/|$)/, 'ø').replace(/M7(?=\/|$)/, '\u0001').replace(/dim7?(?=\/|$)/, '\u0002'));   // dim and dim7: the circle alone
  function renderChord(c) {
    const el = $('chord');
    el.innerHTML = c ? chordHtml(N.chordName(c, 'flats')) : '–';
    el.style.fontSize = '';
    let size = parseFloat(getComputedStyle(el).fontSize) || 92;
    while (el.scrollWidth > el.clientWidth + 1 && size > 28) { size -= 4; el.style.fontSize = size + 'px'; }
  }

  // ---------- CHORDS pad ----------
  // Eight chords of a key, for playing without a keyboard: B♭ F C G on top, Dm Am Em Bm below (in C; they move with
  // the key). A tap plays the chord as if its keys were pressed (detector.play: SYNC START, CHORD STARTS STYLE and the
  // chord change on the beat work the same) and selects the pad. The bar at the side shows the selected pad's quality
  // (M, which steps on to 7, M7 and 6 when tapped again; m, to m7 and m9; ø = half-diminished, m7b5, to dim7); tapping
  // another quality changes that pad (kept when the key moves: V7 stays V7), and the chord
  // at once if it's the one playing.
  // The pad shows its chord with that quality, and its numeral (IV, iv, …).
  // ‹ › move the key by fifths; holding a pad makes its root the key. The CHORDS tab inside the chord box's right edge
  // shows or hides the pad (remembered): open, the pad takes the box's place, with the chord and the counter shrunk
  // to a line above it.
  const PAD = [   // [semitones from the key, quality by default, numeral (upper case)]
    [10, '', 'bVII'], [5, '', 'IV'], [0, '', 'I'], [7, '7', 'V'],
    [2, 'm', 'II'], [9, 'm', 'VI'], [4, 'm', 'III'], [11, 'm', 'VII']];
  // The quality bar: [type, label], three buttons that each step on when tapped again, the label showing the step:
  // M, 7, M7 (a triangle), 6, M; m, m7, m9, m; ø (half-diminished), dim7 (shown as °), ø.
  const QUALITIES = [['', 'M'], ['m', 'm'], ['m7b5', 'ø']];
  const CYCLES = { '': ['', '7', 'M7', '6'], m: ['m', 'm7', 'm9'], m7b5: ['m7b5', 'dim7'] };
  const MINORS = CYCLES.m;
  // A pad's quality: what the bar set for it, else its default. The same in every key.
  const padType = (k) => (k in state.padQualities ? state.padQualities[k] : PAD[k][1]);
  const isMinor = (type) => MINORS.indexOf(type) >= 0 || type === 'm7b5' || type === 'dim7';
  const padChord = (k) => ({ root: (state.padKey + PAD[k][0]) % 12, type: padType(k), bass: null });
  // A chord played on the keyboard selects nothing on the pad: no pad lit, no outline, no quality lit, until a pad or
  // a quality is tapped again (padShown: the outline and quality). The yellow pad is only for a chord a pad played
  // (padLit), never for the keyboard's, even when its chord is on the pad. padTapping: the chord callbacks are
  // running for a pad's tap.
  let padShown = true, padLit = false, padTapping = false;
  function fromKeys() {
    if (padTapping || (!padShown && !padLit)) return false;
    padShown = false; padLit = false;
    return true;
  }
  function renderPad() {
    const panel = document.querySelector('.chord-panel'), was = panel.classList.contains('pad-open');
    panel.classList.toggle('pad-open', state.padOpen);
    $('chords-tab').setAttribute('aria-expanded', String(state.padOpen));
    if (was !== state.padOpen) { renderChord(detector.chord); counterFit = ''; lastCounter = ''; }   // sized again for the box
    if (!state.padOpen) return;
    $('pad-key').innerHTML = accHtml(N.pcName(state.padKey, 'flats'));
    $('pad-grid').innerHTML = PAD.map((p, k) => {
      const numeral = isMinor(padType(k)) ? p[2].replace(/[IV]+/, (r) => r.toLowerCase()) : p[2];   // bVII -> bvii
      const name = N.chordName(padChord(k), 'flats'), shown = name.replace(/m7b5$/, 'ø').replace(/M7$/, '△').replace(/dim7?/, '°');   // its width, for the font size
      return `<button type="button" class="pad-chord" data-pad="${k}">` +
        `<small>${accHtml(numeral)}</small><b${shown.length > 4 ? ' class="long"' : ''}>${chordHtml(name)}</b></button>`;
    }).join('');
    const sel = padType(state.padSel);
    $('pad-quality').innerHTML = QUALITIES.map((q) => {
      const cycle = CYCLES[q[0]], on = cycle.indexOf(sel) >= 0;
      const label = !on || sel === q[0] ? q[1] : chordHtml(sel);   // the step it's at (7, △, 6, m7, m9, °)
      return `<button type="button" data-on="${on}" data-type="${q[0]}" data-step="${esc(label)}" data-plain="${q[1]}">${label}</button>`;
    }).join('');
    markPad();
  }
  // After a pad's tap: that pad lit (the chord playing), outlined (the one the quality bar shows) and its quality lit.
  // After a chord from the keyboard: none of them. Only classes change (called on every chord).
  function markPad() {
    if (!state.padOpen) return;
    const now = detector.chord;
    Array.prototype.forEach.call($('pad-grid').children, (b) => {
      const k = Number(b.getAttribute('data-pad'));
      b.classList.toggle('on', padLit && !!now && N.sameChord(padChord(k), now));
      b.classList.toggle('sel', padShown && k === state.padSel);
    });
    Array.prototype.forEach.call($('pad-quality').children, (b) => {
      const on = padShown && b.getAttribute('data-on') === 'true';
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
      const label = b.getAttribute(padShown ? 'data-step' : 'data-plain');   // nothing selected: M, m, ø, no step
      if (b.innerHTML !== label) b.innerHTML = label;
    });
  }
  $('chords-tab').addEventListener('click', () => { state.padOpen = !state.padOpen; save(); renderPad(); });
  $('pad-key-down').addEventListener('click', () => { state.padKey = (state.padKey + 5) % 12; save(); renderPad(); });
  $('pad-key-up').addEventListener('click', () => { state.padKey = (state.padKey + 7) % 12; save(); renderPad(); });
  let padHold = null, padHeld = false;
  $('pad-grid').addEventListener('pointerdown', (ev) => {
    const b = ev.target.closest('.pad-chord');
    padHeld = false;
    if (!b) return;
    clearTimeout(padHold);
    padHold = setTimeout(() => {
      padHeld = true;
      state.padKey = padChord(Number(b.getAttribute('data-pad'))).root; save(); renderPad();
    }, 550);
  });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((t) => $('pad-grid').addEventListener(t, () => clearTimeout(padHold)));
  $('pad-grid').addEventListener('click', (ev) => {
    const b = ev.target.closest('.pad-chord');
    if (!b) return;
    if (padHeld) { padHeld = false; return; }       // the hold changed the key: not a tap
    const k = Number(b.getAttribute('data-pad'));
    padShown = true; padLit = true;
    if (k !== state.padSel) { state.padSel = k; save(); renderPad(); }
    padTapping = true;
    try { detector.play(padChord(k)); } finally { padTapping = false; }
    markPad();
  });
  $('pad-quality').addEventListener('click', (ev) => {
    const q = ev.target.closest('[data-type]');
    if (!q) return;
    const k = state.padSel, playing = !!detector.chord && N.sameChord(padChord(k), detector.chord);
    let type = q.getAttribute('data-type');
    const cycle = CYCLES[type], at = cycle ? cycle.indexOf(padType(k)) : -1;
    if (at >= 0) type = cycle[(at + 1) % cycle.length];   // tapped again: the next step (7, △, 6, M; m7, m9, m; °7, ø)
    if (type === PAD[k][1]) delete state.padQualities[k]; else state.padQualities[k] = type;
    padShown = true;
    save(); renderPad();
    if (playing && padLit) {                        // the pad's chord playing takes its new quality at once
      padTapping = true;
      try { detector.play(padChord(k)); } finally { padTapping = false; }
      markPad();
    }
  });

  // ---------- MIDI ----------
  const midi = { access: null, input: null, output: null };
  const hub = new A.MidiPorts.InputHub();
  function setConn(text, cls) { const el = $('conn-status'); el.textContent = text; el.className = 'status ' + cls; }
  function setStatus(text) { $('status-text').textContent = text || ''; }

  // A port menu: (none) plus each port, kept apart by id; ports sharing a name are numbered ("Bluetooth 1", "Bluetooth 2").
  // Port menus give each port its place in the list as the value (not its id: some browsers have no usable ids).
  function fillPortMenu(sel, ports, current) {
    sel.innerHTML = '<option value="">(none)</option>' + ports.map((p, k) => `<option value="${k}">${esc(A.MidiPorts.label(ports, p))}</option>`).join('');
    sel.value = current && ports.indexOf(current) >= 0 ? String(ports.indexOf(current)) : '';
  }
  const chosen = (ports, value) => (value === '' ? null : ports[Number(value)] || null);

  // KEYBOARD per input: the channel and split last set while it was the keyboard (state.kbDevices).
  const kbRef = () => {
    if (!midi.input || !midi.access) return null;
    return A.MidiPorts.ref(A.MidiPorts.list(midi.access.inputs), midi.input);
  };
  function rememberKb() {
    const ref = kbRef();
    if (!ref) return;
    const i = state.kbDevices.findIndex((d) => A.Controls.sameDevice(d.port, ref));
    const entry = { port: ref, channel: state.channel, split: state.split };
    if (i >= 0) state.kbDevices[i] = entry; else state.kbDevices.push(entry);
  }
  // The input's own channel and split, if it has them; else it keeps the ones showing (and they become its own).
  function recallKb() {
    const ref = kbRef();
    if (!ref) return;
    const d = state.kbDevices.find((x) => A.Controls.sameDevice(x.port, ref));
    if (!d) { rememberKb(); save(); return; }
    if (d.channel === state.channel && d.split === state.split) return;
    if (d.channel !== state.channel) detector.allOff();
    state.channel = d.channel; state.split = d.split;
    keyboard.channel = state.channel; keyboard.split = state.split;
    $('kb-channel').value = String(state.channel);
    $('kb-split').value = String(state.split);
    save();
  }

  function connect() {
    if (!midi.access) return;
    const ins = A.MidiPorts.list(midi.access.inputs);
    hub.setPorts(ins);
    const input = A.MidiPorts.pick(ins, state.kbPort);
    midi.input = input;
    recallKb();
    hub.route('keyboard', input, (data) => keyboard.handle(data), 0);
    // Controls listen on every input and come first: a foot switch's messages never reach the keyboard.
    hub.routeAll('controls', (data, port) => controls.handle(data, port), 10);
    renderControls();
    fillPortMenu($('kb-port'), ins, input);
    pickOutput();
    if (input) setConn('Connected', 'on');
    else setConn(ins.length ? 'No keyboard' : 'No MIDI inputs', 'off');
    setStatus(input ? input.name : '');
  }

  // The output the player sends to: the built-in synth (OUTPUT › SOUND: SOUNDFONT) or the chosen MIDI port.
  function pickOutput() {
    const outs = midi.access ? A.MidiPorts.list(midi.access.outputs) : [];
    const port = A.MidiPorts.pick(outs, state.outPort);
    const output = state.outMode === 'synth' ? synth : port;
    if (output !== midi.output) {
      if (player.playing) player.stop();           // changing the output stops the song
      outbox.dropNotes(); outbox.flush(Infinity);  // what still waits for the old port: its offs now, no new notes
      if (midi.output) panic(midi.output);         // leave nothing sounding on the old output
      if (output) panic(output);                   // nor anything a previous page left on the new one
      if (midi.output === synth) synth.park();     // the built-in synth goes quiet and stops using CPU
      if (output === synth) synth.unpark();
    }
    midi.output = output;
    fillPortMenu($('out-port'), outs, port);
    renderSynth();
  }

  async function start() {
    pickOutput();                                  // the built-in synth works without Web MIDI
    if (!navigator.requestMIDIAccess) {
      $('kb-no-midi').hidden = false;              // SETTINGS › KEYBOARD says so
      setConn('No Web MIDI', 'off');
      setStatus('Use Chrome, or the MIDI Charmer plugin on iPad.');
      return;
    }
    try {
      midi.access = await navigator.requestMIDIAccess();
    } catch (e) {
      setConn('MIDI blocked', 'off'); setStatus(e && e.message ? e.message : String(e));
      return;
    }
    midi.access.onstatechange = connect;
    connect();
  }
  // The refresh buttons in the settings (after the KEYBOARD and OUTPUT port menus): ask the browser for MIDI access again (some, like the iOS Web MIDI Browser
  // app, only list devices connected since then that way) and rebuilds every port menu. The choices stay.
  async function refreshMidi(ev) {
    const b = (ev && ev.currentTarget) || $('midi-refresh');
    b.classList.add('spin');
    if (navigator.requestMIDIAccess) {
      try {
        const fresh = await navigator.requestMIDIAccess();
        if (midi.access && midi.access !== fresh) midi.access.onstatechange = null;
        midi.access = fresh;
        midi.access.onstatechange = connect;
      } catch (e) { /* keep the access we had */ }
    }
    if (midi.access) connect();
    renderControls();
    const n = (m) => (midi.access ? A.MidiPorts.list(m).length : 0);
    setStatus(midi.access ? `MIDI ports: ${n(midi.access.inputs)} in, ${n(midi.access.outputs)} out.` : 'No Web MIDI here.');
    setTimeout(() => b.classList.remove('spin'), 400);
  }
  $('midi-refresh').addEventListener('click', refreshMidi);
  $('out-refresh').addEventListener('click', refreshMidi);

  // ---------- built-in synth ----------
  // OUTPUT › SOUND: SOUNDFONT plays the style here, through FluidSynth (WebAssembly) and a .sf2 bank. The bank
  // file is kept in IndexedDB (as the File itself, so a big bank isn't copied into memory to store it) and loads
  // again with the page. The synth has send(data, time) like a MIDI output, so the player and PANIC
  // use it as one.
  // The synth frame's scripts from their links in index.html: the addresses a saved copy (MIDIWeb) gave them.
  const synthScripts = ['libfluidsynth-2.4.6' + '.js', 'js-synthesizer.min' + '.js', 'sf-load' + '.js'].map(linked);
  const synth = new A.SoundFontSynth({ scripts: synthScripts.every(Boolean) ? synthScripts : undefined, clock: () => performance.now(), onChange: () => { renderSynth(); if (synth.status === 'stalled') rebuildSynth(); } });
  window.arrangerSynth = synth;                  // for checking from the browser's console
  const bankStore = (() => {
    const open = () => new Promise((resolve, reject) => {
      if (!window.indexedDB) { reject(new Error('No IndexedDB')); return; }
      const r = indexedDB.open('arranger-soundfont', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('bank');
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    const run = (mode, fn) => open().then((db) => new Promise((resolve, reject) => {
      const t = db.transaction('bank', mode), req = fn(t.objectStore('bank'));
      t.oncomplete = () => { db.close(); resolve(req.result); };
      t.onerror = t.onabort = () => { db.close(); reject(t.error); };
    }));
    return {
      get: () => run('readonly', (st) => st.get('current')).catch(() => null),
      put: (name, file) => run('readwrite', (st) => st.put({ name, file }, 'current')),
    };
  })();
  const sfView = { msg: '', warn: false, loading: false };
  const startWait = { timer: null, until: 0 };   // a start waiting for the sound to come back (waitForSound)
  function sfMsg(text, warn) { sfView.msg = text; sfView.warn = !!warn; renderSynth(); }
  function renderSynth() {
    const on = state.outMode === 'synth';
    $('out-mode').value = state.outMode;
    $('out-port-field').hidden = on;
    $('sf-field').hidden = !on;
    // A hidden setting's explanation goes with it (its ? is hidden too).
    if (on) { $('help-port').hidden = true; $('out-port-field').querySelector('.help-btn').setAttribute('aria-expanded', 'false'); }
    else { $('help-bank').hidden = true; $('sf-field').querySelector('.help-btn').setAttribute('aria-expanded', 'false'); }
    $('sf-name').textContent = sfView.loading ? 'Loading…' : (synth.bankName || 'No bank');
    let text = sfView.msg, warn = sfView.warn;
    if (synth.status === 'error') { text = `The synth didn't start: ${synth.error}`; warn = true; } else if (synth.status === 'starting') text = 'Starting the synth…';
    else if (!synth.bankName && !sfView.loading && !warn) text = 'Choose a General MIDI bank (.sf2).';
    $('sf-status').hidden = !on || !text;
    $('sf-status').textContent = text;
    $('sf-status').classList.toggle('warn', warn);
  }
  // A file size for people: 489 MB, 3.1 MB, 640 KB.
  function sizeText(n) {
    const mb = n / 1048576;
    return mb >= 10 ? `${Math.round(mb)} MB` : mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
  }
  async function loadBank(file, keep) {
    if (/\.(sf3|dls)$/i.test(file.name)) { sfMsg(`${file.name}: only .sf2 banks work here. Convert it to .sf2 with Polyphone (free, polyphone.io).`, true); return; }
    sfView.loading = true; sfMsg(`Loading ${file.name}…`);
    try {
      // Not kept in a variable: the synth hands the bytes on (transferred, not copied) and nothing else holds them.
      // Only their size is noted, shown after the sound count (the page's memory grows by about that much).
      let bytes = file.size || 0;
      const r = await synth.load(await file.arrayBuffer().then((buf) => { bytes = buf.byteLength; return buf; }), file.name);
      sfView.loading = false;
      const what = `${r.presets} sounds, ${sizeText(bytes)}.`;
      sfMsg(what);
      if (keep) bankStore.put(file.name, file).catch(() => sfMsg(`${what} Bank loaded, but not saved: choose it again next time.`, true));
    } catch (e) {
      sfView.loading = false;
      const why = e && e.message ? e.message : String(e);
      sfMsg(`Could not load ${file.name}${why && why !== 'Error' ? ` (${why})` : ''}. Use a .sf2 bank (convert .sf3 / .dls with Polyphone); very large banks may not fit in memory.`, true);
    }
  }
  // The audio stopped rendering (the watchdog in SoundFontSynth): new audio. The synth keeps its bank (its frame stays).
  let rebuilding = false;
  async function rebuildSynth() {
    if (rebuilding) return;
    rebuilding = true;
    if (player.playing && midi.output === synth) player.stop();
    await synth.restart();
    synthBooted = false;
    if (state.outMode === 'synth') await bootSynth();   // quietly: it's usually just a tap turning the sound back on
    rebuilding = false;
  }
  let synthBooted = false;
  // What comes with the app, in defaults/: a General MIDI bank and some styles (library.json and styles/, laid out
  // like an unzipped backup). The styles are added once, on the first start; the bank is used until one is chosen.
  // Written in two parts on purpose: MIDIWeb, saving a page for offline use, rewrites anything in a script that looks
  // like a file name into its own address (midiweb://…/ui/FreeFont.sf2), which then matched no file.
  const DEFAULT_BANK = 'FreeFont' + '.sf2';
  // Status 0 with a body is a file all the same: an app's own scheme (MIDIWeb's saved pages, midiweb://) can answer
  // without an HTTP status, so fetch says not ok.
  // Through its prefetch link in index.html when there is one (by data-file): the address a saved copy gave it.
  async function fetchDefault(path) {
    const link = linkFor(path);
    const r = await fetch(link ? link.href : 'defaults/' + path.split('/').map(encodeURIComponent).join('/'));
    if (!r.ok && r.status !== 0) throw new Error(`${path}: ${r.status}`);
    const bytes = new Uint8Array(await r.arrayBuffer());
    if (!bytes.length) throw new Error(`${path}: empty (${r.status})`);
    return bytes;
  }
  async function bootSynth() {
    if (synthBooted) return;
    synthBooted = true;
    try { await synth.start(); } catch (e) { synthBooted = false; return; }
    if (synth.bankName) return;
    const rec = await bankStore.get();
    if (rec && rec.file) { if (!synth.bankName) await loadBank(rec.file, false); return; }
    // No bank chosen yet: the one that comes with the app (defaults/, fetched each time, not kept in IndexedDB).
    if (!synth.bankName) await loadBank({ name: DEFAULT_BANK, arrayBuffer: () => fetchDefault(DEFAULT_BANK).then((b) => b.buffer) }, false);
  }
  // Browsers start audio only from a tap or a key press.
  // wake() also replaces audio that iOS interrupted (the app was in the background, another audio app played).
  ['pointerdown', 'touchend', 'keydown', 'click'].forEach((t) => document.addEventListener(t, () => { synth.wake(); startPacer(); }, true));
  // ---------- background ----------
  // In the background the browser slows the page's timers down (iOS stops them), so the player fell behind, notes
  // came late and slow, and on coming back everything it had missed went out at once. So the page stops sending:
  // the style stops (with its note-offs and MIDI clock Stop), and nothing starts
  // until the page is back. "Background": the page is hidden (another app or tab in front, the iPad's home screen,
  // the screen off). Not a mere loss of focus: clicking into another window on the Mac keeps it playing.
  const hidden = () => document.visibilityState === 'hidden';
  // OUTPUT › PLAY IN BACKGROUND (off by default) turns all of that off: the page carries on as if it were in front,
  // with whatever the browser still gives it. For apps that keep a page's sound going in the background (MIDIWeb's
  // TestFlight build on an iPhone 14, 2026-11-26). Web MIDI Browser on the iPad (iOS 15) takes the sound away whatever
  // the page does.
  const away = () => hidden() && !state.playInBackground;
  // Playing in the background, the player's timer runs about once a second (measured in MIDIWeb's TestFlight build on
  // an iPhone 14, 2026-11-26: 31 runs in 29 s; the page's clock kept time), so 100 ms ahead wasn't enough and the style
  // slowed down. Hidden, it sends 1.5 s ahead; back in front, 100 ms again. A chord or a section change in the
  // background still comes in (sounding notes follow it), a section change up to a bar later. The chord detector's
  // 10 ms wait for the last key is a timer too (it would be up to a second): hidden, a chord is read on each key.
  // That far ahead, what the page has sent can't be taken back, and a MIDI port's timestamps came out unevenly ("a
  // drunken drummer") while a chord played into the built-in synth came in late, over the old one's notes. So in the
  // background the notes wait in the page (Outbox) and go out from audio callbacks, which iOS keeps running on time:
  //   - a MIDI port: a silent ScriptProcessor (512 frames, ~12 ms) sends each one when it's due. Its AudioContext
  //     can only start on a tap: it's made on the switch and on any tap while it's on (not for the built-in synth).
  //   - the built-in synth: its own audio blocks pass them on 120 ms ahead, with their timestamps.
  // A chord change takes back what's still waiting (Outbox.push), and so does STOP.
  const FRONT_AHEAD = 100, BACK_AHEAD = 1500;
  const outbox = new A.Outbox(), synthBox = new A.Outbox();
  const pacer = { ctx: null, node: null };
  function startPacer() {
    if (!state.playInBackground || state.outMode === 'synth') return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (pacer.ctx && pacer.ctx.state !== 'closed') { if (pacer.ctx.state !== 'running') pacer.ctx.resume().catch(() => {}); return; }
    try {
      const ctx = new AC(), node = ctx.createScriptProcessor(512, 0, 1);
      node.onaudioprocess = () => { if (outbox.size) outbox.flush(performance.now() + 2); };
      pacer.ctx = ctx; pacer.node = node;
      pacePacer();
    } catch (e) { pacer.ctx = null; pacer.node = null; }
  }
  // Its callbacks only while hidden: in front, ~86 a second on the page's thread made a MIDI port's timing uneven on
  // the iPad Air 2 (2026-11-26). Disconnected, a ScriptProcessor isn't called; its AudioContext stays started.
  function pacePacer() {
    if (!pacer.node) return;
    const on = hidden() && state.playInBackground;
    if (on === !!pacer.connected) return;
    try { if (on) pacer.node.connect(pacer.ctx.destination); else pacer.node.disconnect(); pacer.connected = on; } catch (e) { /* closed */ }
  }
  function stopPacer() {
    outbox.all();
    if (pacer.node) { pacer.node.onaudioprocess = null; try { pacer.node.disconnect(); } catch (e) { /* gone */ } }
    if (pacer.ctx) pacer.ctx.close().catch(() => {});
    pacer.ctx = null; pacer.node = null; pacer.connected = false;
  }
  const bgPaced = () => hidden() && state.playInBackground && !!pacer.connected && pacer.ctx.state !== 'closed';
  const paced = bgPaced;
  // 120 ms: a little more than an audio block (~46 ms) with room to spare; more, and a chord pressed just before a
  // beat missed it (the beat's notes had gone to the synth already). Not checked against the AudioContext's state:
  // iOS may report it otherwise in the background while it plays, and the notes then went to the synth 1.5 s ahead,
  // the old chord ringing on for about a second after a change (2026-11-26). If the audio really stops, the notes
  // wait here, and the late ones are dropped on coming back (no burst).
  synth.onRender = () => { if (synthBox.size) synthBox.flush(performance.now() + 120, true); };
  const synthPaced = () => hidden() && state.playInBackground;
  function setAhead() {
    const back = hidden() && state.playInBackground;
    player.lookahead = back ? BACK_AHEAD : FRONT_AHEAD;
    detector.settleMs = back ? 0 : 10;
    pacePacer();
    // Back in front: the rest goes out, timed; note-ons already late are dropped (no burst if the audio had stopped).
    if (!hidden()) { outbox.all(performance.now() - 30); synthBox.all(performance.now() - 30); }
    if (player.playing) player.pump();
  }
  // The built-in synth also drops what it had queued: the style schedules ~100 ms ahead, and on the iPad iOS takes
  // the audio away with those notes still waiting, so the next tap that started the audio again played a bit of
  // rhythm (2026-11-25). Again on coming back, for anything that came in on the way out.
  function toBackground() {
    if (state.playInBackground) return;
    sync.armed = false;
    stopWaiting();
    const was = player.playing;
    if (was) player.stop();
    synth.quiet();
    if (was) { panic(); setStatus('Stopped: the page went to the background.'); }
    renderTransport();
  }
  document.addEventListener('visibilitychange', () => {
    setAhead();
    if (hidden()) { toBackground(); return; }
    if (!player.playing) synth.quiet();
    synth.visible();
  });
  window.addEventListener('pagehide', toBackground);
  $('out-mode').addEventListener('change', (ev) => {
    state.outMode = ev.target.value === 'synth' ? 'synth' : 'midi';
    save();
    if (state.outMode === 'synth') { synth.resume(); bootSynth(); stopPacer(); } else startPacer();
    pickOutput();
  });
  $('sf-file').addEventListener('change', async (ev) => {
    const file = ev.target.files && ev.target.files[0];
    ev.target.value = '';
    if (!file) return;
    synth.resume();
    await loadBank(file, true);
  });

  // ---------- player ----------
  // Sends with a timestamp: the player schedules ~100 ms ahead. Without an output it still runs (the display moves).
  // The PARTS setup of the loaded style: the defaults, with the style's own changes (settings.parts) on top.
  const styleMapFor = (set) => {
    const merged = JSON.parse(JSON.stringify(state.channelMap));
    const own = (set && set.parts) || {};
    Object.keys(own).forEach((pid) => { merged[pid] = Object.assign({}, merged[pid] || {}, own[pid]); });
    const map = new A.ChannelMap(merged, set && set.sounds);
    map.effects = state.styleFx;
    return map;
  };
  let channelMap = styleMapFor(null);
  // MIXER's lights (ledTick, below): declared before the player, whose send notes the times.
  let ledsOn = false, ledFrame = null;
  const ledDue = Array.from({ length: 16 }, () => []), ledUntil = new Array(16).fill(0), LED_MS = 70;
  const player = new A.StylePlayer({
    clock: () => performance.now(),
    timer: { every: (fn, ms) => setInterval(fn, ms), cancel: (h) => clearInterval(h) },
    send: (data, time) => {
      if (!midi.output) return;
      if ((data[0] & 0xF0) === 0x90 && data[2] > 0 && ledsOn) noteLed(data[0] & 0x0F, time);   // MIXER's lights
      if (midi.output !== synth && paced()) { outbox.push(midi.output, data, time); return; }
      if (midi.output === synth && synthPaced()) { synthBox.push(synth, data, time); return; }
      try { midi.output.send(data, time); } catch (e) { /* port gone */ }
    },
    onChange: () => renderTransport(),
  });
  // PANIC: on every channel, sustain off, all sound off, all notes off and reset all controllers. Also sent when the page connects to an
  // output, which ends notes left hanging by a page reloaded mid-song.
  // Not sent while the page unloads, and no MIDIOutput.clear(): Chrome 150 on macOS 12 crashed in its MIDI service
  // (2026-11-24) when both were in place; one of them is the likely cause, not confirmed which.
  function panic(out) {
    const o = out || midi.output;
    if (!o) return;
    try {
      // Also reset all controllers (121): pitch bend, mod wheel, expression; a bend left by a cut-off pattern goes too.
      for (let c = 0; c < 16; c++) { o.send([0xB0 | c, 64, 0]); o.send([0xB0 | c, 120, 0]); o.send([0xB0 | c, 123, 0]); o.send([0xB0 | c, 121, 0]); }
    } catch (e) { /* port gone */ }
    player.forget();                               // controllers reset: the style's go out again, not skipped as repeats
  }
  // A short flash on START / STOP when it acts (tap, space bar or a foot switch): it "took".
  function flashStart() {
    const b = $('start');
    b.classList.remove('took');
    void b.offsetWidth;                            // restart the animation if it's still running
    b.classList.add('took');
  }
  $('start').addEventListener('animationend', () => $('start').classList.remove('took'));
  function startStop() {
    if (!current) return;
    if (!player.playing && away()) return;         // nothing starts in the background (a chord, a foot switch)
    if (!player.playing && soundOff()) { waitForSound(); return; }
    flashStart();
    if (player.playing) {
      player.stop();
      // Up to 1.5 s already sent (see setAhead): the built-in synth drops what's waiting. A MIDI port can't take
      // back what it was sent: the pitched notes end at once, drums already sent still play.
      if (player.lookahead > FRONT_AHEAD && midi.output === synth) synth.quiet();
      outbox.dropNotes(); synthBox.dropNotes();    // what's still waiting in the page (background) is taken back
    } else { player.setChord(detector.chord); player.start(); }
    renderTransport();
  }

  // Back from the background on the iPad, iOS keeps the built-in synth's audio off until a tap on the page; a MIDI
  // key or switch doesn't count. A style started then played into the stopped synth, and its notes all came out at
  // once on the next tap (2026-11-26). So a start while the sound is off (START from a controller, SYNC START, a
  // chord) waits instead (no 'tap the page' line: START on the screen is that tap), and the style starts as soon as the sound is back and the
  // synth's clock is measured again, so it starts on time. Pressing START again cancels; so does the background.
  const soundOff = () => midi.output === synth && (synth.suspended() || synth.status !== 'ready');
  function stopWaiting(msg) {
    if (startWait.timer == null) return;
    clearInterval(startWait.timer); startWait.timer = null;
    $('start').classList.remove('waiting');
    renderSynth();
    if (msg != null) setStatus(msg);
  }
  function waitForSound() {
    if (startWait.timer != null) { stopWaiting('Start cancelled.'); return; }
    synth.resume();                                // iOS may allow it without a tap now; then no tap is needed
    $('start').classList.add('waiting');
    startWait.until = performance.now() + 30000;   // a tap much later shouldn't start a style by surprise
    startWait.timer = setInterval(() => {
      if (away() || !current || player.playing) { stopWaiting(); return; }
      if (performance.now() > startWait.until) { stopWaiting('Start cancelled: the page was never tapped.'); return; }
      if (soundOff() || !synth.timed()) return;
      stopWaiting(midi.input ? midi.input.name : '');
      startStop();
    }, 50);
    setStatus('Waiting for the sound to start…');
  }

  // ---------- settings pane ----------
  function fillMenus() {
    $('kb-channel').innerHTML = '<option value="0">ANY</option>' +
      Array.from({ length: 16 }, (_, k) => `<option value="${k + 1}">${k + 1}</option>`).join('');
    $('kb-channel').value = String(state.channel);
    let splits = '';
    for (let n = 24; n <= 96; n++) splits += `<option value="${n}">${N.noteName(n)}</option>`;
    $('kb-split').innerHTML = splits;
    $('kb-split').value = String(state.split);
    renderMemory();
  }
  function renderMemory() {
    $('chord-memory').checked = state.memory;
    $('chord-start').checked = state.chordStart;
    $('style-fx').checked = state.styleFx;
    $('play-bg').checked = state.playInBackground;
  }
  // The settings open as a window over the whole page; ✕, Escape or a tap on the dark background closes it. On phones
  // (the same sizes as the style drawer) they're a drawer that slides in from the right, under the gear, and slides
  // back out on closing (.closing plays that, then the window is hidden).
  const phoneDrawer = window.matchMedia('(max-width: 640px), (min-width: 641px) and (max-height: 400px)');
  let settingsClosing = null;
  function showSettings(on) {
    const m = $('settings-modal');
    clearTimeout(settingsClosing); settingsClosing = null;
    m.classList.remove('closing');
    if (on || m.hidden || !phoneDrawer.matches) m.hidden = !on;
    else { m.classList.add('closing'); settingsClosing = setTimeout(() => { m.hidden = true; m.classList.remove('closing'); settingsClosing = null; }, 220); }
    $('side-gear').setAttribute('aria-pressed', String(on));
  }
  const settingsOpen = () => !$('settings-modal').hidden && !settingsClosing;

  $('side-gear').addEventListener('click', () => showSettings(!settingsOpen()));
  // ? next to a setting (or a group's title): shows or hides its explanation, just under it.
  $('pane-settings').addEventListener('click', (ev) => {
    const b = ev.target.closest('.help-btn');
    if (!b) return;
    ev.preventDefault();                           // a ? inside a checkbox's label doesn't toggle it
    const el = $(b.getAttribute('data-help')), open = el.hidden;
    el.hidden = !open;
    b.setAttribute('aria-expanded', String(open));
  });
  $('settings-close').addEventListener('click', () => showSettings(false));
  $('settings-modal').addEventListener('click', (ev) => { if (ev.target === $('settings-modal')) showSettings(false); });
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && settingsOpen()) showSettings(false); });
  $('kb-port').addEventListener('change', (ev) => {
    const ins = midi.access ? A.MidiPorts.list(midi.access.inputs) : [];
    const p = chosen(ins, ev.target.value);
    state.kbPort = p ? A.MidiPorts.ref(ins, p) : { none: true };
    save(); connect();
  });
  $('kb-channel').addEventListener('change', (ev) => {
    state.channel = Number(ev.target.value); keyboard.channel = state.channel;
    detector.allOff(); rememberKb(); save();
  });
  $('kb-split').addEventListener('change', (ev) => {
    state.split = Number(ev.target.value); keyboard.split = state.split;
    rememberKb(); save();
  });
  $('kb-learn').addEventListener('click', () => {
    if (keyboard.learning) { keyboard.cancelLearn(); $('kb-learn').setAttribute('aria-pressed', 'false'); return; }
    keyboard.learn();
    $('kb-learn').setAttribute('aria-pressed', 'true');
  });
  $('out-port').addEventListener('change', (ev) => {
    const outs = midi.access ? A.MidiPorts.list(midi.access.outputs) : [];
    const p = chosen(outs, ev.target.value);
    state.outPort = p ? A.MidiPorts.ref(outs, p) : { none: true };
    save(); connect();
  });
  $('chord-start').addEventListener('change', (ev) => { state.chordStart = ev.target.checked; save(); });
  // On: the style's reverb and chorus go out again from the next style load or START; off: nothing more is sent (what
  // the synth has now stays until it's changed there).
  $('style-fx').addEventListener('change', (ev) => {
    state.styleFx = ev.target.checked; save();
    channelMap.effects = state.styleFx;
    if (player.map) player.map.effects = state.styleFx;
  });
  $('play-bg').addEventListener('change', (ev) => {
    state.playInBackground = ev.target.checked; save(); renderMemory(); setAhead();
    if (state.playInBackground) startPacer(); else stopPacer();
  });
  // Sort (the lines by the star): A–Z, or grouped by folder, tag, meter, BPM or mains.
  $('lib-browse').addEventListener('change', (ev) => {
    state.browse = ev.target.value; view.openGroup = current ? groupOf(current.entry) : null;
    save(); renderLibrary(); showCurrentRow();
  });
  $('chord-memory').addEventListener('change', (ev) => {
    state.memory = ev.target.checked; detector.setMemory(state.memory);
    save();
  });

  // ---------- style library ----------
  const TRASH_SVG = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="currentColor"><path d="M6 1h4l.5 1H14v1.5H2V2h3.5zM3 4.5h10l-.8 10.1a1 1 0 0 1-1 .9H4.8a1 1 0 0 1-1-.9zm3 2v7h1.2v-7zm2.8 0v7H10v-7z"/></svg>';
  const STORAGE_NOTE = {
    IndexedDB: 'Styles are kept in IndexedDB on this device.',
    localStorage: 'IndexedDB isn\'t available here: styles are kept in localStorage, which holds about 50-100.',
    memory: 'No storage here: imported styles are lost when the page reloads.',
  };
  // A favourite's row: a tiny yellow star before the name (before, so a long name's ellipsis never cuts it off).
  // The open / closed triangle of a folder header and the PARTS bar: points right, turned down (CSS) when open.
  const TRI_SVG = '<svg class="tri" viewBox="0 0 10 10" aria-hidden="true"><path d="M3 1.2 8.4 5 3 8.8z"/></svg>';
  const ROW_STAR = '<svg class="row-star" viewBox="0 0 24 24" width="11" height="11" aria-label="favorite"><path d="M12 2.8l2.8 5.9 6.4.8-4.7 4.4 1.2 6.3L12 17.1l-5.7 3.1 1.2-6.3-4.7-4.4 6.4-.8z"/></svg>';
  const view = { search: '', favorites: false, openGroup: null, confirmDelete: null, importing: false };
  let library = null;
  let current = null;                 // { entry, style } of the loaded style

  // SORT (the lines by the star): the styles grouped by folder (the one they were imported from), tag, meter or tempo,
  // each group under a sticky header that collapses it (saved), or A to Z under letter headers. Within a group, A to Z by name
  // (by tempo in BPM). By tag, a style is in the group of each of its tags (Untagged: none). view.openGroup: a group
  // kept open just for now (the style loaded after an import or a reload).
  const BROWSE = {
    folder: { key: (e) => e.folder || '', label: (k) => k || 'Other' },
    tag: { key: (e) => library.tags(e)[0] || '', keys: (e) => (library.tags(e).length ? library.tags(e) : ['']), label: (k) => k || 'Untagged' },
    meter: { key: (e) => e.meter, label: (k) => k },
    bpm: { key: (e) => String(Math.floor(library.bpm(e) / 20) * 20), label: (k) => `${k}–${Number(k) + 19} BPM` },
    mains: { key: (e) => String(library.mains(e)), label: (k) => `${k} main${k === '1' ? '' : 's'}` },
    none: { key: (e) => initial(library.title(e)), label: (k) => k },   // A–Z: under each name's first letter
  };
  // A name's letter for A–Z: without accents (É under E), upper case; a digit or a sign: '#', first.
  function initial(name) {
    const c = String(name).normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().charAt(0).toUpperCase();
    return c && c.toLowerCase() !== c ? c : '#';
  }
  // One collator each, made once (localeCompare with options makes one per call: ~20x slower, see StyleLibrary).
  const BASE_NUM = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true }).compare, PLAIN = new Intl.Collator().compare;
  const groupOf = (e) => (BROWSE[state.browse] ? BROWSE[state.browse].key(e) : '');
  // Folder headers keep their plain names as keys (as before SORT); the others are kept apart by a prefix.
  const shutKey = (k) => (state.browse === 'folder' ? k : state.browse + ':' + k);
  function sortGroups(keys) {
    if (state.browse === 'bpm' || state.browse === 'mains') return keys.sort((a, b) => Number(a) - Number(b));
    if (state.browse === 'none') return keys.sort((a, b) => (b === '#') - (a === '#') || PLAIN(a, b));
    if (state.browse === 'meter') {
      return keys.sort((a, b) => {
        const [an, ad] = a.split('/').map(Number), [bn, bd] = b.split('/').map(Number);
        return ad - bd || an - bn;
      });
    }
    return keys.sort((a, b) => (a === '') - (b === '') || BASE_NUM(a, b));
  }
  const byTitle = (a, b) => BASE_NUM(library.title(a), library.title(b));

  function renderLibrary() {
    if (!library) return;
    $('lib-browse').value = state.browse;
    $('lib-sort').title = 'Sorted by ' + $('lib-browse').options[$('lib-browse').selectedIndex].text;
    $('lib-fav').setAttribute('aria-pressed', String(view.favorites));
    const rows = library.list({ search: view.search, favorites: view.favorites, });
    const empty = `<div class="empty">${library.size ? 'No styles match.' : 'No styles yet. + adds style files; the folder button adds every style in a folder.'}</div>`;
    $('lib-count').textContent = library.size ? `${rows.length} of ${library.size} styles` : '';
    renderStorage();
    const groups = {};
    const keysOf = BROWSE[state.browse].keys || ((e) => [groupOf(e)]);
    rows.forEach((e) => keysOf(e).forEach((k) => { (groups[k] = groups[k] || []).push(e); }));
    const searching = !!view.search.trim();
    // The list holds headers and rows as data; only those in view are drawn (VirtualList).
    const items = [];
    sortGroups(Object.keys(groups)).forEach((k) => {
      const closed = !searching && !!state.collapsed[shutKey(k)] && k !== view.openGroup;
      items.push({ head: true, key: k, closed, count: groups[k].length });
      if (closed) return;
      const list = state.browse === 'bpm' ? groups[k].slice().sort((a, b) => library.bpm(a) - library.bpm(b) || byTitle(a, b)) : groups[k].slice().sort(byTitle);
      list.forEach((e) => items.push({ e }));
    });
    if (!libView) libView = new A.VirtualList($('lib-list'), libItemHtml);
    libView.set(items, empty);
  }
  let libView = null;
  // The first style of the list as renderLibrary orders it (first group, then its first row), with its group's key;
  // null for an empty library. Closed groups count: it's the first style whether or not its group is open.
  function firstInList() {
    const rows = library.list({ search: view.search, favorites: view.favorites });
    if (!rows.length) return null;
    const groups = {};
    const keysOf = BROWSE[state.browse].keys || ((e) => [groupOf(e)]);
    rows.forEach((e) => keysOf(e).forEach((k) => { (groups[k] = groups[k] || []).push(e); }));
    const key = sortGroups(Object.keys(groups))[0];
    const list = state.browse === 'bpm' ? groups[key].slice().sort((a, b) => library.bpm(a) - library.bpm(b) || byTitle(a, b)) : groups[key].slice().sort(byTitle);
    return { key, e: list[0] };
  }
  // A group header, or a row: the name, then its tags · meter · tempo · folder (less what the list is grouped by) ·
  // Yamaha / Roland.
  function libItemHtml(it) {
    if (it.head) {
      return `<div class="folder${it.closed ? ' closed' : ''}" data-group="${esc(it.key)}" role="button" aria-expanded="${!it.closed}">` +
        `${TRI_SVG}<span class="folder-name">${esc(BROWSE[state.browse].label(it.key))}</span>` +
        `<span class="folder-count">${it.count}</span></div>`;
    }
    const e = it.e;
    const on = current && current.entry.id === e.id ? ' on' : '';
    // Not the folder: it crowded the name out on narrow screens (the folder view groups by it anyway).
    const sub = [library.tags(e).join(', '), state.browse !== 'meter' && e.meter, library.bpm(e) + ' bpm',
      e.source === 'sty' ? 'Yamaha' : 'Roland'].filter(Boolean).join(' · ');
    return `<div class="row${on}" data-id="${esc(e.id)}">` +
      `<div class="row-main"><div class="row-name">${e.favorite ? ROW_STAR : ''}${esc(library.title(e))}</div><div class="row-sub">${esc(sub)}</div></div></div>`;
  }

  // The loaded style: name, summary, the section buttons, the parts with their channels.
  const SECTION_GROUPS = [
    { title: 'INTRO', kind: 'intro', letters: ['A', 'B', 'C'] },
    { title: 'MAIN VARIATION', kind: 'main', letters: ['A', 'B', 'C', 'D'] },
    { title: 'FILL', kind: 'fill' },
    { title: 'BREAK', kind: 'break' },
    { title: 'ENDING', kind: 'ending', letters: ['A', 'B', 'C'] },
  ];
  // The VEL ADJUST menu: -80..+80 in steps of 5, added to every note of the part.
  const CHANNEL_OPTIONS = '<option value="0">OFF</option>' + Array.from({ length: 16 }, (_, k) => `<option value="${k + 1}">CH ${k + 1}</option>`).join('');
  const VEL_MAX = 80, VEL_STEP = 5;                // VEL ADJUST: -80..+80 in steps of 5, as the menu had
  // What a part plays, by GM name: the style's voice for it, else the first program change it has anywhere (some
  // Roland parts set theirs later in a section). Drums show a kit name. With the program number, as on a GM synth.
  // As a GM synth gets it: Yamaha's Mega Voices (bank MSB 8) mapped to GM guitars and basses (ChannelMap.gmProgram).
  function programOf(part, style) {
    if (part.voice && part.voice.program != null) return A.ChannelMap.gmProgram(part.voice.msb, part.voice.program, part.role);
    let prog = part.voice && part.voice.program;
    if (prog == null) {
      style.order.some((id) => {
        const t = style.sections[id].tracks[part.id];
        const e = t && t.patterns[0].events.find((x) => x.type === 'program');
        if (e) prog = e.program;
        return prog != null;
      });
    }
    return prog;
  }
  // Guitar parts (GM programs 25-32) skip their notes below C1: Roland styles put strum / fret noise keys down there
  // (10% of the E-80 guitar notes), which a GM guitar plays as very low notes. A part is a guitar part when any of its
  // sounds is a guitar: Survive Disco's Acc 4 is brass in Intro A but a guitar in the mains, fills and endings, where
  // it plays the noise keys 1-8 (2026-11-25: heard as a strange sound the mixer seemed not to reach).
  function noteFloors(style) {
    const out = {};
    style.parts.forEach((p) => {
      if (p.role === 'drums') return;
      const progs = [];
      if (p.voice && p.voice.program != null) progs.push(p.voice.program);
      style.order.forEach((id) => {
        const t = style.sections[id].tracks[p.id];
        if (t) t.patterns.forEach((pat) => pat.events.forEach((e) => { if (e.type === 'program') progs.push(e.program); }));
      });
      if (progs.some((g) => g >= 24 && g <= 31)) out[p.id] = 24;
    });
    return out;
  }
  // Yamaha Mega Voice guitars and basses (bank MSB 8, programs below 32) keep their strum, fret and body noises from C7
  // (96) up: in the user's styles 172,000 Mega guitar notes there against 4,500 in the octave below (2026-11-27). A GM
  // guitar plays them as shrill high notes (BodhranFolk's chord 1, a fifth of its notes), so they aren't played.
  function noteCeilings(style) {
    const out = {};
    style.parts.forEach((p) => {
      const v = p.voice || {};
      if (p.role !== 'drums' && v.msb === 8 && v.program != null && v.program < 32) out[p.id] = 96;
    });
    return out;
  }
  function soundName(part, style) {
    const prog = programOf(part, style);
    if (prog == null) return '';
    if (part.role === 'drums') {
      // A kit a GM synth doesn't have is sent as the Standard Kit (ChannelMap): say so.
      return A.ChannelMap.GM_KITS.indexOf(prog) >= 0 ? `${A.GmNames.kit(prog)} · ${prog + 1}` : `Standard Kit (the style asks for kit ${prog + 1})`;
    }
    return `${A.GmNames.program(prog)} · ${prog + 1}`;
  }
  function renderStyle() {
    renderDelete();
    renderFavorite();
    $('style-edit').hidden = !current;
    if (!current) {
      $('style-name').textContent = 'No style loaded';
      $('style-sum').textContent = 'Add styles with + (files) or the folder button, then tap one.';
      $('style-sections').innerHTML = ''; $('style-parts').innerHTML = '';
      renderTransport();
      return;
    }
    const s = current.style;
    const tags = library.tags(current.entry).join(', ');
    $('style-name').textContent = library.title(current.entry);
    $('style-sum').textContent = `${tags ? tags + ' · ' : ''}${A.Style.summary(s)} · ${s.source === 'sty' ? 'Yamaha' : 'Roland'} ${s.format}`;
    // Section buttons: INTRO and ENDING letters, FILL and BREAK on the first row; the four MAINs, wide, below.
    const buttonsOf = (g) => {
      if (g.letters) {
        return g.letters.map((l) => {
          const id = g.kind + l, sec = s.sections[id];
          return `<button class="btn sec" type="button" data-kind="${g.kind}" data-letter="${l}" data-id="${id}"${sec ? '' : ' disabled'} title="${sec ? sec.bars + ' bar' + (sec.bars === 1 ? '' : 's') : 'not in this style'}">${l}</button>`;
        }).join('');
      }
      const alias = A.SectionFlow.breakAlias(s.order);   // Fill In BA as the BREAK of newer Yamaha styles
      const ids = s.order.filter((id) => (id === alias ? 'break' : s.sections[id].kind) === g.kind);
      return `<button class="btn sec wide" type="button" data-kind="${g.kind}"${ids.length ? '' : ' disabled'} title="${ids.length ? esc(ids.map((id) => s.sections[id].name).join(', ')) : 'not in this style'}">${g.title}</button>`;
    };
    const group = (kind) => SECTION_GROUPS.find((g) => g.kind === kind);
    const labelled = (kind) => `<div class="sec-group sec-${kind}"><div class="sec-title">${group(kind).title}</div><div class="sec-btns">${buttonsOf(group(kind))}</div></div>`;
    $('style-sections').innerHTML =
      `<div class="sec-row">${labelled('intro')}${labelled('ending')}<div class="sec-spacer"></div>${buttonsOf(group('fill'))}${buttonsOf(group('break'))}</div>` +
      `<div class="sec-group"><div class="sec-title">MAIN VARIATION</div><div class="sec-mains">${buttonsOf(group('main'))}</div></div>`;
    // MIXER: one vertical strip per part, as on a mixing desk: name, sound, channel and program changes, VEL ADJUST
    // (its value between an up and a down arrow) and S (solo) and M (mute) at the foot. Wide screens fit all of them; on a phone the strips scroll sideways.
    $('style-parts').innerHTML = '<div class="mix-strips">' + s.parts.map((p) => {
      const m = channelMap.get(p.id);
      return `<div class="mix-strip${m.mute ? ' muted' : ''}" data-part="${esc(p.id)}">` +
        '<span class="mix-led" aria-hidden="true"></span>' +
        `<span class="mix-name" title="${esc(p.name)}">${esc(p.name)}</span>` +
        `<span class="part-sound mix-sound">${soundCell(p)}</span>` +
        `<span class="mix-pair"><select data-ch title="Output channel">${CHANNEL_OPTIONS}</select>` +
        `<label class="mix-toggle" title="Send bank and program changes on this channel (off for a drum plugin)"><input type="checkbox" data-prg class="sr-only"${m.program ? ' checked' : ''}><span>PRG</span></label></span>` +
        `<div class="mix-velbox" title="VEL ADJUST: added to every note's velocity on this part">` +
        `<button class="mix-step" type="button" data-vel-step="${VEL_STEP}" aria-label="Velocity up, ${esc(p.name)}"><svg viewBox="0 0 10 10" aria-hidden="true"><path d="M1.2 7.2 5 1.8 8.8 7.2z"/></svg></button>` +
        '<button class="mix-vel" type="button" data-vel-reset title="Tap: back to 0"></button>' +
        `<button class="mix-step" type="button" data-vel-step="${-VEL_STEP}" aria-label="Velocity down, ${esc(p.name)}"><svg viewBox="0 0 10 10" aria-hidden="true"><path d="M1.2 2.8 5 8.2 8.8 2.8z"/></svg></button></div>` +
        '<span class="mix-sm">' +
        `<label class="mix-toggle mix-solo" title="Solo: only the soloed parts play (not saved)"><input type="checkbox" data-solo class="sr-only"${channelMap.soloed(p.id) ? ' checked' : ''}><span>S</span></label>` +
        `<label class="mix-toggle mix-mute" title="Mute this part"><input type="checkbox" data-mute class="sr-only"${m.mute ? ' checked' : ''}><span>M</span></label></span></div>`;
    }).join('') + '</div>' +
      // DEFAULTS under the strips: drops this style's own MIXER setup.
      '<div class="parts-foot"><button id="parts-defaults" class="btn" type="button" title="Drop this style\'s own MIXER setup and use the defaults" disabled>DEFAULTS</button></div>';
    Array.from($('style-parts').querySelectorAll('.mix-strip')).forEach((strip) => {
      const m = channelMap.get(strip.getAttribute('data-part'));
      strip.querySelector('[data-ch]').value = String(m.channel);
      showVel(strip, m.velocity);
    });
    showSolos();
    renderSounds();
    renderPartsHead();
    renderPartsBar();
    renderTransport();
  }
  // SOUND: a menu per part. Its first entry is the style's own sound; the others override the part's CHANNEL: every
  // part on that channel plays the chosen GM instrument (on channel 10, the chosen drum kit), and the style's own
  // program changes there are ignored. Saved with the style (settings.sounds, by channel), as PARTS changes are.
  const GM_FAMILIES = ['Piano', 'Chromatic Percussion', 'Organ', 'Guitar', 'Bass', 'Strings', 'Ensemble', 'Brass', 'Reed', 'Pipe',
    'Synth Lead', 'Synth Pad', 'Synth Effects', 'Ethnic', 'Percussive', 'Sound Effects'];
  const PROGRAM_OPTIONS = GM_FAMILIES.map((fam, f) => `<optgroup label="${fam}">` +
    Array.from({ length: 8 }, (_, k) => f * 8 + k).map((n) => `<option value="${n}">${n + 1} ${esc(A.GmNames.program(n))}</option>`).join('') +
    '</optgroup>').join('');
  const KIT_OPTIONS = '<optgroup label="Drum kits">' + A.ChannelMap.GM_KITS.map((n) => `<option value="${n}">${n + 1} ${esc(A.GmNames.kit(n))}</option>`).join('') + '</optgroup>';
  function soundCell(p) {
    const ch = channelMap.channel(p.id), over = ch ? channelMap.sound(ch) : null, own = soundName(p, current.style) || 'none';
    if (!ch) return `<span class="part-voice">${esc(own)}</span>`;          // off or muted: nothing to override
    // The name shows on two lines; the menu lies over it, invisible (a menu can't wrap its text).
    const drums = channelMap.isDrumChannel(ch);
    const shown = over == null ? own : `${over + 1} ${drums ? A.GmNames.kit(over) : A.GmNames.program(over)}`;
    return `<span class="mix-sound-name${over != null ? ' override' : ''}">${esc(shown)}</span>` +
      `<select data-sound title="Channel ${ch}'s sound: the style's, or one for every part on channel ${ch}">` +
      `<option value="">Style: ${esc(own)}</option>${drums ? KIT_OPTIONS : PROGRAM_OPTIONS}</select>`;
  }
  // The SOUND cells again (a channel or an override changed: other rows on that channel show it too).
  function renderSounds() {
    if (!current) return;
    Array.from($('style-parts').querySelectorAll('.mix-strip')).forEach((row) => {
      const p = current.style.parts.find((x) => x.id === row.getAttribute('data-part'));
      if (!p) return;
      const cell = row.querySelector('.part-sound');
      cell.innerHTML = soundCell(p);
      const sel = cell.querySelector('select'), ch = channelMap.channel(p.id);
      if (sel) sel.value = channelMap.sound(ch) != null ? String(channelMap.sound(ch)) : '';
    });
  }
  async function saveSounds() {
    if (!current) return;
    const s = settingsOfCurrent(), sounds = channelMap.soundsJSON();
    if (Object.keys(sounds).length) s.sounds = sounds; else delete s.sounds;
    await library.setSettings(current.entry.id, s);
    renderPartsHead();
  }

  // PARTS is a bar that opens the table: "7 parts on channels 2-10 · none muted". Open or closed is remembered.
  function renderPartsBar() {
    const open = !!state.partsOpen && !!current;
    $('style-parts').hidden = !open;
    leds(open);
    $('parts-toggle').setAttribute('aria-expanded', String(open));
    if (!current) { $('parts-sum').textContent = 'Load a style to see its parts'; return; }
    const parts = current.style.parts;
    const chans = parts.map((p) => channelMap.channel(p.id)).filter(Boolean);
    const muted = parts.filter((p) => channelMap.get(p.id).mute).length;
    $('parts-sum').textContent = `${parts.length} part${parts.length === 1 ? '' : 's'}` +
      (chans.length ? ` on channels ${Math.min.apply(null, chans)}–${Math.max.apply(null, chans)}` : '') +
      ` · ${muted ? muted + ' muted' : 'none muted'}` +
      (channelMap.soloCount() ? ` · ${channelMap.soloCount()} soloed` : '') +
      (Object.keys(channelMap.soundsJSON()).length ? ` · ${Object.keys(channelMap.soundsJSON()).length} sound${Object.keys(channelMap.soundsJSON()).length === 1 ? '' : 's'} changed` : '') +
      (open ? '' : ' · tap to open');
  }

  // Section buttons lit from the flow: the one playing, the one coming at the next bar line (blinking), where a
  // one-shot goes next, and while stopped the armed intro (blinking) and the selected main.
  function renderTransport() {
    const f = player.flow;
    // A drawn triangle / square (not ▶ ■, which iOS can turn into emoji), then the word.
    $('start').innerHTML = player.playing
      ? '<svg class="start-icon" viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2" width="12" height="12" rx="1.5" fill="currentColor"/></svg><span class="go-word">STOP</span>'
      : '<svg class="start-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 1.5v13l11.5-6.5z" fill="currentColor"/></svg><span class="go-word">START</span>';
    $('start').setAttribute('aria-label', player.playing ? 'Stop' : 'Start');   // phones: the icon alone (style.css: .go-word)
    $('start').classList.toggle('on', player.playing);
    $('start').disabled = !current;
    $('tempo').textContent = String(Math.round(player.tempo));
    $('vol').textContent = Math.round(player.volume * 100) + '%';
    if (!f || !current) return;
    keepIntroEnding();
    const pos = player.playing ? player.position(performance.now()) : null;
    const playingId = pos ? pos.section : null;
    Array.from($('style-sections').querySelectorAll('.sec')).forEach((b) => {
      const kind = b.getAttribute('data-kind'), id = b.getAttribute('data-id');
      const match = (x) => x && (id ? x === id : f.roleOf(x) === kind);
      b.classList.toggle('on', !!match(playingId));
      b.classList.toggle('pending', player.playing && !!match(f.pending));
      b.classList.toggle('next', player.playing && !!match(f.after) && !match(f.pending));
      // Outlined: the main START leads to, the intro START plays, the ending STOP plays (that one while playing too).
      b.classList.toggle('sel', !match(playingId) && !(player.playing && match(f.pending)) &&
        ((!player.playing && kind === 'main' && id === 'main' + f.main) || (!player.playing && !!id && id === f.intro) || (!!id && id === f.ending)));   // !!id: FILL / BREAK have none, and none selected is null
    });
  }

  // The bar / beat counter, while playing: bar number, then the pulses in their groups.
  let lastCounter = '', counterFit = '';
  // Many pulses (11/16, 15/8) made the counter wider than the CHORD box: its type (and the dots, sized in em) shrinks
  // until it fits, on one line. Measured only when the meter or the bar number's digits change, or the window resizes.
  function fitCounter() {
    const el = $('counter');
    el.style.fontSize = '';
    let size = parseFloat(getComputedStyle(el).fontSize);
    for (let k = 0; k < 15 && el.scrollWidth > el.clientWidth + 1 && size > 7; k++) { size *= 0.9; el.style.fontSize = size.toFixed(1) + 'px'; }
  }
  window.addEventListener('resize', () => { counterFit = ''; lastCounter = ''; });
  function renderCounter() {
    const pos = player.playing && player.position(performance.now());
    let html = '', fit = '';
    if (pos) {
      const m = player.meter, dots = [];
      fit = m.starts.join('') + ':' + String(pos.bar + 1).length;
      for (let p = 0; p < m.num; p++) {
        if (p && m.starts[p]) dots.push('<span class="sep">|</span>');
        dots.push(`<span class="p${m.starts[p] ? ' g' : ''}${p === pos.pulse ? ' on' : ''}"></span>`);
      }
      html = `<span class="bar">${pos.bar + 1}</span>${dots.join('')}`;
      if (pos.section !== lastSection) { lastSection = pos.section; renderTransport(); }
    } else if (lastSection) { lastSection = null; renderTransport(); }
    if (html !== lastCounter) {
      $('counter').innerHTML = html; lastCounter = html;
      if (fit !== counterFit) { counterFit = fit; if (fit) fitCounter(); }
    }
    requestAnimationFrame(renderCounter);
  }
  let lastSection = null;

  function showMessages(html) { $('msgs').innerHTML = html || ''; }
  function warningsHtml(style) {
    if (!style || !style.warnings.length) return '';
    return '<div>Reading this style:</div>' + style.warnings.map((w) => `<div class="warn">${esc(w)}</div>`).join('');
  }

  async function loadStyle(id) {
    try {
      const next = await library.load(id);
      current = next;
      const set = current.entry.settings;
      channelMap = styleMapFor(set);
      if (player.playing) {
        // Playing: the new style takes over at the next bar line, in its Main A (no intro).
        player.changeStyle(current.style, channelMap, set.groups, set.tempo, { intro: set.intro, ending: set.ending });
        player.setNoteFloors(noteFloors(current.style)); player.setNoteCeilings(noteCeilings(current.style));
        player.setVolume(set.volume != null ? set.volume : 1);
      } else {
        player.load(current.style, channelMap, set.groups);
        player.flow.select(set.intro, set.ending);
        player.setNoteFloors(noteFloors(current.style)); player.setNoteCeilings(noteCeilings(current.style));
        if (set.tempo) player.setTempo(set.tempo);
        player.setVolume(set.volume != null ? set.volume : 1);
      }
      state.styleId = id; save();
      showMessages(warningsHtml(current.style));
    } catch (e) {
      player.stop();
      current = null;
      showMessages(`<div class="warn">${esc(e.message || String(e))}</div>`);
    }
    renderStyle(); renderLibrary();
  }

  // A zip (a backup, or a pack of styles) by its first bytes, PK 3 4: iOS doesn't always keep the extension.
  async function isZip(f) {
    if (/\.zip$/i.test(f.name)) return true;
    try {
      const head = new Uint8Array(await (f.slice(0, 4).arrayBuffer ? f.slice(0, 4).arrayBuffer() : new Response(f.slice(0, 4)).arrayBuffer()));
      return head[0] === 0x50 && head[1] === 0x4B && head[2] === 3 && head[3] === 4;
    } catch (e) { return false; }
  }

  // Files from the pickers: style files only for a folder (it may hold other things), anything for a pick (the
  // content decides, and iOS doesn't always keep extensions). A zip picked with + is restored, as RESTORE does.
  async function importFiles(fileList, fromFolder) {
    if (!library || view.importing) return;
    let files = Array.from(fileList || []).filter((f) => !fromFolder || /\.(sty|stl|sth|prs|bcs|sst)$/i.test(f.name));   // .prs / .bcs / .sst: Yamaha styles too
    if (!fromFolder) {
      const zips = [];
      for (const f of files) if (await isZip(f)) zips.push(f);
      for (const z of zips) await restoreZip(z);
      if (zips.length) { files = files.filter((f) => zips.indexOf(f) < 0); if (!files.length) return; }
    }
    if (!files.length) { showMessages(fromFolder ? '<div class="warn">No style files (.sty, .prs, .bcs, .sst, .stl, .sth) in that folder.</div>' : ''); return; }
    view.importing = true;
    const items = files.map((f) => {
      const rel = f.dropPath || f.webkitRelativePath || '';   // dropPath: a file from a dropped folder (below)
      const parts = rel.split('/');
      return { name: f.name, folder: parts.length > 1 ? parts[parts.length - 2] : '',
        bytes: () => (f.arrayBuffer ? f.arrayBuffer() : new Response(f).arrayBuffer()).then((b) => new Uint8Array(b)) };
    });
    let lastPaint = 0;
    const r = await library.addMany(items, (done, total) => {
      const now = Date.now();
      if (now - lastPaint > 150 || done === total) { lastPaint = now; setStatus(`Importing ${done} / ${total}…`); }
    });
    view.importing = false;
    setStatus(midi.input ? midi.input.name : '');
    const lines = [`<div>Added ${r.added.length} style${r.added.length === 1 ? '' : 's'}` +
      (r.duplicates.length ? `, ${r.duplicates.length} already in the library` : '') +
      (r.failed.length ? `, ${r.failed.length} skipped:` : '.') + '</div>'];
    r.failed.slice(0, 30).forEach((f) => lines.push(`<div class="warn">${esc(f.name)}: ${esc(f.error)}</div>`));
    if (r.failed.length > 30) lines.push(`<div class="warn">… and ${r.failed.length - 30} more.</div>`);
    showMessages(lines.join(''));
    renderLibrary();
    // One style added: it's loaded and selected in the list, its group opened (just for now) and its row scrolled
    // into view, as after a reload.
    if (r.added.length === 1) {
      view.openGroup = groupOf(r.added[0]);
      await loadStyle(r.added[0].id);
      showCurrentRow();
    }
  }

  // + and the folder button are labels for these inputs (see index.html). The folder input only exists where folders
  // can be picked (desktop Chrome): it's made here, so iPad web views never get a webkitdirectory input at all.
  $('lib-files').addEventListener('change', (ev) => { importFiles(ev.target.files, false); ev.target.value = ''; });
  const canPickFolders = 'webkitdirectory' in document.createElement('input') && !/iPad|iPhone|iPod/.test(navigator.userAgent) &&
    !(navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);          // an iPad asking for the desktop site
  if (canPickFolders) {
    const dir = document.createElement('input');
    dir.type = 'file'; dir.id = 'lib-dir'; dir.multiple = true; dir.webkitdirectory = true; dir.className = 'sr-only'; dir.tabIndex = -1;
    $('lib-folder').after(dir);
    dir.addEventListener('change', (ev) => { importFiles(ev.target.files, true); ev.target.value = ''; });
    $('lib-folder').hidden = false;
  }
  // Desktop (a mouse, the wide layout): style files, zips and folders dragged from the computer onto the style list
  // or the STYLE box are imported as with + and the folder button. A folder takes only its style files, named by the
  // folder they're in. Nothing on the page can be dragged (no dragstart); a file dropped anywhere else is ignored,
  // so the browser doesn't open it in place of the page.
  const dropTargets = [document.querySelector('.side'), document.querySelector('.style-panel')];
  const dropOn = () => canPickFolders && window.matchMedia('(min-width: 1025px)').matches;
  const hasFiles = (ev) => ev.dataTransfer && Array.prototype.indexOf.call(ev.dataTransfer.types || [], 'Files') >= 0;
  let dropDepth = 0;
  const dropMark = (on) => dropTargets.forEach((t) => t.classList.toggle('drop-here', on));
  document.addEventListener('dragenter', (ev) => {
    if (!hasFiles(ev)) return;
    ev.preventDefault();
    if (dropOn() && dropDepth++ === 0) dropMark(true);
  });
  document.addEventListener('dragleave', (ev) => {
    if (!hasFiles(ev) || !dropOn()) return;
    if (--dropDepth <= 0) { dropDepth = 0; dropMark(false); }
  });
  document.addEventListener('dragover', (ev) => {
    if (!hasFiles(ev)) return;
    ev.preventDefault();
    const target = dropOn() && dropTargets.some((t) => t.contains(ev.target));
    ev.dataTransfer.dropEffect = target ? 'copy' : 'none';
  });
  document.addEventListener('drop', async (ev) => {
    if (!hasFiles(ev)) return;
    ev.preventDefault();
    dropDepth = 0; dropMark(false);
    if (!dropOn() || !dropTargets.some((t) => t.contains(ev.target))) return;
    // Entries, read now: the drop's items are only readable during the event.
    const entries = Array.from(ev.dataTransfer.items || []).map((it) => it.webkitGetAsEntry && it.webkitGetAsEntry()).filter(Boolean);
    const loose = [], inFolders = [];
    if (!entries.length) loose.push(...Array.from(ev.dataTransfer.files || []));
    const fileOf = (entry) => new Promise((ok, fail) => entry.file(ok, fail));
    const readAll = (dir) => new Promise((ok, fail) => {
      const reader = dir.createReader(), all = [];
      const more = () => reader.readEntries((batch) => { if (!batch.length) ok(all); else { all.push(...batch); more(); } }, fail);
      more();
    });
    async function walk(entry, top) {
      if (entry.isFile) {
        const f = await fileOf(entry);
        if (top) loose.push(f);
        else { f.dropPath = entry.fullPath.replace(/^\//, ''); inFolders.push(f); }
      } else if (entry.isDirectory) {
        for (const child of await readAll(entry)) await walk(child, false);
      }
    }
    try {
      for (const entry of entries) await walk(entry, true);
    } catch (e) { showMessages(`<div class="warn">Couldn't read what was dropped: ${esc(e.message || String(e))}</div>`); return; }
    if (loose.length) await importFiles(loose, false);
    if (inFolders.length) await importFiles(inFolders, true);
  });
  // The list is redrawn once typing pauses (150 ms), not on every key: with thousands of styles a redraw holds up the
  // page long enough that the playing style stuttered (2026-11-28, desktop Chrome).
  let searchTimer = null;
  $('lib-search').addEventListener('input', (ev) => {
    view.search = ev.target.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { searchTimer = null; renderLibrary(); }, 150);
  });
  $('lib-clear').addEventListener('click', () => { clearTimeout(searchTimer); view.search = ''; $('lib-search').value = ''; renderLibrary(); });
  $('lib-fav').addEventListener('click', () => { view.favorites = !view.favorites; renderLibrary(); });
  $('lib-list').addEventListener('click', async (ev) => {
    const head = ev.target.closest('.folder');
    if (head) {
      if (view.search.trim()) return;                 // searching shows every match; folders open again after
      const g = head.getAttribute('data-group'), k = shutKey(g);
      const shut = state.collapsed[k] && g !== view.openGroup;
      if (g === view.openGroup) view.openGroup = null;
      if (shut) delete state.collapsed[k]; else state.collapsed[k] = true;
      save(); renderLibrary();
      return;
    }
    const row = ev.target.closest('.row');
    if (!row) return;
    showStyles(false);                                // the narrow screen's drawer: the chosen style is on view
    loadStyle(row.getAttribute('data-id'));
  });
  // Narrow screens (640 px or less): the style list is a drawer (style.css), opened by the books button beside
  // the gear; ✕, Escape, a tap on the dark backdrop or picking a style closes it. Wider screens never show the button.
  function showStyles(on) {
    document.documentElement.classList.toggle('styles-open', on);
    $('styles-tab').setAttribute('aria-expanded', String(on));
  }
  $('styles-tab').addEventListener('click', () => showStyles(true));
  $('styles-close').addEventListener('click', () => showStyles(false));
  $('styles-scrim').addEventListener('click', () => showStyles(false));
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && document.documentElement.classList.contains('styles-open')) showStyles(false); });
  // ✎ by the style's name: STYLE INFO, a window to rename it (the name shown; the file keeps its own) and tag it, both
  // kept with its settings by music hash, with what the library knows of it (meter, tempo, the folder it came from,
  // the file). Every tag in the library is a button (lit: this style has it); a new one is typed (commas split) and
  // added with ADD or Enter. The tags can also go on every style of its folder at once. SAVE, or Enter with nothing
  // typed, saves; ✕, Escape or a tap outside closes without saving.
  let infoFor = null, infoTags = [];
  function showInfo(on) {
    $('info-modal').hidden = !on;
    view.confirmDelete = null; renderDelete();   // a DELETE? left asking doesn't carry over
    if (!on) { infoFor = null; return; }
    const e = current && library.entries[current.entry.id];
    if (!e) { $('info-modal').hidden = true; return; }
    infoFor = e.id;
    infoTags = library.tags(e);
    $('info-name').value = library.title(e);
    $('info-name').placeholder = library.plainName(e);
    $('info-tag').value = '';
    const fact = (k, v) => `<dt>${k}</dt><dd>${esc(v)}</dd>`;
    const mains = (e.sections || []).filter((s) => /^main/.test(s)).map((s) => s.slice(4)).sort();
    $('info-facts').innerHTML = fact('METER', e.meter) + fact('MAINS', mains.length ? `${mains.length} (${mains.join(' ')})` : '?') +
      fact('BPM', library.bpm(e) === e.tempo ? `${e.tempo}` : `${library.bpm(e)} (original: ${e.tempo})`) +
      fact('FOLDER', e.folder || '(none)') + fact('FILE', `${e.fileName} · ${e.source === 'sty' ? 'Yamaha' : 'Roland'} ${e.format || ''}`.trim()) +
      fact('ADDED', e.added ? new Date(e.added).toLocaleDateString() : '');
    renderInfoTags();                              // the name isn't focused: no keyboard popping up on phones
  }
  const folderMates = (e) => Object.keys(library.entries).map((k) => library.entries[k]).filter((x) => (x.folder || '') === (e.folder || ''));
  function renderInfoTags() {
    const has = infoTags.map((t) => t.toLowerCase());
    const all = library.allTags();
    infoTags.forEach((t) => { if (!all.some((a) => a.toLowerCase() === t.toLowerCase())) all.push(t); });
    all.sort(BASE_NUM);
    $('info-tags').innerHTML = all.map((t) =>
      `<button class="btn${has.indexOf(t.toLowerCase()) >= 0 ? ' on' : ''}" type="button" data-tag="${esc(t)}" aria-pressed="${has.indexOf(t.toLowerCase()) >= 0}">${esc(t)}</button>`).join('') ||
      '<span class="note">No tags yet.</span>';
    const e = infoFor && library.entries[infoFor];
    const n = e ? folderMates(e).length : 0;
    const b = $('info-folder-tags');
    b.hidden = !(e && n > 1 && infoTags.length);
    if (e) b.textContent = `ADD THESE TAGS TO ALL ${n} IN ${(e.folder || 'Other').toUpperCase()}`;
  }
  // The typed tags (commas split them) join the style's; Enter with nothing typed saves.
  function addTypedTags() {
    const typed = $('info-tag').value.split(',').map((t) => t.trim()).filter(Boolean);
    if (!typed.length) return false;
    infoTags = library.fixTags(infoTags.concat(typed));
    $('info-tag').value = '';
    renderInfoTags();
    return true;
  }
  async function saveInfo() {
    const id = infoFor;
    if (!id || !library.entries[id]) { showInfo(false); return; }
    addTypedTags();
    await library.setInfo(id, { title: $('info-name').value, tags: infoTags });
    showInfo(false);
    renderStyle(); renderLibrary();
  }
  $('style-edit').addEventListener('click', () => showInfo(true));
  $('info-close').addEventListener('click', () => showInfo(false));
  $('info-save').addEventListener('click', saveInfo);
  $('info-add').addEventListener('click', () => { addTypedTags(); $('info-tag').focus(); });
  $('info-modal').addEventListener('click', (ev) => { if (ev.target === $('info-modal')) showInfo(false); });
  $('info-tags').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-tag]');
    if (!b) return;
    const t = b.getAttribute('data-tag'), k = t.toLowerCase();
    const had = infoTags.some((x) => x.toLowerCase() === k);
    infoTags = had ? infoTags.filter((x) => x.toLowerCase() !== k) : infoTags.concat([t]);
    renderInfoTags();
  });
  $('info-folder-tags').addEventListener('click', async () => {
    const id = infoFor, e = id && library.entries[id];
    if (!e) return;
    addTypedTags();
    const tags = infoTags.slice(), mates = folderMates(e);
    await library.setInfo(id, { title: $('info-name').value, tags });
    const n = await library.addTags(mates.map((x) => x.id), tags);
    showInfo(false);
    renderStyle(); renderLibrary();
    showMessages(`<div>Added ${esc(tags.join(', '))} to ${n} more style${n === 1 ? '' : 's'} in ${esc(e.folder || 'Other')}.</div>`);
  });
  $('info-name').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); saveInfo(); } });
  $('info-tag').addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter') return;
    ev.preventDefault();
    if (!addTypedTags()) saveInfo();
  });
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && !$('info-modal').hidden) showInfo(false); });

  // The star next to the style name: the loaded style as a favourite (the ★ filter above the list shows only those).
  function renderFavorite() {
    const b = $('style-fav');
    b.hidden = !current;
    if (current) b.setAttribute('aria-pressed', String(!!(library.entries[current.entry.id] || current.entry).favorite));
  }
  $('style-fav').addEventListener('click', async () => {
    if (!current) return;
    const id = current.entry.id, e = library.entries[id];
    if (!e) return;
    await library.setFavorite(id, !e.favorite);
    renderFavorite();
    renderLibrary();
  });

  // The trash can in STYLE INFO (across from SAVE) deletes the loaded style from the library. Two taps: the first
  // turns it into DELETE? for 3 s (no confirm(): some iPad Web MIDI browsers don't show dialogs).
  function renderDelete() {
    const b = $('style-delete');
    const asking = !!current && view.confirmDelete === current.entry.id;
    b.classList.toggle('confirm', asking);
    b.innerHTML = asking ? 'DELETE?' : TRASH_SVG;
    b.title = asking ? 'Tap again to delete this style from the library' : 'Delete this style from the library';
  }
  $('style-delete').addEventListener('click', async () => {
    if (!current) return;
    const id = current.entry.id;
    if (view.confirmDelete !== id) {
      view.confirmDelete = id; renderDelete();
      setTimeout(() => { if (view.confirmDelete === id) { view.confirmDelete = null; renderDelete(); } }, 3000);
      return;
    }
    view.confirmDelete = null;
    player.stop();
    await library.remove(id);
    current = null; state.styleId = null; save();
    showInfo(false);
    renderStyle(); renderLibrary(); showMessages('');
  });

  // ---------- transport and parts ----------
  $('start').addEventListener('click', startEnding);
  $('panic').addEventListener('click', () => {
    sync.armed = false;
    if (player.playing) player.stop();
    panic();
    renderTransport();
    setStatus('All notes off.');
  });

  $('style-sections').addEventListener('click', (ev) => {
    const b = ev.target.closest('.sec');
    if (!b || b.disabled) return;
    player.press(b.getAttribute('data-kind'), b.getAttribute('data-letter') || (player.flow && player.flow.main));
    renderTransport();
  });
  // Tempo: − / + by 1 (hold shift for 5); holding the number (0.8 s) goes back to the style's own tempo. Saved per style.
  // Not a plain tap: the number sits next to −, and a missed tap on − jumped the tempo (90 -> 120, 2026-12-06).
  let tempoSave = 0;
  function changeTempo(bpm) {
    if (!current) return;
    player.setTempo(Math.round(bpm));
    clearTimeout(tempoSave);
    const id = current.entry.id, own = Math.round(current.style.tempo) === Math.round(player.tempo);
    tempoSave = setTimeout(() => {
      const settings = Object.assign({}, library.entries[id] ? library.entries[id].settings : {});
      if (own) delete settings.tempo; else settings.tempo = Math.round(player.tempo);
      library.setSettings(id, settings).then(renderLibrary);                 // the list shows the tempo it plays at
    }, 600);
    renderTransport();
  }
  $('tempo-down').addEventListener('click', (ev) => changeTempo(player.tempo - (ev.shiftKey ? 5 : 1)));
  $('tempo-up').addEventListener('click', (ev) => changeTempo(player.tempo + (ev.shiftKey ? 5 : 1)));
  // Calls fn once el has been held 0.8 s (used for the tempo and volume values, which sit next to their − buttons).
  function onHold(el, fn) {
    let timer = 0;
    const cancel = () => { clearTimeout(timer); timer = 0; };
    el.addEventListener('pointerdown', () => { cancel(); timer = setTimeout(() => { timer = 0; fn(); }, 800); });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach((t) => el.addEventListener(t, cancel));
  }
  onHold($('tempo'), () => { if (current) changeTempo(current.style.tempo); });
  // Style volume: − / + by 10%, 0-150%; holding the value (0.8 s) goes back to 100%, as for the tempo. Saved per style.
  // The INTRO and ENDING last selected are kept with the style (settings.intro / .ending: a section id, '' for none),
  // and selected again when it's loaded (SectionFlow.select). Checked whenever the buttons are drawn; saved on a change.
  // Only once the player has the style: while one plays, a newly picked style waits for the bar line.
  function keepIntroEnding() {
    const f = player.flow, id = current.entry.id;
    if (!f || player.style !== current.style || !library.entries[id]) return;
    const saved = library.entries[id].settings || {};
    const intro = f.intro || '', ending = f.ending || '';
    if (saved.intro === intro && saved.ending === ending) return;
    if (saved.intro == null && saved.ending == null && intro === (f.oneOf('intro', 'A') || '') && ending === (f.oneOf('ending', 'A') || '')) return;   // still the defaults
    const settings = Object.assign({}, saved, { intro, ending });
    library.setSettings(id, settings);
  }
  let volumeSave = 0;
  function changeVolume(v) {
    if (!current) return;
    player.setVolume(Math.round(Math.max(0, Math.min(1.5, v)) * 10) / 10);
    clearTimeout(volumeSave);
    const id = current.entry.id;
    volumeSave = setTimeout(() => {
      const settings = Object.assign({}, library.entries[id] ? library.entries[id].settings : {});
      if (player.volume === 1) delete settings.volume; else settings.volume = player.volume;
      library.setSettings(id, settings);
    }, 600);
    renderTransport();
  }
  $('vol-down').addEventListener('click', () => changeVolume(player.volume - 0.1));
  $('vol-up').addEventListener('click', () => changeVolume(player.volume + 0.1));
  onHold($('vol'), () => changeVolume(1));
  // PARTS changes belong to the loaded style (saved by its music hash, shared by its copies). DEFAULTS drops them.
  function settingsOfCurrent() { return Object.assign({}, current && library.entries[current.entry.id] ? library.entries[current.entry.id].settings : {}); }
  async function savePart(pid) {
    if (!current) return;
    const s = settingsOfCurrent();
    s.parts = Object.assign({}, s.parts || {});
    s.parts[pid] = channelMap.get(pid);
    await library.setSettings(current.entry.id, s);
    renderPartsHead();
  }
  // DEFAULTS, under the table: drops the loaded style's own PARTS setup; greyed out when it has none.
  function renderPartsHead() {
    const b = document.getElementById('parts-defaults');
    if (b) b.disabled = !(current && (settingsOfCurrent().parts || settingsOfCurrent().sounds));
  }
  $('style-parts').addEventListener('click', async (ev) => {
    if (!ev.target.closest('#parts-defaults') || !current) return;
    const s = settingsOfCurrent();
    const hadSounds = Object.keys(channelMap.soundsJSON());
    delete s.parts; delete s.sounds;
    await library.setSettings(current.entry.id, s);
    channelMap = styleMapFor(s); player.map = channelMap;
    hadSounds.forEach((ch) => player.refreshChannel(Number(ch)));        // the style's own sounds back at once
    renderStyle();
  });
  $('parts-toggle').addEventListener('click', () => {
    if (!current) return;
    state.partsOpen = !state.partsOpen; save();
    renderPartsBar();
  });
  $('style-parts').addEventListener('change', (ev) => {
    const row = ev.target.closest('.mix-strip');
    if (!row) return;
    const pid = row.getAttribute('data-part');
    if (ev.target.matches('[data-prg]')) channelMap.set(pid, { program: ev.target.checked });
    else if (ev.target.matches('[data-mute]')) { channelMap.set(pid, { mute: ev.target.checked }); row.classList.toggle('muted', ev.target.checked); player.silence(); }
    else if (ev.target.matches('[data-solo]')) {
      // Solo isn't saved with the style: heard at once, gone with the next style.
      channelMap.setSolo(pid, ev.target.checked);
      if (player.map === channelMap) player.silence();
      showSolos(); renderPartsBar();
      return;
    }
    else if (ev.target.matches('[data-ch]')) channelMap.set(pid, { channel: Number(ev.target.value) });
    else if (ev.target.matches('[data-sound]')) {
      // An override for the part's channel (or none): heard at once while playing, saved with the style.
      const ch = channelMap.channel(pid);
      channelMap.setSound(ch, ev.target.value === '' ? null : Number(ev.target.value));
      if (player.map === channelMap) player.refreshChannel(ch);
      saveSounds(); renderSounds(); renderPartsBar();
      return;
    } else return;
    savePart(pid);
    renderSounds();
    renderPartsBar();
  });
  // While any part is soloed, the strips of the others are dimmed (they don't play).
  function showSolos() {
    const any = channelMap.soloCount() > 0;
    Array.from($('style-parts').querySelectorAll('.mix-strip')).forEach((strip) => {
      strip.classList.toggle('unsoloed', any && !channelMap.soloed(strip.getAttribute('data-part')));
    });
  }
  // MIXER's lights: a strip's dot blinks when a note goes out on its channel, at the moment it sounds (the player
  // sends notes ~100 ms ahead, with a time). The send only notes the time; one animation frame loop, running only
  // while the MIXER is open, lights the dots. Parts sharing a channel blink together; a muted part has no channel.
  function noteLed(c, time) {
    const q = ledDue[c];
    if (q.length < 64) q.push(time == null ? performance.now() : time);
  }
  function ledTick() {
    ledFrame = null;
    if (!ledsOn) return;
    const now = performance.now(), lit = [];
    for (let c = 0; c < 16; c++) {
      const q = ledDue[c];
      while (q.length && q[0] <= now) { ledUntil[c] = q.shift() + LED_MS; }
      lit[c] = ledUntil[c] > now;
    }
    Array.from($('style-parts').querySelectorAll('.mix-strip')).forEach((strip) => {
      const ch = channelMap.channel(strip.getAttribute('data-part'));
      const on = !!ch && lit[ch - 1];
      if (strip.classList.contains('blink') !== on) strip.classList.toggle('blink', on);
    });
    ledFrame = requestAnimationFrame(ledTick);
  }
  function leds(open) {
    ledsOn = open;
    if (!open) {
      ledDue.forEach((q) => { q.length = 0; }); ledUntil.fill(0);
      if (ledFrame != null) { cancelAnimationFrame(ledFrame); ledFrame = null; }
      Array.from($('style-parts').querySelectorAll('.mix-strip.blink')).forEach((st) => st.classList.remove('blink'));
    }
    else if (ledFrame == null) ledFrame = requestAnimationFrame(ledTick);
  }

  // VEL ADJUST: the value between an up and a down arrow, steps of 5 (-80..+80). An arrow held down repeats; the value,
  // tapped, sets it back to 0. Heard at once (the channel map), saved with the style when the arrow is let go.
  function showVel(strip, v) {
    strip.querySelector('.mix-vel').textContent = v > 0 ? '+' + v : String(v);
    const [up, down] = strip.querySelectorAll('[data-vel-step]');
    up.disabled = v >= VEL_MAX; down.disabled = v <= -VEL_MAX;
  }
  function setVel(strip, v, keep) {
    v = Math.max(-VEL_MAX, Math.min(VEL_MAX, Math.round(v / VEL_STEP) * VEL_STEP));
    const pid = strip.getAttribute('data-part');
    if (channelMap.get(pid).velocity !== v) { channelMap.set(pid, { velocity: v }); showVel(strip, v); }
    if (keep) savePart(pid);
  }
  const stepVel = (b, keep) => {
    const strip = b.closest('.mix-strip');
    setVel(strip, channelMap.get(strip.getAttribute('data-part')).velocity + Number(b.getAttribute('data-vel-step')), keep);
  };
  // A tap steps once (on click, so a swipe that starts on an arrow, scrolling the strips, changes nothing). Held
  // still for 450 ms it repeats; the click after a hold is ignored.
  let velHold = null;                              // { button, id, timer, held }: an arrow pressed
  const velRelease = (ev) => {
    if (!velHold || (ev && ev.pointerId !== velHold.id)) return;
    clearTimeout(velHold.timer);
    if (velHold.held) {
      const strip = velHold.button.closest('.mix-strip');
      if (strip) setVel(strip, channelMap.get(strip.getAttribute('data-part')).velocity, true);
      const b = velHold.button;
      velHold = { button: b, ignoreClick: true };
      setTimeout(() => { if (velHold && velHold.ignoreClick) velHold = null; }, 400);
    } else velHold = null;
  };
  $('style-parts').addEventListener('pointerdown', (ev) => {
    const b = ev.target.closest('[data-vel-step]');
    if (!b || b.disabled) return;
    if (velHold) clearTimeout(velHold.timer);
    const hold = velHold = { button: b, id: ev.pointerId, held: false };
    const repeat = (ms) => { hold.timer = setTimeout(() => { if (velHold !== hold || b.disabled) return; hold.held = true; stepVel(b); repeat(90); }, ms); };
    repeat(450);
  });
  $('style-parts').addEventListener('pointerup', velRelease);
  $('style-parts').addEventListener('pointercancel', velRelease);
  $('style-parts').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-vel-step]');
    if (b) {
      if (velHold && velHold.ignoreClick && velHold.button === b) { velHold = null; return; }
      if (!b.disabled) stepVel(b, true);
      return;
    }
    const r = ev.target.closest('[data-vel-reset]');
    if (r) setVel(r.closest('.mix-strip'), 0, true);
  });

  // Space bar: start / stop (not while typing in the search box).
  document.addEventListener('keydown', (ev) => {
    if (ev.code !== 'Space' || /^(INPUT|SELECT|TEXTAREA)$/.test(ev.target.tagName)) return;
    if (!$('settings-modal').hidden || !$('info-modal').hidden) return;   // the space bar presses buttons in the windows, not START
    ev.preventDefault();
    startEnding();
  });
  // The space bar (and the Start / Ending control): start with Intro A; while playing, the first ending.
  // The START / STOP button and the space bar: start with the selected intro (none selected: straight into the
  // main); while playing, the selected ending, then stop. Pressed again during the ending, or with no ending
  // selected: stop at once. (The Start / Stop control starts and stops at once.)
  function startEnding() {
    if (!current || !player.flow) return;
    flashStart();
    if (!player.playing) { startStop(); return; }
    if (player.flow.requestStop()) startStop();
    else renderTransport();
  }

  // ---------- controls from other devices ----------
  const tapper = new A.Controls.TapTempo();
  function tap() {
    const bpm = tapper.tap(performance.now());
    if (bpm && bpm >= 20 && bpm <= 400) changeTempo(bpm);
  }
  $('tap').addEventListener('click', tap);
  const controls = new A.Controls(state.controls, {
    // With the settings open a switch only learns: its action isn't played, the status line says which it was.
    onAction: (id) => {
      if (!settingsOpen()) { doAction(id); return; }
      setStatus(`${A.Controls.ACTIONS.find((x) => x.id === id).name}: not played while the settings are open.`);
    },
    onLearn: (id, a) => {
      // Learnt from another device than the one shown: show that one (its assignments are what changed).
      const ins = midi.access ? A.MidiPorts.list(midi.access.inputs) : [];
      const p = a.port && A.MidiPorts.find(ins, a.port);
      if (a.port) { state.controlsDevice = p ? A.MidiPorts.ref(ins, p) : a.port; controls.assign(id, Object.assign({}, a, { port: state.controlsDevice })); }
      state.controls = controls.toJSON(); save();
      renderControls();
      const how = a.gesture ? ` (${a.gesture === 'hold' ? 'held' : 'double tap'})` : '';
      const pcHold = a.type === 'pc' && a.gesture === 'hold' ? ' A program change can\'t be held: choose PRESS or DOUBLE.' : '';
      setStatus(`${A.Controls.ACTIONS.find((x) => x.id === id).name}: ${A.Controls.describe(a)}${how}${p ? ' on ' + A.MidiPorts.label(ins, p) : ''}.${pcHold}`);
    },
  });
  // Next / previous main variation: the next (A -> B -> C -> D -> A) or previous (A -> D -> C -> B) main the style
  // has, as if its button was pressed (with a fill; while stopped it selects it).
  function stepMain(dir) {
    const f = player.flow;
    if (!f) return;
    const mains = f.mains();
    if (mains.length < 2) return;
    player.press('main', mains[(mains.indexOf(f.main) + dir + mains.length) % mains.length]);
    renderTransport();
  }
  function doAction(id) {
    const m = /^(intro|main|ending)([A-D])$/.exec(id);
    if (m) { player.press(m[1], m[2]); renderTransport(); return; }
    if (id === 'fill' || id === 'break') { player.press(id, player.flow && player.flow.main); renderTransport(); return; }
    // BREAK / FILL: the style's break, or its fill when it has none.
    if (id === 'breakFill') {
      const f = player.flow;
      if (f) { player.press(f.breakFor(f.main) ? 'break' : 'fill', f.main); renderTransport(); }
      return;
    }
    if (id === 'nextMain') { stepMain(1); return; }
    if (id === 'prevMain') { stepMain(-1); return; }
    // START only starts (a press while playing or waiting for the sound does nothing); IMMEDIATE STOP stops at once,
    // or cancels a start that waits for the sound or SYNC START; ENDING plays the selected ending, then stops (none
    // selected, or already in the ending: at once). START / ENDING is the space bar's: both in one.
    if (id === 'start') { if (!player.playing && startWait.timer == null) startStop(); }
    else if (id === 'stop') {
      if (player.playing) startStop();
      else if (startWait.timer != null) stopWaiting('Start cancelled.');
      else if (sync.armed) { sync.armed = false; setStatus('Sync start off.'); }
    }
    // PLAY / NEXT VAR: starts the style (as START); while it plays, the next main variation.
    else if (id === 'playNext') { if (player.playing) stepMain(1); else if (startWait.timer == null) startStop(); }
    else if (id === 'ending') { if (player.playing) { if (player.flow.requestStop()) startStop(); else renderTransport(); } }
    else if (id === 'startEnding') startEnding();
    else if (id === 'syncStart') {
      // A switch arms a start on the next chord, once (SETTINGS › KEYBOARD › SYNC START: always).
      sync.armed = !sync.armed && !player.playing;
      setStatus(sync.armed ? 'Sync start: the next chord starts the style.' : 'Sync start off.');
    }
    else if (id === 'tapTempo') tap();
    else if (id === 'tempoDown') changeTempo(player.tempo - 5);
    else if (id === 'tempoUp') changeTempo(player.tempo + 5);
    else if (id === 'soloPerc' || id === 'soloPercBass') {
      // It latches: each press of its switch turns it on, the next one off. A chord played turns it off too
      // (endSoloPerc). AND BASS keeps the bass playing with the drums; pressing the other one while on switches to it.
      const bass = id === 'soloPercBass', same = player.soloPercussion && player.soloBass === bass;
      player.setSoloPercussion(!same, bass);
      setStatus(!player.soloPercussion ? 'Solo percussion off.' : bass ? 'Solo percussion and bass: only the drums and bass play.' : 'Solo percussion: only the drums play.');
    }
  }
  // CONTROLS in the settings. DEVICE: the connected inputs, devices with assignments that aren't connected, and ANY
  // DEVICE; each keeps its own assignments and they all work at once. Below it, each action with what it's assigned to
  // on that device, its gesture (PRESS, DOUBLE, HOLD: one switch can have an action for each), LEARN and ✕. Shown first: the saved choice, else a connected device with assignments, else the
  // first input.
  function controlDevices() {
    const ins = midi.access ? A.MidiPorts.list(midi.access.inputs) : [];
    const items = ins.map((p) => ({ ref: A.MidiPorts.ref(ins, p), label: A.MidiPorts.label(ins, p), on: true }));
    controls.devices().forEach((d) => {
      if (d && !items.some((it) => A.Controls.sameDevice(it.ref, d))) items.push({ ref: d, label: `${d.name} (not connected)`, on: false });
    });
    items.push({ ref: null, label: 'ANY DEVICE', on: true });
    return items;
  }
  function shownDevice(items) {
    const want = state.controlsDevice;
    const has = (it) => controls.devices().some((d) => A.Controls.sameDevice(d, it.ref));
    return (want && items.find((it) => (want.any ? it.ref === null : A.Controls.sameDevice(it.ref, want)))) ||
      items.find((it) => it.ref && it.on && has(it)) || items[0];
  }
  const learnGesture = {};          // the gesture an action not yet assigned will be learnt as (not saved)
  const gestureOptions = (g) => A.Controls.GESTURES.map((x) => `<option value="${x.id}"${x.id === g ? ' selected' : ''}>${x.name.toUpperCase()}</option>`).join('');
  function renderControls() {
    const items = controlDevices(), dev = shownDevice(items), port = dev.ref;
    $('ctl-device').innerHTML = items.map((it, k) => `<option value="${k}">${esc(it.label)}</option>`).join('');
    $('ctl-device').value = String(items.indexOf(dev));
    const clash = controls.conflicts(port);         // the same switch on two actions: shown in red
    $('controls-list').innerHTML = A.Controls.ACTIONS.map((act) => {
      const all = controls.all(act.id, port), a = all[0], learning = controls.learning === act.id;
      const g = a ? (a.gesture || 'press') : (learnGesture[act.id] || 'press');
      // Each switch on a line of its own under the name, with its own ✕ (an action can have several: a pedal and a
      // button on one input). LEARN adds one; learning a switch it has already replaces that one.
      return `<div class="ctl-row${a ? ' set' : ''}${clash[act.id] ? ' clash' : ''}" data-act="${act.id}"${clash[act.id] ? ' title="This switch and gesture is also assigned to another action: one press does both"' : ''}><div class="ctl-line"><span class="ctl-name">${esc(act.name)}</span>` +
        `<select class="ctl-gesture" data-gesture aria-label="Gesture">${gestureOptions(g)}</select>` +
        `<button class="btn" type="button" data-learn aria-pressed="${learning}" title="${a ? 'Add another switch for this action' : 'Press a switch for this action'}">${a ? '+ LEARN' : 'LEARN'}</button></div>` +
        all.map((x, k) => `<div class="ctl-sw"><span class="ctl-what">${esc(A.Controls.describe(x))}</span><button class="btn" type="button" data-clear data-k="${k}" aria-label="Remove this switch">✕</button></div>`).join('') +
        (learning ? '<div class="ctl-sw"><span class="ctl-what">press a switch…</span></div>' : '') + '</div>';
    }).join('');
  }
  $('ctl-device').addEventListener('change', (ev) => {
    const it = controlDevices()[Number(ev.target.value)];
    if (!it) return;
    controls.cancelLearn();
    state.controlsDevice = it.ref || { any: true };
    save(); renderControls();
  });
  $('controls-list').addEventListener('click', (ev) => {
    const row = ev.target.closest('.ctl-row'), b = ev.target.closest('.btn');
    if (!row || !b) return;
    const id = row.getAttribute('data-act'), port = shownDevice(controlDevices()).ref;
    // LEARN takes the next press from any device: shown on ANY DEVICE, it's kept for any device.
    const a = controls.get(id, port);
    // A new switch takes the action's gesture (the menu), the same as its other switches.
    if (b.hasAttribute('data-learn')) { if (controls.learning === id) controls.cancelLearn(); else controls.learn(id, port === null, a ? a.gesture : learnGesture[id]); }
    else if (b.hasAttribute('data-clear')) { const x = controls.all(id, port)[Number(b.getAttribute('data-k'))]; if (x) controls.remove(id, x); }
    state.controls = controls.toJSON(); save();
    renderControls();
  });

  // The gesture: an assigned action's changes at once; an unassigned one's is what LEARN will take.
  $('controls-list').addEventListener('change', (ev) => {
    const sel = ev.target.closest('[data-gesture]'), row = ev.target.closest('.ctl-row');
    if (!sel || !row) return;
    const id = row.getAttribute('data-act'), port = shownDevice(controlDevices()).ref, a = controls.get(id, port);
    learnGesture[id] = sel.value;
    if (controls.learning === id) controls.learn(id, port === null, sel.value);
    if (a) { controls.setGesture(id, port, sel.value); state.controls = controls.toJSON(); save(); }
    renderControls();
  });

  // ---------- backup ----------
  // BACKUP › ALL downloads the whole library (a[download]: Chrome, and Safari on iPad). RESTORE adds a backup's styles
  // with their favourites and settings, or the styles in any zip of .sty / .stl files.
  function download(name, type, data) {
    const url = URL.createObjectURL(new Blob([data], { type }));
    const a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
  // BACKUP › ALL: the whole library. FAVORITES: only the starred styles (same zip format, RESTORE reads both).
  // What happened shows under BACKUP too: on a phone the settings cover the page's messages, and the browser often
  // saves the zip to Downloads without a word.
  function backupNote(html, warn) {
    const el = $('backup-status');
    el.hidden = !html; el.innerHTML = html || ''; el.classList.toggle('warn', !!warn);
  }
  async function saveZip(favoritesOnly) {
    const count = library ? library.list({ favorites: favoritesOnly }).length : 0;
    if (!count) {
      const msg = favoritesOnly ? 'No favorites yet: star a style next to its name.' : 'No styles to back up.';
      showMessages(`<div class="warn">${msg}</div>`); backupNote(msg, true);
      return;
    }
    setStatus('Making the zip…');
    backupNote(`Making the zip of ${count} ${favoritesOnly ? 'favorite' : 'style'}${count === 1 ? '' : 's'}…`);
    try {
      // ALL also keeps the controller assignments (CONTROLS), so a restore on another device needn't learn them again.
      const zip = favoritesOnly ? await A.LibraryBackup.backup(library, { favorites: true })
        : await A.LibraryBackup.backup(library, undefined, { controls: controls.toJSON() });
      const d = new Date(), pad = (x) => String(x).padStart(2, '0');
      const name = `arranger-${favoritesOnly ? 'favorites' : 'styles'}-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.zip`;
      download(name, 'application/zip', zip);
      const size = zip.length >= 1024 * 1024 ? `${(zip.length / (1024 * 1024)).toFixed(1)} MB` : `${Math.round(zip.length / 1024)} KB`;
      showMessages(`<div>Saved ${count} ${favoritesOnly ? 'favorite' : 'style'}${count === 1 ? '' : 's'} in ${esc(name)} (${size}).</div>`);
      const nCtl = favoritesOnly ? 0 : controls.toJSON().length;
      backupNote(`Downloaded <b>${esc(name)}</b>: ${count} ${favoritesOnly ? 'favorite' : 'style'}${count === 1 ? '' : 's'}` +
        `${nCtl ? ` and ${nCtl} controller assignment${nCtl === 1 ? '' : 's'}` : ''}, ${size}. It's in your Downloads folder.`);
    } catch (e) {
      showMessages(`<div class="warn">Saving failed: ${esc(e.message || String(e))}</div>`);
      backupNote(`Saving failed: ${esc(e.message || String(e))}`, true);
    }
    setStatus(midi.input ? midi.input.name : '');
  }
  // CLEAR ALL: two taps, like deleting one style (the first turns it into DELETE N STYLES? for 3 s).
  let clearAsk = 0;
  function renderClearAll() {
    const b = $('lib-clear-all');
    b.classList.toggle('confirm', !!clearAsk);
    b.textContent = clearAsk ? `DELETE ${library ? library.size : 0} STYLES?` : 'CLEAR ALL';
  }
  $('lib-clear-all').addEventListener('click', async () => {
    if (!library || !library.size) { showMessages('<div class="warn">The library is already empty.</div>'); return; }
    if (!clearAsk) {
      clearAsk = setTimeout(() => { clearAsk = 0; renderClearAll(); }, 3000);
      renderClearAll();
      return;
    }
    clearTimeout(clearAsk); clearAsk = 0;
    const n = library.size;
    player.stop();
    await library.clear();
    current = null; state.styleId = null; save();
    renderClearAll(); renderStyle(); renderLibrary();
    showMessages(`<div>Removed ${n} styles from the library.</div>`);
  });
  $('lib-backup').addEventListener('click', () => saveZip(false));
  $('lib-backup-fav').addEventListener('click', () => saveZip(true));
  $('lib-zip').addEventListener('change', async (ev) => {
    const f = ev.target.files && ev.target.files[0];
    ev.target.value = '';
    if (f) await restoreZip(f);
  });
  // A backup zip (or any zip of styles) into the library: from RESTORE, or a zip picked with +.
  async function restoreZip(f) {
    if (!library || view.importing) return;
    view.importing = true;
    try {
      const bytes = new Uint8Array(await (f.arrayBuffer ? f.arrayBuffer() : new Response(f).arrayBuffer()));
      const r = await A.LibraryBackup.restore(library, bytes, (done, total) => setStatus(`Restoring ${done} / ${total}…`));
      // The backup's controller assignments join the ones here (the same switch for an action replaces it).
      let nCtl = 0;
      if (r.appSettings && Array.isArray(r.appSettings.controls)) {
        new A.Controls(r.appSettings.controls).toJSON().forEach((a) => { controls.assign(a.action, a); nCtl++; });
        state.controls = controls.toJSON(); save();
        renderControls();
      }
      const lines = [`<div>From ${esc(f.name)}: added ${r.added.length} style${r.added.length === 1 ? '' : 's'}` +
        (r.duplicates.length ? `, ${r.duplicates.length} already in the library` : '') +
        (nCtl ? `, ${nCtl} controller assignment${nCtl === 1 ? '' : 's'}` : '') +
        (r.failed.length ? `, ${r.failed.length} skipped:` : '.') + '</div>'];
      r.failed.slice(0, 30).forEach((x) => lines.push(`<div class="warn">${esc(x.name)}: ${esc(x.error)}</div>`));
      showMessages(lines.join(''));
      backupNote(lines[0] + (r.failed.length ? '<div>The skipped files are listed on the page.</div>' : ''));
    } catch (e) {
      showMessages(`<div class="warn">Couldn't restore ${esc(f.name)}: ${esc(e.message || String(e))}</div>`);
      backupNote(`Couldn't restore ${esc(f.name)}: ${esc(e.message || String(e))}`, true);
    }
    view.importing = false;
    setStatus(midi.input ? midi.input.name : '');
    renderLibrary();
    renderStorage();
  }

  // The built-in styles (defaults/library.json), starred. Each has a version ("since", 1 when missing): a start adds
  // those newer than the newest this browser was offered, so a style added to defaults/ later reaches everyone once,
  // and one deleted on purpose doesn't come back. The first start adds all of them, unless the library already has
  // styles (then none, as before). If they can't be fetched, the next start tries again.
  async function addDefaults() {
    // Before versions there was only defaultsAdded: the first set (version 1) was offered.
    const had = state.defaultsVersion || (state.defaultsAdded ? 1 : 0);
    let manifest;
    try { manifest = JSON.parse(new TextDecoder().decode(await fetchDefault(A.LibraryBackup.MANIFEST))); } catch (e) {
      if (!had && !library.size) showMessages(`<div class="warn">The built-in styles couldn't be loaded (${esc(e && e.message ? e.message : String(e))}). The page tries again next time.</div>`);
      return;
    }
    const since = (m) => Number(m.since) || 1;
    const latest = Math.max.apply(null, [1].concat(manifest.styles.map(since)));
    if (had >= latest) return;
    if (had || !library.size) {
      const styles = manifest.styles.filter((m) => since(m) > had);
      try { await A.LibraryBackup.restoreFolder(library, Object.assign({}, manifest, { styles }), fetchDefault); } catch (e) {
        showMessages(`<div class="warn">The built-in styles couldn't be loaded (${esc(e && e.message ? e.message : String(e))}). The page tries again next time.</div>`);
        return;
      }
    }
    state.defaultsVersion = latest;
    state.defaultsAdded = true;
    save();
  }

  // STORAGE in the settings: where styles are kept, how many, and how much space their files take.
  function renderStorage() {
    const bytes = library.totalBytes();
    const size = bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`;
    const amount = library.size ? ` ${library.size} style${library.size === 1 ? '' : 's'}, ${size}.` : ' No styles yet.';
    $('storage-status').textContent = STORAGE_NOTE[library.backend.kind] + amount;
  }

  function showCurrentRow() {
    if (!libView || !current) return;
    libView.scrollTo(libView.indexOf((it) => !it.head && it.e.id === current.entry.id), 'center');
  }

  async function openLibrary() {
    library = await A.StyleLibrary.openBest(window);
    await addDefaults();
    renderLibrary();
    if (state.styleId && library.entries[state.styleId]) {
      // The style from before the reload: loaded, its group opened (just for now) and its row scrolled into view.
      view.openGroup = groupOf(library.entries[state.styleId]);
      await loadStyle(state.styleId);
      showCurrentRow();
    } else {
      // None loaded before (or it was removed): the first style in the list, as it's sorted and grouped now.
      const first = firstInList();
      if (first) {
        view.openGroup = first.key;
        await loadStyle(first.e.id);
        showCurrentRow();
      }
    }
  }

  fillMenus();
  renderChord(null);
  renderPad();
  renderStyle();
  renderControls();
  openLibrary();
  start();
  if (state.outMode === 'synth') bootSynth();
  requestAnimationFrame(renderCounter);

  // Offline as an installed app (sw.js keeps the page's files on the device). Only on the published site, or with
  // ?sw for a test: during development (localhost, the iPad over http) the files always come fresh.
  const swHere = /(^|\.)pianosnake\.com$|\.github\.io$/.test(location.hostname) || /[?&]sw\b/.test(location.search);
  if (swHere && window.isSecureContext && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => { /* runs as before, online */ });
  }
}());
