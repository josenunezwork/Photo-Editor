import type { PassportHeadLandmarks, PassportHeadMeasure } from './passportRules';

/**
 * Structural slice of `FaceConfidenceGridV1` from the on-device Select Subject worker.
 * Kept structural here so `src/lib/export/` never depends on higher layers (`ai-core`).
 */
export interface PassportFaceGridLike {
  readonly grid: Float32Array;
  readonly preprocess: {
    readonly padLeft: number;
    readonly padTop: number;
    readonly resizedWidth: number;
    readonly resizedHeight: number;
  };
}

export interface DetectedPassportHead {
  /** Normalized 0..1 top of head including hair (US, UK, Canada). */
  readonly crownWithHairY: number;
  /** Normalized 0..1 top of skull excluding tall hair volume (France). */
  readonly crownNoHairY: number;
  /** Normalized 0..1 forehead hairline (Germany & Schengen). */
  readonly hairlineY: number;
  /** Normalized 0..1 bottom of chin. */
  readonly chinY: number;
  /** Normalized 0..1 horizontal center of head. */
  readonly centerX: number;
  /** True when Select Subject found a person outline; false on generic fallback. */
  readonly foundSubject: boolean;
  /** True when the face-skin class of the on-device subject model corroborated chin and hairline. */
  readonly usedFaceRegion: boolean;
}

const MODEL_EDGE = 256;

export const FALLBACK_PASSPORT_HEAD: DetectedPassportHead = {
  crownWithHairY: 0.14,
  crownNoHairY: 0.18,
  hairlineY: 0.22,
  chinY: 0.68,
  centerX: 0.5,
  foundSubject: false,
  usedFaceRegion: false,
};

/** Selects the matching top landmark for a country's measurement rule. */
export function landmarksForHeadMeasure(
  detected: DetectedPassportHead,
  measure: PassportHeadMeasure,
): PassportHeadLandmarks {
  const topY = measure === 'hairline'
    ? detected.hairlineY
    : measure === 'no-hair'
      ? detected.crownNoHairY
      : detected.crownWithHairY;
  return {
    topY,
    chinY: detected.chinY,
    centerX: detected.centerX,
  };
}

function measureFaceGridBounds(
  face: PassportFaceGridLike | null | undefined,
): { readonly topY: number; readonly bottomY: number; readonly centerX: number; readonly width: number } | null {
  if (!face || face.grid.length !== MODEL_EDGE * MODEL_EDGE) return null;
  const { grid, preprocess } = face;
  if (preprocess.resizedWidth <= 0 || preprocess.resizedHeight <= 0) return null;

  const x0 = Math.max(0, Math.floor(preprocess.padLeft));
  const y0 = Math.max(0, Math.floor(preprocess.padTop));
  const x1 = Math.min(MODEL_EDGE, Math.ceil(preprocess.padLeft + preprocess.resizedWidth));
  const y1 = Math.min(MODEL_EDGE, Math.ceil(preprocess.padTop + preprocess.resizedHeight));

  let minX = MODEL_EDGE;
  let maxX = -1;
  let minY = MODEL_EDGE;
  let maxY = -1;
  let sumX = 0;
  let sumW = 0;
  let count = 0;

  for (let y = y0; y < y1; y += 1) {
    const row = y * MODEL_EDGE;
    for (let x = x0; x < x1; x += 1) {
      const value = grid[row + x]!;
      if (value < 0.5) continue;
      count += 1;
      sumX += x * value;
      sumW += value;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }

  if (count < 16 || maxY <= minY || maxX <= minX || sumW <= 0) return null;

  const normX = (gx: number) => Math.max(0, Math.min(1, (gx - preprocess.padLeft) / preprocess.resizedWidth));
  const normY = (gy: number) => Math.max(0, Math.min(1, (gy - preprocess.padTop) / preprocess.resizedHeight));

  const topY = normY(minY);
  const bottomY = normY(maxY + 1);
  const leftX = normX(minX);
  const rightX = normX(maxX + 1);
  const centerX = normX(sumX / sumW);

  if (bottomY - topY < 0.06 || rightX - leftX < 0.04) return null;
  return { topY, bottomY, centerX, width: rightX - leftX };
}

/**
 * Estimates top-of-head, hairline, chin and head center purely from the on-device subject outline
 * (Select Subject alpha mask, plus its bundled face-skin region when present).
 * Results are always a starting point for the person to inspect and adjust.
 */
export function detectPassportHeadFromSubject(
  subjectAlpha: Uint8Array | null,
  width: number,
  height: number,
  faceGrid?: PassportFaceGridLike | null,
): DetectedPassportHead {
  if (!subjectAlpha || width < 8 || height < 8 || subjectAlpha.length !== width * height) {
    return FALLBACK_PASSPORT_HEAD;
  }

  const faceBounds = measureFaceGridBounds(faceGrid);
  const minRowPixels = Math.max(2, Math.round(width * 0.015));

  // If the face region is present, look for the top of the head/hair directly above the face column
  // so tall background objects or raised arms do not pull the crown line off the head.
  const searchLeftX = faceBounds
    ? Math.max(0, Math.floor((faceBounds.centerX - faceBounds.width * 1.15) * width))
    : 0;
  const searchRightX = faceBounds
    ? Math.min(width - 1, Math.ceil((faceBounds.centerX + faceBounds.width * 1.15) * width))
    : width - 1;

  const rowWidths = new Int32Array(height);
  const rowMinX = new Int32Array(height).fill(width);
  const rowMaxX = new Int32Array(height).fill(-1);

  let subjectTopRow = -1;
  let subjectBottomRow = -1;

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    let count = 0;
    let left = width;
    let right = -1;
    for (let x = searchLeftX; x <= searchRightX; x += 1) {
      if (subjectAlpha[row + x]! >= 128) {
        count += 1;
        if (x < left) left = x;
        if (x > right) right = x;
      }
    }
    rowWidths[y] = count;
    rowMinX[y] = left;
    rowMaxX[y] = right;
    if (count >= minRowPixels) {
      if (subjectTopRow < 0) subjectTopRow = y;
      subjectBottomRow = y;
    }
  }

  if (subjectTopRow < 0 || subjectBottomRow - subjectTopRow < height * 0.12) {
    return FALLBACK_PASSPORT_HEAD;
  }

  const crownWithHairY = Math.max(0.01, Math.min(0.85, subjectTopRow / height));

  if (faceBounds) {
    // Anchor hairline and skull vertex against the full subject crown so bangs or forehead hair
    // cannot collapse the face span below plausible head proportions.
    const chinY = Math.max(crownWithHairY + 0.08, Math.min(0.98, faceBounds.bottomY));
    const fullHeadSpan = Math.max(0.08, chinY - crownWithHairY);
    const maxHairlineY = crownWithHairY + fullHeadSpan * 0.16;
    const hairlineY = Math.max(crownWithHairY, Math.min(chinY - 0.06, faceBounds.topY, maxHairlineY));
    const faceHeight = Math.max(0.05, chinY - hairlineY);
    // Anatomically the skull vertex sits ~15% of face height above the forehead hairline, never above the hair top.
    const maxCrownNoHairY = crownWithHairY + fullHeadSpan * 0.08;
    const skullEstimate = hairlineY - faceHeight * 0.15;
    const crownNoHairY = Math.max(crownWithHairY, Math.min(hairlineY, maxCrownNoHairY, skullEstimate));

    return {
      crownWithHairY,
      crownNoHairY,
      hairlineY,
      chinY,
      centerX: Math.max(0.05, Math.min(0.95, faceBounds.centerX)),
      foundSubject: true,
      usedFaceRegion: true,
    };
  }

  // Pure subject-outline geometry (no face region): find the upper-head width peak, then scan for
  // a neck pinch before the shoulders widen, falling back to standard human head proportion.
  const subjectHeight = subjectBottomRow - subjectTopRow + 1;
  const upperEnd = Math.min(subjectBottomRow, subjectTopRow + Math.round(subjectHeight * 0.45));
  let peakWidth = 0;
  let peakRow = subjectTopRow;
  let weightedCenterSum = 0;
  let weightedCenterWeight = 0;

  for (let y = subjectTopRow; y <= upperEnd; y += 1) {
    const w = rowWidths[y]!;
    if (w < minRowPixels) continue;
    const span = rowMaxX[y]! - rowMinX[y]! + 1;
    if (span > peakWidth) {
      peakWidth = span;
      peakRow = y;
    }
    const mid = (rowMinX[y]! + rowMaxX[y]!) / 2;
    weightedCenterSum += mid * w;
    weightedCenterWeight += w;
  }

  const centerX = weightedCenterWeight > 0
    ? Math.max(0.05, Math.min(0.95, (weightedCenterSum / weightedCenterWeight) / width))
    : 0.5;

  // Scan below the widest head row for a clear neck narrowing before shoulders widen.
  const searchNeckStart = Math.min(subjectBottomRow, peakRow + Math.max(2, Math.round(peakWidth * 0.18)));
  const searchNeckEnd = Math.min(subjectBottomRow, subjectTopRow + Math.round(Math.min(subjectHeight * 0.78, peakWidth * 1.65)));
  let minNeckSpan = Infinity;
  let minNeckRow = -1;
  for (let y = searchNeckStart; y <= searchNeckEnd; y += 1) {
    if (rowWidths[y]! < minRowPixels) continue;
    const span = rowMaxX[y]! - rowMinX[y]! + 1;
    if (span < minNeckSpan) {
      minNeckSpan = span;
      minNeckRow = y;
    }
  }

  // Confirm that the silhouette actually widens into shoulders below the candidate neck row.
  let hasShouldersBelow = false;
  if (minNeckRow > peakRow && minNeckSpan < peakWidth * 0.88) {
    const shoulderProbeEnd = Math.min(subjectBottomRow, minNeckRow + Math.max(4, Math.round(peakWidth * 0.45)));
    for (let y = minNeckRow + 1; y <= shoulderProbeEnd; y += 1) {
      if (rowWidths[y]! >= minRowPixels && (rowMaxX[y]! - rowMinX[y]! + 1) >= minNeckSpan * 1.22) {
        hasShouldersBelow = true;
        break;
      }
    }
  }

  let chinRow: number;
  if (hasShouldersBelow && minNeckRow > subjectTopRow) {
    chinRow = Math.round(minNeckRow - (minNeckRow - subjectTopRow) * 0.06);
  } else {
    // Fallback when long hair or a tight portrait hides the neck constriction.
    const estimatedHeadPx = Math.min(subjectHeight * 0.62, Math.max(peakWidth * 1.22, height * 0.28));
    chinRow = Math.min(subjectBottomRow, Math.round(subjectTopRow + estimatedHeadPx));
  }

  const chinY = Math.max(crownWithHairY + 0.10, Math.min(0.98, chinRow / height));
  const headSpan = chinY - crownWithHairY;
  return {
    crownWithHairY,
    crownNoHairY: crownWithHairY + headSpan * 0.08,
    hairlineY: crownWithHairY + headSpan * 0.16,
    chinY,
    centerX,
    foundSubject: true,
    usedFaceRegion: false,
  };
}

/** Rotates a letterboxed 256×256 face-skin confidence grid clockwise by 90° quarter turns (0..3). */
export function rotateFaceGridQuarterTurns(
  face: PassportFaceGridLike,
  quarterTurns: number,
): PassportFaceGridLike {
  const turns = ((quarterTurns % 4) + 4) % 4;
  if (turns === 0 || face.grid.length !== MODEL_EDGE * MODEL_EDGE) return face;

  const dst = new Float32Array(MODEL_EDGE * MODEL_EDGE);
  const last = MODEL_EDGE - 1;
  for (let sy = 0; sy < MODEL_EDGE; sy += 1) {
    const sRow = sy * MODEL_EDGE;
    for (let sx = 0; sx < MODEL_EDGE; sx += 1) {
      const dx = turns === 1 ? last - sy : turns === 2 ? last - sx : sy;
      const dy = turns === 1 ? sx : turns === 2 ? last - sy : last - sx;
      dst[dy * MODEL_EDGE + dx] = face.grid[sRow + sx]!;
    }
  }

  const { padLeft, padTop, resizedHeight, resizedWidth } = face.preprocess;
  const preprocess = turns === 1
    ? {
        padLeft: MODEL_EDGE - (padTop + resizedHeight),
        padTop: padLeft,
        resizedWidth: resizedHeight,
        resizedHeight: resizedWidth,
      }
    : turns === 2
      ? {
          padLeft: MODEL_EDGE - (padLeft + resizedWidth),
          padTop: MODEL_EDGE - (padTop + resizedHeight),
          resizedWidth,
          resizedHeight,
        }
      : {
          padLeft: padTop,
          padTop: MODEL_EDGE - (padLeft + resizedWidth),
          resizedWidth: resizedHeight,
          resizedHeight: resizedWidth,
        };

  return { grid: dst, preprocess };
}
