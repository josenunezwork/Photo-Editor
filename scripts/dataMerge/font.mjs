/** Static TrueType coverage. Reject shaping scripts outside the documented Latin repertoire. */
import { requireThat, requireContent } from './core.mjs';
import { substitutionGuard } from './shaping.mjs';

export function inspectFont(bytes) {
  const b = Buffer.from(bytes);
  requireThat(b.length >= 12 && b.readUInt32BE(0) === 0x00010000, 'Font must be a static TrueType .ttf');
  const count = b.readUInt16BE(4), tables = new Map();
  requireThat(count > 0 && count <= 100 && 12 + count * 16 <= b.length, 'Invalid font directory');
  for (let i = 0; i < count; i++) {
    const p = 12 + i * 16, tag = b.toString('ascii', p, p + 4), offset = b.readUInt32BE(p + 8), length = b.readUInt32BE(p + 12);
    requireThat(offset + length <= b.length && !tables.has(tag), 'Invalid font table'); tables.set(tag, b.subarray(offset, offset + length));
  }
  for (const tag of ['fvar', 'SVG ', 'COLR', 'CBDT', 'sbix', 'morx', 'mort']) requireThat(!tables.has(tag), `Unsupported font table ${tag}`);
  for (const tag of ['cmap', 'head', 'maxp', 'loca', 'glyf', 'hhea', 'hmtx']) requireThat(tables.has(tag), `Missing font table ${tag}`);
  const cmap = tables.get('cmap'), head = tables.get('head'), maxp = tables.get('maxp'), loca = tables.get('loca'), glyf = tables.get('glyf');
  requireThat(head.length >= 54 && maxp.length >= 6 && cmap.length >= 4, 'Truncated font');
  const glyphCount = maxp.readUInt16BE(4), longLoca = head.readInt16BE(50);
  requireThat(glyphCount > 1 && (longLoca === 0 || longLoca === 1) && loca.length >= (glyphCount + 1) * (longLoca ? 4 : 2), 'Invalid font outlines');
  const offset = g => longLoca ? loca.readUInt32BE(g * 4) : loca.readUInt16BE(g * 2) * 2;
  const offsets = Array.from({ length: glyphCount + 1 }, (_, g) => offset(g));
  requireThat(offsets.every((v, g) => v <= glyf.length && (!g || v >= offsets[g - 1])), 'Invalid glyph offsets');
  let sub;
  const cmapCount = cmap.readUInt16BE(2);
  requireThat(cmapCount <= 100 && 4 + cmapCount * 8 <= cmap.length, 'Invalid cmap');
  for (let i = 0; i < cmapCount; i++) {
    const p = 4 + i * 8, platform = cmap.readUInt16BE(p), encoding = cmap.readUInt16BE(p + 2), at = cmap.readUInt32BE(p + 4);
    requireThat(at + 2 <= cmap.length, 'Invalid cmap offset');
    if (platform === 3 && encoding === 1 && cmap.readUInt16BE(at) === 4) {
      requireThat(at + 4 <= cmap.length, 'Truncated cmap'); const len = cmap.readUInt16BE(at + 2);
      requireThat(len >= 24 && at + len <= cmap.length, 'Truncated cmap'); sub = cmap.subarray(at, at + len); break;
    }
  }
  requireThat(sub, 'Font needs a Windows Unicode BMP format-4 cmap');
  // Every browser-eligible Unicode cmap must select the same mapping; otherwise fallback is ambiguous.
  for (let i = 0; i < cmapCount; i++) {
    const p = 4 + i * 8, platform = cmap.readUInt16BE(p), encoding = cmap.readUInt16BE(p + 2), at = cmap.readUInt32BE(p + 4);
    if (platform !== 0 && platform !== 3) continue;
    requireThat(platform !== 3 || encoding === 1, 'Unsupported competing font cmap');
    requireThat(at + 4 <= cmap.length && cmap.readUInt16BE(at) === 4, 'Unsupported competing font cmap');
    const len = cmap.readUInt16BE(at + 2);
    requireThat(at + len <= cmap.length && cmap.subarray(at, at + len).equals(sub), 'Divergent font cmap coverage');
  }
  const segments = sub.readUInt16BE(6) / 2;
  requireThat(Number.isInteger(segments) && segments > 0 && 16 + segments * 8 <= sub.length, 'Invalid cmap segments');
  const glyphFor = cp => {
    for (let i = 0; i < segments; i++) {
      const end = sub.readUInt16BE(14 + 2 * i), start = sub.readUInt16BE(16 + segments * 2 + 2 * i);
      if (cp < start || cp > end) continue;
      const delta = sub.readInt16BE(16 + segments * 4 + 2 * i), rp = 16 + segments * 6 + 2 * i, ro = sub.readUInt16BE(rp);
      if (!ro) return (cp + delta) & 0xffff;
      const at = rp + ro + 2 * (cp - start); requireThat(at + 2 <= sub.length, 'Invalid glyph mapping');
      const raw = sub.readUInt16BE(at); return raw ? (raw + delta) & 0xffff : 0;
    }
    return 0;
  };
  const checkShaping = substitutionGuard(tables.get('GSUB'), glyphCount);
  return { coverage(text) {
    const glyphs = [];
    for (const ch of text) {
      const cp = ch.codePointAt(0);
      requireContent(/^[\u0020-\u007e\u00a1-\u017f\u2013\u2014\u2018\u2019\u201c\u201d\u20ac]$/u.test(ch) && cp !== 0xad, `unsupported-character U+${cp.toString(16).toUpperCase()}`);
      const g = glyphFor(cp);
      requireContent(g > 0 && g < glyphCount, `missing-glyph U+${cp.toString(16).toUpperCase()}`);
      requireContent(cp === 32 || (offsets[g + 1] - offsets[g] >= 10 && glyf.readInt16BE(offsets[g]) !== 0), `empty-glyph U+${cp.toString(16).toUpperCase()}`);
      glyphs.push(g);
    }
    checkShaping(glyphs);
    return glyphs;
  } };
}
