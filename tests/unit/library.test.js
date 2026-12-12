// StyleLibrary with the memory and localStorage backends.
import test from 'node:test';
import assert from 'node:assert/strict';
import { lib, styBytes, meta, text, namedSty, NOT_A_STYLE } from './helpers.js';
const StyleLibrary = lib('style-library.js');

// Stand-ins for real styles (helpers.js namedSty): what these tests need of them is a name, sections, a size.
const BEBOP = namedSty('Bebop', { tempo: 140 });
const ZORBA = namedSty('Zorba the Greek', { sections: ['Main A', 'Fill In AA', 'Intro A', 'Ending A', 'Main B', 'Fill In BB'] });
const DISCO = namedSty('Disco', { notes: 3000 });                  // big enough not to fit in the small storage below
const WALTZ = namedSty('zzwaltz', { timeSig: [3, 4] });
const style = (name, timeSig) => styBytes({ timeSig, init: [[0, meta(0x03, text(name))]], sections: [{ name: 'Main A', bars: 1, notes: [[0, 10, 36, 100, 10]] }] });

// A localStorage stand-in with a size limit.
function fakeStorage(limit) {
  const m = {};
  const used = () => Object.keys(m).reduce((s, k) => s + k.length + m[k].length, 0);
  return {
    getItem: (k) => (k in m ? m[k] : null),
    setItem: (k, v) => { const old = m[k]; m[k] = String(v); if (limit && used() > limit) { if (old == null) delete m[k]; else m[k] = old; throw new Error('QuotaExceededError'); } },
    removeItem: (k) => { delete m[k]; },
    keys: () => Object.keys(m),
  };
}

test('add, duplicates by content, load', async () => {
  const libr = await new StyleLibrary(StyleLibrary.memoryBackend()).open();
  const r = await libr.add('Bebop.sty', BEBOP, 'ombsel');
  assert.equal(r.duplicate, false);
  assert.deepEqual([r.entry.name, r.entry.folder, r.entry.source, r.entry.meter, r.entry.tempo], ['Bebop', 'ombsel', 'sty', '4/4', 140]);
  assert.equal(r.entry.sections.length, 15);
  const again = await libr.add('Copy of Bebop.sty', BEBOP);
  assert.equal(again.duplicate, true);
  assert.equal(libr.size, 1);
  assert.equal(libr.totalBytes(), BEBOP.length);
  await libr.add('Zorba.sty', ZORBA);
  assert.equal(libr.totalBytes(), BEBOP.length + ZORBA.length);
  const { entry, style: s } = await libr.load(r.entry.id);
  assert.equal(entry.id, r.entry.id);
  assert.equal(s.name, 'Bebop');
  await assert.rejects(() => libr.load('nope'), /no longer/);
});

test('files that are not styles are refused and not stored', async () => {
  const libr = await new StyleLibrary(StyleLibrary.memoryBackend()).open();
  await assert.rejects(() => libr.add('Strong1.sty', NOT_A_STYLE), /Not a Yamaha/);
  assert.equal(libr.size, 0);
});

test('addMany: progress, duplicates, failures', async () => {
  const libr = await new StyleLibrary(StyleLibrary.memoryBackend()).open();
  const src = (name, bytes) => ({ name, folder: 'fix', bytes: async () => bytes });
  const progress = [];
  const r = await libr.addMany([src('Zorba.sty', ZORBA), src('Disco.sty', DISCO), src('Zorba2.sty', ZORBA), src('Strong1.sty', NOT_A_STYLE)],
    (done, total) => progress.push(done + '/' + total));
  assert.deepEqual(r.added.map((e) => e.name), ['Zorba the Greek', 'Disco']);
  assert.deepEqual(r.duplicates, ['Zorba2.sty']);
  assert.deepEqual(r.failed.map((f) => f.name), ['Strong1.sty']);
  assert.deepEqual(progress, ['1/4', '2/4', '3/4', '4/4']);
});

test('list: sorted by name, search, favourites, meters', async () => {
  const libr = await new StyleLibrary(StyleLibrary.memoryBackend()).open();
  await libr.add('w.sty', style('Viennese Waltz', [3, 4]), 'jazzy');
  await libr.add('b.sty', style('Bossa Nova', [4, 4]), 'mix1');
  await libr.add('a.sty', style('aksak', [7, 8]), 'mix1');
  assert.deepEqual(libr.list().map((e) => e.name), ['aksak', 'Bossa Nova', 'Viennese Waltz']);
  assert.deepEqual(libr.list({ search: 'MIX1 bossa' }).map((e) => e.name), ['Bossa Nova']);
  assert.deepEqual(libr.list({ search: 'vienn' }).map((e) => e.name), ['Viennese Waltz']);
  assert.deepEqual(libr.list({ meter: '7/8' }).map((e) => e.name), ['aksak']);
  assert.deepEqual(libr.meters(), ['3/4', '4/4', '7/8']);
  const bossa = libr.list({ search: 'bossa' })[0];
  await libr.setFavorite(bossa.id, true);
  assert.deepEqual(libr.list({ favorites: true }).map((e) => e.name), ['Bossa Nova']);
});

test('settings, favourites and removal survive reopening', async () => {
  const backend = StyleLibrary.memoryBackend();
  const a = await new StyleLibrary(backend).open();
  const { entry } = await a.add('Zorba.sty', ZORBA);
  await a.setFavorite(entry.id, true);
  await a.setSettings(entry.id, { tempo: 96, groups: [3, 3, 2] });
  const b = await new StyleLibrary(backend).open();
  assert.equal(b.entries[entry.id].favorite, true);
  assert.deepEqual(b.entries[entry.id].settings, { tempo: 96, groups: [3, 3, 2] });
  await b.remove(entry.id);
  assert.equal((await new StyleLibrary(backend).open()).size, 0);
});

test('localStorage backend: round trip, and a full storage leaves nothing half-written', async () => {
  const storage = fakeStorage();
  const a = await new StyleLibrary(StyleLibrary.localBackend(storage)).open();
  const { entry } = await a.add('Disco.sty', DISCO);
  const b = await new StyleLibrary(StyleLibrary.localBackend(storage)).open();
  const { style } = await b.load(entry.id);
  assert.equal(style.name, 'Disco');
  assert.deepEqual(Array.from(await StyleLibrary.localBackend(storage).bytes(entry.id)), Array.from(DISCO));

  const small = fakeStorage(20000);
  const c = await new StyleLibrary(StyleLibrary.localBackend(small)).open();
  await c.add('Zorba.sty', ZORBA);
  await assert.rejects(() => c.add('Disco.sty', DISCO), /Quota/);
  assert.equal(c.size, 1);
  assert.equal((await new StyleLibrary(StyleLibrary.localBackend(small)).open()).size, 1);
});

test('clear removes every style, in both backends', async () => {
  for (const backend of [StyleLibrary.memoryBackend(), StyleLibrary.localBackend(fakeStorage())]) {
    const l = await new StyleLibrary(backend).open();
    await l.add('Zorba.sty', ZORBA);
    await l.add('Disco.sty', DISCO);
    await l.clear();
    assert.equal(l.size, 0);
    assert.equal((await new StyleLibrary(backend).open()).size, 0, backend.kind);
  }
});

test('music hash: another copy of a style (other bytes, same music) is not added again', async () => {
  const l = await new StyleLibrary(StyleLibrary.memoryBackend()).open();
  const a = await l.add('a.sty', style('Polka', [2, 4]), 'one');
  const b = await l.add('b.sty', style('Polka copy', [2, 4]), 'two');       // another name: other bytes, same music
  const c = await l.add('c.sty', style('Waltz', [3, 4]), 'one');
  assert.equal(b.duplicate, true);
  assert.equal(b.entry.id, a.entry.id);                                     // the one already there
  assert.equal(c.duplicate, false);
  assert.equal(l.size, 2);
  assert.notEqual(a.entry.hash, c.entry.hash);
  assert.match(a.entry.hash, /^[0-9a-f]{16}$/);
  assert.deepEqual(l.duplicates(), []);
  const r = await l.addMany([{ name: 'd.sty', folder: 'three', bytes: async () => style('Polka again', [2, 4]) },
    { name: 'e.sty', folder: 'three', bytes: async () => style('aksak', [7, 8]) }]);
  assert.deepEqual(r.duplicates, ['d.sty']);
  assert.deepEqual(r.added.map((e) => e.name), ['aksak']);
  assert.equal(l.size, 3);
});

test('settings belong to the music hash: shared by copies, kept after removal and clear', async () => {
  const backend = StyleLibrary.memoryBackend();
  const l = await new StyleLibrary(backend).open();
  const a = (await l.add('a.sty', style('Polka', [2, 4]))).entry;
  const b = (await l.add('b.sty', style('Polka copy', [2, 4]))).entry;
  await l.setSettings(a.id, { tempo: 150, volume: 0.8, parts: { bass: { channel: 9 } } });
  assert.deepEqual(l.entries[b.id].settings, { tempo: 150, volume: 0.8, parts: { bass: { channel: 9 } } });
  await l.remove(a.id); await l.remove(b.id);
  const again = (await l.add('again.sty', style('Polka once more', [2, 4]))).entry;    // a third copy, new bytes
  assert.equal(again.settings.tempo, 150);
  await l.clear();
  const reopened = await new StyleLibrary(backend).open();
  const back = (await reopened.add('a.sty', style('Polka', [2, 4]))).entry;
  assert.equal(back.settings.volume, 0.8);
});

test('hashAll gives older imports (no hash) their hash; a hash once given is kept', async () => {
  const backend = StyleLibrary.memoryBackend();
  const l = await new StyleLibrary(backend).open();
  const a = (await l.add('a.sty', style('Polka', [2, 4]))).entry;
  const real = a.hash;
  a.hash = undefined; await backend.update(a);
  const old = await new StyleLibrary(backend).open();
  assert.equal(await old.hashAll(), 1);
  assert.equal(old.entries[a.id].hash, real);
  old.entries[a.id].hash = 'kept';
  await old.load(a.id);
  assert.equal(old.entries[a.id].hash, 'kept');                 // not computed again
});

test('content ids differ for different bytes and match for the same', () => {
  const x = StyleLibrary.contentId(Uint8Array.from([1, 2, 3]));
  assert.equal(x, StyleLibrary.contentId(Uint8Array.from([1, 2, 3])));
  assert.notEqual(x, StyleLibrary.contentId(Uint8Array.from([1, 2, 4])));
  assert.match(x, /^h[0-9a-f]{8}-3$/);
});

test('openBest falls back from a broken IndexedDB to localStorage', async () => {
  const brokenIdb = { open() { const req = {}; setTimeout(() => { req.error = new Error('denied'); req.onerror(); }, 0); return req; } };
  const libr = await StyleLibrary.openBest({ indexedDB: brokenIdb, localStorage: fakeStorage() });
  assert.equal(libr.backend.kind, 'localStorage');
  const none = await StyleLibrary.openBest({});
  assert.equal(none.backend.kind, 'memory');
});

test('title and tags: shown, searched, filtered, kept by music hash', async () => {
  const libr = await new StyleLibrary(StyleLibrary.memoryBackend()).open();
  const w = (await libr.add('w.sty', style('Viennese Waltz', [3, 4]), 'jazzy')).entry;
  const b = (await libr.add('b.sty', style('Bossa Nova', [4, 4]), 'mix1')).entry;
  const a = (await libr.add('a.sty', style('aksak', [7, 8]), 'mix1')).entry;
  await libr.setInfo(w.id, { title: '  Zum  Walzer ', tags: ['Ballroom', ' dance ', 'DANCE', ''] });
  await libr.setInfo(b.id, { title: 'Bossa Nova', tags: ['latin', 'Dance', 'E80'] });
  assert.equal(libr.title(libr.entries[w.id]), 'Zum Walzer');
  assert.equal(libr.entries[w.id].name, 'Viennese Waltz');                 // the file's name is kept
  assert.deepEqual(libr.tags(libr.entries[w.id]), ['Ballroom', 'dance']);   // cleaned, no repeats
  assert.deepEqual(libr.tags(libr.entries[b.id]), ['latin', 'dance', 'E80']); // 'Dance' takes the case already used
  assert.equal(libr.entries[b.id].settings.title, undefined);              // its own name: no title kept
  assert.deepEqual(libr.list().map((e) => libr.title(e)), ['aksak', 'Bossa Nova', 'Zum Walzer']);
  assert.deepEqual(libr.list({ search: 'walzer' }).map((e) => e.id), [w.id]);
  assert.deepEqual(libr.list({ search: 'viennese' }).map((e) => e.id), [w.id]);
  assert.deepEqual(libr.list({ search: 'e80' }).map((e) => e.id), [b.id]);
  assert.deepEqual(libr.allTags(), ['Ballroom', 'dance', 'E80', 'latin']);
  assert.deepEqual(libr.list({ tags: ['DANCE'] }).map((e) => e.id), [b.id, w.id]);
  assert.deepEqual(libr.list({ tags: ['dance', 'e80'] }).map((e) => e.id), [b.id]);   // every tag
  assert.deepEqual(libr.list({ untagged: true }).map((e) => e.id), [a.id]);
  assert.deepEqual(libr.list({ tags: ['dance'], meter: '3/4' }).map((e) => e.id), [w.id]);
  await libr.setInfo(b.id, { title: '', tags: ['Latin'] });                // its only user: the new case
  assert.deepEqual(libr.allTags(), ['Ballroom', 'dance', 'Latin']);
  await libr.setInfo(a.id, { tags: [] });
  assert.equal(libr.entries[a.id].settings.tags, undefined);
  assert.equal(libr.bpm(libr.entries[a.id]), libr.entries[a.id].tempo);
  await libr.setSettings(a.id, Object.assign({}, libr.entries[a.id].settings, { tempo: 97.4 }));
  assert.equal(libr.bpm(libr.entries[a.id]), 97);                         // the tempo saved for it
  // A copy with the same music (another file name) shares them; a reimport after removal gets them back.
  const copy = (await libr.add('w2.sty', style('Waltz copy', [3, 4]), 'other')).entry;
  assert.equal(copy.hash, w.hash);
  assert.equal(libr.title(copy), 'Zum Walzer');
  assert.deepEqual(libr.tags(copy), ['Ballroom', 'dance']);
  await libr.remove(w.id);
  const again = (await libr.add('w.sty', style('Viennese Waltz', [3, 4]), 'jazzy')).entry;
  assert.equal(libr.title(again), 'Zum Walzer');
});

test('a style named after its file is shown without the extension', async () => {
  const libr = await new StyleLibrary(StyleLibrary.memoryBackend()).open();
  const j = (await libr.add('JazzSamba.S346.STY', style('JazzSamba.S346.STY', [4, 4]))).entry;
  const d = (await libr.add('d.bcs', style("70'sDisco1.S515.bcs", [3, 4]))).entry;   // other music: not a copy
  assert.equal(j.name, 'JazzSamba.S346.STY');                                // the style's own name is kept
  assert.equal(libr.title(j), 'JazzSamba.S346');
  assert.equal(libr.title(d), "70'sDisco1.S515");
  assert.equal(libr.plainName(d), "70'sDisco1.S515");
  await libr.setInfo(j.id, { title: 'JazzSamba.S346', tags: [] });          // the shown name: no title kept
  assert.equal(libr.entries[j.id].settings.title, undefined);
});

test('tags: an older genre reads as a tag; addTags tags many styles with one save', async () => {
  const back = StyleLibrary.memoryBackend();
  const libr = await new StyleLibrary(back).open();
  const w = (await libr.add('w.sty', style('Viennese Waltz', [3, 4]), 'E80')).entry;
  const b = (await libr.add('b.sty', style('Bossa Nova', [4, 4]), 'E80')).entry;
  const copyOfB = (await libr.add('b2.sty', style('Bossa copy', [4, 4]), 'other')).entry;
  await libr.setSettings(w.id, { genre: 'Ballroom', tempo: 90 });          // as the genre version saved it
  assert.deepEqual(libr.tags(libr.entries[w.id]), ['Ballroom']);
  assert.deepEqual(libr.list({ tags: ['ballroom'] }).map((e) => e.id), [w.id]);
  let saves = 0;
  const setExtra = back.setExtra;
  back.setExtra = (k, v) => { saves++; return setExtra(k, v); };
  assert.equal(await libr.addTags([w.id, b.id, 'gone'], ['e80', 'Roland']), 2);
  assert.equal(saves, 1);
  assert.deepEqual(libr.tags(libr.entries[w.id]), ['Ballroom', 'e80', 'Roland']);
  assert.equal(libr.entries[w.id].settings.genre, undefined);
  assert.equal(libr.entries[w.id].settings.tempo, 90);                     // other settings stay
  assert.deepEqual(libr.tags(libr.entries[copyOfB.id]), ['e80', 'Roland']); // copies too
  assert.equal(await libr.addTags([w.id], ['E80']), 0);                    // already there (any case)
  const again = await new StyleLibrary(back).open();
  assert.deepEqual(again.tags(again.entries[b.id]), ['e80', 'Roland']);
});

test('mains: counted from the sections, listed, filtered', async () => {
  const libr = await new StyleLibrary(StyleLibrary.memoryBackend()).open();
  const a = (await libr.add('a.sty', style('One', [4, 4]), '')).entry;
  const b = (await libr.add('b.sty', style('Two', [3, 4]), '')).entry;
  await libr.change(b.id, (e) => { e.sections = ['introA', 'mainA', 'fillAA', 'mainB', 'mainC', 'mainD', 'endingA']; });
  assert.equal(libr.mains(a), 1);
  assert.equal(libr.mains(libr.entries[b.id]), 4);
  assert.deepEqual(libr.mainCounts(), [1, 4]);
  assert.deepEqual(libr.list({ mains: 4 }).map((e) => e.name), ['Two']);
  assert.equal(libr.mains({}), 0);                                         // no sections known
});
