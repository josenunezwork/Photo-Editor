import type { SubjectCutoutMethod } from '@/lib/selection/subjectMask';
import { srgbToLinearChannel } from '@/lib/color/color';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import type { CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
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

import { applyOperationsPreviewRgba } from '@/lib/automation/generalImage/methodLocalOperations';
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
  readonly cutoutMethod?: SubjectCutoutMethod | null;
  readonly cutoutPoint?: { readonly x: number; readonly y: number } | null;
  /** The tile's cutout before a point repair, at the same size as the image, so a repair cannot shrink one product to a part of it. */
  readonly priorCutoutAlpha?: Uint8Array | null;
  readonly cutoutRefusalReason?: 'more-than-one-product' | null;
  readonly hasFace?: boolean;
  readonly needsCutout?: boolean;
  readonly frameSubjectRequested?: boolean;
  readonly previewMaxEdge?: number;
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
}

export interface AskSetTileRenderInput {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
  readonly cutoutAlpha?: Uint8Array | null;
  readonly cutoutWidth?: number;
  readonly cutoutHeight?: number;
  readonly hasFace?: boolean;
  readonly matteConfidence: 'high' | 'low' | 'none';
  readonly sourceBorderContact: number;
  readonly backgroundFill?: AskSetBackgroundFillIntent | null;
  readonly toneAdjustment?: ImageToneAdjustment | null;
  readonly operations: readonly CreativeAssignmentOperationValueV1[];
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
          r += rgba[p]!;
          g += rgba[p + 1]!;
          b += rgba[p + 2]!;
          a += rgba[p + 3]!;
          count += 1;
        }
      }
      const dp = (y * dstW + x) * 4;
      out[dp] = Math.round(r / count);
      out[dp + 1] = Math.round(g / count);
      out[dp + 2] = Math.round(b / count);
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

interface PlainBackdropSample {
  readonly w: number;
  readonly h: number;
  /** Maps a sample cell to its source pixel index. */
  readonly sourceIndex: Uint32Array;
  readonly stands: (cell: number) => boolean;
}

/**
 * Samples the photo at most 384 px on a side and reports whether its frame border is one plain backdrop
 * (85% of border cells within a few levels of the border's median colour); null on a busy scene.
 */
function samplePlainBackdrop(rgba: Uint8Array, width: number, height: number): PlainBackdropSample | null {
  const scale = Math.min(1, 384 / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
  if (w < 8 || h < 8) return null;
  const sourceIndex = new Uint32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const sy = Math.min(height - 1, Math.floor((y + 0.5) * height / h));
    for (let x = 0; x < w; x += 1) {
      sourceIndex[y * w + x] = sy * width + Math.min(width - 1, Math.floor((x + 0.5) * width / w));
    }
  }
  const border: number[] = [];
  for (let x = 0; x < w; x += 1) border.push(x, (h - 1) * w + x);
  for (let y = 1; y < h - 1; y += 1) border.push(y * w, y * w + w - 1);
  const median = [0, 1, 2].map((c) => {
    const values = border.map((i) => rgba[sourceIndex[i]! * 4 + c]!).sort((a, b) => a - b);
    return values[Math.floor(values.length / 2)]!;
  });
  const TOLERANCE = 28;
  const stands = (cell: number): boolean => {
    const o = sourceIndex[cell]! * 4;
    return Math.max(
      Math.abs(rgba[o]! - median[0]!),
      Math.abs(rgba[o + 1]! - median[1]!),
      Math.abs(rgba[o + 2]! - median[2]!),
    ) > TOLERANCE;
  };
  let plainBorder = 0;
  for (const i of border) if (!stands(i)) plainBorder += 1;
  return plainBorder >= border.length * 0.85 ? { w, h, sourceIndex, stands } : null;
}

/**
 * On a plain backdrop, returns the share of the product-coloured blob touching the mask that the mask
 * actually covers. A click can make the solver keep only a vivid label of a pale product; the pale rest
 * still stands out from the backdrop and joins the same blob, so the share drops well below one.
 * Returns null on a busy scene, where the flood would cover the scene.
 */
export function guidedMaskSubjectShare(
  rgba: Uint8Array,
  width: number,
  height: number,
  alpha: Uint8Array,
): number | null {
  const sample = samplePlainBackdrop(rgba, width, height);
  if (!sample) return null;
  const { w, h, sourceIndex, stands } = sample;
  const seen = new Uint8Array(w * h);
  const stack: number[] = [];
  let maskArea = 0;
  for (let i = 0; i < w * h; i += 1) {
    if (alpha[sourceIndex[i]!]! >= 128) { maskArea += 1; seen[i] = 1; stack.push(i); }
  }
  if (maskArea === 0) return null;
  let blobArea = maskArea;
  while (stack.length > 0) {
    const i = stack.pop()!;
    const x = i % w, y = (i - x) / w;
    const next = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1];
    for (const n of next) {
      if (n < 0 || seen[n] || !stands(n)) continue;
      seen[n] = 1;
      blobArea += 1;
      stack.push(n);
    }
  }
  return maskArea / blobArea;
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

  const sweep = estimateStudioSweepField({ width, height, data: rgba });
  const plainBackdrop = samplePlainBackdrop(rgba, width, height) !== null;
  let matteConfidence: 'high' | 'low' | 'none' = 'none';
  let matteReason: string | null = null;
  let sourceBorderContact = 0;

  if (input.needsCutout) {
    if (!workingAlpha) {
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
  };
}

export async function renderSetTilePreviewInWorker(
  input: AskSetTileRenderInput,
): Promise<AskSetTileRenderOutput> {
  const previewMaxEdge = input.previewMaxEdge ?? 320;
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

    const thumbAlphaRaw = upsampleAlpha8Bilinear(
      input.cutoutAlpha,
      input.cutoutWidth,
      input.cutoutHeight,
      pw,
      ph,
    );
    const tightened = tightenSubjectEdgeSpill(pw, ph, currentRgba, thumbAlphaRaw);
    const shadowMask = !bgFill.transparent && !input.hasFace
      ? extractGroundedContactShadowAlpha8(pw, ph, currentRgba, thumbAlphaRaw, { hasFace: Boolean(input.hasFace) })
      : null;
    if (shadowMask) {
      for (let i = 0; i < tightened.length; i += 1) {
        if (shadowMask[i]! > tightened[i]!) tightened[i] = shadowMask[i]!;
      }
    }

    const sweep = estimateStudioSweepField({ width: pw, height: ph, data: currentRgba });
    const toneLuts = input.toneAdjustment && !input.toneAdjustment.regional && !input.toneAdjustment.identity
      ? buildToneChannelLuts(input.toneAdjustment)
      : null;

    try {
      const rendered = await renderLocalBackground({ width: pw, height: ph, rgba: currentRgba, subjectAlpha: tightened,
        fill: bgFill, hasFace: Boolean(input.hasFace), sourceBorderContact: input.sourceBorderContact,
        matteConfidence: input.matteConfidence, sweep, toneLuts });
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
    currentRgba = applyOperationsPreviewRgba(currentRgba, outputWidth, outputHeight, input.operations);
  }

  return encodeSetTilePreview(currentRgba, outputWidth, outputHeight);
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
