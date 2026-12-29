import { describe, expect, it } from 'vitest';

import { encodeBmp } from '@/lib/export/bmp';
import type { PixelBuffer } from '@/lib/export/exportFormats';
import { embedJpegPixelDensity, embedPngPixelDensity } from '@/lib/export/metadata';
import { encodeTiff } from '@/lib/export/tiff';

import { extractImageDensityFromBytes } from './density';

function makePixels(width: number, height: number): PixelBuffer {
  return { width, height, data: new Uint8Array(width * height * 4).fill(0x80) };
}

/** A structurally valid 1x1 PNG: signature, IHDR, IEND. No image data needed. */
function minimalPng(): Uint8Array {
  return Uint8Array.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
    0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89,
    0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44,
    0xae, 0x42, 0x60, 0x82,
  ]);
}

function minimalJpeg(): Uint8Array {
  return Uint8Array.from([0xff, 0xd8, 0xff, 0xdb, 0x00, 0x04, 0x55, 0x66, 0xff, 0xd9]);
}

/** A JPEG carrying density only in an EXIF APP1 IFD0, the way cameras do. */
function jpegWithExifResolution(numerator: number, denominator: number, unit: number): Uint8Array {
  const tiff = new Uint8Array(46);
  const tiffView = new DataView(tiff.buffer);
  tiff[0] = 0x49;
  tiff[1] = 0x49;
  tiffView.setUint16(2, 42, true);
  tiffView.setUint32(4, 8, true);
  tiffView.setUint16(8, 2, true);
  // XResolution: RATIONAL, one value, stored after the IFD.
  tiffView.setUint16(10, 282, true);
  tiffView.setUint16(12, 5, true);
  tiffView.setUint32(14, 1, true);
  tiffView.setUint32(18, 38, true);
  // ResolutionUnit: SHORT, one value, inline.
  tiffView.setUint16(22, 296, true);
  tiffView.setUint16(24, 3, true);
  tiffView.setUint32(26, 1, true);
  tiffView.setUint16(30, unit, true);
  tiffView.setUint32(34, 0, true);
  tiffView.setUint32(38, numerator, true);
  tiffView.setUint32(42, denominator, true);

  const payload = new Uint8Array(6 + tiff.byteLength);
  payload.set([0x45, 0x78, 0x69, 0x66, 0x00, 0x00], 0);
  payload.set(tiff, 6);

  const bytes = new Uint8Array(2 + 4 + payload.byteLength + 2);
  const view = new DataView(bytes.buffer);
  bytes.set([0xff, 0xd8, 0xff, 0xe1], 0);
  view.setUint16(4, payload.byteLength + 2, false);
  bytes.set(payload, 6);
  bytes.set([0xff, 0xd9], bytes.byteLength - 2);
  return bytes;
}

describe('extractImageDensityFromBytes', () => {
  it('round-trips the density our own writers stamp', () => {
    const pixels = makePixels(4, 3);

    expect(extractImageDensityFromBytes(encodeBmp(pixels, { resolution: 300 }))).toBe(300);
    expect(extractImageDensityFromBytes(encodeBmp(pixels, { resolution: 96 }))).toBe(96);
    expect(extractImageDensityFromBytes(encodeBmp(pixels))).toBe(72);

    expect(extractImageDensityFromBytes(encodeTiff(pixels, { resolution: 300 }))).toBe(300);
    expect(extractImageDensityFromBytes(encodeTiff(pixels, { resolution: 96.25 }))).toBe(96.25);
    expect(extractImageDensityFromBytes(encodeTiff(pixels))).toBe(72);

    expect(extractImageDensityFromBytes(embedPngPixelDensity(minimalPng(), 600))).toBe(600);
    expect(extractImageDensityFromBytes(embedPngPixelDensity(minimalPng(), 72))).toBe(72);

    expect(extractImageDensityFromBytes(embedJpegPixelDensity(minimalJpeg(), 300))).toBe(300);
  });

  it('reads a JFIF density in centimetre units', () => {
    const source = Uint8Array.from([
      0xff, 0xd8,
      0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x02, 0x00, 0x76, 0x00, 0x76, 0x00, 0x00,
      0xff, 0xd9,
    ]);
    // 118 dots per centimetre is roughly 300 dpi.
    expect(extractImageDensityFromBytes(source)).toBeCloseTo(299.72, 2);
  });

  it('falls back to the EXIF IFD when a JPEG has no usable JFIF density', () => {
    // Unit 2 is inch, so 300/1 is 300 dpi.
    expect(extractImageDensityFromBytes(jpegWithExifResolution(300, 1, 2))).toBe(300);
    // Unit 3 is centimetre.
    expect(extractImageDensityFromBytes(jpegWithExifResolution(118, 1, 3))).toBeCloseTo(299.72, 2);
    // A RATIONAL denominator carries fractional densities exactly.
    expect(extractImageDensityFromBytes(jpegWithExifResolution(962_500, 10_000, 2))).toBe(96.25);
    // Unit 1 means "aspect ratio only" — there is no physical density to report.
    expect(extractImageDensityFromBytes(jpegWithExifResolution(300, 1, 1))).toBeNull();
    // A zero denominator is malformed, not a density.
    expect(extractImageDensityFromBytes(jpegWithExifResolution(300, 0, 2))).toBeNull();
  });

  it('reads past fill bytes before a segment', () => {
    const plain = jpegWithExifResolution(300, 1, 2);
    const filled = Uint8Array.from([...plain.subarray(0, 2), 0xff, 0xff, 0xff, ...plain.subarray(2)]);
    expect(extractImageDensityFromBytes(filled)).toBe(300);
  });

  it('prefers a declared JFIF density over the EXIF fallback', () => {
    const exif = jpegWithExifResolution(300, 1, 2);
    const app0 = Uint8Array.from([
      0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x01, 0x00, 0x96, 0x00, 0x96, 0x00, 0x00,
    ]);
    const combined = new Uint8Array(exif.byteLength + app0.byteLength);
    combined.set(exif.subarray(0, 2), 0);
    combined.set(app0, 2);
    combined.set(exif.subarray(2), 2 + app0.byteLength);

    expect(extractImageDensityFromBytes(combined)).toBe(150);
  });

  it('reports null rather than guessing when nothing usable is declared', () => {
    expect(extractImageDensityFromBytes(minimalPng())).toBeNull();
    expect(extractImageDensityFromBytes(minimalJpeg())).toBeNull();
    expect(extractImageDensityFromBytes(new Uint8Array())).toBeNull();
    expect(extractImageDensityFromBytes(Uint8Array.from([0x00, 0x01, 0x02, 0x03]))).toBeNull();

    // A JFIF segment that declares "aspect ratio only" is not a density.
    const aspectOnly = Uint8Array.from([
      0xff, 0xd8,
      0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
      0xff, 0xd9,
    ]);
    expect(extractImageDensityFromBytes(aspectOnly)).toBeNull();
  });

  it('survives truncated and self-referential headers without throwing', () => {
    const truncatedPng = embedPngPixelDensity(minimalPng(), 300).subarray(0, 36);
    expect(extractImageDensityFromBytes(truncatedPng)).toBeNull();

    // A pHYs chunk whose declared length runs past the end of the file.
    const overlong = embedPngPixelDensity(minimalPng(), 300);
    new DataView(overlong.buffer, overlong.byteOffset, overlong.byteLength).setUint32(33, 0xffff_ffff, false);
    expect(extractImageDensityFromBytes(overlong)).toBeNull();

    // A TIFF whose IFD offset points outside the file.
    const badTiff = encodeTiff(makePixels(2, 2), { resolution: 300 });
    new DataView(badTiff.buffer, badTiff.byteOffset, badTiff.byteLength).setUint32(4, 0xffff_fff0, true);
    expect(extractImageDensityFromBytes(badTiff)).toBeNull();

    const truncatedBmp = encodeBmp(makePixels(2, 2), { resolution: 300 }).subarray(0, 20);
    expect(extractImageDensityFromBytes(truncatedBmp)).toBeNull();
  });
});
