import { deflateSync, inflateSync } from 'node:zlib';

import { describe, expect, it } from 'vitest';

import type { PixelBuffer } from './encode';
import { normalizeExportMetadata } from './metadata';
import { encodePdf, type PdfStreamCompressor } from './pdf';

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

  it('rejects malformed JPEG data and mismatched RGBA buffers', async () => {
    await expect(encodePdf({ kind: 'jpeg', data: Uint8Array.from([0xff, 0xd8, 0x00, 0x00]), width: 1, height: 1 }))
      .rejects.toThrow(/complete JPEG/i);
    await expect(encodePdf({ kind: 'rgba', pixels: { width: 2, height: 2, data: new Uint8Array(8) } }))
      .rejects.toThrow(/does not match/i);
  });
});
