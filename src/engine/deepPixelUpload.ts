import { float32BitsToHalfBits } from './gl/rawTextureSnapshot';
import type { DeepDecodedPixels } from '@/lib/image/decodeWorkerClient';

let srgb16ToLinearHalfLut = null as Uint16Array | null;
let u16ToLinearHalfLut = null as Uint16Array | null;

function ensureDeepUploadLuts(): { srgb: Uint16Array; alpha: Uint16Array } {
  if (!srgb16ToLinearHalfLut || !u16ToLinearHalfLut) {
    const f32 = new Float32Array(1);
    const u32 = new Uint32Array(f32.buffer);
    const srgb = new Uint16Array(65_536);
    const alpha = new Uint16Array(65_536);
    for (let i = 0; i < 65_536; i += 1) {
      const unit = i / 65_535;
      const linear = unit <= 0.04045 ? unit / 12.92 : Math.pow((unit + 0.055) / 1.055, 2.4);
      f32[0] = linear;
      srgb[i] = float32BitsToHalfBits(u32[0]!);
      f32[0] = unit;
      alpha[i] = float32BitsToHalfBits(u32[0]!);
    }
    srgb16ToLinearHalfLut = srgb;
    u16ToLinearHalfLut = alpha;
  }
  return { srgb: srgb16ToLinearHalfLut, alpha: u16ToLinearHalfLut };
}

/**
 * Converts top-down deep decoded pixels (`rgba16-srgb` or `rgba16f-linear`) into bottom-up
 * linear sRGB IEEE 754 binary16 texels matching the compositor's native `RGBA16F` layer layout.
 */
export function deepPixelsToBottomUpHalfFloat(pixels: DeepDecodedPixels): Uint16Array {
  const { width, height, data, format } = pixels;
  const rowStride = width * 4;
  const out = new Uint16Array(height * rowStride);
  if (format === 'rgba16f-linear') {
    for (let y = 0; y < height; y += 1) {
      const srcRow = (height - 1 - y) * rowStride;
      out.set(data.subarray(srcRow, srcRow + rowStride), y * rowStride);
    }
    return out;
  }
  const { srgb, alpha } = ensureDeepUploadLuts();
  for (let y = 0; y < height; y += 1) {
    const srcRow = (height - 1 - y) * rowStride;
    const dstRow = y * rowStride;
    for (let i = 0; i < rowStride; i += 4) {
      out[dstRow + i] = srgb[data[srcRow + i]!]!;
      out[dstRow + i + 1] = srgb[data[srcRow + i + 1]!]!;
      out[dstRow + i + 2] = srgb[data[srcRow + i + 2]!]!;
      out[dstRow + i + 3] = alpha[data[srcRow + i + 3]!]!;
    }
  }
  return out;
}

function halfBitsToUnitFloat(half: number): number {
  const sign = half & 0x8000 ? -1 : 1;
  const exponent = (half >> 10) & 0x1f;
  const fraction = half & 0x3ff;
  if (exponent === 0) return sign * fraction * 2 ** -24;
  if (exponent === 31) return fraction ? 0 : sign * Infinity;
  return sign * (1 + fraction / 1024) * 2 ** (exponent - 15);
}

export function deepPixelsToSrgb8(pixels: DeepDecodedPixels): Uint8Array {
  const { width, height, data, format } = pixels;
  const out = new Uint8Array(width * height * 4);
  if (format === 'rgba16-srgb') {
    for (let i = 0; i < data.length; i += 1) out[i] = Math.round((data[i]! * 255) / 65_535);
    return out;
  }
  for (let i = 0; i < data.length; i += 1) {
    const linear = halfBitsToUnitFloat(data[i]!);
    const clamped = linear > 0 ? (linear < 1 ? linear : 1) : 0;
    const encoded = (i & 3) === 3
      ? clamped
      : clamped <= 0.003_130_8 ? clamped * 12.92 : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
    out[i] = Math.round(encoded * 255);
  }
  return out;
}
