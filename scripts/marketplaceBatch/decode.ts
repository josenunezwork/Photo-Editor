// Source decoding for the marketplace batch CLI (MKT1 lane C). Pure JS (jpeg-js, pngjs) so the
// CLI needs no native image library: EXIF orientation is applied and recorded, PNG alpha becomes
// the coarse mask, and the inputs the cutout stage cannot treat faithfully (CMYK, 12-bit JPEG,
// 16-bit PNG) are rejected with a reason instead of being silently converted.
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';

import { parseCaptureMetadata } from '@/lib/library/captureMetadata';

export interface DecodedSource {
  readonly format: 'jpeg' | 'png';
  readonly width: number;
  readonly height: number;
  /** Straight-alpha sRGB RGBA8 after orientation. */
  readonly rgba: Uint8Array;
  /** EXIF orientation 1–8 as read from the file (1 when absent); already applied to `rgba`. */
  readonly orientation: number;
  /** True when the PNG carries a non-opaque alpha channel; the alpha is then the coarse mask. */
  readonly alphaInput: boolean;
}

export type DecodeResult = Readonly<{ ok: true; source: DecodedSource }> | Readonly<{ ok: false; reason: string }>;

const MAX_PIXELS = 64_000_000;

export function sniffFormat(bytes: Uint8Array): 'jpeg' | 'png' | null {
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png';
  return null;
}

/** Reads the first SOF segment's precision and component count without decoding the scan. */
export function jpegFrameInfo(bytes: Uint8Array): { precision: number; components: number } | null {
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) { offset += 1; continue; }
    const marker = bytes[offset + 1]!;
    if (marker === 0xff) { offset += 1; continue; }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { offset += 2; continue; }
    const length = (bytes[offset + 2]! << 8) | bytes[offset + 3]!;
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof && offset + 9 < bytes.length) return { precision: bytes[offset + 4]!, components: bytes[offset + 9]! };
    if (marker === 0xda || marker === 0xd9) return null;
    offset += 2 + length;
  }
  return null;
}

function pngHeader(bytes: Uint8Array): { bitDepth: number; colorType: number } | null {
  // Signature (8) + IHDR length (4) + 'IHDR' (4) + width (4) + height (4) → bit depth at 24.
  if (bytes.length < 26 || String.fromCharCode(bytes[12]!, bytes[13]!, bytes[14]!, bytes[15]!) !== 'IHDR') return null;
  return { bitDepth: bytes[24]!, colorType: bytes[25]! };
}

/** Applies EXIF orientation 1–8 to RGBA8 pixels, returning the upright raster. */
export function applyOrientation(rgba: Uint8Array, width: number, height: number, orientation: number): { rgba: Uint8Array; width: number; height: number } {
  if (orientation <= 1 || orientation > 8) return { rgba, width, height };
  const swap = orientation >= 5;
  const outWidth = swap ? height : width;
  const outHeight = swap ? width : height;
  const out = new Uint8Array(outWidth * outHeight * 4);
  for (let y = 0; y < outHeight; y++) {
    for (let x = 0; x < outWidth; x++) {
      // Map each output pixel back to its stored source pixel.
      let sx: number; let sy: number;
      switch (orientation) {
        case 2: sx = width - 1 - x; sy = y; break;
        case 3: sx = width - 1 - x; sy = height - 1 - y; break;
        case 4: sx = x; sy = height - 1 - y; break;
        case 5: sx = y; sy = x; break;
        case 6: sx = y; sy = height - 1 - x; break;
        case 7: sx = width - 1 - y; sy = height - 1 - x; break;
        default: sx = width - 1 - y; sy = x; break; // 8
      }
      const from = (sy * width + sx) * 4; const to = (y * outWidth + x) * 4;
      out[to] = rgba[from]!; out[to + 1] = rgba[from + 1]!; out[to + 2] = rgba[from + 2]!; out[to + 3] = rgba[from + 3]!;
    }
  }
  return { rgba: out, width: outWidth, height: outHeight };
}

export function decodeSource(bytes: Uint8Array): DecodeResult {
  const format = sniffFormat(bytes);
  if (format === null) return { ok: false, reason: 'unsupported-format: not a JPEG or PNG signature' };
  try {
    if (format === 'jpeg') {
      const frame = jpegFrameInfo(bytes);
      if (frame === null) return { ok: false, reason: 'jpeg-no-frame-header' };
      if (frame.components === 4) return { ok: false, reason: 'cmyk-unsupported: 4-component JPEG (CMYK/YCCK) needs an ICC conversion this tool does not do' };
      if (frame.precision !== 8) return { ok: false, reason: 'jpeg-precision-unsupported: ' + frame.precision + '-bit samples' };
      const decoded = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: MAX_PIXELS / 1e6, maxMemoryUsageInMB: 2048 });
      const orientation = parseCaptureMetadata(bytes.subarray(0, Math.min(bytes.length, 256 * 1024)))?.orientation ?? 1;
      const upright = applyOrientation(decoded.data, decoded.width, decoded.height, orientation);
      return { ok: true, source: { format, width: upright.width, height: upright.height, rgba: upright.rgba, orientation, alphaInput: false } };
    }
    const header = pngHeader(bytes);
    if (header === null) return { ok: false, reason: 'png-no-ihdr' };
    if (header.bitDepth === 16) return { ok: false, reason: '16-bit-unsupported: 16-bit PNG would be truncated to 8 bits' };
    const png = PNG.sync.read(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    if (png.width * png.height > MAX_PIXELS) return { ok: false, reason: 'too-large' };
    const rgba = new Uint8Array(png.data.buffer, png.data.byteOffset, png.data.byteLength).slice();
    let alphaInput = false;
    for (let i = 3; i < rgba.length; i += 4) if (rgba[i] !== 255) { alphaInput = true; break; }
    return { ok: true, source: { format, width: png.width, height: png.height, rgba, orientation: 1, alphaInput } };
  } catch (error) {
    return { ok: false, reason: 'decode-failed: ' + (error instanceof Error ? error.message : String(error)) };
  }
}
