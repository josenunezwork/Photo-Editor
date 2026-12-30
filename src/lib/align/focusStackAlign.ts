/**
 * Chained Normalized Gradient Field (NGF) alignment for Focus Stack.
 *
 * Across a focus rail or handheld focus bracket, changing focus shifts magnification slightly
 * ("focus breathing") and blurs edges so Harris corners vanish or drift around bokeh rims.
 * Edge *direction* (`n = grad / sqrt(|grad|^2 + eps^2)`) stays invariant under isotropic blur,
 * so minimizing `mean(1 - max(0, n1 · n2)^2)` coarse-to-fine (1/4 -> 1/2 -> 1) over 4-DOF
 * similarity (scale, rotation, translation) aligns adjacent focus slices cleanly while keeping
 * stationary tripod stacks at exact identity.
 *
 * Pure math, zero DOM/React dependencies. Pinned to `menu-rare-photographic-merge`.
 */

import { invertHomography, type Homography } from '@/lib/homography';
import type { RgbaImage } from '@/lib/pixelOps/rgbaImage';

import {
  IDENTITY_HOMOGRAPHY, isSaneHomography, maxCornerDisplacement, multiplyHomography, rescaleHomography,
  rgbaToWorkingGray, type GrayFloatImage,
} from './featureMatch';
import {
  buildNgfLevel, IDENTITY_NGF_SIM, measureNgfAgreement, reduceGray2x, simToHomography,
  solveNgfPyramidSimilarity, type NgfLevel,
} from './ngfSimilarityAlign';

interface NgfPyramid {
  /** Coarsest first (`1/4`, `1/2`, `1` of working resolution). */
  readonly levels: readonly NgfLevel[];
}

export interface FocusPairAlignmentResult {
  readonly aligned: boolean;
  readonly forwardH: Homography;
  readonly backwardH: Homography;
  readonly isIdentity: boolean;
  readonly costIdentity: number;
  readonly costFitted: number;
  readonly signedAgreement: number;
  readonly overlapFraction: number;
}

function buildNgfPyramid(img: RgbaImage, maxLongEdge = 1400): NgfPyramid {
  const work = rgbaToWorkingGray(img.data, img.width, img.height, maxLongEdge);
  const grays: GrayFloatImage[] = [work];
  while (grays.length < 3 && Math.min(grays[grays.length - 1]!.width, grays[grays.length - 1]!.height) >= 120) {
    grays.push(reduceGray2x(grays[grays.length - 1]!));
  }
  grays.reverse();
  const levels = grays.map((g, idx) => {
    const isFine = idx === grays.length - 1;
    const stride = isFine && Math.max(g.width, g.height) >= 800 ? 2 : 1;
    return buildNgfLevel(g, { sampleStride: stride, minNormSq: 0.12 });
  });
  return { levels };
}

function alignFocusPairPyramids(
  baseW: number,
  baseH: number,
  pyrA: NgfPyramid,
  movW: number,
  movH: number,
  pyrB: NgfPyramid,
): FocusPairAlignmentResult {
  const fail = (costIdentity = 1, costFitted = 1, signedAgreement = 0, overlapFraction = 0): FocusPairAlignmentResult => ({
    aligned: false,
    forwardH: IDENTITY_HOMOGRAPHY,
    backwardH: IDENTITY_HOMOGRAPHY,
    isIdentity: false,
    costIdentity,
    costFitted,
    signedAgreement,
    overlapFraction,
  });

  if (Math.min(baseW, baseH, movW, movH) < 32) return fail();
  const depth = Math.min(pyrA.levels.length, pyrB.levels.length);
  const fineA = pyrA.levels[depth - 1]!;
  const fineB = pyrB.levels[depth - 1]!;
  if (fineA.samples.length < 32 || fineB.meanGrad < 1e-4) return fail();

  const { sim: cur, costIdentity, costFitted } = solveNgfPyramidSimilarity(pyrA.levels, pyrB.levels, {
    minSamples: 32,
    maxProbeCap: 12,
    probeFraction: 0.12,
    coarseIters: 14,
    coarseIdIters: 12,
    midIters: 14,
    fineIters: 16,
  });

  const scoreId = Math.max(0, 1 - costIdentity);
  const scoreFit = Math.max(0, 1 - costFitted);
  const relImprovement = (scoreFit - scoreId) / Math.max(0.01, scoreId);

  const workBackH = simToHomography(cur, fineA.cx, fineA.cy, fineB.cx, fineB.cy);
  const fullBackH = rescaleHomography(
    workBackH, fineA.width, fineA.height, fineB.width, fineB.height, baseW, baseH, movW, movH,
  );
  const dispFull = maxCornerDisplacement(fullBackH, baseW, baseH);

  // Keep exact identity unless the fitted similarity clearly improves NGF alignment (tripod stacks
  // sit below ~0.35% relative improvement; genuine handheld motion exceeds 0.45% and 2+ px).
  const sameSize = baseW === movW && baseH === movH;
  const keepIdentity = sameSize && (
    dispFull < 0.50
    || costFitted >= costIdentity
    || (relImprovement < 0.0040 && (scoreFit - scoreId) < 0.0013)
  );

  const chosenSim = keepIdentity ? IDENTITY_NGF_SIM : cur;
  const finalCost = keepIdentity ? costIdentity : costFitted;
  const { signedAgreement, overlapFraction } = measureNgfAgreement(fineA, fineB, chosenSim, {
    gridDivisor: 90,
    minSamples: 48,
  });

  // Refuse unrelated photos cleanly without bending them.
  const aligned = overlapFraction >= 0.45 && signedAgreement >= 0.16 && (1 - finalCost) >= 0.08;
  if (!aligned) return fail(costIdentity, finalCost, signedAgreement, overlapFraction);

  if (keepIdentity) {
    return {
      aligned: true,
      forwardH: IDENTITY_HOMOGRAPHY,
      backwardH: IDENTITY_HOMOGRAPHY,
      isIdentity: true,
      costIdentity,
      costFitted: costIdentity,
      signedAgreement,
      overlapFraction,
    };
  }

  const forwardH = invertHomography(fullBackH);
  if (!forwardH || !isSaneHomography(forwardH, movW, movH, baseW, baseH)) {
    return fail(costIdentity, finalCost, signedAgreement, overlapFraction);
  }
  return {
    aligned: true,
    forwardH,
    backwardH: fullBackH,
    isIdentity: false,
    costIdentity,
    costFitted: finalCost,
    signedAgreement,
    overlapFraction,
  };
}

/**
 * Aligns one focus-stack slice `mov` against an adjacent focus slice `base` using coarse-to-fine
 * Normalized Gradient Fields over 4-DOF similarity (scale, rotation, translation).
 * Keeps exact identity unless the fitted transform clearly lowers NGF cost; refuses unrelated
 * photos cleanly without bending them.
 */
export function alignFocusPairNgf(
  base: RgbaImage,
  mov: RgbaImage,
  basePyr?: NgfPyramid,
  movPyr?: NgfPyramid,
): FocusPairAlignmentResult {
  if (Math.min(base.width, base.height, mov.width, mov.height) < 32) {
    return {
      aligned: false,
      forwardH: IDENTITY_HOMOGRAPHY,
      backwardH: IDENTITY_HOMOGRAPHY,
      isIdentity: false,
      costIdentity: 1,
      costFitted: 1,
      signedAgreement: 0,
      overlapFraction: 0,
    };
  }
  return alignFocusPairPyramids(
    base.width,
    base.height,
    basePyr ?? buildNgfPyramid(base),
    mov.width,
    mov.height,
    movPyr ?? buildNgfPyramid(mov),
  );
}

/**
 * Chains adjacent focus-stack slices outward from the middle slice (`referenceIndex = N >> 1`),
 * composing 4-DOF similarity homographies along the chain so opposite depth planes never align
 * directly across heavy defocus. Releases each consumed input immediately once its chain link
 * finishes, keeping peak resident memory to `N + 1` frames.
 */
export function alignFocusStackChained(
  images: readonly RgbaImage[],
  warp: (src: RgbaImage, outW: number, outH: number, backwardH: Homography) => RgbaImage,
  opts: {
    readonly referenceIndex?: number;
    readonly onProgress?: (fraction: number, step: string) => void;
    readonly releaseInput?: (index: number) => void;
  } = {},
): {
  readonly referenceIndex: number;
  readonly images: RgbaImage[];
  readonly alignedCount: number;
  readonly unalignedIndices: number[];
} {
  const count = images.length;
  const refIdx = opts.referenceIndex ?? (count >> 1);
  const ref = images[refIdx]!;
  if (Math.min(ref.width, ref.height) < 64) {
    return { referenceIndex: refIdx, images: [...images], alignedCount: Math.max(0, count - 1), unalignedIndices: [] };
  }

  opts.onProgress?.(0.05, 'Finding shared edges…');
  const alignedImages: RgbaImage[] = new Array(count);
  alignedImages[refIdx] = ref;
  const unalignedIndices: number[] = [];
  let alignedCount = 0;
  let doneSteps = 0;

  const refPyr = buildNgfPyramid(ref);

  const runChain = (indices: readonly number[]): void => {
    let parentIdx = refIdx;
    let parentPyr = refPyr;
    let parentBackH: Homography = IDENTITY_HOMOGRAPHY;
    let parentW = ref.width;
    let parentH = ref.height;

    for (let stepIdx = 0; stepIdx < indices.length; stepIdx += 1) {
      const idx = indices[stepIdx]!;
      const src = images[idx]!;
      doneSteps += 1;
      opts.onProgress?.(0.10 + (0.65 * doneSteps) / Math.max(1, count - 1), `Lining up shot ${doneSteps + 1} of ${count}…`);

      const curPyr = buildNgfPyramid(src);
      let pair = alignFocusPairPyramids(parentW, parentH, parentPyr, src.width, src.height, curPyr);
      let chainBackH: Homography | null = pair.aligned
        ? multiplyHomography(pair.backwardH, parentBackH)
        : null;
      if (chainBackH) {
        const chainFwdH = invertHomography(chainBackH);
        const centerMapped = chainFwdH
          ? {
            x: (chainFwdH[0] * src.width * 0.5 + chainFwdH[1] * src.height * 0.5 + chainFwdH[2]) / (chainFwdH[6] * src.width * 0.5 + chainFwdH[7] * src.height * 0.5 + chainFwdH[8]),
            y: (chainFwdH[3] * src.width * 0.5 + chainFwdH[4] * src.height * 0.5 + chainFwdH[5]) / (chainFwdH[6] * src.width * 0.5 + chainFwdH[7] * src.height * 0.5 + chainFwdH[8]),
          }
          : null;
        const shiftOk = centerMapped !== null
          && Math.abs(centerMapped.x - ref.width * 0.5) <= ref.width * 0.45
          && Math.abs(centerMapped.y - ref.height * 0.5) <= ref.height * 0.45;
        if (!chainFwdH || !shiftOk || !isSaneHomography(chainFwdH, src.width, src.height, ref.width, ref.height, 0.5, 2.0)) {
          chainBackH = null;
        }
      }

      if (!chainBackH && parentIdx !== refIdx) {
        pair = alignFocusPairPyramids(ref.width, ref.height, refPyr, src.width, src.height, curPyr);
        if (pair.aligned) chainBackH = pair.backwardH;
      }

      if (chainBackH) {
        const isId = src.width === ref.width && src.height === ref.height && maxCornerDisplacement(chainBackH, ref.width, ref.height) < 0.15;
        alignedImages[idx] = isId ? src : warp(src, ref.width, ref.height, chainBackH);
        alignedCount += 1;
        parentIdx = idx;
        parentPyr = curPyr;
        parentBackH = isId ? IDENTITY_HOMOGRAPHY : chainBackH;
        parentW = src.width;
        parentH = src.height;
      } else {
        alignedImages[idx] = src;
        unalignedIndices.push(idx);
      }
      // Release the consumed input slot right after building `curPyr` and warping, keeping peak memory to N + 1 frames.
      opts.releaseInput?.(idx);
    }
  };

  const right: number[] = [];
  for (let i = refIdx + 1; i < count; i += 1) right.push(i);
  const left: number[] = [];
  for (let i = refIdx - 1; i >= 0; i -= 1) left.push(i);

  runChain(right);
  runChain(left);

  unalignedIndices.sort((a, b) => a - b);
  return { referenceIndex: refIdx, images: alignedImages, alignedCount, unalignedIndices };
}
