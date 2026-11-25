import type {
  Check,
  Doubt,
  Layer,
  LayerProgram,
  NormRect,
  PixelRect,
  Raster,
  ReframeSpec,
  ResolvedMatte,
  Rgb,
  Source,
  DeriveChecksFn,
} from './layerProgramTypes';

import { pixelRectToNormRect, sampleResolvedMatteBuffer } from './criticCoverageKernel';
import { generalImageFramePreviewSize } from './framing';
export { pixelRectToNormRect, sampleResolvedMatteBuffer };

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
const MARGIN_FRACTION_TOLERANCE = 0.035;
const MARGIN_PIXEL_TOLERANCE_MIN = 4;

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
  if ('fill' in source) return source.fill === 'match-ring';
  if ('op' in source) {
    return source.op !== 'frame' && source.op !== 'straighten' && source.op !== 'adjust-tone-colour';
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

  if (reframe.kind === 'frame') {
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
        if (sampleResolvedMatteBuffer(matte.alpha, matte.roi, x, y, width, height) > 0) {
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
): FrameMarginsMeasurement {
  const previewScale =
    requestedOutputSize && requestedOutputSize.width > 0 && requestedOutputSize.height > 0
      ? Math.min(after.width / requestedOutputSize.width, after.height / requestedOutputSize.height)
      : 1;
  const requestedMinPx = reframe.marginPixels !== null
    ? Math.round(reframe.marginPixels * previewScale)
    : reframe.margin !== null
      ? Math.round(reframe.margin * Math.min(after.width, after.height))
      : null;

  const subjectBox = suppliedSubjectBox ?? (reframe.padding !== 'auto' ? detectSubjectBoxFromPadding(after, reframe.padding) : null);
  if (!subjectBox) {
    return Object.freeze({
      ok: true,
      observedMargins: null,
      subjectBox: null,
      note: 'Subject bounds unavailable for deterministic margin check.',
    });
  }

  const left = subjectBox.x;
  const top = subjectBox.y;
  const right = Math.max(0, after.width - (subjectBox.x + subjectBox.width));
  const bottom = Math.max(0, after.height - (subjectBox.y + subjectBox.height));
  const observedMargins = Object.freeze({ left, top, right, bottom });
  const minObserved = Math.min(left, top, right, bottom);

  if (requestedMinPx !== null && requestedMinPx > 0) {
    const tol = Math.max(MARGIN_PIXEL_TOLERANCE_MIN, Math.round(MARGIN_FRACTION_TOLERANCE * Math.min(after.width, after.height)));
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

  return Object.freeze({
    ok: true,
    observedMargins,
    subjectBox,
    note: `Measured subject margins (L ${left}, T ${top}, R ${right}, B ${bottom} px) fit the framing spec.`,
  });
}

export interface ProgramMeasuredLayerInput {
  readonly layerId: string;
  readonly matte: ResolvedMatte;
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
  /** Resolved mattes on the source grid for `pre` (or all layers when `program.reframe === null`). */
  readonly mattes?: readonly ProgramMeasuredLayerInput[];
  /** Resolved mattes on the output grid for `post` layers when `program.reframe !== null`. */
  readonly postMattes?: readonly ProgramMeasuredLayerInput[];
  /** Optional user-drawn permission mask on the source grid (`alpha8`); pixels with alpha === 0 must never change. */
  readonly userPermissionMask?: Readonly<{ alpha: Uint8Array; size: Readonly<{ width: number; height: number }> }> | null;
  /** Native requested output size when `after` is a working preview of a reframed program. */
  readonly requestedOutputSize?: Readonly<{ width: number; height: number }> | null;
  /** Optional binary person mask on the same grid as `before`/`preReframe` for fail-closed person protection. */
  readonly personMask?: Uint8Array | null;
  /** Optional subject box in `after` coordinates for framing margin checks. */
  readonly subjectBoxAfter?: PixelRect | null;
}

export interface ProgramMeasuredVerificationResult {
  readonly fastFailed: boolean;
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
  }>;
}

function expectedReframeSize(
  before: Raster,
  reframe: ReframeSpec,
  requestedOutputSize?: Readonly<{ width: number; height: number }> | null,
): Readonly<{ width: number; height: number }> | null {
  if (reframe.width > 0 && reframe.height > 0) {
    return { width: reframe.width, height: reframe.height };
  }
  if (reframe.kind === 'frame' && reframe.square) {
    const side = Math.max(before.width, before.height);
    return { width: side, height: side };
  }
  if (reframe.kind === 'upscale' && reframe.scale > 0) {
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
  const sameGrid = before.width === after.width && before.height === after.height;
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
  if (program.reframe !== null && postSameGrid && postMattes.length > 0) {
    const postOutside = measureOutsideMatteViolation(postBefore!, after, postMattes.map(entry => entry.matte), 0);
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

  // 2. Fail-closed person protection when a person mask is supplied on the source grid (`before -> preAfter`).
  let personProtection: OutsideMatteMeasurement | null = null;
  if (preSameGrid && input.personMask) {
    const allowedPersonMattes = preMattes.filter(entry => entry.targetsPerson).map(entry => entry.matte);
    personProtection = measurePersonProtectionViolation(before, preAfter!, input.personMask, allowedPersonMattes);
    for (const check of checks) {
      if (check.kind !== 'person-protected') continue;
      if (program.reframe !== null && !preLayerIds.has(check.layerId)) continue;
      if (personProtection.violatedPixels > 0) {
        markFail(check.id, {
          layerId: check.layerId,
          primitive: 'protected-detail',
          about: 'where',
          box: personProtection.box ? pixelRectToNormRect(personProtection.box, preAfter!.width, preAfter!.height) : null,
          from: 'measured',
          gating: true,
          note: `Measured ${personProtection.violatedPixels} changed pixel(s) inside the protected person mask (max delta ${personProtection.maxDelta}/255).`,
        });
      } else {
        markPass(check.id);
      }
    }
  }

  // 3. Per-layer effect-present check (catches zero-change no-ops and skipped-target mattes on both `pre` and `post`).
  const layerEffects: Record<string, LayerEffectMeasurement> = {};
  const checkLayerEffects = (
    stageBefore: Raster,
    stageAfter: Raster,
    layers: readonly Layer[],
    lookup: ReadonlyMap<string, ProgramMeasuredLayerInput>,
  ) => {
    for (const layer of layers) {
      const checkId = `${layer.id}:effect-present`;
      const entry = lookup.get(layer.id);
      if (entry) {
        const effect = measureLayerEffectPresent(stageBefore, stageAfter, entry.matte);
        layerEffects[layer.id] = effect;
        // When a matte is coarse/box-assisted (`reliable === false`), fast-fail only on exact zero-change no-ops
        // so valid small mark removals inside a larger box do not trigger false fast-fails.
        const skipped = entry.matte.reliable
          ? (effect.changedPixels === 0 || effect.changedFraction < EFFECT_MIN_CHANGED_FRACTION)
          : effect.changedPixels === 0;
        if (effect.mattePixels > 0 && skipped) {
          markFail(checkId, {
            layerId: layer.id,
            primitive: 'edit-effect',
            about: 'what',
            box: pixelRectToNormRect(effect.unchangedBox ?? entry.matte.roi, stageAfter.width, stageAfter.height),
            from: 'measured',
            gating: true,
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
          gating: true,
          note: 'Measured output is byte-identical to the source with zero changed pixels.',
        });
      }
    }
  };
  if (preSameGrid && preLayers.length > 0) {
    checkLayerEffects(before, preAfter!, preLayers, matteByLayer);
  }
  if (program.reframe !== null && postSameGrid && program.post.length > 0) {
    checkLayerEffects(postBefore!, after, program.post, postMatteByLayer);
  }
  void sameGrid;

  // 4. Reframe deterministic checks: exact output size, margins/padding, and residual vertical tilt.
  let outputSizeMatch: boolean | null = null;
  let margins: FrameMarginsMeasurement | null = null;
  let tiltDegrees: number | null = null;

  if (program.reframe) {
    const reframe = program.reframe;
    const expected = expectedReframeSize(before, reframe, input.requestedOutputSize);
    const actualWidth = input.requestedOutputSize?.width ?? after.width;
    const actualHeight = input.requestedOutputSize?.height ?? after.height;
    const sizeCheckId = `${REFRAME_LAYER_ID}:output-size`;

    if (expected) {
      const expectedPreview = input.requestedOutputSize
        ? (generalImageFramePreviewSize(expected) ?? expected)
        : expected;
      const previewMatches =
        (after.width === expectedPreview.width && after.height === expectedPreview.height)
        || (after.width === expected.width && after.height === expected.height);
      outputSizeMatch = actualWidth === expected.width && actualHeight === expected.height && previewMatches;
      if (!outputSizeMatch) {
        const reportedW = actualWidth === expected.width && actualHeight === expected.height ? after.width : actualWidth;
        const reportedH = actualWidth === expected.width && actualHeight === expected.height ? after.height : actualHeight;
        markFail(sizeCheckId, {
          layerId: REFRAME_LAYER_ID,
          primitive: 'composition',
          about: 'what',
          box: null,
          from: 'measured',
          gating: true,
          note: `Measured output size is ${reportedW} × ${reportedH} px instead of the requested ${expected.width} × ${expected.height} px.`,
        });
      } else {
        markPass(sizeCheckId);
      }
    }

    if (reframe.kind === 'frame') {
      const marginCheckId = `${REFRAME_LAYER_ID}:margins`;
      let marginFailed = false;
      if (reframe.padding !== 'auto') {
        const border = measureBorderPaddingCheck(after, reframe.padding);
        if (border.defectFraction > BORDER_DEFECT_FAIL_FRACTION) {
          marginFailed = true;
          markFail(marginCheckId, {
            layerId: REFRAME_LAYER_ID,
            primitive: 'composition',
            about: 'what',
            box: border.box ? pixelRectToNormRect(border.box, after.width, after.height) : null,
            from: 'measured',
            gating: true,
            note: `Measured ${(border.defectFraction * 100).toFixed(1)}% non-matching pixels along the outer border against the requested frame padding.`,
          });
        }
      }
      margins = measureFrameMarginsCheck(after, reframe, input.subjectBoxAfter, input.requestedOutputSize);
      if (!margins.ok) {
        marginFailed = true;
        markFail(marginCheckId, {
          layerId: REFRAME_LAYER_ID,
          primitive: 'composition',
          about: 'where',
          box: margins.subjectBox ? pixelRectToNormRect(margins.subjectBox, after.width, after.height) : null,
          from: 'measured',
          gating: true,
          note: margins.note,
        });
      }
      if (!marginFailed) markPass(marginCheckId);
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
          gating: true,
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
    const fillTarget: Rgb | 'transparent' | null = 'fill' in layer.source && layer.source.fill !== 'match-ring'
      ? layer.source.fill
      : null;
    if (!fillTarget) continue;
    const entry = matteByLayer.get(layer.id);
    if (!entry) continue;
    // Only check full-border padding when the matte spans the frame perimeter.
    const touchesEdges = entry.matte.roi.x === 0
      && entry.matte.roi.y === 0
      && entry.matte.roi.width === after.width
      && entry.matte.roi.height === after.height;
    if (!touchesEdges) continue;
    const border = measureBorderPaddingCheck(after, fillTarget);
    if (border.defectFraction > BORDER_DEFECT_FAIL_FRACTION) {
      markFail(`${layer.id}:effect-present`, {
        layerId: layer.id,
        primitive: 'edit-effect',
        about: 'what',
        box: border.box ? pixelRectToNormRect(border.box, after.width, after.height) : null,
        from: 'measured',
        gating: true,
        note: `Measured ${(border.defectFraction * 100).toFixed(1)}% non-matching border pixels against the layer fill target.`,
      });
    }
  }

  const decidedSet = new Set([...passed, ...failed]);
  const openChecks = checks.filter(check => !decidedSet.has(check.id));

  return Object.freeze({
    fastFailed: failed.size > 0,
    checks,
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
    }),
  });
}
