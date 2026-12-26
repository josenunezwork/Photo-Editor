import { deflateSync, inflateSync } from 'node:zlib';

import { describe, expect, it } from 'vitest';

import type { PixelBuffer } from './exportFormats';
import { normalizeExportMetadata } from './metadata';
import {
  encodePdf,
  encodePdfPages,
  type PdfStreamCompressor,
} from './pdf';

const latin1 = new TextDecoder('latin1');
const asciiEncoder = new TextEncoder();

function pixels(width: number, height: number, values: readonly number[]): PixelBuffer {
  return { width, height, data: Uint8Array.from(values) };
}

function findBytes(haystack: Uint8Array, needleText: string, start = 0): number {
  return findByteSequence(haystack, asciiEncoder.encode(needleText), start);
}

function findByteSequence(haystack: Uint8Array, needle: Uint8Array, start = 0): number {

  outer: for (let offset = start; offset <= haystack.byteLength - needle.byteLength; offset += 1) {
    for (let index = 0; index < needle.byteLength; index += 1) {
      if (haystack[offset + index] !== needle[index]) {
        continue outer;
      }
    }
    return offset;
  }

  return -1;
}

function objectStream(bytes: Uint8Array, objectNumber: number): { dictionary: string; stream: Uint8Array } {
  const objectOffset = findBytes(bytes, objectNumber.toString() + ' 0 obj\n');
  expect(objectOffset).toBeGreaterThanOrEqual(0);
  const streamMarker = findBytes(bytes, 'stream\n', objectOffset);
  expect(streamMarker).toBeGreaterThan(objectOffset);
  const dictionary = latin1.decode(bytes.subarray(objectOffset, streamMarker));
  const lengthMatch = /\/Length (\d+)/.exec(dictionary);
  expect(lengthMatch).not.toBeNull();
  const length = Number(lengthMatch?.[1] ?? 0);
  const dataOffset = streamMarker + asciiEncoder.encode('stream\n').byteLength;
  return { dictionary, stream: bytes.slice(dataOffset, dataOffset + length) };
}

function assertClassicXref(bytes: Uint8Array, objectCount: number): void {
  const text = latin1.decode(bytes);
  const startXrefMatch = /startxref\n(\d+)\n%%EOF\n$/.exec(text);
  expect(startXrefMatch).not.toBeNull();
  const xrefOffset = Number(startXrefMatch?.[1] ?? -1);
  expect(latin1.decode(bytes.subarray(xrefOffset, xrefOffset + 4))).toBe('xref');

  const xrefText = text.slice(xrefOffset);
  const header = 'xref\n0 ' + (objectCount + 1).toString() + '\n';
  expect(xrefText.startsWith(header)).toBe(true);
  const trailerOffset = xrefText.indexOf('trailer\n');
  expect(trailerOffset).toBeGreaterThan(header.length);
  const rows = xrefText.slice(header.length, trailerOffset).split('\r\n').filter(Boolean);
  expect(rows).toHaveLength(objectCount + 1);
  expect(rows[0]).toBe('0000000000 65535 f');

  for (let objectNumber = 1; objectNumber <= objectCount; objectNumber += 1) {
    const row = rows[objectNumber] ?? '';
    expect(row).toMatch(/^\d{10} 00000 n$/);
    const offset = Number(row.slice(0, 10));
    const objectHeader = objectNumber.toString() + ' 0 obj\n';
    expect(latin1.decode(bytes.subarray(offset, offset + asciiEncoder.encode(objectHeader).byteLength))).toBe(objectHeader);
  }
}

const zlibCompressor: PdfStreamCompressor = async (bytes) => new Uint8Array(deflateSync(bytes));

function pdfHexText(text: string, key: 'Author' | 'Copyright' | 'Subject'): string {
  const match = new RegExp('/' + key + ' <([A-F0-9]+)>').exec(text);
  expect(match).not.toBeNull();
  const hex = match?.[1] ?? '';
  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  expect(Array.from(bytes.subarray(0, 2))).toEqual([0xfe, 0xff]);
  return new TextDecoder('utf-16be').decode(bytes.subarray(2));
}

describe('encodePdf', () => {
  it('assembles a one-page PDF with resolvable root, MediaBox, and exact xref offsets', async () => {
    const bytes = await encodePdf({
      kind: 'rgba',
      pixels: pixels(3, 2, [
        255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255,
        255, 255, 0, 255, 255, 0, 255, 255, 0, 255, 255, 255,
      ]),
    }, { compressor: null });
    const text = latin1.decode(bytes);

    expect(text.startsWith('%PDF-1.7\n%')).toBe(true);
    expect(text).toContain('/Type /Catalog /Pages 2 0 R');
    expect(text).toContain('/Type /Pages /Kids [3 0 R] /Count 1');
    expect(text).toContain('/MediaBox [0 0 3 2]');
    expect(text).toContain('/Root 1 0 R');
    expect(text).not.toContain('/SMask');
    assertClassicXref(bytes, 5);
  });

  it('embeds JPEG source bytes exactly once behind DCTDecode', async () => {
    const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x01, 0x02, 0xff, 0xd9]);
    const bytes = await encodePdf({ kind: 'jpeg', data: jpeg, width: 2, height: 1 });
    const image = objectStream(bytes, 5);

    expect(image.dictionary).toContain('/Filter /DCTDecode');
    expect(Array.from(image.stream)).toEqual(Array.from(jpeg));
    const firstJpegOffset = findByteSequence(bytes, jpeg);
    expect(firstJpegOffset).toBeGreaterThanOrEqual(0);
    expect(findByteSequence(bytes, jpeg, firstJpegOffset + 1)).toBe(-1);
    assertClassicXref(bytes, 5);
  });

  it('deflates RGB and DeviceGray alpha streams and wires an exact SMask', async () => {
    const source = pixels(2, 1, [10, 20, 30, 255, 40, 50, 60, 128]);
    const bytes = await encodePdf({ kind: 'rgba', pixels: source }, { compressor: zlibCompressor });
    const text = latin1.decode(bytes);
    const image = objectStream(bytes, 5);
    const alpha = objectStream(bytes, 6);

    expect(text).toContain('/SMask 6 0 R');
    expect(text).toContain('/Group << /S /Transparency /CS /DeviceRGB >>');
    expect(image.dictionary).toContain('/Filter /FlateDecode');
    expect(alpha.dictionary).toContain('/ColorSpace /DeviceGray');
    expect(alpha.dictionary).toContain('/Filter /FlateDecode');
    expect(Array.from(inflateSync(image.stream))).toEqual([10, 20, 30, 40, 50, 60]);
    expect(Array.from(inflateSync(alpha.stream))).toEqual([255, 128]);
    assertClassicXref(bytes, 6);
  });

  it('default compressor writes PNG-Up predictor streams that decode to the exact RGB and alpha', async () => {
    const width = 5;
    const height = 4;
    const values: number[] = [];
    for (let pixel = 0; pixel < width * height; pixel += 1) {
      values.push((pixel * 37) & 255, (pixel * 91 + 5) & 255, (255 - pixel * 13) & 255, pixel % 3 === 0 ? 100 + pixel : 255);
    }
    const bytes = await encodePdf({ kind: 'rgba', pixels: pixels(width, height, values) });
    const image = objectStream(bytes, 5);
    const alpha = objectStream(bytes, 6);

    expect(image.dictionary).toContain('/Filter /FlateDecode');
    expect(image.dictionary).toContain('/DecodeParms << /Predictor 12 /Colors 3 /BitsPerComponent 8 /Columns 5 >>');
    expect(alpha.dictionary).toContain('/DecodeParms << /Predictor 12 /Colors 1 /BitsPerComponent 8 /Columns 5 >>');

    const unfilter = (stream: Uint8Array, rowBytes: number): number[] => {
      const raw = inflateSync(stream);
      expect(raw.byteLength).toBe((rowBytes + 1) * height);
      const out = new Uint8Array(rowBytes * height);
      for (let row = 0; row < height; row += 1) {
        expect(raw[row * (rowBytes + 1)]).toBe(2);
        for (let index = 0; index < rowBytes; index += 1) {
          const prev = row === 0 ? 0 : out[(row - 1) * rowBytes + index]!;
          out[row * rowBytes + index] = (raw[row * (rowBytes + 1) + 1 + index]! + prev) & 255;
        }
      }
      return Array.from(out);
    };

    const expectedRgb: number[] = [];
    const expectedAlpha: number[] = [];
    for (let pixel = 0; pixel < width * height; pixel += 1) {
      expectedRgb.push(values[pixel * 4]!, values[pixel * 4 + 1]!, values[pixel * 4 + 2]!);
      expectedAlpha.push(values[pixel * 4 + 3]!);
    }
    expect(unfilter(image.stream, width * 3)).toEqual(expectedRgb);
    expect(unfilter(alpha.stream, width)).toEqual(expectedAlpha);
  });

  it('falls back to valid raw RGB and alpha streams when deflate is unavailable', async () => {
    const bytes = await encodePdf({
      kind: 'rgba',
      pixels: pixels(1, 1, [12, 34, 56, 78]),
    }, { compressor: null });
    const text = latin1.decode(bytes);

    expect(text).not.toContain('/FlateDecode');
    expect(Array.from(objectStream(bytes, 5).stream)).toEqual([12, 34, 56]);
    expect(Array.from(objectStream(bytes, 6).stream)).toEqual([78]);
  });

  it('adds a resolvable UTF-16BE Info dictionary without inferred dates or producer fields', async () => {
    const metadata = normalizeExportMetadata({
      author: 'José 😊 (Studio) \\',
      copyright: '© 2026 A&B',
      description: '“Blue” proof',
    });
    expect(metadata).not.toBeNull();
    const bytes = await encodePdf({
      kind: 'rgba',
      pixels: pixels(1, 1, [10, 20, 30, 255]),
    }, { compressor: null, metadata });
    const text = latin1.decode(bytes);

    expect(text).toContain('/Info 6 0 R');
    expect(text).not.toContain('/CreationDate');
    expect(text).not.toContain('/ModDate');
    expect(text).not.toContain('/Producer');
    expect(pdfHexText(text, 'Author')).toBe('José 😊 (Studio) \\');
    expect(pdfHexText(text, 'Copyright')).toBe('© 2026 A&B');
    expect(pdfHexText(text, 'Subject')).toBe('“Blue” proof');
    assertClassicXref(bytes, 6);
  });

  it('numbers metadata after a transparency soft mask and resolves both through the xref', async () => {
    const metadata = normalizeExportMetadata({ author: 'José', description: 'Transparent proof' });
    expect(metadata).not.toBeNull();
    const bytes = await encodePdf({
      kind: 'rgba',
      pixels: pixels(1, 1, [10, 20, 30, 128]),
    }, { compressor: null, metadata });
    const text = latin1.decode(bytes);

    expect(text).toContain('/SMask 6 0 R');
    expect(text).toContain('/Info 7 0 R');
    expect(pdfHexText(text, 'Author')).toBe('José');
    expect(pdfHexText(text, 'Subject')).toBe('Transparent proof');
    assertClassicXref(bytes, 7);
  });

  it('keeps metadata-free PDF bytes and image streams unchanged', async () => {
    const image = { kind: 'jpeg' as const, data: Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]), width: 1, height: 1 };
    const baseline = await encodePdf(image, { compressor: null });
    const blank = await encodePdf(image, { compressor: null, metadata: normalizeExportMetadata({ author: ' ' }) });
    const emptyInternalBlock = await encodePdf(image, { compressor: null, metadata: {} });
    expect(Array.from(blank)).toEqual(Array.from(baseline));
    expect(Array.from(emptyInternalBlock)).toEqual(Array.from(baseline));
    expect(Array.from(objectStream(blank, 5).stream)).toEqual(Array.from(image.data));
  });

  it('derives the page box and content matrix from the export density', async () => {
    const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]);
    // The "Print" preset at 300 dpi is a US Letter page, not a 35x46-inch one.
    const letter = await encodePdf(
      { kind: 'jpeg', data: jpeg, width: 2550, height: 3300 },
      { resolution: 300 },
    );
    const letterText = latin1.decode(letter);
    expect(letterText).toContain('/MediaBox [0 0 612 792]');
    expect(letterText).toContain('612 0 0 792 0 0 cm');

    // A density that does not divide evenly stays exact in fixed notation with
    // no trailing zeros and never an exponent.
    const fractional = await encodePdf(
      { kind: 'jpeg', data: jpeg, width: 101, height: 1 },
      { resolution: 96 },
    );
    expect(latin1.decode(fractional)).toContain('/MediaBox [0 0 75.75 0.75]');

    // Absent or unusable densities keep the historical 1 px = 1 pt geometry.
    for (const resolution of [undefined, 0, -300, Number.NaN]) {
      const fallback = await encodePdf({ kind: 'jpeg', data: jpeg, width: 40, height: 30 }, { resolution });
      expect(latin1.decode(fallback)).toContain('/MediaBox [0 0 40 30]');
    }
    const explicit72 = await encodePdf({ kind: 'jpeg', data: jpeg, width: 40, height: 30 }, { resolution: 72 });
    const implicit = await encodePdf({ kind: 'jpeg', data: jpeg, width: 40, height: 30 });
    expect(Array.from(explicit72)).toEqual(Array.from(implicit));
  });

  it('tags the image as ICCBased when a profile is supplied and DeviceRGB when it is not', async () => {
    const profile = Uint8Array.from({ length: 24 }, (_unused, index) => index * 7);
    const opaque = await encodePdf(
      { kind: 'rgba', pixels: pixels(1, 1, [10, 20, 30, 255]) },
      { colorProfile: profile, compressor: null },
    );
    const opaqueText = latin1.decode(opaque);

    // No soft mask: the profile stream is object 6 and the last object.
    expect(opaqueText).toContain('/ColorSpace [/ICCBased 6 0 R]');
    expect(opaqueText).toContain('/N 3');
    expect(Array.from(objectStream(opaque, 6).stream)).toEqual(Array.from(profile));
    assertClassicXref(opaque, 6);

    // With a soft mask the profile moves to 7 and the transparency group's
    // blending space must name the same colour space as the image.
    const translucent = await encodePdf(
      { kind: 'rgba', pixels: pixels(1, 1, [10, 20, 30, 128]) },
      { colorProfile: profile, compressor: null },
    );
    const translucentText = latin1.decode(translucent);
    expect(translucentText).toContain('/SMask 6 0 R');
    expect(translucentText).toContain('/ColorSpace [/ICCBased 7 0 R]');
    expect(translucentText).toContain('/Group << /S /Transparency /CS [/ICCBased 7 0 R] >>');
    expect(Array.from(objectStream(translucent, 7).stream)).toEqual(Array.from(profile));
    assertClassicXref(translucent, 7);

    // Metadata still numbers last, after both the soft mask and the profile.
    const documented = await encodePdf(
      { kind: 'rgba', pixels: pixels(1, 1, [10, 20, 30, 128]) },
      { colorProfile: profile, compressor: null, metadata: normalizeExportMetadata({ author: 'José' }) },
    );
    expect(latin1.decode(documented)).toContain('/Info 8 0 R');
    assertClassicXref(documented, 8);

    // An absent or empty profile leaves the device colour space untouched.
    for (const colorProfile of [undefined, null, new Uint8Array()]) {
      const untagged = await encodePdf(
        { kind: 'rgba', pixels: pixels(1, 1, [10, 20, 30, 255]) },
        { colorProfile, compressor: null },
      );
      expect(latin1.decode(untagged)).toContain('/ColorSpace /DeviceRGB');
      assertClassicXref(untagged, 5);
    }
  });

  it('compresses the profile stream with the same filter as the image data', async () => {
    const profile = new Uint8Array(512).fill(0x41);
    const bytes = await encodePdf(
      { kind: 'rgba', pixels: pixels(1, 1, [10, 20, 30, 255]) },
      { colorProfile: profile, compressor: zlibCompressor },
    );
    const stream = objectStream(bytes, 6);

    expect(stream.dictionary).toContain('/Filter /FlateDecode');
    expect(Array.from(inflateSync(stream.stream))).toEqual(Array.from(profile));
  });

  it('rejects malformed JPEG data and mismatched RGBA buffers', async () => {
    await expect(encodePdf({ kind: 'jpeg', data: Uint8Array.from([0xff, 0xd8, 0x00, 0x00]), width: 1, height: 1 }))
      .rejects.toThrow(/complete JPEG/i);
    await expect(encodePdf({ kind: 'rgba', pixels: { width: 2, height: 2, data: new Uint8Array(8) } }))
      .rejects.toThrow(/does not match/i);
  });

  it('assembles a multi-page PDF with distinct page streams, US Letter density, and valid xref entries', async () => {
    const jpegA = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x11, 0x22, 0xff, 0xd9]);
    const jpegB = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x33, 0x44, 0xff, 0xd9]);
    const rgbaPage = pixels(2, 1, [240, 241, 242, 255, 10, 20, 30, 255]);
    const bytes = await encodePdfPages([
      { kind: 'jpeg', data: jpegA, width: 1275, height: 1650 },
      { kind: 'jpeg', data: jpegB, width: 1275, height: 1650 },
      { kind: 'rgba', pixels: rgbaPage },
    ], { compressor: zlibCompressor, resolution: 150 });
    const text = latin1.decode(bytes);

    expect(text).toContain('/Type /Pages /Kids [3 0 R 6 0 R 9 0 R] /Count 3');
    expect(text).toContain('3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R >>');
    expect(text).toContain('6 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im0 8 0 R >> >> /Contents 7 0 R >>');
    expect(text).toContain('9 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 0.96 0.48] /Resources << /XObject << /Im0 11 0 R >> >> /Contents 10 0 R >>');
    expect(Array.from(objectStream(bytes, 5).stream)).toEqual(Array.from(jpegA));
    expect(Array.from(objectStream(bytes, 8).stream)).toEqual(Array.from(jpegB));
    expect(Array.from(inflateSync(objectStream(bytes, 11).stream))).toEqual([240, 241, 242, 10, 20, 30]);
    assertClassicXref(bytes, 11);

    await expect(encodePdfPages([])).rejects.toThrow(/at least one page/i);
  });

  it('puts each page on its sheet, turned to the longer side, in the middle and as large as it fits', async () => {
    const jpegPortrait = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x11, 0x22, 0xff, 0xd9]);
    const jpegLandscape = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x33, 0x44, 0xff, 0xd9]);
    const a4Bytes = await encodePdfPages([
      { kind: 'jpeg', data: jpegPortrait, width: 600, height: 1500 },
      { kind: 'jpeg', data: jpegLandscape, width: 1600, height: 900 },
    ], { sheet: 'a4' });
    const a4Text = latin1.decode(a4Bytes);

    expect(a4Text).toContain('/MediaBox [0 0 595.2756 841.8898]');
    expect(a4Text).toContain('336.7559 0 0 841.8898 129.2598 0 cm');
    expect(a4Text).toContain('/MediaBox [0 0 841.8898 595.2756]');
    expect(a4Text).toContain('841.8898 0 0 473.563 0 60.8563 cm');
    assertClassicXref(a4Bytes, 8);

    const letterBytes = await encodePdfPages([
      { kind: 'jpeg', data: jpegPortrait, width: 850, height: 1100 },
    ], { sheet: 'letter' });
    expect(latin1.decode(letterBytes)).toContain('/MediaBox [0 0 612 792]');
    assertClassicXref(letterBytes, 5);
  });
});
