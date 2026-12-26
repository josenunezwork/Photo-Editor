/**
 * Pure clustering, fast coarse-to-fine shift/zoom registration, best-shot
 * ranking, and non-destructive flag-planning for "Group similar shots".
 *
 * Uses capture time & camera metadata first, then a shift/zoom/light-tolerant
 * visual comparison with strict color and local-structure checks so lookalikes
 * (two different mugs, two different desk lamps, the same sofa from another
 * side) stay apart while real shoot bursts stack reliably.
 * No face model: reasons are strictly sharpness, framing, light, and level.
 */

import type { LibraryCaptureMetadata, LibraryDocumentRef } from '@/lib/library/types';
import { SIMILAR_GRID_SIDE, SIMILAR_HOG_LEN, type SimilarShotFeature } from './similarShotFeatures';

export type BestShotReasonCode = 'sharpest' | 'nobody-cut-off' | 'best-light' | 'most-level';

export type RunnerUpNoteCode = 'softer' | 'cut-off' | 'clipped-light' | 'tilted' | null;

export interface SimilarShotInput {
  readonly id: string;
  readonly capture?: LibraryCaptureMetadata;
  readonly width: number;
  readonly height: number;
  readonly feature: SimilarShotFeature | null;
}

export interface SimilarShotMatch {
  readonly similarity: number;
  /** Relative horizontal/vertical shift (fraction of frame) from A to B for aligned side-by-side zoom. */
  readonly shiftX: number;
  readonly shiftY: number;
  readonly scale: number;
  readonly lumaCorr: number;
  readonly chromaSim: number;
  readonly edgeCorr: number;
}

export interface RankedSimilarShot {
  readonly id: string;
  readonly score: number;
  readonly isBest: boolean;
  /** Set on the best shot; null on runners-up. */
  readonly bestReason: BestShotReasonCode | null;
  /** Optional honest factual note on a runner-up with a clear flaw relative to the winner. */
  readonly runnerUpNote: RunnerUpNoteCode;
  /** Alignment offset relative to the stack's best shot (normalized frame fraction, clamped to +-0.12). */
  readonly shiftX: number;
  readonly shiftY: number;
  /** Focus point (normalized 0..1) of the subject in this shot. */
  readonly subjectX: number;
  readonly subjectY: number;
}

export interface SimilarShotStack {
  readonly id: string;
  /** Ranked best-first (index 0 is the app's best guess). Always length >= 2. */
  readonly shots: readonly RankedSimilarShot[];
  readonly bestId: string;
  readonly bestReason: BestShotReasonCode;
  /** Average pairwise visual similarity within the stack. */
  readonly cohesion: number;
}

export interface SimilarShotsGrouping {
  readonly stacks: readonly SimilarShotStack[];
  readonly singles: readonly string[];
}

export interface FlagDecision {
  readonly id: string;
  readonly flag: 'pick' | 'reject';
}

const ZOOM_SCALES = [0.92, 1.09, 0.86, 1.16] as const;
const COARSE_ANCHORS: readonly (readonly [number, number])[] = [
  [0, 0], [-2, 0], [2, 0], [0, -2], [0, 2],
];
const FAST_ACCEPT_SIMILARITY = 0.89;
const MAX_TIME_WINDOW_MS = 30 * 60 * 1000; // 30 minutes
const MAX_STACK_SPAN_MS = 10 * 60 * 1000; // 10 minutes max span for one moment
/** Tight enough to separate 4:5 vs 2:3 lookalikes while permitting slight crop variance. */
const MAX_ASPECT_LOG_DIFF = 0.14;

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function normalizedCameraKey(capture: LibraryCaptureMetadata | undefined): string | null {
  if (!capture) return null;
  const make = capture.make?.trim().toLowerCase() ?? '';
  const model = capture.model?.trim().toLowerCase() ?? '';
  if (!make && !model) return null;
  return `${make}|${model}`;
}

/**
 * Required visual similarity threshold given capture timestamps and camera metadata.
 * Returns `null` when metadata rules out the pair being shots of the same moment.
 */
export function requiredVisualThreshold(
  a: Pick<SimilarShotInput, 'capture' | 'width' | 'height'>,
  b: Pick<SimilarShotInput, 'capture' | 'width' | 'height'>,
): number | null {
  if (a.width > 0 && a.height > 0 && b.width > 0 && b.height > 0) {
    const ratioDiff = Math.abs(Math.log((a.width / a.height) / (b.width / b.height)));
    if (ratioDiff > MAX_ASPECT_LOG_DIFF) return null;
  }

  const camA = normalizedCameraKey(a.capture);
  const camB = normalizedCameraKey(b.capture);
  if (camA !== null && camB !== null && camA !== camB) {
    return null;
  }

  const tA = a.capture?.capturedAt;
  const tB = b.capture?.capturedAt;
  if (typeof tA === 'number' && Number.isFinite(tA) && typeof tB === 'number' && Number.isFinite(tB)) {
    const dtMs = Math.abs(tA - tB);
    if (dtMs > MAX_TIME_WINDOW_MS) return null;
    if (dtMs <= 15_000) return 0.75;
    if (dtMs <= 120_000) return 0.78;
    if (dtMs <= 600_000) return 0.82;
    return 0.86;
  }

  return 0.78;
}

interface AlignmentEval {
  readonly similarity: number;
  readonly lumaCorr: number;
  readonly chromaSim: number;
  readonly edgeCorr: number;
}

function fastPrefilter(a: SimilarShotFeature, b: SimilarShotFeature): boolean {
  if (Math.abs(Math.log(a.aspectRatio / b.aspectRatio)) > MAX_ASPECT_LOG_DIFF) return false;

  const ca = a.colorSummary;
  const cb = b.colorSummary;
  const meanChromaDiff = Math.hypot((ca[0]! - cb[0]!), (ca[1]! - cb[1]!));
  if (meanChromaDiff > 0.36) return false;

  let dot = 0;
  for (let i = 0; i < SIMILAR_HOG_LEN; i++) {
    dot += a.hog[i]! * b.hog[i]!;
  }
  return dot >= 0.45;
}

/** Ultra-fast integer-shift evaluation at scale = 1.0 (no bilinear interpolation). */
function evaluateIntegerShift(
  a: SimilarShotFeature,
  b: SimilarShotFeature,
  dx: number,
  dy: number,
): AlignmentEval | null {
  const yStart = Math.max(0, -dy);
  const yEnd = Math.min(SIMILAR_GRID_SIDE, SIMILAR_GRID_SIDE - dy);
  const xStart = Math.max(0, -dx);
  const xEnd = Math.min(SIMILAR_GRID_SIDE, SIMILAR_GRID_SIDE - dx);
  const n = (yEnd - yStart) * (xEnd - xStart);
  if (n < 300) return null;

  const laArr = a.lumaGrid;
  const lbArr = b.lumaGrid;
  const eaArr = a.edgeGrid;
  const ebArr = b.edgeGrid;
  const aaArr = a.chromaA;
  const abArr = b.chromaA;
  const baArr = a.chromaB;
  const bbArr = b.chromaB;
  const waArr = a.fgWeight;
  const wbArr = b.fgWeight;

  let wSum = 0;
  let wMeanA = 0;
  let wMeanB = 0;
  let pMeanA = 0;
  let pMeanB = 0;
  let eMeanA = 0;
  let eMeanB = 0;
  let chromaDiffSum = 0;
  const qN = [0, 0, 0, 0];
  const qMeanA = [0, 0, 0, 0];
  const qMeanB = [0, 0, 0, 0];
  // 4x4 coarse spatial blocks (6x6 cells each) detect a whole object changing color
  // (e.g. white lamp vs mustard lamp) without triggering on 1-cell shifted texture edges.
  const bN = new Int16Array(16);
  const bDiffA = new Float32Array(16);
  const bDiffB = new Float32Array(16);

  for (let y = yStart; y < yEnd; y++) {
    const rowA = y * SIMILAR_GRID_SIDE;
    const rowB = (y + dy) * SIMILAR_GRID_SIDE + dx;
    const qRow = y < 12 ? 0 : 2;
    const bRow = Math.floor(y / 6) * 4;
    for (let x = xStart; x < xEnd; x++) {
      const iA = rowA + x;
      const iB = rowB + x;
      const la = laArr[iA]!;
      const lb = lbArr[iB]!;
      const w = (waArr[iA]! + wbArr[iB]!) * 0.5;
      const da = aaArr[iA]! - abArr[iB]!;
      const db = baArr[iA]! - bbArr[iB]!;
      const cDiff = Math.abs(da) + Math.abs(db);

      wSum += w;
      wMeanA += w * la;
      wMeanB += w * lb;
      pMeanA += la;
      pMeanB += lb;
      eMeanA += eaArr[iA]!;
      eMeanB += ebArr[iB]!;
      chromaDiffSum += w * cDiff;

      const blk = bRow + Math.floor(x / 6);
      bN[blk] += 1;
      bDiffA[blk] += da;
      bDiffB[blk] += db;

      const q = qRow + (x < 12 ? 0 : 1);
      qN[q] += 1;
      qMeanA[q] += la;
      qMeanB[q] += lb;
    }
  }
  let maxBlockChroma = 0;
  for (let blk = 0; blk < 16; blk++) {
    if (bN[blk]! >= 16) {
      const m = Math.hypot(bDiffA[blk]! / bN[blk]!, bDiffB[blk]! / bN[blk]!);
      if (m > maxBlockChroma) maxBlockChroma = m;
    }
  }

  if (wSum <= 0) return null;
  wMeanA /= wSum;
  wMeanB /= wSum;
  pMeanA /= n;
  pMeanB /= n;
  eMeanA /= n;
  eMeanB /= n;
  for (let q = 0; q < 4; q++) {
    if (qN[q]! > 0) {
      qMeanA[q] /= qN[q]!;
      qMeanB[q] /= qN[q]!;
    }
  }

  let wCov = 0;
  let wVarA = 0;
  let wVarB = 0;
  let pCov = 0;
  let pVarA = 0;
  let pVarB = 0;
  let eCov = 0;
  let eVarA = 0;
  let eVarB = 0;
  const qCov = [0, 0, 0, 0];
  const qVarA = [0, 0, 0, 0];
  const qVarB = [0, 0, 0, 0];

  for (let y = yStart; y < yEnd; y++) {
    const rowA = y * SIMILAR_GRID_SIDE;
    const rowB = (y + dy) * SIMILAR_GRID_SIDE + dx;
    const qRow = y < 12 ? 0 : 2;
    for (let x = xStart; x < xEnd; x++) {
      const iA = rowA + x;
      const iB = rowB + x;
      const la = laArr[iA]!;
      const lb = lbArr[iB]!;
      const ea = eaArr[iA]!;
      const eb = ebArr[iB]!;
      const w = (waArr[iA]! + wbArr[iB]!) * 0.5;

      const dwa = la - wMeanA;
      const dwb = lb - wMeanB;
      wCov += w * dwa * dwb;
      wVarA += w * dwa * dwa;
      wVarB += w * dwb * dwb;

      const dpa = la - pMeanA;
      const dpb = lb - pMeanB;
      pCov += dpa * dpb;
      pVarA += dpa * dpa;
      pVarB += dpb * dpb;

      const dea = ea - eMeanA;
      const deb = eb - eMeanB;
      eCov += dea * deb;
      eVarA += dea * dea;
      eVarB += deb * deb;

      const q = qRow + (x < 12 ? 0 : 1);
      const dqa = la - qMeanA[q]!;
      const dqb = lb - qMeanB[q]!;
      qCov[q] += dqa * dqb;
      qVarA[q] += dqa * dqa;
      qVarB[q] += dqb * dqb;
    }
  }

  return finishAlignmentScore(wCov, wVarA, wVarB, pCov, pVarA, pVarB, eCov, eVarA, eVarB, qN, qCov, qVarA, qVarB, chromaDiffSum / wSum, maxBlockChroma);
}

function sampleBilinear(grid: readonly number[], x: number, y: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = x0 + 1 < SIMILAR_GRID_SIDE ? x0 + 1 : SIMILAR_GRID_SIDE - 1;
  const y1 = y0 + 1 < SIMILAR_GRID_SIDE ? y0 + 1 : SIMILAR_GRID_SIDE - 1;
  const fx = x - x0;
  const fy = y - y0;
  const r0 = y0 * SIMILAR_GRID_SIDE;
  const r1 = y1 * SIMILAR_GRID_SIDE;
  const top = grid[r0 + x0]! * (1 - fx) + grid[r0 + x1]! * fx;
  const bot = grid[r1 + x0]! * (1 - fx) + grid[r1 + x1]! * fx;
  return top * (1 - fy) + bot * fy;
}

function evaluateScaledAlignment(
  a: SimilarShotFeature,
  b: SimilarShotFeature,
  scale: number,
  dx: number,
  dy: number,
): AlignmentEval | null {
  const half = (SIMILAR_GRID_SIDE - 1) * 0.5;
  const maxCoord = SIMILAR_GRID_SIDE - 1;

  let n = 0;
  let wSum = 0;
  let wMeanA = 0;
  let wMeanB = 0;
  let pMeanA = 0;
  let pMeanB = 0;
  let eMeanA = 0;
  let eMeanB = 0;
  let chromaDiffSum = 0;
  const qN = [0, 0, 0, 0];
  const qMeanA = [0, 0, 0, 0];
  const qMeanB = [0, 0, 0, 0];
  const bN = new Int16Array(16);
  const bDiffA = new Float32Array(16);
  const bDiffB = new Float32Array(16);

  for (let y = 0; y < SIMILAR_GRID_SIDE; y++) {
    const by = (y - half) * scale + half + dy;
    if (by < 0 || by > maxCoord) continue;
    const row = y * SIMILAR_GRID_SIDE;
    const qRow = y < 12 ? 0 : 2;
    const bRow = Math.floor(y / 6) * 4;
    for (let x = 0; x < SIMILAR_GRID_SIDE; x++) {
      const bx = (x - half) * scale + half + dx;
      if (bx < 0 || bx > maxCoord) continue;
      const idx = row + x;
      const la = a.lumaGrid[idx]!;
      const lb = sampleBilinear(b.lumaGrid, bx, by);
      const ea = a.edgeGrid[idx]!;
      const eb = sampleBilinear(b.edgeGrid, bx, by);
      const aa = a.chromaA[idx]!;
      const ab = sampleBilinear(b.chromaA, bx, by);
      const ba = a.chromaB[idx]!;
      const bb = sampleBilinear(b.chromaB, bx, by);
      const wb = sampleBilinear(b.fgWeight, bx, by);
      const w = (a.fgWeight[idx]! + wb) * 0.5;
      const da = aa - ab;
      const db = ba - bb;
      const cDiff = Math.abs(da) + Math.abs(db);

      n += 1;
      wSum += w;
      wMeanA += w * la;
      wMeanB += w * lb;
      pMeanA += la;
      pMeanB += lb;
      eMeanA += ea;
      eMeanB += eb;
      chromaDiffSum += w * cDiff;

      const blk = bRow + Math.floor(x / 6);
      bN[blk] += 1;
      bDiffA[blk] += da;
      bDiffB[blk] += db;

      const q = qRow + (x < 12 ? 0 : 1);
      qN[q] += 1;
      qMeanA[q] += la;
      qMeanB[q] += lb;
    }
  }
  let maxBlockChroma = 0;
  for (let blk = 0; blk < 16; blk++) {
    if (bN[blk]! >= 16) {
      const m = Math.hypot(bDiffA[blk]! / bN[blk]!, bDiffB[blk]! / bN[blk]!);
      if (m > maxBlockChroma) maxBlockChroma = m;
    }
  }

  if (n < 300 || wSum <= 0) return null;

  wMeanA /= wSum;
  wMeanB /= wSum;
  pMeanA /= n;
  pMeanB /= n;
  eMeanA /= n;
  eMeanB /= n;
  for (let q = 0; q < 4; q++) {
    if (qN[q]! > 0) {
      qMeanA[q] /= qN[q]!;
      qMeanB[q] /= qN[q]!;
    }
  }

  let wCov = 0;
  let wVarA = 0;
  let wVarB = 0;
  let pCov = 0;
  let pVarA = 0;
  let pVarB = 0;
  let eCov = 0;
  let eVarA = 0;
  let eVarB = 0;
  const qCov = [0, 0, 0, 0];
  const qVarA = [0, 0, 0, 0];
  const qVarB = [0, 0, 0, 0];

  for (let y = 0; y < SIMILAR_GRID_SIDE; y++) {
    const by = (y - half) * scale + half + dy;
    if (by < 0 || by > maxCoord) continue;
    const row = y * SIMILAR_GRID_SIDE;
    const qRow = y < 12 ? 0 : 2;
    for (let x = 0; x < SIMILAR_GRID_SIDE; x++) {
      const bx = (x - half) * scale + half + dx;
      if (bx < 0 || bx > maxCoord) continue;
      const idx = row + x;
      const la = a.lumaGrid[idx]!;
      const lb = sampleBilinear(b.lumaGrid, bx, by);
      const ea = a.edgeGrid[idx]!;
      const eb = sampleBilinear(b.edgeGrid, bx, by);
      const wb = sampleBilinear(b.fgWeight, bx, by);
      const w = (a.fgWeight[idx]! + wb) * 0.5;

      const dwa = la - wMeanA;
      const dwb = lb - wMeanB;
      wCov += w * dwa * dwb;
      wVarA += w * dwa * dwa;
      wVarB += w * dwb * dwb;

      const dpa = la - pMeanA;
      const dpb = lb - pMeanB;
      pCov += dpa * dpb;
      pVarA += dpa * dpa;
      pVarB += dpb * dpb;

      const dea = ea - eMeanA;
      const deb = eb - eMeanB;
      eCov += dea * deb;
      eVarA += dea * dea;
      eVarB += deb * deb;

      const q = qRow + (x < 12 ? 0 : 1);
      const dqa = la - qMeanA[q]!;
      const dqb = lb - qMeanB[q]!;
      qCov[q] += dqa * dqb;
      qVarA[q] += dqa * dqa;
      qVarB[q] += dqb * dqb;
    }
  }

  return finishAlignmentScore(wCov, wVarA, wVarB, pCov, pVarA, pVarB, eCov, eVarA, eVarB, qN, qCov, qVarA, qVarB, chromaDiffSum / wSum, maxBlockChroma);
}

function finishAlignmentScore(
  wCov: number, wVarA: number, wVarB: number,
  pCov: number, pVarA: number, pVarB: number,
  eCov: number, eVarA: number, eVarB: number,
  qN: readonly number[], qCov: readonly number[], qVarA: readonly number[], qVarB: readonly number[],
  meanChromaDiff: number,
  maxBlockChroma: number,
): AlignmentEval {
  const lumaCorr = (wVarA > 1 && wVarB > 1)
    ? clamp(wCov / Math.sqrt(wVarA * wVarB), -1, 1)
    : 0;
  const plainCorr = (pVarA > 1 && pVarB > 1)
    ? clamp(pCov / Math.sqrt(pVarA * pVarB), -1, 1)
    : 0;
  const edgeCorr = (eVarA > 1 && eVarB > 1)
    ? clamp(eCov / Math.sqrt(eVarA * eVarB), -1, 1)
    : 0;

  const chromaSim = clamp(1 - meanChromaDiff / 48, 0, 1);

  const qCorrs: number[] = [];
  for (let q = 0; q < 4; q++) {
    if (qN[q]! >= 30) {
      if (qVarA[q]! > 40 && qVarB[q]! > 40) {
        qCorrs.push(clamp(qCov[q]! / Math.sqrt(qVarA[q]! * qVarB[q]!), -1, 1));
      } else if (qVarA[q]! <= 40 && qVarB[q]! <= 40) {
        qCorrs.push(0.7);
      } else {
        qCorrs.push(0);
      }
    }
  }
  qCorrs.sort((u, v) => u - v);
  const weakQuadCorr = qCorrs.length >= 2
    ? 0.5 * (qCorrs[0]! + qCorrs[1]!)
    : (qCorrs[0] ?? lumaCorr);

  const luma01 = Math.max(0, lumaCorr);
  const plain01 = Math.max(0, plainCorr);
  const edge01 = Math.max(0, edgeCorr);
  const quad01 = Math.max(0, weakQuadCorr);

  let similarity = 0.31 * luma01 + 0.13 * plain01 + 0.16 * quad01 + 0.22 * chromaSim + 0.18 * edge01;

  // Hard vetoes separate lookalike objects (e.g. a white lamp vs a mustard lamp on the same desk)
  // whose foreground edges or 6x6 region colors diverge even when the backdrop matches.
  if (chromaSim < 0.60) similarity *= chromaSim / 0.60;
  if (maxBlockChroma > 12) similarity *= Math.max(0.45, 1 - (maxBlockChroma - 12) / 22);
  if (luma01 < 0.58) similarity *= luma01 / 0.58;
  if (edge01 < 0.48) similarity *= 0.74 + 0.26 * (edge01 / 0.48);

  return { similarity, lumaCorr, chromaSim, edgeCorr };
}

/**
 * Coarse-to-fine alignment & similarity check across small shifts and zoom scales.
 */
export function compareShotFeatures(a: SimilarShotFeature, b: SimilarShotFeature): SimilarShotMatch {
  if (!fastPrefilter(a, b)) {
    return { similarity: 0, shiftX: 0, shiftY: 0, scale: 1, lumaCorr: 0, chromaSim: 0, edgeCorr: 0 };
  }

  let best: SimilarShotMatch = {
    similarity: 0,
    shiftX: 0,
    shiftY: 0,
    scale: 1,
    lumaCorr: 0,
    chromaSim: 0,
    edgeCorr: 0,
  };
  let bestDx = 0;
  let bestDy = 0;

  const consider = (res: AlignmentEval | null, scale: number, dx: number, dy: number) => {
    if (!res || res.similarity <= best.similarity) return;
    bestDx = dx;
    bestDy = dy;
    best = {
      similarity: res.similarity,
      shiftX: clamp(dx / SIMILAR_GRID_SIDE, -0.12, 0.12),
      shiftY: clamp(dy / SIMILAR_GRID_SIDE, -0.12, 0.12),
      scale,
      lumaCorr: res.lumaCorr,
      chromaSim: res.chromaSim,
      edgeCorr: res.edgeCorr,
    };
  };

  // Stage 1: 5 coarse integer-shift anchors at scale=1.0 (zero interpolation).
  for (const [dx, dy] of COARSE_ANCHORS) {
    consider(evaluateIntegerShift(a, b, dx, dy), 1, dx, dy);
    if (best.similarity >= FAST_ACCEPT_SIMILARITY) return best;
  }

  // Reject clearly unrelated frames immediately after the 5 fast probes.
  if (best.similarity < 0.38) return best;

  // Stage 2: refine +-1 integer neighborhood around best anchor at scale=1.0.
  const anchorDx = bestDx;
  const anchorDy = bestDy;
  for (let dy = anchorDy - 1; dy <= anchorDy + 1; dy++) {
    if (dy < -3 || dy > 3) continue;
    for (let dx = anchorDx - 1; dx <= anchorDx + 1; dx++) {
      if (dx < -3 || dx > 3) continue;
      if (dx === anchorDx && dy === anchorDy) continue;
      consider(evaluateIntegerShift(a, b, dx, dy), 1, dx, dy);
      if (best.similarity >= FAST_ACCEPT_SIMILARITY) return best;
    }
  }

  // Stage 3: check slight zoom scales centered around the best shift (handles 5-15% zoom bursts).
  const zoomCenterDx = clamp(bestDx, -2, 2);
  const zoomCenterDy = clamp(bestDy, -2, 2);
  for (const scale of ZOOM_SCALES) {
    consider(evaluateScaledAlignment(a, b, scale, zoomCenterDx, zoomCenterDy), scale, zoomCenterDx, zoomCenterDy);
    if (best.similarity >= FAST_ACCEPT_SIMILARITY) return best;
    if (scale === 0.92 || scale === 1.09) {
      for (const [ox, oy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
        const dx = zoomCenterDx + ox;
        const dy = zoomCenterDy + oy;
        if (dx >= -2 && dx <= 2 && dy >= -2 && dy <= 2) {
          consider(evaluateScaledAlignment(a, b, scale, dx, dy), scale, dx, dy);
          if (best.similarity >= FAST_ACCEPT_SIMILARITY) return best;
        }
      }
    }
  }

  return best;
}

interface PairEdge {
  readonly i: number;
  readonly j: number;
  readonly similarity: number;
  readonly margin: number;
  readonly shiftX: number;
  readonly shiftY: number;
}

/**
 * Ranks shots within a stack from best to worst and assigns one honest reason
 * for the winner (sharpness, border framing, light quality, or level horizon).
 */
export function rankStackShots(
  members: readonly SimilarShotInput[],
  pairShifts: ReadonlyMap<string, { readonly shiftX: number; readonly shiftY: number }>,
): { readonly shots: readonly RankedSimilarShot[]; readonly bestReason: BestShotReasonCode } {
  const features = members.map(m => m.feature);

  const sharpVals = features.map(f => f?.subjectSharpness ?? 0);
  const noiseVals = features.map(f => f?.noise ?? 0);
  const cutVals = features.map(f => f?.borderCutScore ?? 0);
  const tiltVals = features.map(f => (f && f.tiltConfidence >= 0.30 ? Math.abs(f.tiltDegrees) : 0));

  // Exposure / light quality per shot: penalizes truly burnt highlights (>4% pure white on subject),
  // crushed blacks, severe under/overexposure, flat contrast, and heavy sensor noise.
  const rawLightQuality = features.map(f => {
    if (!f) return 0;
    const burntSubj = Math.max(0, f.subjectHighlightsClipped - 0.03);
    const burntAll = Math.max(0, f.highlightsClipped - 0.06);
    const crushedSubj = Math.max(0, f.subjectShadowsClipped - 0.02);
    const crushedAll = Math.max(0, f.shadowsClipped - 0.05);
    const clipPenalty = 2.8 * burntSubj + 0.9 * burntAll + 2.4 * crushedSubj + 0.8 * crushedAll;
    const extremeLuma = f.subjectLumaMean < 0.26
      ? (0.26 - f.subjectLumaMean) * 2.8
      : f.subjectLumaMean > 0.80
        ? (f.subjectLumaMean - 0.80) * 2.6
        : 0;
    const lowContrastPenalty = f.lumaContrast < 0.26 ? (0.26 - f.lumaContrast) * 1.8 : 0;
    const noisePenalty = Math.max(0, (f.noise - 2.5) / 14);
    return clamp(1 - clipPenalty - extremeLuma - lowContrastPenalty - 0.55 * noisePenalty, 0, 1);
  });

  const maxSharp = Math.max(1e-6, ...sharpVals);
  const minSharp = Math.min(...sharpVals);
  const sharpSpread = maxSharp - minSharp;

  const maxLight = Math.max(...rawLightQuality);
  const minLight = Math.min(...rawLightQuality);
  const lightSpread = maxLight - minLight;

  const maxCut = Math.max(...cutVals);
  const minCut = Math.min(...cutVals);
  const cutSpread = maxCut - minCut;

  const maxTilt = Math.max(...tiltVals);
  const minTilt = Math.min(...tiltVals);
  const tiltSpread = maxTilt - minTilt;

  interface ScoredMember {
    readonly member: SimilarShotInput;
    readonly index: number;
    readonly total: number;
  }

  const scored: ScoredMember[] = members.map((member, index) => {
    const sRatio = sharpVals[index]! / maxSharp;
    // Keep sharpness smooth rather than zeroing small margins: on narrow/tall thumbnails
    // a 1-3% sharpness lead is still real focus and must not lose to sub-degree tilt jitter.
    const sharpNorm = sRatio;
    const lightNorm = rawLightQuality[index]!;
    const frameNorm = 1 - cutVals[index]!;
    // Deadband tilt under 1.5 deg so slight angle measurement jitter never overrides sharpness.
    const levelNorm = 1 - clamp(Math.max(0, tiltVals[index]! - 1.5) / 12, 0, 1);

    // Nonlinear defect penalties so severely blurry, chopped, badly lit, or tilted frames never sneak into #1.
    // Only apply border-cut defect when at least one shot in the stack actually frames cleanly (minCut <= 0.24).
    const blurDefect = sRatio < 0.72 ? (0.72 - sRatio) * 0.85 : 0;
    const cutDefect = minCut <= 0.24 && cutVals[index]! - minCut > 0.22 ? (cutVals[index]! - minCut - 0.22) * 0.55 : 0;
    const lightDefect = maxLight - lightNorm > 0.14 ? (maxLight - lightNorm - 0.14) * 0.80 : 0;
    const tiltDefect = tiltVals[index]! - minTilt > 3.5 ? ((tiltVals[index]! - minTilt - 3.5) / 10) * 0.18 : 0;

    // Only credit framing when a genuinely intact frame exists; avoids noisy edge variance on full-bleed scenery.
    const frameNormEffective = minCut <= 0.24 ? frameNorm : 1.0;

    const total =
      0.54 * sharpNorm
      + 0.21 * lightNorm
      + 0.18 * frameNormEffective
      + 0.07 * levelNorm
      - blurDefect
      - cutDefect
      - lightDefect
      - tiltDefect;

    return { member, index, total };
  });

  scored.sort((a, b) => b.total - a.total || sharpVals[b.index]! - sharpVals[a.index]! || a.member.id.localeCompare(b.member.id));

  const winner = scored[0]!;
  const runner = scored[1]!;

  // Pick ONE honest reason matching the decisive advantage of the winning shot.
  const others = scored.slice(1);
  const otherSharpAvg = others.reduce((s, o) => s + sharpVals[o.index]!, 0) / others.length;
  const otherLightAvg = others.reduce((s, o) => s + rawLightQuality[o.index]!, 0) / others.length;
  const otherCutAvg = others.reduce((s, o) => s + cutVals[o.index]!, 0) / others.length;
  const otherTiltAvg = others.reduce((s, o) => s + tiltVals[o.index]!, 0) / others.length;

  const sharpLeadRunner = (sharpVals[winner.index]! - sharpVals[runner.index]!) / maxSharp;
  const sharpLeadStack = (sharpVals[winner.index]! - otherSharpAvg) / maxSharp;
  const sharpWin = 0.85 * sharpLeadRunner + 0.15 * sharpLeadStack;

  const frameLeadRunner = cutVals[runner.index]! - cutVals[winner.index]!;
  const frameLeadStack = otherCutAvg - cutVals[winner.index]!;
  const frameWin = 0.85 * frameLeadRunner + 0.15 * frameLeadStack;

  const lightLeadRunner = rawLightQuality[winner.index]! - rawLightQuality[runner.index]!;
  const lightLeadStack = rawLightQuality[winner.index]! - otherLightAvg;
  const lightWin = 0.85 * lightLeadRunner + 0.15 * lightLeadStack;

  const tiltLeadRunner = (tiltVals[runner.index]! - tiltVals[winner.index]!) / 10;
  const tiltLeadStack = (otherTiltAvg - tiltVals[winner.index]!) / 10;
  const tiltWin = 0.85 * tiltLeadRunner + 0.15 * tiltLeadStack;

  const candidates: Array<{ code: BestShotReasonCode; strength: number; eligible: boolean }> = [
    {
      code: 'sharpest',
      strength: sharpWin * 1.9,
      eligible: sharpVals[winner.index]! >= sharpVals[runner.index]! * 0.995 && sharpSpread > maxSharp * 0.005,
    },
    {
      code: 'nobody-cut-off',
      strength: frameWin * 1.25,
      eligible: cutVals[winner.index]! <= 0.24 && cutSpread > 0.20 && frameWin > 0.18 && cutVals[winner.index]! <= minCut + 0.06,
    },
    {
      code: 'best-light',
      strength: lightWin * 1.2,
      eligible: lightSpread > 0.08 && lightWin > 0.07 && rawLightQuality[winner.index]! >= maxLight - 0.04,
    },
    {
      code: 'most-level',
      strength: tiltWin * 1.1,
      eligible: tiltSpread > 2.2 && tiltWin > 0.20 && tiltVals[winner.index]! <= minTilt + 1.2,
    },
  ];

  const eligible = candidates.filter(c => c.eligible).sort((a, b) => b.strength - a.strength);
  let bestReason: BestShotReasonCode = 'sharpest';
  if (eligible.length > 0) {
    bestReason = eligible[0]!.code;
  } else if (sharpVals[winner.index]! < sharpVals[runner.index]!) {
    if (cutVals[winner.index]! <= 0.24 && frameLeadRunner > 0.08) bestReason = 'nobody-cut-off';
    else if (lightLeadRunner > 0.02) bestReason = 'best-light';
    else if (tiltLeadRunner > 0.15) bestReason = 'most-level';
  }

  const winnerId = winner.member.id;
  const winnerSharp = sharpVals[winner.index]!;
  const winnerLight = rawLightQuality[winner.index]!;
  const winnerCut = cutVals[winner.index]!;
  const winnerTilt = tiltVals[winner.index]!;
  const winnerNoise = noiseVals[winner.index]!;

  const shots: RankedSimilarShot[] = scored.map((entry, rank) => {
    const f = entry.member.feature;
    const isBest = rank === 0;
    let runnerUpNote: RunnerUpNoteCode = null;
    if (!isBest) {
      const sGap = (winnerSharp - sharpVals[entry.index]!) / maxSharp;
      const cGap = cutVals[entry.index]! - winnerCut;
      const lGap = winnerLight - rawLightQuality[entry.index]!;
      const tGap = tiltVals[entry.index]! - winnerTilt;
      if (cGap > 0.16) runnerUpNote = 'cut-off';
      else if (sGap > 0.10) runnerUpNote = 'softer';
      else if (lGap > 0.11 || (noiseVals[entry.index]! - winnerNoise > 5 && lGap > 0.05)) runnerUpNote = 'clipped-light';
      else if (tGap > 3.0) runnerUpNote = 'tilted';
    }

    let shiftX = 0;
    let shiftY = 0;
    if (!isBest) {
      const direct = pairShifts.get(`${winnerId}|${entry.member.id}`);
      const reverse = pairShifts.get(`${entry.member.id}|${winnerId}`);
      if (direct) {
        shiftX = direct.shiftX;
        shiftY = direct.shiftY;
      } else if (reverse) {
        shiftX = -reverse.shiftX;
        shiftY = -reverse.shiftY;
      }
    }

    return {
      id: entry.member.id,
      score: Math.round(entry.total * 1000) / 1000,
      isBest,
      bestReason: isBest ? bestReason : null,
      runnerUpNote,
      shiftX,
      shiftY,
      subjectX: f?.subjectX ?? 0.5,
      subjectY: f?.subjectY ?? 0.5,
    };
  });

  return { shots, bestReason };
}

/**
 * Groups similar shots into non-chaining stacks and ranks each stack best-first.
 *
 * Uses average-linkage + minimum-linkage checks during agglomerative merging so
 * bursts of 2..20 shots form tight stacks without transitive drift across scenes.
 */
export function groupSimilarShots(inputs: readonly SimilarShotInput[]): SimilarShotsGrouping {
  const n = inputs.length;
  if (n < 2) {
    return { stacks: [], singles: inputs.map(i => i.id) };
  }

  const pairKey = (i: number, j: number) => (i < j ? `${i}:${j}` : `${j}:${i}`);
  const pairSims = new Map<string, number>();
  const pairShifts = new Map<string, { readonly shiftX: number; readonly shiftY: number }>();
  const edges: PairEdge[] = [];

  for (let i = 0; i < n; i++) {
    const a = inputs[i]!;
    if (!a.feature) continue;
    for (let j = i + 1; j < n; j++) {
      const b = inputs[j]!;
      if (!b.feature) continue;
      const threshold = requiredVisualThreshold(a, b);
      if (threshold === null) continue;

      const match = compareShotFeatures(a.feature, b.feature);
      if (match.similarity >= threshold - 0.08) {
        pairSims.set(pairKey(i, j), match.similarity);
        pairShifts.set(`${a.id}|${b.id}`, { shiftX: match.shiftX, shiftY: match.shiftY });
      }
      if (match.similarity >= threshold) {
        edges.push({
          i,
          j,
          similarity: match.similarity,
          margin: match.similarity - threshold,
          shiftX: match.shiftX,
          shiftY: match.shiftY,
        });
      }
    }
  }

  edges.sort((a, b) => b.similarity - a.similarity || b.margin - a.margin);

  const clusterOf = new Int32Array(n);
  const clusters: number[][] = [];
  for (let i = 0; i < n; i++) {
    clusterOf[i] = i;
    clusters.push([i]);
  }

  for (const edge of edges) {
    const cA = clusterOf[edge.i]!;
    const cB = clusterOf[edge.j]!;
    if (cA === cB) continue;

    const membersA = clusters[cA]!;
    const membersB = clusters[cB]!;

    let crossSum = 0;
    let crossCount = 0;
    let compatible = true;

    for (const u of membersA) {
      const inU = inputs[u]!;
      for (const v of membersB) {
        const inV = inputs[v]!;
        const thresh = requiredVisualThreshold(inU, inV);
        if (thresh === null) {
          compatible = false;
          break;
        }
        const tU = inU.capture?.capturedAt;
        const tV = inV.capture?.capturedAt;
        if (typeof tU === 'number' && typeof tV === 'number' && Math.abs(tU - tV) > MAX_STACK_SPAN_MS) {
          compatible = false;
          break;
        }
        let sim = pairSims.get(pairKey(u, v));
        if (sim === undefined && inU.feature && inV.feature) {
          const m = compareShotFeatures(inU.feature, inV.feature);
          sim = m.similarity;
          pairSims.set(pairKey(u, v), sim);
          pairShifts.set(`${inU.id}|${inV.id}`, { shiftX: m.shiftX, shiftY: m.shiftY });
        }
        const value = sim ?? 0;
        if (value < thresh - 0.14) {
          compatible = false;
          break;
        }
        crossSum += value;
        crossCount += 1;
      }
      if (!compatible) break;
    }

    if (!compatible || crossCount === 0) continue;
    const avgSim = crossSum / crossCount;
    const requiredAvg = requiredVisualThreshold(inputs[edge.i]!, inputs[edge.j]!) ?? 0.79;
    if (avgSim < requiredAvg - 0.03) continue;

    const target = cA < cB ? cA : cB;
    const source = cA < cB ? cB : cA;
    for (const member of clusters[source]!) {
      clusters[target]!.push(member);
      clusterOf[member] = target;
    }
    clusters[source] = [];
  }

  const stacks: SimilarShotStack[] = [];
  const singles: string[] = [];

  const orderedClusters = clusters
    .filter(c => c.length > 0)
    .sort((a, b) => Math.min(...a) - Math.min(...b));

  for (const memberIndices of orderedClusters) {
    if (memberIndices.length < 2) {
      singles.push(inputs[memberIndices[0]!]!.id);
      continue;
    }
    const members = memberIndices.map(idx => inputs[idx]!);
    let simSum = 0;
    let simCount = 0;
    for (let a = 0; a < memberIndices.length; a++) {
      for (let b = a + 1; b < memberIndices.length; b++) {
        simSum += pairSims.get(pairKey(memberIndices[a]!, memberIndices[b]!)) ?? 0;
        simCount += 1;
      }
    }
    const { shots, bestReason } = rankStackShots(members, pairShifts);
    const bestId = shots[0]!.id;
    stacks.push({
      id: `stack:${[...members.map(m => m.id)].sort().join(',')}`,
      shots,
      bestId,
      bestReason,
      cohesion: simCount > 0 ? Math.round((simSum / simCount) * 1000) / 1000 : 1,
    });
  }

  return { stacks, singles };
}

/**
 * True when a photo has a hand-assigned star rating (1..5).
 */
export function isHandRated(ref: Pick<LibraryDocumentRef, 'rating'>): boolean {
  return typeof ref.rating === 'number' && ref.rating >= 1 && ref.rating <= 5;
}

/**
 * True when a photo has already been picked or rated by hand.
 * Automatic bulk actions must never alter hand-picked or hand-rated photos.
 */
export function isHandChosenOrRated(ref: Pick<LibraryDocumentRef, 'flag' | 'rating'>): boolean {
  return ref.flag === 'pick' || isHandRated(ref);
}

/**
 * Plans flag changes for "Keep the best of each" across stacks.
 *
 * Rules:
 * - Nothing is ever deleted.
 * - Any photo already picked (`flag === 'pick'`) or rated (`rating` 1..5) is NEVER changed.
 * - Any stack that already has a hand-picked or hand-rated photo (checked against `fullStacksById`
 *   when a filter is active so hidden manual choices still protect the stack) is left untouched.
 * - In every remaining stack, the highest-ranked non-rejected shot gets `'pick'` and the
 *   remaining unflagged/unrated shots in that stack get `'reject'`.
 */
export function planKeepBestOfEachFlags(
  stacks: readonly SimilarShotStack[],
  documentsById: ReadonlyMap<string, Pick<LibraryDocumentRef, 'id' | 'flag' | 'rating'>>,
  fullStacksById?: ReadonlyMap<string, SimilarShotStack>,
): { readonly decisions: readonly FlagDecision[]; readonly stacksAffected: number; readonly skippedManualStacks: number } {
  const decisions: FlagDecision[] = [];
  let stacksAffected = 0;
  let skippedManualStacks = 0;

  for (const stack of stacks) {
    const fullStack = fullStacksById?.get(stack.id) ?? stack;
    const fullRefs = fullStack.shots
      .map(shot => documentsById.get(shot.id))
      .filter((ref): ref is Pick<LibraryDocumentRef, 'id' | 'flag' | 'rating'> => ref !== undefined);
    if (fullRefs.length < 2) continue;

    if (fullRefs.some(isHandChosenOrRated)) {
      skippedManualStacks += 1;
      continue;
    }

    const keeper = fullRefs.find(ref => ref.flag !== 'reject');
    if (!keeper) continue;

    let changedInStack = false;
    if (keeper.flag !== 'pick') {
      decisions.push({ id: keeper.id, flag: 'pick' });
      changedInStack = true;
    }
    for (const ref of fullRefs) {
      if (ref.id === keeper.id) continue;
      if (ref.flag === 'reject' || isHandChosenOrRated(ref)) continue;
      decisions.push({ id: ref.id, flag: 'reject' });
      changedInStack = true;
    }
    if (changedInStack) stacksAffected += 1;
  }

  return { decisions, stacksAffected, skippedManualStacks };
}

/**
 * Plans flag changes for keeping one chosen shot inside a single stack and
 * setting the other shots aside (as rejected).
 *
 * Never alters any other photo in the stack that was already picked or rated by hand,
 * unless its pick came from an earlier `K` / "Keep the best of each" choice in this
 * review session (`replaceablePickIds`) and it carries no star rating — letting a person
 * change their mind cleanly with `K`.
 */
export function planKeepOneInStackFlags(
  stack: SimilarShotStack,
  keepId: string,
  documentsById: ReadonlyMap<string, Pick<LibraryDocumentRef, 'id' | 'flag' | 'rating'>>,
  replaceablePickIds?: ReadonlySet<string>,
): { readonly decisions: readonly FlagDecision[]; readonly sparedManualCount: number } {
  const decisions: FlagDecision[] = [];
  let sparedManualCount = 0;

  const keeper = documentsById.get(keepId);
  if (!keeper) return { decisions, sparedManualCount };

  if (keeper.flag !== 'pick') {
    decisions.push({ id: keeper.id, flag: 'pick' });
  }

  for (const shot of stack.shots) {
    if (shot.id === keepId) continue;
    const ref = documentsById.get(shot.id);
    if (!ref) continue;
    const isReplaceableSessionPick =
      ref.flag === 'pick' && !isHandRated(ref) && Boolean(replaceablePickIds?.has(ref.id));
    if (isHandChosenOrRated(ref) && !isReplaceableSessionPick) {
      sparedManualCount += 1;
      continue;
    }
    if (ref.flag !== 'reject') {
      decisions.push({ id: ref.id, flag: 'reject' });
    }
  }

  return { decisions, sparedManualCount };
}
