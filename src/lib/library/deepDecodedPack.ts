import type { PixelBuffer } from '@/lib/export/exportFormats';

import { packDeepHalfPixelsAsRgba8 } from './deepHalfPixelPack';

let srgb16ToLinearHalfLut: Uint16Array | null = null;
let u16ToLinearHalfLut: Uint16Array | null = null;

/**
 * IEEE binary32 bits -> binary16 bits, round to nearest even, as `float32BitsToHalfBits` in
 * `src/engine/gl/rawTextureSnapshot.ts` does it. Kept here: adding photos to a project must not load the engine.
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
 * Yields between slices on large 16-bit `rgba16-srgb` photos so 24 MP ingest does not stall the main thread;
 * when `inPlace` is true, converts in place to avoid doubling peak memory.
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
