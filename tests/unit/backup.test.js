// LibraryBackup (and the Zip it uses): a library to a zip file and back.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { lib, namedSty, NOT_A_STYLE } from './helpers.js';
const StyleLibrary = lib('style-library.js'), LibraryBackup = lib('library-backup.js'), Zip = lib('zip.js');

// Stand-ins for real styles (helpers.js namedSty): what these tests need of them is a name, sections, a size.
const BEBOP = namedSty('Bebop', { tempo: 140 });
const ZORBA = namedSty('Zorba the Greek', { sections: ['Main A', 'Fill In AA', 'Intro A', 'Ending A', 'Main B', 'Fill In BB'] });
const DISCO = namedSty('Disco', { notes: 3000 });                  // big enough not to fit in the small storage below
const WALTZ = namedSty('zzwaltz', { timeSig: [3, 4] });
const fresh = () => new StyleLibrary(StyleLibrary.memoryBackend()).open();

async function sample() {
  const l = await fresh();
  const a = (await l.add('Bebop.sty', BEBOP, 'ombsel')).entry;
  const b = (await l.add('Zorba the Greek.sty', ZORBA, 'greek')).entry;
  await l.add('Waltz.sty', WALTZ, '');
  await l.setFavorite(a.id, true);
  await l.setSettings(b.id, { tempo: 92, groups: [2, 2] });
  return { l, a, b };
}

test('backup: a zip with library.json and the files in their folders', async () => {
  const { l } = await sample();
  const zip = await LibraryBackup.backup(l);
  const entries = await Zip.unzip(zip);
  assert.deepEqual(entries.map((e) => e.name), ['library.json', 'styles/ombsel/Bebop.sty', 'styles/greek/Zorba the Greek.sty', 'styles/Waltz.sty']);   // by style name (Waltz is "zzwaltz")
  const manifest = JSON.parse(new TextDecoder().decode(entries[0].data));
  assert.equal(manifest.app, 'arranger');
  assert.equal(manifest.styles.length, 3);
  assert.deepEqual(manifest.styles.find((s) => s.folder === 'greek').settings, { tempo: 92, groups: [2, 2] });
  assert.deepEqual(Array.from(entries[1].data), Array.from(BEBOP));
});

test('backup: only the favourites', async () => {
  const { l, a } = await sample();
  const entries = await Zip.unzip(await LibraryBackup.backup(l, { favorites: true }));
  assert.deepEqual(entries.map((e) => e.name), ['library.json', 'styles/ombsel/Bebop.sty']);
  const manifest = JSON.parse(new TextDecoder().decode(entries[0].data));
  assert.deepEqual(manifest.styles.map((s) => [s.fileName, s.favorite]), [['Bebop.sty', true]]);
  const into = await fresh();
  await LibraryBackup.restore(into, await LibraryBackup.backup(l, { favorites: true }));
  assert.deepEqual(Object.keys(into.entries), [a.id]);
});

test('restore: into an empty library brings back favourites, settings and dates', async () => {
  const { l, a, b } = await sample();
  const zip = await LibraryBackup.backup(l);
  const into = await fresh();
  const progress = [];
  const r = await LibraryBackup.restore(into, zip, (d, t) => progress.push(`${d}/${t}`));
  assert.equal(r.added.length, 3);
  assert.deepEqual(r.failed, []);
  assert.equal(r.settings, 1);
  assert.deepEqual(progress, ['1/3', '2/3', '3/3']);
  assert.equal(into.entries[a.id].favorite, true);
  assert.equal(into.entries[a.id].folder, 'ombsel');
  assert.deepEqual(into.entries[b.id].settings, { tempo: 92, groups: [2, 2] });
  assert.equal(into.entries[b.id].added, b.added);
  assert.equal((await into.load(a.id)).style.name, 'Bebop');
});

test('restore: styles already there are kept, with their own settings', async () => {
  const { l, a, b } = await sample();
  const zip = await LibraryBackup.backup(l);
  const into = await fresh();
  await into.add('Bebop.sty', BEBOP);
  await into.add('Zorba.sty', ZORBA);
  await into.setSettings(b.id, { tempo: 120 });
  const r = await LibraryBackup.restore(into, zip);
  assert.equal(r.added.length, 1);
  assert.equal(r.duplicates.length, 2);
  assert.equal(into.entries[a.id].favorite, true);                       // the backup's star is added
  assert.deepEqual(into.entries[b.id].settings, { tempo: 120 });         // the library's own settings stay
});

test('restore: a plain zip of styles (a style pack), deflated, with Mac extras', async () => {
  // Built the way Finder zips a folder: deflated entries, a folder entry, __MACOSX files, plus a non-style file.
  const entries = [{ name: 'greek/', data: new Uint8Array(0) }, { name: 'greek/Zorba.sty', data: ZORBA },
    { name: 'greek/readme.txt', data: new TextEncoder().encode('hi') }, { name: '__MACOSX/greek/._Zorba.sty', data: new Uint8Array(4) },
    { name: 'greek/Strong1.sty', data: NOT_A_STYLE }];
  const parts = [], central = [];
  let offset = 0;
  entries.forEach((e) => {
    const name = Buffer.from(e.name), packed = zlib.deflateRawSync(Buffer.from(e.data));
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034B50, 0); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(Zip.crc32(e.data), 14); local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(e.data.length, 22); local.writeUInt16LE(name.length, 26);
    const cen = Buffer.alloc(46); cen.writeUInt32LE(0x02014B50, 0); cen.writeUInt16LE(8, 10);
    cen.writeUInt32LE(Zip.crc32(e.data), 16); cen.writeUInt32LE(packed.length, 20); cen.writeUInt32LE(e.data.length, 24);
    cen.writeUInt16LE(name.length, 28); cen.writeUInt32LE(offset, 42);
    parts.push(local, name, packed); central.push(cen, name);
    offset += 30 + name.length + packed.length;
  });
  const cenBuf = Buffer.concat(central);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054B50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cenBuf.length, 12); end.writeUInt32LE(offset, 16);
  const zip = new Uint8Array(Buffer.concat(parts.concat([cenBuf, end])));
  const into = await fresh();
  const r = await LibraryBackup.restore(into, zip);
  assert.deepEqual(r.added.map((e) => [e.name, e.folder]), [['Zorba the Greek', 'greek']]);
  assert.deepEqual(r.failed.map((f) => f.name), ['Strong1.sty']);
});

test('restore: not a zip, no styles, a foreign library.json', async () => {
  const into = await fresh();
  await assert.rejects(() => LibraryBackup.restore(into, ZORBA), /isn.t a zip/);
  const empty = Zip.zip([{ name: 'notes.txt', data: new TextEncoder().encode('x'), date: new Date() }]);
  await assert.rejects(() => LibraryBackup.restore(into, empty), /No styles/);
  const foreign = Zip.zip([{ name: 'library.json', data: new TextEncoder().encode('{"app":"other"}'), date: new Date() }]);
  await assert.rejects(() => LibraryBackup.restore(into, foreign), /isn.t an arranger backup/);
});

test('backup: two styles with the same file name in one folder get numbered', async () => {
  const l = await fresh();
  await l.add('Disco.sty', DISCO, 'mix');
  await l.add('Disco.sty', BEBOP, 'mix');
  const names = (await Zip.unzip(await LibraryBackup.backup(l))).map((e) => e.name);
  assert.deepEqual(names.slice(1).sort(), ['styles/mix/Disco (2).sty', 'styles/mix/Disco.sty']);
});

// The app's defaults/ folder: a backup laid out as plain files, added on the first start.
test('restoreFolder: the built-in styles in defaults/, all read and starred', async () => {
  const DEF = path.join(import.meta.dirname, '../../defaults');
  const manifest = JSON.parse(fs.readFileSync(path.join(DEF, 'library.json'), 'utf8'));
  const l = await fresh();
  const r = await LibraryBackup.restoreFolder(l, manifest, async (f) => new Uint8Array(fs.readFileSync(path.join(DEF, f))));
  assert.deepEqual(r.failed, []);
  assert.equal(r.added.length, 10);
  assert.deepEqual([...new Set(l.list({}).map((e) => e.folder))], ['WORLD']);
  assert.deepEqual(l.list({ favorites: true }).map((e) => e.name).sort(), ["70's Disco", 'LAMBADA', 'Polca 1', 'RHUMBA1',
    'RUMELI 1', 'SAMBA5', 'Tarantella', "That's Mambo", "UK Rock'N", 'Wien Waltz']);
  const polca = l.list({ search: 'polca' })[0];
  assert.equal(l.entries[polca.id].settings.tempo, 127);
  // Again (e.g. a second device restoring the same files): nothing doubled.
  const again = await LibraryBackup.restoreFolder(l, manifest, async (f) => new Uint8Array(fs.readFileSync(path.join(DEF, f))));
  assert.equal(again.added.length, 0);
  assert.equal(l.size, 10);
});

test('restoreFolder: a file that can\'t be fetched is reported, the others are added', async () => {
  const manifest = { app: 'arranger', version: 1, styles: [
    { file: 'styles/a/Bebop.sty', fileName: 'Bebop.sty', folder: 'a', favorite: true },
    { file: 'styles/a/Gone.sty', fileName: 'Gone.sty', folder: 'a' }] };
  const l = await fresh();
  const r = await LibraryBackup.restoreFolder(l, manifest, async (f) => { if (/Gone/.test(f)) throw new Error('404'); return BEBOP; });
  assert.equal(r.added.length, 1);
  assert.deepEqual(r.failed.map((x) => x.name), ['Gone.sty']);
  await assert.rejects(LibraryBackup.restoreFolder(l, { app: 'other' }, async () => null));
});

test('backup: ALL can carry the page\'s settings (controller assignments); restore hands them back', async () => {
  const { l } = await sample();
  const controls = [{ action: 'fill', port: { id: 'p1', name: 'AUM' }, channel: 1, type: 'cc', number: 80, gesture: 'hold' }];
  const zip = await LibraryBackup.backup(l, undefined, { controls });
  const r = await LibraryBackup.restore(await fresh(), zip);
  assert.equal(r.added.length, 3);
  assert.deepEqual(r.appSettings, { controls });
  const plain = await LibraryBackup.restore(await fresh(), await LibraryBackup.backup(l));
  assert.equal(plain.appSettings, null);
});
