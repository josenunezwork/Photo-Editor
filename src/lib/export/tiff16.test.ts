import { createHash } from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

import { blobMatchesExportFormat, encodeDeepPixelsToBlob, encodePixelsToBlob, type DeepEncodeOptions, type PixelBuffer, type PixelBuffer16 } from './exportFormats';
import { exportMetadataXmp, normalizeExportMetadata, type ExportMetadata } from './metadata';
import { srgbIccProfile } from './srgbProfile';
import { encodeTiff, type TiffExportMetadata } from './tiff';
import { encodeDeepTiffToBlob, encodeTiff16, flattenU16AlphaForOpaqueMatte } from './tiff16';

/** Minimal PackBits decoder used only to prove the encoder round-trips. */
function packBitsDecode(src: Uint8Array): Uint8Array {
  const out: number[] = [];
  let i = 0;

  while (i < src.length) {
    const raw = src[i] ?? 0;
    i += 1;
    const header = raw > 127 ? raw - 256 : raw;

    if (header >= 0) {
      for (let k = 0; k <= header; k += 1) {
        out.push(src[i] ?? 0);
        i += 1;
      }
    } else if (header !== -128) {
      const count = 1 - header;
      const value = src[i] ?? 0;
      i += 1;
      for (let k = 0; k < count; k += 1) {
        out.push(value);
      }
    }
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

function decodeStrip(bytes: Uint8Array, parsed: ParsedTiff): Uint8Array {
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

/** Interpret a SHORT-array tag payload as little-endian u16 values. */
function shortValues(payload: Uint8Array): number[] {
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  const values: number[] = [];
  for (let index = 0; index + 1 < payload.byteLength; index += 2) {
    values.push(view.getUint16(index, true));
  }
  return values;
}

function makePixels16(width: number, height: number, fill: (index: number) => number): PixelBuffer16 {
  const data = new Uint16Array(width * height * 4);
  for (let i = 0; i < data.length; i += 1) {
    data[i] = fill(i) & 0xffff;
  }
  return { width, height, data };
}

/** The deep strip decoded back into u16 values (little-endian byte pairs). */
function stripToU16(decoded: Uint8Array): number[] {
  const values: number[] = [];
  for (let index = 0; index + 1 < decoded.length; index += 2) {
    values.push((decoded[index] ?? 0) | ((decoded[index + 1] ?? 0) << 8));
  }
  return values;
}

const SAMPLE_METADATA: ExportMetadata = {
  author: 'Ana Author',
  copyright: '© 2026 Ana Author',
  description: 'Deep color parity fixture',
};

function tiffMetadataFixture(): TiffExportMetadata {
  const normalized = normalizeExportMetadata(SAMPLE_METADATA);
  if (!normalized) throw new Error('fixture metadata did not normalize');
  return { values: normalized, xmp: new TextEncoder().encode(exportMetadataXmp(normalized)) };
}

describe('encodeTiff16', () => {
  it('emits a parseable little-endian baseline header with 16-bit sample geometry', () => {
    const pixels = makePixels16(5, 3, (i) => i * 257);
    const bytes = encodeTiff16(pixels, { compression: 'none' });
    const parsed = parseTiff(bytes);

    expect(parsed.byteOrder).toBe(0x4949);
    expect(parsed.magic).toBe(42);
    expect(parsed.width).toBe(5);
    expect(parsed.height).toBe(3);
    expect(parsed.compression).toBe(1);
    expect(parsed.samplesPerPixel).toBe(4);
    expect(parsed.rowsPerStrip).toBe(3);
    expect(parsed.stripByteCount).toBe(5 * 3 * 4 * 2);

    expect(shortValues(tagBytes(bytes, parsed, 258))).toEqual([16, 16, 16, 16]);
    // SampleFormat (339): explicit unsigned-integer declaration per channel.
    expect(shortValues(tagBytes(bytes, parsed, 339))).toEqual([1, 1, 1, 1]);
    // PhotometricInterpretation RGB with unassociated alpha.
    expect(shortValues(tagBytes(bytes, parsed, 262))).toEqual([2]);
    expect(shortValues(tagBytes(bytes, parsed, 338))).toEqual([2]);
  });

  it('writes samples little-endian to match the II header', () => {
    const pixels = makePixels16(1, 1, () => 0);
    pixels.data.set([0x1234, 0xabcd, 0x0001, 0xff00]);
    const bytes = encodeTiff16(pixels, { compression: 'none' });
    const parsed = parseTiff(bytes);
    const strip = decodeStrip(bytes, parsed);

    expect(Array.from(strip)).toEqual([0x34, 0x12, 0xcd, 0xab, 0x01, 0x00, 0x00, 0xff]);
  });

  it('survives a full uncompressed encode -> decode-strip round-trip', () => {
    const pixels = makePixels16(7, 4, (i) => (i * 2_654_435_761) % 65_536);
    const bytes = encodeTiff16(pixels, { compression: 'none' });
    const decoded = decodeStrip(bytes, parseTiff(bytes));

    expect(stripToU16(decoded)).toEqual(Array.from(pixels.data));
  });

  it('survives a full PackBits encode -> decode-strip round-trip on 16-bit rows', () => {
    const pixels = makePixels16(9, 5, (i) => (i % 11 === 0 ? 0x7f7f : (i * 31_337) % 65_536));
    const bytes = encodeTiff16(pixels);
    const parsed = parseTiff(bytes);

    expect(parsed.compression).toBe(32773);
    expect(stripToU16(decodeStrip(bytes, parsed))).toEqual(Array.from(pixels.data));
  });

  it('defaults to PackBits and compresses a flat image far below the raw strip', () => {
    const pixels = makePixels16(64, 16, () => 0x8080);
    const bytes = encodeTiff16(pixels);
    const parsed = parseTiff(bytes);

    expect(parsed.compression).toBe(32773);
    expect(parsed.stripByteCount).toBeLessThan(64 * 16 * 8 / 8);
    expect(stripToU16(decodeStrip(bytes, parsed))).toEqual(Array.from(pixels.data));
  });

  it('embeds the exact sRGB ICC profile bytes in tag 34675 when supplied', () => {
    const profile = srgbIccProfile();
    const bytes = encodeTiff16(makePixels16(2, 2, () => 1), { colorProfile: profile, compression: 'none' });
    const parsed = parseTiff(bytes);

    expect(parsed.tags.get(34_675)?.count).toBe(profile.byteLength);
    expect(tagBytes(bytes, parsed, 34_675)).toEqual(Uint8Array.from(profile));
  });

  it('writes XResolution, YResolution, and an inch ResolutionUnit like the 8-bit writer', () => {
    const bytes = encodeTiff16(makePixels16(2, 2, () => 9), { compression: 'none', resolution: 300 });

    expect(readRational(bytes, 282)).toEqual({ numerator: 300, denominator: 1 });
    expect(readRational(bytes, 283)).toEqual({ numerator: 300, denominator: 1 });
    expect(shortValues(tagBytes(bytes, parseTiff(bytes), 296))).toEqual([2]);
  });

  it('writes metadata tags byte-identical to the 8-bit writer for the same input', () => {
    const metadata = tiffMetadataFixture();
    const deep = encodeTiff16(makePixels16(3, 2, () => 5), { compression: 'none', metadata });
    const eight: PixelBuffer = { width: 3, height: 2, data: new Uint8Array(3 * 2 * 4) };
    const flat = encodeTiff(eight, { compression: 'none', metadata });
    const deepParsed = parseTiff(deep);
    const flatParsed = parseTiff(flat);

    for (const tagNumber of [270, 315, 700, 33_432]) {
      expect(tagBytes(deep, deepParsed, tagNumber)).toEqual(tagBytes(flat, flatParsed, tagNumber));
    }
  });

  it('rejects a pixel buffer whose length does not match its dimensions', () => {
    expect(() => encodeTiff16({ width: 4, height: 4, data: new Uint16Array(4) })).toThrow(
      'Pixel buffer size does not match TIFF dimensions.',
    );
  });

  it('rejects oversize dimensions before touching pixel data', () => {
    expect(() => encodeTiff16({ width: 16_384, height: 16_384, data: new Uint16Array(4) })).toThrow(
      /16-bit RGBA memory/,
    );
    expect(() => encodeTiff16({ width: 40_000, height: 1, data: new Uint16Array(4) })).toThrow(
      /maximum supported size/,
    );
  });
});

describe('flattenU16AlphaForOpaqueMatte', () => {
  it('blends against the u16 matte with the 8-bit formula scaled to 65535', () => {
    const source = Uint16Array.from([
      65_535, 0, 0, 65_535, // opaque red stays put
      65_535, 65_535, 65_535, 0, // fully transparent becomes the matte
      0, 0, 0, 32_768, // half-covered black over the matte
    ]);
    const flattened = flattenU16AlphaForOpaqueMatte(source, [65_535, 65_535, 65_535]);

    expect(Array.from(flattened.subarray(0, 4))).toEqual([65_535, 0, 0, 65_535]);
    expect(Array.from(flattened.subarray(4, 8))).toEqual([65_535, 65_535, 65_535, 65_535]);
    expect(Array.from(flattened.subarray(8, 12))).toEqual([48_191, 48_191, 48_191, 65_535]);
  });

  it('supports a black matte', () => {
    const source = Uint16Array.from([65_535, 65_535, 65_535, 0]);
    expect(Array.from(flattenU16AlphaForOpaqueMatte(source, [0, 0, 0]))).toEqual([0, 0, 0, 65_535]);
  });

  it('returns a fully opaque buffer as is, without a full-image copy', () => {
    const opaque = Uint16Array.from([1, 2, 3, 65_535, 40_000, 50_000, 60_000, 65_535]);
    expect(flattenU16AlphaForOpaqueMatte(opaque, [0, 0, 0])).toBe(opaque);
  });

  it('copies before flattening a translucent buffer and leaves the input untouched', () => {
    const source = Uint16Array.from([65_535, 0, 0, 65_535, 0, 0, 0, 32_768]);
    const before = Array.from(source);
    const flattened = flattenU16AlphaForOpaqueMatte(source, [65_535, 65_535, 65_535]);
    expect(flattened).not.toBe(source);
    expect(Array.from(source)).toEqual(before);
    expect(Array.from(flattened)).toEqual([65_535, 0, 0, 65_535, 48_191, 48_191, 48_191, 65_535]);
  });
});

describe('encodeDeepTiffToBlob', () => {
  it('always embeds the generated sRGB profile and typed image/tiff bytes', async () => {
    const blob = await encodeDeepTiffToBlob(makePixels16(2, 2, (i) => i));

    expect(blob.type).toBe('image/tiff');
    await expect(blobMatchesExportFormat(blob, 'tiff')).resolves.toBe(true);

    const bytes = new Uint8Array(await blob.arrayBuffer());
    const parsed = parseTiff(bytes);
    expect(tagBytes(bytes, parsed, 34_675)).toEqual(Uint8Array.from(srgbIccProfile()));
  });

  it('carries profile, metadata, and density exactly like the 8-bit TIFF export path', async () => {
    const deepBlob = await encodeDeepTiffToBlob(makePixels16(3, 3, () => 1_000), {
      metadata: SAMPLE_METADATA,
      resolution: 300,
    });
    const eightBlob = await encodePixelsToBlob(
      { width: 3, height: 3, data: new Uint8Array(3 * 3 * 4) },
      { format: 'tiff', metadata: SAMPLE_METADATA, quality: 1, resolution: 300 },
    );

    const deep = new Uint8Array(await deepBlob.arrayBuffer());
    const eight = new Uint8Array(await eightBlob.arrayBuffer());
    const deepParsed = parseTiff(deep);
    const eightParsed = parseTiff(eight);

    for (const tagNumber of [270, 315, 700, 33_432, 34_675]) {
      expect(tagBytes(deep, deepParsed, tagNumber)).toEqual(tagBytes(eight, eightParsed, tagNumber));
    }
    expect(readRational(deep, 282)).toEqual(readRational(eight, 282));
    expect(readRational(deep, 283)).toEqual(readRational(eight, 283));
  });

  it('emits no metadata tags when metadata is omitted', async () => {
    const blob = await encodeDeepTiffToBlob(makePixels16(2, 2, () => 3));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const parsed = parseTiff(bytes);

    for (const tagNumber of [270, 315, 700, 33_432]) {
      expect(parsed.tags.has(tagNumber)).toBe(false);
    }
  });

  it('hands the assembled TIFF to the Blob without a second full-file copy, bytes unchanged', async () => {
    const width = 7;
    const height = 5;
    const data = new Uint16Array(width * height * 4);
    for (let index = 0; index < data.length; index += 1) data[index] = (index * 2_654_435_761) % 65_536;
    const parts: unknown[] = [];
    const RealBlob = globalThis.Blob;
    vi.stubGlobal('Blob', class extends RealBlob {
      constructor(blobParts?: BlobPart[], options?: BlobPropertyBag) {
        parts.push(...(blobParts ?? []));
        super(blobParts, options);
      }
    });
    try {
      // Digests pinned from main before the copy was removed: identical file bytes.
      const plain = await encodeDeepTiffToBlob({ width, height, data }, { resolution: 240 });
      const tagged = await encodeDeepTiffToBlob({ width, height, data }, {
        metadata: { author: 'A', copyright: 'C', description: 'D' },
        resolution: 240,
      });
      expect(createHash('sha256').update(new Uint8Array(await plain.arrayBuffer())).digest('hex'))
        .toBe('0a0c4967321ebdfd78a85250aeb1bec5e6c07954ff1987a104b579c1efce4b45');
      expect(createHash('sha256').update(new Uint8Array(await tagged.arrayBuffer())).digest('hex'))
        .toBe('c6cfdcd938f3865fb69b9dd7dd459fb4b7b9b50c74de1a556be9ad979e837d81');
    } finally {
      vi.unstubAllGlobals();
    }
    // The part is the encoder's own Uint8Array, not a fresh ArrayBuffer copy of it.
    expect(parts).toHaveLength(2);
    for (const part of parts) expect(part).toBeInstanceOf(Uint8Array);
  });
});

describe('encodeDeepPixelsToBlob (deep dispatch)', () => {
  it('rejects a pixel buffer whose length does not match export dimensions', async () => {
    await expect(
      encodeDeepPixelsToBlob({ width: 4, height: 4, data: new Uint16Array(4) }),
    ).rejects.toThrow('Pixel buffer size does not match export dimensions.');
  });

  it('flattens onto the u16 matte when asked and stays 16-bit end to end', async () => {
    const pixels = makePixels16(2, 1, () => 0);
    pixels.data.set([65_535, 0, 0, 65_535, 0, 0, 0, 0]);
    const blob = await encodeDeepPixelsToBlob(pixels, {
      flattenAlpha: true,
      matte16: [0, 0, 0],
    });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const parsed = parseTiff(bytes);

    expect(shortValues(tagBytes(bytes, parsed, 258))).toEqual([16, 16, 16, 16]);
    expect(stripToU16(decodeStrip(bytes, parsed))).toEqual([
      65_535, 0, 0, 65_535,
      0, 0, 0, 65_535,
    ]);
  });

  it('captures prototype-backed deep options and the matte before loading the implementation', async () => {
    const pixels = makePixels16(1, 1, () => 0);
    pixels.data.set([65_535, 0, 0, 0]);
    let flattenAlpha = true;
    const matte16: [number, number, number] = [0, 0, 0];
    const options = Object.create({
      get flattenAlpha(): boolean {
        return flattenAlpha;
      },
      get matte16(): DeepEncodeOptions['matte16'] {
        return matte16;
      },
    }) as DeepEncodeOptions;
    const encoded = encodeDeepPixelsToBlob(pixels, options);

    flattenAlpha = false;
    matte16[0] = 65_535;
    const bytes = new Uint8Array(await (await encoded).arrayBuffer());

    expect(stripToU16(decodeStrip(bytes, parseTiff(bytes)))).toEqual([0, 0, 0, 65_535]);
  });

  it('leaves alpha untouched when flattening is not requested', async () => {
    const pixels = makePixels16(1, 1, () => 0);
    pixels.data.set([1, 2, 3, 4]);
    const blob = await encodeDeepPixelsToBlob(pixels);
    const bytes = new Uint8Array(await blob.arrayBuffer());

    expect(stripToU16(decodeStrip(bytes, parseTiff(bytes)))).toEqual([1, 2, 3, 4]);
  });
});
