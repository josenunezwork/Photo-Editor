import type { SubjectCutoutMethod } from '@/lib/selection/subjectMask';
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import type { CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { analysePhotoStatistics, type PhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import { assessSubjectMatteConfidenceV1, isBackgroundFeaturelessV1 } from '@/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement';
import { regionMaskIsAdmittedV1 } from '@/lib/selection/subjectMask';
import { SET_FRAMING_COPY } from '@/lib/automation/agent/creativePartner/setFramingCopy';
import type { AskSetBackgroundFillIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import type { ImageToneAdjustment, ProductToneSample } from '@/lib/marketplace/toneMatch';
import {
  extractGroundedContactShadowAlpha8,
  tightenSubjectEdgeSpill,
  upsampleAlpha8Bilinear,
} from '@/lib/selection/subjectMattePreparation';

import { askSetBackgroundRgb, askSetCanFrame, askSetFrameLayout } from './askSetFraming';

export interface AskSetTileAnalyzeInput {
  readonly tileId: string;
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
  readonly cutoutAlpha?: Uint8Array | null;
  readonly cutoutWidth?: number;
  readonly cutoutHeight?: number;
  readonly cutoutMethod?: SubjectCutoutMethod | null;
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

function clamp01(value: number): number {
  return value <= 0 ? 0 : value >= 1 ? 1 : value;
}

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

function evaluateFivePointCurve(
  op: Extract<CreativeAssignmentOperationValueV1, { kind: 'curves' }>,
  v: number,
): number {
  const xs = [0, 0.22, 0.5, 0.78, 1];
  const ys = [
    clamp01(op.blackPermille / 1000),
    clamp01((220 + op.toePermille) / 1000),
    clamp01((500 + op.midPermille) / 1000),
    clamp01((780 + op.shoulderPermille) / 1000),
    clamp01((1000 + op.whitePermille) / 1000),
  ];
  const x = clamp01(v);
  for (let i = 0; i < 4; i += 1) {
    if (x <= xs[i + 1]!) {
      const t = (x - xs[i]!) / (xs[i + 1]! - xs[i]!);
      return ys[i]! + t * (ys[i + 1]! - ys[i]!);
    }
  }
  return ys[4]!;
}

/**
 * Applies whole-photo `CreativeAssignmentOperationValueV1` nodes in linear-light / perceptual
 * space matching the GPU shaders in `src/engine/shaders/ops/` for accurate worker thumbnails.
 */
export function applyOperationsPreviewRgba(
  rgba: Uint8Array,
  width: number,
  height: number,
  operations: readonly CreativeAssignmentOperationValueV1[],
): Uint8Array {
  if (operations.length === 0) return rgba;
  const out = rgba.slice();
  const n = width * height;

  for (let i = 0; i < n; i += 1) {
    const p = i * 4;
    if (out[p + 3] === 0) continue;
    let rL = SRGB_TO_LIN[out[p]!]!;
    let gL = SRGB_TO_LIN[out[p + 1]!]!;
    let bL = SRGB_TO_LIN[out[p + 2]!]!;

    const yCoord = Math.floor(i / width);
    const xCoord = i - yCoord * width;
    const u = (xCoord + 0.5) / width;
    const v = (yCoord + 0.5) / height;

    for (const op of operations) {
      switch (op.kind) {
        case 'exposure': {
          const gain = 2 ** (op.exposureMilliEv / 1000);
          rL *= gain;
          gL *= gain;
          bL *= gain;
          break;
        }
        case 'temperature': {
          const t = op.temperaturePermille / 1000;
          const ti = op.tintPermille / 1000;
          const gR = 1 + 0.3 * t + 0.06 * ti;
          const gG = 1 - 0.12 * ti;
          const gB = 1 - 0.3 * t + 0.06 * ti;
          const rS = clamp01(linearToSrgbChannel(clamp01(rL)) * gR);
          const gS = clamp01(linearToSrgbChannel(clamp01(gL)) * gG);
          const bS = clamp01(linearToSrgbChannel(clamp01(bL)) * gB);
          rL = srgbToLinearChannel(rS);
          gL = srgbToLinearChannel(gS);
          bL = srgbToLinearChannel(bS);
          break;
        }
        case 'brightness-contrast': {
          const b = (op.brightnessPermille / 1000) * 0.5;
          const slant = Math.tan(((op.contrastPermille / 1000) + 1) * (Math.PI / 4));
          const mapCh = (lin: number): number => {
            let s = linearToSrgbChannel(clamp01(lin));
            s = b < 0 ? s * (1 + b) : s + (1 - s) * b;
            s = (s - 0.5) * slant + 0.5;
            return srgbToLinearChannel(clamp01(s));
          };
          rL = mapCh(rL);
          gL = mapCh(gL);
          bL = mapCh(bL);
          break;
        }
        case 'curves': {
          const rS = evaluateFivePointCurve(op, linearToSrgbChannel(clamp01(rL)));
          const gS = evaluateFivePointCurve(op, linearToSrgbChannel(clamp01(gL)));
          const bS = evaluateFivePointCurve(op, linearToSrgbChannel(clamp01(bL)));
          rL = srgbToLinearChannel(rS);
          gL = srgbToLinearChannel(gS);
          bL = srgbToLinearChannel(bS);
          break;
        }
        case 'vibrance': {
          let rS = linearToSrgbChannel(clamp01(rL));
          let gS = linearToSrgbChannel(clamp01(gL));
          let bS = linearToSrgbChannel(clamp01(bL));
          const vib = op.vibrancePermille / 1000;
          const sat = op.saturationPermille / 1000;
          const maxC = Math.max(rS, gS, bS);
          const minC = Math.min(rS, gS, bS);
          const luma = 0.2126 * rS + 0.7152 * gS + 0.0722 * bS;
          const curSat = maxC - minC;
          const vibBoost = vib * (1 - curSat);
          const factor = Math.max(0, 1 + sat + vibBoost);
          rS = clamp01(luma + (rS - luma) * factor);
          gS = clamp01(luma + (gS - luma) * factor);
          bS = clamp01(luma + (bS - luma) * factor);
          rL = srgbToLinearChannel(rS);
          gL = srgbToLinearChannel(gS);
          bL = srgbToLinearChannel(bS);
          break;
        }
        case 'shadows-highlights': {
          const sh = op.shadowsPermille / 1000;
          const hi = op.highlightsPermille / 1000;
          const yS = linearToSrgbChannel(clamp01(0.2126 * rL + 0.7152 * gL + 0.0722 * bL));
          const shadowW = (1 - yS) * (1 - yS);
          const hiW = yS * yS;
          const lift = sh * 0.45 * shadowW + hi * 0.45 * hiW;
          const scale = 2 ** lift;
          rL *= scale;
          gL *= scale;
          bL *= scale;
          break;
        }
        case 'sepia': {
          const amt = clamp01(op.sepiaPermille / 1000);
          const rS = linearToSrgbChannel(clamp01(rL));
          const gS = linearToSrgbChannel(clamp01(gL));
          const bS = linearToSrgbChannel(clamp01(bL));
          const sr = clamp01(rS * 0.393 + gS * 0.769 + bS * 0.189);
          const sg = clamp01(rS * 0.349 + gS * 0.686 + bS * 0.168);
          const sb = clamp01(rS * 0.272 + gS * 0.534 + bS * 0.131);
          rL = srgbToLinearChannel(rS + (sr - rS) * amt);
          gL = srgbToLinearChannel(gS + (sg - gS) * amt);
          bL = srgbToLinearChannel(bS + (sb - bS) * amt);
          break;
        }
        case 'split-tone': {
          const amt = Math.abs(op.splitTonePermille) / 1000;
          const warmShadows = op.splitTonePermille < 0;
          const shCol = warmShadows ? [0.94, 0.63, 0.31] : [0.13, 0.55, 0.6];
          const hiCol = warmShadows ? [0.13, 0.55, 0.6] : [0.94, 0.63, 0.31];
          const yS = linearToSrgbChannel(clamp01(0.2126 * rL + 0.7152 * gL + 0.0722 * bL));
          const tintR = shCol[0]! * (1 - yS) + hiCol[0]! * yS;
          const tintG = shCol[1]! * (1 - yS) + hiCol[1]! * yS;
          const tintB = shCol[2]! * (1 - yS) + hiCol[2]! * yS;
          const rS = clamp01(linearToSrgbChannel(clamp01(rL)) * (1 - amt * 0.35) + tintR * amt * 0.35);
          const gS = clamp01(linearToSrgbChannel(clamp01(gL)) * (1 - amt * 0.35) + tintG * amt * 0.35);
          const bS = clamp01(linearToSrgbChannel(clamp01(bL)) * (1 - amt * 0.35) + tintB * amt * 0.35);
          rL = srgbToLinearChannel(rS);
          gL = srgbToLinearChannel(gS);
          bL = srgbToLinearChannel(bS);
          break;
        }
        case 'vignette': {
          const amt = op.vignettePermille / 1000;
          const cx = (op.centerXPermille ?? 500) / 1000;
          const cy = (op.centerYPermille ?? 500) / 1000;
          const rx = Math.max(0.1, (op.radiusXPermille ?? 1000) / 1000);
          const ry = Math.max(0.1, (op.radiusYPermille ?? 1000) / 1000);
          const dx = (u - cx) / (rx * 0.5);
          const dy = (v - cy) / (ry * 0.5);
          const dist = Math.hypot(dx, dy);
          const t = clamp01((dist - 0.55) / 0.85);
          const falloff = t * t * (3 - 2 * t);
          const factor = Math.max(0, 1 + amt * falloff);
          rL *= factor;
          gL *= factor;
          bL *= factor;
          break;
        }
        case 'film-grain': {
          const intensity = (op.grainPermille / 1000) * 0.08;
          const hash = Math.sin(xCoord * 12.9898 + yCoord * 78.233) * 43758.5453;
          const noise = (hash - Math.floor(hash) - 0.5) * 2 * intensity;
          const rS = clamp01(linearToSrgbChannel(clamp01(rL)) + noise);
          const gS = clamp01(linearToSrgbChannel(clamp01(gL)) + noise);
          const bS = clamp01(linearToSrgbChannel(clamp01(bL)) + noise);
          rL = srgbToLinearChannel(rS);
          gL = srgbToLinearChannel(gS);
          bL = srgbToLinearChannel(bS);
          break;
        }
        default:
          break;
      }
    }

    out[p] = Math.round(linearToSrgbChannel(clamp01(rL)) * 255);
    out[p + 1] = Math.round(linearToSrgbChannel(clamp01(gL)) * 255);
    out[p + 2] = Math.round(linearToSrgbChannel(clamp01(bL)) * 255);
  }

  return out;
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

      if (!regionMaskIsAdmittedV1(workingAlpha, width, height)) {
        matteConfidence = 'low';
        matteReason = 'no-subject';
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
        ...(input.cutoutMethod ? { method: input.cutoutMethod } : {}),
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
        && (subjectEv.contrast.ringGradient >= 8 || subjectEv.contrast.colourOverlap >= 0.45)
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
      { decontaminateSubjectForeground, frameSubjectOnBackground, replaceSubjectBackground },
    ] = await Promise.all([
      import('@/lib/marketplace/plainBackgroundCutout'),
      import('@/lib/marketplace/toneMatch'),
      import('@/lib/selection/subjectBackgroundFill'),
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
    const toneLuts = input.toneAdjustment && !input.toneAdjustment.identity
      ? buildToneChannelLuts(input.toneAdjustment)
      : null;

    let background: readonly [number, number, number];
    try {
      background = askSetBackgroundRgb(bgFill, pw, ph, currentRgba, sweep);
    } catch (error) {
      if (error instanceof Error && error.message === SET_FRAMING_COPY.plainBackgroundRequired) {
        return encodeSetTilePreview(thumb.data, pw, ph, error.message);
      }
      throw error;
    }
    if (bgFill.transparent) {
      const { foreground, alpha } = decontaminateSubjectForeground({
        width: pw,
        height: ph,
        rgba: currentRgba,
        subjectAlpha: tightened,
        background: [255, 255, 255],
        sweep,
        toneLuts,
      });
      const out = foreground.slice();
      for (let i = 0; i < alpha.length; i += 1) {
        out[i * 4 + 3] = Math.round(alpha[i]! * 255);
      }
      currentRgba = out;
    } else if (askSetCanFrame(bgFill, Boolean(input.hasFace), input.sourceBorderContact)) {
      try {
        const framed = frameSubjectOnBackground({
          width: pw,
          height: ph,
          rgba: currentRgba,
          subjectAlpha: tightened,
          background,
          shadow: input.matteConfidence === 'high' ? bgFill.shadow : 'none',
          sweep,
          toneLuts,
          ...askSetFrameLayout(pw, ph, bgFill, tightened),
        });
        currentRgba = framed.rgba;
        outputWidth = framed.width;
        outputHeight = framed.height;
      } catch (error) {
        if (bgFill.frameToShorterSide || bgFill.frameShape || bgFill.preserveBackground) throw error;
        currentRgba = replaceSubjectBackground({
          width: pw,
          height: ph,
          rgba: currentRgba,
          subjectAlpha: tightened,
          background,
          shadow: input.matteConfidence === 'high' ? bgFill.shadow : 'none',
          sweep,
          toneLuts,
        }).rgba;
      }
    } else {
      currentRgba = replaceSubjectBackground({
        width: pw,
        height: ph,
        rgba: currentRgba,
        subjectAlpha: tightened,
        background,
        shadow: input.matteConfidence === 'high' ? bgFill.shadow : 'none',
        sweep,
        toneLuts,
      }).rgba;
    }
  }

  if (input.operations.length > 0) {
    currentRgba = applyOperationsPreviewRgba(currentRgba, outputWidth, outputHeight, input.operations);
  }

  return encodeSetTilePreview(currentRgba, outputWidth, outputHeight);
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
