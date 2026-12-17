import type { AreaEditRect } from './areaEdit';
import {
  buildWholePhotoChangePlan,
  createWholePhotoStripCompositor,
  createWholePhotoStripDownsampler,
  projectWorkingSupportToDocumentBounds,
  type CompositeWholePhotoResult,
  type WholePhotoChangePlan,
} from './wholePhotoScale';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Worker Protocol Contracts              — Message shapes and precomputed plan inputs shared across host and worker.
//   2. Self-Contained Worker Scope            — Standalone lexical worker kernel for downsampling, plans, and strip evaluation.
//   3. Inline Worker Pool and Strip Downsampling — Reusable blob-worker pool and non-blocking strip capture downsampler.
//   4. Parallel Strip Composition Coordinator — Overlapped PBO strip readbacks, pooled workers, and main-thread fallback.
// Search for "── N." to jump. Readers that parse this file as text: none.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Worker Protocol Contracts ──────────────────────────────────────────────

export interface PrecomputedWorkingChangePlan {
  readonly changeWeights: Float32Array;
  readonly detailWeights: Float32Array;
  readonly activeWorkingBounds: AreaEditRect | null;
}

export interface CompositeWholePhotoAsyncResult extends CompositeWholePhotoResult {
  readonly sparseOverlayVerified?: boolean;
}

export interface WorkerPortScope {
  onmessage: ((event: { readonly data: unknown }) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
}

interface DownsampleTargetSpec {
  readonly width: number;
  readonly height: number;
  readonly dyStart?: number;
  readonly dyEnd?: number;
}

type WorkerRequestMessage =
  | {
      readonly kind: 'initDownsample';
      readonly srcWidth: number;
      readonly srcHeight: number;
      readonly targets: readonly DownsampleTargetSpec[];
    }
  | {
      readonly kind: 'pushDownsampleStrip';
      readonly stripY: number;
      readonly stripHeight: number;
      readonly buffer: ArrayBuffer;
    }
  | {
      readonly kind: 'finishDownsample';
    }
  | {
      readonly kind: 'initComposite';
      readonly documentWidth: number;
      readonly documentHeight: number;
      readonly requestWidth: number;
      readonly requestHeight: number;
      readonly sourceBuffer: ArrayBuffer;
      readonly candidateBuffer: ArrayBuffer;
      readonly forceFullDocument?: boolean;
    }
  | {
      readonly kind: 'pushCompositeStrip';
      readonly localStripY: number;
      readonly stripHeight: number;
      readonly buffer: ArrayBuffer;
    }
  | {
      readonly kind: 'finishComposite';
    }
  | {
      readonly kind: 'computeChangePlan';
      readonly documentWidth: number;
      readonly documentHeight: number;
      readonly requestWidth: number;
      readonly requestHeight: number;
      readonly sourceBuffer: ArrayBuffer;
      readonly candidateBuffer: ArrayBuffer;
    }
  | {
      readonly kind: 'initStripWorker';
      readonly documentWidth: number;
      readonly documentHeight: number;
      readonly requestWidth: number;
      readonly requestHeight: number;
      readonly bounds: AreaEditRect;
      readonly fullDocument: boolean;
      readonly sourceBuffer: ArrayBuffer;
      readonly candidateBuffer: ArrayBuffer;
      readonly changeWeightsBuffer: ArrayBuffer;
      readonly detailWeightsBuffer: ArrayBuffer;
    }
  | {
      readonly kind: 'processCompositeStrip';
      readonly localStripY: number;
      readonly stripHeight: number;
      readonly buffer: ArrayBuffer;
    };

type WorkerResponseMessage =
  | { readonly kind: 'downsampleReady' }
  | { readonly kind: 'downsampleStripAck' }
  | { readonly kind: 'downsampleDone'; readonly buffers: readonly ArrayBuffer[] }
  | { readonly kind: 'compositeReady'; readonly bounds: AreaEditRect | null; readonly fullDocument: boolean }
  | { readonly kind: 'compositeStripAck'; readonly opaqueOverlayEligible: boolean; readonly outsideFeatherMaxDelta: number }
  | {
      readonly kind: 'compositeDone';
      readonly bounds: AreaEditRect;
      readonly buffer: ArrayBuffer;
      readonly form: 'overlay' | 'replacement';
      readonly outsideFeatherMaxDelta: number;
      readonly changedPixels: number;
    }
  | {
      readonly kind: 'changePlanReady';
      readonly changeWeightsBuffer: ArrayBuffer;
      readonly detailWeightsBuffer: ArrayBuffer;
      readonly activeBounds: AreaEditRect | null;
    }
  | { readonly kind: 'stripWorkerReady' }
  | {
      readonly kind: 'stripProcessed';
      readonly localStripY: number;
      readonly stripHeight: number;
      readonly overlayBuffer: ArrayBuffer;
      readonly compositedBuffer: ArrayBuffer | null;
      readonly opaqueOverlayEligible: boolean;
      readonly outsideFeatherMaxDelta: number;
      readonly changedPixels: number;
      readonly hasTransparentOverlayPixel: boolean;
      readonly sparseOverlayValid: boolean;
    }
  | { readonly kind: 'error'; readonly message: string };

// ── 2. Self-Contained Worker Scope ────────────────────────────────────────────

/**
 * Self-contained Web Worker scope for large-photo downsampling and full-resolution strip composition.
 * Keeps all lookup tables and math inside one lexical scope so `Function.prototype.toString()` produces
 * a standalone `blob:` worker without external imports or precached bundle files.
 */
export function wholePhotoScaleWorkerScope(scope: WorkerPortScope): void {
  const srgbToLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const linearToSrgb = (c: number): number => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
  const SRGB8_TO_LIN = Float64Array.from({ length: 256 }, (_, v) => srgbToLinear(v / 255));
  const LIN_BUCKETS = 4096;
  const LIN_TO_SRGB8 = Uint8Array.from({ length: LIN_BUCKETS + 1 }, (_, i) =>
    Math.round(Math.min(1, Math.max(0, linearToSrgb(i / LIN_BUCKETS))) * 255),
  );
  const MASK_EPS = 1 / 512;

  const linToSrgb8 = (v: number): number => {
    if (v <= 0) return 0;
    if (v >= 1) return 255;
    return LIN_TO_SRGB8[Math.round(v * LIN_BUCKETS)] ?? Math.round(linearToSrgb(v) * 255);
  };

  const smoothstep = (e0: number, e1: number, x: number): number => {
    if (e1 <= e0) return x >= e1 ? 1 : 0;
    const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  };

  const boxBlurOnce = (input: Float32Array, width: number, height: number, radius: number): Float32Array => {
    if (radius <= 0 || width <= 0 || height <= 0) return new Float32Array(input);
    const horizontal = new Float32Array(width * height);
    const output = new Float32Array(width * height);
    const invSpan = 1 / (2 * radius + 1);
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      let sum = 0;
      for (let k = -radius; k <= radius; k += 1) {
        const x = k < 0 ? 0 : k >= width ? width - 1 : k;
        sum += input[row + x]!;
      }
      for (let x = 0; x < width; x += 1) {
        horizontal[row + x] = sum * invSpan;
        const rem = x - radius < 0 ? 0 : x - radius;
        const add = x + radius + 1 >= width ? width - 1 : x + radius + 1;
        sum += input[row + add]! - input[row + rem]!;
      }
    }
    for (let x = 0; x < width; x += 1) {
      let sum = 0;
      for (let k = -radius; k <= radius; k += 1) {
        const y = k < 0 ? 0 : k >= height ? height - 1 : k;
        sum += horizontal[y * width + x]!;
      }
      for (let y = 0; y < height; y += 1) {
        output[y * width + x] = sum * invSpan;
        const rem = y - radius < 0 ? 0 : y - radius;
        const add = y + radius + 1 >= height ? height - 1 : y + radius + 1;
        sum += horizontal[add * width + x]! - horizontal[rem * width + x]!;
      }
    }
    return output;
  };

  const featherMask = (raw: Float32Array, width: number, height: number, radius: number): Float32Array => {
    const expected = width * height;
    const clamped = new Float32Array(expected);
    for (let i = 0; i < expected; i += 1) {
      const v = raw[i]!;
      clamped[i] = Number.isFinite(v) ? (v <= MASK_EPS ? 0 : v >= 1 - MASK_EPS ? 1 : v) : 0;
    }
    if (radius <= 0) return clamped;
    const passRadius = Math.max(1, Math.round(radius / 2));
    const blurred = boxBlurOnce(boxBlurOnce(clamped, width, height, passRadius), width, height, passRadius);
    for (let i = 0; i < expected; i += 1) {
      const v = blurred[i]!;
      blurred[i] = v <= MASK_EPS ? 0 : v >= 1 - MASK_EPS ? 1 : v;
    }
    return blurred;
  };

  const measureSupport = (mask: Float32Array, width: number, height: number): AreaEditRect | null => {
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      for (let x = 0; x < width; x += 1) {
        if (mask[row + x]! > 0) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < minX || maxY < minY) return null;
    return { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
  };

  const boxMean3 = (src: Float32Array, width: number, height: number): Float32Array => {
    const horiz = new Float32Array(width * height);
    const out = new Float32Array(width * height);
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      for (let x = 0; x < width; x += 1) {
        const x0 = x > 0 ? x - 1 : 0;
        const x2 = x + 1 < width ? x + 1 : width - 1;
        horiz[row + x] = (src[row + x0]! + src[row + x]! + src[row + x2]!) / 3;
      }
    }
    for (let y = 0; y < height; y += 1) {
      const y0 = (y > 0 ? y - 1 : 0) * width;
      const y1 = y * width;
      const y2 = (y + 1 < height ? y + 1 : height - 1) * width;
      for (let x = 0; x < width; x += 1) {
        out[y1 + x] = (horiz[y0 + x]! + horiz[y1 + x]! + horiz[y2 + x]!) / 3;
      }
    }
    return out;
  };

  const createDownsampler = (
    srcWidth: number,
    srcHeight: number,
    dstWidth: number,
    dstHeight: number,
    dyStart = 0,
    dyEnd = dstHeight,
  ) => {
    const bandStart = Math.max(0, Math.min(dstHeight, dyStart));
    const bandEnd = Math.max(bandStart, Math.min(dstHeight, dyEnd));
    const bandHeight = bandEnd - bandStart;
    if (bandHeight === 0) {
      return {
        push() {},
        finish: (): Uint8Array<ArrayBuffer> => new Uint8Array(0),
      };
    }
    if (srcWidth === dstWidth && srcHeight === dstHeight) {
      const exact = new Uint8Array(dstWidth * bandHeight * 4);
      const rowStride = dstWidth * 4;
      return {
        push(stripRgba: Uint8Array, stripY: number, stripHeight: number) {
          const y0 = Math.max(stripY, bandStart);
          const y1 = Math.min(stripY + stripHeight, bandEnd);
          if (y1 <= y0) return;
          exact.set(
            stripRgba.subarray((y0 - stripY) * rowStride, (y1 - stripY) * rowStride),
            (y0 - bandStart) * rowStride,
          );
        },
        finish: () => exact,
      };
    }
    const scaleX = srcWidth / dstWidth;
    const scaleY = srcHeight / dstHeight;
    let totalTaps = 0;
    for (let dx = 0; dx < dstWidth; dx += 1) {
      const sx0 = dx * scaleX;
      const sx1 = Math.min(srcWidth, (dx + 1) * scaleX);
      const ix0 = Math.floor(sx0);
      const ix1 = Math.min(srcWidth - 1, Math.max(ix0, Math.ceil(sx1) - 1));
      for (let sx = ix0; sx <= ix1; sx += 1) {
        if (Math.max(0, Math.min(sx1, sx + 1) - Math.max(sx0, sx)) > 0) totalTaps += 1;
      }
    }
    const xStarts = new Int32Array(dstWidth);
    const xEnds = new Int32Array(dstWidth);
    const xRowWeight = new Float32Array(dstWidth);
    const tapSrcByteOffset = new Int32Array(totalTaps);
    const tapWeight = new Float32Array(totalTaps);
    let cursor = 0;
    for (let dx = 0; dx < dstWidth; dx += 1) {
      const sx0 = dx * scaleX;
      const sx1 = Math.min(srcWidth, (dx + 1) * scaleX);
      const ix0 = Math.floor(sx0);
      const ix1 = Math.min(srcWidth - 1, Math.max(ix0, Math.ceil(sx1) - 1));
      xStarts[dx] = cursor;
      let pw = 0;
      for (let sx = ix0; sx <= ix1; sx += 1) {
        const wx = Math.max(0, Math.min(sx1, sx + 1) - Math.max(sx0, sx));
        if (wx <= 0) continue;
        tapSrcByteOffset[cursor] = sx * 4;
        tapWeight[cursor] = wx;
        pw += tapWeight[cursor]!;
        cursor += 1;
      }
      xEnds[dx] = cursor;
      xRowWeight[dx] = pw;
    }
    const rowPremulR = new Float32Array(dstWidth);
    const rowPremulG = new Float32Array(dstWidth);
    const rowPremulB = new Float32Array(dstWidth);
    const rowAlpha = new Float32Array(dstWidth);
    const dstPixels = dstWidth * bandHeight;
    const accR = new Float32Array(dstPixels);
    const accG = new Float32Array(dstPixels);
    const accB = new Float32Array(dstPixels);
    let accA = null as Float32Array | null;
    const accW = new Float32Array(dstPixels);

    return {
      push(stripRgba: Uint8Array, stripY: number, stripHeight: number) {
        const rowStride = srcWidth * 4;
        for (let localY = 0; localY < stripHeight; localY += 1) {
          const sy = stripY + localY;
          if (sy < 0 || sy >= srcHeight) continue;
          const dy0 = Math.max(bandStart, Math.floor(sy / scaleY));
          const dy1 = Math.min(bandEnd - 1, Math.floor((sy + 1 - 1e-7) / scaleY));
          if (dy0 > dy1) continue;

          const srcRowBase = localY * rowStride;
          let rowOpaque = true;
          for (let off = srcRowBase + 3, rowEnd = srcRowBase + rowStride; off < rowEnd; off += 4) {
            if (stripRgba[off] !== 255) {
              rowOpaque = false;
              break;
            }
          }

          if (rowOpaque) {
            for (let dx = 0; dx < dstWidth; dx += 1) {
              const start = xStarts[dx]!;
              const end = xEnds[dx]!;
              let pr = 0;
              let pg = 0;
              let pb = 0;
              for (let t = start; t < end; t += 1) {
                const wx = tapWeight[t]!;
                const idx = srcRowBase + tapSrcByteOffset[t]!;
                pr += SRGB8_TO_LIN[stripRgba[idx]!]! * wx;
                pg += SRGB8_TO_LIN[stripRgba[idx + 1]!]! * wx;
                pb += SRGB8_TO_LIN[stripRgba[idx + 2]!]! * wx;
              }
              rowPremulR[dx] = pr;
              rowPremulG[dx] = pg;
              rowPremulB[dx] = pb;
            }
            for (let dy = dy0; dy <= dy1; dy += 1) {
              const wy = Math.max(0, Math.min(sy + 1, (dy + 1) * scaleY) - Math.max(sy, dy * scaleY));
              if (wy <= 0) continue;
              const dstRowBase = (dy - bandStart) * dstWidth;
              if (accA === null) {
                for (let dx = 0; dx < dstWidth; dx += 1) {
                  const dstIdx = dstRowBase + dx;
                  accR[dstIdx] = accR[dstIdx]! + rowPremulR[dx]! * wy;
                  accG[dstIdx] = accG[dstIdx]! + rowPremulG[dx]! * wy;
                  accB[dstIdx] = accB[dstIdx]! + rowPremulB[dx]! * wy;
                  accW[dstIdx] = accW[dstIdx]! + xRowWeight[dx]! * wy;
                }
              } else {
                for (let dx = 0; dx < dstWidth; dx += 1) {
                  const dstIdx = dstRowBase + dx;
                  const rw = xRowWeight[dx]! * wy;
                  accR[dstIdx] = accR[dstIdx]! + rowPremulR[dx]! * wy;
                  accG[dstIdx] = accG[dstIdx]! + rowPremulG[dx]! * wy;
                  accB[dstIdx] = accB[dstIdx]! + rowPremulB[dx]! * wy;
                  accA[dstIdx] = accA[dstIdx]! + rw;
                  accW[dstIdx] = accW[dstIdx]! + rw;
                }
              }
            }
          } else {
            if (accA === null) {
              accA = new Float32Array(accW);
            }
            for (let dx = 0; dx < dstWidth; dx += 1) {
              const start = xStarts[dx]!;
              const end = xEnds[dx]!;
              let pr = 0;
              let pg = 0;
              let pb = 0;
              let pa = 0;
              for (let t = start; t < end; t += 1) {
                const wx = tapWeight[t]!;
                const idx = srcRowBase + tapSrcByteOffset[t]!;
                const a = stripRgba[idx + 3]! / 255;
                pr += SRGB8_TO_LIN[stripRgba[idx]!]! * a * wx;
                pg += SRGB8_TO_LIN[stripRgba[idx + 1]!]! * a * wx;
                pb += SRGB8_TO_LIN[stripRgba[idx + 2]!]! * a * wx;
                pa += a * wx;
              }
              rowPremulR[dx] = pr;
              rowPremulG[dx] = pg;
              rowPremulB[dx] = pb;
              rowAlpha[dx] = pa;
            }
            for (let dy = dy0; dy <= dy1; dy += 1) {
              const wy = Math.max(0, Math.min(sy + 1, (dy + 1) * scaleY) - Math.max(sy, dy * scaleY));
              if (wy <= 0) continue;
              const dstRowBase = (dy - bandStart) * dstWidth;
              for (let dx = 0; dx < dstWidth; dx += 1) {
                const dstIdx = dstRowBase + dx;
                accR[dstIdx] = accR[dstIdx]! + rowPremulR[dx]! * wy;
                accG[dstIdx] = accG[dstIdx]! + rowPremulG[dx]! * wy;
                accB[dstIdx] = accB[dstIdx]! + rowPremulB[dx]! * wy;
                accA[dstIdx] = accA[dstIdx]! + rowAlpha[dx]! * wy;
                accW[dstIdx] = accW[dstIdx]! + xRowWeight[dx]! * wy;
              }
            }
          }
        }
      },
      finish(): Uint8Array<ArrayBuffer> {
        const out = new Uint8Array(dstPixels * 4);
        if (accA === null) {
          for (let i = 0; i < dstPixels; i += 1) {
            const w = accW[i]!;
            if (w <= 0) continue;
            const outIdx = i * 4;
            const invW = 1 / w;
            out[outIdx] = linToSrgb8(accR[i]! * invW);
            out[outIdx + 1] = linToSrgb8(accG[i]! * invW);
            out[outIdx + 2] = linToSrgb8(accB[i]! * invW);
            out[outIdx + 3] = 255;
          }
          return out;
        }
        for (let i = 0; i < dstPixels; i += 1) {
          const w = accW[i]!;
          const outIdx = i * 4;
          if (w <= 0) continue;
          const meanA = accA[i]! / w;
          const a8 = Math.round(Math.min(1, Math.max(0, meanA)) * 255);
          if (a8 === 0 || meanA <= 1e-6) {
            out[outIdx + 3] = 0;
            continue;
          }
          const invPremul = 1 / (meanA * w);
          out[outIdx] = linToSrgb8(accR[i]! * invPremul);
          out[outIdx + 1] = linToSrgb8(accG[i]! * invPremul);
          out[outIdx + 2] = linToSrgb8(accB[i]! * invPremul);
          out[outIdx + 3] = a8;
        }
        return out;
      },
    };
  };

  const buildChangePlan = (
    srcRgba: Uint8Array,
    candRgba: Uint8Array,
    reqW: number,
    reqH: number,
    docW: number,
    docH: number,
    zeroDeadzone: boolean,
  ): {
    readonly changeWeights: Float32Array;
    readonly detailWeights: Float32Array;
    readonly activeBounds: AreaEditRect | null;
  } => {
    const count = reqW * reqH;
    const rawMaxDiff = new Float32Array(count);
    const signedR = new Float32Array(count);
    const signedG = new Float32Array(count);
    const signedB = new Float32Array(count);
    const signedA = new Float32Array(count);
    const srcPercepY = new Float32Array(count);
    const candPercepY = new Float32Array(count);
    const histogram = new Uint32Array(256);
    let anyDiff = false;

    for (let i = 0; i < count; i += 1) {
      const idx = i * 4;
      const sr = srcRgba[idx]!;
      const sg = srcRgba[idx + 1]!;
      const sb = srcRgba[idx + 2]!;
      const sa = srcRgba[idx + 3]!;
      const cr = candRgba[idx]!;
      const cg = candRgba[idx + 1]!;
      const cb = candRgba[idx + 2]!;
      const ca = candRgba[idx + 3]!;
      const dr = cr - sr;
      const dg = cg - sg;
      const db = cb - sb;
      const da = ca - sa;
      const maxAbs = Math.max(Math.abs(dr), Math.abs(dg), Math.abs(db), Math.abs(da));
      if (maxAbs > 0) anyDiff = true;
      histogram[maxAbs] = histogram[maxAbs]! + 1;
      rawMaxDiff[i] = maxAbs / 255;
      signedR[i] = dr / 255;
      signedG[i] = dg / 255;
      signedB[i] = db / 255;
      signedA[i] = da / 255;
      srcPercepY[i] = Math.sqrt(Math.max(0, 0.2126 * SRGB8_TO_LIN[sr]! + 0.7152 * SRGB8_TO_LIN[sg]! + 0.0722 * SRGB8_TO_LIN[sb]!));
      candPercepY[i] = Math.sqrt(Math.max(0, 0.2126 * SRGB8_TO_LIN[cr]! + 0.7152 * SRGB8_TO_LIN[cg]! + 0.0722 * SRGB8_TO_LIN[cb]!));
    }

    if (!anyDiff) {
      return { changeWeights: new Float32Array(count), detailWeights: new Float32Array(count), activeBounds: null };
    }

    const q25Target = Math.floor(count * 0.25);
    let cumulative = 0;
    let q25Steps = 0;
    for (let step = 0; step < 256; step += 1) {
      cumulative += histogram[step]!;
      if (cumulative > q25Target) {
        q25Steps = step;
        break;
      }
    }

    const meanSignedR = boxMean3(signedR, reqW, reqH);
    const meanSignedG = boxMean3(signedG, reqW, reqH);
    const meanSignedB = boxMean3(signedB, reqW, reqH);
    const meanSignedA = boxMean3(signedA, reqW, reqH);

    const hasJitter = !zeroDeadzone && q25Steps > 0 && q25Steps <= 3;
    const deadzoneLow = zeroDeadzone || q25Steps === 0 || q25Steps > 3
      ? 0.5 / 255
      : Math.min(3.5 / 255, Math.max(1.5 / 255, (q25Steps * 1.75) / 255));
    const deadzoneHigh = deadzoneLow + (hasJitter ? 7.5 / 255 : 5.5 / 255);

    const initial = new Float32Array(count);
    for (let i = 0; i < count; i += 1) {
      const raw = rawMaxDiff[i]!;
      const meanAbs = Math.max(
        Math.abs(meanSignedR[i]!),
        Math.abs(meanSignedG[i]!),
        Math.abs(meanSignedB[i]!),
        Math.abs(meanSignedA[i]!),
      );
      if (raw === 0 && meanAbs === 0) continue;
      const sig = hasJitter ? Math.max(meanAbs, raw * 0.6) : Math.max(meanAbs, raw);
      if (sig <= deadzoneLow) continue;
      initial[i] = smoothstep(deadzoneLow, deadzoneHigh, sig);
    }

    const despeckled = new Float32Array(initial);
    if (hasJitter) {
      for (let y = 0; y < reqH; y += 1) {
        const row = y * reqW;
        for (let x = 0; x < reqW; x += 1) {
          if (initial[row + x]! <= 0 || rawMaxDiff[row + x]! >= 12 / 255) continue;
          let neighbors = 0;
          for (let dy = -1; dy <= 1; dy += 1) {
            const ny = y + dy;
            if (ny < 0 || ny >= reqH) continue;
            const nRow = ny * reqW;
            for (let dx = -1; dx <= 1; dx += 1) {
              if (dx === 0 && dy === 0) continue;
              const nx = x + dx;
              if (nx >= 0 && nx < reqW && initial[nRow + nx]! > 0.05) neighbors += 1;
            }
          }
          if (neighbors < 2) despeckled[row + x] = 0;
        }
      }
    }

    const dilated = new Float32Array(despeckled);
    for (let y = 0; y < reqH; y += 1) {
      const row = y * reqW;
      for (let x = 0; x < reqW; x += 1) {
        let best = despeckled[row + x]!;
        for (let dy = -1; dy <= 1; dy += 1) {
          const ny = y + dy;
          if (ny < 0 || ny >= reqH) continue;
          const nRow = ny * reqW;
          for (let dx = -1; dx <= 1; dx += 1) {
            const nx = x + dx;
            if (nx < 0 || nx >= reqW) continue;
            const nw = despeckled[nRow + nx]!;
            if (nw > 0.25 && nw * 0.85 > best) best = nw * 0.85;
          }
        }
        dilated[row + x] = best;
      }
    }

    const featherRadius = Math.max(2, Math.min(8, Math.round(Math.min(reqW, reqH) * 0.004)));
    const changeWeights = featherMask(dilated, reqW, reqH, featherRadius);
    const support = measureSupport(changeWeights, reqW, reqH);
    if (!support && !zeroDeadzone) {
      return buildChangePlan(srcRgba, candRgba, reqW, reqH, docW, docH, true);
    }

    const srcMeanY = boxMean3(srcPercepY, reqW, reqH);
    const candMeanY = boxMean3(candPercepY, reqW, reqH);
    const srcHigh = new Float32Array(count);
    const candHigh = new Float32Array(count);
    for (let i = 0; i < count; i += 1) {
      srcHigh[i] = srcPercepY[i]! - srcMeanY[i]!;
      candHigh[i] = candPercepY[i]! - candMeanY[i]!;
    }

    const rawDetail = new Float32Array(count);
    if (support) {
      const wyMin = Math.max(0, support.y - 1);
      const wyMax = Math.min(reqH - 1, support.y + support.height);
      const wxMin = Math.max(0, support.x - 1);
      const wxMax = Math.min(reqW - 1, support.x + support.width);
      for (let y = wyMin; y <= wyMax; y += 1) {
        const row = y * reqW;
        for (let x = wxMin; x <= wxMax; x += 1) {
          const idx = row + x;
          let vS = 0;
          let vC = 0;
          let cov = 0;
          for (let dy = -1; dy <= 1; dy += 1) {
            const ny = y + dy < 0 ? 0 : y + dy >= reqH ? reqH - 1 : y + dy;
            const nRow = ny * reqW;
            for (let dx = -1; dx <= 1; dx += 1) {
              const nx = x + dx < 0 ? 0 : x + dx >= reqW ? reqW - 1 : x + dx;
              const hs = srcHigh[nRow + nx]!;
              const hc = candHigh[nRow + nx]!;
              vS += hs * hs;
              vC += hc * hc;
              cov += hs * hc;
            }
          }
          const toneDelta = Math.abs(candMeanY[idx]! - srcMeanY[idx]!);
          const rawDelta = rawMaxDiff[idx]!;
          if (vS < 1e-4 && vC < 1e-4) {
            rawDetail[idx] = (1 - smoothstep(0.08, 0.25, rawDelta)) * (1 - smoothstep(0.18, 0.4, toneDelta));
          } else {
            const corr = cov > 0 ? cov / (Math.sqrt(vS * vC) + 1e-5) : 0;
            const ampRatio = Math.min(1, Math.sqrt((vC + 1e-6) / (vS + 1e-6)));
            rawDetail[idx] = smoothstep(0.45, 0.85, corr)
              * smoothstep(0.35, 0.8, ampRatio)
              * (1 - smoothstep(0.35, 0.7, toneDelta));
          }
        }
      }
    }
    const detailWeights = boxMean3(rawDetail, reqW, reqH);
    for (let i = 0; i < count; i++) {
      if (signedA[i] === 0 && Math.max(Math.abs(signedR[i]! - meanSignedR[i]!), Math.abs(signedG[i]! - meanSignedG[i]!), Math.abs(signedB[i]! - meanSignedB[i]!)) < 1.5 / 255) detailWeights[i] = 1;
    }

    let activeBounds: AreaEditRect | null = null;
    if (support) {
      const docScaleX = docW / reqW;
      const docScaleY = docH / reqH;
      const docX0 = Math.max(0, Math.floor((support.x - 1 + 0.5) * docScaleX - 0.5));
      const docY0 = Math.max(0, Math.floor((support.y - 1 + 0.5) * docScaleY - 0.5));
      const docX1 = Math.min(docW - 1, Math.ceil((support.x + support.width + 0.5) * docScaleX - 0.5));
      const docY1 = Math.min(docH - 1, Math.ceil((support.y + support.height + 0.5) * docScaleY - 0.5));
      if (docX1 >= docX0 && docY1 >= docY0) {
        activeBounds = { x: docX0, y: docY0, width: docX1 - docX0 + 1, height: docY1 - docY0 + 1 };
      }
    }
    return { changeWeights, detailWeights, activeBounds };
  };

  const cubicWeights = (t: number): readonly [number, number, number, number] => {
    const t2 = t * t;
    const t3 = t2 * t;
    return [-0.5 * t + t2 - 0.5 * t3, 1 - 2.5 * t2 + 1.5 * t3, 0.5 * t + 2 * t2 - 1.5 * t3, -0.5 * t2 + 0.5 * t3];
  };

  const createStripEvaluator = (
    srcRgba: Uint8Array,
    candRgba: Uint8Array,
    changeWeights: Float32Array,
    detailWeights: Float32Array,
    reqW: number,
    reqH: number,
    docW: number,
    docH: number,
    bounds: AreaEditRect,
  ) => {
    const count = reqW * reqH;
    const candPremulR = new Float32Array(count);
    const candPremulG = new Float32Array(count);
    const candPremulB = new Float32Array(count);
    const candAlpha = new Float32Array(count);
    const sourceR = new Float32Array(count);
    const sourceG = new Float32Array(count);
    const sourceB = new Float32Array(count);

    for (let i = 0; i < count; i += 1) {
      const idx = i * 4;
      const ca = candRgba[idx + 3]! / 255;
      candPremulR[i] = SRGB8_TO_LIN[candRgba[idx]!]! * ca;
      candPremulG[i] = SRGB8_TO_LIN[candRgba[idx + 1]!]! * ca;
      candPremulB[i] = SRGB8_TO_LIN[candRgba[idx + 2]!]! * ca;
      candAlpha[i] = ca;
      sourceR[i] = SRGB8_TO_LIN[srcRgba[idx]!]!;
      sourceG[i] = SRGB8_TO_LIN[srcRgba[idx + 1]!]!;
      sourceB[i] = SRGB8_TO_LIN[srcRgba[idx + 2]!]!;
    }

    const outW = bounds.width;
    const bx0Arr = new Int32Array(outW);
    const bx1Arr = new Int32Array(outW);
    const btxArr = new Float32Array(outW);
    const cxIdx = new Int32Array(outW * 4);
    const cxW = new Float32Array(outW * 4);
    const invDocScaleX = reqW / docW;
    const invDocScaleY = reqH / docH;

    for (let col = 0; col < outW; col += 1) {
      const docX = bounds.x + col;
      const u = (docX + 0.5) * invDocScaleX - 0.5;
      const cu = Math.max(0, Math.min(reqW - 1, u));
      const bx0 = Math.floor(cu);
      bx0Arr[col] = bx0;
      bx1Arr[col] = Math.min(reqW - 1, bx0 + 1);
      btxArr[col] = cu - bx0;

      const ix = Math.floor(u);
      const [w0, w1, w2, w3] = cubicWeights(u - ix);
      const base = col * 4;
      cxIdx[base] = Math.max(0, Math.min(reqW - 1, ix - 1));
      cxIdx[base + 1] = Math.max(0, Math.min(reqW - 1, ix));
      cxIdx[base + 2] = Math.max(0, Math.min(reqW - 1, ix + 1));
      cxIdx[base + 3] = Math.max(0, Math.min(reqW - 1, ix + 2));
      cxW[base] = w0;
      cxW[base + 1] = w1;
      cxW[base + 2] = w2;
      cxW[base + 3] = w3;
    }

    const vertR = new Float32Array(reqW);
    const vertG = new Float32Array(reqW);
    const vertB = new Float32Array(reqW);
    const vertA = new Float32Array(reqW);
    const vertSrcR = new Float32Array(reqW);
    const vertSrcG = new Float32Array(reqW);
    const vertSrcB = new Float32Array(reqW);
    const vertMask = new Float32Array(reqW);
    const vertDetail = new Float32Array(reqW);

    return (
      origStrip: Uint8Array,
      localStripY: number,
      stripHeight: number,
      overlayTarget: Uint8Array,
      compositedTarget: Uint8Array | null,
      dstRowStart: number,
    ) => {
      let opaqueOverlayEligible = true;
      let changedPixels = 0;
      let hasTransparentOverlayPixel = false;

      for (let row = 0; row < stripHeight; row += 1) {
        const docY = bounds.y + localStripY + row;
        const v = (docY + 0.5) * invDocScaleY - 0.5;
        const cv = Math.max(0, Math.min(reqH - 1, v));
        const by0 = Math.floor(cv);
        const by1 = Math.min(reqH - 1, by0 + 1);
        const bty = cv - by0;
        const invBty = 1 - bty;
        const bRow0 = by0 * reqW;
        const bRow1 = by1 * reqW;

        let rowHasActive = false;
        let rowHasDetail = false;
        for (let wx = 0; wx < reqW; wx += 1) {
          const mw = changeWeights[bRow0 + wx]! * invBty + changeWeights[bRow1 + wx]! * bty;
          vertMask[wx] = mw;
          if (mw > MASK_EPS) rowHasActive = true;
          const dw = detailWeights[bRow0 + wx]! * invBty + detailWeights[bRow1 + wx]! * bty;
          vertDetail[wx] = dw;
          if (dw > 0.01) rowHasDetail = true;
        }

        const stripRowBase = row * outW * 4;
        const dstRowBase = (dstRowStart + row) * outW * 4;
        if (!rowHasActive) {
          if (outW > 0) hasTransparentOverlayPixel = true;
          if (compositedTarget) {
            compositedTarget.set(origStrip.subarray(stripRowBase, stripRowBase + outW * 4), dstRowBase);
          }
          continue;
        }

        const iy = Math.floor(v);
        const [wy0, wy1, wy2, wy3] = cubicWeights(v - iy);
        const r0 = Math.max(0, Math.min(reqH - 1, iy - 1)) * reqW;
        const r1 = Math.max(0, Math.min(reqH - 1, iy)) * reqW;
        const r2 = Math.max(0, Math.min(reqH - 1, iy + 1)) * reqW;
        const r3 = Math.max(0, Math.min(reqH - 1, iy + 2)) * reqW;

        for (let wx = 0; wx < reqW; wx += 1) {
          const i0 = r0 + wx;
          const i1 = r1 + wx;
          const i2 = r2 + wx;
          const i3 = r3 + wx;

          let v0 = candPremulR[i0]!; let v1 = candPremulR[i1]!; let v2 = candPremulR[i2]!; let v3 = candPremulR[i3]!;
          let raw = v0 * wy0 + v1 * wy1 + v2 * wy2 + v3 * wy3;
          let lo = v0 < v1 ? v0 : v1; if (v2 < lo) lo = v2; if (v3 < lo) lo = v3;
          let hi = v0 > v1 ? v0 : v1; if (v2 > hi) hi = v2; if (v3 > hi) hi = v3;
          vertR[wx] = raw < lo ? lo : raw > hi ? hi : raw;

          v0 = candPremulG[i0]!; v1 = candPremulG[i1]!; v2 = candPremulG[i2]!; v3 = candPremulG[i3]!;
          raw = v0 * wy0 + v1 * wy1 + v2 * wy2 + v3 * wy3;
          lo = v0 < v1 ? v0 : v1; if (v2 < lo) lo = v2; if (v3 < lo) lo = v3;
          hi = v0 > v1 ? v0 : v1; if (v2 > hi) hi = v2; if (v3 > hi) hi = v3;
          vertG[wx] = raw < lo ? lo : raw > hi ? hi : raw;

          v0 = candPremulB[i0]!; v1 = candPremulB[i1]!; v2 = candPremulB[i2]!; v3 = candPremulB[i3]!;
          raw = v0 * wy0 + v1 * wy1 + v2 * wy2 + v3 * wy3;
          lo = v0 < v1 ? v0 : v1; if (v2 < lo) lo = v2; if (v3 < lo) lo = v3;
          hi = v0 > v1 ? v0 : v1; if (v2 > hi) hi = v2; if (v3 > hi) hi = v3;
          vertB[wx] = raw < lo ? lo : raw > hi ? hi : raw;

          v0 = candAlpha[i0]!; v1 = candAlpha[i1]!; v2 = candAlpha[i2]!; v3 = candAlpha[i3]!;
          raw = v0 * wy0 + v1 * wy1 + v2 * wy2 + v3 * wy3;
          lo = v0 < v1 ? v0 : v1; if (v2 < lo) lo = v2; if (v3 < lo) lo = v3;
          hi = v0 > v1 ? v0 : v1; if (v2 > hi) hi = v2; if (v3 > hi) hi = v3;
          vertA[wx] = raw < lo ? lo : raw > hi ? hi : raw;
        }
        if (rowHasDetail) {
          for (let wx = 0; wx < reqW; wx += 1) {
            const i0 = r0 + wx;
            const i1 = r1 + wx;
            const i2 = r2 + wx;
            const i3 = r3 + wx;

            let v0 = sourceR[i0]!; let v1 = sourceR[i1]!; let v2 = sourceR[i2]!; let v3 = sourceR[i3]!;
            let raw = v0 * wy0 + v1 * wy1 + v2 * wy2 + v3 * wy3;
            let lo = v0 < v1 ? v0 : v1; if (v2 < lo) lo = v2; if (v3 < lo) lo = v3;
            let hi = v0 > v1 ? v0 : v1; if (v2 > hi) hi = v2; if (v3 > hi) hi = v3;
            vertSrcR[wx] = raw < lo ? lo : raw > hi ? hi : raw;

            v0 = sourceG[i0]!; v1 = sourceG[i1]!; v2 = sourceG[i2]!; v3 = sourceG[i3]!;
            raw = v0 * wy0 + v1 * wy1 + v2 * wy2 + v3 * wy3;
            lo = v0 < v1 ? v0 : v1; if (v2 < lo) lo = v2; if (v3 < lo) lo = v3;
            hi = v0 > v1 ? v0 : v1; if (v2 > hi) hi = v2; if (v3 > hi) hi = v3;
            vertSrcG[wx] = raw < lo ? lo : raw > hi ? hi : raw;

            v0 = sourceB[i0]!; v1 = sourceB[i1]!; v2 = sourceB[i2]!; v3 = sourceB[i3]!;
            raw = v0 * wy0 + v1 * wy1 + v2 * wy2 + v3 * wy3;
            lo = v0 < v1 ? v0 : v1; if (v2 < lo) lo = v2; if (v3 < lo) lo = v3;
            hi = v0 > v1 ? v0 : v1; if (v2 > hi) hi = v2; if (v3 > hi) hi = v3;
            vertSrcB[wx] = raw < lo ? lo : raw > hi ? hi : raw;
          }
        }

        for (let col = 0; col < outW; col += 1) {
          const sIdx = stripRowBase + col * 4;
          const dIdx = dstRowBase + col * 4;
          const origR = origStrip[sIdx]!;
          const origG = origStrip[sIdx + 1]!;
          const origB = origStrip[sIdx + 2]!;
          const origA = origStrip[sIdx + 3]!;

          const bx0 = bx0Arr[col]!;
          const bx1 = bx1Arr[col]!;
          const btx = btxArr[col]!;
          const rawW = vertMask[bx0]! * (1 - btx) + vertMask[bx1]! * btx;

          if (rawW <= MASK_EPS) {
            hasTransparentOverlayPixel = true;
            if (compositedTarget) {
              compositedTarget[dIdx] = origR;
              compositedTarget[dIdx + 1] = origG;
              compositedTarget[dIdx + 2] = origB;
              compositedTarget[dIdx + 3] = origA;
            }
            continue;
          }

          const weight = rawW >= 1 - MASK_EPS ? 1 : rawW;
          const base = col * 4;
          const c0 = cxIdx[base]!;
          const c1 = cxIdx[base + 1]!;
          const c2 = cxIdx[base + 2]!;
          const c3 = cxIdx[base + 3]!;
          const cw0 = cxW[base]!;
          const cw1 = cxW[base + 1]!;
          const cw2 = cxW[base + 2]!;
          const cw3 = cxW[base + 3]!;

          let v0 = vertR[c0]!; let v1 = vertR[c1]!; let v2 = vertR[c2]!; let v3 = vertR[c3]!;
          let raw = v0 * cw0 + v1 * cw1 + v2 * cw2 + v3 * cw3;
          let lo = v0 < v1 ? v0 : v1; if (v2 < lo) lo = v2; if (v3 < lo) lo = v3;
          let hi = v0 > v1 ? v0 : v1; if (v2 > hi) hi = v2; if (v3 > hi) hi = v3;
          let cPremulR = raw < lo ? lo : raw > hi ? hi : raw;

          v0 = vertG[c0]!; v1 = vertG[c1]!; v2 = vertG[c2]!; v3 = vertG[c3]!;
          raw = v0 * cw0 + v1 * cw1 + v2 * cw2 + v3 * cw3;
          lo = v0 < v1 ? v0 : v1; if (v2 < lo) lo = v2; if (v3 < lo) lo = v3;
          hi = v0 > v1 ? v0 : v1; if (v2 > hi) hi = v2; if (v3 > hi) hi = v3;
          let cPremulG = raw < lo ? lo : raw > hi ? hi : raw;

          v0 = vertB[c0]!; v1 = vertB[c1]!; v2 = vertB[c2]!; v3 = vertB[c3]!;
          raw = v0 * cw0 + v1 * cw1 + v2 * cw2 + v3 * cw3;
          lo = v0 < v1 ? v0 : v1; if (v2 < lo) lo = v2; if (v3 < lo) lo = v3;
          hi = v0 > v1 ? v0 : v1; if (v2 > hi) hi = v2; if (v3 > hi) hi = v3;
          let cPremulB = raw < lo ? lo : raw > hi ? hi : raw;

          v0 = vertA[c0]!; v1 = vertA[c1]!; v2 = vertA[c2]!; v3 = vertA[c3]!;
          raw = v0 * cw0 + v1 * cw1 + v2 * cw2 + v3 * cw3;
          lo = v0 < v1 ? v0 : v1; if (v2 < lo) lo = v2; if (v3 < lo) lo = v3;
          hi = v0 > v1 ? v0 : v1; if (v2 > hi) hi = v2; if (v3 > hi) hi = v3;
          const clampedA = raw < lo ? lo : raw > hi ? hi : raw;
          const cAlpha = clampedA <= 0 ? 0 : clampedA >= 1 ? 1 : clampedA;

          if (rowHasDetail && cAlpha > 1e-5 && origA > 0) {
            const detailTau = vertDetail[bx0]! * (1 - btx) + vertDetail[bx1]! * btx;
            if (detailTau > 0.01) {
              // Transfer each native colour channel, so chromatic texture survives alongside luminance detail.
              v0 = vertSrcR[c0]!; v1 = vertSrcR[c1]!; v2 = vertSrcR[c2]!; v3 = vertSrcR[c3]!;
              raw = v0 * cw0 + v1 * cw1 + v2 * cw2 + v3 * cw3;
              lo = v0 < v1 ? v0 : v1; if (v2 < lo) lo = v2; if (v3 < lo) lo = v3;
              hi = v0 > v1 ? v0 : v1; if (v2 > hi) hi = v2; if (v3 > hi) hi = v3;
              const lowR = raw < lo ? lo : raw > hi ? hi : raw;

              v0 = vertSrcG[c0]!; v1 = vertSrcG[c1]!; v2 = vertSrcG[c2]!; v3 = vertSrcG[c3]!;
              raw = v0 * cw0 + v1 * cw1 + v2 * cw2 + v3 * cw3;
              lo = v0 < v1 ? v0 : v1; if (v2 < lo) lo = v2; if (v3 < lo) lo = v3;
              hi = v0 > v1 ? v0 : v1; if (v2 > hi) hi = v2; if (v3 > hi) hi = v3;
              const lowG = raw < lo ? lo : raw > hi ? hi : raw;

              v0 = vertSrcB[c0]!; v1 = vertSrcB[c1]!; v2 = vertSrcB[c2]!; v3 = vertSrcB[c3]!;
              raw = v0 * cw0 + v1 * cw1 + v2 * cw2 + v3 * cw3;
              lo = v0 < v1 ? v0 : v1; if (v2 < lo) lo = v2; if (v3 < lo) lo = v3;
              hi = v0 > v1 ? v0 : v1; if (v2 > hi) hi = v2; if (v3 > hi) hi = v3;
              const lowB = raw < lo ? lo : raw > hi ? hi : raw;

              cPremulR = Math.min(cAlpha, Math.max(0, cPremulR + (SRGB8_TO_LIN[origR]! - lowR) * detailTau * cAlpha));
              cPremulG = Math.min(cAlpha, Math.max(0, cPremulG + (SRGB8_TO_LIN[origG]! - lowG) * detailTau * cAlpha));
              cPremulB = Math.min(cAlpha, Math.max(0, cPremulB + (SRGB8_TO_LIN[origB]! - lowB) * detailTau * cAlpha));
            }
          }

          let outR = 0;
          let outG = 0;
          let outB = 0;
          let outA = 0;
          if (weight >= 1) {
            outA = Math.round(cAlpha * 255);
            if (outA > 0 && cAlpha > 1e-6) {
              const invA = 1 / cAlpha;
              outR = linToSrgb8(cPremulR * invA);
              outG = linToSrgb8(cPremulG * invA);
              outB = linToSrgb8(cPremulB * invA);
            }
          } else {
            const invW = 1 - weight;
            const oAlpha = origA / 255;
            const blendA = invW * oAlpha + weight * cAlpha;
            outA = Math.round(Math.min(1, Math.max(0, blendA)) * 255);
            if (outA > 0 && blendA > 1e-6) {
              const invBlendA = 1 / blendA;
              outR = linToSrgb8((invW * SRGB8_TO_LIN[origR]! * oAlpha + weight * cPremulR) * invBlendA);
              outG = linToSrgb8((invW * SRGB8_TO_LIN[origG]! * oAlpha + weight * cPremulG) * invBlendA);
              outB = linToSrgb8((invW * SRGB8_TO_LIN[origB]! * oAlpha + weight * cPremulB) * invBlendA);
            }
          }

          if (compositedTarget) {
            compositedTarget[dIdx] = outR;
            compositedTarget[dIdx + 1] = outG;
            compositedTarget[dIdx + 2] = outB;
            compositedTarget[dIdx + 3] = outA;
          }
          if (origA !== 255 || outA !== 255) {
            opaqueOverlayEligible = false;
            hasTransparentOverlayPixel = true;
          } else {
            overlayTarget[dIdx] = outR;
            overlayTarget[dIdx + 1] = outG;
            overlayTarget[dIdx + 2] = outB;
            overlayTarget[dIdx + 3] = 255;
          }
          if (outR !== origR || outG !== origG || outB !== origB || outA !== origA) {
            changedPixels += 1;
          }
        }
      }

      // Untouched pixels (`rawW <= MASK_EPS`) are copied verbatim into `compositedTarget`
      // and left zeroed in freshly allocated `overlayTarget`, so outside-feather delta is 0 by construction.
      return {
        opaqueOverlayEligible,
        outsideFeatherMaxDelta: 0,
        changedPixels,
        hasTransparentOverlayPixel,
      };
    };
  };

  let downsamplers: ReturnType<typeof createDownsampler>[] = [];
  let compositeSession: {
    readonly docW: number;
    readonly docH: number;
    readonly bounds: AreaEditRect;
    readonly fullDocument: boolean;
    readonly compositedFull: Uint8Array<ArrayBuffer> | null;
    readonly overlayOut: Uint8Array<ArrayBuffer>;
    opaqueOverlayEligible: boolean;
    outsideFeatherMaxDelta: number;
    changedPixels: number;
    readonly runStrip: (origStrip: Uint8Array, localStripY: number, stripHeight: number) => void;
  } | null = null;
  let stripWorkerSession: {
    readonly outW: number;
    readonly fullDocument: boolean;
    readonly evaluate: ReturnType<typeof createStripEvaluator>;
  } | null = null;

  scope.onmessage = (event) => {
    const msg = event.data as WorkerRequestMessage;
    try {
      if (msg.kind === 'initDownsample') {
        downsamplers = msg.targets.map(target =>
          createDownsampler(msg.srcWidth, msg.srcHeight, target.width, target.height, target.dyStart, target.dyEnd),
        );
        const res: WorkerResponseMessage = { kind: 'downsampleReady' };
        scope.postMessage(res);
        return;
      }
      if (msg.kind === 'pushDownsampleStrip') {
        const strip = new Uint8Array(msg.buffer);
        for (const ds of downsamplers) ds.push(strip, msg.stripY, msg.stripHeight);
        const res: WorkerResponseMessage = { kind: 'downsampleStripAck' };
        scope.postMessage(res);
        return;
      }
      if (msg.kind === 'finishDownsample') {
        const buffers = downsamplers.map(ds => ds.finish().buffer);
        downsamplers = [];
        const res: WorkerResponseMessage = { kind: 'downsampleDone', buffers };
        scope.postMessage(res, buffers);
        return;
      }
      if (msg.kind === 'computeChangePlan') {
        const srcRgba = new Uint8Array(msg.sourceBuffer);
        const candRgba = new Uint8Array(msg.candidateBuffer);
        const plan = buildChangePlan(srcRgba, candRgba, msg.requestWidth, msg.requestHeight, msg.documentWidth, msg.documentHeight, false);
        const cwBuf = plan.changeWeights.buffer as ArrayBuffer;
        const dwBuf = plan.detailWeights.buffer as ArrayBuffer;
        const res: WorkerResponseMessage = {
          kind: 'changePlanReady',
          changeWeightsBuffer: cwBuf,
          detailWeightsBuffer: dwBuf,
          activeBounds: plan.activeBounds,
        };
        scope.postMessage(res, [cwBuf, dwBuf]);
        return;
      }
      if (msg.kind === 'initStripWorker') {
        const evaluate = createStripEvaluator(
          new Uint8Array(msg.sourceBuffer),
          new Uint8Array(msg.candidateBuffer),
          new Float32Array(msg.changeWeightsBuffer),
          new Float32Array(msg.detailWeightsBuffer),
          msg.requestWidth,
          msg.requestHeight,
          msg.documentWidth,
          msg.documentHeight,
          msg.bounds,
        );
        stripWorkerSession = {
          outW: msg.bounds.width,
          fullDocument: msg.fullDocument,
          evaluate,
        };
        const res: WorkerResponseMessage = { kind: 'stripWorkerReady' };
        scope.postMessage(res);
        return;
      }
      if (msg.kind === 'processCompositeStrip') {
        if (!stripWorkerSession) throw new Error('Strip worker session is not initialized.');
        const stripBytes = stripWorkerSession.outW * msg.stripHeight * 4;
        const overlayStrip = new Uint8Array(stripBytes);
        const compositedStrip = stripWorkerSession.fullDocument ? new Uint8Array(stripBytes) : null;
        const stats = stripWorkerSession.evaluate(
          new Uint8Array(msg.buffer),
          msg.localStripY,
          msg.stripHeight,
          overlayStrip,
          compositedStrip,
          0,
        );
        // `overlayStrip` is freshly zero-allocated and only written when `origA === 255 && outA === 255`
        // with `alpha = 255`, so every pixel is either `[0,0,0,0]` or opaque whenever `opaqueOverlayEligible` holds.
        const sparseOverlayValid = stats.opaqueOverlayEligible;
        const transfer: Transferable[] = compositedStrip
          ? [overlayStrip.buffer, compositedStrip.buffer]
          : [overlayStrip.buffer];
        const res: WorkerResponseMessage = {
          kind: 'stripProcessed',
          localStripY: msg.localStripY,
          stripHeight: msg.stripHeight,
          overlayBuffer: overlayStrip.buffer,
          compositedBuffer: compositedStrip ? compositedStrip.buffer : null,
          opaqueOverlayEligible: stats.opaqueOverlayEligible,
          outsideFeatherMaxDelta: stats.outsideFeatherMaxDelta,
          changedPixels: stats.changedPixels,
          hasTransparentOverlayPixel: stats.hasTransparentOverlayPixel,
          sparseOverlayValid,
        };
        scope.postMessage(res, transfer);
        return;
      }
      if (msg.kind === 'initComposite') {
        const srcRgba = new Uint8Array(msg.sourceBuffer);
        const candRgba = new Uint8Array(msg.candidateBuffer);
        const plan = buildChangePlan(srcRgba, candRgba, msg.requestWidth, msg.requestHeight, msg.documentWidth, msg.documentHeight, false);
        if (!plan.activeBounds) {
          compositeSession = null;
          const res: WorkerResponseMessage = { kind: 'compositeReady', bounds: null, fullDocument: false };
          scope.postMessage(res);
          return;
        }
        const fullDocument = Boolean(msg.forceFullDocument)
          || (plan.activeBounds.width === msg.documentWidth && plan.activeBounds.height === msg.documentHeight);
        const bounds: AreaEditRect = fullDocument
          ? { x: 0, y: 0, width: msg.documentWidth, height: msg.documentHeight }
          : plan.activeBounds;

        const evaluate = createStripEvaluator(
          srcRgba,
          candRgba,
          plan.changeWeights,
          plan.detailWeights,
          msg.requestWidth,
          msg.requestHeight,
          msg.documentWidth,
          msg.documentHeight,
          bounds,
        );
        const totalOutBytes = bounds.width * bounds.height * 4;
        const overlayOut = new Uint8Array(totalOutBytes);
        const compositedFull = fullDocument ? new Uint8Array(totalOutBytes) : null;

        const session = {
          docW: msg.documentWidth,
          docH: msg.documentHeight,
          bounds,
          fullDocument,
          compositedFull,
          overlayOut,
          opaqueOverlayEligible: !msg.forceFullDocument,
          outsideFeatherMaxDelta: 0,
          changedPixels: 0,
          runStrip(origStrip: Uint8Array, localStripY: number, stripHeight: number) {
            const stats = evaluate(origStrip, localStripY, stripHeight, overlayOut, compositedFull, localStripY);
            if (!stats.opaqueOverlayEligible) session.opaqueOverlayEligible = false;
            if (stats.outsideFeatherMaxDelta > session.outsideFeatherMaxDelta) {
              session.outsideFeatherMaxDelta = stats.outsideFeatherMaxDelta;
            }
            session.changedPixels += stats.changedPixels;
          },
        };
        compositeSession = session;
        const res: WorkerResponseMessage = { kind: 'compositeReady', bounds, fullDocument };
        scope.postMessage(res);
        return;
      }
      if (msg.kind === 'pushCompositeStrip') {
        if (!compositeSession) throw new Error('Composite session is not initialized.');
        compositeSession.runStrip(new Uint8Array(msg.buffer), msg.localStripY, msg.stripHeight);
        const res: WorkerResponseMessage = {
          kind: 'compositeStripAck',
          opaqueOverlayEligible: compositeSession.opaqueOverlayEligible,
          outsideFeatherMaxDelta: compositeSession.outsideFeatherMaxDelta,
        };
        scope.postMessage(res);
        return;
      }
      if (msg.kind === 'finishComposite') {
        if (!compositeSession) throw new Error('Composite session is not initialized.');
        const session = compositeSession;
        compositeSession = null;
        if (session.opaqueOverlayEligible && session.changedPixels > 0) {
          const isSubDoc = session.bounds.width < session.docW || session.bounds.height < session.docH;
          let hasTransparent = false;
          if (!isSubDoc) {
            for (let i = 3; i < session.overlayOut.length; i += 4) {
              if (session.overlayOut[i] === 0) {
                hasTransparent = true;
                break;
              }
            }
          }
          if (isSubDoc || hasTransparent) {
            const buffer = session.overlayOut.buffer;
            const res: WorkerResponseMessage = {
              kind: 'compositeDone',
              bounds: session.bounds,
              buffer,
              form: 'overlay',
              outsideFeatherMaxDelta: session.outsideFeatherMaxDelta,
              changedPixels: session.changedPixels,
            };
            scope.postMessage(res, [buffer]);
            return;
          }
        }
        if (!session.compositedFull) {
          throw new Error('Transparent change requires full-document replacement pass.');
        }
        const buffer = session.compositedFull.buffer;
        const res: WorkerResponseMessage = {
          kind: 'compositeDone',
          bounds: session.bounds,
          buffer,
          form: 'replacement',
          outsideFeatherMaxDelta: session.outsideFeatherMaxDelta,
          changedPixels: session.changedPixels,
        };
        scope.postMessage(res, [buffer]);
      }
    } catch (error) {
      const res: WorkerResponseMessage = {
        kind: 'error',
        message: error instanceof Error ? error.message : 'Worker operation failed.',
      };
      scope.postMessage(res);
    }
  };
}

// ── 3. Inline Worker Pool and Strip Downsampling ──────────────────────────────

const DEFAULT_STRIP_ROWS = 512;
const DEFAULT_COMPOSITE_STRIP_ROWS = 256;
const MAX_DOWNSAMPLE_WORKERS = 8;
const MAX_DOWNSAMPLE_INFLIGHT_BYTES = 64 * 1024 * 1024;
const MAX_COMPOSITE_WORKERS = 6;
const COMPOSITE_WORKER_CEILING = 16;

/** Parallel strip downsampling scales up to 8 workers, leaving one thread for the page. */
export function downsampleWorkerCap(hardwareThreads: number): number {
  return Math.min(MAX_DOWNSAMPLE_WORKERS, Math.max(1, hardwareThreads - 1));
}

/** Two cores stay with the page; never fewer workers than the old six-worker rule gave. */
export function compositeWorkerCap(hardwareThreads: number): number {
  return Math.max(
    Math.min(MAX_COMPOSITE_WORKERS, Math.max(2, hardwareThreads - 1)),
    Math.min(COMPOSITE_WORKER_CEILING, Math.max(2, hardwareThreads - 2)),
  );
}

function yieldToEventLoop(): Promise<void> {
  if (typeof MessageChannel !== 'undefined') {
    return new Promise<void>(resolve => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        channel.port1.onmessage = null;
        resolve();
      };
      channel.port2.postMessage(null);
    });
  }
  return new Promise<void>(resolve => {
    setTimeout(resolve, 0);
  });
}

interface InlineWorkerHandle {
  request(message: WorkerRequestMessage, transfer?: Transferable[]): Promise<WorkerResponseMessage>;
  dispose(): void;
}

interface InlineWorkerPool {
  spawn(): InlineWorkerHandle | null;
  disposeAll(): void;
}

function tryCreateInlineWorkerPool(signal: AbortSignal): InlineWorkerPool | null {
  if (
    typeof Worker === 'undefined'
    || typeof Blob === 'undefined'
    || typeof URL === 'undefined'
    || typeof URL.createObjectURL !== 'function'
  ) {
    return null;
  }
  // jsdom stubs `URL.createObjectURL` in unit tests without implementing `Worker`.
  let blobUrl: string | null = null;
  try {
    const script = `(${wholePhotoScaleWorkerScope.toString()})(self);`;
    blobUrl = URL.createObjectURL(new Blob([script], { type: 'text/javascript' }));
    if (!blobUrl.startsWith('blob:')) {
      URL.revokeObjectURL(blobUrl);
      return null;
    }
  } catch {
    if (blobUrl) {
      try { URL.revokeObjectURL(blobUrl); } catch { /* Ignore cleanup failure on unsupported Worker stub. */ }
    }
    return null;
  }

  let poolDisposed = false;
  const handles: InlineWorkerHandle[] = [];

  const disposeAll = () => {
    if (poolDisposed) return;
    poolDisposed = true;
    signal.removeEventListener('abort', onAbort);
    for (const handle of handles) handle.dispose();
    handles.length = 0;
    if (blobUrl) {
      try { URL.revokeObjectURL(blobUrl); } catch { /* Revoke is idempotent. */ }
      blobUrl = null;
    }
  };
  const onAbort = () => disposeAll();
  signal.addEventListener('abort', onAbort, { once: true });

  return {
    spawn() {
      if (poolDisposed || signal.aborted || !blobUrl) return null;
      let worker: Worker;
      try {
        worker = new Worker(blobUrl);
      } catch {
        return null;
      }
      let disposed = false;
      let pendingReject: ((reason: Error) => void) | null = null;
      const dispose = () => {
        if (disposed) return;
        disposed = true;
        try { worker.terminate(); } catch { /* Terminate is idempotent. */ }
        if (pendingReject) {
          const reject = pendingReject;
          pendingReject = null;
          reject(new Error('Aborted.'));
        }
      };
      const handle: InlineWorkerHandle = {
        request(message, transfer = []) {
          if (disposed || poolDisposed || signal.aborted) return Promise.reject(new Error('Aborted.'));
          return new Promise<WorkerResponseMessage>((resolve, reject) => {
            pendingReject = reject;
            worker.onmessage = (event: MessageEvent<WorkerResponseMessage>) => {
              pendingReject = null;
              if (event.data.kind === 'error') {
                reject(new Error(event.data.message));
              } else {
                resolve(event.data);
              }
            };
            worker.onerror = () => {
              pendingReject = null;
              reject(new Error('Inline worker execution error.'));
            };
            worker.postMessage(message, transfer);
          });
        },
        dispose,
      };
      handles.push(handle);
      return handle;
    },
    disposeAll,
  };
}

function toTransferableArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function toStripTransferableBuffer(bytes: Uint8Array, allowOwnedTransfer: boolean): ArrayBuffer {
  if (allowOwnedTransfer && bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength && bytes.buffer instanceof ArrayBuffer) {
    return bytes.buffer;
  }
  return toTransferableArrayBuffer(bytes);
}

/**
 * Downsamples a large document into one or more target sizes strip-by-strip without blocking the main thread
 * or allocating a monolithic full-document RGBA8 buffer.
 */
export async function downsampleWholePhotoStripsAsync(options: {
  readonly srcWidth: number;
  readonly srcHeight: number;
  readonly targets: readonly DownsampleTargetSpec[];
  readonly readStrip: (stripY: number, stripHeight: number) => Uint8Array | Promise<Uint8Array>;
  readonly signal: AbortSignal;
  readonly stripRows?: number;
  readonly transferStripBuffers?: boolean;
}): Promise<readonly Uint8Array[] | null> {
  const preparationStart = performance.now();
  try {
    const { srcWidth, srcHeight, targets, readStrip, signal, stripRows = DEFAULT_STRIP_ROWS } = options;
    if (signal.aborted || targets.length === 0) return null;

    const pool = tryCreateInlineWorkerPool(signal);
    if (pool) {
      try {
        const maxTargetHeight = targets.reduce((best, target) => Math.max(best, target.height), 0);
        const hardwareThreads = typeof navigator !== 'undefined' && navigator.hardwareConcurrency > 0
          ? navigator.hardwareConcurrency
          : 4;
        const desiredWorkers = Math.max(1, Math.min(downsampleWorkerCap(hardwareThreads), maxTargetHeight));
        const active: InlineWorkerHandle[] = [];
        for (let i = 0; i < desiredWorkers; i += 1) {
          const worker = pool.spawn();
          if (!worker) break;
          active.push(worker);
        }
        if (active.length === 0) throw new Error('Downsample worker unavailable.');
        const workerCount = active.length;

        // Partition each target into non-overlapping `dy` bands across workers so every output row
        // accumulates all contributing source rows in exact ascending order on one worker (zero merge drift).
        const workerBands = active.map((_worker, w) => {
          const targetBands = targets.map(target => {
            const dyStart = Math.floor((w * target.height) / workerCount);
            const dyEnd = Math.floor(((w + 1) * target.height) / workerCount);
            return { width: target.width, height: target.height, dyStart, dyEnd };
          });
          let minSy = srcHeight;
          let maxSy = 0;
          for (const band of targetBands) {
            if (band.dyEnd <= band.dyStart) continue;
            const scaleY = srcHeight / band.height;
            // Pad by 1 source row on each side so floating-point boundary rounding never drops a contributing row.
            const tMin = Math.max(0, Math.floor(band.dyStart * scaleY) - 1);
            const tMax = Math.min(srcHeight, Math.ceil(band.dyEnd * scaleY) + 1);
            if (tMin < minSy) minSy = tMin;
            if (tMax > maxSy) maxSy = tMax;
          }
          return { targetBands, minSy, maxSy };
        });

        await Promise.all(
          active.map((worker, w) =>
            worker.request({ kind: 'initDownsample', srcWidth, srcHeight, targets: workerBands[w]!.targetBands }),
          ),
        );

        const rowStride = srcWidth * 4;
        // Serialize requests per worker (`InlineWorkerHandle.request` holds one callback per worker) while
        // running distinct `dy`-band workers concurrently within a bounded in-flight byte budget.
        const workerChains: Promise<void>[] = active.map(() => Promise.resolve());
        const inFlightTasks = new Set<Promise<void>>();
        let inFlightBytes = 0;
        let workerFailure = null as unknown;

        const enqueueStrip = (w: number, sy: number, sh: number, buffer: ArrayBuffer) => {
          const byteLen = buffer.byteLength;
          inFlightBytes += byteLen;
          const next = workerChains[w]!.then(async () => {
            if (signal.aborted || workerFailure !== null) return;
            const res = await active[w]!.request(
              { kind: 'pushDownsampleStrip', stripY: sy, stripHeight: sh, buffer },
              [buffer],
            );
            if (res.kind !== 'downsampleStripAck') {
              throw new Error('Unexpected downsample strip ack.');
            }
          });
          const tracked = next
            .catch(err => {
              if (workerFailure === null) workerFailure = err;
            })
            .finally(() => {
              inFlightBytes -= byteLen;
              inFlightTasks.delete(tracked);
            });
          workerChains[w] = tracked;
          inFlightTasks.add(tracked);
        };

        const read = async (stripY: number) => {
          const readStart = performance.now();
          const strip = await readStrip(stripY, Math.min(stripRows, srcHeight - stripY));
          if (import.meta.env.DEV) performance.measure('general-image:capture-read', { start: readStart, end: performance.now() });
          return strip;
        };

        let nextRead = read(0) as Promise<Uint8Array> | null;
        for (let stripY = 0; stripY < srcHeight; stripY += stripRows) {
          if (signal.aborted || workerFailure !== null) break;
          const strip = await (nextRead ?? read(stripY));
          nextRead = null;
          if (signal.aborted || workerFailure !== null) break;
          const stripHeight = Math.min(stripRows, srcHeight - stripY);
          const stripEnd = stripY + stripHeight;

          const overlapping: { w: number; ovY0: number; ovY1: number }[] = [];
          for (let w = 0; w < workerCount; w += 1) {
            const band = workerBands[w]!;
            if (band.maxSy <= stripY || band.minSy >= stripEnd) continue;
            overlapping.push({
              w,
              ovY0: Math.max(stripY, band.minSy),
              ovY1: Math.min(stripEnd, band.maxSy),
            });
          }

          if (overlapping.length > 0) {
            const canTransferOwned = options.transferStripBuffers === true
              && strip.byteOffset === 0
              && strip.byteLength === strip.buffer.byteLength
              && strip.buffer instanceof ArrayBuffer;

            if (canTransferOwned) {
              // Slice smaller boundary overlaps first so `strip` is never read after transferring its buffer to `owner`.
              let ownerIdx = 0;
              let ownerRows = overlapping[0]!.ovY1 - overlapping[0]!.ovY0;
              for (let i = 1; i < overlapping.length; i += 1) {
                const rows = overlapping[i]!.ovY1 - overlapping[i]!.ovY0;
                if (rows > ownerRows) {
                  ownerRows = rows;
                  ownerIdx = i;
                }
              }
              for (let i = 0; i < overlapping.length; i += 1) {
                if (i === ownerIdx) continue;
                const item = overlapping[i]!;
                const sliceStart = (item.ovY0 - stripY) * rowStride;
                const sliceEnd = (item.ovY1 - stripY) * rowStride;
                const copy = new Uint8Array(sliceEnd - sliceStart);
                copy.set(strip.subarray(sliceStart, sliceEnd));
                enqueueStrip(item.w, item.ovY0, item.ovY1 - item.ovY0, copy.buffer);
              }
              const owner = overlapping[ownerIdx]!;
              enqueueStrip(owner.w, stripY, stripHeight, strip.buffer);
            } else {
              for (const item of overlapping) {
                const sliceStart = (item.ovY0 - stripY) * rowStride;
                const sliceEnd = (item.ovY1 - stripY) * rowStride;
                const copy = new Uint8Array(sliceEnd - sliceStart);
                copy.set(strip.subarray(sliceStart, sliceEnd));
                enqueueStrip(item.w, item.ovY0, item.ovY1 - item.ovY0, copy.buffer);
              }
            }
          }

          while (inFlightBytes >= MAX_DOWNSAMPLE_INFLIGHT_BYTES && inFlightTasks.size > 0 && !signal.aborted && workerFailure === null) {
            await Promise.race(inFlightTasks);
          }
          if (stripEnd < srcHeight && !signal.aborted && workerFailure === null) {
            nextRead = read(stripEnd);
            void nextRead.catch(() => undefined);
          }
        }

        await Promise.all(workerChains);
        if (signal.aborted) return null;
        if (workerFailure !== null) throw workerFailure;
        const done = await Promise.all(active.map(worker => worker.request({ kind: 'finishDownsample' })));
        if (done.some(result => result.kind !== 'downsampleDone')) return null;
        if (workerCount === 1) {
          const only = done[0]!;
          return only.kind === 'downsampleDone' ? only.buffers.map(buf => new Uint8Array(buf)) : null;
        }
        const outputs = targets.map(target => new Uint8Array(target.width * target.height * 4));
        for (let w = 0; w < workerCount; w += 1) {
          const res = done[w]!;
          if (res.kind !== 'downsampleDone') return null;
          const bands = workerBands[w]!.targetBands;
          for (let t = 0; t < targets.length; t += 1) {
            const bandBytes = new Uint8Array(res.buffers[t]!);
            if (bandBytes.byteLength > 0) {
              outputs[t]!.set(bandBytes, bands[t]!.dyStart * targets[t]!.width * 4);
            }
          }
        }
        return outputs;
      } catch {
        if (signal.aborted) return null;
        // Fall through to async chunked main-thread execution if the browser blocked blob workers.
      } finally {
        pool.disposeAll();
      }
    }

    const downsamplers = targets.map(target => createWholePhotoStripDownsampler(srcWidth, srcHeight, target.width, target.height));
    let sliceStart = performance.now();
    for (let stripY = 0; stripY < srcHeight; stripY += stripRows) {
      if (signal.aborted) return null;
      const stripHeight = Math.min(stripRows, srcHeight - stripY);
      const strip = await readStrip(stripY, stripHeight);
      for (const ds of downsamplers) ds.pushStrip(strip, stripY, stripHeight);
      if (performance.now() - sliceStart >= 8 && stripY + stripHeight < srcHeight) {
        await yieldToEventLoop();
        sliceStart = performance.now();
      }
    }
    if (signal.aborted) return null;
    return downsamplers.map(ds => ds.finish());
  } finally {
    if (import.meta.env.DEV) {
      performance.clearMeasures('general-image:capture-downsample');
      performance.measure('general-image:capture-downsample', { start: preparationStart, end: performance.now() });
    }
  }
}

// ── 4. Parallel Strip Composition Coordinator ─────────────────────────────────

/**
 * Composites a working-resolution engine candidate back onto full-resolution document strips across a parallel
 * worker pool, overlapping async GPU PBO strip readbacks with worker Catmull-Rom + detail composition.
 */
export async function compositeWholePhotoStripsAsync(options: {
  readonly documentWidth: number;
  readonly documentHeight: number;
  readonly requestWidth: number;
  readonly requestHeight: number;
  readonly workingSourceRgba: Uint8Array;
  readonly workingCandidateRgba: Uint8Array;
  readonly readBoundsStrip: (bounds: AreaEditRect, localStripY: number, stripHeight: number) => Uint8Array | Promise<Uint8Array>;
  readonly signal: AbortSignal;
  readonly stripRows?: number;
  readonly precomputedPlan?: PrecomputedWorkingChangePlan;
  readonly transferStripBuffers?: boolean;
  readonly onProgress?: (completedStrips: number, totalStrips: number) => void;
}): Promise<CompositeWholePhotoAsyncResult | null> {
  const {
    documentWidth,
    documentHeight,
    requestWidth,
    requestHeight,
    workingSourceRgba,
    workingCandidateRgba,
    readBoundsStrip,
    signal,
    stripRows = DEFAULT_COMPOSITE_STRIP_ROWS,
    precomputedPlan,
    transferStripBuffers = false,
    onProgress,
  } = options;
  if (signal.aborted) return null;

  let resolvedPlan: {
    readonly changeWeights: Float32Array;
    readonly detailWeights: Float32Array;
    readonly activeBounds: AreaEditRect | null;
  } | null = precomputedPlan
    ? {
        changeWeights: precomputedPlan.changeWeights,
        detailWeights: precomputedPlan.detailWeights,
        activeBounds: projectWorkingSupportToDocumentBounds(
          precomputedPlan.activeWorkingBounds,
          requestWidth,
          requestHeight,
          documentWidth,
          documentHeight,
        ),
      }
    : null;

  if (resolvedPlan && !resolvedPlan.activeBounds) {
    return null;
  }

  const runWorkerPoolPass = async (forceFullDocument: boolean): Promise<CompositeWholePhotoAsyncResult | 'need-full' | 'fallback' | null> => {
    const pool = tryCreateInlineWorkerPool(signal);
    if (!pool) return 'fallback';
    try {
      const workers: InlineWorkerHandle[] = [];
      const firstWorker = pool.spawn();
      if (!firstWorker) return 'fallback';
      workers.push(firstWorker);

      if (!resolvedPlan) {
        const srcCopy = toTransferableArrayBuffer(workingSourceRgba);
        const candCopy = toTransferableArrayBuffer(workingCandidateRgba);
        const planRes = await firstWorker.request(
          {
            kind: 'computeChangePlan',
            documentWidth,
            documentHeight,
            requestWidth,
            requestHeight,
            sourceBuffer: srcCopy,
            candidateBuffer: candCopy,
          },
          [srcCopy, candCopy],
        );
        if (planRes.kind !== 'changePlanReady') return 'fallback';
        resolvedPlan = {
          changeWeights: new Float32Array(planRes.changeWeightsBuffer),
          detailWeights: new Float32Array(planRes.detailWeightsBuffer),
          activeBounds: planRes.activeBounds,
        };
      }

      if (!resolvedPlan.activeBounds) return null;
      const fullDocument = forceFullDocument
        || (resolvedPlan.activeBounds.width === documentWidth && resolvedPlan.activeBounds.height === documentHeight);
      const bounds: AreaEditRect = fullDocument
        ? { x: 0, y: 0, width: documentWidth, height: documentHeight }
        : resolvedPlan.activeBounds;

      const totalStrips = Math.max(1, Math.ceil(bounds.height / stripRows));
      const hardwareThreads = typeof navigator !== 'undefined' && navigator.hardwareConcurrency > 0
        ? navigator.hardwareConcurrency
        : 4;
      const desiredWorkers = Math.min(compositeWorkerCap(hardwareThreads), totalStrips);
      while (workers.length < desiredWorkers) {
        const extra = pool.spawn();
        if (!extra) break;
        workers.push(extra);
      }

      const cwBytes = new Uint8Array(
        resolvedPlan.changeWeights.buffer,
        resolvedPlan.changeWeights.byteOffset,
        resolvedPlan.changeWeights.byteLength,
      );
      const dwBytes = new Uint8Array(
        resolvedPlan.detailWeights.buffer,
        resolvedPlan.detailWeights.byteOffset,
        resolvedPlan.detailWeights.byteLength,
      );

      await Promise.all(
        workers.map(worker => {
          const srcCopy = toTransferableArrayBuffer(workingSourceRgba);
          const candCopy = toTransferableArrayBuffer(workingCandidateRgba);
          const cwCopy = toTransferableArrayBuffer(cwBytes);
          const dwCopy = toTransferableArrayBuffer(dwBytes);
          return worker.request(
            {
              kind: 'initStripWorker',
              documentWidth,
              documentHeight,
              requestWidth,
              requestHeight,
              bounds,
              fullDocument,
              sourceBuffer: srcCopy,
              candidateBuffer: candCopy,
              changeWeightsBuffer: cwCopy,
              detailWeightsBuffer: dwCopy,
            },
            [srcCopy, candCopy, cwCopy, dwCopy],
          );
        }),
      );

      const totalBytes = bounds.width * bounds.height * 4;
      const overlayOut = new Uint8Array(totalBytes);
      const compositedFull = fullDocument ? new Uint8Array(totalBytes) : null;

      let opaqueOverlayEligible = !forceFullDocument;
      let outsideFeatherMaxDelta = 0;
      let changedPixels = 0;
      let hasTransparentOverlayPixel = false;
      let sparseOverlayValid = true;
      let needFull = false;
      let completedStrips = 0;

      const idleWorkers: InlineWorkerHandle[] = [...workers];
      const waiters: ((worker: InlineWorkerHandle | null) => void)[] = [];
      const acquireWorker = (): Promise<InlineWorkerHandle | null> => {
        if (needFull || signal.aborted) return Promise.resolve(null);
        const ready = idleWorkers.pop();
        if (ready) return Promise.resolve(ready);
        return new Promise(resolve => {
          waiters.push(resolve);
        });
      };
      const releaseWorker = (worker: InlineWorkerHandle | null) => {
        const next = waiters.shift();
        if (next) {
          next(needFull || signal.aborted ? null : worker);
        } else if (worker && !needFull && !signal.aborted) {
          idleWorkers.push(worker);
        }
      };
      const abortWaiters = () => {
        while (waiters.length > 0) {
          waiters.shift()!(null);
        }
      };

      const inFlight: Promise<void>[] = [];
      let stripReadError: unknown = null;

      for (let localY = 0; localY < bounds.height; localY += stripRows) {
        if (signal.aborted || needFull || stripReadError !== null) break;
        const stripHeight = Math.min(stripRows, bounds.height - localY);

        let strip: Uint8Array;
        let worker: InlineWorkerHandle | null;
        try {
          // Overlap GPU PBO strip readback with busy workers so the strip is ready when the next worker frees.
          const stripPromise = Promise.resolve(readBoundsStrip(bounds, localY, stripHeight));
          [strip, worker] = await Promise.all([stripPromise, acquireWorker()]);
        } catch (err) {
          stripReadError = err;
          abortWaiters();
          break;
        }
        if (!worker || signal.aborted || needFull) break;

        const stripBuffer = toStripTransferableBuffer(strip, transferStripBuffers);
        const task = worker
          .request(
            { kind: 'processCompositeStrip', localStripY: localY, stripHeight, buffer: stripBuffer },
            [stripBuffer],
          )
          .then(res => {
            if (res.kind !== 'stripProcessed') {
              throw new Error('Unexpected strip worker response.');
            }
            if (!res.opaqueOverlayEligible) {
              opaqueOverlayEligible = false;
              if (!fullDocument) {
                needFull = true;
                abortWaiters();
                return;
              }
            }
            if (res.outsideFeatherMaxDelta > outsideFeatherMaxDelta) {
              outsideFeatherMaxDelta = res.outsideFeatherMaxDelta;
            }
            changedPixels += res.changedPixels;
            if (res.hasTransparentOverlayPixel) hasTransparentOverlayPixel = true;
            if (!res.sparseOverlayValid) sparseOverlayValid = false;

            const byteOffset = res.localStripY * bounds.width * 4;
            overlayOut.set(new Uint8Array(res.overlayBuffer), byteOffset);
            if (compositedFull && res.compositedBuffer) {
              compositedFull.set(new Uint8Array(res.compositedBuffer), byteOffset);
            }
            completedStrips += 1;
            onProgress?.(completedStrips, totalStrips);
            releaseWorker(worker);
          });
        inFlight.push(task);
      }

      if (stripReadError !== null) {
        await Promise.allSettled(inFlight);
        throw stripReadError;
      }

      await Promise.all(inFlight);
      if (signal.aborted) return null;
      if (needFull) return 'need-full';

      if (opaqueOverlayEligible && changedPixels > 0) {
        const isSubDoc = bounds.width < documentWidth || bounds.height < documentHeight;
        if (isSubDoc || hasTransparentOverlayPixel) {
          return Object.freeze({
            bounds,
            rgba: overlayOut,
            form: 'overlay',
            outsideFeatherMaxDelta,
            changedPixels,
            sparseOverlayVerified: sparseOverlayValid,
          });
        }
      }

      if (!compositedFull) return 'need-full';
      return Object.freeze({
        bounds,
        rgba: compositedFull,
        form: 'replacement',
        outsideFeatherMaxDelta,
        changedPixels,
      });
    } catch (err) {
      if (signal.aborted) return null;
      // Propagate stale/host errors thrown by `readBoundsStrip`; fall back only on inline worker execution failures.
      if (err instanceof Error && err.message !== 'Inline worker execution error.' && err.message !== 'Aborted.' && err.message !== 'Unexpected strip worker response.') {
        throw err;
      }
      return 'fallback';
    } finally {
      pool.disposeAll();
    }
  };

  const firstWorkerAttempt = await runWorkerPoolPass(false);
  if (firstWorkerAttempt === 'need-full') {
    const secondWorkerAttempt = await runWorkerPoolPass(true);
    if (secondWorkerAttempt !== 'fallback' && secondWorkerAttempt !== 'need-full') {
      return secondWorkerAttempt;
    }
  } else if (firstWorkerAttempt !== 'fallback') {
    return firstWorkerAttempt;
  }

  // Chunked main-thread fallback (Node/Vitest or environments without Blob Workers).
  const changePlan: WholePhotoChangePlan = resolvedPlan
    ? Object.freeze({
        requestWidth,
        requestHeight,
        documentWidth,
        documentHeight,
        changeWeights: resolvedPlan.changeWeights,
        detailWeights: resolvedPlan.detailWeights,
        activeDocumentBounds: resolvedPlan.activeBounds,
        activeWorkingBounds: precomputedPlan?.activeWorkingBounds ?? null,
      })
    : buildWholePhotoChangePlan(
        workingSourceRgba,
        workingCandidateRgba,
        requestWidth,
        requestHeight,
        documentWidth,
        documentHeight,
      );
  if (!changePlan.activeDocumentBounds || signal.aborted) return null;

  const runChunkedPass = async (bounds: AreaEditRect, forceReplacement: boolean): Promise<CompositeWholePhotoAsyncResult | 'need-full' | null> => {
    const isFull = bounds.width === documentWidth && bounds.height === documentHeight;
    const compositor = createWholePhotoStripCompositor(changePlan, workingSourceRgba, workingCandidateRgba, bounds);
    const totalBytes = bounds.width * bounds.height * 4;
    const overlayOut = new Uint8Array(totalBytes);
    const compositedFull = isFull || forceReplacement ? new Uint8Array(totalBytes) : null;
    const totalStrips = Math.max(1, Math.ceil(bounds.height / stripRows));
    let opaqueOverlayEligible = !forceReplacement;
    let outsideFeatherMaxDelta = 0;
    let changedPixels = 0;
    let completedStrips = 0;
    let sliceStart = performance.now();

    for (let localY = 0; localY < bounds.height; localY += stripRows) {
      if (signal.aborted) return null;
      const stripHeight = Math.min(stripRows, bounds.height - localY);
      const origStrip = await readBoundsStrip(bounds, localY, stripHeight);
      const piece = compositor.compositeStrip(origStrip, localY, stripHeight);
      if (piece.outsideFeatherMaxDelta > outsideFeatherMaxDelta) {
        outsideFeatherMaxDelta = piece.outsideFeatherMaxDelta;
      }
      changedPixels += piece.changedPixels;
      if (!piece.opaqueOverlayEligible) {
        opaqueOverlayEligible = false;
        if (!isFull) return 'need-full';
      }
      const byteOffset = localY * bounds.width * 4;
      overlayOut.set(piece.overlayStripRgba, byteOffset);
      if (compositedFull) {
        compositedFull.set(piece.compositedStripRgba, byteOffset);
      }
      completedStrips += 1;
      onProgress?.(completedStrips, totalStrips);
      if (performance.now() - sliceStart >= 8 && localY + stripHeight < bounds.height) {
        await yieldToEventLoop();
        sliceStart = performance.now();
      }
    }

    if (opaqueOverlayEligible && changedPixels > 0) {
      const isSubDoc = bounds.width < documentWidth || bounds.height < documentHeight;
      let hasTransparent = false;
      if (!isSubDoc) {
        for (let i = 3; i < overlayOut.length; i += 4) {
          if (overlayOut[i] === 0) {
            hasTransparent = true;
            break;
          }
        }
      }
      if (isSubDoc || hasTransparent) {
        return Object.freeze({
          bounds,
          rgba: overlayOut,
          form: 'overlay',
          outsideFeatherMaxDelta,
          changedPixels,
        });
      }
    }

    if (!compositedFull) return 'need-full';
    return Object.freeze({
      bounds,
      rgba: compositedFull,
      form: 'replacement',
      outsideFeatherMaxDelta,
      changedPixels,
    });
  };

  const chunkedFirst = await runChunkedPass(changePlan.activeDocumentBounds, false);
  if (chunkedFirst === 'need-full') {
    const fullBounds: AreaEditRect = { x: 0, y: 0, width: documentWidth, height: documentHeight };
    const chunkedSecond = await runChunkedPass(fullBounds, true);
    return chunkedSecond === 'need-full' ? null : chunkedSecond;
  }
  return chunkedFirst;
}
