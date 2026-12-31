import { describe, expect, it } from 'vitest';

import { chooseAiMark, exportAiMark } from '@/lib/layer/aiMark';
import { createDocument } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';

import { readBlobAiMark } from './blobAiMark';
import { readFileAiMark } from './fileAiMark';
import { embedJpegExportMetadata, embedPngExportMetadata, exportMetadataXmp, fileMetadata, formatCarriesExportMetadata, normalizeExportMetadata } from './metadata';
import { embedJpegPixelDensity, embedPngPixelDensity } from './fileTags';
import { encodePixelsToBlob, type EncodeOptions, type ExportFormat } from './exportFormats';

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

describe('PNG pixel density', () => {
  it('splices one pHYs chunk after IHDR with metre units and a valid CRC', () => {
    const chunks = pngChunks(embedPngPixelDensity(fakePng(), 300));
    expect(chunks.map((chunk) => chunk.type)).toEqual(['IHDR', 'pHYs', 'IEND']);

    const density = chunks[1]!;
    const view = new DataView(density.data.buffer, density.data.byteOffset, density.data.byteLength);
    // 300 dpi / 0.0254 m, rounded, on both axes, with unit specifier 1 (metre).
    expect(view.getUint32(0, false)).toBe(11_811);
    expect(view.getUint32(4, false)).toBe(11_811);
    expect(density.data[8]).toBe(1);
    expect(density.crc).toBe(independentCrc32(new Uint8Array([
      ...encoder.encode('pHYs'),
      ...density.data,
    ])));
  });

  it('replaces an existing pHYs rather than writing an illegal duplicate', () => {
    const stamped = embedPngPixelDensity(fakePng(), 72);
    const restamped = embedPngPixelDensity(stamped, 600);
    const chunks = pngChunks(restamped);

    expect(chunks.map((chunk) => chunk.type)).toEqual(['IHDR', 'pHYs', 'IEND']);
    expect(restamped.byteLength).toBe(stamped.byteLength);
    const view = new DataView(chunks[1]!.data.buffer, chunks[1]!.data.byteOffset, 9);
    expect(view.getUint32(0, false)).toBe(23_622);
  });

  it('leaves the file untouched for an absent or unusable density', () => {
    const source = fakePng();
    expect(embedPngPixelDensity(source, undefined)).toBe(source);
    expect(embedPngPixelDensity(source, 0)).toBe(source);
    expect(embedPngPixelDensity(source, Number.NaN)).toBe(source);
    expect(() => embedPngPixelDensity(Uint8Array.from([1, 2, 3]), 300)).toThrow(/PNG header is invalid/i);
  });

  it('composes with metadata so both chunks land before the image data', () => {
    const metadata = normalizeExportMetadata({ author: 'Jane' });
    const chunks = pngChunks(embedPngExportMetadata(embedPngPixelDensity(fakePng(), 300), metadata));
    expect(chunks.map((chunk) => chunk.type)).toEqual(['IHDR', 'iTXt', 'pHYs', 'IEND']);
  });
});

describe('JPEG pixel density', () => {
  it('patches the density in a JFIF APP0 the encoder already wrote', () => {
    const source = Uint8Array.from([
      0xff, 0xd8,
      0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
      0xff, 0xdb, 0x00, 0x04, 0x55, 0x66,
      0xff, 0xd9,
    ]);
    const output = embedJpegPixelDensity(source, 300);

    expect(output.byteLength).toBe(source.byteLength);
    expect(output[13]).toBe(1); // Units: dots per inch.
    expect((output[14]! << 8) | output[15]!).toBe(300);
    expect((output[16]! << 8) | output[17]!).toBe(300);
    // Everything outside the five patched bytes is untouched.
    expect(Array.from(output.subarray(0, 13))).toEqual(Array.from(source.subarray(0, 13)));
    expect(Array.from(output.subarray(18))).toEqual(Array.from(source.subarray(18)));
  });

  it('inserts a minimal JFIF APP0 after SOI when the encoder wrote none', () => {
    const source = Uint8Array.from([0xff, 0xd8, 0xff, 0xdb, 0x00, 0x04, 0x55, 0x66, 0xff, 0xd9]);
    const output = embedJpegPixelDensity(source, 96);

    expect(output.byteLength).toBe(source.byteLength + 18);
    expect(Array.from(output.subarray(0, 4))).toEqual([0xff, 0xd8, 0xff, 0xe0]);
    expect((output[4]! << 8) | output[5]!).toBe(16);
    expect(decoder.decode(output.subarray(6, 10))).toBe('JFIF');
    expect(output[13]).toBe(1);
    expect((output[14]! << 8) | output[15]!).toBe(96);
    expect(Array.from(output.subarray(20))).toEqual(Array.from(source.subarray(2)));
  });

  it('rounds a fractional density to whole dots per inch and skips unusable ones', () => {
    const source = Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]);
    const rounded = embedJpegPixelDensity(source, 96.25);
    expect((rounded[14]! << 8) | rounded[15]!).toBe(96);

    expect(embedJpegPixelDensity(source, undefined)).toBe(source);
    expect(embedJpegPixelDensity(source, 0)).toBe(source);
    expect(() => embedJpegPixelDensity(Uint8Array.from([1, 2, 3, 4]), 300)).toThrow(/JPEG data is incomplete/i);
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

describe('flat export sRGB profiles', () => {
  it('writes an ICC APP2 with correct numbering and byte-exact profile payload', async () => {
    const { embedExportSrgbProfile } = await import('./metadata');
    const { srgbIccProfile } = await import('./srgbProfile');
    const jpeg = new Uint8Array([255, 216, 255, 217]);
    const tagged = await embedExportSrgbProfile(jpeg, 'jpeg');
    expect(Array.from(tagged.slice(0, 4))).toEqual([255, 216, 255, 226]);
    expect(decoder.decode(tagged.slice(6, 18))).toBe('ICC_PROFILE\0');
    expect(Array.from(tagged.slice(18, 20))).toEqual([1, 1]);
    expect(tagged.slice(20, -2)).toEqual(srgbIccProfile());
    expect(new DataView(tagged.buffer).getUint16(4)).toBe(srgbIccProfile().length + 16);
  });
  it('keeps a leading JFIF APP0 directly after SOI when it adds the ICC APP2', async () => {
    const { embedExportSrgbProfile } = await import('./metadata');
    const jfif = [255, 224, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 1, 0, 72, 0, 72, 0, 0];
    const jpeg = new Uint8Array([255, 216, ...jfif, 255, 217]);
    const tagged = await embedExportSrgbProfile(jpeg, 'jpeg');
    expect(Array.from(tagged.slice(0, 20))).toEqual([255, 216, ...jfif]);
    expect(Array.from(tagged.slice(20, 22))).toEqual([255, 226]);
    expect(await embedExportSrgbProfile(tagged, 'jpeg')).toEqual(tagged);
  });
  it('replaces existing browser ICC APP2 records instead of writing a duplicate profile', async () => {
    const { embedExportSrgbProfile } = await import('./metadata');
    const jpeg = new Uint8Array([255, 216, 255, 224, 0, 4, 7, 9, 255, 217]);
    const tagged = await embedExportSrgbProfile(jpeg, 'jpeg');
    expect(await embedExportSrgbProfile(tagged, 'jpeg')).toEqual(tagged);
    // APP2 data unrelated to an ICC profile remains byte-identical.
    const app2 = new Uint8Array([255, 226, 0, 6, 77, 80, 70, 0]);
    const multipart = new Uint8Array([...tagged.slice(0, 2), ...app2, ...tagged.slice(2)]);
    expect(await embedExportSrgbProfile(multipart, 'jpeg')).toEqual(new Uint8Array([
      ...tagged.slice(0, tagged.length - 8), ...app2, ...jpeg.slice(2),
    ]));
  });
  it('writes a PNG iCCP before pixels, with an independently verified CRC and zlib payload', async () => {
    const { embedExportSrgbProfile } = await import('./metadata');
    const { srgbIccProfile } = await import('./srgbProfile');
    const { unzlibSync } = await import('fflate');
    const chunks = pngChunks(await embedExportSrgbProfile(fakePng(), 'png'));
    expect(chunks.map(chunk => chunk.type)).toEqual(['IHDR', 'iCCP', 'IEND']);
    const iccp = chunks[1]!;
    expect(iccp.crc).toBe(independentCrc32(new Uint8Array([...encoder.encode('iCCP'), ...iccp.data])));
    expect(unzlibSync(iccp.data.subarray(6))).toEqual(srgbIccProfile());
  });

  it('replaces all WebP ICCP chunks and preserves padded image and alpha chunks', async () => {
    const { embedExportSrgbProfile } = await import('./metadata');
    const { srgbIccProfile } = await import('./srgbProfile');
    const chunks = [
      ['VP8X', Uint8Array.of(0x30, 0, 0, 0, 8, 0, 0, 5, 0, 0)],
      ['ICCP', Uint8Array.of(10, 20, 30)],
      ['ICCP', Uint8Array.of(40, 50)],
      ['ALPH', Uint8Array.of(0, 64, 255)],
      ['VP8 ', Uint8Array.of(1, 2, 3, 4)],
    ] as const;
    const source = new Uint8Array(12 + chunks.reduce((size, [, data]) => size + 8 + data.length + data.length % 2, 0));
    const inputView = new DataView(source.buffer);
    source.set(encoder.encode('RIFF'), 0);
    inputView.setUint32(4, source.length - 8, true);
    source.set(encoder.encode('WEBP'), 8);
    let offset = 12;
    for (const [type, data] of chunks) {
      source.set(encoder.encode(type), offset);
      inputView.setUint32(offset + 4, data.length, true);
      source.set(data, offset + 8);
      offset += 8 + data.length + data.length % 2;
    }

    const tagged = await embedExportSrgbProfile(source, 'webp');
    const view = new DataView(tagged.buffer);
    expect(view.getUint32(4, true)).toBe(tagged.length - 8);
    const found: Array<[string, Uint8Array]> = [];
    for (let at = 12; at < tagged.length;) {
      const length = view.getUint32(at + 4, true);
      found.push([decoder.decode(tagged.subarray(at, at + 4)), tagged.slice(at + 8, at + 8 + length)]);
      at += 8 + length + length % 2;
    }
    expect(found).toEqual([chunks[0], ['ICCP', srgbIccProfile()], chunks[3], chunks[4]]);
    expect(await embedExportSrgbProfile(tagged, 'webp')).toEqual(tagged);
  });

  it('tags simple WebP frames above the AI-example pixel limit without changing the frame', async () => {
    const { embedExportSrgbProfile } = await import('./metadata');
    const source = new Uint8Array(26);
    const view = new DataView(source.buffer);
    source.set(encoder.encode('RIFF'), 0);
    view.setUint32(4, source.length - 8, true);
    source.set(encoder.encode('WEBPVP8L'), 8);
    view.setUint32(16, 5, true);
    source[20] = 0x2f;
    view.setUint32(21, 8_000 | (7_999 << 14) | (1 << 28), true);

    const tagged = await embedExportSrgbProfile(source, 'webp');
    expect(decoder.decode(tagged.subarray(12, 16))).toBe('VP8X');
    expect(tagged[20]).toBe(0x30);
    const header = new DataView(tagged.buffer);
    expect((header.getUint32(24, true) & 0xffffff) + 1).toBe(8_001);
    expect((header.getUint32(27, true) & 0xffffff) + 1).toBe(8_000);
    expect(tagged.slice(-14)).toEqual(source.slice(12));
  });
});

describe('the AI mark', () => {
  const photo = { width: 2, height: 1, data: Uint8Array.of(200, 40, 10, 255, 10, 80, 160, 90) };
  const file = async (options: Partial<EncodeOptions>) => new Uint8Array(
    await (await encodePixelsToBlob(photo, { format: 'png', quality: 1, ...options })).arrayBuffer());
  /** The XMP packet from the place where the format keeps it. */
  const packets: Record<'jpeg' | 'png' | 'webp', (bytes: Uint8Array) => string | undefined> = {
    jpeg(bytes) {
      const identifier = 'http://ns.adobe.com/xap/1.0/\0';
      for (let at = 2; bytes[at + 1] !== 0xda; at += 2 + ((bytes[at + 2]! << 8) | bytes[at + 3]!)) {
        const segment = decoder.decode(bytes.subarray(at + 4, at + 2 + ((bytes[at + 2]! << 8) | bytes[at + 3]!)));
        if (bytes[at + 1] === 0xe1 && segment.startsWith(identifier)) return segment.slice(identifier.length);
      }
      return undefined;
    },
    png(bytes) {
      const keyword = 'XML:com.adobe.xmp\0\0\0\0\0';
      return pngChunks(bytes).filter((chunk) => chunk.type === 'iTXt').map((chunk) => decoder.decode(chunk.data))
        .find((text) => text.startsWith(keyword))?.slice(keyword.length);
    },
    webp(bytes) {
      const view = new DataView(bytes.buffer);
      let found: string | undefined;
      for (let at = 12; at < bytes.length; at += 8 + view.getUint32(at + 4, true) + view.getUint32(at + 4, true) % 2) {
        if (decoder.decode(bytes.subarray(at, at + 4)) === 'XMP ') found = decoder.decode(bytes.subarray(at + 8, at + 8 + view.getUint32(at + 4, true)));
      }
      expect((bytes[20]! & 0x04) !== 0).toBe(found !== undefined);
      return found;
    },
  };
  const sourceType = (packet = '') => packet.includes(' xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/"')
    ? /<Iptc4xmpExt:DigitalSourceType>([^<]+)<\/Iptc4xmpExt:DigitalSourceType>/.exec(packet)?.[1] ?? null : null;

  it.each(['jpeg', 'png', 'webp'] as const)('reads back from a %s, and is not there without a part made with AI', async (format) => {
    const read = async (aiMade?: 'all' | 'part') => sourceType(packets[format](await file({ format, aiMade })));
    expect(await read('part')).toBe('http://cv.iptc.org/newscodes/digitalsourcetype/compositeWithTrainedAlgorithmicMedia');
    expect(await read('all')).toBe('http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia');
    expect(await read()).toBeNull();
  });

  it('stands beside the author, stays when the author is left out, and is in TIFF and PDF but not in BMP', async () => {
    const marked = { aiMade: 'part', metadata: { author: 'Jane' } } as const;
    const text = async (options: Partial<EncodeOptions>) => decoder.decode(await file({ ...marked, ...options }));
    for (const format of ['jpeg', 'tiff', 'pdf'] as const) {
      const both = await text({ format });
      expect(both, format).toContain('Jane');
      expect(both, format).toContain('compositeWithTrainedAlgorithmicMedia');
      const alone = await text({ format, metadataPolicy: 'strip-all' });
      expect(alone, format).not.toContain('Jane');
      expect(alone, format).toContain('compositeWithTrainedAlgorithmicMedia');
    }
    expect(await text({ format: 'bmp', metadata: undefined })).not.toContain('digitalsourcetype');
  });

  it('follows the layers the picture shows, and the switch', () => {
    const layer = (id: string, options: Partial<Parameters<typeof createRasterLayer>[0]> = {}) => createRasterLayer({ id, name: id, width: 2, height: 1, ...options });
    const picture = (...layers: Layer[]) => createDocument({ name: 'Shelf', width: 2, height: 1, layers });
    const photo = layer('photo'), painted = layer('painted', { aiMade: 'part' }), made = layer('made', { aiMade: 'all' });
    expect(exportAiMark(picture(photo))).toBeUndefined();
    expect(exportAiMark(picture(photo, painted))).toBe('part');
    expect(exportAiMark(picture(photo, made))).toBe('part');
    expect(exportAiMark(picture(made))).toBe('all');
    expect(exportAiMark(picture(photo, { ...painted, visible: false }))).toBeUndefined();
    expect(exportAiMark({ ...picture(photo, painted), activeLayerId: 'photo' }, 'active-layer')).toBeUndefined();
    expect(exportAiMark({ ...picture(photo, made), activeLayerId: 'made' }, 'active-layer')).toBe('all');
    chooseAiMark(false);
    try { expect(exportAiMark(picture(photo, painted))).toBeUndefined(); } finally { chooseAiMark(true); }
  });

  it('reads back the AI mark from PNG, JPEG, WebP, TIFF, PDF, PSD, OpenRaster, and SVG, and keeps it on reopen', async () => {
    for (const format of ['png', 'jpeg', 'webp', 'tiff', 'pdf'] as const) {
      expect(readFileAiMark(await file({ format, aiMade: 'part' })), `${format}:part`).toBe('part');
      expect(readFileAiMark(await file({ format, aiMade: 'all' })), `${format}:all`).toBe('all');
      expect(readFileAiMark(await file({ format })), `${format}:none`).toBeUndefined();
    }
    const { createOpenRasterArchive, createFlattenedOpenRasterArchive, parseOpenRasterArchive } = await import('@/lib/project/openRaster');
    const { createSvgExport } = await import('@/lib/project/svgExport');
    const { createPhotoshopDocument } = await import('@/lib/project/photoshop');
    const { loadPhotoshop } = await import('@/lib/project/photoshopLoader');
    const photoLayer = createRasterLayer({ id: 'photo', name: 'Photo', width: 2, height: 1 });
    const aiLayer = createRasterLayer({ id: 'ai', name: 'AI', width: 2, height: 1, aiMade: 'part' });
    const doc = createDocument({ name: 'Shelf', width: 2, height: 1, layers: [photoLayer, aiLayer], activeLayerId: 'ai' });

    const ora = await createOpenRasterArchive({ document: doc, readLayerPixels: () => photo, readMergedPixels: () => photo });
    const reopenedOra = parseOpenRasterArchive(ora.archive);
    expect(exportAiMark(reopenedOra.document)).toBe('part');
    expect(readFileAiMark(reopenedOra.files['mergedimage.png']!)).toBe('part');

    const flatOra = await createFlattenedOpenRasterArchive({ document: doc, mergedPixels: photo });
    const reopenedFlatOra = parseOpenRasterArchive(flatOra.archive);
    expect(exportAiMark(reopenedFlatOra.document)).toBe('part');

    const svg = await createSvgExport({ document: doc, drawPixels: () => photo });
    expect(readFileAiMark(new Uint8Array(await svg.blob.arrayBuffer()))).toBe('part');

    const { initializeCanvas } = await import('ag-psd');
    initializeCanvas(
      () => { throw new Error('Unexpected canvas request'); },
      (width, height) => ({ colorSpace: 'srgb', data: new Uint8ClampedArray(width * height * 4), height, width } as ImageData),
    );
    const psd = createPhotoshopDocument({ document: doc, readLayerPixels: () => photo, readMergedPixels: () => photo });
    expect(readFileAiMark(psd.data)).toBe('part');
    const reopenedPsd = (await loadPhotoshop()).parsePhotoshopBuffer(psd.data);
    expect(exportAiMark(reopenedPsd.document)).toBe('part');

    // Off stays off across OpenRaster and SVG.
    chooseAiMark(false);
    try {
      const oraOff = await createOpenRasterArchive({ document: doc, readLayerPixels: () => photo, readMergedPixels: () => photo });
      expect(readFileAiMark(parseOpenRasterArchive(oraOff.archive).files['mergedimage.png']!)).toBeUndefined();
      const svgOff = await createSvgExport({ document: doc, drawPixels: () => photo });
      expect(readFileAiMark(new Uint8Array(await svgOff.blob.arrayBuffer()))).toBeUndefined();
    } finally {
      chooseAiMark(true);
    }
    const rawPng = await file({ format: 'png' });
    expect(readFileAiMark(embedPngExportMetadata(rawPng, fileMetadata(undefined, 'all')))).toBe('all');

    // Bounded blob reader finds marks past 512 KB (e.g. large JPEG EXIF/ICC padding before APP1 XMP, or head-XMP PDF).
    const markedJpeg = await file({ format: 'jpeg', aiMade: 'part' });
    const appPadding = new Uint8Array(64_000);
    appPadding[0] = 0xff; appPadding[1] = 0xe2;
    const appLen = appPadding.byteLength - 2;
    appPadding[2] = (appLen >> 8) & 0xff; appPadding[3] = appLen & 0xff;
    const paddedJpegParts: BlobPart[] = [markedJpeg.subarray(0, 2)];
    for (let i = 0; i < 9; i += 1) paddedJpegParts.push(appPadding);
    paddedJpegParts.push(markedJpeg.subarray(2));
    expect(await readBlobAiMark(new Blob(paddedJpegParts, { type: 'image/jpeg' }))).toBe('part');

    const headPdf = new Blob([
      `%PDF-1.7\n${exportMetadataXmp({ aiMade: 'all' })}\n`,
      new Uint8Array(600_000),
      '%%EOF\n',
    ], { type: 'application/pdf' });
    expect(await readBlobAiMark(headPdf)).toBe('all');
    expect(readFileAiMark(new Uint8Array(await headPdf.arrayBuffer()))).toBe('all');

    // Hidden AI layer in OpenRaster leaves both mergedimage.png and every data/*.png unmarked.
    const hiddenAiDoc = createDocument({
      name: 'HiddenAI',
      width: 2,
      height: 1,
      layers: [photoLayer, { ...aiLayer, visible: false }],
      activeLayerId: 'photo',
    });
    const hiddenOra = await createOpenRasterArchive({ document: hiddenAiDoc, readLayerPixels: () => photo, readMergedPixels: () => photo });
    const parsedHiddenOra = parseOpenRasterArchive(hiddenOra.archive);
    expect(readFileAiMark(parsedHiddenOra.files['mergedimage.png']!)).toBeUndefined();
    for (const [entryName, entryBytes] of Object.entries(parsedHiddenOra.files)) {
      if (entryName.startsWith('data/')) expect(readFileAiMark(entryBytes), entryName).toBeUndefined();
    }

    // Streamed ZIP mark reads for `.ora` and our own files, new ending or old, respect layer visibility without full decompression.
    const { readProjectFileAiMark } = await import('@/lib/library/projectFileAiMark');
    const { createGimpshopArchive } = await import('@/lib/project/gimpshop');
    const visibleGimpshop = await createGimpshopArchive({
      document: doc,
      viewport: { zoom: 1, panX: 0, panY: 0 },
      readLayerPixels: () => photo,
      readMaskPixels: () => null,
    });
    const hiddenGimpshop = await createGimpshopArchive({
      document: hiddenAiDoc,
      viewport: { zoom: 1, panX: 0, panY: 0 },
      readLayerPixels: () => photo,
      readMaskPixels: () => null,
    });
    expect(await readProjectFileAiMark(new File([ora.archive as BlobPart], 'shelf.ora'))).toBe('part');
    expect(await readProjectFileAiMark(new File([hiddenOra.archive as BlobPart], 'hidden.ora'))).toBeUndefined();
    for (const name of ['shelf.gates', 'shelf.gimpshop']) {
      expect(await readProjectFileAiMark(new File([visibleGimpshop as BlobPart], name)), name).toBe('part');
    }
    expect(await readProjectFileAiMark(new File([hiddenGimpshop as BlobPart], 'hidden.gimpshop'))).toBeUndefined();

    // PNG chunk scanner handles >256 IDAT chunks before trailing XMP and >256 KB pre-IDAT ancillary chunks in Blobs.
    const buildPngChunk = (type: string, data: Uint8Array): Uint8Array => {
      const out = new Uint8Array(12 + data.byteLength);
      new DataView(out.buffer).setUint32(0, data.byteLength, false);
      out.set(encoder.encode(type), 4);
      out.set(data, 8);
      new DataView(out.buffer).setUint32(8 + data.byteLength, independentCrc32(out.subarray(4, 8 + data.byteLength)), false);
      return out;
    };
    const markedSmallPng = embedPngExportMetadata(fakePng(), fileMetadata(undefined, 'part'));
    const xmpChunk = markedSmallPng.subarray(33, markedSmallPng.byteLength - 12);
    const dummyIdat = buildPngChunk('IDAT', new Uint8Array(4));
    const manyIdatsParts: Uint8Array[] = [fakePng().subarray(0, 33)];
    for (let i = 0; i < 300; i += 1) manyIdatsParts.push(dummyIdat);
    manyIdatsParts.push(xmpChunk, fakePng().subarray(fakePng().byteLength - 12));
    const manyIdatsPng = new Uint8Array(manyIdatsParts.reduce((sum, p) => sum + p.byteLength, 0));
    let pos = 0;
    for (const part of manyIdatsParts) { manyIdatsPng.set(part, pos); pos += part.byteLength; }
    expect(readFileAiMark(manyIdatsPng)).toBe('part');

    const markedAllPng = embedPngExportMetadata(fakePng(), fileMetadata(undefined, 'all'));
    const xmpAllChunk = markedAllPng.subarray(33, markedAllPng.byteLength - 12);
    const hugeIccp = buildPngChunk('iCCP', new Uint8Array(300_000));
    const bigIdat = buildPngChunk('IDAT', new Uint8Array(300_000));
    const hugeIccpBlob = new Blob([
      fakePng().subarray(0, 33) as BlobPart,
      hugeIccp as BlobPart,
      xmpAllChunk as BlobPart,
      bigIdat as BlobPart,
      fakePng().subarray(fakePng().byteLength - 12) as BlobPart,
    ], { type: 'image/png' });
    expect(await readBlobAiMark(hugeIccpBlob)).toBe('all');
  });
});
