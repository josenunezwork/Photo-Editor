import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import jpeg from 'jpeg-js';
import { applyOrientation, decodeSource } from './decode';

// These tests compare byte for byte with jpeg-js, so they pin decodeSource to its jpeg-js backend (the libjpeg-turbo
// default's raster ownership is checked in jpegTurboDecode.test.ts).
const previousDecoder = process.env.GIMPSHOP_JPEG_DECODER;
process.env.GIMPSHOP_JPEG_DECODER = 'js';
afterAll(() => { if (previousDecoder === undefined) delete process.env.GIMPSHOP_JPEG_DECODER; else process.env.GIMPSHOP_JPEG_DECODER = previousDecoder; });

// decodeSource decodes JPEGs through the vendored decoder; record what it returns so the release test can see the raster.
const decoded = vi.hoisted(() => ({ seen: [] as Uint8Array[] }));
vi.mock('./jpegDecodeRgba', async importOriginal => {
  const real = await importOriginal<typeof import('./jpegDecodeRgba')>();
  return { ...real, decodeJpegRgba: (...args: Parameters<typeof real.decodeJpegRgba>) => { const out = real.decodeJpegRgba(...args); decoded.seen.push(out.data); return out; } };
});

/** Big-endian EXIF APP1 segment carrying only the orientation tag. */
function exifSegment(orientation: number): Buffer {
  const tiff = Buffer.alloc(26);
  tiff.write('MM', 0, 2, 'ascii');
  tiff.writeUInt16BE(42, 2); tiff.writeUInt32BE(8, 4);
  tiff.writeUInt16BE(1, 8); tiff.writeUInt16BE(0x0112, 10); tiff.writeUInt16BE(3, 12);
  tiff.writeUInt32BE(1, 14); tiff.writeUInt16BE(orientation, 18);
  const payload = Buffer.concat([Buffer.from('Exif\0\0'), tiff]);
  const head = Buffer.from([0xff, 0xe1, 0, 0]);
  head.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([head, payload]);
}

function syntheticJpeg(width: number, height: number, orientation: number): Uint8Array {
  const data = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = (i * 7) & 255; data[i * 4 + 1] = (i * 13 + 5) & 255; data[i * 4 + 2] = (i * 29 + 11) & 255; data[i * 4 + 3] = 255;
  }
  const encoded = jpeg.encode({ data, width, height }, 90).data;
  return new Uint8Array(Buffer.concat([encoded.subarray(0, 2), exifSegment(orientation), encoded.subarray(2)]));
}

/** Private copy of the pre-change orientation mapping, so the shipped one is checked against an independent one. */
function referenceOrient(rgba: Uint8Array, width: number, height: number, orientation: number) {
  const swap = orientation >= 5;
  const outW = swap ? height : width; const outH = swap ? width : height;
  const out = new Uint8Array(outW * outH * 4);
  for (let y = 0; y < outH; y++) for (let x = 0; x < outW; x++) {
    let sx = x; let sy = y;
    if (orientation === 2) sx = width - 1 - x;
    else if (orientation === 3) { sx = width - 1 - x; sy = height - 1 - y; }
    else if (orientation === 4) sy = height - 1 - y;
    else if (orientation === 5) { sx = y; sy = x; }
    else if (orientation === 6) { sx = y; sy = height - 1 - x; }
    else if (orientation === 7) { sx = width - 1 - y; sy = height - 1 - x; }
    else if (orientation === 8) { sx = width - 1 - y; sy = x; }
    const f = (sy * width + sx) * 4; const t = (y * outW + x) * 4;
    out.set(rgba.subarray(f, f + 4), t);
  }
  return { rgba: orientation <= 1 ? rgba : out, width: outW, height: outH };
}

const SIZES: ReadonlyArray<readonly [number, number]> = [[17, 11], [64, 48], [33, 65]];

afterEach(() => vi.restoreAllMocks());

describe('decodeSource releases the pre-orientation raster', () => {
  for (const [w, h] of SIZES) {
    for (let orientation = 1; orientation <= 8; orientation++) {
      it(`orientation ${orientation} at ${w}x${h} equals the reference path byte for byte`, () => {
        const bytes = syntheticJpeg(w, h, orientation);
        const raw = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true });
        const expected = referenceOrient(raw.data, raw.width, raw.height, orientation);
        const result = decodeSource(bytes);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.source.width).toBe(expected.width);
        expect(result.source.height).toBe(expected.height);
        expect(Buffer.from(result.source.rgba).equals(Buffer.from(expected.rgba))).toBe(true);
        expect(result.source.rgba.byteLength).toBe(expected.width * expected.height * 4);
      });
    }
  }

  it('detaches the pre-orientation buffer only when orientation made a copy', () => {
    const seen = decoded.seen;
    for (let orientation = 1; orientation <= 8; orientation++) {
      seen.length = 0;
      const result = decodeSource(syntheticJpeg(33, 65, orientation));
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(seen).toHaveLength(1);
      if (orientation === 1) {
        expect(Object.is(result.source.rgba, seen[0])).toBe(true);
        expect(seen[0]!.buffer.byteLength).toBe(33 * 65 * 4);
      } else {
        expect(Object.is(result.source.rgba, seen[0])).toBe(false);
        expect(seen[0]!.buffer.byteLength).toBe(0); // released before the render starts
      }
    }
  });

  it('applyOrientation hands back the same buffer for orientation 1', () => {
    const rgba = new Uint8Array(4 * 4 * 4);
    expect(applyOrientation(rgba, 4, 4, 1).rgba).toBe(rgba);
  });

  it('decoded bytes are the same with and without a collection between decode and render', () => {
    const gc = (globalThis as { gc?: () => void }).gc;
    for (const orientation of [1, 6, 8]) {
      const bytes = syntheticJpeg(64, 48, orientation);
      const first = decodeSource(bytes);
      gc?.();
      const second = decodeSource(bytes);
      gc?.();
      expect(first.ok && second.ok).toBe(true);
      if (!first.ok || !second.ok) return;
      expect(Buffer.from(first.source.rgba).equals(Buffer.from(second.source.rgba))).toBe(true);
    }
  });
});
