import { homographyFromUnitSquare, type QuadCorners } from '@/lib/homography';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import type { RgbaImage, Size } from '@/lib/marketplace/types';
import {
  computeDefaultMarkTargetRect,
  explicitBoxCoverage,
  findClearRectInMask,
  fitSurfaceArtworkInPanel,
  hasClippedAssetInk,
  inspectProjectedClearance,
  normRectToCropRect,
} from '@/lib/automation/generalImage/assetPlacement';
import { cylinderWrapBounds, detectCylindricalSurface, fitArtworkOnCylinder, type CylinderSurface, type CylinderWrap } from '@/lib/automation/generalImage/cylinderSurface';
import { applyExteriorRingGrain } from '@/lib/automation/generalImage/detailTransfer';
import { planGeneralImageFrame, renderGeneralImageFrame } from '@/lib/automation/generalImage/framingRaster';
import {
  brandMarkBoxCorners,
  compositeBrandMarkChannel,
  detectImageSurfacePanel,
  fitBrandMarkToSlot,
  fitSurfaceArtwork,
  measureFlatSurfaceShading,
  oldMarkSubQuad,
  measurePlacedArtworkGradientCorrelation,
  measureSurfacePanel,
  paintBrandMark,
  projectReplacementMarkOntoCleanPlate,
  type PlacedArtworkGradientCorrelation,
} from '@/lib/automation/generalImage/logoPlacement';
import { ASSET_BOX_OUTSIDE_PART_COPY, BRAND_MARK_ASPECT_MISMATCH_COPY } from '@/lib/automation/generalImage/logoPlacementCopy';
import { computeRing, DEFAULT_MATTE_BAND_PX } from '@/lib/automation/generalImage/matteExpr';
import { replaceCornerInCrop } from '@/lib/automation/generalImage/operationRaster';
import { completePaidMarkFootprint } from '@/lib/automation/generalImage/paidMarkFootprint';
import { paidPatchPrompt } from '@/lib/automation/generalImage/paidPatchPrompt';
import { computePhotoPhysicsProfile, encodedLuma } from '@/lib/automation/generalImage/photoPhysicsProfile';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { maskBoundingBox } from '@/lib/automation/generalImage/sceneModelAnalysis';
import { screenedPoissonBlend } from '@/lib/automation/generalImage/screenedPoissonBlend';
import type { NormRect, PixelRect, ResolvedMatte, RgbCrop, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { fillMatchRing } from './fillSource';
import { evaluateGeneratedVsLocalDraft } from './generatedDraftSelection';
import { inpaintSourcePlugin, runDeviceDonorInpaint } from './inpaintSource';
import {
  clampCropToMatte,
  SourceUnavailableError,
  type AssetMarkReplaceContext,
  type SourceExecutionContext,
  type SourcePlugin,
} from './types';

// Lazy-loaded inside async executeMarkReplaceSandwich to avoid an evaluation-time cycle
// through paidPatchCompetition -> compete -> runSource -> assetSource.
type PaidPatchCompetitionModule = typeof import('./paidPatchCompetition');
let paidPatchCompetitionPromise: Promise<PaidPatchCompetitionModule> | null = null;
function loadPaidPatchCompetition(): Promise<PaidPatchCompetitionModule> {
  paidPatchCompetitionPromise ??= import('./paidPatchCompetition');
  return paidPatchCompetitionPromise;
}

const DEFAULT_SANDWICH_GAMMA = 0.75;
const DEFAULT_SANDWICH_SHADE_RANGE: readonly [number, number] = Object.freeze([0.55, 1.35]);

export type MarkReplaceSubstrateSource =
  | 'none'
  | 'local-remove-mark'
  | 'local-donor'
  | 'local-match-ring'
  | 'paid-clean-plate';

export interface MarkReplaceSandwichCounters {
  readonly reached: number;
  readonly needsPaidTriggered: number;
  readonly localCleanWins: number;
  readonly paidEscalated: number;
  readonly paidAccepted: number;
  readonly paidRejected: number;
  readonly clippedRefused: number;
}

export interface MarkReplaceSandwichResult {
  readonly crop: RgbCrop;
  readonly cleanPlate: RgbCrop;
  readonly localCleanPlate: RgbCrop;
  readonly substrateSource: MarkReplaceSubstrateSource;
  readonly corners: QuadCorners;
  readonly usedRingGrain: boolean;
  readonly artworkGradientCorrelation: PlacedArtworkGradientCorrelation;
  readonly counters: MarkReplaceSandwichCounters;
}

export interface MarkReplaceSandwichInput {
  readonly rgbCrop: RgbCrop;
  readonly asset: RgbaImage;
  readonly allowed: Uint8Array;
  readonly ring: Uint8Array;
  readonly markReplace: AssetMarkReplaceContext;
  readonly ctx?: SourceExecutionContext;
  readonly opacity?: number;
}

function intersectAllowedMask(
  allowed: Uint8Array,
  protectedMask?: Uint8Array,
  personMask?: Uint8Array,
): Uint8Array {
  const out = new Uint8Array(allowed.length);
  for (let i = 0; i < allowed.length; i++) {
    if (allowed[i]! === 0) continue;
    if (protectedMask && protectedMask[i]! > 0) continue;
    if (personMask && personMask[i]! > 0) continue;
    out[i] = allowed[i]!;
  }
  return out;
}

function buildEffectiveOldMark(
  oldMarkAlpha: Uint8Array,
  effectiveAllowed: Uint8Array,
): { readonly mask: Uint8Array; readonly activePixels: number; readonly clippedPixels: number } {
  const mask = new Uint8Array(oldMarkAlpha.length);
  let activePixels = 0;
  let clippedPixels = 0;
  for (let i = 0; i < oldMarkAlpha.length; i++) {
    if (oldMarkAlpha[i]! === 0) continue;
    if (effectiveAllowed[i]! === 0) {
      clippedPixels++;
      continue;
    }
    mask[i] = 255;
    activePixels++;
  }
  return { mask, activePixels, clippedPixels };
}

async function runLocalOldMarkRemoval(
  rgbCrop: RgbCrop,
  oldMark: Uint8Array,
  oldRing: Uint8Array,
  localMethod: AssetMarkReplaceContext['localMethod'],
  ctx: SourceExecutionContext,
): Promise<{
  readonly cleanPlate: RgbCrop;
  readonly sourceKind: Extract<MarkReplaceSubstrateSource, 'local-remove-mark' | 'local-donor' | 'local-match-ring'>;
  readonly donorRefused: boolean;
}> {
  let markRemovalTried = false;
  if (localMethod === 'remove-mark' && ctx.runWorkerMarkRemoval) {
    markRemovalTried = true;
    try {
      const removed = await ctx.runWorkerMarkRemoval({ rgbCrop, alpha: oldMark, ring: oldRing });
      return {
        cleanPlate: clampCropToMatte(rgbCrop, removed, oldMark, { preserveAlpha: true, linearBlend: true }),
        sourceKind: 'local-remove-mark',
        donorRefused: false,
      };
    } catch (error) {
      if (!(error instanceof SourceUnavailableError)) throw error;
    }
  }
  if (localMethod === 'match-ring') {
    const filled = fillMatchRing(rgbCrop, oldMark, oldRing);
    return {
      cleanPlate: clampCropToMatte(rgbCrop, filled, oldMark, { preserveAlpha: true, linearBlend: true }),
      sourceKind: 'local-match-ring',
      donorRefused: false,
    };
  }
  try {
    const donor = await inpaintSourcePlugin.execute(
      { inpaint: 'donor' },
      rgbCrop,
      oldMark,
      oldRing,
      { ...ctx, fullPhoto: ctx.fullPhoto ?? rgbCrop },
    );
    return {
      cleanPlate: clampCropToMatte(rgbCrop, donor, oldMark, { preserveAlpha: true, linearBlend: true }),
      sourceKind: 'local-donor',
      donorRefused: false,
    };
  } catch (error) {
    if (!(error instanceof SourceUnavailableError)) throw error;
    // An unverified donor must not fall straight to a flat fill: the worker removal can synthesise texture.
    if (!markRemovalTried && ctx.runWorkerMarkRemoval) {
      try {
        const removed = await ctx.runWorkerMarkRemoval({ rgbCrop, alpha: oldMark, ring: oldRing });
        return {
          cleanPlate: clampCropToMatte(rgbCrop, removed, oldMark, { preserveAlpha: true, linearBlend: true }),
          sourceKind: 'local-remove-mark',
          donorRefused: true,
        };
      } catch (removalError) {
        if (!(removalError instanceof SourceUnavailableError)) throw removalError;
      }
    }
    const filled = fillMatchRing(rgbCrop, oldMark, oldRing);
    return {
      cleanPlate: clampCropToMatte(rgbCrop, filled, oldMark, { preserveAlpha: true, linearBlend: true }),
      sourceKind: 'local-match-ring',
      donorRefused: true,
    };
  }
}

/** Restores measured sensor grain only after local and paid clean-plate selection is complete. */
export function restoreLocalCleanPlateGrain(
  source: RgbCrop, plate: RgbCrop, oldMark: Uint8Array, effectiveAllowed: Uint8Array,
): RgbCrop {
  const { width, height } = source;
  const pixels = width * height;
  if (plate.width !== width || plate.height !== height || source.data.length !== pixels * 4
    || plate.data.length !== pixels * 4 || oldMark.length !== pixels || effectiveAllowed.length !== pixels) return plate;
  const mask = new Uint8Array(pixels);
  for (let i = 0; i < pixels; i++) mask[i] = effectiveAllowed[i]! > 0 ? oldMark[i]! : 0;
  const bounds = maskBoundingBox(mask, width, height, 1);
  if (!bounds) return plate;
  const ring = computeRing(mask, width, height, 8);
  const ringResiduals: number[] = [];
  let observedEnergy = 0, observedCount = 0;
  const residual = (data: Uint8Array, i: number) => encodedLuma(data, i * 4)
    - (encodedLuma(data, (i - 1) * 4) + encodedLuma(data, (i + 1) * 4)
      + encodedLuma(data, (i - width) * 4) + encodedLuma(data, (i + width) * 4)) / 4;
  for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
    const i = y * width + x;
    if (mask[i] && mask[i - 1] && mask[i + 1] && mask[i - width] && mask[i + width]
      && plate.data[i * 4 + 3] === 255 && plate.data[(i - 1) * 4 + 3] === 255
      && plate.data[(i + 1) * 4 + 3] === 255 && plate.data[(i - width) * 4 + 3] === 255
      && plate.data[(i + width) * 4 + 3] === 255) {
      observedEnergy += residual(plate.data, i) ** 2;
      observedCount++;
    }
    if (!ring[i] || mask[i] || mask[i - 1] || mask[i + 1] || mask[i - width] || mask[i + width]) continue;
    if (!effectiveAllowed[i] || !effectiveAllowed[i - 1] || !effectiveAllowed[i + 1]
      || !effectiveAllowed[i - width] || !effectiveAllowed[i + width]) continue;
    if (source.data[i * 4 + 3] !== 255 || source.data[(i - 1) * 4 + 3] !== 255
      || source.data[(i + 1) * 4 + 3] !== 255 || source.data[(i - width) * 4 + 3] !== 255
      || source.data[(i + width) * 4 + 3] !== 255) continue;
    ringResiduals.push(residual(source.data, i));
  }
  if (ringResiduals.length < 16 || observedCount < 16) return plate;
  const magnitudes = ringResiduals.map(Math.abs).sort((a, b) => a - b);
  const limit = Math.max(1.5, 3.5 * 1.4826 * magnitudes[magnitudes.length >> 1]!);
  let expectedEnergy = 0, expectedCount = 0;
  for (const value of ringResiduals) if (Math.abs(value) <= limit) { expectedEnergy += value * value; expectedCount++; }
  if (expectedCount < 16) return plate;
  const expectedRms = Math.sqrt(expectedEnergy / expectedCount);
  if (expectedRms < 1 || Math.sqrt(observedEnergy / observedCount) / expectedRms >= 0.55) return plate;
  const output = plate.data.slice();
  const applied = applyExteriorRingGrain({
    source, output, bounds, physics: computePhotoPhysicsProfile(source),
    excludedAt: (x, y) => mask[y * width + x]! > 0 || effectiveAllowed[y * width + x]! === 0,
    weightAt: (x, y) => mask[y * width + x]! / 255,
  });
  if (!applied.changedPixels) return plate;
  return clampCropToMatte(plate, { ...plate, data: output }, mask, { preserveAlpha: true, linearBlend: true });
}

/**
 * Restores clean-plate grain only where the replacement ink leaves the plate visible. Synthetic
 * grain is not lighting: feeding it to the surface-light measurement under the new mark would
 * print random noise into the ink, so placement and shading always read the smooth plate.
 */
export function restoreVisibleCleanPlateGrain(
  source: RgbCrop, plate: RgbCrop, placed: Uint8Array, oldMark: Uint8Array, effectiveAllowed: Uint8Array,
): Uint8Array {
  if (placed.length !== plate.data.length) return placed;
  const grained = restoreLocalCleanPlateGrain(source, plate, oldMark, effectiveAllowed);
  if (grained === plate) return placed;
  const output = placed.slice();
  for (let i = 0, p = 0; i < oldMark.length; i++, p += 4) {
    if (!oldMark[i] || !effectiveAllowed[i]) continue;
    if (placed[p] !== plate.data[p] || placed[p + 1] !== plate.data[p + 1]
      || placed[p + 2] !== plate.data[p + 2] || placed[p + 3] !== plate.data[p + 3]) continue;
    output[p] = grained.data[p]!;
    output[p + 1] = grained.data[p + 1]!;
    output[p + 2] = grained.data[p + 2]!;
    output[p + 3] = grained.data[p + 3]!;
  }
  return output;
}

function refinePaidCleanPlate(
  source: RgbCrop,
  candidate: RgbCrop,
  sendMask: Uint8Array,
  effectiveAllowed: Uint8Array,
): RgbCrop {
  const clamped = clampCropToMatte(source, candidate, sendMask, { preserveAlpha: true, linearBlend: true });
  const physics = computePhotoPhysicsProfile(source);
  const blended = screenedPoissonBlend(clamped, sendMask, physics);
  const outData = blended.raster.data.slice();
  const bounds = maskBoundingBox(sendMask, source.width, source.height, 1);
  if (bounds) {
    applyExteriorRingGrain({
      source,
      output: outData,
      bounds,
      excludedAt: (x, y) => sendMask[y * source.width + x]! > 0 || effectiveAllowed[y * source.width + x]! === 0,
      weightAt: (x, y) => sendMask[y * source.width + x]! / 255,
      physics,
    });
  }
  return clampCropToMatte(
    source,
    { width: source.width, height: source.height, roi: { ...source.roi }, data: outData },
    sendMask,
    { preserveAlpha: true, linearBlend: true },
  );
}

function acceptPaidCleanPlate(
  before: RgbCrop,
  localCleanPlate: RgbCrop,
  paidCleanPlate: RgbCrop,
  sendMask: Uint8Array,
  oldMarkCore: Uint8Array,
  landmarks?: readonly PixelRect[],
): boolean {
  const { width, height } = before;
  let changedFromBefore = 0;
  for (let i = 0; i < sendMask.length; i++) {
    if (!sendMask[i]) continue;
    const p = i * 4;
    if (oldMarkCore[i] && (
      Math.abs(paidCleanPlate.data[p]! - before.data[p]!) > 3
      || Math.abs(paidCleanPlate.data[p + 1]! - before.data[p + 1]!) > 3
      || Math.abs(paidCleanPlate.data[p + 2]! - before.data[p + 2]!) > 3
    )) {
      changedFromBefore++;
    }
  }
  if (changedFromBefore === 0) return false;

  const adjacent = computeRing(sendMask, width, height, 1);
  const band = computeRing(sendMask, width, height, DEFAULT_MATTE_BAND_PX)
    .map((coverage, index) => (adjacent[index] ? 0 : coverage));
  const matte: ResolvedMatte = { roi: { x: 0, y: 0, width, height }, alpha: sendMask, band, reliable: true };
  const selection = evaluateGeneratedVsLocalDraft({
    taskKind: 'clean-plate',
    before,
    local: localCleanPlate,
    generated: paidCleanPlate,
    matte,
    core: oldMarkCore,
    landmarks,
  });
  return selection.winner === 'paid';
}

/**
 * Sandwich Mode A (`mark-replace`): recovers an unmarked substrate `B_clean` local-first,
 * escalates ONLY substrate recovery via `PaidPatchKind = 'clean-plate'` when local removal
 * fails `measuredRemovalNeedsPaidPatch`, then projects the user's exact RGBA replacement
 * asset deterministically via 4-corner planar homography, linear shading, and ring grain.
 */
export async function executeMarkReplaceSandwich(input: MarkReplaceSandwichInput): Promise<MarkReplaceSandwichResult> {
  const { rgbCrop, asset, allowed, ring, markReplace, opacity } = input;
  const ctx: SourceExecutionContext = input.ctx ?? {};
  const { width, height } = rgbCrop;
  const pixelCount = width * height;
  if (allowed.length !== pixelCount || ring.length !== pixelCount || markReplace.oldMarkAlpha.length !== pixelCount) {
    throw new RangeError('Mark-replace masks must share the crop dimensions.');
  }
  if (markReplace.protectedMask && markReplace.protectedMask.length !== pixelCount) {
    throw new RangeError('Protected mask length must match crop dimensions.');
  }
  if (markReplace.personMask && markReplace.personMask.length !== pixelCount) {
    throw new RangeError('Person mask length must match crop dimensions.');
  }

  const effectiveAllowed = intersectAllowedMask(allowed, markReplace.protectedMask, markReplace.personMask);
  const panelBox = maskBoundingBox(effectiveAllowed, width, height, 1);
  if (!panelBox) {
    throw new SourceUnavailableError('asset', 'No editable pixels remain inside the replacement region.');
  }

  const oldMarkInfo = buildEffectiveOldMark(markReplace.oldMarkAlpha, effectiveAllowed);
  let cleanPlate: RgbCrop = { ...rgbCrop, roi: { ...rgbCrop.roi }, data: rgbCrop.data.slice() };
  let localCleanPlate: RgbCrop = cleanPlate;
  let substrateSource: MarkReplaceSubstrateSource = 'none';
  let reached = 0;
  let needsPaidTriggered = 0;
  let localCleanWins = 0;
  let paidEscalated = 0;
  let paidAccepted = 0;
  let paidRejected = 0;
  let clippedRefused = 0;

  if (oldMarkInfo.activePixels > 0) {
    const oldRing = computeRing(oldMarkInfo.mask, width, height, 8);
    const oldBand = computeRing(oldMarkInfo.mask, width, height, DEFAULT_MATTE_BAND_PX);
    const localResult = await runLocalOldMarkRemoval(
      rgbCrop,
      oldMarkInfo.mask,
      oldRing,
      markReplace.localMethod,
      ctx,
    );
    localCleanPlate = localResult.cleanPlate;
    cleanPlate = localCleanPlate;
    substrateSource = localResult.sourceKind;

    const oldMatte: ResolvedMatte = {
      roi: { x: 0, y: 0, width, height },
      alpha: oldMarkInfo.mask,
      band: oldBand,
      reliable: true,
    };
    reached = 1;
    const { measuredRemovalNeedsPaidPatch } = await loadPaidPatchCompetition();
    const needsPaid = measuredRemovalNeedsPaidPatch({
      before: rgbCrop,
      incumbent: localCleanPlate,
      matte: oldMatte,
      core: oldMarkInfo.mask,
      donorRefused: localResult.donorRefused,
    });
    if (!needsPaid) {
      localCleanWins = 1;
    } else {
      needsPaidTriggered = 1;
      if (oldMarkInfo.clippedPixels > 0) {
        clippedRefused = 1;
      } else if (markReplace.allowCleanPlateEscalation === true && typeof ctx.runGenerative === 'function') {
        const footprint = completePaidMarkFootprint({
          width,
          height,
          fittedMark: oldMarkInfo.mask,
          source: rgbCrop.data,
          permission: effectiveAllowed,
          protectedPixels: markReplace.protectedMask,
        });
        if (footprint.clippedMarkPixels > 0 || !footprint.alpha.some(Boolean)) {
          clippedRefused = 1;
        } else {
          // Request ONLY an unmarked substrate plate; replacement brand wording never enters the prompt.
          const sendMask = footprint.alpha;
          const sendRing = computeRing(sendMask, width, height, 8);
          const prompt = paidPatchPrompt('', { kind: 'clean-plate', width, height });
          paidEscalated = 1;
          try {
            const generated = await ctx.runGenerative({
              cropOnly: true,
              patchKind: 'clean-plate',
              prompt,
              refs: [],
              rgbCrop,
              alpha: sendMask,
              ring: sendRing,
            });
            if (generated.width === width && generated.height === height && generated.data.length === pixelCount * 4) {
              // Reject a no-op model return that echoes the old mark BEFORE Poisson/grain post-processing can mask it.
              let rawChangedOldPixels = 0;
              for (let i = 0; i < pixelCount; i++) {
                if (!oldMarkInfo.mask[i]) continue;
                const p = i * 4;
                if (Math.abs(generated.data[p]! - rgbCrop.data[p]!) > 3
                  || Math.abs(generated.data[p + 1]! - rgbCrop.data[p + 1]!) > 3
                  || Math.abs(generated.data[p + 2]! - rgbCrop.data[p + 2]!) > 3) {
                  rawChangedOldPixels++;
                }
              }
              if (rawChangedOldPixels < Math.max(1, Math.floor(oldMarkInfo.activePixels * 0.05))) {
                paidRejected = 1;
              } else {
                const refined = refinePaidCleanPlate(rgbCrop, generated, sendMask, effectiveAllowed);
                if (acceptPaidCleanPlate(
                  rgbCrop,
                  localCleanPlate,
                  refined,
                  sendMask,
                  oldMarkInfo.mask,
                  markReplace.landmarks,
                )) {
                  cleanPlate = refined;
                  substrateSource = 'paid-clean-plate';
                  paidAccepted = 1;
                } else {
                  paidRejected = 1;
                }
              }
            } else {
              paidRejected = 1;
            }
          } catch (error) {
            if (error instanceof SourceUnavailableError) {
              paidRejected = 1;
            } else {
              throw error;
            }
          }
        }
      }
    }
  }

  let corners: QuadCorners | null = null;
  let usedMeasuredPanel = false;
  let detectedPanelCorners: QuadCorners | undefined;
  const planarPlacement = () => {
    const mattePanel = measureSurfacePanel(cleanPlate, effectiveAllowed, panelBox);
    const imagePanel = mattePanel ? null : detectImageSurfacePanel(cleanPlate, effectiveAllowed, panelBox);
    const panel = mattePanel ?? imagePanel;
    if (panel) {
      const nameplate = oldMarkInfo.activePixels > 0 ? oldMarkSubQuad(panel, oldMarkInfo.mask, width, height) : null;
      corners = nameplate ? fitSurfaceArtwork(asset, nameplate, 0) : fitSurfaceArtwork(asset, panel, markReplace.insetPx ?? 2);
      usedMeasuredPanel = true;
      detectedPanelCorners = imagePanel ?? undefined;
    } else {
      usedMeasuredPanel = false;
      detectedPanelCorners = undefined;
      const oldBox = oldMarkInfo.activePixels > 0 ? maskBoundingBox(oldMarkInfo.mask, width, height, 1) : null;
      const oldQuad = oldBox ? measureSurfacePanel(cleanPlate, oldMarkInfo.mask, oldBox) : null;
      const fallbackSlot = oldQuad ?? brandMarkBoxCorners(panelBox);
      corners = fitSurfaceArtwork(asset, fallbackSlot, markReplace.insetPx ?? 0);
    }
  };
  let curved = null as CylinderPlacement | null;
  if (markReplace.placementCorners) {
    if (!homographyFromUnitSquare(markReplace.placementCorners)) {
      throw new SourceUnavailableError('asset', 'The replacement placement corners do not form a valid plane.');
    }
    corners = markReplace.placementCorners;
  } else {
    curved = detectMarkReplaceCylinder(
      cleanPlate, effectiveAllowed, panelBox, asset, oldMarkInfo.mask, oldMarkInfo.activePixels > 0, markReplace.insetPx ?? 2,
    );
    if (curved) {
      corners = curved.corners;
      usedMeasuredPanel = true;
    } else {
      planarPlacement();
    }
  }
  if (!corners) {
    throw new SourceUnavailableError('asset', 'The replacement graphic does not fit on the measured surface.');
  }

  const exteriorRing = ring.some(Boolean) ? ring : computeRing(effectiveAllowed, width, height, 12);
  const project = (placement: CylinderPlacement | null) => {
    const placed = (placement?.corners ?? corners) as QuadCorners;
    const measured = placement ? true : usedMeasuredPanel;
    const finish = markReplace.finish ?? (measured ? 'print' : 'decal');
    const gamma = markReplace.gamma ?? (measured ? undefined : DEFAULT_SANDWICH_GAMMA);
    const shadeRange = markReplace.shadeRange ?? (measured ? undefined : DEFAULT_SANDWICH_SHADE_RANGE);
    const panelCorners = placement ? undefined : detectedPanelCorners as QuadCorners | undefined;
    const projected = projectReplacementMarkOntoCleanPlate({
      cleanPlate,
      asset,
      corners: placed,
      allowed: effectiveAllowed,
      // On measured 4-edge panels, B_clean already carries native panel grain (with exterior ring grain
      // restored inside sendMask for paid clean plates); on rectangular/explicit slots, sample exterior ring grain.
      ring: measured ? undefined : exteriorRing,
      panelBox,
      ...(panelCorners ? { panelCorners } : {}),
      finish,
      gamma,
      shadeRange,
      opacity,
      ...(placement ? { cylinder: placement } : {}),
    });
    return { projected, placed, finish, gamma, shadeRange, panelCorners };
  };
  let result = project(curved);
  if (!result.projected && curved) {
    // The wrap touched a protected pixel: fall back to the planar placement a flat part would have had.
    curved = null;
    planarPlacement();
    if (!corners) throw new SourceUnavailableError('asset', 'The replacement graphic does not fit on the measured surface.');
    result = project(null);
  }
  const { projected, finish, gamma, shadeRange, panelCorners: detectedCorners } = result;
  corners = result.placed;
  if (!projected) {
    throw new SourceUnavailableError('asset', 'The graphic overlaps protected pixels or has no visible ink.');
  }

  const placedData = substrateSource === 'local-donor' || substrateSource === 'local-match-ring'
    ? restoreVisibleCleanPlateGrain(rgbCrop, cleanPlate, projected.image.data, oldMarkInfo.mask, effectiveAllowed)
    : projected.image.data;
  const finalCrop = clampCropToMatte(
    rgbCrop,
    { width, height, roi: { ...rgbCrop.roi }, data: placedData },
    effectiveAllowed,
    { preserveAlpha: true, linearBlend: true },
  );
  const artworkGradientCorrelation = measurePlacedArtworkGradientCorrelation({
    placed: finalCrop,
    cleanPlate,
    asset,
    corners,
    allowed: effectiveAllowed,
    ...(detectedCorners ? { panelCorners: detectedCorners } : {}),
    finish,
    gamma,
    shadeRange,
    ...(curved ? { cylinder: curved } : {}),
  });
  const counters: MarkReplaceSandwichCounters = Object.freeze({
    reached,
    needsPaidTriggered,
    localCleanWins,
    paidEscalated,
    paidAccepted,
    paidRejected,
    clippedRefused,
  });
  markReplace.onDiagnostics?.({
    substrateSource,
    usedRingGrain: projected.usedRingGrain,
    artworkGradientCorrelation,
    counters,
  });
  return {
    crop: finalCrop,
    cleanPlate,
    localCleanPlate,
    substrateSource,
    corners,
    usedRingGrain: projected.usedRingGrain,
    artworkGradientCorrelation,
    counters,
  };
}

/**
 * Synchronous native-grid replay of local on-device Sandwich Mode A (`donor` or `match-ring`
 * substrate recovery + planar homography projection) so retained Keep matches cold native Keep
 * byte-for-byte without duplicating placement or shading formulas.
 */
export function replayLocalMarkReplaceCrop(input: {
  readonly rgbCrop: RgbCrop;
  readonly fullPhoto: RgbaImage;
  readonly asset: RgbaImage;
  readonly allowed: Uint8Array;
  readonly ring: Uint8Array;
  readonly oldMarkAlpha: Uint8Array;
  readonly personMask?: Uint8Array | null;
  readonly localMethod: 'donor' | 'match-ring';
  readonly finish?: 'print' | 'decal';
  readonly gamma?: number;
  readonly shadeRange?: readonly [number, number];
  readonly insetPx?: number;
}): RgbCrop | null {
  const { rgbCrop, fullPhoto, asset, allowed, ring, oldMarkAlpha, personMask, localMethod } = input;
  const { width, height } = rgbCrop;
  const pixelCount = width * height;
  if (allowed.length !== pixelCount || ring.length !== pixelCount || oldMarkAlpha.length !== pixelCount) return null;
  if (personMask && personMask.length !== pixelCount) return null;

  const effectiveAllowed = intersectAllowedMask(allowed, undefined, personMask ?? undefined);
  const panelBox = maskBoundingBox(effectiveAllowed, width, height, 1);
  if (!panelBox) return null;

  const oldMarkInfo = buildEffectiveOldMark(oldMarkAlpha, effectiveAllowed);
  let cleanPlate: RgbCrop = { ...rgbCrop, roi: { ...rgbCrop.roi }, data: rgbCrop.data.slice() };
  if (oldMarkInfo.activePixels > 0) {
    const oldRing = computeRing(oldMarkInfo.mask, width, height, 8);
    let removed: RgbCrop;
    if (localMethod === 'match-ring') {
      removed = fillMatchRing(rgbCrop, oldMarkInfo.mask, oldRing);
    } else {
      try {
        removed = runDeviceDonorInpaint(rgbCrop, oldMarkInfo.mask, oldRing, fullPhoto);
      } catch (error) {
        if (!(error instanceof SourceUnavailableError)) throw error;
        removed = fillMatchRing(rgbCrop, oldMarkInfo.mask, oldRing);
      }
    }
    cleanPlate = clampCropToMatte(rgbCrop, removed, oldMarkInfo.mask, { preserveAlpha: true, linearBlend: true });
  }

  const exteriorRing = ring.some(Boolean) ? ring : computeRing(effectiveAllowed, width, height, 12);
  const project = (placement: CylinderPlacement | null) => {
    let corners: QuadCorners | null = null;
    let usedMeasuredPanel = false;
    let imagePanel = null as QuadCorners | null;
    if (placement) {
      corners = placement.corners;
      usedMeasuredPanel = true;
    } else {
      const mattePanel = measureSurfacePanel(cleanPlate, effectiveAllowed, panelBox);
      imagePanel = mattePanel ? null : detectImageSurfacePanel(cleanPlate, effectiveAllowed, panelBox);
      const panel = mattePanel ?? imagePanel;
      if (panel) {
        const nameplate = oldMarkInfo.activePixels > 0 ? oldMarkSubQuad(panel, oldMarkInfo.mask, width, height) : null;
        corners = nameplate ? fitSurfaceArtwork(asset, nameplate, 0) : fitSurfaceArtwork(asset, panel, input.insetPx ?? 2);
        usedMeasuredPanel = true;
      } else {
        const oldBox = oldMarkInfo.activePixels > 0 ? maskBoundingBox(oldMarkInfo.mask, width, height, 1) : null;
        const oldQuad = oldBox ? measureSurfacePanel(cleanPlate, oldMarkInfo.mask, oldBox) : null;
        const fallbackSlot = oldQuad ?? brandMarkBoxCorners(panelBox);
        corners = fitSurfaceArtwork(asset, fallbackSlot, input.insetPx ?? 0);
      }
    }
    if (!corners) return null;
    const finish = input.finish ?? (usedMeasuredPanel ? 'print' : 'decal');
    const gamma = input.gamma ?? (usedMeasuredPanel ? undefined : DEFAULT_SANDWICH_GAMMA);
    const shadeRange = input.shadeRange ?? (usedMeasuredPanel ? undefined : DEFAULT_SANDWICH_SHADE_RANGE);
    return projectReplacementMarkOntoCleanPlate({
      cleanPlate,
      asset,
      corners,
      allowed: effectiveAllowed,
      ring: usedMeasuredPanel ? undefined : exteriorRing,
      panelBox,
      ...(imagePanel ? { panelCorners: imagePanel } : {}),
      finish,
      gamma,
      shadeRange,
      ...(placement ? { cylinder: placement } : {}),
    });
  };
  const curved = detectMarkReplaceCylinder(
    cleanPlate, effectiveAllowed, panelBox, asset, oldMarkInfo.mask, oldMarkInfo.activePixels > 0, input.insetPx ?? 2,
  );
  const projected = (curved && project(curved)) || project(null);
  if (!projected) return null;
  const placedData = oldMarkInfo.activePixels > 0
    ? restoreVisibleCleanPlateGrain(rgbCrop, cleanPlate, projected.image.data, oldMarkInfo.mask, effectiveAllowed)
    : projected.image.data;
  return clampCropToMatte(
    rgbCrop,
    { width, height, roi: { ...rgbCrop.roi }, data: placedData },
    effectiveAllowed,
    { preserveAlpha: true, linearBlend: true },
  );
}

function isNearlyAxisAlignedPanel(panel: QuadCorners, box: PixelRect): boolean {
  const bounds = brandMarkBoxCorners(box);
  const tol = Math.max(5, Math.min(box.width, box.height) * 0.08);
  return panel.every((corner, i) => Math.hypot(corner.x - bounds[i]!.x, corner.y - bounds[i]!.y) <= tol);
}

function quadPerimeterClippedByMatte(
  corners: QuadCorners,
  alpha: Uint8Array,
  width: number,
  height: number,
): boolean {
  for (let edge = 0; edge < 4; edge++) {
    const a = corners[edge]!;
    const b = corners[(edge + 1) % 4]!;
    const steps = Math.max(8, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y)));
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const ix = Math.round(a.x + (b.x - a.x) * t);
      const iy = Math.round(a.y + (b.y - a.y) * t);
      if (ix < 0 || ix >= width || iy < 0 || iy >= height) return true;
      if (alpha[iy * width + ix]! < 250) return true;
    }
  }
  return false;
}

function isOpaqueRectangularAsset(asset: RgbaImage): boolean {
  const { width: w, height: h, data } = asset;
  if (w < 2 || h < 2) return false;
  return data[3]! >= 200
    && data[(w - 1) * 4 + 3]! >= 200
    && data[(h - 1) * w * 4 + 3]! >= 200
    && data[((h - 1) * w + w - 1) * 4 + 3]! >= 200;
}

function shouldFitFlatArtwork(
  rgbCrop: RgbCrop,
  asset: RgbaImage,
  panel: QuadCorners,
  alpha: Uint8Array,
  box: PixelRect,
  insetPx: number,
  fit: 'contain' | 'mark',
  targetRect: PixelRect | null,
): boolean {
  if (fit !== 'contain' || targetRect || !isOpaqueRectangularAsset(asset) || !isNearlyAxisAlignedPanel(panel, box)) {
    return false;
  }
  const corners = fitSurfaceArtwork(asset, panel, insetPx);
  // An irregular rim can use the flat fit, while an interior protected pixel still vetoes contain.
  return Boolean(corners
    && quadPerimeterClippedByMatte(corners, alpha, rgbCrop.width, rgbCrop.height)
    && !inspectProjectedClearance(rgbCrop, asset, corners, panel, alpha, box).interiorHit);
}

/**
 * Finds the largest axis-aligned rectangle strictly inside `alpha >= 250` within `box`
 * that maximizes the placed scale of `asset`. Avoids clipping corners and borders of
 * opaque rectangular labels when placed into rounded or irregular segmented mattes,
 * while leaving solid rectangular mattes and non-rectangular shapes untouched.
 */
function resolveFlatPlacementBox(
  alpha: Uint8Array,
  width: number,
  box: PixelRect,
  asset: RgbaImage,
): PixelRect {
  if (!isOpaqueRectangularAsset(asset) || box.width < 8 || box.height < 8) return box;
  const total = box.width * box.height;
  let solid = 0;
  for (let y = 0; y < box.height; y++) {
    const row = (box.y + y) * width + box.x;
    for (let x = 0; x < box.width; x++) {
      if (alpha[row + x]! >= 250) solid++;
    }
  }
  if (solid === total) return box;

  const bw = box.width;
  const bh = box.height;
  const heights = new Int32Array(bw + 1);
  const stack = new Int32Array(bw + 1);
  let bestScale = 0;
  let bestArea = 0;
  let bestRect: PixelRect | null = null;

  for (let y = 0; y < bh; y++) {
    const row = (box.y + y) * width + box.x;
    for (let x = 0; x < bw; x++) {
      heights[x] = alpha[row + x]! >= 250 ? heights[x]! + 1 : 0;
    }
    heights[bw] = 0;
    let top = 0;
    for (let x = 0; x <= bw; x++) {
      const hCur = heights[x]!;
      while (top > 0 && heights[stack[top - 1]!]! > hCur) {
        const h = heights[stack[--top]!]!;
        const left = top === 0 ? 0 : stack[top - 1]! + 1;
        const w = x - left;
        if (w >= 8 && h >= 8) {
          const scale = Math.min(w / asset.width, h / asset.height);
          const area = w * h;
          if (scale > bestScale + 1e-6 || (Math.abs(scale - bestScale) <= 1e-6 && area > bestArea)) {
            bestScale = scale;
            bestArea = area;
            bestRect = { x: box.x + left, y: box.y + y - h + 1, width: w, height: h };
          }
        }
      }
      stack[top++] = x;
    }
  }

  if (!bestRect || bestRect.width < bw * 0.7 || bestRect.height < bh * 0.7) return box;
  return bestRect;
}

/**
 * Renders an asset into `rgbCrop` with aspect-preserving framing (`contain` fallback or
 * `corner-inset`), preserving the underlying surface under transparent pixels and applying
 * relative illumination, conformant relief, and micro-grain on real textured surfaces.
 */
export function renderFlatAssetCrop(
  rgbCrop: RgbCrop,
  alpha: Uint8Array,
  _ring: Uint8Array,
  asset: RgbaImage,
  fit: 'contain' | 'corner-inset',
  onPlacement?: (box: PixelRect) => void,
): RgbCrop {
  const rawBox = maskBoundingBox(alpha, rgbCrop.width, rgbCrop.height, 1);
  if (!rawBox) return { ...rgbCrop, data: rgbCrop.data.slice() };
  const box = fit === 'contain' ? resolveFlatPlacementBox(alpha, rgbCrop.width, rawBox, asset) : rawBox;
  const insetFrac = fit === 'corner-inset' ? 0.06 : 0;
  const padX = Math.floor(box.width * insetFrac);
  const padY = Math.floor(box.height * insetFrac);
  const availW = Math.max(1, box.width - padX * 2);
  const availH = Math.max(1, box.height - padY * 2);
  const scale = Math.min(availW / asset.width, availH / asset.height);
  let dstW = Math.max(1, Math.floor(asset.width * scale));
  let dstH = Math.max(1, Math.floor(asset.height * scale));
  let dstX = box.x + Math.floor((box.width - dstW) / 2);
  let dstY = box.y + Math.floor((box.height - dstH) / 2);
  // Avoid silently cutting away part of the graphic when an irregular or notched matte leaves
  // blocked pixels inside the outer bounding box; clean rectangles stay byte-identical.
  if (hasClippedAssetInk(alpha, rgbCrop.width, rgbCrop.height, asset, dstX, dstY, dstW, dstH)) {
    const clear = findClearRectInMask(alpha, rgbCrop.width, rgbCrop.height, asset, {
      searchBox: box,
      targetRect: { x: dstX, y: dstY, width: dstW, height: dstH },
      preferredClearancePx: Math.max(2, Math.round(Math.min(box.width, box.height) * 0.02)),
    });
    if (clear) {
      dstX = clear.x;
      dstY = clear.y;
      dstW = clear.width;
      dstH = clear.height;
    }
  }
  const transform = planGeneralImageFrame(
    { width: asset.width, height: asset.height },
    { width: dstW, height: dstH },
    { kind: 'crop', centerX: 0.5, centerY: 0.5, zoom: 1, rotation: 0 },
    null,
  );
  if (!transform) return { width: rgbCrop.width, height: rgbCrop.height, roi: { ...rgbCrop.roi }, data: rgbCrop.data.slice() };
  onPlacement?.({ x: dstX, y: dstY, width: dstW, height: dstH });
  const rendered = renderGeneralImageFrame(asset, { width: dstW, height: dstH }, transform, null);
  const shading = measureFlatSurfaceShading(rgbCrop, { x: dstX, y: dstY, width: dstW, height: dstH }, alpha);
  const out = rgbCrop.data.slice();

  for (let y = 0; y < dstH; y++) {
    const cy = dstY + y;
    if (cy < 0 || cy >= rgbCrop.height) continue;
    for (let x = 0; x < dstW; x++) {
      const cx = dstX + x;
      if (cx < 0 || cx >= rgbCrop.width) continue;
      const maskAlpha = alpha[cy * rgbCrop.width + cx]! / 255;
      if (maskAlpha <= 0) continue;
      const srcOff = (y * dstW + x) * 4;
      const a = (rendered[srcOff + 3]! / 255) * maskAlpha;
      if (a <= 0) continue;
      const dstOff = (cy * rgbCrop.width + cx) * 4;
      const sIdx = y * dstW + x;
      const mul = shading ? shading.broadShade[sIdx]! * shading.reliefMod[sIdx]! : 1;
      const grain = shading ? shading.microGrain[sIdx]! : 0;
      for (let ch = 0; ch < 3; ch++) {
        const inkLin = SRGB8_TO_LINEAR[rendered[srcOff + ch]!]!;
        const grainWeight = grain === 0 ? 0 : 0.2 + 0.8 * Math.min(1, inkLin / 0.15);
        const litInk = Math.max(0, Math.min(1, inkLin * mul + grain * grainWeight));
        out[dstOff + ch] = encodeLinear(
          litInk * a + SRGB8_TO_LINEAR[out[dstOff + ch]!]! * (1 - a),
        );
      }
      out[dstOff + 3] = rgbCrop.data[dstOff + 3] === 255 ? 255 : rgbCrop.data[dstOff + 3]!;
    }
  }
  return { width: rgbCrop.width, height: rgbCrop.height, roi: { ...rgbCrop.roi }, data: out };
}

function localSurfacePanelBox(corners: QuadCorners, outerBox: PixelRect, padPx = 16): PixelRect {
  const x0 = Math.max(outerBox.x, Math.floor(Math.min(...corners.map(p => p.x))) - padPx);
  const y0 = Math.max(outerBox.y, Math.floor(Math.min(...corners.map(p => p.y))) - padPx);
  const x1 = Math.min(outerBox.x + outerBox.width, Math.ceil(Math.max(...corners.map(p => p.x))) + padPx);
  const y1 = Math.min(outerBox.y + outerBox.height, Math.ceil(Math.max(...corners.map(p => p.y))) + padPx);
  if (x1 <= x0 || y1 <= y0) return outerBox;
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/**
 * Converts a crop-local placement extent into a `0..10000` full-frame rect, the same grid as `Source.box`,
 * so a steer of a box-less mark starts from the placement this execution used.
 */
function placedNormRect(x0: number, y0: number, x1: number, y1: number, roi: PixelRect, photoSize: Size): NormRect | undefined {
  if (photoSize.width <= 0 || photoSize.height <= 0) return undefined;
  const toGrid = (value: number, span: number) => Math.max(0, Math.min(10_000, Math.round(value / span * 10_000)));
  const left = toGrid(x0 + roi.x, photoSize.width);
  const top = toGrid(y0 + roi.y, photoSize.height);
  const right = toGrid(x1 + roi.x, photoSize.width);
  const bottom = toGrid(y1 + roi.y, photoSize.height);
  return right > left && bottom > top ? { left, top, right, bottom } : undefined;
}

function placedQuadNormRect(corners: QuadCorners, roi: PixelRect, photoSize: Size): NormRect | undefined {
  const xs = corners.map(point => point.x);
  const ys = corners.map(point => point.y);
  return placedNormRect(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), roi, photoSize);
}

function renderMarkOnFlatSurface(
  rgbCrop: RgbCrop,
  alpha: Uint8Array,
  asset: RgbaImage,
  box: PixelRect,
  finish: 'print' | 'decal',
  targetRect: PixelRect | null,
  onPlaced?: (placed: PixelRect) => void,
  onInk?: (renderInk: () => RgbaImage | null) => void,
): RgbCrop | null {
  const desired = targetRect ?? computeDefaultMarkTargetRect(box, asset);
  const clearance = Math.max(3, Math.round(Math.min(box.width, box.height) * 0.03));
  const clear = findClearRectInMask(alpha, rgbCrop.width, rgbCrop.height, asset, {
    searchBox: box,
    targetRect: desired,
    preferredClearancePx: clearance,
  });
  if (!clear) return null;
  const corners = brandMarkBoxCorners(clear);
  // Measure illumination on a padded neighbourhood around the placed mark so 12-16 MP native
  // Keep does not run a wide Gaussian blur across the entire product surface.
  const lightPanel = localSurfacePanelBox(corners, box);
  const painted = paintBrandMark(
    rgbCrop,
    asset,
    { kind: 'surface-quad', corners },
    { allowed: alpha, surface: { finish, panel: lightPanel } },
  );
  if (!painted) return null;
  onPlaced?.(clear);
  onInk?.(() => paintBrandMark(rgbCrop, asset, { kind: 'surface-quad', corners }, { allowed: alpha, surface: { finish, panel: lightPanel }, inkLayer: true }));
  return clampCropToMatte(
    rgbCrop,
    { width: rgbCrop.width, height: rgbCrop.height, roi: { ...rgbCrop.roi }, data: painted.data },
    alpha,
    { preserveAlpha: true, linearBlend: true },
  );
}

type CylinderPlacement = {
  readonly cylinder: CylinderSurface;
  readonly wrap: CylinderWrap;
  readonly corners: QuadCorners;
};

/**
 * Mark-replace placement on a curved part. Only a clearly detected side-on cylinder (straight parallel
 * silhouette confirmed by a rim or cylindrical shading) returns a wrap; flat parts return null so the
 * planar quad path runs untouched. The wrap lands where the old mark was, else fills the body.
 */
function detectMarkReplaceCylinder(
  cleanPlate: RgbCrop,
  allowed: Uint8Array,
  panelBox: PixelRect,
  asset: RgbaImage,
  oldMarkMask: Uint8Array,
  oldMarkActive: boolean,
  insetPx: number,
): CylinderPlacement | null {
  const cylinder = detectCylindricalSurface(cleanPlate, allowed, panelBox);
  if (!cylinder) return null;
  const oldBox = oldMarkActive ? maskBoundingBox(oldMarkMask, cleanPlate.width, cleanPlate.height, 1) : null;
  const wrap = fitArtworkOnCylinder(cylinder, asset, { insetPx: oldBox ? 0 : insetPx, targetRect: oldBox });
  if (!wrap) return null;
  const bounds = cylinderWrapBounds(cylinder, wrap);
  const corners: QuadCorners = [
    { x: bounds.x0, y: bounds.y0 }, { x: bounds.x1, y: bounds.y0 },
    { x: bounds.x1, y: bounds.y1 }, { x: bounds.x0, y: bounds.y1 },
  ];
  return { cylinder, wrap, corners };
}

/**
 * Wraps the artwork around a detected cylindrical part (bottle, mug, can) with the planar path's
 * surface light, relief and finish. Returns null when the part is not clearly cylindrical or the
 * wrap would touch a protected pixel, so the caller keeps its planar placement.
 */
function renderAssetOnCylinder(
  rgbCrop: RgbCrop,
  alpha: Uint8Array,
  asset: RgbaImage,
  box: PixelRect,
  fit: 'contain' | 'mark',
  finish: 'print' | 'decal',
  insetPx: number,
  targetRect: PixelRect | null,
): { readonly data: Uint8Array; readonly corners: QuadCorners; readonly renderInk: () => RgbaImage | null } | null {
  const cylinder = detectCylindricalSurface(rgbCrop, alpha, box);
  if (!cylinder) return null;
  const target = targetRect ?? (fit === 'mark' ? computeDefaultMarkTargetRect(box, asset) : null);
  const wrap = fitArtworkOnCylinder(cylinder, asset, { insetPx, targetRect: target });
  if (!wrap) return null;
  const bounds = cylinderWrapBounds(cylinder, wrap);
  const corners: QuadCorners = [
    { x: bounds.x0, y: bounds.y0 }, { x: bounds.x1, y: bounds.y0 },
    { x: bounds.x1, y: bounds.y1 }, { x: bounds.x0, y: bounds.y1 },
  ];
  const paint = (inkLayer: boolean) => paintBrandMark(rgbCrop, asset, { kind: 'surface-cylinder', cylinder, wrap }, {
    allowed: alpha,
    // Same curved-surface finish as mark replace: scene cast, specular lift, legibility floor.
    surface: { finish, panel: localSurfacePanelBox(corners, box), sceneLight: true },
    ...(inkLayer ? { inkLayer: true } : {}),
  });
  const painted = paint(false);
  return painted ? { data: painted.data, corners, renderInk: () => paint(true) } : null;
}

function resolveExplicitTargetRect(box: NormRect, photoSize: Size, crop: PixelRect, part: PixelRect | null): PixelRect {
  // The runner pads the crop for ring samples. That padding is outside the placement target.
  const extent = part && { ...part, x: crop.x + part.x, y: crop.y + part.y };
  const target = extent && normRectToCropRect(box, photoSize, extent);
  if (!part || !extent || !target || explicitBoxCoverage(box, photoSize, extent) < 0.5) {
    throw new SourceUnavailableError('asset:box', ASSET_BOX_OUTSIDE_PART_COPY);
  }
  return { ...target, x: target.x + part.x, y: target.y + part.y };
}

/**
 * Synchronous native-grid replay for `contain`, `mark` (surface-quad with obstacle-free flat
 * fallback), and `corner-inset` asset placements so retained Keep matches cold native execution
 * byte-for-byte even when working-grid and native-grid surface detection disagree.
 */
export function replayContainAssetCrop(input: {
  readonly rgbCrop: RgbCrop;
  readonly alpha: Uint8Array;
  readonly ring: Uint8Array;
  readonly asset: RgbaImage;
  readonly fit: 'contain' | 'mark' | 'corner-inset';
  readonly finish: 'print' | 'decal';
  readonly insetPx: number;
  readonly box?: NormRect;
  readonly photoSize?: Size;
}): RgbCrop | null {
  const { rgbCrop, alpha, ring, asset, fit, finish, insetPx } = input;
  const box = maskBoundingBox(alpha, rgbCrop.width, rgbCrop.height, 1);
  const photoSize = input.photoSize ?? { width: rgbCrop.roi.x + rgbCrop.width, height: rgbCrop.roi.y + rgbCrop.height };
  const targetRect = input.box ? resolveExplicitTargetRect(input.box, photoSize, rgbCrop.roi, box) : null;
  if (!box) return null;
  if (fit === 'contain' || fit === 'mark') {
    const wrapped = renderAssetOnCylinder(rgbCrop, alpha, asset, box, fit, finish, insetPx, targetRect);
    if (wrapped) {
      return clampCropToMatte(
        rgbCrop,
        { width: rgbCrop.width, height: rgbCrop.height, roi: { ...rgbCrop.roi }, data: wrapped.data },
        alpha,
        { preserveAlpha: true, linearBlend: true },
      );
    }
    const mattePanel = measureSurfacePanel(rgbCrop, alpha, box);
    const imagePanel = mattePanel ? null : detectImageSurfacePanel(rgbCrop, alpha, box);
    const panel = mattePanel ?? imagePanel;
    if (panel && !shouldFitFlatArtwork(rgbCrop, asset, panel, alpha, box, insetPx, fit, targetRect)) {
      const corners = fitSurfaceArtworkInPanel(rgbCrop, asset, panel, alpha, {
        mode: fit,
        insetPx,
        targetRect,
        panelBox: box,
      });
      if (!corners) {
        if (mattePanel && fit === 'contain' && !targetRect) return null;
      } else {
        const lightPanel = fit === 'mark' || targetRect ? localSurfacePanelBox(corners, box) : box;
        const surface = paintBrandMark(rgbCrop, asset, { kind: 'surface-quad', corners }, {
          allowed: alpha,
          surface: { finish, panel: lightPanel, ...(imagePanel ? { panelCorners: imagePanel } : {}) },
        });
        if (surface) {
          return clampCropToMatte(
            rgbCrop,
            { width: rgbCrop.width, height: rgbCrop.height, roi: { ...rgbCrop.roi }, data: surface.data },
            alpha,
            { preserveAlpha: true, linearBlend: true },
          );
        }
        if (mattePanel && fit === 'contain' && !targetRect) return null;
      }
    }
    if (fit === 'mark' || targetRect) {
      return renderMarkOnFlatSurface(rgbCrop, alpha, asset, box, finish, targetRect);
    }
  }
  const flat = renderFlatAssetCrop(rgbCrop, alpha, ring, asset, fit === 'corner-inset' ? 'corner-inset' : 'contain');
  return clampCropToMatte(rgbCrop, flat, alpha, { preserveAlpha: true, linearBlend: true });
}

async function resolveAssetRgba(assetId: string, ctx: SourceExecutionContext): Promise<RgbaImage | null> {
  if (ctx.resolveAsset) {
    const resolved = await ctx.resolveAsset(assetId);
    if (resolved) return resolved;
  }
  if (assetId === 'replacement-logo' && ctx.sceneModel) {
    const logo = ctx.sceneModel.getReplacementLogo();
    if (logo) {
      const data = decodeGeneralImagePixels(logo);
      if (data) return { width: logo.width, height: logo.height, data };
    }
  }
  return null;
}

function resolvedCornerAsset(crop: RgbCrop, alpha: Uint8Array, ctx: SourceExecutionContext): RgbCrop | null {
  const scene = ctx.sceneModel;
  const photo = ctx.fullPhoto ?? scene?.source;
  if (!scene || !photo) return null;
  const { roi } = crop;
  const matches = [...scene.getCornerRepairs().values()].filter(({ mark }) => {
    if (!mark) return false;
    const { box, grid } = mark;
    const w = photo.width / grid.width, h = photo.height / grid.height;
    const overlapWidth = Math.min(roi.x + roi.width, (box.x + box.width) * w) - Math.max(roi.x, box.x * w);
    const overlapHeight = Math.min(roi.y + roi.height, (box.y + box.height) * h) - Math.max(roi.y, box.y * h);
    return overlapWidth > 0 && overlapHeight > 0 && overlapWidth * overlapHeight >= roi.width * roi.height * 0.25;
  });
  const repair = matches.length === 1 ? matches[0] : null;
  if (!repair?.mark) return null;
  const prepared = scene.getReplacementLogo();
  const data = prepared && decodeGeneralImagePixels(prepared);
  if (!prepared || !data) throw new SourceUnavailableError('asset', 'The replacement asset has no separable logo ink.');
  if (fitBrandMarkToSlot(prepared, repair.mark.corners).kind === 'aspect-mismatch') {
    throw new SourceUnavailableError('asset', BRAND_MARK_ASPECT_MISMATCH_COPY);
  }

  let measured = 0, nearBackdrop = 0;
  const { box, ink, grid } = repair.mark;
  for (let y = 0; y < box.height; y++) for (let x = 0; x < box.width; x++) {
    if (!ink[y * box.width + x]) continue;
    const sx = Math.floor((box.x + x + 0.5) * photo.width / grid.width);
    const sy = Math.floor((box.y + y + 0.5) * photo.height / grid.height);
    const offset = (sy * photo.width + sx) * 4;
    measured++;
    if (repair.background.every((channel, c) => Math.abs(photo.data[offset + c]! - channel) <= 8)) nearBackdrop++;
  }
  const replaced = replaceCornerInCrop(photo, crop, alpha, { ...prepared, data }, repair.mark, measured > 0 && nearBackdrop === measured);
  if (!replaced) throw new SourceUnavailableError('asset', 'The placement overlaps protected content.');
  return replaced;
}

export const assetSourcePlugin: SourcePlugin = Object.freeze({
  id: 'builtin:asset',
  canHandle(source: Source): boolean {
    return 'asset' in source;
  },
  async execute(source: Source, rgbCrop: RgbCrop, alpha: Uint8Array, ring: Uint8Array, ctx: SourceExecutionContext) {
    if (!('asset' in source)) throw new TypeError('assetSourcePlugin received a non-asset Source.');
    const photoSize = ctx.fullPhoto ?? { width: rgbCrop.roi.x + rgbCrop.width, height: rgbCrop.roi.y + rgbCrop.height };
    const explicitBox = 'box' in source ? source.box : undefined;
    const explicitPart = explicitBox ? maskBoundingBox(alpha, rgbCrop.width, rgbCrop.height, 1) : null;
    const targetRect = explicitBox ? resolveExplicitTargetRect(explicitBox, photoSize, rgbCrop.roi, explicitPart) : null;
    const asset = await resolveAssetRgba(source.asset, ctx);
    if (!asset) {
      throw new SourceUnavailableError('asset', `Asset "${source.asset}" could not be resolved.`);
    }
    const box = explicitPart ?? maskBoundingBox(alpha, rgbCrop.width, rgbCrop.height, 1);
    if (!box) return { ...rgbCrop, data: rgbCrop.data.slice() };

    if (source.fit === 'native') {
      if (box.width !== asset.width || box.height !== asset.height) {
        throw new SourceUnavailableError('asset', 'The native asset does not fit its bound placement.');
      }
      const out = rgbCrop.data.slice();
      for (let y = 0; y < asset.height; y++) {
        for (let x = 0; x < asset.width; x++) {
          const sourceOffset = (y * asset.width + x) * 4;
          const targetOffset = ((box.y + y) * rgbCrop.width + box.x + x) * 4;
          const weight = asset.data[sourceOffset + 3]! / 255 * source.opacity / 100;
          if (weight === 0) continue;
          if (ctx.strictAssetPlacement && alpha[targetOffset / 4] !== 255) {
            throw new SourceUnavailableError('asset', 'Protected pixels overlap the replacement mark.');
          }
          for (let channel = 0; channel < 3; channel++) {
            out[targetOffset + channel] = compositeBrandMarkChannel(out[targetOffset + channel]!, asset.data[sourceOffset + channel]!, weight);
          }
        }
      }
      const placedAssetBox = ctx.fullPhoto
        && placedNormRect(box.x, box.y, box.x + box.width, box.y + box.height, rgbCrop.roi, ctx.fullPhoto);
      return { ...rgbCrop, data: out, ...(placedAssetBox ? { placedAssetBox } : {}) };
    }

    if (ctx.sceneModel && (source.asset === 'logo' || source.asset === 'replacement-logo')) {
      const replacement = resolvedCornerAsset(rgbCrop, alpha, ctx);
      if (replacement) return replacement;
      if (source.asset === 'replacement-logo' && !(source.fit === 'contain' && ctx.markReplace)) {
        throw new SourceUnavailableError('asset', 'The replacement mark has no grounded corner.');
      }
    }

    if (source.fit === 'contain' && ctx.markReplace) {
      const markReplace = source.finish && !ctx.markReplace.finish
        ? { ...ctx.markReplace, finish: source.finish }
        : ctx.markReplace;
      const result = await executeMarkReplaceSandwich({
        rgbCrop,
        asset,
        allowed: alpha,
        ring,
        markReplace,
        ctx,
      });
      const placedAssetBox = ctx.fullPhoto && placedQuadNormRect(result.corners, rgbCrop.roi, ctx.fullPhoto);
      const crop = placedAssetBox ? { ...result.crop, placedAssetBox } : result.crop;
      const canReplayLocalNative = !markReplace.placementCorners
        && typeof markReplace.resolveNativeOldMark === 'function'
        && (result.substrateSource === 'none'
          || result.substrateSource === 'local-match-ring'
          || (result.substrateSource === 'local-donor' && !ctx.runWorkerDonorInpaint));
      if (canReplayLocalNative) {
        const replayMethod: 'donor' | 'match-ring' = markReplace.localMethod === 'match-ring' ? 'match-ring' : 'donor';
        return {
          ...crop,
          surfaceAsset: {
            asset: { width: asset.width, height: asset.height, data: asset.data.slice() },
            finish: markReplace.finish ?? 'print',
            insetPx: markReplace.insetPx ?? 2,
            markReplace: {
              localMethod: replayMethod,
              ...(markReplace.finish ? { finish: markReplace.finish } : {}),
              ...(markReplace.gamma !== undefined ? { gamma: markReplace.gamma } : {}),
              ...(markReplace.shadeRange ? { shadeRange: [...markReplace.shadeRange] as readonly [number, number] } : {}),
              ...(markReplace.insetPx !== undefined ? { insetPx: markReplace.insetPx } : {}),
              resolveNativeOldMark: markReplace.resolveNativeOldMark!,
              ...(markReplace.resolveNativePersonMask ? { resolveNativePersonMask: markReplace.resolveNativePersonMask } : {}),
            },
          },
        };
      }
      return crop;
    }

    // A printed graphic that placed on the device may be offered to the paid print; anything else is returned as placed.
    const paidPrint = (finish: 'print' | 'decal', renderInk: () => RgbaImage | null, local: RgbCrop): RgbCrop | Promise<RgbCrop> =>
      finish === 'print' && ctx.allowGraphicPrint === true && ctx.runGenerative && !ctx.markReplace
        // Loaded on use: only a session with a paid port ever needs the print's judging code.
        ? import('./graphicPrintSource').then(({ printGraphicOverLocal }) =>
          printGraphicOverLocal({ assetId: source.asset, asset, rgbCrop, alpha, ring, local, renderInk, ctx }))
        : local;
    if (source.fit === 'contain' || source.fit === 'mark') {
      const finish = source.finish ?? 'print';
      const wrapped = renderAssetOnCylinder(rgbCrop, alpha, asset, box, source.fit, finish, 2, targetRect);
      if (wrapped) {
        const placedBox = placedQuadNormRect(wrapped.corners, rgbCrop.roi, photoSize);
        return paidPrint(finish, wrapped.renderInk, {
          ...rgbCrop,
          data: wrapped.data,
          surfaceAsset: {
            asset: { width: asset.width, height: asset.height, data: asset.data.slice() },
            ...(source.fit === 'mark' ? { fit: 'mark' as const } : {}),
            ...(source.box ? { box: { ...source.box } } : {}),
            ...(placedBox ? { placedBox } : {}),
            finish,
            insetPx: 2,
          },
        });
      }
      const mattePanel = measureSurfacePanel(rgbCrop, alpha, box);
      const imagePanel = mattePanel ? null : detectImageSurfacePanel(rgbCrop, alpha, box);
      const panel = mattePanel ?? imagePanel;
      if (panel && !shouldFitFlatArtwork(rgbCrop, asset, panel, alpha, box, 2, source.fit, targetRect)) {
        // The rasterized panel edge can be half a pixel from the fitted line.
        const corners = fitSurfaceArtworkInPanel(rgbCrop, asset, panel, alpha, {
          mode: source.fit,
          insetPx: 2,
          targetRect,
          panelBox: box,
        });
        if (!corners) {
          if (mattePanel && source.fit === 'contain' && !targetRect) {
            throw new SourceUnavailableError('asset', 'The graphic overlaps protected pixels or has no visible ink.');
          }
        } else {
          const lightPanel = source.fit === 'mark' || targetRect ? localSurfacePanelBox(corners, box) : box;
          const paintPanel = (inkLayer: boolean) => paintBrandMark(rgbCrop, asset, { kind: 'surface-quad', corners }, {
            allowed: alpha,
            surface: { finish, panel: lightPanel, ...(imagePanel ? { panelCorners: imagePanel } : {}) },
            ...(inkLayer ? { inkLayer: true } : {}),
          });
          const surface = paintPanel(false);
          if (surface) {
            const placedBox = placedQuadNormRect(corners, rgbCrop.roi, photoSize);
            return paidPrint(finish, () => paintPanel(true), {
              ...rgbCrop,
              data: surface.data,
              surfaceAsset: {
                asset: { width: asset.width, height: asset.height, data: asset.data.slice() },
                ...(source.fit === 'mark' ? { fit: 'mark' as const } : {}),
                ...(source.box ? { box: { ...source.box } } : {}),
                ...(placedBox ? { placedBox } : {}),
                finish,
                insetPx: 2,
              },
            });
          }
          if (mattePanel && source.fit === 'contain' && !targetRect) {
            throw new SourceUnavailableError('asset', 'The graphic overlaps protected pixels or has no visible ink.');
          }
        }
      }
      if (source.fit === 'mark' || targetRect) {
        let placedBox: NormRect | undefined;
        let renderFlatInk = null as (() => RgbaImage | null) | null;
        const placed = renderMarkOnFlatSurface(rgbCrop, alpha, asset, box, finish, targetRect, rect => {
          placedBox = placedNormRect(rect.x, rect.y, rect.x + rect.width, rect.y + rect.height, rgbCrop.roi, photoSize);
        }, render => { renderFlatInk = render; });
        if (!placed) {
          throw new SourceUnavailableError('asset', 'The graphic overlaps protected pixels or has no visible ink.');
        }
        return paidPrint(finish, renderFlatInk ?? (() => null), {
          ...placed,
          flatAsset: {
            asset: { width: asset.width, height: asset.height, data: asset.data.slice() },
            fit: source.fit,
            ...(source.box ? { box: { ...source.box } } : {}),
            ...(placedBox ? { placedBox } : {}),
            finish,
            insetPx: 2,
          },
        });
      }
    }

    const photo = ctx.fullPhoto;
    let placedBox: NormRect | undefined;
    const flat = renderFlatAssetCrop(rgbCrop, alpha, ring, asset, source.fit === 'corner-inset' ? 'corner-inset' : 'contain',
      photo ? rect => { placedBox = placedNormRect(rect.x, rect.y, rect.x + rect.width, rect.y + rect.height, rgbCrop.roi, photo); } : undefined);
    // Attach a non-surface native replay descriptor so Keep re-runs contain/corner-inset
    // at native resolution without claiming a witnessed surface plane to competition.
    return {
      ...flat,
      flatAsset: {
        asset: { width: asset.width, height: asset.height, data: asset.data.slice() },
        fit: source.fit,
        ...(placedBox ? { placedBox } : {}),
        finish: source.fit === 'contain' ? (source.finish ?? 'print') : 'print',
        insetPx: 2,
      },
    };
  },
});
