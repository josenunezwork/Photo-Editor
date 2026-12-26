import type { PixelBuffer } from '@/lib/export/exportFormats';
import type { DeepDecodedPixels } from '@/lib/image/decodeWorkerClient';
import { validRecoveryResourceDimensions } from '@/lib/platform/recoveryResourceHash';
import type { Document } from '@/model/Document';
import { layerSourceSize, type Layer } from '@/model/Layer';

import { MAX_PROJECT_SNAPSHOT_RECORD_BYTES } from './projectSnapshotLimits';

/** The document as its 8-bit pixels show it. */
export function eightBitDocument({ bitDepth: _bitDepth, ...document }: Document): Document {
  return document;
}

/**
 * What the 16-bit copies of the pixel layers add to a version whose other content takes `otherBytes`. Null when they do
 * not all fit: the photo is then stored whole in 8 bits, never refused for its 16-bit copies.
 */
export function deepCopiesBytes(layers: readonly Layer[], otherBytes: number): number | null {
  let bytes = 0;
  for (const layer of layers) {
    if (layer.type !== 'raster') continue;
    const { w, h } = layerSourceSize(layer);
    if (!validRecoveryResourceDimensions(w * 2, h)) return null;
    bytes += w * h * 8;
  }
  return otherBytes + bytes <= MAX_PROJECT_SNAPSHOT_RECORD_BYTES ? bytes : null;
}

/**
 * Packs IEEE-754 binary16 RGBA pixels (4 × uint16 per pixel) as an RGBA8 PixelBuffer twice as wide,
 * matching the layout used by `sessionRecovery.ts` so the existing CAS codec compresses and verifies it unchanged.
 * Reuses the backing `ArrayBuffer` without copying when `half.data` owns the whole buffer.
 */
export function packDeepHalfPixelsAsRgba8(half: {
  readonly width: number;
  readonly height: number;
  readonly data: Uint16Array;
}): PixelBuffer {
  const expectedLength = half.width * half.height * 4;
  if (half.data.length !== expectedLength) {
    throw new Error(`Deep pixel buffer size does not match ${half.width}×${half.height}.`);
  }
  const ownsBuffer = half.data.byteOffset === 0 && half.data.byteLength === half.data.buffer.byteLength;
  const bytes = ownsBuffer
    ? new Uint8Array(half.data.buffer)
    : new Uint8Array(half.data.buffer, half.data.byteOffset, half.data.byteLength).slice();
  return { width: half.width * 2, height: half.height, data: bytes };
}

let srgb16ToLinearHalfLut: Uint16Array | null = null;
let u16ToLinearHalfLut: Uint16Array | null = null;

/**
 * IEEE binary32 bits -> binary16 bits, round to nearest even (matches `float32BitsToHalfBits` in
 * `src/engine/gl/rawTextureSnapshot.ts`; kept local because `worker-codec-core` must not import
 * `EDITOR_FIRST_USE` engine modules).
 */
function float32BitsToHalf(bits: number): number {
  const sign = (bits >>> 16) & 0x8000;
  const exponent = (bits >>> 23) & 0xff;
  const mantissa = bits & 0x7f_ffff;
  if (exponent === 0xff) {
    if (mantissa === 0) return sign | 0x7c00;
    const payload = mantissa >>> 13;
    return sign | 0x7c00 | (payload === 0 ? 0x200 : payload);
  }
  const halfExponent = exponent - 112;
  if (halfExponent >= 31) return sign | 0x7c00;
  if (halfExponent <= 0) {
    if (halfExponent < -10) return sign;
    const full = mantissa | 0x80_0000;
    const shift = 14 - halfExponent;
    let halfMantissa = full >>> shift;
    const remainder = full & ((1 << shift) - 1);
    const halfway = 1 << (shift - 1);
    if (remainder > halfway || (remainder === halfway && (halfMantissa & 1) === 1)) halfMantissa += 1;
    // A carry into bit 10 is exactly the smallest normal half's encoding.
    return sign | halfMantissa;
  }
  let halfMantissa = mantissa >>> 13;
  const remainder = mantissa & 0x1fff;
  if (remainder > 0x1000 || (remainder === 0x1000 && (halfMantissa & 1) === 1)) halfMantissa += 1;
  let roundedExponent = halfExponent;
  if (halfMantissa === 0x400) {
    halfMantissa = 0;
    roundedExponent += 1;
    if (roundedExponent >= 31) return sign | 0x7c00;
  }
  return sign | (roundedExponent << 10) | halfMantissa;
}

function deepSrgbLuts(): { srgb: Uint16Array; alpha: Uint16Array } {
  if (!srgb16ToLinearHalfLut || !u16ToLinearHalfLut) {
    const f32 = new Float32Array(1);
    const u32 = new Uint32Array(f32.buffer);
    const srgb = new Uint16Array(65_536);
    const alpha = new Uint16Array(65_536);
    for (let i = 0; i < 65_536; i += 1) {
      const unit = i / 65_535;
      f32[0] = unit <= 0.04045 ? unit / 12.92 : Math.pow((unit + 0.055) / 1.055, 2.4);
      srgb[i] = float32BitsToHalf(u32[0]!);
      f32[0] = unit;
      alpha[i] = float32BitsToHalf(u32[0]!);
    }
    srgb16ToLinearHalfLut = srgb;
    u16ToLinearHalfLut = alpha;
  }
  return { srgb: srgb16ToLinearHalfLut, alpha: u16ToLinearHalfLut };
}

/** Samples (4 channels per pixel) converted per slice before yielding on large 16-bit photos. */
const DEEP_CONVERT_SLICE_SAMPLES = 262_144 * 4;

function convertSrgb16RangeToHalf(
  src: Uint16Array,
  dst: Uint16Array,
  from: number,
  to: number,
  srgb: Uint16Array,
  alpha: Uint16Array,
): void {
  for (let i = from; i < to; i += 4) {
    dst[i] = srgb[src[i]!]!;
    dst[i + 1] = srgb[src[i + 1]!]!;
    dst[i + 2] = srgb[src[i + 2]!]!;
    dst[i + 3] = alpha[src[i + 3]!]!;
  }
}

/**
 * Packs top-down decoded 16-bit pixels (`rgba16-srgb`, `rgba16f-linear`, or `rgba16f-half`) into the
 * double-width RGBA8 linear binary16 snapshot buffer expected by `saveProjectDocumentSnapshotAtIdV1`.
 * When `inPlace` is true, `rgba16-srgb` pixels are converted in place to avoid doubling peak memory.
 */
export function packDeepDecodedPixelsAsRgba8(
  pixels: {
    readonly format: 'rgba16-srgb' | 'rgba16f-linear' | 'rgba16f-half';
    readonly width: number;
    readonly height: number;
    readonly data: Uint16Array;
  },
  options?: { readonly inPlace?: boolean },
): PixelBuffer {
  if (pixels.format !== 'rgba16-srgb') return packDeepHalfPixelsAsRgba8(pixels);
  const { width, height, data } = pixels;
  const expectedLength = width * height * 4;
  if (data.length !== expectedLength) {
    throw new Error(`Deep pixel buffer size does not match ${width}×${height}.`);
  }
  const { srgb, alpha } = deepSrgbLuts();
  const half = options?.inPlace ? data : new Uint16Array(expectedLength);
  convertSrgb16RangeToHalf(data, half, 0, expectedLength, srgb, alpha);
  return packDeepHalfPixelsAsRgba8({ width, height, data: half });
}

/**
 * Async variant of {@link packDeepDecodedPixelsAsRgba8} that yields between slices on large 16-bit
 * `rgba16-srgb` photos so 24 MP ingest does not stall the main thread or double memory.
 */
export async function packDeepDecodedPixelsAsRgba8Async(
  pixels: {
    readonly format: 'rgba16-srgb' | 'rgba16f-linear' | 'rgba16f-half';
    readonly width: number;
    readonly height: number;
    readonly data: Uint16Array;
  },
  options?: { readonly inPlace?: boolean },
): Promise<PixelBuffer> {
  if (pixels.format !== 'rgba16-srgb') return packDeepHalfPixelsAsRgba8(pixels);
  const { width, height, data } = pixels;
  const expectedLength = width * height * 4;
  if (data.length !== expectedLength) {
    throw new Error(`Deep pixel buffer size does not match ${width}×${height}.`);
  }
  const { srgb, alpha } = deepSrgbLuts();
  const half = options?.inPlace ? data : new Uint16Array(expectedLength);
  for (let from = 0; from < expectedLength; from += DEEP_CONVERT_SLICE_SAMPLES) {
    const to = Math.min(expectedLength, from + DEEP_CONVERT_SLICE_SAMPLES);
    convertSrgb16RangeToHalf(data, half, from, to, srgb, alpha);
    if (to < expectedLength) await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
  }
  return packDeepHalfPixelsAsRgba8({ width, height, data: half });
}

/**
 * Unpacks a double-width RGBA8 CAS buffer back into binary16 linear RGBA pixels for the compositor. The result reads the
 * same memory whenever that lies on an even address, as every decoded picture does.
 */
export function unpackDeepHalfPixelsFromRgba8(
  buffer: PixelBuffer,
  expectedWidth: number,
  expectedHeight: number,
): DeepDecodedPixels | null {
  const expectedBytes = expectedWidth * expectedHeight * 8;
  if (buffer.width !== expectedWidth * 2 || buffer.height !== expectedHeight || buffer.data.byteLength !== expectedBytes) {
    return null;
  }
  const { data } = buffer.data.byteOffset % 2 === 0 ? buffer : { data: buffer.data.slice() };
  return {
    format: 'rgba16f-linear',
    width: expectedWidth,
    height: expectedHeight,
    data: new Uint16Array(data.buffer, data.byteOffset, expectedBytes / 2),
  };
}
