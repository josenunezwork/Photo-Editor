import { guidedMaskSubjectShare, samplePlainBackdrop } from '@/lib/marketplace/pointProductBackdrop';
import type { SubjectCutoutMethod } from '@/lib/selection/subjectMask';
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import type { CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CutoutOpeningPlan } from '@/lib/automation/agent/creativePartner/regions/replacementSubjectMatte';
import { analysePhotoStatistics, type PhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import { assessSubjectMatteConfidenceV1, isBackgroundFeaturelessV1 } from '@/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement';
import { regionMaskIsAdmittedV1 } from '@/lib/selection/subjectMask';
import { SET_FRAMING_COPY } from '@/lib/automation/agent/creativePartner/setFramingCopy';
import type { AskSetBackgroundFillIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import type { ImageToneAdjustment, ProductToneSample, ToneCorrection } from '@/lib/marketplace/toneMatch';
import {
  extractGroundedContactShadowAlpha8,
  tightenSubjectEdgeSpill,
  upsampleAlpha8Bilinear,
} from '@/lib/selection/subjectMattePreparation';

import { subjectBoundsFromAlphaMaskV1, subjectBoundsFromRgbaAlphaV1 } from '@/lib/automation/agent/creativePartner/cropOperationRect';
import { withoutSetGeometry } from '@/lib/automation/agent/creativePartner/setPhotoGeometry';
import { askSetFrame, cutAskSetFrame } from './askSetFrame';
import { applyOperationsPreviewRgba } from '@/lib/automation/generalImage/methodLocalOperations';
import { edgeSafeDetailLinear, linearLightness } from '@/engine/ops/edgeSafeDetail';
export { applyOperationsPreviewRgba } from '@/lib/automation/generalImage/methodLocalOperations';
import { renderLocalBackground } from '@/lib/automation/generalImage/methodLocalPixels';

export interface AskSetTileAnalyzeInput {
  readonly tileId: string;
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
  readonly cutoutAlpha?: Uint8Array | null;
  readonly cutoutWidth?: number;
  readonly cutoutHeight?: number;
  readonly sourceAlphaCutout?: boolean;
  readonly cutoutMethod?: SubjectCutoutMethod | null;
  readonly cutoutPoint?: { readonly x: number; readonly y: number } | null;
  /** The tile's cutout before a point repair, at the same size as the image, so a repair cannot shrink one product to a part of it. */
  readonly priorCutoutAlpha?: Uint8Array | null;
  readonly cutoutRefusalReason?: 'more-than-one-product' | null;
  readonly hasFace?: boolean;
  readonly needsCutout?: boolean;
  readonly frameSubjectRequested?: boolean;
  readonly previewMaxEdge?: number;
  /** The set crops or straightens: also find the product to center on and the photo's lean. */
  readonly measureGeometry?: boolean;
}

export interface AskSetTileAnalyzeOutput {
  readonly tileId: string;
  readonly statsWidth: number;
  readonly statsHeight: number;
  readonly statsRgba: Uint8Array;
  readonly statistics: PhotoStatistics | null;
  readonly sharpnessScore: number;
  readonly warmthScore: number;
  readonly brightnessScore: number;
  readonly matteConfidence: 'high' | 'low' | 'none';
  readonly matteReason: string | null;
  readonly sourceBorderContact: number;
  readonly toneSample: ProductToneSample;
  readonly beforePng: Uint8Array;
  /** The frame border is one plain backdrop, the only scene where a click can confirm a single product. */
  readonly plainBackdrop: boolean;
  /** Asked for by `measureGeometry`. Bounds are fractions of the photo, null where no product stands out for certain. */
  readonly geometry?: {
    readonly subject: { readonly x: number; readonly y: number; readonly width: number; readonly height: number } | null;
    readonly straighten: { readonly confident: true; readonly angleMillidegrees: number; readonly tipMillidegrees?: number } | { readonly confident: false };
  };
}

export interface AskSetTileRenderInput {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
  readonly cutoutAlpha?: Uint8Array | null;
  readonly cutoutWidth?: number;
  readonly cutoutHeight?: number;
  readonly sourceAlphaCutout?: boolean;
  readonly hasFace?: boolean;
  /** The face check could not run: `hasFace` false does not mean there is nobody. */
  readonly faceUnchecked?: boolean;
  /** `litBackdropCutout` ran and kept enclosed areas, so the release never opens them. */
  readonly litBackdropChecked?: boolean;
  /** Enclosed openings decided once on the fixed 512-px grid for both draft and full-size Keep. */
  readonly cutoutOpenings?: CutoutOpeningPlan;
  readonly matteConfidence: 'high' | 'low' | 'none';
  readonly sourceBorderContact: number;
  readonly backgroundFill?: AskSetBackgroundFillIntent | null;
  readonly toneAdjustment?: ImageToneAdjustment | null;
  readonly operations: readonly CreativeAssignmentOperationValueV1[];
  /** The full size the crop and straighten in `operations` were written in; the given pixels' own size when left out. */
  readonly geometrySize?: { readonly width: number; readonly height: number };
  readonly previewMaxEdge?: number;
}

export interface AskSetTileRenderOutput {
  readonly previewWidth: number;
  readonly previewHeight: number;
  readonly afterPng: Uint8Array;
  readonly framingIssue?: string;
  readonly warmthScore: number;
  readonly brightnessScore: number;
}

const SRGB_TO_LIN = Float32Array.from({ length: 256 }, (_, i) => srgbToLinearChannel(i / 255));

function downsampleRgbaBox(
  rgba: Uint8Array,
  srcW: number,
  srcH: number,
  maxEdge: number,
): { readonly width: number; readonly height: number; readonly data: Uint8Array } {
  const longest = Math.max(srcW, srcH);
  if (longest <= maxEdge) {
    return { width: srcW, height: srcH, data: rgba };
  }
  const scale = maxEdge / longest;
  const dstW = Math.max(1, Math.round(srcW * scale));
  const dstH = Math.max(1, Math.round(srcH * scale));
  const out = new Uint8Array(dstW * dstH * 4);
  for (let y = 0; y < dstH; y += 1) {
    const sy0 = Math.floor((y * srcH) / dstH);
    const sy1 = Math.max(sy0 + 1, Math.min(srcH, Math.ceil(((y + 1) * srcH) / dstH)));
    for (let x = 0; x < dstW; x += 1) {
      const sx0 = Math.floor((x * srcW) / dstW);
      const sx1 = Math.max(sx0 + 1, Math.min(srcW, Math.ceil(((x + 1) * srcW) / dstW)));
      let r = 0, g = 0, b = 0, a = 0, count = 0;
      for (let sy = sy0; sy < sy1; sy += 1) {
        const row = sy * srcW;
        for (let sx = sx0; sx < sx1; sx += 1) {
          const p = (row + sx) * 4;
          const coverage = rgba[p + 3]!;
          r += rgba[p]! * coverage;
          g += rgba[p + 1]! * coverage;
          b += rgba[p + 2]! * coverage;
          a += coverage;
          count += 1;
        }
      }
      const dp = (y * dstW + x) * 4;
      out[dp] = a ? Math.round(r / a) : 0;
      out[dp + 1] = a ? Math.round(g / a) : 0;
      out[dp + 2] = a ? Math.round(b / a) : 0;
      out[dp + 3] = Math.round(a / count);
    }
  }
  return { width: dstW, height: dstH, data: out };
}

/**
 * Measures Laplacian edge sharpness over foreground subject pixels (or central interior when no
 * subject matte exists) so smooth studio backdrops never depress the sharpness score of a crisp product.
 */
export function computeSubjectLaplacianSharpness(
  rgba: Uint8Array,
  width: number,
  height: number,
  subjectAlpha?: Uint8Array | null,
): number {
  if (width < 8 || height < 8) return 100;
  const small = downsampleRgbaBox(rgba, width, height, 256);
  const w = small.width, h = small.height;
  const luma = new Float32Array(w * h);
  for (let i = 0; i < w * h; i += 1) {
    const p = i * 4;
    luma[i] = 0.2126 * small.data[p]! + 0.7152 * small.data[p + 1]! + 0.0722 * small.data[p + 2]!;
  }
  let maskSmall: Uint8Array | null = null;
  if (subjectAlpha && subjectAlpha.length === width * height) {
    maskSmall = upsampleAlpha8Bilinear(subjectAlpha, width, height, w, h);
  }

  let sum = 0, sumSq = 0, count = 0;
  const xStart = maskSmall ? 1 : Math.max(1, Math.floor(w * 0.12));
  const xEnd = maskSmall ? w - 1 : Math.min(w - 1, Math.ceil(w * 0.88));
  const yStart = maskSmall ? 1 : Math.max(1, Math.floor(h * 0.12));
  const yEnd = maskSmall ? h - 1 : Math.min(h - 1, Math.ceil(h * 0.88));

  for (let y = yStart; y < yEnd; y += 1) {
    const row = y * w;
    for (let x = xStart; x < xEnd; x += 1) {
      const idx = row + x;
      if (
        maskSmall
        && (
          maskSmall[idx]! < 200
          || maskSmall[idx - 1]! < 200
          || maskSmall[idx + 1]! < 200
          || maskSmall[idx - w]! < 200
          || maskSmall[idx + w]! < 200
        )
      ) {
        continue;
      }
      const lap = 4 * luma[idx]! - luma[idx - 1]! - luma[idx + 1]! - luma[idx - w]! - luma[idx + w]!;
      sum += lap;
      sumSq += lap * lap;
      count += 1;
    }
  }
  if (count < 32) return 100;
  const mean = sum / count;
  return Math.max(0, sumSq / count - mean * mean);
}

function measureWarmthAndBrightness(rgba: Uint8Array, width: number, height: number): {
  readonly warmthScore: number;
  readonly brightnessScore: number;
} {
  const n = width * height;
  if (n === 0) return { warmthScore: 0, brightnessScore: 0.2 };
  const stride = Math.max(1, Math.floor(n / 16_384));
  let midR = 0, midB = 0, midCount = 0;
  const lumas: number[] = [];
  for (let i = 0; i < n; i += stride) {
    const p = i * 4;
    if (rgba[p + 3]! < 32) continue;
    const r = rgba[p]!, g = rgba[p + 1]!, b = rgba[p + 2]!;
    const srgbY = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (srgbY >= 30 && srgbY <= 232) {
      midR += r / 255;
      midB += b / 255;
      midCount += 1;
    }
    const linY = 0.2126 * SRGB_TO_LIN[r]! + 0.7152 * SRGB_TO_LIN[g]! + 0.0722 * SRGB_TO_LIN[b]!;
    lumas.push(linY);
  }
  lumas.sort((a, b) => a - b);
  const brightnessScore = lumas.length > 0 ? lumas[Math.floor(lumas.length / 2)]! : 0.2;
  const warmthScore = midCount >= 8 && midR + midB > 1e-5
    ? (midR - midB) / (midR + midB)
    : 0;
  return { warmthScore, brightnessScore };
}

/**
 * True when the repaired cutout keeps under half of the earlier one and most of what it dropped lies
 * within the kept part's columns, directly above or below it, as the glass around a bottle's label does.
 */
function priorRemainderStacksOnGuided(prior: Uint8Array, guided: Uint8Array, width: number, height: number): boolean {
  let minX = width, maxX = -1;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (guided[row + x]! >= 128) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
      }
    }
  }
  if (maxX < minX) return false;
  let priorArea = 0, kept = 0, dropped = 0, droppedInColumns = 0;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (prior[row + x]! < 128) continue;
      priorArea += 1;
      if (guided[row + x]! >= 128) {
        kept += 1;
      } else {
        dropped += 1;
        if (x >= minX && x <= maxX) droppedInColumns += 1;
      }
    }
  }
  return priorArea > 0 && kept / priorArea < 0.5 && droppedInColumns >= dropped * 0.5;
}

/**
 * What a set crop or straighten needs of a photo, found without a model: the product by the photo's own transparency or
 * a plain backdrop, and the lean by the one-photo reading. A busy scene has no certain product, so its crop is centered.
 */
async function measureTileGeometry(rgba: Uint8Array, width: number, height: number): Promise<NonNullable<AskSetTileAnalyzeOutput['geometry']>> {
  const [{ plainBackgroundCutout }, { straightenTenths, SURE_STRAIGHTEN_SAMPLE_EDGE }, { proposeSureAutoLevel }] = await Promise.all([
    import('@/lib/marketplace/plainBackgroundCutout'),
    import('@/tools/sureStraighten'),
    import('@/tools/surePerspective'),
  ]);
  const sample = { width, height, data: rgba };
  const bounds = subjectBoundsFromRgbaAlphaV1(sample, sample)
    ?? subjectBoundsFromAlphaMaskV1(plainBackgroundCutout(sample), width, height, width, height);
  const line = proposeSureAutoLevel(downsampleRgbaBox(rgba, width, height, SURE_STRAIGHTEN_SAMPLE_EDGE));
  const tipMillidegrees = line ? straightenTenths(line.tip) * 100 : 0;
  return {
    subject: bounds && { x: bounds.x / width, y: bounds.y / height, width: bounds.width / width, height: bounds.height / height },
    straighten: line ? { confident: true, angleMillidegrees: straightenTenths(line.angle) * 100, ...(tipMillidegrees !== 0 ? { tipMillidegrees } : {}) } : { confident: false },
  };
}

export async function analyzeSetTileInWorker(
  input: AskSetTileAnalyzeInput,
): Promise<AskSetTileAnalyzeOutput> {
  const { width, height, rgba } = input;
  const previewMaxEdge = input.previewMaxEdge ?? 320;

  const statsDown = downsampleRgbaBox(rgba, width, height, 256);
  let statistics = analysePhotoStatistics(statsDown.data, undefined, {
    width: statsDown.width,
    height: statsDown.height,
  });

  let workingAlpha: Uint8Array | null = null;
  if (input.cutoutAlpha && input.cutoutWidth && input.cutoutHeight) {
    workingAlpha = input.cutoutWidth === width && input.cutoutHeight === height
      ? input.cutoutAlpha
      : upsampleAlpha8Bilinear(input.cutoutAlpha, input.cutoutWidth, input.cutoutHeight, width, height);

    let minX = width, minY = height, maxX = -1, maxY = -1;
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      for (let x = 0; x < width; x += 1) {
        if (workingAlpha[row + x]! >= 128) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (statistics && maxX >= minX && maxY >= minY) {
      statistics = {
        ...statistics,
        subjectBounds: {
          x: minX / width,
          y: minY / height,
          width: (maxX - minX + 1) / width,
          height: (maxY - minY + 1) / height,
        },
      };
    }
  }

  const [
    { estimateStudioSweepField },
    { measureProductToneSample },
    { maskSanity, measureSourceSubject },
    { measureMaxSourceEdgeContact },
  ] = await Promise.all([
    import('@/lib/marketplace/plainBackgroundCutout'),
    import('@/lib/marketplace/toneMatch'),
    import('@/lib/marketplace/subject'),
    import('@/lib/marketplace/qualification'),
  ]);

  const sweep = input.sourceAlphaCutout ? null : estimateStudioSweepField({ width, height, data: rgba });
  const plainBackdrop = samplePlainBackdrop(rgba, width, height) !== null;
  let matteConfidence: 'high' | 'low' | 'none' = 'none';
  let matteReason: string | null = null;
  let sourceBorderContact = 0;

  if (input.needsCutout) {
    if (input.sourceAlphaCutout && workingAlpha && regionMaskIsAdmittedV1(workingAlpha, width, height)) {
      matteConfidence = 'high';
      sourceBorderContact = measureMaxSourceEdgeContact(workingAlpha, { width, height });
    } else if (!workingAlpha) {
      matteConfidence = 'low';
      matteReason = input.cutoutRefusalReason === 'more-than-one-product' ? 'more-than-one-product' : 'no-subject';
      sourceBorderContact = 1;
    } else {
      const sanity = maskSanity(workingAlpha, { width, height });
      const maxEdge = measureMaxSourceEdgeContact(workingAlpha, { width, height });
      sourceBorderContact = Math.max(sanity.borderContact, maxEdge);
      const featureless = isBackgroundFeaturelessV1(width, height, rgba, workingAlpha);
      const floatAlpha = new Float32Array(workingAlpha.length);
      for (let i = 0; i < workingAlpha.length; i += 1) floatAlpha[i] = workingAlpha[i]! / 255;
      const subjectEv = measureSourceSubject(
        floatAlpha,
        { width, height },
        1,
        { status: 'ok', reason: null },
        rgba,
      );

      const point = input.cutoutPoint && Number.isFinite(input.cutoutPoint.x) && Number.isFinite(input.cutoutPoint.y)
        ? input.cutoutPoint
        : null;
      const pointPx = point ? Math.max(0, Math.min(width - 1, Math.round(point.x * (width - 1)))) : 0;
      const pointPy = point ? Math.max(0, Math.min(height - 1, Math.round(point.y * (height - 1)))) : 0;
      const singlePointedProduct = point !== null && !input.hasFace
        ? (await import('@/lib/marketplace/busySceneCutout')).guidedMaskIsolatesSingleProduct(
            { width, height, data: rgba },
            workingAlpha,
            point,
          )
        : true;
      const prior = point !== null && input.priorCutoutAlpha?.length === width * height ? input.priorCutoutAlpha : null;
      // A repair that keeps under half of the earlier cutout under the click, where the dropped part sits
      // above or below the kept part rather than beside it, cut a band such as a label out of one product;
      // clear glass around a label defeats the colour check. Neighbours beside it are separate products.
      const shrankPriorProduct = prior !== null
        && prior[pointPy * width + pointPx]! >= 128
        && priorRemainderStacksOnGuided(prior, workingAlpha, width, height);

      if (!regionMaskIsAdmittedV1(workingAlpha, width, height) || (point !== null && workingAlpha[pointPy * width + pointPx]! < 96)) {
        matteConfidence = 'low';
        matteReason = 'no-subject';
      } else if (point !== null && input.hasFace) {
        // Point repair targets a product; person or pet mattes are never promoted to ready by clicking.
        matteConfidence = 'low';
        matteReason = 'person-or-pet';
      } else if (!singlePointedProduct) {
        matteConfidence = 'low';
        matteReason = 'more-than-one-product';
      } else if (point !== null && !plainBackdrop) {
        // On a busy scene only the mask's shape could vouch for one product, and on real shelves a click
        // yields bands and blurred blobs that pass shape tests; the person judges these drafts themselves.
        matteConfidence = 'low';
        matteReason = 'busy-scene';
      } else if (shrankPriorProduct || (point !== null && (guidedMaskSubjectShare(rgba, width, height, workingAlpha) ?? 1) < 0.5)) {
        // A click must not approve a mask that kept only part of the product, such as its label.
        matteConfidence = 'low';
        matteReason = 'incomplete-subject';
      } else if (!sanity.sane) {
        matteConfidence = 'low';
        matteReason = sanity.reason ?? 'mask-sanity-failed';
      } else if (!input.hasFace && input.frameSubjectRequested && sourceBorderContact > 0.04) {
        matteConfidence = 'low';
        matteReason = 'cropped-at-source-frame';
      } else if (assessSubjectMatteConfidenceV1({
        width,
        height,
        rgba,
        subjectAlpha: workingAlpha,
        // A pointed product confirms placement once single-product isolation passes; interior and contour checks still apply.
        ...(point ? { method: 'plain-background' } : input.cutoutMethod ? { method: input.cutoutMethod } : {}),
        hasFace: Boolean(input.hasFace),
      }) === 'low') {
        // The same test single-photo Ask uses before it refuses and asks for Brush.
        matteConfidence = 'low';
        matteReason = 'not-separated';
      } else if (
        input.cutoutMethod === 'portrait'
        && !featureless
        && !sweep
        && subjectEv.contrast?.measured
        && (
          subjectEv.contrast.colourOverlap >= 0.45
          || (!point && subjectEv.contrast.ringGradient >= 8)
          || (point !== null && subjectEv.contrast.ringGradient >= 8 && subjectEv.contrast.edgeRatio < 1.25)
        )
      ) {
        matteConfidence = 'low';
        matteReason = 'cluttered-surroundings';
      } else {
        matteConfidence = 'high';
      }
    }
  }

  const toneSample = measureProductToneSample({
    id: input.tileId,
    width,
    height,
    rgba,
    subjectAlpha: workingAlpha,
    sweep,
    includeInSetMedian: matteConfidence !== 'low',
  });

  const sharpnessScore = computeSubjectLaplacianSharpness(rgba, width, height, workingAlpha);
  const { warmthScore, brightnessScore } = measureWarmthAndBrightness(rgba, width, height);

  const beforeThumb = downsampleRgbaBox(rgba, width, height, previewMaxEdge);
  const beforePng = encodeRgba8Png(beforeThumb, { level: 1 });

  return {
    tileId: input.tileId,
    statsWidth: statsDown.width,
    statsHeight: statsDown.height,
    statsRgba: statsDown.data,
    statistics,
    sharpnessScore,
    warmthScore,
    brightnessScore,
    matteConfidence,
    matteReason,
    sourceBorderContact,
    toneSample,
    beforePng,
    plainBackdrop,
    // Every set of adjustments is measured, for a crop asked for later: a photo that cannot be is still drafted, its crop centered.
    ...(input.measureGeometry ? { geometry: await measureTileGeometry(rgba, width, height).catch(() => ({ subject: null, straighten: { confident: false } as const })) } : {}),
  };
}

export async function renderSetTilePreviewInWorker(
  input: AskSetTileRenderInput,
): Promise<AskSetTileRenderOutput> {
  const previewMaxEdge = input.previewMaxEdge ?? 320;
  const frame = askSetFrame(input, input.operations, input.geometrySize);
  if (frame) {
    // The cut comes first, from the larger pixels, then the adjustments on what is left: the order Keep commits.
    const cut = cutAskSetFrame(input.rgba, input, frame);
    // Seen before anyone is told the photo is ready: it stays as it was, with the reason.
    if (cut.torn) { const { data, width, height } = downsampleRgbaBox(input.rgba, input.width, input.height, previewMaxEdge); return encodeSetTilePreview(data, width, height, SET_FRAMING_COPY.outlineLost); }
    const small = downsampleRgbaBox(cut.data, cut.width, cut.height, previewMaxEdge);
    return encodeSetTilePreview(applySetPreviewOperationsRgba(small.data, small.width, small.height, withoutSetGeometry(input.operations)),
      small.width, small.height);
  }
  const thumb = downsampleRgbaBox(input.rgba, input.width, input.height, previewMaxEdge);
  const pw = thumb.width, ph = thumb.height;

  let currentRgba = thumb.data;
  let outputWidth = pw, outputHeight = ph;
  const bgFill = input.backgroundFill ?? null;
  if (bgFill?.frameToShorterSide && (input.matteConfidence !== 'high' || input.hasFace || input.sourceBorderContact > 0.025)) {
    return encodeSetTilePreview(thumb.data, pw, ph, SET_FRAMING_COPY.incompleteSubject);
  }

  if (bgFill && input.cutoutAlpha && input.cutoutWidth && input.cutoutHeight) {
    const [
      { estimateStudioSweepField },
      { buildToneChannelLuts },
    ] = await Promise.all([
      import('@/lib/marketplace/plainBackgroundCutout'),
      import('@/lib/marketplace/toneMatch'),
    ]);

    const thumbAlphaRaw = input.sourceAlphaCutout
      ? Uint8Array.from({ length: pw * ph }, (_, i) => currentRgba[i * 4 + 3]!)
      : upsampleAlpha8Bilinear(input.cutoutAlpha, input.cutoutWidth, input.cutoutHeight, pw, ph);
    const tightened = input.sourceAlphaCutout ? thumbAlphaRaw : tightenSubjectEdgeSpill(pw, ph, currentRgba, thumbAlphaRaw);
    // The backdrop the working matte carried, released as Keep releases it (askSetFullSizeKeep.ts), using the fixed
    // 512-px opening decision rather than re-deciding on the 320-px thumbnail.
    if (!input.sourceAlphaCutout && !input.hasFace && !input.faceUnchecked) {
      const { NO_CUTOUT_OPENINGS, planCutoutOpenings, releaseBackdropInMatte } = await import('@/lib/automation/agent/creativePartner/regions/replacementSubjectMatte');
      const openings = input.cutoutOpenings
        ?? (input.litBackdropChecked
          ? NO_CUTOUT_OPENINGS
          : planCutoutOpenings(input.width, input.height, input.rgba,
            input.cutoutWidth === input.width && input.cutoutHeight === input.height
              ? input.cutoutAlpha
              : upsampleAlpha8Bilinear(input.cutoutAlpha, input.cutoutWidth, input.cutoutHeight, input.width, input.height)));
      releaseBackdropInMatte(pw, ph, currentRgba, tightened, openings);
    }
    const shadowMask = !input.sourceAlphaCutout && !bgFill.transparent && !input.hasFace
      ? extractGroundedContactShadowAlpha8(pw, ph, currentRgba, thumbAlphaRaw, { hasFace: Boolean(input.hasFace) })
      : null;
    if (shadowMask) {
      for (let i = 0; i < tightened.length; i += 1) {
        if (shadowMask[i]! > tightened[i]!) tightened[i] = shadowMask[i]!;
      }
    }

    const sweep = input.sourceAlphaCutout ? null : estimateStudioSweepField({ width: pw, height: ph, data: currentRgba });
    const toneLuts = input.toneAdjustment && !input.toneAdjustment.regional && !input.toneAdjustment.identity
      ? buildToneChannelLuts(input.toneAdjustment)
      : null;

    try {
      const frameSize = bgFill.frameSize;
      const frameScale = frameSize ? Math.min(1, previewMaxEdge / Math.max(frameSize.width, frameSize.height)) : 1;
      const targetSize = frameSize ? {
        width: Math.max(1, Math.round(frameSize.width * frameScale)),
        height: Math.max(1, Math.round(frameSize.height * frameScale)),
      } : undefined;
      const rendered = await renderLocalBackground({ width: pw, height: ph, rgba: currentRgba, subjectAlpha: tightened,
        fill: bgFill, hasFace: Boolean(input.hasFace), sourceBorderContact: input.sourceBorderContact,
        matteConfidence: input.matteConfidence, targetSize, sweep, toneLuts, sourceAlphaCutout: input.sourceAlphaCutout });
      currentRgba = rendered.rgba;
      outputWidth = rendered.width;
      outputHeight = rendered.height;
      if (input.toneAdjustment?.regional) {
        const regions = await prepareAskFramedToneRegions(rendered.alpha, input.toneAdjustment, Boolean(bgFill.preserveBackground && !bgFill.transparent));
        currentRgba = await renderAskToneRegions(currentRgba, outputWidth, outputHeight, regions);
      }
    } catch (error) {
      if (error instanceof Error && error.message === SET_FRAMING_COPY.plainBackgroundRequired) {
        return encodeSetTilePreview(thumb.data, pw, ph, error.message);
      }
      throw error;
    }
  }

  if (!bgFill && input.toneAdjustment?.regional) {
    const toned = await renderAskRegionalTone(input.rgba, input.width, input.height, input.toneAdjustment, input.cutoutAlpha, input.cutoutWidth, input.cutoutHeight);
    if (toned !== input.rgba) currentRgba = downsampleRgbaBox(toned, input.width, input.height, previewMaxEdge).data;
  }

  if (input.operations.length > 0) {
    currentRgba = applySetPreviewOperationsRgba(currentRgba, outputWidth, outputHeight, input.operations);
  }

  return encodeSetTilePreview(currentRgba, outputWidth, outputHeight);
}

/**
 * Applies pixel-wise set adjustments plus a preview pass for `sharpen` operations, which `applyOperationsPreviewRgba`
 * leaves to the GPU Keep path. The pass uses the edge-safe rule the Keep renders (`edgeSafeDetail.ts`: Oklab lightness
 * only, limited by the 3x3 neighbours) on a 3x3 binomial blur in place of the node's Gaussian.
 */
export function applySetPreviewOperationsRgba(
  rgba: Uint8Array,
  width: number,
  height: number,
  operations: readonly CreativeAssignmentOperationValueV1[],
): Uint8Array {
  let out = applyOperationsPreviewRgba(rgba, width, height, operations);
  for (const op of operations) {
    if (op.kind !== 'sharpen' || width < 3 || height < 3 || op.scalePermille <= 0) continue;
    const scale = op.scalePermille / 1000;
    const threshold = op.thresholdPermille / 1000;
    const n = width * height;
    const lin = new Float32Array(n * 3);
    for (let i = 0; i < n; i += 1) {
      const p = i * 4;
      lin[i * 3] = SRGB_TO_LIN[out[p]!]!;
      lin[i * 3 + 1] = SRGB_TO_LIN[out[p + 1]!]!;
      lin[i * 3 + 2] = SRGB_TO_LIN[out[p + 2]!]!;
    }
    // Oklab lightness per pixel; NaN marks a transparent pixel, which the neighbour limit leaves out.
    const lightness = new Float32Array(n);
    for (let i = 0; i < n; i += 1) {
      lightness[i] = out[i * 4 + 3] === 0 ? Number.NaN : linearLightness(lin[i * 3]!, lin[i * 3 + 1]!, lin[i * 3 + 2]!);
    }
    const next = out.slice();
    const blurred = [0, 0, 0];
    const pixel = new Float64Array(3);
    for (let y = 0; y < height; y += 1) {
      const y0 = Math.max(0, y - 1), y1 = Math.min(height - 1, y + 1);
      for (let x = 0; x < width; x += 1) {
        const idx = y * width + x;
        const p = idx * 4;
        if (next[p + 3] === 0) continue;
        const x0 = Math.max(0, x - 1), x1 = Math.min(width - 1, x + 1);
        for (let c = 0; c < 3; c += 1) {
          blurred[c] = (
            lin[(y0 * width + x0) * 3 + c]! + 2 * lin[(y0 * width + x) * 3 + c]! + lin[(y0 * width + x1) * 3 + c]!
            + 2 * lin[(y * width + x0) * 3 + c]! + 4 * lin[idx * 3 + c]! + 2 * lin[(y * width + x1) * 3 + c]!
            + lin[(y1 * width + x0) * 3 + c]! + 2 * lin[(y1 * width + x) * 3 + c]! + lin[(y1 * width + x1) * 3 + c]!
          ) / 16;
        }
        let lMin = lightness[idx]!;
        let lMax = lMin;
        for (const ny of [y0, y, y1]) {
          for (const nx of [x0, x, x1]) {
            const l = lightness[ny * width + nx]!;
            if (l < lMin) lMin = l;
            if (l > lMax) lMax = l;
          }
        }
        edgeSafeDetailLinear(lin[idx * 3]!, lin[idx * 3 + 1]!, lin[idx * 3 + 2]!, linearLightness(blurred[0]!, blurred[1]!, blurred[2]!),
          lMin, lMax, scale, threshold, false, pixel);
        for (let c = 0; c < 3; c += 1) next[p + c] = Math.round(linearToSrgbChannel(Math.max(0, Math.min(1, pixel[c]!))) * 255);
      }
    }
    out = next;
  }
  return out;
}

type AskToneRegionName = 'subject' | 'backdrop';
type AskToneRegion = {
  readonly name: AskToneRegionName;
  readonly operations: readonly CreativeAssignmentOperationValueV1[];
  readonly coverage: Uint8Array;
};

async function askToneRegionOperations(correction: ToneCorrection | null | undefined): Promise<CreativeAssignmentOperationValueV1[]> {
  if (!correction || correction.identity) return [];
  const { toneAdjustmentToShaderControls } = await import('@/lib/marketplace/toneMatch');
  const { exposureMilliEv, temperaturePermille, tintPermille } = toneAdjustmentToShaderControls(correction);
  const operations: CreativeAssignmentOperationValueV1[] = [];
  if (exposureMilliEv) operations.push({ kind: 'exposure', exposureMilliEv });
  if (temperaturePermille || tintPermille) operations.push({ kind: 'temperature', temperaturePermille, tintPermille });
  return operations;
}

export async function prepareAskFramedToneRegions(
  alpha: Float32Array,
  adjustment: ImageToneAdjustment,
  retainBackdrop: boolean,
): Promise<AskToneRegion[]> {
  const [subject, backdrop] = await Promise.all([
    askToneRegionOperations(adjustment),
    askToneRegionOperations(retainBackdrop ? adjustment.backdrop : null),
  ]);
  const regions: AskToneRegion[] = [];
  if (subject.length) regions.push({ name: 'subject', operations: subject, coverage: Uint8Array.from(alpha, value => Math.round(value * 255)) });
  if (backdrop.length) regions.push({ name: 'backdrop', operations: backdrop, coverage: Uint8Array.from(alpha, value => Math.round((1 - value) * 255)) });
  return regions;
}

export async function prepareAskToneRegions(
  rgba: Uint8Array,
  width: number,
  height: number,
  adjustment: ImageToneAdjustment,
  cutoutAlpha?: Uint8Array | null,
  cutoutWidth?: number,
  cutoutHeight?: number,
): Promise<AskToneRegion[]> {
  if (adjustment.identity && (!adjustment.backdrop || adjustment.backdrop.identity)) return [];
  const [{ estimateStudioSweepField, studioSweepCutout }, { toneRegionMasks }] = await Promise.all([
    import('@/lib/marketplace/plainBackgroundCutout'),
    import('@/lib/marketplace/toneMatch'),
  ]);
  const sample = downsampleRgbaBox(rgba, width, height, 768);
  const sweep = estimateStudioSweepField(sample);
  let alpha = cutoutAlpha && cutoutWidth && cutoutHeight
    ? upsampleAlpha8Bilinear(cutoutAlpha, cutoutWidth, cutoutHeight, sample.width, sample.height)
    : studioSweepCutout(sample, sweep)?.alpha ?? null;
  if (!alpha && !sweep && !adjustment.identity) {
    const opacity = Uint8Array.from({ length: sample.width * sample.height }, (_, i) => sample.data[i * 4 + 3]!);
    if (opacity.some(value => value < 220)) alpha = opacity;
  }
  const masks = toneRegionMasks(sample.width, sample.height, sweep, adjustment, alpha);
  const regions: AskToneRegion[] = [];
  for (const name of ['subject', 'backdrop'] as const) {
    const mask = masks[name];
    if (!mask?.some(value => value > 0)) continue;
    const operations = await askToneRegionOperations(name === 'subject' ? adjustment : adjustment.backdrop);
    if (operations.length) regions.push({
      name, operations, coverage: upsampleAlpha8Bilinear(mask, sample.width, sample.height, width, height),
    });
  }
  return regions;
}

export async function renderAskRegionalTone(
  rgba: Uint8Array,
  width: number,
  height: number,
  adjustment: ImageToneAdjustment,
  cutoutAlpha?: Uint8Array | null,
  cutoutWidth?: number,
  cutoutHeight?: number,
): Promise<Uint8Array> {
  const regions = await prepareAskToneRegions(rgba, width, height, adjustment, cutoutAlpha, cutoutWidth, cutoutHeight);
  return renderAskToneRegions(rgba, width, height, regions);
}

export async function renderAskToneRegions(
  rgba: Uint8Array,
  width: number,
  height: number,
  regions: readonly AskToneRegion[],
): Promise<Uint8Array> {
  if (regions.length === 0) return rgba;
  const { blendToneRegion } = await import('@/lib/marketplace/toneMatch');
  const output = rgba.slice();
  for (const { coverage, operations } of regions) {
    blendToneRegion(output, coverage, applyOperationsPreviewRgba(output, width, height, operations));
  }
  return output;
}

function encodeSetTilePreview(rgba: Uint8Array, width: number, height: number, framingIssue?: string): AskSetTileRenderOutput {
  const { warmthScore, brightnessScore } = measureWarmthAndBrightness(rgba, width, height);
  return {
    framingIssue,
    previewWidth: width,
    previewHeight: height,
    afterPng: encodeRgba8Png({ width, height, data: rgba }, { level: 1 }),
    warmthScore,
    brightnessScore,
  };
}
