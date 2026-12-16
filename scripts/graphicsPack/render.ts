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

/** A direct two-dimensional clamped Lanczos-3 oracle, independent of the production loops. */
export function oraclePixel(source: Raster, transform: LayoutTransform, x: number, y: number): number[] {
  const ux = (x + 0.5 - transform.translateX) / transform.scale - 0.5;
  const uy = (y + 0.5 - transform.translateY) / transform.scale - 0.5;
  if (ux < -0.5 || ux >= source.width - 0.5 || uy < -0.5 || uy >= source.height - 0.5) return [255, 255, 255];
  const reducing = transform.scale < 1, ratio = 1 / transform.scale, radius = reducing ? 3 * ratio : 1;
  const sinc = (v: number): number => v === 0 ? 1 : Math.sin(Math.PI * v) / (Math.PI * v);
  const clamp = (v: number, lo: number, hi: number): number => v < lo ? lo : v > hi ? hi : v;
  const axis = (u: number, limit: number) => {
    const first = Math.max(0, Math.ceil(u - radius)), last = Math.min(limit - 1, Math.floor(u + radius));
    const taps: { index: number; weight: number }[] = [];
    let total = 0;
    for (let i = first; i <= last; i++) {
      const dist = Math.abs(i - u);
      const w = reducing ? (dist * transform.scale < 3 ? sinc(dist * transform.scale) * sinc(dist * transform.scale / 3) : 0) : Math.max(0, 1 - dist);
      if (!reducing && w <= 0) continue;
      taps.push({ index: i, weight: w }); total += w;
    }
    for (const tap of taps) tap.weight /= total;
    let coreStart = Math.max(first, Math.floor(u - ratio) + 1), coreEnd = Math.min(last + 1, Math.ceil(u + ratio));
    if (coreEnd <= coreStart) { coreStart = Math.min(last, Math.max(first, Math.round(u))); coreEnd = coreStart + 1; }
    return { taps, coreStart, coreEnd };
  };
  const linear = (byte: number): number => byte / 255 <= 0.04045 ? byte / 255 / 12.92 : ((byte / 255 + 0.055) / 1.055) ** 2.4;
  const xAxis = axis(ux, source.width), yAxis = axis(uy, source.height);
  const cols = xAxis.taps.map(({ index: sx }) => {
    let a = 0, r = 0, g = 0, b = 0;
    let loA = 1, hiA = 0, loR = 1, hiR = 0, loG = 1, hiG = 0, loB = 1, hiB = 0;
    for (const { index: sy, weight: wy } of yAxis.taps) {
      const i = (sy * source.width + sx) * 4, sa = source.data[i + 3]! / 255;
      const pr = sa * linear(source.data[i]!), pg = sa * linear(source.data[i + 1]!), pb = sa * linear(source.data[i + 2]!);
      a += wy * sa; r += wy * pr; g += wy * pg; b += wy * pb;
      if (reducing && sy >= yAxis.coreStart && sy < yAxis.coreEnd) {
        loA = Math.min(loA, sa); hiA = Math.max(hiA, sa);
        loR = Math.min(loR, pr); hiR = Math.max(hiR, pr);
        loG = Math.min(loG, pg); hiG = Math.max(hiG, pg);
        loB = Math.min(loB, pb); hiB = Math.max(hiB, pb);
      }
    }
    if (reducing) {
      const rawA = a;
      a = clamp(rawA, loA, hiA);
      if (a <= 0) return { sx, a: 0, r: 0, g: 0, b: 0 };
      if (rawA > 0 && a !== rawA) { const s = a / rawA; r *= s; g *= s; b *= s; }
      r = Math.min(a, clamp(r, loR, hiR)); g = Math.min(a, clamp(g, loG, hiG)); b = Math.min(a, clamp(b, loB, hiB));
    }
    return { sx, a, r, g, b };
  });
  let a = 0, r = 0, g = 0, b = 0;
  let loA = 1, hiA = 0, loR = 1, hiR = 0, loG = 1, hiG = 0, loB = 1, hiB = 0;
  for (let k = 0; k < xAxis.taps.length; k++) {
    const wx = xAxis.taps[k]!.weight, col = cols[k]!;
    a += wx * col.a; r += wx * col.r; g += wx * col.g; b += wx * col.b;
    if (reducing && col.sx >= xAxis.coreStart && col.sx < xAxis.coreEnd) {
      loA = Math.min(loA, col.a); hiA = Math.max(hiA, col.a);
      loR = Math.min(loR, col.r); hiR = Math.max(hiR, col.r);
      loG = Math.min(loG, col.g); hiG = Math.max(hiG, col.g);
      loB = Math.min(loB, col.b); hiB = Math.max(hiB, col.b);
    }
  }
  if (reducing) {
    const rawA = a;
    a = clamp(rawA, loA, hiA);
    if (a <= 0) return [255, 255, 255];
    if (rawA > 0 && a !== rawA) { const s = a / rawA; r *= s; g *= s; b *= s; }
    r = Math.min(a, clamp(r, loR, hiR)); g = Math.min(a, clamp(g, loG, hiG)); b = Math.min(a, clamp(b, loB, hiB));
  }
  const encode = (v: number): number => Math.round(255 * Math.max(0, Math.min(1, v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)));
  return [r, g, b].map(c => encode(c + 1 - a));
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
