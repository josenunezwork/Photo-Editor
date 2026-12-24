import { describe, expect, it } from 'vitest';

import type { PixelBuffer } from './exportFormats';
import { exportMetadataXmp, normalizeExportMetadata } from './metadata';
import { srgbIccProfile } from './srgbProfile';
import { encodeTiff, packBitsEncodeRow, packBitsEncodeRowInto, packBitsEncodeRows, packBitsWorstCaseLength } from './tiff';

/** Minimal PackBits decoder used only to prove the encoder round-trips. */
function packBitsDecode(src: Uint8Array): Uint8Array {
  const out: number[] = [];
  let i = 0;

  while (i < src.length) {
    const raw = src[i] ?? 0;
    i += 1;
    const header = raw > 127 ? raw - 256 : raw;

    if (header >= 0) {
      // Literal run of header + 1 bytes.
      for (let k = 0; k <= header; k += 1) {
        out.push(src[i] ?? 0);
        i += 1;
      }
    } else if (header !== -128) {
      // Replicate the next byte (1 - header) times.
      const count = 1 - header;
      const value = src[i] ?? 0;
      i += 1;
      for (let k = 0; k < count; k += 1) {
        out.push(value);
      }
    }
    // header === -128 is a no-op per the PackBits spec.
  }

  return Uint8Array.from(out);
}

interface ParsedTiff {
  byteOrder: number;
  magic: number;
  ifdOffset: number;
  tagCount: number;
  tags: Map<number, { type: number; count: number; valueOffset: number }>;
  width: number;
  height: number;
  compression: number;
  samplesPerPixel: number;
  stripOffset: number;
  stripByteCount: number;
  rowsPerStrip: number;
}

/** Parse just enough of the baseline TIFF to verify structure and read pixels. */
function parseTiff(bytes: Uint8Array): ParsedTiff {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const byteOrder = view.getUint16(0, true);
  const magic = view.getUint16(2, true);
  const ifdOffset = view.getUint32(4, true);
  const tagCount = view.getUint16(ifdOffset, true);

  const tags = new Map<number, { type: number; count: number; valueOffset: number }>();
  const readScalar = new Map<number, number>();

  for (let t = 0; t < tagCount; t += 1) {
    const entry = ifdOffset + 2 + t * 12;
    const tag = view.getUint16(entry, true);
    const type = view.getUint16(entry + 2, true);
    const count = view.getUint32(entry + 4, true);
    const valueOffset = view.getUint32(entry + 8, true);
    tags.set(tag, { type, count, valueOffset });

    // SHORT (type 3) count 1 stores its value in the low 2 bytes; LONG in 4.
    if (type === 3 && count === 1) {
      readScalar.set(tag, view.getUint16(entry + 8, true));
    } else {
      readScalar.set(tag, valueOffset);
    }
  }

  return {
    byteOrder,
    magic,
    ifdOffset,
    tagCount,
    tags,
    width: readScalar.get(256) ?? 0,
    height: readScalar.get(257) ?? 0,
    compression: readScalar.get(259) ?? 0,
    samplesPerPixel: readScalar.get(277) ?? 0,
    stripOffset: readScalar.get(273) ?? 0,
    stripByteCount: readScalar.get(279) ?? 0,
    rowsPerStrip: readScalar.get(278) ?? 0,
  };
}

function decodeStripToPixels(bytes: Uint8Array, parsed: ParsedTiff): Uint8Array {
  const strip = bytes.subarray(parsed.stripOffset, parsed.stripOffset + parsed.stripByteCount);
  return parsed.compression === 32773 ? packBitsDecode(strip) : Uint8Array.from(strip);
}

function tagBytes(bytes: Uint8Array, parsed: ParsedTiff, tagNumber: number): Uint8Array {
  const tag = parsed.tags.get(tagNumber);
  if (!tag) return new Uint8Array();
  const bytesPerValue = tag.type === 3 ? 2 : tag.type === 4 ? 4 : 1;
  const byteLength = tag.count * bytesPerValue;
  if (byteLength <= 4) {
    const entryIndex = [...parsed.tags.keys()].indexOf(tagNumber);
    const entryOffset = parsed.ifdOffset + 2 + entryIndex * 12;
    return bytes.slice(entryOffset + 8, entryOffset + 8 + byteLength);
  }
  return bytes.slice(tag.valueOffset, tag.valueOffset + byteLength);
}

/** Read a one-value RATIONAL tag, which is always stored outside the IFD entry. */
function readRational(bytes: Uint8Array, tagNumber: number): { denominator: number; numerator: number } | null {
  const tag = parseTiff(bytes).tags.get(tagNumber);
  if (!tag || tag.type !== 5 || tag.count !== 1) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    denominator: view.getUint32(tag.valueOffset + 4, true),
    numerator: view.getUint32(tag.valueOffset, true),
  };
}

/** Read a one-value SHORT tag, which lives inline in the IFD entry. */
function readScalarTag(bytes: Uint8Array, tagNumber: number): number | null {
  const parsed = parseTiff(bytes);
  const tag = parsed.tags.get(tagNumber);
  if (!tag || tag.type !== 3 || tag.count !== 1) return null;
  const entryIndex = [...parsed.tags.keys()].indexOf(tagNumber);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return view.getUint16(parsed.ifdOffset + 2 + entryIndex * 12 + 8, true);
}

function makePixels(width: number, height: number, fill: (index: number) => number): PixelBuffer {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 1) {
    data[i] = fill(i) & 0xff;
  }
  return { width, height, data };
}

describe('packBitsEncodeRow', () => {
  it('round-trips random rows through a decoder', () => {
    let seed = 0x1234_5678;
    const random = () => {
      seed = (seed * 1_103_515_245 + 12_345) & 0x7fff_ffff;
      return seed;
    };

    for (let trial = 0; trial < 200; trial += 1) {
      const length = 1 + (random() % 300);
      const row = new Uint8Array(length);
      for (let i = 0; i < length; i += 1) {
        // Bias toward short values so replicate runs occur frequently.
        row[i] = random() % 6 === 0 ? random() & 0xff : random() % 4;
      }

      const packed = packBitsEncodeRow(row);
      const restored = packBitsDecode(packed);
      expect(Array.from(restored)).toEqual(Array.from(row));
    }
  });

  it('compresses a long identical run far below the literal size', () => {
    const row = new Uint8Array(128).fill(7);
    const packed = packBitsEncodeRow(row);
    // 128 identical bytes collapse to a single 2-byte replicate packet.
    expect(packed.length).toBe(2);
    expect(Array.from(packBitsDecode(packed))).toEqual(Array.from(row));
  });
});

describe('encodeTiff', () => {
  it('emits a parseable little-endian baseline header with computed strip geometry', () => {
    const pixels = makePixels(4, 3, (index) => index * 3 + 11);
    const bytes = encodeTiff(pixels, { compression: 'none' });
    const parsed = parseTiff(bytes);

    // Magic: 'II' (0x4949) then 42.
    expect(bytes[0]).toBe(0x49);
    expect(bytes[1]).toBe(0x49);
    expect(bytes[2]).toBe(0x2a);
    expect(bytes[3]).toBe(0x00);
    expect(parsed.byteOrder).toBe(0x4949);
    expect(parsed.magic).toBe(42);

    expect(parsed.ifdOffset).toBe(8);
    expect(parsed.tagCount).toBe(13);
    expect([...parsed.tags.keys()]).toEqual([256, 257, 258, 259, 262, 273, 277, 278, 279, 282, 283, 296, 338]);

    expect(parsed.width).toBe(4);
    expect(parsed.height).toBe(3);
    expect(parsed.samplesPerPixel).toBe(4);
    expect(parsed.rowsPerStrip).toBe(3);
    expect(parsed.compression).toBe(1);

    // IFD (162 bytes) then the three external values that precede the strip:
    // the BitsPerSample array and the two resolution RATIONALs, 8 bytes each.
    const ifdSize = 2 + 13 * 12 + 4;
    expect(parsed.stripOffset).toBe(8 + ifdSize + 24);
    // Uncompressed strip is exactly the RGBA payload length.
    expect(parsed.stripByteCount).toBe(4 * 3 * 4);
    expect(parsed.stripOffset + parsed.stripByteCount).toBe(bytes.length);

    // BitsPerSample external array is [8, 8, 8, 8].
    const bps = parsed.tags.get(258);
    expect(bps?.count).toBe(4);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let s = 0; s < 4; s += 1) {
      expect(view.getUint16((bps?.valueOffset ?? 0) + s * 2, true)).toBe(8);
    }
  });

  it('survives a full uncompressed encode -> decode-strips round-trip', () => {
    const pixels = makePixels(5, 4, (index) => (index * 17 + 3) % 251);
    const bytes = encodeTiff(pixels, { compression: 'none' });
    const parsed = parseTiff(bytes);
    const decoded = decodeStripToPixels(bytes, parsed);
    expect(Array.from(decoded)).toEqual(Array.from(pixels.data));
  });

  it('survives a full PackBits encode -> decode-strips round-trip', () => {
    const pixels = makePixels(6, 5, (index) => (index % 9 < 5 ? 200 : (index * 13) % 255));
    const bytes = encodeTiff(pixels, { compression: 'packbits' });
    const parsed = parseTiff(bytes);
    expect(parsed.compression).toBe(32773);
    const decoded = decodeStripToPixels(bytes, parsed);
    expect(Array.from(decoded)).toEqual(Array.from(pixels.data));
  });

  it('defaults to PackBits and beats uncompressed size on a flat image', () => {
    // A solid 64x64 field (every byte identical): PackBits collapses each row
    // to a couple of replicate packets, a large win over the raw strip.
    const width = 64;
    const height = 64;
    const pixels = makePixels(width, height, () => 200);

    const packed = encodeTiff(pixels);
    const raw = encodeTiff(pixels, { compression: 'none' });
    expect(parseTiff(packed).compression).toBe(32773);

    const rawStrip = width * height * 4;
    const packedStrip = parseTiff(packed).stripByteCount;
    const ratio = packedStrip / rawStrip;
    // Report the achieved compression ratio for the record.
    // eslint-disable-next-line no-console
    console.log(`TIFF PackBits ratio on flat 64x64 image: ${(ratio * 100).toFixed(1)}% (${packedStrip}/${rawStrip} strip bytes)`);
    expect(packed.byteLength).toBeLessThan(raw.byteLength);
    expect(ratio).toBeLessThan(0.5);

    const decoded = decodeStripToPixels(packed, parseTiff(packed));
    expect(Array.from(decoded)).toEqual(Array.from(pixels.data));
  });

  it('writes baseline ASCII description, artist, copyright, and exact UTF-8 XMP tags', () => {
    const pixels = makePixels(2, 1, (index) => index * 7);
    const values = normalizeExportMetadata({
      author: 'Jane Smith',
      copyright: 'Copyright 2026 Jane Smith',
      description: 'Blue and gold proof',
    });
    expect(values).not.toBeNull();
    const xmp = new TextEncoder().encode(exportMetadataXmp(values!));
    const bytes = encodeTiff(pixels, { compression: 'none', metadata: { values: values!, xmp } });
    const parsed = parseTiff(bytes);

    expect([...parsed.tags.keys()]).toEqual([256, 257, 258, 259, 262, 270, 273, 277, 278, 279, 282, 283, 296, 315, 338, 700, 33_432]);
    expect(new TextDecoder().decode(tagBytes(bytes, parsed, 270))).toBe('Blue and gold proof\0');
    expect(new TextDecoder().decode(tagBytes(bytes, parsed, 315))).toBe('Jane Smith\0');
    expect(new TextDecoder().decode(tagBytes(bytes, parsed, 33_432))).toBe('Copyright 2026 Jane Smith\0');
    expect(Array.from(tagBytes(bytes, parsed, 700))).toEqual(Array.from(xmp));
    expect(Array.from(decodeStripToPixels(bytes, parsed))).toEqual(Array.from(pixels.data));
  });

  it('keeps Unicode exact in XMP without mislabeling UTF-8 as baseline ASCII', () => {
    const pixels = makePixels(1, 1, (index) => index * 5);
    const values = normalizeExportMetadata({ author: 'José Núñez', description: 'Résumé proof' });
    expect(values).not.toBeNull();
    const xmp = new TextEncoder().encode(exportMetadataXmp(values!));
    const bytes = encodeTiff(pixels, { metadata: { values: values!, xmp } });
    const parsed = parseTiff(bytes);

    expect(parsed.tags.has(315)).toBe(false);
    expect(parsed.tags.has(270)).toBe(false);
    expect(new TextDecoder().decode(tagBytes(bytes, parsed, 700))).toContain('José Núñez');
    expect(new TextDecoder().decode(tagBytes(bytes, parsed, 700))).toContain('Résumé proof');
  });

  it('keeps metadata-free output byte-identical to the baseline thirteen-tag layout', () => {
    const pixels = makePixels(3, 2, (index) => index * 11);
    expect(Array.from(encodeTiff(pixels))).toEqual(Array.from(encodeTiff(pixels, { metadata: null })));
    expect(parseTiff(encodeTiff(pixels)).tagCount).toBe(13);
  });

  it('writes XResolution, YResolution, and an inch ResolutionUnit for every file', () => {
    const pixels = makePixels(2, 2, (index) => index);

    // No caller density: the baseline tags still spell out the 72 dpi default.
    expect(readRational(encodeTiff(pixels), 282)).toEqual({ denominator: 1, numerator: 72 });
    expect(readRational(encodeTiff(pixels), 283)).toEqual({ denominator: 1, numerator: 72 });
    expect(readScalarTag(encodeTiff(pixels), 296)).toBe(2);

    const print = encodeTiff(pixels, { resolution: 300 });
    expect(readRational(print, 282)).toEqual({ denominator: 1, numerator: 300 });
    expect(readRational(print, 283)).toEqual({ denominator: 1, numerator: 300 });

    // A fractional density stays exact through the RATIONAL denominator.
    const scanned = encodeTiff(pixels, { resolution: 96.25 });
    expect(readRational(scanned, 282)).toEqual({ denominator: 10_000, numerator: 962_500 });

    // Out-of-range or absent densities fall back rather than writing nonsense.
    expect(readRational(encodeTiff(pixels, { resolution: 0 }), 282)).toEqual({ denominator: 1, numerator: 72 });
    expect(readRational(encodeTiff(pixels, { resolution: Number.NaN }), 282)).toEqual({ denominator: 1, numerator: 72 });
  });

  it('embeds the exact ICC profile bytes in tag 34675 only when one is supplied', () => {
    const pixels = makePixels(2, 2, (index) => index);
    const profile = srgbIccProfile();
    const tagged = encodeTiff(pixels, { colorProfile: profile });
    const parsed = parseTiff(tagged);
    const tag = parsed.tags.get(34_675);

    expect(tag?.type).toBe(7);
    expect(tag?.count).toBe(profile.byteLength);
    expect(Array.from(tagged.slice(tag?.valueOffset ?? 0, (tag?.valueOffset ?? 0) + profile.byteLength)))
      .toEqual(Array.from(profile));

    expect(parseTiff(encodeTiff(pixels)).tags.has(34_675)).toBe(false);
    expect(parseTiff(encodeTiff(pixels, { colorProfile: new Uint8Array() })).tags.has(34_675)).toBe(false);
  });

  it('rejects a pixel buffer whose length does not match its dimensions', () => {
    expect(() => encodeTiff({ width: 2, height: 2, data: new Uint8Array(8) })).toThrow(
      /does not match/i,
    );
  });
});

/** Reference encoder: the original array-pushing implementation, kept for parity. */
function referencePackBits(row: Uint8Array): Uint8Array {
  const out: number[] = [];
  const n = row.length;
  let i = 0;
  while (i < n) {
    let runLength = 1;
    while (i + runLength < n && row[i + runLength] === row[i] && runLength < 128) runLength += 1;
    if (runLength >= 2) {
      out.push(257 - runLength, row[i] ?? 0);
      i += runLength;
      continue;
    }
    const start = i;
    let lit = 0;
    while (i < n && lit < 128) {
      if (i + 1 < n && row[i + 1] === row[i]) break;
      i += 1;
      lit += 1;
    }
    out.push(lit - 1);
    for (let j = 0; j < lit; j += 1) out.push(row[start + j] ?? 0);
  }
  return Uint8Array.from(out);
}

describe('packBitsEncodeRowInto parity', () => {
  it('is byte-identical to the reference encoder and stays inside the worst-case bound', () => {
    let seed = 12345;
    const rand = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed;
    };
    const rows: Uint8Array[] = [];
    // worst-case expansion pattern: literal, replicate pair, repeat
    rows.push(Uint8Array.from({ length: 999 }, (_, k) => (k % 3 === 0 ? 7 + (k % 50) : 200)));
    for (let t = 0; t < 300; t += 1) {
      const len = rand() % 700;
      const alphabet = 1 + (rand() % 4);
      rows.push(Uint8Array.from({ length: len }, () => rand() % alphabet));
    }
    rows.push(new Uint8Array(0), new Uint8Array(1000).fill(9));
    for (const row of rows) {
      const ref = referencePackBits(row);
      expect(Array.from(packBitsEncodeRow(row))).toEqual(Array.from(ref));
      expect(ref.length).toBeLessThanOrEqual(packBitsWorstCaseLength(row.length));
      const out = new Uint8Array(packBitsWorstCaseLength(row.length) + 5);
      const end = packBitsEncodeRowInto(row, out, 5);
      expect(end - 5).toBe(ref.length);
      expect(Array.from(out.subarray(5, end))).toEqual(Array.from(ref));
    }
  });

  it('packBitsEncodeRows concatenates rows exactly like per-row encoding', () => {
    const w = 37, h = 20;
    const data = Uint8Array.from({ length: w * h }, (_, k) => ((k * 7) >> 2) % 5);
    const got = packBitsEncodeRows(h, w, (y) => data.subarray(y * w, (y + 1) * w));
    const parts = Array.from({ length: h }, (_, y) => referencePackBits(data.subarray(y * w, (y + 1) * w)));
    expect(Array.from(got)).toEqual(parts.flatMap((p) => Array.from(p)));
  });
});
