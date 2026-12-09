import { isStructuralRemovalFill } from './structuralRemovalFill';
import { applyAdjustmentNodeToRaster } from './layerProgramAdjustments';
import type {
  AdjustmentNodeValue,
  Check,
  Doubt,
  GroundedMarkTarget,
  Layer,
  LayerProgram,
  MatteExpr,
  NormRect,
  PartAtlas,
  PixelRect,
  Raster,
  ReframeSpec,
  ResolvedMatte,
  Rgb,
  Source,
  DeriveChecksFn,
} from './layerProgramTypes';

import { pixelRectToNormRect, sampleResolvedMatteBuffer } from './criticCoverageKernel';
import {
  generalImageFrameMarginPixels,
  generalImageFramePreviewSize,
  generalImagePerspectivePreviewSize,
  isProportionalEnlargement,
  layerPhotoReframeSize,
  layerPhotoReframeUsesWorkingGrid,
  planGeneralImageExpansion,
  sameFrameSize,
  type GeneralImageFrameTransform,
} from './framing';
import { projectFramePixelRect } from './framingRaster';
import { planSelectiveCrop } from './selectiveCrop';
import { measureProductReview, type ProductReviewFact, type ProductReviewRegion } from './productReviewMeasurements';
import { deltaE2000Lab, srgb8ToLab, type CieLab } from '@/lib/automation/agent/agentColorDifference';
import { latestBackgroundReviewEdit, measureBackgroundReview, type BackgroundReviewKind } from './backgroundReviewMeasurements';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as COPY } from './layerProgramCopy';
import { computePhotoPhysicsProfile, encodedLuma, photoGradientTolerance } from './photoPhysicsProfile';
export { pixelRectToNormRect, sampleResolvedMatteBuffer };

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Check derivation and geometry — Translate layer operations into measurable checks and grid coordinates.
//   2. Pixel and framing measurements — Measure effects, preservation, padding, and margins.
//   3. Program verification — Combine per-layer checks and fail closed on preservation violations.
//   4. Candidate scoring — Compare on-device alternatives using measurements of edges, texture, and color.
// Search for "── N." to jump.

// ── 1. Check derivation and geometry ──────────────────────────────────
/** Canonical `0..10000` normalized grid extent shared by SceneModel, mark removal, and Doubt boxes. */
export const NORM_RECT_GRID = 10_000;

/** Canonical synthetic layer id for `LayerProgram.reframe` checks and doubts. */
export const REFRAME_LAYER_ID = '__reframe__';

const STRAIGHTEN_SAMPLE_EDGE = 512;
const STRAIGHTEN_RESIDUAL_FAIL_DEGREES = 1.25;
const STRAIGHTEN_MIN_VERTICAL_SAMPLES = 50;
const SOLID_BORDER_CHANNEL_TOLERANCE = 12;
const BORDER_DEFECT_FAIL_FRACTION = 0.1;
const EFFECT_PIXEL_DELTA_MIN = 3;
const EFFECT_MIN_CHANGED_FRACTION = 0.005;
export const COMPRESSION_CLEAN_NOTE = 'No JPEG compression artefacts were measured on the full-size photo, so the clean-up left it unchanged.';
export const GLARE_CLEAN_NOTE = 'No glare or reflection was measured there, so the glare repair left it unchanged.';
const SPATIAL_ADJUST_NOUNS: Readonly<Partial<Record<AdjustmentNodeValue['type'], string>>> = {
  'gaussian-blur': 'blur',
  'unsharp-mask': 'sharpening',
  sharpen: 'sharpening',
  clarity: 'clarity change',
};
/** Said of a spatial adjust that changes the photo at full size but is too fine to show on the smaller draft. */
export function fineSpatialAdjustNote(type: AdjustmentNodeValue['type']): string {
  return `This ${SPATIAL_ADJUST_NOUNS[type] ?? 'adjustment'} is finer than the draft can show; it applies at full size.`;
}
const MARGIN_FRACTION_TOLERANCE = 0.035;
const MARGIN_PIXEL_TOLERANCE_MIN = 4;
const BACKGROUND_REVIEW_NOTES: Readonly<Record<BackgroundReviewKind, string>> = {
  'background-alpha': COPY.backgroundAlpha,
  'background-flat-fill': COPY.backgroundFlatFill,
  'background-residue': COPY.backgroundResidue,
};

/** Converts a `0..10000` `NormRect` to a clamped integer `PixelRect` within `(width, height)`. */
export function normRectToPixelRect(rect: NormRect, width: number, height: number): PixelRect {
  if (width < 1 || height < 1) return Object.freeze({ x: 0, y: 0, width: 0, height: 0 });
  const x0 = Math.max(0, Math.min(width - 1, Math.floor((rect.left / NORM_RECT_GRID) * width)));
  const y0 = Math.max(0, Math.min(height - 1, Math.floor((rect.top / NORM_RECT_GRID) * height)));
  const x1 = Math.max(x0 + 1, Math.min(width, Math.ceil((rect.right / NORM_RECT_GRID) * width)));
  const y1 = Math.max(y0 + 1, Math.min(height, Math.ceil((rect.bottom / NORM_RECT_GRID) * height)));
  return Object.freeze({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
}

function sourceNeedsSurfaceCheck(source: Source): boolean {
  if ('inpaint' in source || 'generative' in source) return true;
  if ('fill' in source) return source.fill === 'match-ring' || isStructuralRemovalFill(source.fill);
  if ('op' in source) {
    return source.op !== 'frame' && source.op !== 'straighten' && source.op !== 'adjust-tone-colour'
      && source.op !== 'match-reference-look';
  }
  return false;
}

function sourceNeedsProtectedDetailCheck(source: Source): boolean {
  if ('generative' in source || 'inpaint' in source) return true;
  if ('op' in source) {
    return source.op === 'recolor-surface'
      || source.op === 'remove-mark'
      || source.op === 'remove-corner-mark'
      || source.op === 'ground-composite'
      || source.op === 'cutout-background'
      || source.op === 'upscale';
  }
  return false;
}

/**
 * Host-derived deterministic and visual checks for a single `Layer`.
 * Derived strictly from the typed layer structure — never from goal regexes or model-written GoalSpecs.
 */
export const deriveChecks: DeriveChecksFn = (layer: Layer): readonly Check[] => {
  const checks: Check[] = [];
  const push = (check: Omit<Check, 'id' | 'layerId'>) => {
    checks.push(Object.freeze({
      id: `${layer.id}:${check.kind}`,
      layerId: layer.id,
      ...check,
    }));
  };

  // Every layer composites through clamp01(where - max(protect)), so outside-matte equality and person protection are universal.
  push({
    primitive: 'protected-detail',
    kind: 'outside-matte-exact',
    deterministic: true,
    description: 'Pixels outside the layer matte remain byte-identical to the pre-layer input.',
  });
  push({
    primitive: 'protected-detail',
    kind: 'person-protected',
    deterministic: true,
    description: 'Protected person pixels outside an explicitly targeted person matte remain unchanged.',
  });
  push({
    primitive: 'edit-effect',
    kind: 'effect-present',
    deterministic: true,
    description: 'Pixels inside the layer matte show a non-zero edit effect rather than a skipped target.',
  });

  if (layer.kind === 'adjust') {
    if (layer.protect !== undefined) {
      push({
        primitive: 'protected-detail',
        kind: 'protected-detail-intact',
        deterministic: false,
        description: 'Protected regions adjacent to the adjustment remain visually faithful without bleed.',
      });
    }
    push({
      primitive: 'intent',
      kind: 'intent-met',
      deterministic: false,
      description: 'The tonal or colour adjustment matches the stated layer intent without clipping or cast.',
    });
    return Object.freeze(checks);
  }

  // Patch layers introduce pixels inside the matte, so seam transitions are always checked visually.
  push({
    primitive: 'seam',
    kind: 'seam-clean',
    deterministic: false,
    description: 'The boundary ring around the patch matte blends cleanly without halos, fringes, or sharp steps.',
  });

  if (sourceNeedsSurfaceCheck(layer.source)) {
    push({
      primitive: 'surface',
      kind: 'surface-faithful',
      deterministic: false,
      description: 'The patched surface matches surrounding texture, shading, and physical plausibility without residue or ghosts.',
    });
  }

  if (layer.protect !== undefined || sourceNeedsProtectedDetailCheck(layer.source)) {
    push({
      primitive: 'protected-detail',
      kind: 'protected-detail-intact',
      deterministic: false,
      description: 'Protected details, hardware, labels, and adjacent structures remain sharp and undistorted.',
    });
  }

  push({
    primitive: 'intent',
    kind: 'intent-met',
    deterministic: false,
    description: 'The visible patch achieves the layer intent completely.',
  });

  return Object.freeze(checks);
};

/** Derives deterministic and visual checks for a `LayerProgram.reframe` specification. */
export function deriveReframeChecks(
  reframe: ReframeSpec,
  layerId: string = REFRAME_LAYER_ID,
): readonly Check[] {
  const checks: Check[] = [];
  const push = (check: Omit<Check, 'id' | 'layerId'>) => {
    checks.push(Object.freeze({
      id: `${layerId}:${check.kind}`,
      layerId,
      ...check,
    }));
  };

  push({
    primitive: 'composition',
    kind: 'output-size',
    deterministic: true,
    description: 'The reframed output matches the requested pixel dimensions.',
  });

  if (reframe.kind === 'frame' && reframe.expand) {
    push({
      primitive: 'composition',
      kind: 'intent-met',
      deterministic: false,
      description: 'The requested sides extend the scene naturally and the original photo stays in place.',
    });
  } else if (reframe.kind === 'frame') {
    push({
      primitive: 'composition',
      kind: 'margins',
      deterministic: true,
      description: 'Subject placement, margins, and border padding match the framing specification.',
    });
    push({
      primitive: 'composition',
      kind: 'intent-met',
      deterministic: false,
      description: 'The framed subject is cleanly centered with natural proportions and clean padding.',
    });
  } else if (reframe.kind === 'straighten') {
    push({
      primitive: 'composition',
      kind: 'tilt',
      deterministic: true,
      description: 'Residual vertical tilt stays below the measured leveling threshold.',
    });
    push({
      primitive: 'composition',
      kind: 'intent-met',
      deterministic: false,
      description: 'The straightened frame keeps verticals level without awkward cropping.',
    });
  } else if (reframe.kind === 'crop' || reframe.kind === 'perspective') {
    push({
      primitive: 'composition',
      kind: 'intent-met',
      deterministic: false,
      description: reframe.kind === 'crop'
        ? 'The crop keeps the requested subject or detail intact with appropriate margins.'
        : 'Vertical lines stand straight and the crop preserves the room composition.',
    });
  } else {
    push({
      primitive: 'surface',
      kind: 'surface-faithful',
      deterministic: false,
      description: 'The enlarged image is crisp without artificial halos or invented detail.',
    });
    push({
      primitive: 'protected-detail',
      kind: 'protected-detail-intact',
      deterministic: false,
      description: 'Fine product details and labels stay faithful after upscaling.',
    });
  }

  return Object.freeze(checks);
}

/** Derives all deterministic and visual checks for a complete `LayerProgram` (`pre`, `reframe`, `post`). */
export function deriveProgramChecks(program: LayerProgram): readonly Check[] {
  const checks: Check[] = [];
  const seen = new Set<string>();
  const append = (list: readonly Check[]) => {
    for (const check of list) {
      if (seen.has(check.id)) continue;
      seen.add(check.id);
      checks.push(check);
    }
  };
  for (const layer of program.pre) append(deriveChecks(layer));
  if (program.reframe) append(deriveReframeChecks(program.reframe));
  for (const layer of program.post) append(deriveChecks(layer));
  return Object.freeze(checks);
}

/**
 * True when a program consists solely of deterministic non-destructive adjustments (and no patches or upscaling),
 * allowing single-turn visual model review to be skipped once deterministic checks pass.
 */
export function isDeterministicOnlyProgram(program: LayerProgram): boolean {
  const allLayers = [...program.pre, ...program.post];
  if (allLayers.some(layer => layer.kind !== 'adjust')) return false;
  if (program.reframe && program.reframe.kind === 'upscale') return false;
  return allLayers.length > 0 || program.reframe !== null;
}

/**
 * Axis-separated vertical-edge tilt estimate (degrees in [-15, 15]) from Sobel gradients.
 * Measures near-vertical edges only so receding perspective horizontals do not mask tilted verticals.
 * Uses area-averaged luminance downsampling so high-resolution frames (> 2x downscale) avoid aliasing.
 */
export function measureGeneralImageVerticalTiltDegrees(
  rgba: Uint8Array,
  width: number,
  height: number,
): number | null {
  if (width < 16 || height < 16 || rgba.length !== width * height * 4) return null;
  const scale = Math.min(1, STRAIGHTEN_SAMPLE_EDGE / Math.max(width, height));
  const sw = Math.max(1, Math.round(width * scale));
  const sh = Math.max(1, Math.round(height * scale));
  const lum = new Float32Array(sw * sh);
  if (scale === 1) {
    for (let i = 0; i < sw * sh; i += 1) {
      const o = i * 4;
      lum[i] = 0.299 * rgba[o]! + 0.587 * rgba[o + 1]! + 0.114 * rgba[o + 2]!;
    }
  } else {
    const sxScale = width / sw;
    const syScale = height / sh;
    for (let y = 0; y < sh; y += 1) {
      const y0 = Math.floor(y * syScale);
      const y1 = Math.min(height, Math.max(y0 + 1, Math.ceil((y + 1) * syScale)));
      for (let x = 0; x < sw; x += 1) {
        const x0 = Math.floor(x * sxScale);
        const x1 = Math.min(width, Math.max(x0 + 1, Math.ceil((x + 1) * sxScale)));
        let sum = 0;
        let count = 0;
        for (let py = y0; py < y1; py += 1) {
          const row = py * width;
          for (let px = x0; px < x1; px += 1) {
            const o = (row + px) * 4;
            sum += 0.299 * rgba[o]! + 0.587 * rgba[o + 1]! + 0.114 * rgba[o + 2]!;
            count += 1;
          }
        }
        lum[y * sw + x] = sum / count;
      }
    }
  }

  const innerCount = Math.max(0, (sw - 2) * (sh - 2));
  if (innerCount < STRAIGHTEN_MIN_VERTICAL_SAMPLES) return null;
  const mags = new Float32Array(innerCount);
  const gxs = new Float32Array(innerCount);
  const gys = new Float32Array(innerCount);
  const magHist = new Uint32Array(1024);
  let k = 0;
  for (let y = 1; y < sh - 1; y += 1) {
    const row = y * sw;
    for (let x = 1; x < sw - 1; x += 1) {
      const i = row + x;
      const gx = lum[i - sw + 1]! + 2 * lum[i + 1]! + lum[i + sw + 1]! - lum[i - sw - 1]! - 2 * lum[i - 1]! - lum[i + sw - 1]!;
      const gy = lum[i + sw - 1]! + 2 * lum[i + sw]! + lum[i + sw + 1]! - lum[i - sw - 1]! - 2 * lum[i - sw]! - lum[i - sw + 1]!;
      const m = Math.hypot(gx, gy);
      gxs[k] = gx;
      gys[k] = gy;
      mags[k] = m;
      magHist[Math.min(1023, Math.floor(m))]! += 1;
      k += 1;
    }
  }

  // 85th percentile gradient threshold, floored at 10.
  let seen = 0;
  let threshold = 0;
  const targetRank = Math.ceil(innerCount * 0.85);
  for (; threshold < 1024; threshold += 1) {
    seen += magHist[threshold]!;
    if (seen >= targetRank) break;
  }
  const minMag = Math.max(10, threshold);

  // 0.25-degree bins across [-15.125, +15.125] -> 121 bins.
  const binCount = 121;
  const bins = new Float64Array(binCount);
  let verticalSamples = 0;
  for (let i = 0; i < innerCount; i += 1) {
    const m = mags[i]!;
    if (m <= minMag) continue;
    const rawDeg = Math.atan2(gys[i]!, gxs[i]!) * (180 / Math.PI);
    // Horizontal gradient (0 or +/-180 deg) corresponds to a vertical edge.
    const folded = ((((rawDeg + 90) % 180) + 180) % 180) - 90;
    if (Math.abs(folded) > 15) continue;
    const bin = Math.min(binCount - 1, Math.max(0, Math.floor((folded + 15.125) / 0.25)));
    bins[bin]! += m;
    verticalSamples += 1;
  }
  if (verticalSamples < STRAIGHTEN_MIN_VERTICAL_SAMPLES) return null;
  let bestBin = 0;
  let bestWeight = -1;
  for (let b = 0; b < binCount; b += 1) {
    if (bins[b]! > bestWeight) {
      bestWeight = bins[b]!;
      bestBin = b;
    }
  }
  return -15 + bestBin * 0.25;
}

// ── 2. Pixel and framing measurements ────────────────────────────────

/** Compare a repair with the best draft on the best patch's write footprint. The source is the pre-patch ROI crop. */
export function measureMarkRemovalRegression(
  source: Raster,
  prior: Raster,
  candidate: Raster,
  roi: PixelRect,
  alpha: Uint8Array,
): Readonly<{ clearedPixels: number; revertedFraction: number; meanClearanceRatio: number; regressed: boolean }> | null {
  const { x, y, width, height } = roi;
  if (source.width !== width || source.height !== height || alpha.length !== width * height
    || prior.width !== candidate.width || prior.height !== candidate.height
    || x < 0 || y < 0 || x + width > prior.width || y + height > prior.height) return null;

  let clearedPixels = 0;
  let revertedPixels = 0;
  let priorClearance = 0;
  let candidateClearance = 0;
  const before = source.data;
  const best = prior.data;
  const repair = candidate.data;
  for (let row = 0; row < height; row += 1) {
    for (let col = 0; col < width; col += 1) {
      const pixel = row * width + col;
      if (alpha[pixel] === 0) continue;
      const s = pixel * 4;
      const p = ((y + row) * prior.width + x + col) * 4;
      const priorDelta = Math.max(Math.abs(best[p]! - before[s]!),
        Math.abs(best[p + 1]! - before[s + 1]!), Math.abs(best[p + 2]! - before[s + 2]!));
      if (priorDelta < 20) continue;
      const candidateDelta = Math.max(Math.abs(repair[p]! - before[s]!),
        Math.abs(repair[p + 1]! - before[s + 1]!), Math.abs(repair[p + 2]! - before[s + 2]!));
      clearedPixels += 1;
      priorClearance += priorDelta;
      candidateClearance += candidateDelta;
      if (priorDelta >= 25 && candidateDelta <= 15) revertedPixels += 1;
    }
  }
  const revertedFraction = clearedPixels ? revertedPixels / clearedPixels : 0;
  const meanClearanceRatio = priorClearance ? candidateClearance / priorClearance : 1;
  // A few restored pixels can repair a seam. Require both a return to the mark's source RGB and a broad loss of clearance.
  const regressed = clearedPixels >= 200 && revertedFraction >= 0.15 && meanClearanceRatio <= 0.65;
  return { clearedPixels, revertedFraction, meanClearanceRatio, regressed };
}

export interface OutsideMatteMeasurement {
  readonly violatedPixels: number;
  readonly maxDelta: number;
  readonly box: PixelRect | null;
}

/** Measures byte differences outside the union of resolved mattes (and outside userPermissionMask when supplied) on same-grid rasters. */
export function measureOutsideMatteViolation(
  before: Raster,
  after: Raster,
  mattes: readonly ResolvedMatte[],
  tolerance = 0,
  userPermissionMask?: Readonly<{ alpha: Uint8Array; size: Readonly<{ width: number; height: number }> }> | null,
): OutsideMatteMeasurement {
  const hasPermission =
    userPermissionMask != null
    && userPermissionMask.size.width === before.width
    && userPermissionMask.size.height === before.height
    && userPermissionMask.alpha.length === before.width * before.height;
  if (before.width !== after.width || before.height !== after.height || (mattes.length === 0 && !hasPermission)) {
    return Object.freeze({ violatedPixels: 0, maxDelta: 0, box: null });
  }
  const { width, height } = before;
  const n = width * height;
  if (before.data.length !== n * 4 || after.data.length !== n * 4) {
    return Object.freeze({ violatedPixels: 0, maxDelta: 0, box: null });
  }

  let violatedPixels = 0;
  let maxDelta = 0;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const idx = row + x;
      let allowed = mattes.length === 0;
      for (let m = 0; m < mattes.length; m += 1) {
        const matte = mattes[m]!;
        if (sampleResolvedMatteBuffer(matte.alpha, matte.roi, x, y, width, height) > 0
          || (matte.admitsEdgeWrites && sampleResolvedMatteBuffer(matte.band, matte.roi, x, y, width, height) > 0)) {
          allowed = true;
          break;
        }
      }
      if (hasPermission && userPermissionMask!.alpha[idx] === 0) {
        allowed = false;
      }
      if (allowed) continue;
      const o = (row + x) * 4;
      const d = Math.max(
        Math.abs(before.data[o]! - after.data[o]!),
        Math.abs(before.data[o + 1]! - after.data[o + 1]!),
        Math.abs(before.data[o + 2]! - after.data[o + 2]!),
        Math.abs(before.data[o + 3]! - after.data[o + 3]!),
      );
      if (d > tolerance) {
        violatedPixels += 1;
        if (d > maxDelta) maxDelta = d;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  const box = maxX >= minX && maxY >= minY
    ? Object.freeze({ x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 })
    : null;
  return Object.freeze({ violatedPixels, maxDelta, box });
}

/** Fail-closed person protection check: flags any changed pixel inside `personMask` outside allowed person mattes. */
export function measurePersonProtectionViolation(
  before: Raster,
  after: Raster,
  personMask: Uint8Array,
  allowedPersonMattes: readonly ResolvedMatte[] = [],
): OutsideMatteMeasurement {
  if (before.width !== after.width || before.height !== after.height) {
    return Object.freeze({ violatedPixels: 0, maxDelta: 0, box: null });
  }
  const { width, height } = before;
  const n = width * height;
  if (personMask.length !== n || before.data.length !== n * 4 || after.data.length !== n * 4) {
    return Object.freeze({ violatedPixels: 0, maxDelta: 0, box: null });
  }

  let violatedPixels = 0;
  let maxDelta = 0;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (!personMask[row + x]) continue;
      let explicitlyAllowed = false;
      for (let m = 0; m < allowedPersonMattes.length; m += 1) {
        const matte = allowedPersonMattes[m]!;
        if (sampleResolvedMatteBuffer(matte.alpha, matte.roi, x, y, width, height) > 0) {
          explicitlyAllowed = true;
          break;
        }
      }
      if (explicitlyAllowed) continue;
      const o = (row + x) * 4;
      const d = Math.max(
        Math.abs(before.data[o]! - after.data[o]!),
        Math.abs(before.data[o + 1]! - after.data[o + 1]!),
        Math.abs(before.data[o + 2]! - after.data[o + 2]!),
        Math.abs(before.data[o + 3]! - after.data[o + 3]!),
      );
      if (d > 0) {
        violatedPixels += 1;
        if (d > maxDelta) maxDelta = d;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  const box = maxX >= minX && maxY >= minY
    ? Object.freeze({ x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 })
    : null;
  return Object.freeze({ violatedPixels, maxDelta, box });
}

export interface LayerEffectMeasurement {
  readonly mattePixels: number;
  readonly changedPixels: number;
  readonly changedFraction: number;
  readonly meanDelta: number;
  readonly unchangedBox: PixelRect | null;
}

/** Measures whether pixels inside a layer's matte actually changed, exposing no-op and skipped-target layers. */
export function measureLayerEffectPresent(
  before: Raster,
  after: Raster,
  matte: ResolvedMatte,
  deltaThreshold = EFFECT_PIXEL_DELTA_MIN,
): LayerEffectMeasurement {
  if (before.width !== after.width || before.height !== after.height) {
    return Object.freeze({ mattePixels: 0, changedPixels: 0, changedFraction: 1, meanDelta: 0, unchangedBox: null });
  }
  const { width, height } = before;
  const x0 = Math.max(0, matte.roi.x);
  const y0 = Math.max(0, matte.roi.y);
  const x1 = Math.min(width, matte.roi.x + matte.roi.width);
  const y1 = Math.min(height, matte.roi.y + matte.roi.height);
  let mattePixels = 0;
  let changedPixels = 0;
  let deltaSum = 0;
  let minUX = width;
  let minUY = height;
  let maxUX = -1;
  let maxUY = -1;

  for (let y = y0; y < y1; y += 1) {
    const row = y * width;
    for (let x = x0; x < x1; x += 1) {
      if (sampleResolvedMatteBuffer(matte.alpha, matte.roi, x, y, width, height) < 128) continue;
      mattePixels += 1;
      const o = (row + x) * 4;
      const d = Math.max(
        Math.abs(before.data[o]! - after.data[o]!),
        Math.abs(before.data[o + 1]! - after.data[o + 1]!),
        Math.abs(before.data[o + 2]! - after.data[o + 2]!),
        Math.abs(before.data[o + 3]! - after.data[o + 3]!),
      );
      deltaSum += d;
      if (d >= deltaThreshold) {
        changedPixels += 1;
      } else {
        if (x < minUX) minUX = x;
        if (x > maxUX) maxUX = x;
        if (y < minUY) minUY = y;
        if (y > maxUY) maxUY = y;
      }
    }
  }

  const unchangedBox = maxUX >= minUX && maxUY >= minUY
    ? Object.freeze({ x: minUX, y: minUY, width: maxUX - minUX + 1, height: maxUY - minUY + 1 })
    : null;
  return Object.freeze({
    mattePixels,
    changedPixels,
    changedFraction: mattePixels > 0 ? changedPixels / mattePixels : 0,
    meanDelta: mattePixels > 0 ? deltaSum / mattePixels : 0,
    unchangedBox,
  });
}

export interface BorderPaddingMeasurement {
  readonly defectFraction: number;
  readonly box: PixelRect | null;
}

/** Checks the outer 2.5% border band against a typed solid RGB or transparent padding target (no text regexes). */
export function measureBorderPaddingCheck(
  after: Raster,
  expectedPadding: Rgb | 'transparent',
  matte?: ResolvedMatte,
): BorderPaddingMeasurement {
  const { width, height, data } = after;
  if (width < 4 || height < 4 || data.length !== width * height * 4) {
    return Object.freeze({ defectFraction: 0, box: null });
  }
  const band = Math.max(1, Math.floor(Math.min(width, height) * 0.025));
  let samples = 0;
  let defects = 0;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y += 1) {
    const inY = y < band || y >= height - band;
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (!inY && x >= band && x < width - band) continue;
      if (matte && matte.alpha[row + x] !== 255) continue;
      samples += 1;
      const o = (row + x) * 4;
      const bad = expectedPadding === 'transparent'
        ? data[o + 3]! > 8
        : (
          Math.abs(data[o]! - expectedPadding[0]) > SOLID_BORDER_CHANNEL_TOLERANCE
          || Math.abs(data[o + 1]! - expectedPadding[1]) > SOLID_BORDER_CHANNEL_TOLERANCE
          || Math.abs(data[o + 2]! - expectedPadding[2]) > SOLID_BORDER_CHANNEL_TOLERANCE
          || data[o + 3]! < 250
        );
      if (bad) {
        defects += 1;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  const box = maxX >= minX && maxY >= minY
    ? Object.freeze({ x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 })
    : null;
  return Object.freeze({
    defectFraction: samples > 0 ? defects / samples : 0,
    box,
  });
}

export interface FrameMarginsMeasurement {
  readonly ok: boolean;
  readonly observedMargins: Readonly<{ left: number; top: number; right: number; bottom: number }> | null;
  readonly subjectBox: PixelRect | null;
  readonly note: string;
}

function detectSubjectBoxFromPadding(after: Raster, padding: Rgb | 'transparent'): PixelRect | null {
  const { width, height, data } = after;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const o = (row + x) * 4;
      const isSubject = padding === 'transparent'
        ? data[o + 3]! > 16
        : (
          Math.abs(data[o]! - padding[0]) > SOLID_BORDER_CHANNEL_TOLERANCE
          || Math.abs(data[o + 1]! - padding[1]) > SOLID_BORDER_CHANNEL_TOLERANCE
          || Math.abs(data[o + 2]! - padding[2]) > SOLID_BORDER_CHANNEL_TOLERANCE
          || data[o + 3]! < 245
        );
      if (isSubject) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  return maxX >= minX && maxY >= minY
    ? Object.freeze({ x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 })
    : null;
}

/** Verifies subject margins against a `ReframeSpec` of kind `'frame'`. */
export function measureFrameMarginsCheck(
  after: Raster,
  reframe: Extract<ReframeSpec, { kind: 'frame' }>,
  suppliedSubjectBox?: PixelRect | null,
  requestedOutputSize?: Readonly<{ width: number; height: number }> | null,
  requireCenteredFrame = false,
): FrameMarginsMeasurement {
  const requested = generalImageFrameMarginPixels(reframe, after,
    requestedOutputSize && requestedOutputSize.width > 0 && requestedOutputSize.height > 0 ? requestedOutputSize : after);
  const requestedMinPx = requested === null ? null : Math.round(requested);

  const subjectBox = suppliedSubjectBox ?? (reframe.padding !== 'auto' ? detectSubjectBoxFromPadding(after, reframe.padding) : null);
  if (!subjectBox) {
    return Object.freeze({
      ok: false,
      observedMargins: null,
      subjectBox: null,
      note: 'Subject bounds unavailable for deterministic margin check.',
    });
  }

  const left = subjectBox.x;
  const top = subjectBox.y;
  const right = after.width - (subjectBox.x + subjectBox.width);
  const bottom = after.height - (subjectBox.y + subjectBox.height);
  const observedMargins = Object.freeze({ left, top, right, bottom });
  const minObserved = Math.min(left, top, right, bottom);

  if (minObserved < 0 || subjectBox.width <= 0 || subjectBox.height <= 0) {
    return Object.freeze({ ok: false, observedMargins, subjectBox, note: 'The framed output clips the subject.' });
  }
  if (requestedMinPx !== null && requestedMinPx > 0) {
    const toleranceBasis = requireCenteredFrame ? requestedMinPx : Math.min(after.width, after.height);
    const tol = Math.max(MARGIN_PIXEL_TOLERANCE_MIN, Math.round(MARGIN_FRACTION_TOLERANCE * toleranceBasis));
    if (minObserved === 0) {
      return Object.freeze({
        ok: false,
        observedMargins,
        subjectBox,
        note: `Framed subject touches the canvas edge (0 px margin) where ${requestedMinPx} px margin was requested.`,
      });
    }
    if (Math.abs(minObserved - requestedMinPx) > tol) {
      return Object.freeze({
        ok: false,
        observedMargins,
        subjectBox,
        note: `Measured minimum subject margin is ${minObserved} px instead of the requested ${requestedMinPx} px (±${tol} px).`,
      });
    }
  }

  if (requireCenteredFrame && (Math.abs(left - right) > MARGIN_PIXEL_TOLERANCE_MIN || Math.abs(top - bottom) > MARGIN_PIXEL_TOLERANCE_MIN)) {
    return Object.freeze({ ok: false, observedMargins, subjectBox, note: 'Measured subject margins are off-center.' });
  }

  return Object.freeze({
    ok: true,
    observedMargins,
    subjectBox,
    note: `Measured subject margins (L ${left}, T ${top}, R ${right}, B ${bottom} px) fit the framing spec.`,
  });
}

// ── 3. Program verification ──────────────────────────────────────────
export interface ProgramMeasuredLayerInput {
  readonly layerId: string;
  readonly matte: ResolvedMatte;
  readonly targetCoverage?: readonly GroundedMarkCoverage[];
  /** True when the layer's `where` explicitly targets a person region (exempts it from person-protection fail). */
  readonly targetsPerson?: boolean;
}

export interface ProgramMeasuredVerificationInput {
  readonly program: LayerProgram;
  readonly before: Raster;
  readonly after: Raster;
  /** Optional intermediate raster right after `program.pre` and before `program.reframe` on the source grid. */
  readonly preReframe?: Raster | null;
  /** Optional intermediate raster right after `program.reframe` and before `program.post` on the output grid. */
  readonly postReframe?: Raster | null;
  readonly reframeTransform?: GeneralImageFrameTransform | null;
  /** Resolved mattes on the source grid for `pre` (or all layers when `program.reframe === null`). */
  readonly mattes?: readonly ProgramMeasuredLayerInput[];
  /** Resolved mattes on the output grid for `post` layers when `program.reframe !== null`. */
  readonly postMattes?: readonly ProgramMeasuredLayerInput[];
  /** Optional user-drawn permission mask on the source grid (`alpha8`); pixels with alpha === 0 must never change. */
  readonly userPermissionMask?: Readonly<{ alpha: Uint8Array; size: Readonly<{ width: number; height: number }> }> | null;
  readonly postUserPermissionMask?: ProgramMeasuredVerificationInput['userPermissionMask'];
  /** Native requested output size when `after` is a working preview of a reframed program. */
  readonly requestedOutputSize?: Readonly<{ width: number; height: number }> | null;
  readonly nativeSourceSize?: { readonly width: number; readonly height: number };
  readonly cropMarks?: readonly NormRect[];
  /** Optional binary person mask on the same grid as `before`/`preReframe` for fail-closed person protection. */
  readonly personMask?: Uint8Array | null;
  readonly postPersonMask?: Uint8Array | null;
  /** Optional subject box in `after` coordinates for framing margin checks. */
  readonly subjectBoxAfter?: PixelRect | null;
  readonly requireCenteredFrame?: boolean;
  readonly resolveProductReview?: (layer: Layer, before: Raster, matte: ResolvedMatte, postReframe: boolean) => ProductReviewRegion | null;
}

export interface ProgramMeasuredVerificationResult {
  /** A finding that makes the draft undeliverable. Other failed checks remain visible as advice. */
  readonly fastFailed: boolean;
  readonly productFacts: readonly ProductReviewFact[];
  readonly checks: readonly Check[];
  readonly doubts: readonly Doubt[];
  readonly decidedCheckIds: readonly string[];
  readonly passedCheckIds: readonly string[];
  readonly failedCheckIds: readonly string[];
  readonly openChecks: readonly Check[];
  readonly measurements: Readonly<{
    tiltDegrees: number | null;
    outsideMatte: OutsideMatteMeasurement | null;
    personProtection: OutsideMatteMeasurement | null;
    outputSizeMatch: boolean | null;
    margins: FrameMarginsMeasurement | null;
    layerEffects: Readonly<Record<string, LayerEffectMeasurement>>;
    backgroundChecks: readonly BackgroundReviewKind[];
  }>;
}

function expectedCropSize(source: Pick<Raster, 'width' | 'height'>, spec: Extract<ReframeSpec, { kind: 'crop' }>,
  marks: readonly NormRect[] | undefined) {
  const geometry = planSelectiveCrop(source, spec, marks);
  return 'transform' in geometry ? geometry.transform.output : null;
}

function expectedUpscaleSize(
  before: Pick<Raster, 'width' | 'height'>,
  reframe: Extract<ReframeSpec, { kind: 'upscale' }>,
  requestedOutputSize?: Readonly<{ width: number; height: number }> | null,
): Readonly<{ width: number; height: number }> | null {
  if (reframe.width > 0 && reframe.height > 0) {
    return { width: reframe.width, height: reframe.height };
  }
  if (reframe.scale > 0) {
    return {
      width: Math.max(1, Math.round(before.width * reframe.scale)),
      height: Math.max(1, Math.round(before.height * reframe.scale)),
    };
  }
  if (requestedOutputSize && requestedOutputSize.width > 0 && requestedOutputSize.height > 0) {
    return requestedOutputSize;
  }
  return null;
}

/**
 * The scale the runner draws a section's spatial adjusts at on a draft: the draft grid over the size Keep renders that
 * section at, clamped to (0, 1). `pre` passes the working draft and the native photo (layerProgramRunner `workingRatio`);
 * `post` passes the reframed raster and `requestedOutputSize ?? nativeSourceSize`, the runner's
 * `postRatio = min(current / keepSize)`, `postScale = 0 < postRatio < 1 ? postRatio : 1` (layerProgramRunner.ts, the post section's `postRatio`).
 */
export function draftSpatialScale(draft: Pick<Raster, 'width' | 'height'>, keep: ProgramMeasuredVerificationInput['nativeSourceSize'] | null): number {
  if (!keep || keep.width < 1 || keep.height < 1) return 1;
  const ratio = Math.min(draft.width / keep.width, draft.height / keep.height);
  return ratio > 0 && ratio < 1 ? ratio : 1;
}

/**
 * The node type when a spatial adjust left the draft unchanged only because the draft is smaller than the photo:
 * the same node at full-size radii changes the same draft pixels under the same matte, so the edit is real at Keep.
 */
function actsOnlyAtFullSize(
  layer: Layer, draft: Raster, matte: ResolvedMatte, scale: number, minChangedFraction: number,
): AdjustmentNodeValue['type'] | null {
  if (scale >= 1 || layer.kind !== 'adjust' || !SPATIAL_ADJUST_NOUNS[layer.node.type]) return null;
  // Resolved mattes carry alpha either for their ROI or for the whole grid.
  const roi = matte.alpha.length === draft.width * draft.height
    ? { x: 0, y: 0, width: draft.width, height: draft.height } : matte.roi;
  try {
    const full = measureLayerEffectPresent(draft, applyAdjustmentNodeToRaster(draft, roi, matte.alpha, layer.node), matte);
    // Zero draft change needs any full-size change; a small draft change needs a full-size change that is not small.
    const acts = minChangedFraction > 0 ? full.changedFraction >= minChangedFraction : full.changedPixels > 0;
    return acts ? layer.node.type : null;
  } catch {
    // A matte the adjust cannot draw keeps the plain no-op verdict.
    return null;
  }
}

/**
 * Evaluates all deterministic host checks derived from a `LayerProgram` at $0 before any visual model review.
 * Keyed strictly by `deriveProgramChecks(program)` — never by goal text regexes.
 */
export function evaluateProgramMeasuredChecks(
  input: ProgramMeasuredVerificationInput,
): ProgramMeasuredVerificationResult {
  const { program, before, after } = input;
  const checks = deriveProgramChecks(program);
  const doubts: Doubt[] = [];
  const passed = new Set<string>();
  const failed = new Set<string>();
  const matteEntries = input.mattes ?? [];
  const matteByLayer = new Map(matteEntries.map(entry => [entry.layerId, entry]));
  const allLayers = [...program.pre, ...program.post];
  const preLayerIds = new Set(program.pre.map(layer => layer.id));
  const postLayerIds = new Set(program.post.map(layer => layer.id));

  const preAfter: Raster | null = program.reframe !== null ? (input.preReframe ?? null) : after;
  const preSameGrid = preAfter !== null && before.width === preAfter.width && before.height === preAfter.height;
  const preLayers: readonly Layer[] = program.reframe !== null ? program.pre : allLayers;
  const preMattes = program.reframe !== null
    ? matteEntries.filter(entry => preLayerIds.has(entry.layerId))
    : matteEntries;

  const postBefore: Raster | null = program.reframe !== null ? (input.postReframe ?? null) : null;
  const postSameGrid = postBefore !== null && postBefore.width === after.width && postBefore.height === after.height;
  const postMattes = input.postMattes ?? matteEntries.filter(entry => postLayerIds.has(entry.layerId));
  const postMatteByLayer = new Map(postMattes.map(entry => [entry.layerId, entry]));
  let unchangedOutput: boolean | undefined;
  const isUnchangedOutput = () => {
    // A geometry operation can still change the native canvas when the working pixels happen to match.
    unchangedOutput ??= program.reframe === null && preSameGrid && before.data.length === after.data.length
      && before.data.every((value, index) => value === after.data[index]);
    return unchangedOutput;
  };

  const markPass = (checkId: string) => {
    if (!failed.has(checkId)) passed.add(checkId);
  };
  const markFail = (checkId: string, doubt: Doubt) => {
    passed.delete(checkId);
    failed.add(checkId);
    doubts.push(Object.freeze(doubt));
  };

  // 1. Outside-matte equality (source grid for `pre`/unreframed + output grid for reframed `post`), enforcing `userPermissionMask`.
  let outsideMatte: OutsideMatteMeasurement | null = null;
  if (preSameGrid && (preMattes.length > 0 || input.userPermissionMask != null)) {
    outsideMatte = measureOutsideMatteViolation(
      before,
      preAfter!,
      preMattes.map(entry => entry.matte),
      0,
      input.userPermissionMask,
    );
    for (const check of checks) {
      if (check.kind !== 'outside-matte-exact') continue;
      if (program.reframe !== null && !preLayerIds.has(check.layerId)) continue;
      if (outsideMatte.violatedPixels > 0) {
        markFail(check.id, {
          layerId: check.layerId,
          primitive: 'protected-detail',
          about: 'where',
          box: outsideMatte.box ? pixelRectToNormRect(outsideMatte.box, preAfter!.width, preAfter!.height) : null,
          from: 'measured',
          gating: true,
          note: `Measured ${outsideMatte.violatedPixels} changed pixel(s) outside the layer matte (max delta ${outsideMatte.maxDelta}/255).`,
        });
      } else {
        markPass(check.id);
      }
    }
  }
  if (postSameGrid && (postMattes.length > 0 || input.postUserPermissionMask != null)) {
    const postOutside = measureOutsideMatteViolation(postBefore!, after, postMattes.map(entry => entry.matte), 0, input.postUserPermissionMask);
    if (outsideMatte === null || postOutside.violatedPixels > outsideMatte.violatedPixels) {
      outsideMatte = postOutside;
    }
    for (const check of checks) {
      if (check.kind !== 'outside-matte-exact' || !postLayerIds.has(check.layerId)) continue;
      if (postOutside.violatedPixels > 0) {
        markFail(check.id, {
          layerId: check.layerId,
          primitive: 'protected-detail',
          about: 'where',
          box: postOutside.box ? pixelRectToNormRect(postOutside.box, after.width, after.height) : null,
          from: 'measured',
          gating: true,
          note: `Measured ${postOutside.violatedPixels} changed pixel(s) outside the post-reframe layer matte (max delta ${postOutside.maxDelta}/255).`,
        });
      } else {
        markPass(check.id);
      }
    }
  }

  // 2. Check protected people independently on each side of the geometry transform.
  let personProtection: OutsideMatteMeasurement | null = null;
  const checkPersonProtection = (
    stageBefore: Raster,
    stageAfter: Raster,
    mask: Uint8Array,
    entries: readonly ProgramMeasuredLayerInput[],
    ids: ReadonlySet<string>,
  ) => {
    const allowedPersonMattes = entries.filter(entry => entry.targetsPerson).map(entry => entry.matte);
    const result = measurePersonProtectionViolation(stageBefore, stageAfter, mask, allowedPersonMattes);
    if (personProtection === null || result.violatedPixels > personProtection.violatedPixels) personProtection = result;
    for (const check of checks) {
      if (check.kind !== 'person-protected' || !ids.has(check.layerId)) continue;
      if (result.violatedPixels > 0) {
        markFail(check.id, {
          layerId: check.layerId,
          primitive: 'protected-detail',
          about: 'where',
          box: result.box ? pixelRectToNormRect(result.box, stageAfter.width, stageAfter.height) : null,
          from: 'measured',
          gating: true,
          note: `Measured ${result.violatedPixels} changed pixel(s) inside the protected person mask (max delta ${result.maxDelta}/255).`,
        });
      } else {
        markPass(check.id);
      }
    }
  };
  if (preSameGrid && input.personMask) {
    checkPersonProtection(before, preAfter!, input.personMask, preMattes,
      program.reframe ? preLayerIds : new Set(allLayers.map(layer => layer.id)));
  }
  if (postSameGrid && input.postPersonMask) {
    checkPersonProtection(postBefore!, after, input.postPersonMask, postMattes, postLayerIds);
  }

  // 3. Per-layer effect-present check (catches zero-change no-ops and skipped-target mattes on both `pre` and `post`).
  const layerEffects: Record<string, LayerEffectMeasurement> = {};
  const checkLayerEffects = (
    stageBefore: Raster,
    stageAfter: Raster,
    layers: readonly Layer[],
    lookup: ReadonlyMap<string, ProgramMeasuredLayerInput>,
    draftScale: number,
    fromPreReframe = false,
  ) => {
    const transform = fromPreReframe ? input.reframeTransform : null;
    for (const layer of layers) {
      const checkId = `${layer.id}:effect-present`;
      const entry = lookup.get(layer.id);
      if (entry) {
        const effect = measureLayerEffectPresent(stageBefore, stageAfter, entry.matte);
        layerEffects[layer.id] = effect;
        // An empty target has no operation to Keep. Use effect repair, not automatic area expansion.
        if (effect.mattePixels === 0 && isUnchangedOutput()) {
          markFail(checkId, {
            layerId: layer.id, primitive: 'edit-effect', about: 'what', box: null,
            from: 'measured', gating: true, note: COPY.emptyEditArea,
          });
          continue;
        }
        const unedited = entry.targetCoverage?.filter(target => target.changedPixels === 0);
        if (unedited?.length && (effect.changedPixels > 0 || !isUnchangedOutput())) {
          let visibleMiss = false;
          for (const target of unedited) {
            const visible = transform ? projectFramePixelRect(target.box, transform, stageAfter, after) : target.box;
            if (!visible) continue;
            visibleMiss = true;
            markFail(checkId, {
              layerId: layer.id,
              groundedMarkTargetId: target.id,
              primitive: 'edit-effect',
              about: 'what',
              box: fromPreReframe && !transform ? null : pixelRectToNormRect(visible, after.width, after.height),
              from: 'measured',
              gating: false,
              note: COPY.groundedMarkUnedited,
            });
          }
          if (visibleMiss) continue;
        }
        // Compression and glare repair write only where they measured their defect, so a small change is the whole
        // effect and no change means the photo measured clean: say so instead of failing the draft as a skipped target.
        const measuredOnly = layer.kind === 'patch' && 'op' in layer.source
          && (layer.source.op === 'repair-compression' || layer.source.op === 'repair-glare') ? layer.source.op : null;
        if (measuredOnly && effect.mattePixels > 0) {
          if (effect.changedPixels > 0) {
            markPass(checkId);
          } else {
            markFail(checkId, {
              layerId: layer.id, primitive: 'edit-effect', about: 'what', box: null, from: 'measured', gating: false,
              actionable: false, note: measuredOnly === 'repair-glare' ? GLARE_CLEAN_NOTE : COMPRESSION_CLEAN_NOTE,
            });
          }
          continue;
        }
        // A coarse matte cannot tell whether a small edit missed its target. A skipped layer
        // can still accompany a useful change elsewhere in the draft.
        const skipped = entry.matte.reliable
          ? (effect.changedPixels === 0 || effect.changedFraction < EFFECT_MIN_CHANGED_FRACTION)
          : effect.changedPixels === 0;
        // A skipped-looking spatial adjust on a smaller draft is not a skipped edit when full-size radii would act:
        // zero change needs any full-size change, a small change on a reliable matte a full-size change above the bar.
        const fineAdjust = effect.mattePixels > 0 && skipped
          ? actsOnlyAtFullSize(layer, stageBefore, entry.matte, draftScale,
            effect.changedPixels === 0 ? 0 : EFFECT_MIN_CHANGED_FRACTION) : null;
        if (fineAdjust) {
          markFail(checkId, {
            layerId: layer.id, primitive: 'edit-effect', about: 'what', box: null, from: 'measured', gating: false,
            actionable: false, note: fineSpatialAdjustNote(fineAdjust),
          });
          continue;
        }
        if (effect.mattePixels > 0 && skipped) {
          markFail(checkId, {
            layerId: layer.id,
            primitive: 'edit-effect',
            about: 'what',
            box: pixelRectToNormRect(effect.unchangedBox ?? entry.matte.roi, stageAfter.width, stageAfter.height),
            from: 'measured',
            gating: effect.changedPixels === 0 && isUnchangedOutput(),
            note: effect.changedPixels === 0
              ? 'Layer matte is byte-identical to the source with zero changed pixels.'
              : `Layer matte changed across only ${(effect.changedFraction * 100).toFixed(2)}% of its area (target appears skipped).`,
          });
        } else if (effect.mattePixels > 0) {
          markPass(checkId);
        }
      }
    }
    // If no mattes were provided but there is at least one layer on a same-grid stage, detect a whole-frame byte-identical no-op.
    if (lookup.size === 0 && layers.length > 0 && stageBefore.data.length === stageAfter.data.length) {
      let identical = true;
      for (let i = 0; i < stageBefore.data.length; i += 1) {
        if (stageBefore.data[i] !== stageAfter.data[i]) { identical = false; break; }
      }
      if (identical) {
        const first = layers[0]!;
        markFail(`${first.id}:effect-present`, {
          layerId: first.id,
          primitive: 'edit-effect',
          about: 'what',
          box: null,
          from: 'measured',
          gating: isUnchangedOutput(),
          note: 'Measured output is byte-identical to the source with zero changed pixels.',
        });
      }
    }
  };
  if (preSameGrid && preLayers.length > 0) {
    // The runner draws spatial adjusts at this scale on a draft smaller than the photo (layerProgramRunner `workingRatio`).
    checkLayerEffects(before, preAfter!, preLayers, matteByLayer, draftSpatialScale(before, input.nativeSourceSize),
      program.reframe !== null);
  }
  if (program.reframe !== null && postSameGrid && program.post.length > 0) {
    // Post layers run on the reframed raster, scaled by its grid over the size Keep renders it at.
    checkLayerEffects(postBefore!, after, program.post, postMatteByLayer,
      draftSpatialScale(postBefore!, input.requestedOutputSize ?? input.nativeSourceSize));
  }

  // 4. Reframe deterministic checks: exact output size, margins/padding, and residual vertical tilt.
  let outputSizeMatch: boolean | null = null;
  let margins: FrameMarginsMeasurement | null = null;
  let tiltDegrees: number | null = null;

  if (program.reframe) {
    const reframe = program.reframe;
    const expansion = reframe.kind === 'frame' ? reframe.expand : undefined;
    const perspective = reframe.kind === 'perspective';
    const nativeSource = input.nativeSourceSize ?? before;
    const expected = expansion ? {
      width: nativeSource.width + expansion.left + expansion.right,
      height: nativeSource.height + expansion.top + expansion.bottom,
    } : reframe.kind === 'upscale' ? expectedUpscaleSize(nativeSource, reframe, input.requestedOutputSize)
      : reframe.kind === 'crop' ? expectedCropSize(nativeSource, reframe, input.cropMarks)
        : perspective ? (reframe.width > 0 ? reframe : input.requestedOutputSize) : layerPhotoReframeSize(reframe, nativeSource);
    const actualWidth = input.requestedOutputSize?.width ?? after.width;
    const actualHeight = input.requestedOutputSize?.height ?? after.height;
    const sizeCheckId = `${REFRAME_LAYER_ID}:output-size`;

    if (expected) {
      const expectedPreview = expansion ? planGeneralImageExpansion(before, nativeSource, expansion)?.output
        : perspective ? generalImagePerspectivePreviewSize(before, expected)
          : input.requestedOutputSize ? generalImageFramePreviewSize(expected) : expected;
      const workingGrid = !expansion && reframe.kind !== 'upscale' && reframe.kind !== 'crop' && !perspective
        && layerPhotoReframeUsesWorkingGrid(reframe, before);
      const previewMatches = (expectedPreview && sameFrameSize(after, expectedPreview))
        || sameFrameSize(after, expected) || (workingGrid && sameFrameSize(after, before));
      const matchesRequestedSize = actualWidth === expected.width && actualHeight === expected.height && previewMatches;
      const isEnlargement = reframe.kind !== 'upscale' || isProportionalEnlargement(nativeSource, expected);
      outputSizeMatch = matchesRequestedSize && isEnlargement;
      if (!outputSizeMatch) {
        const reportedW = actualWidth === expected.width && actualHeight === expected.height ? after.width : actualWidth;
        const reportedH = actualWidth === expected.width && actualHeight === expected.height ? after.height : actualHeight;
        markFail(sizeCheckId, {
          layerId: REFRAME_LAYER_ID,
          primitive: 'composition',
          about: 'what',
          box: null,
          from: 'measured',
          gating: false,
          note: matchesRequestedSize
            ? 'The output does not proportionally enlarge the source photo.'
            : `Measured output size is ${reportedW} × ${reportedH} px instead of the requested ${expected.width} × ${expected.height} px.`,
        });
      } else {
        markPass(sizeCheckId);
      }
    }

    if (reframe.kind === 'frame' && !reframe.expand) {
      const framed = postBefore ?? after;
      const marginCheckId = `${REFRAME_LAYER_ID}:margins`;
      let marginFailed = false;
      if (reframe.padding !== 'auto') {
        const border = measureBorderPaddingCheck(framed, reframe.padding);
        if (border.defectFraction > BORDER_DEFECT_FAIL_FRACTION) {
          marginFailed = true;
          markFail(marginCheckId, {
            layerId: REFRAME_LAYER_ID,
            primitive: 'composition',
            about: 'what',
            box: border.box ? pixelRectToNormRect(border.box, framed.width, framed.height) : null,
            from: 'measured',
            gating: false,
            note: `Measured ${(border.defectFraction * 100).toFixed(1)}% non-matching pixels along the outer border against the requested frame padding.`,
          });
        }
      }
      margins = measureFrameMarginsCheck(framed, reframe, input.subjectBoxAfter, input.requestedOutputSize, input.requireCenteredFrame);
      if (margins.subjectBox && !margins.ok) {
        marginFailed = true;
        markFail(marginCheckId, {
          layerId: REFRAME_LAYER_ID,
          primitive: 'composition',
          about: 'where',
          box: margins.subjectBox ? pixelRectToNormRect(margins.subjectBox, framed.width, framed.height) : null,
          from: 'measured',
          gating: false,
          note: margins.note,
        });
      }
      if (!marginFailed && margins.ok) markPass(marginCheckId);
    } else if (reframe.kind === 'straighten') {
      const tiltCheckId = `${REFRAME_LAYER_ID}:tilt`;
      tiltDegrees = measureGeneralImageVerticalTiltDegrees(after.data, after.width, after.height);
      if (tiltDegrees !== null && Math.abs(tiltDegrees) >= STRAIGHTEN_RESIDUAL_FAIL_DEGREES) {
        markFail(tiltCheckId, {
          layerId: REFRAME_LAYER_ID,
          primitive: 'composition',
          about: 'what',
          box: null,
          from: 'measured',
          gating: false,
          note: `Measured residual vertical tilt is ${tiltDegrees.toFixed(2)}° (exceeds ${STRAIGHTEN_RESIDUAL_FAIL_DEGREES}° limit).`,
        });
      } else if (tiltDegrees !== null) {
        markPass(tiltCheckId);
      }
    }
  }

  // 5. Typed solid/transparent background-fill patch layers check outer border padding when applicable.
  for (const layer of allLayers) {
    if (layer.kind !== 'patch') continue;
    const fillTarget: Rgb | 'transparent' | null = 'fill' in layer.source && layer.source.fill !== 'match-ring' && !isStructuralRemovalFill(layer.source.fill)
      ? layer.source.fill
      : null;
    if (!fillTarget) continue;
    const isPostReframe = program.reframe !== null && postLayerIds.has(layer.id);
    const stageAfter = isPostReframe ? after : preAfter;
    const entry = (isPostReframe ? postMatteByLayer : matteByLayer).get(layer.id);
    if (!entry || !stageAfter) continue;
    // Only check full-border padding when the matte spans the frame perimeter.
    const touchesEdges = entry.matte.roi.x === 0
      && entry.matte.roi.y === 0
      && entry.matte.roi.width === stageAfter.width
      && entry.matte.roi.height === stageAfter.height;
    if (!touchesEdges) continue;
    const border = measureBorderPaddingCheck(stageAfter, fillTarget, entry.matte);
    if (border.defectFraction > BORDER_DEFECT_FAIL_FRACTION) {
      markFail(`${layer.id}:effect-present`, {
        layerId: layer.id,
        primitive: 'edit-effect',
        about: 'what',
        box: border.box ? pixelRectToNormRect(border.box, stageAfter.width, stageAfter.height) : null,
        from: 'measured',
        gating: false,
        note: `Measured ${(border.defectFraction * 100).toFixed(1)}% non-matching border pixels against the layer fill target.`,
      });
    }
  }

  const productFacts = input.resolveProductReview && failed.size === 0 ? allLayers.flatMap(layer => {
    const post = program.reframe !== null && postLayerIds.has(layer.id);
    const stageBefore = post ? input.postReframe : before;
    const stageAfter = post ? after : preAfter;
    const matte = (post ? postMatteByLayer : matteByLayer).get(layer.id)?.matte;
    if (!stageBefore || !stageAfter || !matte) return [];
    const region = input.resolveProductReview?.(layer, stageBefore, matte, post);
    return region ? measureProductReview(stageBefore, stageAfter, layer.id, region) : [];
  }) : [];

  // A newer backdrop target replaces the old intent. Other layers leave that target in effect.
  const backgroundEdit = latestBackgroundReviewEdit(allLayers);
  const backgroundIsPost = program.reframe !== null && backgroundEdit !== null && postLayerIds.has(backgroundEdit.layer.id);
  const backgroundBefore = backgroundIsPost ? postBefore : before;
  const backgroundAfter = backgroundIsPost ? after : preAfter;
  const backgroundNeedsProjection = program.reframe !== null && !backgroundIsPost;
  const backgroundPermission = input.userPermissionMask ?? input.postUserPermissionMask;
  const backgroundChecks: BackgroundReviewKind[] = [];
  const failedBackgroundChecks: Check[] = [];
  if (backgroundEdit && !backgroundEdit.layer.protect && backgroundBefore && backgroundAfter && !backgroundPermission
    && sameFrameSize(backgroundBefore, backgroundAfter)) {
    const { layer, target } = backgroundEdit;
    if (target === 'transparent') backgroundChecks.push('background-alpha', 'background-flat-fill');
    else backgroundChecks.push('background-residue');
    for (const { kind, box } of measureBackgroundReview(backgroundBefore, backgroundAfter, target)) {
      const visibleBox = backgroundNeedsProjection && input.reframeTransform
        ? projectFramePixelRect(box, input.reframeTransform, backgroundAfter, after) : box;
      if (!visibleBox) continue;
      const id = `${layer.id}:${kind}`;
      const primitive = kind === 'background-alpha' ? 'seam' : 'surface';
      const description = BACKGROUND_REVIEW_NOTES[kind];
      failedBackgroundChecks.push(Object.freeze({ id, layerId: layer.id, primitive, kind, deterministic: true, description }));
      markFail(id, {
        layerId: layer.id, primitive, about: 'where',
        box: backgroundNeedsProjection && !input.reframeTransform ? null : pixelRectToNormRect(visibleBox, after.width, after.height),
        from: 'measured', gating: false, note: description,
      });
    }
  }

  const decidedSet = new Set([...passed, ...failed]);
  const openChecks = checks.filter(check => !decidedSet.has(check.id));

  return Object.freeze({
    fastFailed: doubts.some(doubt => doubt.gating),
    productFacts: Object.freeze(productFacts),
    // These checks report positive findings only. Uncertain pixels add no replay obligations or model questions.
    checks: failedBackgroundChecks.length ? Object.freeze([...checks, ...failedBackgroundChecks]) : checks,
    doubts: Object.freeze(doubts),
    decidedCheckIds: Object.freeze([...decidedSet]),
    passedCheckIds: Object.freeze([...passed]),
    failedCheckIds: Object.freeze([...failed]),
    openChecks: Object.freeze(openChecks),
    measurements: Object.freeze({
      tiltDegrees,
      outsideMatte,
      personProtection,
      outputSizeMatch,
      margins,
      layerEffects: Object.freeze(layerEffects),
      backgroundChecks: Object.freeze(backgroundChecks),
    }),
  });
}

// ── 4. Candidate scoring ─────────────────────────────────────────────

export type CandidateCompetitionKind = 'recolor' | 'removal' | 'composite' | 'cutout';

const MEASURED_REMOVAL_EXCESS_NOTICE = 0.35;

function oneSidedGradient(center: number, left: number, right: number, up: number, down: number): number {
  return Math.hypot(Math.max(Math.abs(center - left), Math.abs(right - center)),
    Math.max(Math.abs(center - up), Math.abs(down - center)));
}

export interface SeamDiscontinuityMeasurement {
  readonly boundaryPairs: number;
  readonly meanAddedStep: number;
  readonly p95AddedStep: number;
  readonly maxAddedStep: number;
  readonly boundaryExcess?: Readonly<{ pairs: number; mean: number }>;
}

export interface SpeckleEnergyMeasurement {
  readonly interiorPixels: number;
  readonly meanAddedSpeckle: number;
  readonly p95AddedSpeckle: number;
  readonly speckleFraction: number;
  readonly meanSpeckleExcess?: number;
}

export interface RingContrastMatchMeasurement {
  readonly ringPixels: number;
  readonly colorOffset: number;
  readonly gradientRatioError: number;
  readonly chromaResidual: number;
  readonly unchangedRingExcess?: number;
  readonly residualInkChroma?: Readonly<{ sourcePixels: number; residualPixels: number }>;
}

export interface RecolorFidelityMeasurement {
  readonly changedPixels: number;
  readonly medianTargetDeltaE: number;
  readonly targetChromaError: number;
  readonly rimHaloFraction: number;
  readonly coverageFraction: number;
}

export interface CompositeGroundingMeasurement {
  readonly seamStep: number;
  readonly speckle: number;
  readonly darkenedFraction: number;
  readonly excessShiftFraction: number;
  readonly contactGradientScore: number;
}

export interface CandidateMeasuredScore {
  readonly passedHardChecks: boolean;
  readonly compositeScore: number;
  readonly hardFailureReason: string | null;
  readonly outsideMatte: OutsideMatteMeasurement;
  readonly personProtection: OutsideMatteMeasurement | null;
  readonly effect: LayerEffectMeasurement;
  readonly seam: SeamDiscontinuityMeasurement;
  readonly speckle: SpeckleEnergyMeasurement;
  readonly ringMatch: RingContrastMatchMeasurement | null;
  readonly recolor: RecolorFidelityMeasurement | null;
  readonly composite: CompositeGroundingMeasurement | null;
  readonly targetCoverage?: readonly GroundedMarkCoverage[];
  readonly summary: string;
}

export interface ScoreLayerCandidateInput {
  readonly kind: CandidateCompetitionKind;
  readonly before: Raster;
  readonly after: Raster;
  readonly matte: ResolvedMatte;
  /** Optional clean-surround matte for seam/speckle/ring quality metrics; hard safety checks still use `matte`. */
  readonly qualityMatte?: ResolvedMatte;
  readonly groundedMarkTargets?: readonly GroundedMarkTarget[];
  readonly writeLimit?: Uint8Array;
  readonly targetRgb?: Rgb | null;
  readonly targetLab?: CieLab;
  readonly personMask?: Uint8Array | null;
  readonly targetsPerson?: boolean;
  readonly userPermissionMask?: Readonly<{ alpha: Uint8Array; size: Readonly<{ width: number; height: number }> }> | null;
}

export function resolveGroundedMarkTargets(where: MatteExpr, atlas: PartAtlas): readonly GroundedMarkTarget[] {
  const getTargets = atlas.getGroundedMarkTargets;
  if (!getTargets) return [];
  const resolve = (expr: MatteExpr, includeSingle: boolean): readonly GroundedMarkTarget[] => {
    if ('part' in expr || 'pick' in expr) return getTargets(expr, includeSingle);
    if ('minus' in expr) return resolve(expr.minus[0], includeSingle);
    if ('union' in expr) {
      const operands = expr.union.map(child => resolve(child, true));
      return operands.every(group => group.length) ? operands.flat() : [];
    }
    if ('intersect' in expr) {
      const groups = expr.intersect.map(child => resolve(child, false)).filter(group => group.length > 1);
      return groups.length === 1 ? groups[0]! : [];
    }
    return [];
  };
  const targets = resolve(where, false);
  return new Set(targets.map(target => target.id)).size === targets.length ? targets : [];
}

export interface GroundedMarkCoverage {
  readonly id: GroundedMarkTarget['id'];
  readonly admittedPixels: number;
  readonly changedPixels: number;
  readonly box: PixelRect;
}

export function measureGroundedMarkCoverage(
  targets: readonly GroundedMarkTarget[],
  matte: ResolvedMatte,
  before: Raster,
  after: Raster,
  writeLimit?: Uint8Array,
): readonly GroundedMarkCoverage[] | undefined {
  const { roi } = matte;
  if (targets.length < 2 || !matte.reliable || before.width !== after.width || before.height !== after.height
    || (writeLimit && writeLimit.length !== roi.width * roi.height)) return undefined;
  const size = before;
  const claimed = new Uint8Array(roi.width * roi.height);
  const coverage: GroundedMarkCoverage[] = [];
  for (const target of targets) {
    const bounds = target.roi;
    if (target.alpha.length !== bounds.width * bounds.height) return undefined;
    let admittedPixels = 0;
    let changedPixels = 0;
    let left = size.width;
    let top = size.height;
    let right = 0;
    let bottom = 0;
    for (let y = Math.max(0, roi.y, bounds.y); y < Math.min(size.height, roi.y + roi.height, bounds.y + bounds.height); y++) {
      for (let x = Math.max(0, roi.x, bounds.x); x < Math.min(size.width, roi.x + roi.width, bounds.x + bounds.width); x++) {
        const i = (y - roi.y) * roi.width + x - roi.x;
        if (target.alpha[(y - bounds.y) * bounds.width + x - bounds.x]! < 128
          || sampleResolvedMatteBuffer(matte.alpha, roi, x, y, size.width, size.height) < 128
          || (writeLimit && writeLimit[i]! < 128)) continue;
        // Shared evidence cannot establish that either of two detector targets changed independently.
        if (claimed[i]) return undefined;
        claimed[i] = 1;
        admittedPixels++;
        const o = (y * size.width + x) * 4;
        if (before.data[o] !== after.data[o] || before.data[o + 1] !== after.data[o + 1]
          || before.data[o + 2] !== after.data[o + 2]) changedPixels++;
        left = Math.min(left, x);
        top = Math.min(top, y);
        right = Math.max(right, x + 1);
        bottom = Math.max(bottom, y + 1);
      }
    }
    if (admittedPixels > 0) {
      coverage.push({ id: target.id, admittedPixels, changedPixels, box: { x: left, y: top, width: right - left, height: bottom - top } });
    }
  }
  return coverage.length > 1 ? coverage : undefined;
}

function srgbByteToLinear(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function rgb8ToLabFast(r: number, g: number, b: number): readonly [number, number, number] {
  const lr = srgbByteToLinear(r);
  const lg = srgbByteToLinear(g);
  const lb = srgbByteToLinear(b);
  const x = (0.4124564 * lr + 0.3575761 * lg + 0.1804375 * lb) / 0.95047;
  const y = 0.2126729 * lr + 0.7151522 * lg + 0.0721750 * lb;
  const z = (0.0193339 * lr + 0.1191920 * lg + 0.9503041 * lb) / 1.08883;
  const fx = x > 0.008856451679 ? Math.cbrt(x) : (7.787037 * x + 16 / 116);
  const fy = y > 0.008856451679 ? Math.cbrt(y) : (7.787037 * y + 16 / 116);
  const fz = z > 0.008856451679 ? Math.cbrt(z) : (7.787037 * z + 16 / 116);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

function histogramPercentile(hist: Uint32Array, total: number, fraction: number): number {
  if (total <= 0) return 0;
  const target = Math.max(1, Math.ceil(total * fraction));
  let seen = 0;
  for (let i = 0; i < hist.length; i += 1) {
    seen += hist[i]!;
    if (seen >= target) return i;
  }
  return hist.length - 1;
}

/**
 * Measures added step discontinuity strictly across matte-boundary transitions (`alpha >= 128` next to `alpha < 128`).
 * Compares `after` boundary gradients against `before` so natural object silhouettes are not penalized while harsh
 * composite seams, blocky fills, and jagged cutoffs produce high scores.
 */
export function measureSeamDiscontinuity(
  before: Raster,
  after: Raster,
  matte: ResolvedMatte,
  sigmaFlat: number | null = null,
): SeamDiscontinuityMeasurement {
  if (before.width !== after.width || before.height !== after.height) {
    return Object.freeze({ boundaryPairs: 0, meanAddedStep: 0, p95AddedStep: 0, maxAddedStep: 0 });
  }
  const { width, height } = before;
  const x0 = Math.max(0, matte.roi.x);
  const y0 = Math.max(0, matte.roi.y);
  const x1 = Math.min(width, matte.roi.x + matte.roi.width);
  const y1 = Math.min(height, matte.roi.y + matte.roi.height);
  const hist = new Uint32Array(256);
  let pairs = 0;
  let sum = 0;
  let maxStep = 0;
  let witnessedPairs = 0;
  let boundaryExcess = 0;
  const alphaAt = (x: number, y: number) => sampleResolvedMatteBuffer(matte.alpha, matte.roi, x, y, width, height);

  const evalPair = (xA: number, yA: number, xB: number, yB: number) => {
    const oA = (yA * width + xA) * 4;
    const oB = (yB * width + xB) * 4;
    const dBefore = (
      Math.abs(before.data[oA]! - before.data[oB]!)
      + Math.abs(before.data[oA + 1]! - before.data[oB + 1]!)
      + Math.abs(before.data[oA + 2]! - before.data[oB + 2]!)
    ) / 3;
    const dAfter = (
      Math.abs(after.data[oA]! - after.data[oB]!)
      + Math.abs(after.data[oA + 1]! - after.data[oB + 1]!)
      + Math.abs(after.data[oA + 2]! - after.data[oB + 2]!)
    ) / 3;
    const added = dAfter > dBefore ? dAfter - dBefore : 0;
    pairs += 1;
    sum += added;
    if (added > maxStep) maxStep = added;
    hist[Math.min(255, Math.round(added))]! += 1;

    if (sigmaFlat === null || alphaAt(xB, yB) !== 0) return;
    const xC = 2 * xB - xA, yC = 2 * yB - yA;
    if (xC < 0 || xC >= width || yC < 0 || yC >= height || alphaAt(xC, yC) !== 0) return;
    const oC = (yC * width + xC) * 4;
    const b = before.data, a = after.data;
    if (b[oA + 3] !== 255 || b[oB + 3] !== 255 || b[oC + 3] !== 255
      || a[oA + 3] !== 255 || a[oB + 3] !== 255 || a[oC + 3] !== 255) return;
    const original = encodedLuma(b, oA);
    const exterior = encodedLuma(b, oB);
    const outerStep = exterior - encodedLuma(b, oC);
    const revised = encodedLuma(a, oA);
    const step = revised - encodedLuma(a, oB);
    // On a smooth surround, continue its slope across the boundary. Limit attribution to the
    // edit delta so an existing edge at the matte boundary cannot be reported as a new seam.
    const drift = Math.abs(revised - original);
    const gradient = Math.max(dBefore, Math.abs(outerStep));
    const residual = gradient < 4 ? Math.min(drift, Math.abs(step - outerStep)) : added;
    boundaryExcess += Math.max(0, residual - photoGradientTolerance(sigmaFlat, gradient));
    witnessedPairs += 1;
  };

  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const a = sampleResolvedMatteBuffer(matte.alpha, matte.roi, x, y, width, height) >= 128;
      if (!a) continue;
      if (x > 0 && sampleResolvedMatteBuffer(matte.alpha, matte.roi, x - 1, y, width, height) < 128) evalPair(x, y, x - 1, y);
      if (x + 1 < width && sampleResolvedMatteBuffer(matte.alpha, matte.roi, x + 1, y, width, height) < 128) evalPair(x, y, x + 1, y);
      if (y > 0 && sampleResolvedMatteBuffer(matte.alpha, matte.roi, x, y - 1, width, height) < 128) evalPair(x, y, x, y - 1);
      if (y + 1 < height && sampleResolvedMatteBuffer(matte.alpha, matte.roi, x, y + 1, width, height) < 128) evalPair(x, y, x, y + 1);
    }
  }

  return Object.freeze({
    boundaryPairs: pairs,
    meanAddedStep: pairs > 0 ? sum / pairs : 0,
    p95AddedStep: histogramPercentile(hist, pairs, 0.95),
    maxAddedStep: maxStep,
    ...(witnessedPairs >= 8 ? { boundaryExcess: { pairs: witnessedPairs, mean: boundaryExcess / witnessedPairs } } : {}),
  });
}

/**
 * Measures added isolated impulse/speckle energy inside `alpha >= 128` relative to `before`.
 * Uses the 4-neighbour `[min4, max4]` overshoot so smooth gradients, crisp edges, and periodic louver stripes
 * score near zero while bevel speckles, unmix salt-and-pepper noise, and grain explosions score high.
 */
export function measureAddedSpeckleEnergy(
  before: Raster,
  after: Raster,
  matte: ResolvedMatte,
  sigmaFlat: number | null = null,
): SpeckleEnergyMeasurement {
  if (before.width !== after.width || before.height !== after.height) {
    return Object.freeze({ interiorPixels: 0, meanAddedSpeckle: 0, p95AddedSpeckle: 0, speckleFraction: 0 });
  }
  const { width, height } = before;
  const x0 = Math.max(1, matte.roi.x);
  const y0 = Math.max(1, matte.roi.y);
  const x1 = Math.min(width - 1, matte.roi.x + matte.roi.width);
  const y1 = Math.min(height - 1, matte.roi.y + matte.roi.height);
  const hist = new Uint32Array(256);
  let count = 0;
  let sum = 0;
  let excess = 0;
  let spikes = 0;

  const lumaAt = (data: Uint8Array, idx: number) => {
    const o = idx * 4;
    return 0.2126 * data[o]! + 0.7152 * data[o + 1]! + 0.0722 * data[o + 2]!;
  };

  for (let y = y0; y < y1; y += 1) {
    const row = y * width;
    for (let x = x0; x < x1; x += 1) {
      if (sampleResolvedMatteBuffer(matte.alpha, matte.roi, x, y, width, height) < 128) continue;
      if (
        sampleResolvedMatteBuffer(matte.alpha, matte.roi, x - 1, y, width, height) < 128
        || sampleResolvedMatteBuffer(matte.alpha, matte.roi, x + 1, y, width, height) < 128
        || sampleResolvedMatteBuffer(matte.alpha, matte.roi, x, y - 1, width, height) < 128
        || sampleResolvedMatteBuffer(matte.alpha, matte.roi, x, y + 1, width, height) < 128
      ) {
        continue;
      }
      const c = row + x;
      const b0 = lumaAt(before.data, c);
      const bL = lumaAt(before.data, c - 1);
      const bR = lumaAt(before.data, c + 1);
      const bU = lumaAt(before.data, c - width);
      const bD = lumaAt(before.data, c + width);
      const bMin = Math.min(bL, bR, bU, bD);
      const bMax = Math.max(bL, bR, bU, bD);
      const bSpike = b0 > bMax ? b0 - bMax : b0 < bMin ? bMin - b0 : 0;

      const a0 = lumaAt(after.data, c);
      const aL = lumaAt(after.data, c - 1);
      const aR = lumaAt(after.data, c + 1);
      const aU = lumaAt(after.data, c - width);
      const aD = lumaAt(after.data, c + width);
      const aMin = Math.min(aL, aR, aU, aD);
      const aMax = Math.max(aL, aR, aU, aD);
      const aSpike = a0 > aMax ? a0 - aMax : a0 < aMin ? aMin - a0 : 0;

      const added = aSpike > bSpike ? aSpike - bSpike : 0;
      if (sigmaFlat !== null && added > 0) {
        const gradient = oneSidedGradient(b0, bL, bR, bU, bD);
        excess += Math.max(0, added - photoGradientTolerance(sigmaFlat, gradient));
      }
      count += 1;
      sum += added;
      if (added > 8) spikes += 1;
      hist[Math.min(255, Math.round(added))]! += 1;
    }
  }

  return Object.freeze({
    interiorPixels: count,
    meanAddedSpeckle: count > 0 ? sum / count : 0,
    p95AddedSpeckle: histogramPercentile(hist, count, 0.95),
    speckleFraction: count > 0 ? spikes / count : 0,
    ...(sigmaFlat !== null && count > 0 && sum > 0 ? { meanSpeckleExcess: excess / count } : {}),
  });
}

/**
 * Compares the filled interior of a removal layer against its unmasked surround ring:
 * colour consistency, texture gradient-energy match (penalizes flat smears on textured/periodic surfaces),
 * and lingering chroma excess (penalizes coloured text/sticker ghosts on neutral surfaces).
 */
export function measureRingContrastMatch(
  before: Raster,
  after: Raster,
  matte: ResolvedMatte,
  sigmaFlat: number | null = null,
  groundedMarkTargets: readonly GroundedMarkTarget[] = [],
): RingContrastMatchMeasurement {
  if (before.width !== after.width || before.height !== after.height) {
    return Object.freeze({ ringPixels: 0, colorOffset: 0, gradientRatioError: 0, chromaResidual: 0 });
  }
  const { width, height } = before;
  const x0 = Math.max(1, matte.roi.x);
  const y0 = Math.max(1, matte.roi.y);
  const x1 = Math.min(width - 1, matte.roi.x + matte.roi.width);
  const y1 = Math.min(height - 1, matte.roi.y + matte.roi.height);

  let ringCount = 0;
  let ringR = 0, ringG = 0, ringB = 0, ringGrad = 0, ringChroma = 0;
  let inCount = 0;
  let inR = 0, inG = 0, inB = 0, inGrad = 0, inChroma = 0;
  let ringExcess = 0, opaqueRingCount = 0;

  const gradAt = (data: Uint8Array, x: number, y: number) => {
    const oL = (y * width + (x - 1)) * 4;
    const oR = (y * width + (x + 1)) * 4;
    const oU = ((y - 1) * width + x) * 4;
    const oD = ((y + 1) * width + x) * 4;
    const gx = Math.abs(data[oR]! - data[oL]!) + Math.abs(data[oR + 1]! - data[oL + 1]!) + Math.abs(data[oR + 2]! - data[oL + 2]!);
    const gy = Math.abs(data[oD]! - data[oU]!) + Math.abs(data[oD + 1]! - data[oU + 1]!) + Math.abs(data[oD + 2]! - data[oU + 2]!);
    return (gx + gy) / 6;
  };

  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const a = sampleResolvedMatteBuffer(matte.alpha, matte.roi, x, y, width, height);
      const b = sampleResolvedMatteBuffer(matte.band, matte.roi, x, y, width, height);
      const o = (y * width + x) * 4;
      if (a >= 128) {
        const r = after.data[o]!;
        const g = after.data[o + 1]!;
        const bl = after.data[o + 2]!;
        inCount += 1;
        inR += r; inG += g; inB += bl;
        inChroma += Math.max(r, g, bl) - Math.min(r, g, bl);
        inGrad += gradAt(after.data, x, y);
      } else if (b >= 128 && a === 0) {
        const r = before.data[o]!;
        const g = before.data[o + 1]!;
        const bl = before.data[o + 2]!;
        ringCount += 1;
        ringR += r; ringG += g; ringB += bl;
        ringChroma += Math.max(r, g, bl) - Math.min(r, g, bl);
        ringGrad += gradAt(before.data, x, y);
        if (sigmaFlat === null || before.data[o + 3] !== 255 || after.data[o + 3] !== 255) continue;
        opaqueRingCount += 1;
        const luma = encodedLuma(before.data, o);
        const delta = Math.abs(encodedLuma(after.data, o) - luma);
        if (delta > sigmaFlat) {
          const data = before.data;
          // The larger one-sided derivative preserves the allowance at narrow texture peaks.
          const gradient = oneSidedGradient(luma, encodedLuma(data, o - 4), encodedLuma(data, o + 4),
            encodedLuma(data, o - width * 4), encodedLuma(data, o + width * 4));
          ringExcess += Math.max(0, delta - photoGradientTolerance(sigmaFlat, gradient));
        }
      }
    }
  }

  if (ringCount === 0 || inCount === 0) {
    return Object.freeze({ ringPixels: ringCount, colorOffset: 0, gradientRatioError: 0, chromaResidual: 0 });
  }
  const colorOffset = (
    Math.abs(inR / inCount - ringR / ringCount)
    + Math.abs(inG / inCount - ringG / ringCount)
    + Math.abs(inB / inCount - ringB / ringCount)
  ) / 3;
  const meanInGrad = inGrad / inCount;
  const meanRingGrad = ringGrad / ringCount;
  const gradientRatioError = Math.abs(meanInGrad - meanRingGrad) / (meanRingGrad + 8);
  const chromaResidual = Math.max(0, (inChroma / inCount) - (ringChroma / ringCount));
  const residualInkChroma = sigmaFlat !== null && opaqueRingCount >= 32
    ? measureResidualInkChroma(before, after, matte, groundedMarkTargets)
    : null;
  return Object.freeze({
    ringPixels: ringCount,
    colorOffset,
    gradientRatioError,
    chromaResidual,
    ...(opaqueRingCount >= 8 ? { unchangedRingExcess: ringExcess / opaqueRingCount } : {}),
    ...(residualInkChroma ? { residualInkChroma } : {}),
  });
}

const MIN_INK_CHROMA_SEPARATION = 15;
const CLEAN_RING_CHROMA_QUANTILE = 0.99;
const INK_CONE_TANGENT = Math.tan(18 * Math.PI / 180);
const CHROMA_HIST_CENTER = 256;

/** Projects Cr/Cb along the source mark's hue; a natural chroma edge in another direction is not ink evidence. */
function measureResidualInkChroma(
  before: Raster,
  after: Raster,
  matte: ResolvedMatte,
  groundedMarkTargets: readonly GroundedMarkTarget[],
): NonNullable<RingContrastMatchMeasurement['residualInkChroma']> | null {
  const { width, height, data } = before;
  const each = (visit: (offset: number, interior: boolean, cr: number, cb: number) => void) => {
    for (let y = Math.max(0, matte.roi.y); y < Math.min(height, matte.roi.y + matte.roi.height); y += 1) {
      for (let x = Math.max(0, matte.roi.x); x < Math.min(width, matte.roi.x + matte.roi.width); x += 1) {
        const offset = (y * width + x) * 4;
        if (data[offset + 3] !== 255) continue;
        const alpha = sampleResolvedMatteBuffer(matte.alpha, matte.roi, x, y, width, height);
        if (alpha < 128 && (alpha > 0 || sampleResolvedMatteBuffer(matte.band, matte.roi, x, y, width, height) < 128)) continue;
        const luma = encodedLuma(data, offset);
        visit(offset, alpha >= 128, 0.635 * (data[offset]! - luma), 0.539 * (data[offset + 2]! - luma));
      }
    }
  };
  let inCr = 0, inCb = 0, ringCr = 0, ringCb = 0, coreCount = 0, ringCount = 0;
  each((_offset, interior, cr, cb) => {
    if (interior) {
      inCr += cr; inCb += cb; coreCount += 1;
    } else {
      ringCr += cr; ringCb += cb; ringCount += 1;
    }
  });
  if (ringCount < 32 || coreCount === 0) return null;
  ringCr /= ringCount;
  ringCb /= ringCount;
  const dCr = inCr / coreCount - ringCr, dCb = inCb / coreCount - ringCb;
  const length = Math.hypot(dCr, dCb);
  if (length < MIN_INK_CHROMA_SEPARATION) return null;
  const axisCr = dCr / length, axisCb = dCb / length;
  const projection = (cr: number, cb: number) => (cr - ringCr) * axisCr + (cb - ringCb) * axisCb;
  const hist = new Uint32Array(2 * CHROMA_HIST_CENTER + 1);
  each((_offset, interior, cr, cb) => {
    if (!interior) {
      const bin = Math.round(projection(cr, cb)) + CHROMA_HIST_CENTER;
      hist[Math.min(hist.length - 1, Math.max(0, bin))]! += 1;
    }
  });
  const limit = histogramPercentile(hist, ringCount, CLEAN_RING_CHROMA_QUANTILE)
    - CHROMA_HIST_CENTER + MIN_INK_CHROMA_SEPARATION;
  const insideCone = (cr: number, cb: number) => {
    const along = projection(cr, cb);
    const across = (cb - ringCb) * axisCr - (cr - ringCr) * axisCb;
    return along > Math.max(0, limit) && Math.abs(across) <= along * INK_CONE_TANGENT;
  };
  let sourcePixels = 0, residualPixels = 0;
  each((offset, interior, cr, cb) => {
    if (!interior || !insideCone(cr, cb)) return;
    sourcePixels += 1;
    if (after.data[offset + 3] !== 255) return;
    const luma = encodedLuma(after.data, offset);
    const afterCr = 0.635 * (after.data[offset]! - luma), afterCb = 0.539 * (after.data[offset + 2]! - luma);
    if (!insideCone(afterCr, afterCb)) return;
    // A broad matte can contain untouched print in the mark's colour. An independently grounded
    // core or a measurable retreat along the ink axis ties the remaining colour to the edit.
    const pixel = offset / 4;
    if (projection(cr, cb) - projection(afterCr, afterCb) >= MIN_INK_CHROMA_SEPARATION
      || groundedMarkTargets.some(target =>
        sampleResolvedMatteBuffer(target.alpha, target.roi, pixel % width, Math.floor(pixel / width), width, height) >= 128)) {
      residualPixels += 1;
    }
  });
  if (sourcePixels === 0) return null;
  // A few coincidences are expected when projecting a surface palette onto a single ink hue.
  // Require more support than the upper tail admitted by the clean-ring percentile.
  const cleanTailAllowance = Math.ceil(sourcePixels * (1 - CLEAN_RING_CHROMA_QUANTILE));
  return Object.freeze({ sourcePixels, residualPixels: residualPixels > cleanTailAllowance ? residualPixels : 0 });
}

/**
 * Measures recolour target fidelity, coverage uniformity, and boundary rim halos around unchanged details/edges.
 */
export function measureRecolorFidelity(
  before: Raster,
  after: Raster,
  matte: ResolvedMatte,
  targetRgb: Rgb,
  targetLab?: CieLab,
): RecolorFidelityMeasurement {
  if (before.width !== after.width || before.height !== after.height) {
    return Object.freeze({ changedPixels: 0, medianTargetDeltaE: 0, targetChromaError: 0, rimHaloFraction: 0, coverageFraction: 0 });
  }
  const { width, height } = before;
  const [tL, tA, tB] = rgb8ToLabFast(targetRgb[0], targetRgb[1], targetRgb[2]);
  const x0 = Math.max(0, matte.roi.x);
  const y0 = Math.max(0, matte.roi.y);
  const x1 = Math.min(width, matte.roi.x + matte.roi.width);
  const y1 = Math.min(height, matte.roi.y + matte.roi.height);
  const stride = Math.max(1, Math.floor(Math.sqrt((x1 - x0) * (y1 - y0) / 12_000)));

  const deltaHist = new Uint32Array(256);
  let mattePixels = 0;
  let changedPixels = 0;
  let chromaErrSum = 0;
  let rimTotal = 0;
  let rimHalo = 0;

  for (let y = y0; y < y1; y += stride) {
    for (let x = x0; x < x1; x += stride) {
      if (sampleResolvedMatteBuffer(matte.alpha, matte.roi, x, y, width, height) < 128) continue;
      mattePixels += 1;
      const o = (y * width + x) * 4;
      const br = before.data[o]!, bg = before.data[o + 1]!, bb = before.data[o + 2]!;
      const ar = after.data[o]!, ag = after.data[o + 1]!, ab = after.data[o + 2]!;
      const delta = Math.max(Math.abs(ar - br), Math.abs(ag - bg), Math.abs(ab - bb));
      if (delta >= 4) {
        changedPixels += 1;
        const [aL, aA, aB] = rgb8ToLabFast(ar, ag, ab);
        const abDist = Math.hypot(aA - tA, aB - tB);
        const de = targetLab ? deltaE2000Lab(targetLab, srgb8ToLab(ar, ag, ab))
          : Math.hypot((aL - tL) * 0.35, aA - tA, aB - tB);
        chromaErrSum += abDist;
        deltaHist[Math.min(255, Math.round(de))]! += 1;

        // Check if this changed pixel sits adjacent to an unchanged matte pixel (hardware/vent/bevel rim).
        if (x > 0 && x + 1 < width && y > 0 && y + 1 < height) {
          const isUnchangedNb = (nx: number, ny: number) => {
            const no = (ny * width + nx) * 4;
            return Math.max(
              Math.abs(after.data[no]! - before.data[no]!),
              Math.abs(after.data[no + 1]! - before.data[no + 1]!),
              Math.abs(after.data[no + 2]! - before.data[no + 2]!),
            ) < 4;
          };
          if (isUnchangedNb(x - 1, y) || isUnchangedNb(x + 1, y) || isUnchangedNb(x, y - 1) || isUnchangedNb(x, y + 1)) {
            rimTotal += 1;
            // A pixel sitting right on the rim whose hue still deviates strongly from target chroma indicates a fringe halo.
            if (abDist > 18) rimHalo += 1;
          }
        }
      }
    }
  }

  return Object.freeze({
    changedPixels,
    medianTargetDeltaE: histogramPercentile(deltaHist, changedPixels, 0.5),
    targetChromaError: changedPixels > 0 ? chromaErrSum / changedPixels : 100,
    rimHaloFraction: rimTotal > 0 ? rimHalo / rimTotal : 0,
    coverageFraction: mattePixels > 0 ? changedPixels / mattePixels : 0,
  });
}

/**
 * Measures composite grounding quality: penalizes harsh mid-frame seams, added floor grain, and extreme
 * tonal blowouts while rewarding smooth localized darkening near contact zones.
 */
export function measureCompositeGroundingQuality(
  before: Raster,
  after: Raster,
  matte: ResolvedMatte,
  seam?: SeamDiscontinuityMeasurement,
  speckle?: SpeckleEnergyMeasurement,
): CompositeGroundingMeasurement {
  const seamMeasure = seam ?? measureSeamDiscontinuity(before, after, matte);
  const speckleMeasure = speckle ?? measureAddedSpeckleEnergy(before, after, matte);
  if (before.width !== after.width || before.height !== after.height) {
    return Object.freeze({
      seamStep: seamMeasure.meanAddedStep,
      speckle: speckleMeasure.meanAddedSpeckle,
      darkenedFraction: 0,
      excessShiftFraction: 0,
      contactGradientScore: 0,
    });
  }
  const { width, height } = before;
  const x0 = Math.max(0, matte.roi.x);
  const y0 = Math.max(0, matte.roi.y);
  const x1 = Math.min(width, matte.roi.x + matte.roi.width);
  const y1 = Math.min(height, matte.roi.y + matte.roi.height);
  let mattePixels = 0;
  let darkenedPixels = 0;
  let excessShiftPixels = 0;
  let smoothDarkeningPixels = 0;

  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      if (sampleResolvedMatteBuffer(matte.alpha, matte.roi, x, y, width, height) < 128) continue;
      mattePixels += 1;
      const o = (y * width + x) * 4;
      const bL = 0.2126 * before.data[o]! + 0.7152 * before.data[o + 1]! + 0.0722 * before.data[o + 2]!;
      const aL = 0.2126 * after.data[o]! + 0.7152 * after.data[o + 1]! + 0.0722 * after.data[o + 2]!;
      const diff = aL - bL;
      if (diff <= -2) {
        darkenedPixels += 1;
        if (diff >= -32) smoothDarkeningPixels += 1;
      }
      if (Math.abs(diff) > 35) excessShiftPixels += 1;
    }
  }

  const darkenedFraction = mattePixels > 0 ? darkenedPixels / mattePixels : 0;
  const excessShiftFraction = mattePixels > 0 ? excessShiftPixels / mattePixels : 0;
  const contactGradientScore = darkenedPixels > 0 ? smoothDarkeningPixels / darkenedPixels : 0;
  return Object.freeze({
    seamStep: seamMeasure.meanAddedStep,
    speckle: speckleMeasure.meanAddedSpeckle,
    darkenedFraction,
    excessShiftFraction,
    contactGradientScore,
  });
}

/**
 * Scores a rendered on-device layer candidate at $0 using hard safety/effect checks plus general
 * kind-appropriate visual quality signals (seam step, speckle noise, ring texture/colour match,
 * recolour fidelity, and composite grounding coherence). Higher `compositeScore` in `[0, 1]` is better.
 */
export function scoreLayerCandidate(input: ScoreLayerCandidateInput): CandidateMeasuredScore {
  const outsideMatte = measureOutsideMatteViolation(input.before, input.after, [input.matte], 0, input.userPermissionMask);
  const personProtection = input.personMask
    ? measurePersonProtectionViolation(input.before, input.after, input.personMask, input.targetsPerson ? [input.matte] : [])
    : null;
  const effect = measureLayerEffectPresent(input.before, input.after, input.matte);
  const sigmaFlat = input.kind === 'removal' && input.matte.reliable && input.before.width === input.after.width
    && input.before.height === input.after.height && outsideMatte.violatedPixels === 0
    && !personProtection?.violatedPixels && effect.changedPixels > 0
    ? computePhotoPhysicsProfile(input.before).sigmaFlat
    : null;
  const qualityMatte = input.qualityMatte ?? input.matte;
  const seam = measureSeamDiscontinuity(input.before, input.after, qualityMatte, sigmaFlat);
  const speckle = measureAddedSpeckleEnergy(input.before, input.after, qualityMatte, sigmaFlat);

  let hardFailureReason: string | null = null;
  if (outsideMatte.violatedPixels > 0) {
    hardFailureReason = `Changed ${outsideMatte.violatedPixels} pixel(s) outside the matte.`;
  } else if (personProtection && personProtection.violatedPixels > 0) {
    hardFailureReason = `Changed ${personProtection.violatedPixels} protected person pixel(s).`;
  } else if (effect.mattePixels > 0 && effect.changedPixels === 0) {
    hardFailureReason = 'Candidate produced zero changed pixels inside the matte.';
  }

  const ringMatch = input.kind === 'removal'
    ? measureRingContrastMatch(input.before, input.after, qualityMatte, sigmaFlat, input.groundedMarkTargets)
    : null;
  const recolor = input.kind === 'recolor' && input.targetRgb
    ? measureRecolorFidelity(input.before, input.after, input.matte, input.targetRgb, input.targetLab)
    : null;
  const composite = input.kind === 'composite'
    ? measureCompositeGroundingQuality(input.before, input.after, input.matte, seam, speckle)
    : null;

  if (hardFailureReason !== null) {
    return Object.freeze({
      passedHardChecks: false,
      compositeScore: 0,
      hardFailureReason,
      outsideMatte,
      personProtection,
      effect,
      seam,
      speckle,
      ringMatch,
      recolor,
      composite,
      summary: `Failed hard check: ${hardFailureReason}`,
    });
  }

  let penalty = 0;
  let summary = '';
  if (input.kind === 'recolor' && recolor) {
    // Penalize target hue/chroma drift, added specular bevel speckles, seam steps, and hardware/edge rim halos.
    penalty =
      Math.min(1.5, recolor.targetChromaError / 28) * 0.30
      + Math.min(1.5, recolor.medianTargetDeltaE / 24) * 0.15
      + Math.min(1.5, speckle.meanAddedSpeckle / 4.0) * 0.25
      + Math.min(1.5, speckle.speckleFraction * 8.0) * 0.10
      + Math.min(1.5, seam.meanAddedStep / 14.0) * 0.12
      + Math.min(1.5, recolor.rimHaloFraction * 2.5) * 0.08;
    summary = `ΔE~${recolor.medianTargetDeltaE.toFixed(1)}, speckle=${speckle.meanAddedSpeckle.toFixed(2)}, seam=${seam.meanAddedStep.toFixed(1)}, rimHalo=${(recolor.rimHaloFraction * 100).toFixed(0)}%`;
  } else if (input.kind === 'removal' && ringMatch) {
    // Penalize boundary step, colour offset from surround, texture gradient collapse on textured/periodic
    // surfaces (e.g. flat fills overwriting vents or door seams), and lingering coloured ghost chroma.
    const textureWeight = ringMatch.ringPixels > 0 ? 0.34 : 0.20;
    const seamExcess = Math.max(seam.boundaryExcess?.mean ?? 0, ringMatch.unchangedRingExcess ?? 0);
    const speckleExcess = speckle.meanSpeckleExcess ?? speckle.meanAddedSpeckle;
    const ink = ringMatch.residualInkChroma;
    penalty =
      Math.min(1.5, (seam.boundaryExcess || ringMatch.unchangedRingExcess !== undefined
        ? seamExcess : seam.meanAddedStep) / 14.0) * 0.24
      + Math.min(1.5, ringMatch.colorOffset / 20.0) * 0.20
      + Math.min(1.5, ringMatch.gradientRatioError / 0.65) * textureWeight
      + Math.min(1.5, Math.max(ink ? ink.residualPixels / ink.sourcePixels : 0, ringMatch.chromaResidual / 14.0)) * 0.12
      + Math.min(1.5, speckleExcess / 5.0) * 0.10;
    summary = `seam=${(seam.boundaryExcess?.mean ?? seam.meanAddedStep).toFixed(1)}, ringΔ=${ringMatch.colorOffset.toFixed(1)}, texErr=${ringMatch.gradientRatioError.toFixed(2)}, speckle=${speckleExcess.toFixed(2)}`;
    if (seamExcess > MEASURED_REMOVAL_EXCESS_NOTICE) summary += `, seam/ring excess=${seamExcess.toFixed(2)}`;
    if (speckle.meanSpeckleExcess !== undefined && speckleExcess > MEASURED_REMOVAL_EXCESS_NOTICE) summary += `, speckle excess=${speckleExcess.toFixed(2)}`;
    if (ink?.residualPixels) summary += `, residual ink=${ink.residualPixels} px`;
  } else if (input.kind === 'composite' && composite) {
    // Strongly penalize mid-frame tonal seams, added grain, and broad whole-object luminance washes
    // (> 25% of matte darkened/shifted) while rewarding clean, localized base contact darkening.
    const darkeningMiss = composite.darkenedFraction < 0.002 ? 0.25 : 0;
    const broadWashPenalty = composite.darkenedFraction > 0.22
      ? Math.min(1.2, (composite.darkenedFraction - 0.22) * 2.4) * 0.28
      : 0;
    penalty =
      Math.min(1.5, seam.meanAddedStep / 8.0) * 0.32
      + Math.min(1.5, seam.p95AddedStep / 24.0) * 0.14
      + Math.min(1.5, speckle.meanAddedSpeckle / 4.0) * 0.16
      + Math.min(1.5, composite.excessShiftFraction * 5.0) * 0.14
      + (1 - composite.contactGradientScore) * 0.06
      + darkeningMiss
      + broadWashPenalty;
    summary = `seam=${seam.meanAddedStep.toFixed(1)} (p95=${seam.p95AddedStep}), speckle=${speckle.meanAddedSpeckle.toFixed(2)}, dark=${(composite.darkenedFraction * 100).toFixed(1)}%`;
  } else {
    penalty =
      Math.min(1.5, seam.meanAddedStep / 14.0) * 0.55
      + Math.min(1.5, speckle.meanAddedSpeckle / 5.0) * 0.45;
    summary = `seam=${seam.meanAddedStep.toFixed(1)}, speckle=${speckle.meanAddedSpeckle.toFixed(2)}`;
  }

  const compositeScore = Number((1 / (1 + Math.max(0, penalty))).toFixed(4));
  const targetCoverage = input.kind === 'removal' && input.groundedMarkTargets
    ? measureGroundedMarkCoverage(input.groundedMarkTargets, input.matte, input.before, input.after, input.writeLimit)
    : undefined;
  return Object.freeze({
    passedHardChecks: true,
    compositeScore,
    hardFailureReason: null,
    outsideMatte,
    personProtection,
    effect,
    seam,
    speckle,
    ringMatch,
    recolor,
    composite,
    ...(targetCoverage ? { targetCoverage } : {}),
    summary,
  });
}
