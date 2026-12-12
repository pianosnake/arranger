// StyleFiles: reads a style file of any supported kind, by its content (not its extension).
//   StyleFiles.kind(bytes)          'sty' | 'stl' (Roland .stl and .sth) | null
//   StyleFiles.read(bytes, name)    -> Style; throws Error with a readable message
// An ES module (export default StyleFiles), also imported by the Node tests.
import Smf from './smf.js';
import StyReader from './sty-reader.js';
import StlReader from './stl-reader.js';

function kind(input) {
  const b = Smf.toBytes(input);
  const head = Smf.ascii(b, 0, Math.min(4, b.length));
  if (head === 'MThd') return 'sty';
  if (head.slice(0, 2) === 'G8' || head.slice(0, 2) === 'EV') return 'stl';
  const R = StlReader;
  if (R && R.isSth(b)) return 'stl';                 // Roland STH: read by the same reader
  return null;
}

function read(input, name) {
  const b = Smf.toBytes(input);
  const k = kind(b);
  if (k === 'sty') return StyReader.parse(b, name);
  if (k === 'stl') {
    const R = StlReader;
    if (!R) throw new Error('Roland styles aren\'t supported yet.');
    return R.parse(b, name);
  }
  if (!b.length) throw new Error('The file is empty.');
  throw new Error('Not a Yamaha (.sty) or Roland (.stl / .sth) style.');
}

const StyleFiles = { kind, read };
export default StyleFiles;
