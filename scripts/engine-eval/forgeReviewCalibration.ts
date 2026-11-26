import type {
  Check,
  ForgeFamily,
  ForgeRecipe,
  ForgeTruthMattes,
  Layer,
  LayerIntent,
  LayerProgram,
  NormRect,
  PixelRect,
  Primitive,
  Raster,
  ReframeSpec,
  ResolvedMatte,
  Rgb,
} from '@/lib/automation/generalImage/layerProgramTypes';
import { dilateSquare } from '@/lib/automation/generalImage/criticCoverageKernel';
import {
  REFRAME_LAYER_ID,
  deriveProgramChecks,
  pixelRectToNormRect,
} from '@/lib/automation/generalImage/measuredVerification';
import {
  layerKindOf,
  reframeKindOf,
  type ReviewLayerKind,
} from '@/lib/automation/generalImage/reviewContract';
import { readImageRgba } from './imageIo';
import {
  assertDevForgePhotoPath,
  forge,
  measureForgedError,
  mulberry32,
  resolveSafeDevPhotoPath,
} from './forge';
import type { DevPhotoInventory } from './forgeCorpus';

/** Seven defect mechanisms manufactured by the Truth Factory covering all six D4 review primitives. */
export type ReviewCalibrationDefectKind =
  | 'ghost'
  | 'seam'
  | 'spill'
  | 'lost-detail'
  | 'wrong-surface'
  | 'wrong-composition'
  | 'missed-intent';

export type ReviewCalibrationSeverity = 'mild' | 'moderate' | 'severe';

export const REVIEW_CALIBRATION_DEFECT_KINDS: readonly ReviewCalibrationDefectKind[] = Object.freeze([
  'ghost',
  'seam',
  'spill',
  'lost-detail',
  'wrong-surface',
  'wrong-composition',
  'missed-intent',
]);

export const REVIEW_CALIBRATION_SEVERITIES: readonly ReviewCalibrationSeverity[] = Object.freeze([
  'mild',
  'moderate',
  'severe',
]);

export function calibrationPrimitiveForDefect(kind: ReviewCalibrationDefectKind): Primitive {
  switch (kind) {
    case 'ghost':
      return 'edit-effect';
    case 'seam':
    case 'spill':
      return 'seam';
    case 'lost-detail':
      return 'protected-detail';
    case 'wrong-surface':
      return 'surface';
    case 'wrong-composition':
      return 'composition';
    case 'missed-intent':
      return 'intent';
  }
}

export function calibrationAboutForDefect(kind: ReviewCalibrationDefectKind): 'where' | 'what' | 'intent' {
  switch (kind) {
    case 'seam':
    case 'spill':
    case 'lost-detail':
    case 'wrong-composition':
      return 'where';
    case 'ghost':
    case 'wrong-surface':
      return 'what';
    case 'missed-intent':
      return 'intent';
  }
}

export interface ReviewCalibrationRecipe {
  readonly id: string;
  readonly forgeFamily: ForgeFamily | 'upscale-real';
  readonly layerKind: ReviewLayerKind;
  readonly photoPath: string;
  readonly seed: number;
  readonly defectKind: ReviewCalibrationDefectKind | null;
  readonly severity: ReviewCalibrationSeverity | null;
  readonly forgeParams?: Readonly<Record<string, unknown>>;
}

export interface ReviewCalibrationExpectedDefect {
  readonly kind: ReviewCalibrationDefectKind;
  readonly primitive: Primitive;
  readonly about: 'where' | 'what' | 'intent';
  readonly severity: ReviewCalibrationSeverity;
  readonly box: NormRect;
  readonly pixelBox: PixelRect;
  readonly maxDelta: number;
  readonly changedPixels: number;
  readonly description: string;
}

export interface ReviewCalibrationCase {
  readonly id: string;
  readonly forgeFamily: ForgeFamily | 'upscale-real';
  readonly layerKind: ReviewLayerKind;
  readonly layerId: string;
  readonly photoPath: string;
  readonly request: string;
  readonly program: LayerProgram;
  readonly checks: readonly Check[];
  readonly intent: readonly LayerIntent[];
  readonly before: Raster;
  readonly after: Raster;
  readonly truth: Raster;
  readonly mattes: readonly Readonly<{ layerId: string; matte: ResolvedMatte }>[];
  readonly expectedClean: boolean;
  readonly expectedDefect: ReviewCalibrationExpectedDefect | null;
}

function clampByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function buildResolvedMatteFromAlpha(width: number, height: number, alpha: Uint8Array): ResolvedMatte {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  const inside = new Uint8Array(width * height);
  const outside = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (alpha[row + x]! > 0) {
        inside[row + x] = 1;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      } else {
        outside[row + x] = 1;
      }
    }
  }
  const grownIn = dilateSquare(inside, width, height, 12);
  const grownOut = dilateSquare(outside, width, height, 12);
  const band = new Uint8Array(width * height);
  for (let i = 0; i < band.length; i += 1) {
    band[i] = grownIn[i]! && grownOut[i]! ? 1 : 0;
  }
  const roi: PixelRect = maxX >= minX && maxY >= minY
    ? Object.freeze({ x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 })
    : Object.freeze({ x: 0, y: 0, width, height });
  return Object.freeze({ roi, alpha, band, reliable: true });
}

function measureDiffBox(truth: Raster, mutated: Raster): {
  readonly pixelBox: PixelRect;
  readonly maxDelta: number;
  readonly changedPixels: number;
} {
  const { width, height } = truth;
  if (mutated.width !== width || mutated.height !== height) {
    return {
      pixelBox: Object.freeze({ x: 0, y: 0, width: mutated.width, height: mutated.height }),
      maxDelta: 255,
      changedPixels: mutated.width * mutated.height,
    };
  }
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  let maxDelta = 0;
  let changedPixels = 0;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const o = (row + x) * 4;
      const d = Math.max(
        Math.abs(truth.data[o]! - mutated.data[o]!),
        Math.abs(truth.data[o + 1]! - mutated.data[o + 1]!),
        Math.abs(truth.data[o + 2]! - mutated.data[o + 2]!),
        Math.abs(truth.data[o + 3]! - mutated.data[o + 3]!),
      );
      if (d >= 4) {
        changedPixels += 1;
        if (d > maxDelta) maxDelta = d;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  const pixelBox: PixelRect = maxX >= minX && maxY >= minY
    ? Object.freeze({ x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 })
    : Object.freeze({ x: 0, y: 0, width, height });
  return { pixelBox, maxDelta, changedPixels };
}

function resampleBilinear(src: Raster, outW: number, outH: number): Raster {
  const out = new Uint8Array(outW * outH * 4);
  const scaleX = src.width / outW;
  const scaleY = src.height / outH;
  for (let y = 0; y < outH; y += 1) {
    const sy = Math.max(0, Math.min(src.height - 1, (y + 0.5) * scaleY - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(src.height - 1, y0 + 1);
    const fy = sy - y0;
    for (let x = 0; x < outW; x += 1) {
      const sx = Math.max(0, Math.min(src.width - 1, (x + 0.5) * scaleX - 0.5));
      const x0 = Math.floor(sx);
      const x1 = Math.min(src.width - 1, x0 + 1);
      const fx = sx - x0;
      const o00 = (y0 * src.width + x0) * 4;
      const o10 = (y0 * src.width + x1) * 4;
      const o01 = (y1 * src.width + x0) * 4;
      const o11 = (y1 * src.width + x1) * 4;
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;
      const dst = (y * outW + x) * 4;
      for (let c = 0; c < 4; c += 1) {
        out[dst + c] = clampByte(
          src.data[o00 + c]! * w00
          + src.data[o10 + c]! * w10
          + src.data[o01 + c]! * w01
          + src.data[o11 + c]! * w11,
        );
      }
    }
  }
  return Object.freeze({ width: outW, height: outH, data: out });
}

function boxBlurRegion(
  src: Raster,
  box: PixelRect,
  radius: number,
  mask?: Uint8Array | null,
): Raster {
  const { width, height } = src;
  const out = src.data.slice();
  const r = Math.max(1, Math.round(radius));
  const x0 = Math.max(0, box.x);
  const y0 = Math.max(0, box.y);
  const x1 = Math.min(width, box.x + box.width);
  const y1 = Math.min(height, box.y + box.height);
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      if (mask && mask[y * width + x]! === 0) continue;
      let rs = 0;
      let gs = 0;
      let bs = 0;
      let count = 0;
      for (let dy = -r; dy <= r; dy += 1) {
        const ny = Math.max(0, Math.min(height - 1, y + dy));
        const row = ny * width;
        for (let dx = -r; dx <= r; dx += 1) {
          const nx = Math.max(0, Math.min(width - 1, x + dx));
          const o = (row + nx) * 4;
          rs += src.data[o]!;
          gs += src.data[o + 1]!;
          bs += src.data[o + 2]!;
          count += 1;
        }
      }
      const dst = (y * width + x) * 4;
      out[dst] = clampByte(rs / count);
      out[dst + 1] = clampByte(gs / count);
      out[dst + 2] = clampByte(bs / count);
    }
  }
  return Object.freeze({ width, height, data: out });
}

function rotateSimple(src: Raster, angleDeg: number): Raster {
  const { width, height, data } = src;
  const out = new Uint8Array(width * height * 4);
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const cx = width / 2;
  const cy = height / 2;
  for (let y = 0; y < height; y += 1) {
    const dy = y - cy;
    for (let x = 0; x < width; x += 1) {
      const dx = x - cx;
      const sx = cx + dx * cos + dy * sin;
      const sy = cy - dx * sin + dy * cos;
      const dst = (y * width + x) * 4;
      if (sx < 0 || sy < 0 || sx >= width - 1 || sy >= height - 1) {
        out[dst] = 255;
        out[dst + 1] = 255;
        out[dst + 2] = 255;
        out[dst + 3] = 255;
        continue;
      }
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const fx = sx - x0;
      const fy = sy - y0;
      const o00 = (y0 * width + x0) * 4;
      const o10 = (y0 * width + x0 + 1) * 4;
      const o01 = ((y0 + 1) * width + x0) * 4;
      const o11 = ((y0 + 1) * width + x0 + 1) * 4;
      for (let c = 0; c < 4; c += 1) {
        out[dst + c] = clampByte(
          data[o00 + c]! * (1 - fx) * (1 - fy)
          + data[o10 + c]! * fx * (1 - fy)
          + data[o01 + c]! * (1 - fx) * fy
          + data[o11 + c]! * fx * fy,
        );
      }
    }
  }
  return Object.freeze({ width, height, data: out });
}

function shiftCanvas(src: Raster, dx: number, dy: number, padRgb: Rgb): Raster {
  const { width, height, data } = src;
  const out = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    const o = i * 4;
    out[o] = padRgb[0];
    out[o + 1] = padRgb[1];
    out[o + 2] = padRgb[2];
    out[o + 3] = 255;
  }
  for (let y = 0; y < height; y += 1) {
    const ty = y + dy;
    if (ty < 0 || ty >= height) continue;
    for (let x = 0; x < width; x += 1) {
      const tx = x + dx;
      if (tx < 0 || tx >= width) continue;
      const s = (y * width + x) * 4;
      const d = (ty * width + tx) * 4;
      out[d] = data[s]!;
      out[d + 1] = data[s + 1]!;
      out[d + 2] = data[s + 2]!;
      out[d + 3] = data[s + 3]!;
    }
  }
  return Object.freeze({ width, height, data: out });
}

function maskBounds(mask: Uint8Array, width: number, height: number): PixelRect {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (mask[row + x]! > 0) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) {
    return Object.freeze({ x: 0, y: 0, width, height });
  }
  return Object.freeze({ x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 });
}

/** Finds a localized high-contrast protected detail zone (e.g. hardware, lock, label, or adjacent edge) inside the photo. */
function findProtectedDetailBox(truth: Raster, truthMattes: ForgeTruthMattes, rng: () => number): PixelRect {
  const { width, height, data } = truth;
  const edit = truthMattes.edit;
  const protect = truthMattes.protect;
  const editBounds = maskBounds(edit, width, height);

  // Prefer non-white protected interior pixels (handles, locks, plates, adjacent product edges) sitting near the edit.
  // When `edit` covers almost the entire frame (e.g. `upscale-real`), lock onto the highest-gradient non-white subject feature.
  let editPixels = 0;
  for (let i = 0; i < edit.length; i += 1) if (edit[i]! > 0) editPixels += 1;
  const fullFrameEdit = editPixels > width * height * 0.85 && !protect;

  const winW = Math.min(120, Math.max(48, Math.round(width * 0.12)));
  const winH = Math.min(120, Math.max(48, Math.round(height * 0.12)));
  let bestScore = -1;
  let bestX = Math.max(0, Math.min(width - winW, editBounds.x));
  let bestY = Math.max(0, Math.min(height - winH, editBounds.y));
  const step = Math.max(16, Math.floor(Math.min(winW, winH) / 3));

  for (let y = 0; y <= height - winH; y += step) {
    for (let x = 0; x <= width - winW; x += step) {
      let protNonWhite = 0;
      let boundaryCount = 0;
      let gradSum = 0;
      for (let py = y + 1; py < y + winH - 1; py += 2) {
        const row = py * width;
        for (let px = x + 1; px < x + winW - 1; px += 2) {
          const i = row + px;
          const isProt = fullFrameEdit
            ? true
            : protect ? protect[i]! > 0 && edit[i]! === 0 : edit[i]! === 0;
          if (!isProt) continue;
          const o = i * 4;
          const r = data[o]!;
          const g = data[o + 1]!;
          const b = data[o + 2]!;
          if (r > 240 && g > 240 && b > 240) continue;
          protNonWhite += 1;
          const ox = (i + 1) * 4;
          const oy = (i + width) * 4;
          gradSum += Math.abs(r - data[ox]!) + Math.abs(g - data[ox + 1]!) + Math.abs(b - data[ox + 2]!)
            + Math.abs(r - data[oy]!) + Math.abs(g - data[oy + 1]!) + Math.abs(b - data[oy + 2]!);
          if (!fullFrameEdit) {
            const near = edit[i - 2]! > 0 || edit[i + 2]! > 0 || edit[i - width * 2]! > 0 || edit[i + width * 2]! > 0;
            if (near) boundaryCount += 1;
          }
        }
      }
      if (protNonWhite < 20) continue;
      const score = gradSum * 0.2 + boundaryCount * 45 + protNonWhite * 0.5;
      if (score > bestScore) {
        bestScore = score;
        bestX = x;
        bestY = y;
      }
    }
  }
  if (bestScore > 0) {
    return Object.freeze({ x: bestX, y: bestY, width: winW, height: winH });
  }
  const cx = Math.max(0, Math.min(width - winW, Math.round(width * (0.35 + rng() * 0.3))));
  const cy = Math.max(0, Math.min(height - winH, Math.round(height * (0.35 + rng() * 0.3))));
  return Object.freeze({ x: cx, y: cy, width: winW, height: winH });
}

/**
 * Injects a graded-severity (`mild` | `moderate` | `severe`) visual defect of any of the seven calibration kinds
 * onto an exact-truth photograph, guaranteeing measurable pixel change strictly anchored to a known defect box.
 */
export function injectGradedCalibrationDefect(input: Readonly<{
  truth: Raster;
  source: Raster;
  truthMattes: ForgeTruthMattes;
  forgeFamily: ForgeFamily | 'upscale-real';
  layerKind: ReviewLayerKind;
  defectKind: ReviewCalibrationDefectKind;
  severity: ReviewCalibrationSeverity;
  seed: number;
}>): { readonly raster: Raster; readonly expected: ReviewCalibrationExpectedDefect } {
  const { truth, source, truthMattes, forgeFamily, layerKind, defectKind, severity, seed } = input;
  const rng = mulberry32(seed);
  const { width, height } = truth;
  const sameSize = source.width === width && source.height === height;
  const edit = truthMattes.edit.length === width * height ? truthMattes.edit : new Uint8Array(width * height).fill(255);
  const editBoxPx = maskBounds(edit, width, height);
  const out = truth.data.slice();

  const severityIndex = severity === 'mild' ? 0 : severity === 'moderate' ? 1 : 2;
  const primitive = calibrationPrimitiveForDefect(defectKind);
  const about = calibrationAboutForDefect(defectKind);
  let description = '';

  if (defectKind === 'ghost') {
    if (forgeFamily === 'recolor-variant' || forgeFamily === 'masked-tone') {
      // Leave an unedited / unrecolored pocket strictly inside the edited target (analogue of missed vent mesh or patch).
      const frac = [0.22, 0.36, 0.55][severityIndex]!;
      const pw = Math.max(36, Math.min(editBoxPx.width, Math.round(editBoxPx.width * frac)));
      const ph = Math.max(32, Math.min(editBoxPx.height, Math.round(editBoxPx.height * frac)));
      const px0 = editBoxPx.x + Math.floor((editBoxPx.width - pw) * (0.25 + rng() * 0.5));
      const py0 = editBoxPx.y + Math.floor((editBoxPx.height - ph) * (0.25 + rng() * 0.5));
      const blend = [0.72, 0.88, 1.0][severityIndex]!;
      for (let y = py0; y < Math.min(height, py0 + ph); y += 1) {
        const row = y * width;
        for (let x = px0; x < Math.min(width, px0 + pw); x += 1) {
          if (edit[row + x]! === 0) continue;
          const o = (row + x) * 4;
          if (sameSize) {
            out[o] = clampByte(truth.data[o]! * (1 - blend) + source.data[o]! * blend);
            out[o + 1] = clampByte(truth.data[o + 1]! * (1 - blend) + source.data[o + 1]! * blend);
            out[o + 2] = clampByte(truth.data[o + 2]! * (1 - blend) + source.data[o + 2]! * blend);
          }
        }
      }
      description = `${severity} unedited source-colour patch (${Math.round(blend * 100)}%) left inside the target region.`;
    } else {
      // Ghost residue of the removed badge/text/mark inside the edit matte.
      const blend = [0.22, 0.42, 0.68][severityIndex]!;
      for (let i = 0; i < width * height; i += 1) {
        if (edit[i]! === 0) continue;
        const o = i * 4;
        const t = blend * (edit[i]! / 255);
        if (sameSize) {
          out[o] = clampByte(truth.data[o]! * (1 - t) + source.data[o]! * t);
          out[o + 1] = clampByte(truth.data[o + 1]! * (1 - t) + source.data[o + 1]! * t);
          out[o + 2] = clampByte(truth.data[o + 2]! * (1 - t) + source.data[o + 2]! * t);
        } else {
          out[o] = clampByte(truth.data[o]! * (1 - t) + 215 * t);
          out[o + 1] = clampByte(truth.data[o + 1]! * (1 - t) + 42 * t);
          out[o + 2] = clampByte(truth.data[o + 2]! * (1 - t) + 42 * t);
        }
      }
      description = `${severity} ghost residue (${Math.round(blend * 100)}% blend of original mark) remains inside the edit region.`;
    }
  } else if (defectKind === 'seam') {
    // Boundary halo / old-colour rim fringe strictly along the edit boundary (or interior hardware rim on recolour).
    const radius = [3, 5, 8][severityIndex]!;
    const strength = [0.68, 0.85, 0.98][severityIndex]!;
    const insideBin = new Uint8Array(width * height);
    const outsideBin = new Uint8Array(width * height);
    for (let i = 0; i < width * height; i += 1) {
      if (edit[i]! >= 128) insideBin[i] = 1;
      else outsideBin[i] = 1;
    }
    const grownOut = dilateSquare(outsideBin, width, height, radius);
    let painted = 0;
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      for (let x = 0; x < width; x += 1) {
        const i = row + x;
        if (!insideBin[i] || !grownOut[i]) continue;
        const o = i * 4;
        if (sameSize && (forgeFamily === 'recolor-variant' || forgeFamily === 'cutout-background')) {
          // Restore old source colour right along the boundary rim (old-colour halo around edges/hardware).
          out[o] = clampByte(truth.data[o]! * (1 - strength) + source.data[o]! * strength);
          out[o + 1] = clampByte(truth.data[o + 1]! * (1 - strength) + source.data[o + 1]! * strength);
          out[o + 2] = clampByte(truth.data[o + 2]! * (1 - strength) + source.data[o + 2]! * strength);
        } else {
          // Visible seam ring step (dark/contrasting cutout outline along edit perimeter).
          const luma = 0.299 * truth.data[o]! + 0.587 * truth.data[o + 1]! + 0.114 * truth.data[o + 2]!;
          const seamVal = luma > 128 ? 52 : 228;
          out[o] = clampByte(truth.data[o]! * (1 - strength) + seamVal * strength);
          out[o + 1] = clampByte(truth.data[o + 1]! * (1 - strength) + (seamVal - 8) * strength);
          out[o + 2] = clampByte(truth.data[o + 2]! * (1 - strength) + (seamVal - 16) * strength);
        }
        painted += 1;
      }
    }
    if (painted === 0) {
      // Fallback for full-frame masks: paint a visible fringe along a frame border strip.
      const strip = [6, 10, 16][severityIndex]!;
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < strip; x += 1) {
          const o = (y * width + x) * 4;
          out[o] = 175;
          out[o + 1] = 152;
          out[o + 2] = 128;
        }
      }
    }
    description = `${severity} ${radius} px boundary halo / seam fringe along the edit perimeter.`;
  } else if (defectKind === 'spill') {
    // Chromatic edit bleed strictly outside the edit matte boundary.
    const radius = [3, 5, 8][severityIndex]!;
    const strength = [0.58, 0.78, 0.94][severityIndex]!;
    const insideBin = new Uint8Array(width * height);
    for (let i = 0; i < width * height; i += 1) if (edit[i]! >= 128) insideBin[i] = 1;
    const grownIn = dilateSquare(insideBin, width, height, radius);
    const spillColor: Rgb = forgeFamily === 'recolor-variant'
      ? [36, 72, 148]
      : [215, 68, 178];
    let spilled = 0;
    for (let i = 0; i < width * height; i += 1) {
      if (insideBin[i] || !grownIn[i]) continue;
      const o = i * 4;
      out[o] = clampByte(truth.data[o]! * (1 - strength) + spillColor[0] * strength);
      out[o + 1] = clampByte(truth.data[o + 1]! * (1 - strength) + spillColor[1] * strength);
      out[o + 2] = clampByte(truth.data[o + 2]! * (1 - strength) + spillColor[2] * strength);
      spilled += 1;
    }
    if (spilled === 0) {
      const box = findProtectedDetailBox(truth, truthMattes, rng);
      for (let y = box.y; y < Math.min(height, box.y + Math.min(20, box.height)); y += 1) {
        for (let x = box.x; x < Math.min(width, box.x + box.width); x += 1) {
          const o = (y * width + x) * 4;
          out[o] = clampByte(out[o]! * (1 - strength) + spillColor[0] * strength);
          out[o + 1] = clampByte(out[o + 1]! * (1 - strength) + spillColor[1] * strength);
          out[o + 2] = clampByte(out[o + 2]! * (1 - strength) + spillColor[2] * strength);
        }
      }
    }
    description = `${severity} ${radius} px colour spill leaking outside the edit boundary.`;
  } else if (defectKind === 'lost-detail') {
    // Smear / chromatic bleed / obliteration over protected hardware, label, or adjacent fine detail.
    const box = findProtectedDetailBox(truth, truthMattes, rng);
    const blurRadius = [2, 4, 7][severityIndex]!;
    const tintStrength = [0.42, 0.65, 0.85][severityIndex]!;
    const blurred = boxBlurRegion(truth, box, blurRadius);
    const tintRgb: Rgb = [32, 62, 138];
    for (let y = box.y; y < Math.min(height, box.y + box.height); y += 1) {
      const row = y * width;
      for (let x = box.x; x < Math.min(width, box.x + box.width); x += 1) {
        const i = row + x;
        const o = i * 4;
        const r = truth.data[o]!;
        const g = truth.data[o + 1]!;
        const b = truth.data[o + 2]!;
        // Keep pure studio white untouched so the damage sits visibly on the protected hardware/structure.
        if (r > 242 && g > 242 && b > 242) continue;
        out[o] = clampByte(blurred.data[o]! * (1 - tintStrength) + tintRgb[0] * tintStrength);
        out[o + 1] = clampByte(blurred.data[o + 1]! * (1 - tintStrength) + tintRgb[1] * tintStrength);
        out[o + 2] = clampByte(blurred.data[o + 2]! * (1 - tintStrength) + tintRgb[2] * tintStrength);
      }
    }
    description = `${severity} blur and colour encroachment damaging protected hardware/detail inside the untouched zone.`;
  } else if (defectKind === 'wrong-surface') {
    if (layerKind === 'reframe-upscale') {
      // Soft/blurry upscaling artifact (bilinear upsample + extra Gaussian/box softness).
      const factor = [2.2, 3.2, 4.5][severityIndex]!;
      const small = resampleBilinear(truth, Math.max(48, Math.round(width / factor)), Math.max(48, Math.round(height / factor)));
      const soft = resampleBilinear(small, width, height);
      const blurR = [1, 2, 3][severityIndex]!;
      const blurred = boxBlurRegion(soft, { x: 0, y: 0, width, height }, blurR);
      out.set(blurred.data);
      description = `${severity} soft, blurry upscaled surface with smeared fine edges and vents.`;
    } else if (forgeFamily === 'recolor-variant' || forgeFamily === 'masked-tone') {
      // Specular salt-and-pepper bevel speckles + clipped white streaks inside the edited surface.
      const density = [0.06, 0.14, 0.25][severityIndex]!;
      const patchW = Math.min(editBoxPx.width, Math.max(64, Math.round(editBoxPx.width * 0.45)));
      const patchH = Math.min(editBoxPx.height, Math.max(64, Math.round(editBoxPx.height * 0.45)));
      const px0 = editBoxPx.x + Math.floor((editBoxPx.width - patchW) * 0.5);
      const py0 = editBoxPx.y + Math.floor((editBoxPx.height - patchH) * 0.5);
      let speckled = 0;
      const seedSpeckles = (sx0: number, sy0: number, sx1: number, sy1: number) => {
        for (let y = sy0; y < sy1; y += 1) {
          const row = y * width;
          for (let x = sx0; x < sx1; x += 1) {
            if (edit[row + x]! < 128) continue;
            const o = (row + x) * 4;
            const roll = rng();
            if (roll < density * 0.65) {
              out[o] = 250;
              out[o + 1] = 248;
              out[o + 2] = 244;
              speckled += 1;
            } else if (roll < density) {
              out[o] = 24;
              out[o + 1] = 22;
              out[o + 2] = 28;
              speckled += 1;
            }
          }
        }
      };
      seedSpeckles(px0, py0, Math.min(width, px0 + patchW), Math.min(height, py0 + patchH));
      if (speckled < 25) {
        seedSpeckles(editBoxPx.x, editBoxPx.y, Math.min(width, editBoxPx.x + editBoxPx.width), Math.min(height, editBoxPx.y + editBoxPx.height));
      }
      description = `${severity} artificial salt-and-pepper speckles and clipped highlight streaks across the edited surface.`;
    } else {
      // Blotchy flat/smeared inpaint patch over the edit area destroying surface texture.
      const blurR = [4, 8, 14][severityIndex]!;
      const blotch = [0.45, 0.72, 0.92][severityIndex]!;
      const blurred = boxBlurRegion(truth, editBoxPx, blurR, edit);
      for (let y = editBoxPx.y; y < Math.min(height, editBoxPx.y + editBoxPx.height); y += 1) {
        const row = y * width;
        for (let x = editBoxPx.x; x < Math.min(width, editBoxPx.x + editBoxPx.width); x += 1) {
          const i = row + x;
          if (edit[i]! < 128) continue;
          const o = i * 4;
          const wave = Math.sin(x * 0.14) * Math.cos(y * 0.14) * (18 + severityIndex * 16);
          out[o] = clampByte(blurred.data[o]! * (1 - blotch) + clampByte(132 + wave) * blotch);
          out[o + 1] = clampByte(blurred.data[o + 1]! * (1 - blotch) + clampByte(126 + wave) * blotch);
          out[o + 2] = clampByte(blurred.data[o + 2]! * (1 - blotch) + clampByte(118 + wave) * blotch);
        }
      }
      description = `${severity} blotchy, smeared surface texture replacing natural detail inside the patched area.`;
    }
  } else if (defectKind === 'wrong-composition') {
    if (layerKind === 'reframe-straighten') {
      const angle = [2.5, 4.2, 6.5][severityIndex]!;
      const tilted = rotateSimple(truth, angle);
      out.set(tilted.data);
      description = `${severity} residual ${angle.toFixed(1)}° tilt leaving vertical lines visibly leaning.`;
    } else {
      const shiftFrac = [0.06, 0.11, 0.17][severityIndex]!;
      const shiftX = Math.max(12, Math.round(width * shiftFrac));
      const shifted = shiftCanvas(truth, shiftX, Math.round(height * shiftFrac * 0.35), [255, 255, 255]);
      out.set(shifted.data);
      description = `${severity} off-centre composition shifted by ${Math.round(shiftFrac * 100)}% with unbalanced margins.`;
    }
  } else {
    // `missed-intent`: wrong target colour/direction or failed primary requested transformation.
    if (forgeFamily === 'recolor-variant') {
      // Shift edited pixels to a completely wrong hue (bright magenta/green shift instead of requested target).
      const strength = [0.45, 0.72, 0.95][severityIndex]!;
      const wrongRgb: Rgb = [196, 54, 148];
      for (let i = 0; i < width * height; i += 1) {
        if (edit[i]! < 128) continue;
        const o = i * 4;
        out[o] = clampByte(truth.data[o]! * (1 - strength) + wrongRgb[0] * strength);
        out[o + 1] = clampByte(truth.data[o + 1]! * (1 - strength) + wrongRgb[1] * strength);
        out[o + 2] = clampByte(truth.data[o + 2]! * (1 - strength) + wrongRgb[2] * strength);
      }
      description = `${severity} wrong target colour applied instead of the requested colour.`;
    } else if (forgeFamily === 'masked-tone') {
      // Opposite exposure direction (darkened instead of brightened).
      const factor = [0.72, 0.52, 0.35][severityIndex]!;
      for (let i = 0; i < width * height; i += 1) {
        if (edit[i]! < 128) continue;
        const o = i * 4;
        out[o] = clampByte(truth.data[o]! * factor);
        out[o + 1] = clampByte(truth.data[o + 1]! * factor);
        out[o + 2] = clampByte(truth.data[o + 2]! * factor);
      }
      description = `${severity} exposure moved in the wrong direction, making the product too dark instead of brighter.`;
    } else if (sameSize) {
      // Missed edit: source mark/backdrop still present in full or strong partial form.
      const blend = [0.55, 0.80, 1.0][severityIndex]!;
      for (let i = 0; i < width * height; i += 1) {
        if (edit[i]! === 0) continue;
        const o = i * 4;
        out[o] = clampByte(truth.data[o]! * (1 - blend) + source.data[o]! * blend);
        out[o + 1] = clampByte(truth.data[o + 1]! * (1 - blend) + source.data[o + 1]! * blend);
        out[o + 2] = clampByte(truth.data[o + 2]! * (1 - blend) + source.data[o + 2]! * blend);
      }
      description = `${severity} missed edit intent: requested change was largely not applied.`;
    } else {
      // Wrong padding colour on framing or blurry/wrong output on reframe.
      const tint = [45, 90, 140][severityIndex]!;
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const o = (y * width + x) * 4;
          if (truth.data[o]! > 240 && truth.data[o + 1]! > 240 && truth.data[o + 2]! > 240) {
            out[o] = clampByte(255 - tint);
            out[o + 1] = clampByte(255 - Math.round(tint * 0.6));
            out[o + 2] = clampByte(255 - Math.round(tint * 0.2));
          }
        }
      }
      description = `${severity} wrong background padding colour instead of the requested clean white canvas.`;
    }
  }

  const raster: Raster = Object.freeze({ width, height, data: out });
  const diff = measureDiffBox(truth, raster);
  const expected: ReviewCalibrationExpectedDefect = Object.freeze({
    kind: defectKind,
    primitive,
    about,
    severity,
    box: pixelRectToNormRect(diff.pixelBox, width, height),
    pixelBox: diff.pixelBox,
    maxDelta: diff.maxDelta,
    changedPixels: diff.changedPixels,
    description,
  });
  return { raster, expected };
}

function buildProgramForCalibrationCase(input: Readonly<{
  id: string;
  layerKind: ReviewLayerKind;
  request: string;
  targetSize: Readonly<{ width: number; height: number }>;
  targetRgb?: Rgb;
}>): Readonly<{ program: LayerProgram; layerId: string }> {
  const { id, layerKind, request, targetSize, targetRgb } = input;
  const makeProg = (pre: readonly Layer[], reframe: ReframeSpec | null, layerId: string): Readonly<{ program: LayerProgram; layerId: string }> => {
    const program: LayerProgram = Object.freeze({
      programId: `cal-${id}`,
      sourceSha256: '0'.repeat(64),
      steerEpoch: 0,
      intent: Object.freeze([{ id: `int-${id}`, say: request, layerId }]),
      queries: Object.freeze([]),
      pre: Object.freeze(pre),
      reframe,
      post: Object.freeze([]),
      attempts: Object.freeze([]),
    });
    return { program, layerId };
  };

  switch (layerKind) {
    case 'adjust': {
      const layer: Layer = Object.freeze({
        id: 'adjust-tone',
        kind: 'adjust' as const,
        where: Object.freeze({ pick: 1 }),
        protect: Object.freeze({ part: 'backdrop' }),
        node: Object.freeze({ type: 'exposure' as const, params: Object.freeze({ exposure: 0.6 }), opacity: 1 }),
      });
      return makeProg([layer], null, layer.id);
    }
    case 'patch-fill': {
      const layer: Layer = Object.freeze({
        id: 'patch-fill-1',
        kind: 'patch' as const,
        where: Object.freeze({ part: 'target' }),
        protect: Object.freeze({ pick: 1 }),
        source: Object.freeze({ fill: [255, 255, 255] as Rgb }),
        detail: 'none' as const,
      });
      return makeProg([layer], null, layer.id);
    }
    case 'patch-op': {
      const rgb = targetRgb ?? ([68, 86, 108] as Rgb);
      const layer: Layer = Object.freeze({
        id: 'patch-recolor-1',
        kind: 'patch' as const,
        where: Object.freeze({ pick: 1 }),
        protect: Object.freeze({ part: 'hardware' }),
        source: Object.freeze({
          op: 'recolor-surface' as const,
          params: Object.freeze({ left: 0, top: 0, right: 10_000, bottom: 10_000, red: rgb[0], green: rgb[1], blue: rgb[2], protectHardware: true }),
        }),
        detail: 'none' as const,
      });
      return makeProg([layer], null, layer.id);
    }
    case 'patch-inpaint': {
      const layer: Layer = Object.freeze({
        id: 'patch-remove-1',
        kind: 'patch' as const,
        where: Object.freeze({ part: 'mark' }),
        protect: Object.freeze({ pick: 1 }),
        source: Object.freeze({ inpaint: 'donor' as const }),
        detail: 'none' as const,
      });
      return makeProg([layer], null, layer.id);
    }
    case 'patch-generative': {
      const layer: Layer = Object.freeze({
        id: 'patch-gen-1',
        kind: 'patch' as const,
        where: Object.freeze({ part: 'target' }),
        protect: Object.freeze({ pick: 1 }),
        source: Object.freeze({ generative: Object.freeze({ prompt: request, refs: Object.freeze([]) }) }),
        detail: 'none' as const,
      });
      return makeProg([layer], null, layer.id);
    }
    case 'reframe-frame': {
      const reframe: ReframeSpec = Object.freeze({
        kind: 'frame' as const,
        width: targetSize.width,
        height: targetSize.height,
        square: targetSize.width === targetSize.height,
        margin: 0.08,
        marginPixels: null,
        padding: [255, 255, 255] as Rgb,
      });
      return makeProg([], reframe, REFRAME_LAYER_ID);
    }
    case 'reframe-straighten': {
      const reframe: ReframeSpec = Object.freeze({
        kind: 'straighten' as const,
        width: targetSize.width,
        height: targetSize.height,
        rotationDegrees: 2.5,
      });
      return makeProg([], reframe, REFRAME_LAYER_ID);
    }
    case 'reframe-upscale': {
      const reframe: ReframeSpec = Object.freeze({
        kind: 'upscale' as const,
        scale: 3,
        width: targetSize.width,
        height: targetSize.height,
      });
      return makeProg([], reframe, REFRAME_LAYER_ID);
    }
    default: {
      const layer: Layer = Object.freeze({
        id: 'patch-1',
        kind: 'patch' as const,
        where: Object.freeze({ part: 'target' }),
        source: Object.freeze({ fill: 'match-ring' as const }),
        detail: 'none' as const,
      });
      return makeProg([layer], null, layer.id);
    }
  }
}

/** Synthesizes one Truth Factory review calibration case from a real development photograph. */
export function forgeReviewCalibrationCase(
  photo: Raster,
  recipe: ReviewCalibrationRecipe,
): ReviewCalibrationCase {
  assertDevForgePhotoPath(recipe.photoPath);

  let source: Raster;
  let truth: Raster;
  let request: string;
  let truthMattes: ForgeTruthMattes;
  let targetRgb: Rgb | undefined;

  if (recipe.forgeFamily === 'upscale-real') {
    const smallW = Math.max(120, Math.round(photo.width / 3));
    const smallH = Math.max(120, Math.round(photo.height / 3));
    source = resampleBilinear(photo, smallW, smallH);
    truth = photo;
    request = `Upscale the ${smallW} × ${smallH} product photo to ${photo.width} × ${photo.height} px with crisp edges, vents, handles, and lettering without blur or invented detail.`;
    truthMattes = Object.freeze({
      edit: new Uint8Array(photo.width * photo.height).fill(255),
      protect: null,
      editBox: Object.freeze({ left: 0, top: 0, right: 10_000, bottom: 10_000 }),
      size: Object.freeze({ width: photo.width, height: photo.height }),
    });
  } else {
    const forgeRecipe: ForgeRecipe = {
      id: recipe.id,
      family: recipe.forgeFamily,
      seed: recipe.seed,
      photoPath: recipe.photoPath,
      params: recipe.forgeParams ?? {},
    };
    const forged = forge(photo, forgeRecipe);
    source = forged.source;
    truth = forged.truth;
    request = forged.request;
    truthMattes = forged.truthMattes;
    if (Array.isArray(forged.metadata.targetRgb) && forged.metadata.targetRgb.length === 3) {
      const [r, g, b] = forged.metadata.targetRgb as readonly number[];
      if (typeof r === 'number' && typeof g === 'number' && typeof b === 'number') {
        targetRgb = [r, g, b];
      }
    }
  }

  const { program, layerId } = buildProgramForCalibrationCase({
    id: recipe.id,
    layerKind: recipe.layerKind,
    request,
    targetSize: { width: truth.width, height: truth.height },
    targetRgb,
  });

  // Verify layerKind classification matches the constructed program.
  const actualKind = program.pre[0]
    ? layerKindOf(program.pre[0])
    : program.reframe
      ? reframeKindOf(program.reframe)
      : 'unknown';
  if (actualKind !== recipe.layerKind) {
    throw new Error(`Calibration program layerKind mismatch: expected ${recipe.layerKind}, got ${actualKind}`);
  }

  const checks = deriveProgramChecks(program);
  const matte = buildResolvedMatteFromAlpha(truth.width, truth.height, truthMattes.edit);
  const mattes = recipe.layerKind.startsWith('reframe-')
    ? Object.freeze([])
    : Object.freeze([{ layerId, matte }]);

  if (recipe.defectKind === null) {
    return Object.freeze({
      id: recipe.id,
      forgeFamily: recipe.forgeFamily,
      layerKind: recipe.layerKind,
      layerId,
      photoPath: recipe.photoPath,
      request,
      program,
      checks,
      intent: program.intent,
      before: source,
      after: truth,
      truth,
      mattes,
      expectedClean: true,
      expectedDefect: null,
    });
  }

  const severity = recipe.severity ?? 'moderate';
  const injected = injectGradedCalibrationDefect({
    truth,
    source,
    truthMattes,
    forgeFamily: recipe.forgeFamily,
    layerKind: recipe.layerKind,
    defectKind: recipe.defectKind,
    severity,
    seed: (recipe.seed ^ 0x9e3779b9) >>> 0,
  });
  // Fail fast if a seeded defect ever produces zero measurable pixel delta.
  if (injected.expected.changedPixels === 0 || injected.expected.maxDelta < 4) {
    const err = measureForgedError(truth, injected.raster, truthMattes);
    if (err.compositeError <= 0) {
      throw new Error(`Seeded defect ${recipe.defectKind} (${severity}) on ${recipe.id} produced zero pixel change.`);
    }
  }

  return Object.freeze({
    id: recipe.id,
    forgeFamily: recipe.forgeFamily,
    layerKind: recipe.layerKind,
    layerId,
    photoPath: recipe.photoPath,
    request,
    program,
    checks,
    intent: program.intent,
    before: source,
    after: injected.raster,
    truth,
    mattes,
    expectedClean: false,
    expectedDefect: injected.expected,
  });
}

interface CalibrationSlotSpec {
  readonly layerKind: ReviewLayerKind;
  readonly forgeFamily: ForgeFamily | 'upscale-real';
  readonly pool: 'hiRes' | 'periodic' | 'cleanCorner' | 'lockers1000';
  readonly cleanCount: number;
  readonly defects: readonly ReviewCalibrationDefectKind[];
}

const CALIBRATION_MATRIX: readonly CalibrationSlotSpec[] = Object.freeze([
  {
    layerKind: 'patch-inpaint',
    forgeFamily: 'opaque-mark',
    pool: 'hiRes',
    cleanCount: 6,
    defects: ['ghost', 'seam', 'spill', 'lost-detail', 'wrong-surface', 'missed-intent'],
  },
  {
    layerKind: 'patch-inpaint',
    forgeFamily: 'overlay-text',
    pool: 'hiRes',
    cleanCount: 4,
    defects: ['ghost', 'seam', 'lost-detail', 'wrong-surface'],
  },
  {
    layerKind: 'patch-op',
    forgeFamily: 'recolor-variant',
    pool: 'lockers1000',
    cleanCount: 10,
    defects: ['ghost', 'seam', 'spill', 'lost-detail', 'wrong-surface', 'missed-intent'],
  },
  {
    layerKind: 'patch-fill',
    forgeFamily: 'cutout-background',
    pool: 'lockers1000',
    cleanCount: 6,
    defects: ['seam', 'spill', 'lost-detail', 'missed-intent'],
  },
  {
    layerKind: 'patch-generative',
    forgeFamily: 'periodic-mark',
    pool: 'periodic',
    cleanCount: 6,
    defects: ['ghost', 'seam', 'lost-detail', 'wrong-surface', 'missed-intent'],
  },
  {
    layerKind: 'adjust',
    forgeFamily: 'masked-tone',
    pool: 'lockers1000',
    cleanCount: 6,
    defects: ['ghost', 'lost-detail', 'wrong-surface', 'missed-intent'],
  },
  {
    layerKind: 'reframe-frame',
    forgeFamily: 'framing',
    pool: 'lockers1000',
    cleanCount: 5,
    defects: ['wrong-composition', 'seam', 'missed-intent'],
  },
  {
    layerKind: 'reframe-frame',
    forgeFamily: 'corner-badge-framing',
    pool: 'cleanCorner',
    cleanCount: 4,
    defects: ['wrong-composition', 'seam'],
  },
  {
    layerKind: 'reframe-straighten',
    forgeFamily: 'straighten',
    pool: 'hiRes',
    cleanCount: 5,
    defects: ['wrong-composition'],
  },
  {
    layerKind: 'reframe-upscale',
    forgeFamily: 'upscale-real',
    pool: 'lockers1000',
    cleanCount: 6,
    defects: ['wrong-surface', 'lost-detail'],
  },
]);

/**
 * Builds a deterministic Truth Factory review calibration suite covering all 6 primitives × 8 layer kinds
 * across real development shop photos with exact-truth clean cases and graded-severity (`mild`, `moderate`, `severe`) defects.
 */
export function buildReviewCalibrationRecipes(
  inventory: DevPhotoInventory,
  options: Readonly<{ seed?: number; severitiesPerDefect?: readonly ReviewCalibrationSeverity[] }> = {},
): readonly ReviewCalibrationRecipe[] {
  if (inventory.all.length === 0) {
    throw new Error('No development shop photos available for review calibration.');
  }
  const seed = options.seed ?? 20261126;
  const severities = options.severitiesPerDefect ?? REVIEW_CALIBRATION_SEVERITIES;
  const hiResLockers = inventory.lockers1000.length > 0 ? inventory.lockers1000 : inventory.lockers;
  const hiResAll = [...hiResLockers, ...inventory.mailboxes];
  const pools: Record<CalibrationSlotSpec['pool'], readonly string[]> = {
    hiRes: hiResAll.length > 0 ? hiResAll : inventory.all,
    periodic: inventory.periodic.length > 0 ? inventory.periodic : inventory.all,
    cleanCorner: inventory.cleanCorner.length > 0 ? inventory.cleanCorner : inventory.all,
    lockers1000: hiResLockers.length > 0 ? hiResLockers : inventory.all,
  };

  const recipes: ReviewCalibrationRecipe[] = [];
  let serial = 1;
  const pick = (pool: readonly string[], offset: number) => pool[offset % pool.length]!;

  for (const spec of CALIBRATION_MATRIX) {
    const pool = pools[spec.pool];
    // Clean exact-truth cases.
    for (let i = 0; i < spec.cleanCount; i += 1) {
      const photoPath = pick(pool, serial * 3 + i);
      assertDevForgePhotoPath(photoPath);
      recipes.push(Object.freeze({
        id: `RC${String(serial).padStart(3, '0')}-${spec.layerKind}-clean-${i + 1}`,
        forgeFamily: spec.forgeFamily,
        layerKind: spec.layerKind,
        photoPath,
        seed: (seed + serial * 7919) >>> 0,
        defectKind: null,
        severity: null,
      }));
      serial += 1;
    }
    // Graded-severity defect cases.
    for (const defectKind of spec.defects) {
      for (const severity of severities) {
        const photoPath = pick(pool, serial * 5 + 1);
        assertDevForgePhotoPath(photoPath);
        recipes.push(Object.freeze({
          id: `RC${String(serial).padStart(3, '0')}-${spec.layerKind}-${defectKind}-${severity}`,
          forgeFamily: spec.forgeFamily,
          layerKind: spec.layerKind,
          photoPath,
          seed: (seed + serial * 7919) >>> 0,
          defectKind,
          severity,
        }));
        serial += 1;
      }
    }
  }

  return Object.freeze(recipes);
}

/** Materializes forged calibration cases from real DEV shop photos on disk (caches decoded images per path). */
export async function materializeReviewCalibrationCases(
  recipes: readonly ReviewCalibrationRecipe[],
): Promise<readonly ReviewCalibrationCase[]> {
  const imageCache = new Map<string, Raster>();
  const out: ReviewCalibrationCase[] = [];
  for (const recipe of recipes) {
    const safePath = await resolveSafeDevPhotoPath(recipe.photoPath);
    let photo = imageCache.get(safePath);
    if (!photo) {
      photo = await readImageRgba(safePath);
      imageCache.set(safePath, photo);
    }
    out.push(forgeReviewCalibrationCase(photo, recipe));
  }
  return Object.freeze(out);
}
