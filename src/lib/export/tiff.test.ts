import { describe, expect, it } from 'vitest';

import type { PixelBuffer } from './encode';
import { encodeTiff, packBitsEncodeRow } from './tiff';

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
    expect(parsed.tagCount).toBe(10);
    expect([...parsed.tags.keys()]).toEqual([256, 257, 258, 259, 262, 273, 277, 278, 279, 338]);

    expect(parsed.width).toBe(4);
    expect(parsed.height).toBe(3);
    expect(parsed.samplesPerPixel).toBe(4);
    expect(parsed.rowsPerStrip).toBe(3);
    expect(parsed.compression).toBe(1);

    // IFD (126 bytes) + BitsPerSample array (8 bytes) precede the strip.
    const ifdSize = 2 + 10 * 12 + 4;
    expect(parsed.stripOffset).toBe(8 + ifdSize + 8);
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

  it('rejects a pixel buffer whose length does not match its dimensions', () => {
    expect(() => encodeTiff({ width: 2, height: 2, data: new Uint8Array(8) })).toThrow(
      /does not match/i,
    );
  });
});
