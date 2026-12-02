import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { resolveIsolatedPython } from '../gate/pythonRuntime.mjs';
import { jpegFrameInfo } from '../marketplaceBatch/decode';
import type { EvalBox, OutsideChangeReport, PixelDiffMetrics } from './types';

const exec = promisify(execFile);
const JPEG_MAX_PIXELS = 100_000_000;
const JPEG_MAX_MEMORY_MIB = 2048;

export interface RgbaImage {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

function isPng(bytes: Uint8Array): boolean {
  return bytes.length >= 8
    && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
}

function isJpeg(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

function isWebp(bytes: Uint8Array): boolean {
  return bytes.length >= 12
    && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50;
}

function decodePngBytes(bytes: Uint8Array): RgbaImage {
  const png = PNG.sync.read(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  return {
    width: png.width,
    height: png.height,
    data: new Uint8Array(png.data.buffer, png.data.byteOffset, png.data.byteLength),
  };
}

async function decodeCmykJpeg(raw: Uint8Array): Promise<RgbaImage> {
  // Use the checksum-verified bytes and return packed rows to avoid a second full-sized PNG decode.
  const script = `
import io, struct, sys
from PIL import Image, ImageCms

limit = int(sys.argv[1])
Image.MAX_IMAGE_PIXELS = limit
with Image.open(io.BytesIO(sys.stdin.buffer.read()), formats=['JPEG']) as image:
    width, height = image.size
    if width * height > limit:
        raise ValueError('JPEG exceeds the pixel limit')
    profile = image.info.get('icc_profile')
    transform = ImageCms.buildTransform(
        ImageCms.ImageCmsProfile(io.BytesIO(profile)), ImageCms.createProfile('sRGB'), 'CMYK', 'RGB'
    ) if profile else None
    output = sys.stdout.buffer
    output.write(struct.pack('>II', width, height))
    for top in range(0, height, 64):
        strip = image.crop((0, top, width, min(top + 64, height)))
        if transform:
            strip = ImageCms.applyTransform(strip, transform)
        output.write(strip.convert('RGBA').tobytes())
`;
  const child = exec(resolveIsolatedPython(), ['-I', '-c', script, String(JPEG_MAX_PIXELS)], {
    encoding: 'buffer', maxBuffer: 8 + JPEG_MAX_PIXELS * 4,
  });
  const [{ stdout }] = await Promise.all([child, pipeline([raw], child.child.stdin!)]);
  if (stdout.length < 8) throw new Error('Incomplete CMYK JPEG decode');
  const width = stdout.readUInt32BE(0), height = stdout.readUInt32BE(4);
  if (!width || !height || width * height > JPEG_MAX_PIXELS || stdout.length !== 8 + width * height * 4) {
    throw new Error('Invalid CMYK JPEG decode dimensions');
  }
  return { width, height, data: new Uint8Array(stdout.buffer, stdout.byteOffset + 8, stdout.length - 8) };
}

/** Decodes PNG, JPEG, or WebP from disk into straight RGBA8 pixels. */
export async function readImageRgba(filePath: string, expectedSha256?: string): Promise<RgbaImage> {
  const raw = new Uint8Array(await readFile(filePath));
  if (expectedSha256 && createHash('sha256').update(raw).digest('hex') !== expectedSha256) {
    throw new Error(`Saved draft checksum mismatch: ${filePath}`);
  }
  if (isPng(raw)) return decodePngBytes(raw);
  if (isJpeg(raw)) {
    if (jpegFrameInfo(raw)?.components === 4) return decodeCmykJpeg(raw);
    const decoded = jpeg.decode(raw, {
      useTArray: true, formatAsRGBA: true, maxResolutionInMP: JPEG_MAX_PIXELS / 1_000_000,
      maxMemoryUsageInMB: JPEG_MAX_MEMORY_MIB,
    });
    return {
      width: decoded.width,
      height: decoded.height,
      data: new Uint8Array(decoded.data.buffer, decoded.data.byteOffset, decoded.data.byteLength),
    };
  }
  if (isWebp(raw)) {
    // Node has no built-in WebP decoder; convert to PNG bytes in memory via Pillow.
    const py = [
      'import io, sys',
      'from PIL import Image',
      'im = Image.open(sys.argv[1]).convert("RGBA")',
      'buf = io.BytesIO()',
      'im.save(buf, format="PNG")',
      'sys.stdout.buffer.write(buf.getvalue())',
    ].join('\n');
    const { stdout } = await exec(resolveIsolatedPython(), ['-I', '-c', py, filePath], { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 });
    return decodePngBytes(new Uint8Array(stdout.buffer, stdout.byteOffset, stdout.byteLength));
  }
  throw new Error(`Unsupported image format: ${filePath}`);
}

export async function writePngRgba(filePath: string, image: RgbaImage): Promise<void> {
  const png = encodeRgba8Png({ width: image.width, height: image.height, data: image.data });
  await writeFile(filePath, png);
}

export function encodePngBytes(image: RgbaImage): Uint8Array {
  return encodeRgba8Png({ width: image.width, height: image.height, data: image.data });
}

/** Builds a straight-RGBA mask where pixels inside any box have alpha 255 and outside pixels have alpha 0. */
export function buildBoxMaskRgba(width: number, height: number, boxes: readonly EvalBox[]): RgbaImage {
  const data = new Uint8Array(width * height * 4);
  for (const box of boxes) {
    const x0 = Math.max(0, Math.min(width, box.x));
    const y0 = Math.max(0, Math.min(height, box.y));
    const x1 = Math.max(x0, Math.min(width, box.x + box.width));
    const y1 = Math.max(y0, Math.min(height, box.y + box.height));
    for (let y = y0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1) {
        const offset = (y * width + x) * 4;
        data[offset] = 255;
        data[offset + 1] = 255;
        data[offset + 2] = 255;
        data[offset + 3] = 255;
      }
    }
  }
  return { width, height, data };
}

/** Converts an 8-bit single-channel alpha mask into a visible grayscale RGBA PNG. */
export function alpha8ToRgba(width: number, height: number, alpha8: Uint8Array): RgbaImage {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    const v = alpha8[i] ?? 0;
    const o = i * 4;
    data[o] = v;
    data[o + 1] = v;
    data[o + 2] = v;
    data[o + 3] = 255;
  }
  return { width, height, data };
}

export function boxesToAlpha8(width: number, height: number, boxes: readonly EvalBox[]): Uint8Array {
  const alpha = new Uint8Array(width * height);
  for (const box of boxes) {
    const x0 = Math.max(0, Math.min(width, box.x));
    const y0 = Math.max(0, Math.min(height, box.y));
    const x1 = Math.max(x0, Math.min(width, box.x + box.width));
    const y1 = Math.max(y0, Math.min(height, box.y + box.height));
    for (let y = y0; y < y1; y += 1) {
      alpha.fill(255, y * width + x0, y * width + x1);
    }
  }
  return alpha;
}

/** Bilinear resize to compare or display images with mismatched dimensions. */
export function resizeRgbaBilinear(src: RgbaImage, dstWidth: number, dstHeight: number): RgbaImage {
  if (src.width === dstWidth && src.height === dstHeight) {
    return { width: dstWidth, height: dstHeight, data: src.data.slice() };
  }
  const out = new Uint8Array(dstWidth * dstHeight * 4);
  const scaleX = src.width / dstWidth;
  const scaleY = src.height / dstHeight;
  for (let y = 0; y < dstHeight; y += 1) {
    const sy = Math.min(src.height - 1, Math.max(0, (y + 0.5) * scaleY - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(src.height - 1, y0 + 1);
    const fy = sy - y0;
    for (let x = 0; x < dstWidth; x += 1) {
      const sx = Math.min(src.width - 1, Math.max(0, (x + 0.5) * scaleX - 0.5));
      const x0 = Math.floor(sx);
      const x1 = Math.min(src.width - 1, x0 + 1);
      const fx = sx - x0;
      const o00 = (y0 * src.width + x0) * 4;
      const o10 = (y0 * src.width + x1) * 4;
      const o01 = (y1 * src.width + x0) * 4;
      const o11 = (y1 * src.width + x1) * 4;
      const dst = (y * dstWidth + x) * 4;
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;
      for (let c = 0; c < 4; c += 1) {
        out[dst + c] = Math.round(
          src.data[o00 + c]! * w00
          + src.data[o10 + c]! * w10
          + src.data[o01 + c]! * w01
          + src.data[o11 + c]! * w11,
        );
      }
    }
  }
  return { width: dstWidth, height: dstHeight, data: out };
}

function measureDiffSubset(
  source: RgbaImage,
  result: RgbaImage,
  predicate: (pixelIndex: number) => boolean,
): PixelDiffMetrics {
  const count = source.width * source.height;
  let totalPixels = 0;
  let changedGt0 = 0;
  let changedGt2 = 0;
  let changedGt5 = 0;
  let changedGt15 = 0;
  let sumDelta = 0;
  let maxDelta = 0;
  for (let i = 0; i < count; i += 1) {
    if (!predicate(i)) continue;
    totalPixels += 1;
    const o = i * 4;
    const dr = Math.abs(source.data[o]! - result.data[o]!);
    const dg = Math.abs(source.data[o + 1]! - result.data[o + 1]!);
    const db = Math.abs(source.data[o + 2]! - result.data[o + 2]!);
    const maxC = Math.max(dr, dg, db);
    sumDelta += (dr + dg + db) / 3;
    if (maxC > maxDelta) maxDelta = maxC;
    if (maxC > 0) changedGt0 += 1;
    if (maxC > 2) changedGt2 += 1;
    if (maxC > 5) changedGt5 += 1;
    if (maxC > 15) changedGt15 += 1;
  }
  const denom = Math.max(1, totalPixels);
  return Object.freeze({
    totalPixels,
    changedGt0,
    changedGt2,
    changedGt5,
    changedGt15,
    meanAbsDelta: Number((sumDelta / denom).toFixed(3)),
    maxDelta,
    pctGt0: Number(((changedGt0 / denom) * 100).toFixed(2)),
    pctGt2: Number(((changedGt2 / denom) * 100).toFixed(2)),
    pctGt5: Number(((changedGt5 / denom) * 100).toFixed(2)),
    pctGt15: Number(((changedGt15 / denom) * 100).toFixed(2)),
  });
}

export function computeOutsideChangeReport(
  source: RgbaImage,
  rawResult: RgbaImage,
  options: {
    readonly approvedBoxes: readonly EvalBox[] | null;
    readonly evaluationTargetBoxes: readonly EvalBox[] | null;
    readonly engineMaskAlpha8: Uint8Array | null;
  },
): OutsideChangeReport {
  const result = rawResult.width === source.width && rawResult.height === source.height
    ? rawResult
    : resizeRgbaBilinear(rawResult, source.width, source.height);
  const wholeImage = measureDiffSubset(source, result, () => true);

  let basis: OutsideChangeReport['basis'] = 'whole-image';
  let targetAlpha: Uint8Array | null = null;
  if (options.approvedBoxes && options.approvedBoxes.length > 0) {
    basis = 'approved-boxes';
    targetAlpha = boxesToAlpha8(source.width, source.height, options.approvedBoxes);
  } else if (options.evaluationTargetBoxes && options.evaluationTargetBoxes.length > 0) {
    basis = 'evaluation-target-boxes';
    targetAlpha = boxesToAlpha8(source.width, source.height, options.evaluationTargetBoxes);
  } else if (options.engineMaskAlpha8 && options.engineMaskAlpha8.length === source.width * source.height) {
    basis = 'engine-region-mask';
    targetAlpha = options.engineMaskAlpha8;
  }

  const insideTarget = targetAlpha ? measureDiffSubset(source, result, i => targetAlpha![i]! > 0) : null;
  const outsideTarget = targetAlpha ? measureDiffSubset(source, result, i => targetAlpha![i]! === 0) : null;
  const outsideEngineMask = options.engineMaskAlpha8 && options.engineMaskAlpha8.length === source.width * source.height
    ? measureDiffSubset(source, result, i => options.engineMaskAlpha8![i]! === 0)
    : null;

  return Object.freeze({
    basis,
    wholeImage,
    insideTarget,
    outsideTarget,
    outsideEngineMask,
  });
}

/** Renders an amplified heatmap of |result - source| over a dimmed grayscale source so leaks stand out. */
export function renderDifferenceHeatmap(source: RgbaImage, rawResult: RgbaImage): RgbaImage {
  const result = rawResult.width === source.width && rawResult.height === source.height
    ? rawResult
    : resizeRgbaBilinear(rawResult, source.width, source.height);
  const out = new Uint8Array(source.width * source.height * 4);
  for (let i = 0; i < source.width * source.height; i += 1) {
    const o = i * 4;
    const dr = Math.abs(source.data[o]! - result.data[o]!);
    const dg = Math.abs(source.data[o + 1]! - result.data[o + 1]!);
    const db = Math.abs(source.data[o + 2]! - result.data[o + 2]!);
    const d = Math.max(dr, dg, db);
    const luma = Math.round((source.data[o]! * 0.299 + source.data[o + 1]! * 0.587 + source.data[o + 2]! * 0.114) * 0.35);
    if (d <= 2) {
      out[o] = luma;
      out[o + 1] = luma;
      out[o + 2] = luma;
      out[o + 3] = 255;
    } else if (d <= 25) {
      const t = (d - 2) / 23;
      out[o] = Math.min(255, Math.round(luma + t * 235));
      out[o + 1] = Math.min(255, Math.round(luma + t * 140));
      out[o + 2] = luma;
      out[o + 3] = 255;
    } else {
      const t = Math.min(1, (d - 25) / 80);
      out[o] = 255;
      out[o + 1] = Math.round(60 * (1 - t));
      out[o + 2] = Math.round(255 * t);
      out[o + 3] = 255;
    }
  }
  return { width: source.width, height: source.height, data: out };
}

/** Tints masked pixels in translucent red over the source image for visual inspection. */
export function renderMaskOverlay(source: RgbaImage, maskAlpha8: Uint8Array | null): RgbaImage {
  const out = source.data.slice();
  if (!maskAlpha8 || maskAlpha8.length !== source.width * source.height) {
    return { width: source.width, height: source.height, data: out };
  }
  for (let i = 0; i < source.width * source.height; i += 1) {
    const a = maskAlpha8[i]!;
    if (a === 0) continue;
    const t = (a / 255) * 0.5;
    const o = i * 4;
    out[o] = Math.min(255, Math.round(out[o]! * (1 - t) + 245 * t));
    out[o + 1] = Math.round(out[o + 1]! * (1 - t) + 30 * t);
    out[o + 2] = Math.round(out[o + 2]! * (1 - t) + 50 * t);
    out[o + 3] = 255;
  }
  return { width: source.width, height: source.height, data: out };
}

export function cropRgba(src: RgbaImage, box: EvalBox): RgbaImage {
  const x0 = Math.max(0, Math.min(src.width - 1, box.x));
  const y0 = Math.max(0, Math.min(src.height - 1, box.y));
  const w = Math.max(1, Math.min(src.width - x0, box.width));
  const h = Math.max(1, Math.min(src.height - y0, box.height));
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    const srcStart = ((y0 + y) * src.width + x0) * 4;
    out.set(src.data.subarray(srcStart, srcStart + w * 4), y * w * 4);
  }
  return { width: w, height: h, data: out };
}

/** Bilinearly resamples an 8-bit alpha mask when native Keep dimensions differ from a retained adjustment mask. */
export function resizeAlpha8Bilinear(
  alpha: Uint8Array,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
): Uint8Array {
  const out = new Uint8Array(dstW * dstH);
  if (srcW <= 0 || srcH <= 0 || dstW <= 0 || dstH <= 0) return out;
  for (let dy = 0; dy < dstH; dy += 1) {
    const sy = ((dy + 0.5) * srcH) / dstH - 0.5;
    const y0 = Math.max(0, Math.min(srcH - 1, Math.floor(sy)));
    const y1 = Math.max(0, Math.min(srcH - 1, y0 + 1));
    const fy = Math.max(0, Math.min(1, sy - y0));
    const row0 = y0 * srcW;
    const row1 = y1 * srcW;
    const dstRow = dy * dstW;
    for (let dx = 0; dx < dstW; dx += 1) {
      const sx = ((dx + 0.5) * srcW) / dstW - 0.5;
      const x0 = Math.max(0, Math.min(srcW - 1, Math.floor(sx)));
      const x1 = Math.max(0, Math.min(srcW - 1, x0 + 1));
      const fx = Math.max(0, Math.min(1, sx - x0));
      const top = alpha[row0 + x0]! * (1 - fx) + alpha[row0 + x1]! * fx;
      const bottom = alpha[row1 + x0]! * (1 - fx) + alpha[row1 + x1]! * fx;
      out[dstRow + dx] = Math.max(0, Math.min(255, Math.round(top * (1 - fy) + bottom * fy)));
    }
  }
  return out;
}
