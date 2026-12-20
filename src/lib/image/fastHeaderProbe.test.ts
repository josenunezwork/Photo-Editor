import { describe, expect, it, vi } from 'vitest';
import { uint8ArrayToArrayBuffer } from '@/lib/export/encode';
import {
  parseImageDisplayDimensionsFromPrefix,
  parseImageMetadataDimensionsFromPrefix,
  probeImageDimensionsFast,
  probeImageMetadataDimensionsFast,
} from './fastHeaderProbe';

function buildExifTiffOrientation(orientation: number, littleEndian: boolean): Uint8Array {
  const bytes = new Uint8Array(26);
  const view = new DataView(bytes.buffer);
  bytes[0] = littleEndian ? 0x49 : 0x4d;
  bytes[1] = littleEndian ? 0x49 : 0x4d;
  view.setUint16(2, 42, littleEndian);
  view.setUint32(4, 8, littleEndian);
  view.setUint16(8, 1, littleEndian);
  view.setUint16(10, 0x0112, littleEndian);
  view.setUint16(12, 3, littleEndian);
  view.setUint32(14, 1, littleEndian);
  view.setUint16(18, orientation, littleEndian);
  view.setUint32(22, 0, littleEndian);
  return bytes;
}

function buildJpegWithExif(width: number, height: number, orientation: number | null, littleEndian = true): Uint8Array {
  const segments: Uint8Array[] = [new Uint8Array([0xff, 0xd8])];
  if (orientation !== null) {
    const tiff = buildExifTiffOrientation(orientation, littleEndian);
    const app1Length = 2 + 6 + tiff.byteLength;
    const app1 = new Uint8Array(2 + app1Length);
    const view = new DataView(app1.buffer);
    app1[0] = 0xff;
    app1[1] = 0xe1;
    view.setUint16(2, app1Length, false);
    app1.set([0x45, 0x78, 0x69, 0x66, 0x00, 0x00], 4);
    app1.set(tiff, 10);
    segments.push(app1);
  }
  const sof = new Uint8Array(11);
  const sofView = new DataView(sof.buffer);
  sof[0] = 0xff;
  sof[1] = 0xc0;
  sofView.setUint16(2, 9, false);
  sof[4] = 8;
  sofView.setUint16(5, height, false);
  sofView.setUint16(7, width, false);
  sof[9] = 3;
  segments.push(sof, new Uint8Array([0xff, 0xda]));

  const total = segments.reduce((sum, part) => sum + part.byteLength, 0);
  const result = new Uint8Array(total);
  let offset = 0;
  for (const part of segments) {
    result.set(part, offset);
    offset += part.byteLength;
  }
  return result;
}

function buildPngHeader(width: number, height: number, orientation: number | null = null): Uint8Array {
  const chunks: Uint8Array[] = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])];
  const ihdr = new Uint8Array(25);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, 13, false);
  ihdr.set([0x49, 0x48, 0x44, 0x52], 4);
  ihdrView.setUint32(8, width, false);
  ihdrView.setUint32(12, height, false);
  ihdr[16] = 8;
  ihdr[17] = 6;
  chunks.push(ihdr);

  if (orientation !== null) {
    const tiff = buildExifTiffOrientation(orientation, false);
    const exif = new Uint8Array(12 + tiff.byteLength);
    const exifView = new DataView(exif.buffer);
    exifView.setUint32(0, tiff.byteLength, false);
    exif.set([0x65, 0x58, 0x49, 0x66], 4);
    exif.set(tiff, 8);
    chunks.push(exif);
  }

  const idat = new Uint8Array(12);
  idat.set([0x49, 0x44, 0x41, 0x54], 4);
  chunks.push(idat);

  const total = chunks.reduce((sum, part) => sum + part.byteLength, 0);
  const result = new Uint8Array(total);
  let offset = 0;
  for (const part of chunks) {
    result.set(part, offset);
    offset += part.byteLength;
  }
  return result;
}

function buildWebp(orientation: number | null, lossless: boolean, framePadding = 0): Uint8Array<ArrayBuffer> {
  const width = 400;
  const height = 300;
  const frameHeader = new Uint8Array(lossless ? 5 : 10);
  const view = new DataView(frameHeader.buffer);
  if (lossless) {
    frameHeader[0] = 0x2f;
    view.setUint32(1, (width - 1) | ((height - 1) << 14), true);
  } else {
    frameHeader.set([0x9d, 0x01, 0x2a], 3);
    view.setUint16(6, width, true);
    view.setUint16(8, height, true);
  }
  const canvas = Uint8Array.of(0x08, 0, 0, 0, (width - 1) & 0xff, (width - 1) >> 8, 0,
    (height - 1) & 0xff, (height - 1) >> 8, 0);
  const frame = new Uint8Array(frameHeader.length + framePadding);
  frame.set(frameHeader);
  const imageChunk = [lossless ? 'VP8L' : 'VP8 ', frame] as const;
  const chunks = orientation === null ? [imageChunk] : [
    ['VP8X', canvas] as const,
    imageChunk,
    ['EXIF', buildExifTiffOrientation(orientation, true)] as const,
  ];
  const size = 12 + chunks.reduce((total, [, payload]) => total + 8 + payload.length + (payload.length % 2), 0);
  const bytes = new Uint8Array(size);
  const riff = new DataView(bytes.buffer);
  bytes.set([0x52, 0x49, 0x46, 0x46], 0);
  riff.setUint32(4, size - 8, true);
  bytes.set([0x57, 0x45, 0x42, 0x50], 8);
  let offset = 12;
  for (const [type, payload] of chunks) {
    bytes.set(Array.from(type, character => character.charCodeAt(0)), offset);
    riff.setUint32(offset + 4, payload.length, true);
    bytes.set(payload, offset + 8);
    offset += 8 + payload.length + (payload.length % 2);
  }
  return bytes;
}

describe('fastHeaderProbe', () => {
  describe.each([false, true])('WebP (lossless: %s)', lossless => {
    it.each([5, 6, 7, 8])('defers EXIF orientation %i to the browser decoder', orientation => {
      const header = buildWebp(orientation, lossless);
      expect(parseImageDisplayDimensionsFromPrefix(header)).toBeNull();
      expect(parseImageMetadataDimensionsFromPrefix(header)).toEqual({ width: 300, height: 400 });
    });

    it.each([null, 1, 2, 3, 4])('reports the canvas size for EXIF orientation %s', orientation => {
      expect(parseImageDisplayDimensionsFromPrefix(buildWebp(orientation, lossless))).toEqual({ width: 400, height: 300 });
    });
  });

  it('separates display and dimension-limit probes for a tagged WebP Blob', async () => {
    const blob = new Blob([buildWebp(6, false)], { type: 'image/webp' });
    expect(await probeImageDimensionsFast(blob)).toBeNull();
    expect(await probeImageMetadataDimensionsFast(blob)).toEqual({ width: 300, height: 400 });
  });

  it('does not infer display dimensions when WebP EXIF lies past the bounded prefix', async () => {
    const blob = new Blob([buildWebp(6, true, 512 * 1024)], { type: 'image/webp' });
    expect(await probeImageDimensionsFast(blob)).toBeNull();
    expect(await probeImageMetadataDimensionsFast(blob)).toBeNull();
  });

  it('parses JPEG display dimensions and swaps axes for EXIF orientations 5..8', async () => {
    const unrotated = buildJpegWithExif(8000, 6000, 1);
    expect(parseImageDisplayDimensionsFromPrefix(unrotated)).toEqual({ width: 8000, height: 6000 });

    const rotatedCw = buildJpegWithExif(4080, 3060, 6, true);
    expect(await probeImageDimensionsFast(new Blob([uint8ArrayToArrayBuffer(rotatedCw)], { type: 'image/jpeg' }))).toEqual({
      width: 3060,
      height: 4080,
    });

    const rotatedBigEndian = buildJpegWithExif(4080, 3060, 8, false);
    expect(parseImageDisplayDimensionsFromPrefix(rotatedBigEndian)).toEqual({ width: 3060, height: 4080 });
  });

  it('parses PNG IHDR and eXIf orientation before IDAT', () => {
    expect(parseImageDisplayDimensionsFromPrefix(buildPngHeader(1920, 1080))).toEqual({ width: 1920, height: 1080 });
    expect(parseImageDisplayDimensionsFromPrefix(buildPngHeader(1920, 1080, 6))).toEqual({ width: 1080, height: 1920 });
  });

  it('returns null on truncated or unrecognized payloads so callers fall back to DOM decode', async () => {
    expect(await probeImageDimensionsFast(new Blob(['x'], { type: 'image/png' }))).toBeNull();
    expect(parseImageDisplayDimensionsFromPrefix(new Uint8Array([0xff, 0xd8, 0xff, 0xda]))).toBeNull();
  });

  describe('Classic TIFF and BigTIFF', () => {
    function buildClassicTiff(options: {
      width: number;
      height: number;
      orientation?: number;
      littleEndian: boolean;
      widthType?: 3 | 4;
      trailingPaddingBytes?: number;
    }): Uint8Array<ArrayBuffer> {
      const { width, height, orientation, littleEndian, widthType = 4, trailingPaddingBytes = 0 } = options;
      const entries: Array<{ tag: number; type: number; value: number }> = [
        { tag: 0x0100, type: widthType, value: width },
        { tag: 0x0101, type: widthType, value: height },
      ];
      if (orientation !== undefined) entries.push({ tag: 0x0112, type: 3, value: orientation });
      const ifdOffset = 8 + trailingPaddingBytes;
      const total = ifdOffset + 2 + entries.length * 12 + 4;
      const bytes = new Uint8Array(total);
      const view = new DataView(bytes.buffer);
      bytes[0] = littleEndian ? 0x49 : 0x4d;
      bytes[1] = littleEndian ? 0x49 : 0x4d;
      view.setUint16(2, 42, littleEndian);
      view.setUint32(4, ifdOffset, littleEndian);
      view.setUint16(ifdOffset, entries.length, littleEndian);
      entries.forEach((entry, index) => {
        const at = ifdOffset + 2 + index * 12;
        view.setUint16(at, entry.tag, littleEndian);
        view.setUint16(at + 2, entry.type, littleEndian);
        view.setUint32(at + 4, 1, littleEndian);
        if (entry.type === 3) view.setUint16(at + 8, entry.value, littleEndian);
        else view.setUint32(at + 8, entry.value, littleEndian);
      });
      return bytes;
    }

    function buildBigTiff(options: {
      width: number;
      height: number;
      orientation?: number;
      littleEndian: boolean;
      dimensionType?: 3 | 4 | 16;
      trailingPaddingBytes?: number;
    }): Uint8Array<ArrayBuffer> {
      const { width, height, orientation, littleEndian, dimensionType = 16, trailingPaddingBytes = 0 } = options;
      const entries: Array<{ tag: number; type: number; value: number }> = [
        { tag: 0x0100, type: dimensionType, value: width },
        { tag: 0x0101, type: dimensionType, value: height },
      ];
      if (orientation !== undefined) entries.push({ tag: 0x0112, type: 3, value: orientation });
      const ifdOffset = 16 + trailingPaddingBytes;
      const total = ifdOffset + 8 + entries.length * 20 + 8;
      const bytes = new Uint8Array(total);
      const view = new DataView(bytes.buffer);
      bytes[0] = littleEndian ? 0x49 : 0x4d;
      bytes[1] = littleEndian ? 0x49 : 0x4d;
      view.setUint16(2, 43, littleEndian);
      view.setUint16(4, 8, littleEndian);
      view.setUint16(6, 0, littleEndian);
      view.setBigUint64(8, BigInt(ifdOffset), littleEndian);
      view.setBigUint64(ifdOffset, BigInt(entries.length), littleEndian);
      entries.forEach((entry, index) => {
        const at = ifdOffset + 8 + index * 20;
        view.setUint16(at, entry.tag, littleEndian);
        view.setUint16(at + 2, entry.type, littleEndian);
        view.setBigUint64(at + 4, 1n, littleEndian);
        if (entry.type === 3) view.setUint16(at + 12, entry.value, littleEndian);
        else if (entry.type === 4) view.setUint32(at + 12, entry.value, littleEndian);
        else view.setBigUint64(at + 12, BigInt(entry.value), littleEndian);
      });
      return bytes;
    }

    it.each([true, false])('parses Classic TIFF (littleEndian: %s) including SHORT/LONG tags and rotated EXIF orientations 5..8', littleEndian => {
      expect(parseImageDisplayDimensionsFromPrefix(buildClassicTiff({ width: 6000, height: 4000, littleEndian, widthType: 3 }))).toEqual({
        width: 6000,
        height: 4000,
      });
      for (const orientation of [5, 6, 7, 8]) {
        expect(parseImageDisplayDimensionsFromPrefix(buildClassicTiff({ width: 6000, height: 4000, orientation, littleEndian, widthType: 4 }))).toEqual({
          width: 4000,
          height: 6000,
        });
      }
      expect(parseImageDisplayDimensionsFromPrefix(buildClassicTiff({ width: 6000, height: 4000, orientation: 3, littleEndian }))).toEqual({
        width: 6000,
        height: 4000,
      });
    });

    it('reads a trailing Classic TIFF IFD at EOF past 512 KiB via bounded slices without reading the full file', async () => {
      const bytes = buildClassicTiff({
        width: 6000,
        height: 4000,
        orientation: 6,
        littleEndian: true,
        trailingPaddingBytes: 600 * 1024,
      });
      // Prefix-only sync call returns null when the IFD lies past the prefix.
      expect(parseImageDisplayDimensionsFromPrefix(bytes.subarray(0, 64 * 1024), bytes.byteLength)).toBeNull();

      const blob = new Blob([bytes], { type: 'image/tiff' });
      const arrayBufferSpy = vi.spyOn(blob, 'arrayBuffer');
      let slicedBytes = 0;
      const originalSlice = blob.slice.bind(blob);
      vi.spyOn(blob, 'slice').mockImplementation((start?: number, end?: number, contentType?: string) => {
        const sub = originalSlice(start, end, contentType);
        slicedBytes += sub.size;
        return sub;
      });

      expect(await probeImageDimensionsFast(blob)).toEqual({ width: 4000, height: 6000 });
      expect(arrayBufferSpy).not.toHaveBeenCalled();
      expect(slicedBytes).toBeLessThanOrEqual(512 * 1024);
      expect(await probeImageMetadataDimensionsFast(blob)).toEqual({ width: 4000, height: 6000 });
    });

    it.each([true, false])('parses BigTIFF (littleEndian: %s) with LONG8 tags, EXIF rotation, and trailing IFD at EOF', async littleEndian => {
      const inline = buildBigTiff({ width: 8000, height: 6000, orientation: 8, littleEndian, dimensionType: 16 });
      expect(parseImageDisplayDimensionsFromPrefix(inline)).toEqual({ width: 6000, height: 8000 });

      const trailing = buildBigTiff({
        width: 8000,
        height: 6000,
        orientation: 6,
        littleEndian,
        dimensionType: 4,
        trailingPaddingBytes: 600 * 1024,
      });
      const blob = new Blob([trailing], { type: 'image/tiff' });
      const arrayBufferSpy = vi.spyOn(blob, 'arrayBuffer');
      expect(await probeImageDimensionsFast(blob)).toEqual({ width: 6000, height: 8000 });
      expect(arrayBufferSpy).not.toHaveBeenCalled();
    });

    it('returns null on malformed Classic TIFF and BigTIFF headers so callers fall back safely', async () => {
      const badBigTiffOffsetSize = buildBigTiff({ width: 100, height: 100, littleEndian: true });
      new DataView(badBigTiffOffsetSize.buffer).setUint16(4, 4, true);
      expect(parseImageDisplayDimensionsFromPrefix(badBigTiffOffsetSize)).toBeNull();

      const zeroEntries = buildClassicTiff({ width: 100, height: 100, littleEndian: true });
      new DataView(zeroEntries.buffer).setUint16(8, 0, true);
      expect(parseImageDisplayDimensionsFromPrefix(zeroEntries)).toBeNull();

      const truncatedIfd = buildClassicTiff({ width: 100, height: 100, littleEndian: false }).subarray(0, 14);
      expect(parseImageDisplayDimensionsFromPrefix(truncatedIfd)).toBeNull();
    });
  });
});
