/**
 * Pure linear-light downsampling and 4×4 block comparison for OpenRaster appearance checks.
 * Kept free of DOM/UI/store imports so it can run inside a dedicated Web Worker.
 */
import { clamp01, linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';

const BLOCK_SIZE = 4;
const CHANNEL_DIFF_THRESHOLD = 12;
const DIFFERING_BLOCK_SHARE_THRESHOLD = 0.01;
/** Source pixel budget per OffscreenCanvas strip so wide images (e.g. 16384×16384) stay small in memory. */
export const OPEN_RASTER_MAX_BAND_PIXELS = 200_000;

const SRGB_TO_LINEAR = Float32Array.from({ length: 256 }, (_, value) => srgbToLinearChannel(value / 255));

export interface OpenRasterDifferenceMetrics {
  readonly different: boolean;
  readonly differingBlocks: number;
  readonly totalBlocks: number;
  readonly differingShare: number;
  readonly maxBlockChannelDiff: number;
}

/**
 * Compares two sRGB RGBA8 images of identical dimensions laid over white,
 * averaged over 4×4 blocks so resampling and faint grain do not trigger.
 */
export function measureOpenRasterPixelDifference(
  mergedRgba: Uint8Array | Uint8ClampedArray,
  renderedRgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
): OpenRasterDifferenceMetrics {
  if (width <= 0 || height <= 0) {
    return { different: false, differingBlocks: 0, totalBlocks: 0, differingShare: 0, maxBlockChannelDiff: 0 };
  }
  const expectedLength = width * height * 4;
  if (mergedRgba.length < expectedLength || renderedRgba.length < expectedLength) {
    return { different: false, differingBlocks: 0, totalBlocks: 0, differingShare: 0, maxBlockChannelDiff: 0 };
  }

  const blocksX = Math.ceil(width / BLOCK_SIZE);
  const blocksY = Math.ceil(height / BLOCK_SIZE);
  const totalBlocks = blocksX * blocksY;
  let differingBlocks = 0;
  let maxBlockChannelDiff = 0;

  for (let by = 0; by < blocksY; by += 1) {
    const y0 = by * BLOCK_SIZE;
    const y1 = Math.min(height, y0 + BLOCK_SIZE);
    for (let bx = 0; bx < blocksX; bx += 1) {
      const x0 = bx * BLOCK_SIZE;
      const x1 = Math.min(width, x0 + BLOCK_SIZE);
      let mr = 0;
      let mg = 0;
      let mb = 0;
      let rr = 0;
      let rg = 0;
      let rb = 0;
      let count = 0;

      for (let y = y0; y < y1; y += 1) {
        let offset = (y * width + x0) * 4;
        for (let x = x0; x < x1; x += 1) {
          const ma = mergedRgba[offset + 3]! / 255;
          const mInv = 255 * (1 - ma);
          mr += mergedRgba[offset]! * ma + mInv;
          mg += mergedRgba[offset + 1]! * ma + mInv;
          mb += mergedRgba[offset + 2]! * ma + mInv;

          const ra = renderedRgba[offset + 3]! / 255;
          const rInv = 255 * (1 - ra);
          rr += renderedRgba[offset]! * ra + rInv;
          rg += renderedRgba[offset + 1]! * ra + rInv;
          rb += renderedRgba[offset + 2]! * ra + rInv;

          offset += 4;
          count += 1;
        }
      }

      const dr = Math.abs(mr - rr) / count;
      const dg = Math.abs(mg - rg) / count;
      const db = Math.abs(mb - rb) / count;
      const diff = Math.max(dr, dg, db);
      if (diff > maxBlockChannelDiff) maxBlockChannelDiff = diff;
      if (diff > CHANNEL_DIFF_THRESHOLD) differingBlocks += 1;
    }
  }

  const differingShare = differingBlocks / totalBlocks;
  return {
    different: differingShare > DIFFERING_BLOCK_SHARE_THRESHOLD,
    differingBlocks,
    totalBlocks,
    differingShare,
    maxBlockChannelDiff,
  };
}

/**
 * Strip-streaming linear-light coverage-weighted area downsampler matching `DraftDownsampler`
 * (`src/engine/gl/draftDownsample.ts`): exact fractional overlap weights and the same 0.8→1.0
 * footprint narrowing near 1:1 so sharp 300–500 px documents match the GPU sample.
 */
export class LinearDownsampleAccumulator {
  readonly srcW: number;
  readonly srcH: number;
  readonly width: number;
  readonly height: number;
  private readonly sumR: Float64Array;
  private readonly sumG: Float64Array;
  private readonly sumB: Float64Array;
  private readonly sumA: Float64Array;
  private readonly totalW: Float64Array;
  private readonly xStart: Float64Array;
  private readonly xEnd: Float64Array;
  private readonly fromX: Int32Array;
  private readonly toX: Int32Array;
  private readonly yStart: Float64Array;
  private readonly yEnd: Float64Array;
  private readonly fromY: Int32Array;
  private readonly toY: Int32Array;
  private firstActiveOutY = 0;

  constructor(srcW: number, srcH: number, width: number, height: number) {
    this.srcW = srcW;
    this.srcH = srcH;
    this.width = width;
    this.height = height;
    const count = width * height;
    this.sumR = new Float64Array(count);
    this.sumG = new Float64Array(count);
    this.sumB = new Float64Array(count);
    this.sumA = new Float64Array(count);
    this.totalW = new Float64Array(count);

    const footX = srcW / width;
    const footY = srcH / height;
    const narrowX = 0.8 + 0.2 * clamp01((footX - 1.5) / 1.5);
    const narrowY = 0.8 + 0.2 * clamp01((footY - 1.5) / 1.5);
    const reachX = Math.max(footX * narrowX, 1) * 0.5;
    const reachY = Math.max(footY * narrowY, 1) * 0.5;

    this.xStart = new Float64Array(width);
    this.xEnd = new Float64Array(width);
    this.fromX = new Int32Array(width);
    this.toX = new Int32Array(width);
    for (let outX = 0; outX < width; outX += 1) {
      const cx = (outX + 0.5) * footX;
      const start = cx - reachX;
      const end = cx + reachX;
      this.xStart[outX] = start;
      this.xEnd[outX] = end;
      this.fromX[outX] = Math.max(0, Math.floor(start));
      this.toX[outX] = Math.min(srcW - 1, Math.ceil(end) - 1);
    }

    this.yStart = new Float64Array(height);
    this.yEnd = new Float64Array(height);
    this.fromY = new Int32Array(height);
    this.toY = new Int32Array(height);
    for (let outY = 0; outY < height; outY += 1) {
      const cy = (outY + 0.5) * footY;
      const start = cy - reachY;
      const end = cy + reachY;
      this.yStart[outY] = start;
      this.yEnd[outY] = end;
      this.fromY[outY] = Math.max(0, Math.floor(start));
      this.toY[outY] = Math.min(srcH - 1, Math.ceil(end) - 1);
    }
  }

  /** Feeds a contiguous horizontal strip of sRGB RGBA8 source rows starting at `srcY0`. */
  addBand(pixels: Uint8Array | Uint8ClampedArray, srcY0: number, bandRows: number): void {
    const { srcW, width, height, sumR, sumG, sumB, sumA, totalW, xStart, xEnd, fromX, toX, yStart, yEnd, fromY, toY } = this;
    for (let localY = 0; localY < bandRows; localY += 1) {
      const sy = srcY0 + localY;
      while (this.firstActiveOutY < height && toY[this.firstActiveOutY]! < sy) {
        this.firstActiveOutY += 1;
      }
      const rowBase = localY * srcW;
      for (let outY = this.firstActiveOutY; outY < height; outY += 1) {
        if (fromY[outY]! > sy) break;
        const wy = Math.min(yEnd[outY]!, sy + 1) - Math.max(yStart[outY]!, sy);
        if (wy <= 0) continue;
        const dstRow = outY * width;
        for (let outX = 0; outX < width; outX += 1) {
          const sx0 = fromX[outX]!;
          const sx1 = toX[outX]!;
          const xs = xStart[outX]!;
          const xe = xEnd[outX]!;
          let r = 0;
          let g = 0;
          let b = 0;
          let a = 0;
          let wSum = 0;
          let srcOffset = (rowBase + sx0) * 4;
          for (let sx = sx0; sx <= sx1; sx += 1) {
            const wx = sx === sx0
              ? Math.min(xe, sx + 1) - Math.max(xs, sx)
              : sx === sx1
                ? Math.min(xe, sx + 1) - sx
                : 1;
            const weight = wy * wx;
            const alpha = pixels[srcOffset + 3]! / 255;
            if (alpha > 0) {
              const aw = alpha * weight;
              r += SRGB_TO_LINEAR[pixels[srcOffset]!]! * aw;
              g += SRGB_TO_LINEAR[pixels[srcOffset + 1]!]! * aw;
              b += SRGB_TO_LINEAR[pixels[srcOffset + 2]!]! * aw;
              a += aw;
            }
            wSum += weight;
            srcOffset += 4;
          }
          const dst = dstRow + outX;
          sumR[dst] = sumR[dst]! + r;
          sumG[dst] = sumG[dst]! + g;
          sumB[dst] = sumB[dst]! + b;
          sumA[dst] = sumA[dst]! + a;
          totalW[dst] = totalW[dst]! + wSum;
        }
      }
    }
  }

  /** Converts accumulated linear sums back to straight-alpha sRGB RGBA8. */
  finish(): Uint8ClampedArray {
    const count = this.width * this.height;
    const out = new Uint8ClampedArray(count * 4);
    for (let i = 0; i < count; i += 1) {
      const dst = i * 4;
      const a = this.sumA[i]!;
      const total = this.totalW[i]!;
      if (a > 0 && total > 0) {
        out[dst] = Math.round(linearToSrgbChannel(this.sumR[i]! / a) * 255);
        out[dst + 1] = Math.round(linearToSrgbChannel(this.sumG[i]! / a) * 255);
        out[dst + 2] = Math.round(linearToSrgbChannel(this.sumB[i]! / a) * 255);
        out[dst + 3] = Math.round(clamp01(a / total) * 255);
      }
    }
    return out;
  }
}

/** Convenience wrapper for downsampling an in-memory sRGB RGBA8 buffer in linear light. */
export function downsampleRgbaLinear(
  rgba: Uint8Array | Uint8ClampedArray,
  srcW: number,
  srcH: number,
  width: number,
  height: number,
): Uint8ClampedArray {
  const accumulator = new LinearDownsampleAccumulator(srcW, srcH, width, height);
  accumulator.addBand(rgba, 0, srcH);
  return accumulator.finish();
}

/** Source strip height bounded by `OPEN_RASTER_MAX_BAND_PIXELS` regardless of image width. */
export function openRasterBandRows(srcW: number, srcH: number): number {
  return Math.max(1, Math.min(srcH, Math.floor(OPEN_RASTER_MAX_BAND_PIXELS / Math.max(1, srcW))));
}

/** Avoids copying an isolated `Uint8Array` when passing bytes to `Blob` or `File`. */
export function blobPartFromBytes(bytes: Uint8Array): ArrayBuffer {
  if (bytes.buffer instanceof ArrayBuffer && bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength) {
    return bytes.buffer;
  }
  return bytes.slice().buffer;
}

function createBitmapSurface(width: number, height: number): OffscreenCanvas | HTMLCanvasElement | null {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height);
  if (typeof document !== 'undefined') return Object.assign(document.createElement('canvas'), { width, height });
  return null;
}

/**
 * Downsamples an `ImageBitmap` in bounded strips using `LinearDownsampleAccumulator`
 * (matching `DraftDownsampler`), usable both in the comparison worker and in non-worker fallback.
 */
export async function downsampleBitmapLinear(
  bitmap: ImageBitmap,
  width: number,
  height: number,
  options?: { readonly signal?: AbortSignal; readonly yieldBetweenBands?: boolean },
): Promise<Uint8ClampedArray | null> {
  const srcW = bitmap.width;
  const srcH = bitmap.height;
  if (srcW <= 0 || srcH <= 0) return null;

  if (srcW <= width && srcH <= height) {
    const surface = createBitmapSurface(width, height);
    if (!surface) return null;
    try {
      const ctx = surface.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true });
      if (!ctx) return null;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(bitmap, 0, 0, width, height);
      return ctx.getImageData(0, 0, width, height).data;
    } finally {
      surface.width = 0;
      surface.height = 0;
    }
  }

  const bandRows = openRasterBandRows(srcW, srcH);
  const surface = createBitmapSurface(srcW, bandRows);
  if (!surface) return null;
  const ctx = surface.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true });
  if (!ctx) {
    surface.width = 0;
    surface.height = 0;
    return null;
  }

  const signal = options?.signal;
  const yieldBetweenBands = options?.yieldBetweenBands === true;
  const accumulator = new LinearDownsampleAccumulator(srcW, srcH, width, height);
  try {
    for (let srcY0 = 0; srcY0 < srcH; srcY0 += bandRows) {
      if (signal?.aborted) return null;
      const rows = Math.min(bandRows, srcH - srcY0);
      ctx.clearRect(0, 0, srcW, rows);
      ctx.drawImage(bitmap, 0, srcY0, srcW, rows, 0, 0, srcW, rows);
      const pixels = ctx.getImageData(0, 0, srcW, rows).data;
      accumulator.addBand(pixels, srcY0, rows);
      if (yieldBetweenBands && srcY0 + rows < srcH) {
        await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
      }
    }
    return signal?.aborted ? null : accumulator.finish();
  } finally {
    surface.width = 0;
    surface.height = 0;
  }
}
