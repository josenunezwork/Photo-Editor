import { describe, expect, it } from 'vitest';

import {
  embedJpegExportMetadata,
  embedPngExportMetadata,
  exportMetadataXmp,
  formatCarriesExportMetadata,
  normalizeExportMetadata,
} from './metadata';
import type { ExportFormat } from './encode';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function independentCrc32(bytes: Uint8Array): number {
  let crc = 0xffff_ffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ ((crc & 1) === 1 ? 0xedb8_8320 : 0);
    }
  }
  return (crc ^ 0xffff_ffff) >>> 0;
}

function fakePng(): Uint8Array {
  return Uint8Array.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
    0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89,
    0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44,
    0xae, 0x42, 0x60, 0x82,
  ]);
}

interface ParsedPngChunk {
  crc: number;
  data: Uint8Array;
  type: string;
}

function pngChunks(bytes: Uint8Array): ParsedPngChunk[] {
  const chunks: ParsedPngChunk[] = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8;
  while (offset + 12 <= bytes.byteLength) {
    const length = view.getUint32(offset, false);
    const type = decoder.decode(bytes.subarray(offset + 4, offset + 8));
    const dataOffset = offset + 8;
    chunks.push({
      crc: view.getUint32(dataOffset + length, false),
      data: bytes.slice(dataOffset, dataOffset + length),
      type,
    });
    offset = dataOffset + length + 4;
  }
  return chunks;
}

describe('export metadata normalization', () => {
  it('omits whitespace-only fields and carries only explicit authoring fields', () => {
    expect(normalizeExportMetadata({ author: '  ', copyright: '\n', description: '\t' })).toBeNull();
    expect(normalizeExportMetadata({ author: '  José  ', description: ' A local description ' })).toEqual({
      author: 'José',
      description: 'A local description',
    });
  });

  it('rejects unsupported controls, invalid Unicode, and oversized values', () => {
    expect(() => normalizeExportMetadata({ author: 'bad\u0000value' })).toThrow(/control/i);
    expect(() => normalizeExportMetadata({ author: '\ud800' })).toThrow(/unicode/i);
    expect(() => normalizeExportMetadata({ description: 'x'.repeat(8_193) })).toThrow(/byte limit/i);
    expect(() => normalizeExportMetadata({ author: 42 as unknown as string })).toThrow(/must be text/i);
    expect(() => normalizeExportMetadata({ author: 'Jane', location: 'hidden' } as ExportMetadataWithLocation)).toThrow(/unsupported fields/i);
  });

  it('normalizes line endings and enforces Unicode-scalar limits without truncation', () => {
    expect(normalizeExportMetadata({ description: 'Line one\r\nLine two\rLine three' })?.description).toBe(
      'Line one\nLine two\nLine three',
    );
    expect(() => normalizeExportMetadata({ author: 'a'.repeat(257) })).toThrow(/byte limit/i);
  });

  it('keeps the supported-format boundary closed', () => {
    expect((['png', 'jpeg', 'tiff', 'pdf'] as ExportFormat[]).map(formatCarriesExportMetadata)).toEqual([
      true, true, true, true,
    ]);
    expect((['webp', 'avif', 'bmp'] as ExportFormat[]).map(formatCarriesExportMetadata)).toEqual([
      false, false, false,
    ]);
  });

  it('escapes XML data without losing Unicode', () => {
    const metadata = normalizeExportMetadata({ author: 'A&B <José>', description: '“Proof”' });
    expect(metadata).not.toBeNull();
    const xmp = exportMetadataXmp(metadata!);
    expect(xmp).toContain('<rdf:Description rdf:about=""');
    expect(xmp).toContain('A&amp;B &lt;José&gt;');
    expect(xmp).toContain('“Proof”');
  });
});

describe('PNG export metadata', () => {
  it('splices UTF-8 iTXt immediately after IHDR with independently valid CRCs', () => {
    const metadata = normalizeExportMetadata({
      author: 'José',
      copyright: '© 2026',
      description: 'Blue & gold',
    });
    const chunks = pngChunks(embedPngExportMetadata(fakePng(), metadata));

    expect(chunks.map((chunk) => chunk.type)).toEqual(['IHDR', 'iTXt', 'iTXt', 'iTXt', 'IEND']);
    const textChunks = chunks.slice(1, 4);
    expect(textChunks.map((chunk) => decoder.decode(chunk.data))).toEqual([
      'Author\0\0\0\0\0José',
      'Copyright\0\0\0\0\0© 2026',
      'Description\0\0\0\0\0Blue & gold',
    ]);
    for (const chunk of textChunks) {
      expect(chunk.crc).toBe(independentCrc32(new Uint8Array([
        ...encoder.encode(chunk.type),
        ...chunk.data,
      ])));
    }
  });

  it('keeps source bytes identical when metadata is empty', () => {
    const source = fakePng();
    expect(embedPngExportMetadata(source, normalizeExportMetadata({ author: ' ' }))).toBe(source);
  });
});

describe('JPEG export metadata', () => {
  it('keeps leading JFIF/Adobe markers first and inserts one UTF-8 XMP APP1 before image data', () => {
    const source = Uint8Array.from([
      0xff, 0xd8,
      0xff, 0xe0, 0x00, 0x04, 0x11, 0x22,
      0xff, 0xee, 0x00, 0x04, 0x33, 0x44,
      0xff, 0xdb, 0x00, 0x04, 0x55, 0x66,
      0xff, 0xd9,
    ]);
    const metadata = normalizeExportMetadata({ author: 'José & Co', copyright: '© 2026' });
    const output = embedJpegExportMetadata(source, metadata);

    expect(Array.from(output.subarray(0, 14))).toEqual(Array.from(source.subarray(0, 14)));
    expect(Array.from(output.subarray(14, 16))).toEqual([0xff, 0xe1]);
    const length = (output[16]! << 8) | output[17]!;
    const payload = output.subarray(18, 16 + length);
    expect(decoder.decode(payload)).toContain('http://ns.adobe.com/xap/1.0/\0');
    expect(decoder.decode(payload)).toContain('José &amp; Co');
    expect(Array.from(output.subarray(16 + length))).toEqual(Array.from(source.subarray(14)));
  });

  it('keeps source bytes identical when metadata is empty', () => {
    const source = Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]);
    expect(embedJpegExportMetadata(source, normalizeExportMetadata({ description: '\n' }))).toBe(source);
  });

  it('keeps a leading Exif APP1 before XMP and rejects an existing standard XMP packet', () => {
    const exif = Uint8Array.from([
      0xff, 0xd8,
      0xff, 0xe1, 0x00, 0x08, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00,
      0xff, 0xdb, 0x00, 0x04, 0x01, 0x02,
      0xff, 0xd9,
    ]);
    const metadata = normalizeExportMetadata({ author: 'Jane' });
    const output = embedJpegExportMetadata(exif, metadata);
    expect(Array.from(output.subarray(0, 12))).toEqual(Array.from(exif.subarray(0, 12)));
    expect(Array.from(output.subarray(12, 14))).toEqual([0xff, 0xe1]);

    const identifier = encoder.encode('http://ns.adobe.com/xap/1.0/\0');
    const length = identifier.byteLength + 2;
    const existing = new Uint8Array(2 + 4 + identifier.byteLength + 2);
    existing.set([0xff, 0xd8, 0xff, 0xe1, length >>> 8, length & 0xff], 0);
    existing.set(identifier, 6);
    existing.set([0xff, 0xd9], existing.byteLength - 2);
    expect(() => embedJpegExportMetadata(existing, metadata)).toThrow(/duplicate/i);
  });
});

interface ExportMetadataWithLocation {
  author: string;
  location: string;
}
