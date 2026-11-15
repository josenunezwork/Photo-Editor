import { describe, expect, it } from 'vitest';
import { uint8ArrayToArrayBuffer } from '@/lib/export/encode';
import { parseImageDisplayDimensionsFromPrefix, probeImageDimensionsFast } from './fastHeaderProbe';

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

describe('fastHeaderProbe', () => {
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
});
