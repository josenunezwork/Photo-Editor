import { inflateSync } from 'node:zlib';
import { PNG } from 'pngjs';
import { isRecord } from '@/lib/guards';
import { resampleComposite } from '@/lib/marketplace/resample';
import type { LayoutTransform } from '@/lib/marketplace/layout';
import { dimensions, LIMITS, sha256, type Target } from './contract';
import { inspectSource, type Raster, type SourceInfo } from './decode';

export interface FitPlan { transform: LayoutTransform; scratchBytes: number; work: number }

export function planFit(source: SourceInfo, target: Target): FitPlan {
  dimensions(source.width, source.height, 'source'); dimensions(target.width, target.height, 'target');
  const sw = source.width, sh = source.height, dw = target.width, dh = target.height;
  const scale = Math.min(dw / sw, dh / sh);
  if (scale > 1) throw new Error('upscale-required');
  if (Math.min(sw, sh) * scale < 1) throw new Error('projected-frame-below-one-pixel');
  const span = Math.ceil(2 / scale) + 1;
  const weightBytes = 8 * (dw + dh) * span + 12 * (dw + dh);
  const scratchBytes = weightBytes + 32 * sw + sw * sh * 12 + dw * dh * 40 + LIMITS.sourceBytes;
  const activeW = Math.min(dw, Math.ceil(sw * scale) + 1), activeH = Math.min(dh, Math.ceil(sh * scale) + 1);
  const nx = Math.min(sw, span), ny = Math.min(sh, span);
  const work = activeH * ny * sw + activeW * nx * activeH + (dw + dh) * span + 9 * nx * ny;
  if (!Number.isSafeInteger(work) || work > LIMITS.rowWork || weightBytes > LIMITS.weightBytes || scratchBytes > LIMITS.scratchBytes) {
    throw new Error('resample-work-or-memory-limit');
  }
  // Integer placement preserves the native grid. The extra subpixel of padding
  // stays on the right/bottom; neither source axis is rounded independently.
  const translateX = Math.floor(Math.max(0, (dw - sw * scale) / 2));
  const translateY = Math.floor(Math.max(0, (dh - sh * scale) / 2));
  return { scratchBytes, work, transform: {
    scale, translateX, translateY, canvas: { width: dw, height: dh }, mode: 'centre',
    placedBox: { left: translateX, top: translateY, right: translateX + sw * scale, bottom: translateY + sh * scale },
  } };
}

export function render(source: Raster, plan: FitPlan): Uint8Array {
  const alpha = new Float32Array(source.width * source.height);
  for (let i = 0; i < alpha.length; i++) alpha[i] = source.data[i * 4 + 3]! / 255;
  return resampleComposite({ foreground: source, alpha, transform: plan.transform }).rgba;
}

export interface PixelCheck {
  pixelSha256: string; opaquePixels: number; paddingPixels: number; nonWhitePixels: number;
  oracleSamples: number; oracleMaxError: number;
}

/** A direct two-dimensional oracle, independent of the production separable loops. */
export function oraclePixel(source: Raster, transform: LayoutTransform, x: number, y: number): number[] {
  const ux = (x + 0.5 - transform.translateX) / transform.scale - 0.5;
  const uy = (y + 0.5 - transform.translateY) / transform.scale - 0.5;
  if (ux < -0.5 || ux >= source.width - 0.5 || uy < -0.5 || uy >= source.height - 0.5) return [255, 255, 255];
  const radius = Math.max(1, 1 / transform.scale);
  let total = 0, alpha = 0, red = 0, green = 0, blue = 0;
  const linear = (byte: number): number => byte / 255 <= 0.04045 ? byte / 255 / 12.92 : ((byte / 255 + 0.055) / 1.055) ** 2.4;
  for (let sy = Math.max(0, Math.ceil(uy - radius)); sy <= Math.min(source.height - 1, Math.floor(uy + radius)); sy++) {
    const wy = Math.max(0, 1 - Math.abs(sy - uy) / radius);
    for (let sx = Math.max(0, Math.ceil(ux - radius)); sx <= Math.min(source.width - 1, Math.floor(ux + radius)); sx++) {
      const w = wy * Math.max(0, 1 - Math.abs(sx - ux) / radius), i = (sy * source.width + sx) * 4;
      const a = source.data[i + 3]! / 255;
      total += w; alpha += w * a;
      red += w * a * linear(source.data[i]!); green += w * a * linear(source.data[i + 1]!); blue += w * a * linear(source.data[i + 2]!);
    }
  }
  const encode = (v: number): number => Math.round(255 * Math.max(0, Math.min(1, v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)));
  return [red, green, blue].map(c => encode(c / total + 1 - alpha / total));
}

export function decodedOutput(bytes: Buffer, target: Target): Buffer {
  if (bytes.length < 33 || bytes[24] !== 8 || bytes[25] !== 6) throw new Error('output-format-mismatch');
  const header = inspectSource(bytes);
  if (header.format !== 'png' || header.width !== target.width || header.height !== target.height) throw new Error('output-dimension-mismatch');
  // pngjs stops inflating at the expected size. Check the complete bounded
  // stream first so surplus scanlines and unchecked zlib trailers cannot pass.
  const payload = Buffer.allocUnsafe(bytes.length);
  let compressedLength = 0;
  for (let offset = 8; offset < bytes.length;) {
    const length = bytes.readUInt32BE(offset);
    if (bytes.toString('ascii', offset + 4, offset + 8) === 'IDAT') {
      bytes.copy(payload, compressedLength, offset + 8, offset + 8 + length);
      compressedLength += length;
    }
    offset += length + 12;
  }
  const compressed = payload.subarray(0, compressedLength), expected = target.height * (target.width * 4 + 1);
  const inflated: unknown = inflateSync(compressed, { maxOutputLength: expected, info: true });
  if (!isRecord(inflated) || !Buffer.isBuffer(inflated.buffer) || inflated.buffer.length !== expected
    || !isRecord(inflated.engine) || inflated.engine.bytesWritten !== compressed.length) throw new Error('output-inflate-length-mismatch');
  const decoded = PNG.sync.read(bytes, { checkCRC: true });
  if (decoded.width !== target.width || decoded.height !== target.height) throw new Error('output-dimension-mismatch');
  for (let i = 3; i < decoded.data.length; i += 4) if (decoded.data[i] !== 255) throw new Error('output-alpha-mismatch');
  return decoded.data;
}

export function checkPixels(bytes: Buffer, expected: Uint8Array, source: Raster, target: Target, plan: FitPlan): PixelCheck {
  const pixels = decodedOutput(bytes, target);
  if (!pixels.equals(Buffer.from(expected.buffer, expected.byteOffset, expected.byteLength))) throw new Error('encoded-pixel-mismatch');
  const counts = checkDiskPixels(pixels, target, plan);
  let oracleMaxError = 0, oracleSamples = 0;
  const { placedBox: box } = plan.transform;
  const xs = [Math.ceil(box.left), Math.floor((box.left + box.right) / 2), Math.max(0, Math.ceil(box.right - 0.5) - 1)];
  const ys = [Math.ceil(box.top), Math.floor((box.top + box.bottom) / 2), Math.max(0, Math.ceil(box.bottom - 0.5) - 1)];
  for (const y of ys) for (const x of xs) {
    const expectedPixel = oraclePixel(source, plan.transform, x, y), i = (y * target.width + x) * 4;
    for (let c = 0; c < 3; c++) oracleMaxError = Math.max(oracleMaxError, Math.abs(pixels[i + c]! - expectedPixel[c]!));
    oracleSamples++;
  }
  if (oracleMaxError > 1) throw new Error('independent-content-sample-mismatch');
  return { ...counts, oracleSamples, oracleMaxError };
}

/** Recomputable disk evidence; source-dependent oracle samples remain render-time checks. */
export function checkDiskPixels(pixels: Uint8Array, target: Target, plan: FitPlan): Omit<PixelCheck, 'oracleSamples' | 'oracleMaxError'> {
  let paddingPixels = 0, nonWhitePixels = 0;
  const { placedBox: box } = plan.transform;
  for (let y = 0; y < target.height; y++) for (let x = 0; x < target.width; x++) {
    const i = (y * target.width + x) * 4;
    const white = pixels[i] === 255 && pixels[i + 1] === 255 && pixels[i + 2] === 255;
    if (!white) nonWhitePixels++;
    if (x + 0.5 < box.left || x + 0.5 >= box.right || y + 0.5 < box.top || y + 0.5 >= box.bottom) {
      paddingPixels++;
      if (!white) throw new Error('padding-pixel-mismatch');
    }
  }
  return { pixelSha256: sha256(pixels), opaquePixels: target.width * target.height, paddingPixels, nonWhitePixels };
}
