import { sampleResolvedMatteBuffer } from '@/lib/automation/generalImage/criticCoverageKernel';
import type { PixelRect, Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import { encodedLuma } from '@/lib/automation/generalImage/photoPhysicsProfile';

const OUTER_SURROUND_PAD = 16;
const MIN_INTERIOR_PIXELS = 16;
const MIN_OUTER_PIXELS = 32;
const MIN_SOURCE_INK_PIXELS = 16;
const MIN_INK_CHROMA_SEPARATION = 12;
const OUTER_SURROUND_QUANTILE = 0.95;
const INK_CONE_TANGENT = Math.tan(18 * Math.PI / 180);
const CHROMA_HIST_CENTER = 256;
const MIN_EDITED_CHANNEL_DELTA = 4;
const OUTER_INK_PENALTY_WEIGHT = 1.5;
const MAX_OUTER_INK_PENALTY = 2.5;
export const RING_CONTAMINATION_FLUX_CEILING = 0.15;

export interface OuterMarkInkTrace {
  readonly box: PixelRect;
  readonly outerCr: number;
  readonly outerCb: number;
  readonly axisCr: number;
  readonly axisCb: number;
  readonly outerQuantile: number;
  readonly limit: number;
  readonly sourcePixels: number;
  readonly sourceExcessSum: number;
  readonly ringContamination: number;
}

export interface OuterMarkInkMeasurement {
  readonly sourcePixels: number;
  readonly residualPixels: number;
  readonly fraction: number;
  readonly retention: number;
  readonly penalty: number;
}

const ZERO_MEASUREMENT: OuterMarkInkMeasurement = Object.freeze({
  sourcePixels: 0,
  residualPixels: 0,
  fraction: 0,
  retention: 0,
  penalty: 0,
});

function chromaCoords(data: Uint8Array, offset: number): readonly [number, number] {
  const y = encodedLuma(data, offset);
  return [0.635 * (data[offset]! - y), 0.539 * (data[offset + 2]! - y)];
}

function histogramPercentile(hist: Uint32Array, total: number, fraction: number): number {
  const target = Math.max(1, Math.ceil(total * fraction));
  let seen = 0;
  for (let i = 0; i < hist.length; i += 1) {
    seen += hist[i]!;
    if (seen >= target) return i;
  }
  return hist.length - 1;
}

function insideInkCone(
  cr: number, cb: number, outerCr: number, outerCb: number, axisCr: number, axisCb: number, limit: number,
): number {
  const dCr = cr - outerCr;
  const dCb = cb - outerCb;
  const along = dCr * axisCr + dCb * axisCb;
  if (along <= limit) return -1;
  const across = dCb * axisCr - dCr * axisCb;
  return Math.abs(across) <= along * INK_CONE_TANGENT ? along : -1;
}

/**
 * Calibrates the chromatic hue cone of a removal target against the clean surround outside the
 * matte collar so boundary spill on under-covered masks cannot hide mark ink or invert flux checks.
 */
export function traceOuterMarkInk(before: Raster, matte: ResolvedMatte): OuterMarkInkTrace | null {
  if (!matte.reliable || matte.roi.width <= 0 || matte.roi.height <= 0) return null;
  const { width, height, data } = before;
  const { roi, alpha, band } = matte;
  const x0 = Math.max(0, roi.x - OUTER_SURROUND_PAD);
  const y0 = Math.max(0, roi.y - OUTER_SURROUND_PAD);
  const x1 = Math.min(width, roi.x + roi.width + OUTER_SURROUND_PAD);
  const y1 = Math.min(height, roi.y + roi.height + OUTER_SURROUND_PAD);

  let inCrSum = 0, inCbSum = 0, inCount = 0;
  let outerCrSum = 0, outerCbSum = 0, outerCount = 0;
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const offset = (y * width + x) * 4;
      if (data[offset + 3] !== 255) continue;
      const a = sampleResolvedMatteBuffer(alpha, roi, x, y, width, height);
      if (a >= 128) {
        const [cr, cb] = chromaCoords(data, offset);
        inCrSum += cr;
        inCbSum += cb;
        inCount += 1;
      } else if (a === 0 && sampleResolvedMatteBuffer(band, roi, x, y, width, height) === 0) {
        const [cr, cb] = chromaCoords(data, offset);
        outerCrSum += cr;
        outerCbSum += cb;
        outerCount += 1;
      }
    }
  }
  if (inCount < MIN_INTERIOR_PIXELS || outerCount < MIN_OUTER_PIXELS) return null;

  const outerCr = outerCrSum / outerCount;
  const outerCb = outerCbSum / outerCount;
  const dCr = inCrSum / inCount - outerCr;
  const dCb = inCbSum / inCount - outerCb;
  const separation = Math.hypot(dCr, dCb);
  if (separation < MIN_INK_CHROMA_SEPARATION) return null;

  const axisCr = dCr / separation;
  const axisCb = dCb / separation;
  const hist = new Uint32Array(2 * CHROMA_HIST_CENTER + 1);
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const offset = (y * width + x) * 4;
      if (data[offset + 3] !== 255) continue;
      if (sampleResolvedMatteBuffer(alpha, roi, x, y, width, height) !== 0
        || sampleResolvedMatteBuffer(band, roi, x, y, width, height) !== 0) continue;
      const [cr, cb] = chromaCoords(data, offset);
      const along = (cr - outerCr) * axisCr + (cb - outerCb) * axisCb;
      const bin = Math.round(along) + CHROMA_HIST_CENTER;
      hist[Math.min(hist.length - 1, Math.max(0, bin))]! += 1;
    }
  }

  // Use the 95th percentile of the outer surround so a narrow under-covered mark edge spilling
  // past the matte collar cannot raise the clean floor to the mark's own chroma.
  const outerQuantile = histogramPercentile(hist, outerCount, OUTER_SURROUND_QUANTILE) - CHROMA_HIST_CENTER;
  const limit = Math.max(MIN_INK_CHROMA_SEPARATION, outerQuantile + MIN_INK_CHROMA_SEPARATION);

  let sourcePixels = 0;
  let sourceExcessSum = 0;
  let ringPixels = 0;
  let ringInCone = 0;
  const rx0 = Math.max(0, roi.x), ry0 = Math.max(0, roi.y);
  const rx1 = Math.min(width, roi.x + roi.width), ry1 = Math.min(height, roi.y + roi.height);
  for (let y = ry0; y < ry1; y += 1) {
    for (let x = rx0; x < rx1; x += 1) {
      const offset = (y * width + x) * 4;
      if (data[offset + 3] !== 255) continue;
      const a = sampleResolvedMatteBuffer(alpha, roi, x, y, width, height);
      if (a >= 128) {
        const [cr, cb] = chromaCoords(data, offset);
        const along = insideInkCone(cr, cb, outerCr, outerCb, axisCr, axisCb, limit);
        if (along > 0) {
          sourcePixels += 1;
          sourceExcessSum += Math.max(0, along - outerQuantile);
        }
      } else if (a === 0 && sampleResolvedMatteBuffer(band, roi, x, y, width, height) >= 128) {
        ringPixels += 1;
        const [cr, cb] = chromaCoords(data, offset);
        if (insideInkCone(cr, cb, outerCr, outerCb, axisCr, axisCb, limit) > 0) {
          ringInCone += 1;
        }
      }
    }
  }
  if (sourcePixels < MIN_SOURCE_INK_PIXELS) return null;

  return Object.freeze({
    box: Object.freeze({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 }),
    outerCr,
    outerCb,
    axisCr,
    axisCb,
    outerQuantile,
    limit,
    sourcePixels,
    sourceExcessSum: Math.max(1, sourceExcessSum),
    ringContamination: ringPixels > 0 ? ringInCone / ringPixels : 0,
  });
}

/**
 * Measures how much of the calibrated chromatic mark survives on pixels modified by a candidate.
 * Requiring a visible pixel edit avoids penalizing untouched product print inside a broad matte.
 */
export function measureOuterMarkInk(
  before: Raster,
  after: Raster,
  matte: ResolvedMatte,
  trace: OuterMarkInkTrace | null,
): OuterMarkInkMeasurement {
  if (!trace || before.width !== after.width || before.height !== after.height) return ZERO_MEASUREMENT;
  const { width, height, data: bData } = before;
  const { data: aData } = after;
  const { roi, alpha } = matte;
  const { outerCr, outerCb, axisCr, axisCb, outerQuantile, limit, sourcePixels, sourceExcessSum } = trace;
  const rx0 = Math.max(0, roi.x), ry0 = Math.max(0, roi.y);
  const rx1 = Math.min(width, roi.x + roi.width), ry1 = Math.min(height, roi.y + roi.height);

  let residualPixels = 0;
  let residualExcessSum = 0;
  for (let y = ry0; y < ry1; y += 1) {
    for (let x = rx0; x < rx1; x += 1) {
      const offset = (y * width + x) * 4;
      if (bData[offset + 3] !== 255 || aData[offset + 3] !== 255) continue;
      if (sampleResolvedMatteBuffer(alpha, roi, x, y, width, height) < 128) continue;
      const [bCr, bCb] = chromaCoords(bData, offset);
      if (insideInkCone(bCr, bCb, outerCr, outerCb, axisCr, axisCb, limit) <= 0) continue;
      const maxDelta = Math.max(
        Math.abs(aData[offset]! - bData[offset]!),
        Math.abs(aData[offset + 1]! - bData[offset + 1]!),
        Math.abs(aData[offset + 2]! - bData[offset + 2]!),
      );
      if (maxDelta < MIN_EDITED_CHANNEL_DELTA) continue;
      const [aCr, aCb] = chromaCoords(aData, offset);
      const afterAlong = insideInkCone(aCr, aCb, outerCr, outerCb, axisCr, axisCb, limit);
      if (afterAlong > 0) {
        residualPixels += 1;
        residualExcessSum += Math.max(0, afterAlong - outerQuantile);
      }
    }
  }

  const tailAllowance = Math.ceil(sourcePixels * (1 - OUTER_SURROUND_QUANTILE));
  if (residualPixels <= tailAllowance) {
    return Object.freeze({ sourcePixels, residualPixels: 0, fraction: 0, retention: 0, penalty: 0 });
  }
  const fraction = residualPixels / sourcePixels;
  const retention = residualExcessSum / sourceExcessSum;
  const penalty = Math.min(MAX_OUTER_INK_PENALTY, OUTER_INK_PENALTY_WEIGHT * Math.max(fraction, retention));
  return Object.freeze({ sourcePixels, residualPixels, fraction, retention, penalty });
}
