import { cutoutBorderStatistics } from '@/lib/marketplace/cutoutDetails';
import { sampleStudioSweepAt, type StudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';

export interface SubjectCutoutQuality {
  readonly unsupportedEdgeFraction: number;
  readonly missingSubjectFraction: number;
  readonly backgroundLikeInteriorFraction: number;
}

export const STUDIO_GLASS_MIN_RIM_AGREEMENT = 0.82;
export const STUDIO_GLASS_MAX_BACKGROUND_RESIDUAL = 2.5;

/** Measures evidence for the matte without repairing it or changing any source pixels. */
export function measureSubjectCutoutQuality(width: number, height: number, rgba: Uint8Array, alpha: Uint8Array): SubjectCutoutQuality {
  const scale = Math.min(1, 384 / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
  const photo = new Uint8Array(w * h * 4), mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const source = Math.min(height - 1, Math.floor((y + .5) * height / h)) * width
      + Math.min(width - 1, Math.floor((x + .5) * width / w));
    const i = y * w + x;
    mask[i] = alpha[source]!;
    for (let c = 0; c < 4; c++) photo[i * 4 + c] = rgba[source * 4 + c]!;
  }
  const background = cutoutBorderStatistics({ width: w, height: h, data: photo });
  const distance = (a: number, b: number): number => Math.hypot(photo[a * 4]! - photo[b * 4]!,
    photo[a * 4 + 1]! - photo[b * 4 + 1]!, photo[a * 4 + 2]! - photo[b * 4 + 2]!);
  const backgroundDistance = (i: number): number => background ? Math.hypot(photo[i * 4]! - background.mean[0]!,
    photo[i * 4 + 1]! - background.mean[1]!, photo[i * 4 + 2]! - background.mean[2]!) : Infinity;
  let edges = 0, unsupported = 0, missing = 0, interior = 0, ambiguous = 0;
  for (let y = 4; y < h - 4; y++) for (let x = 4; x < w - 4; x++) {
    const i = y * w + x;
    if (mask[i]! >= 220 && mask[i - 3]! >= 220 && mask[i + 3]! >= 220
      && mask[i - 3 * w]! >= 220 && mask[i + 3 * w]! >= 220) {
      interior++;
      if (backgroundDistance(i) < 24) ambiguous++;
    }
    if (mask[i]! < 128) continue;
    // Compare each contour crossing with the photo along its own normal. Genuine fur, straps and
    // serrated product edges have source contrast; a staircase cut through uniform material does not.
    for (let direction = 0; direction < 4; direction++) {
      const step = direction === 0 ? -1 : direction === 1 ? 1 : direction === 2 ? -w : w;
      if (mask[i + step]! >= 128) continue;
      edges++;
      let contrast = 0;
      // A thin refractive rim can be darker than both sides. Omitting the contour pixel
      // mistakes that source-supported line for a cut through uniform material.
      for (let d = 1; d <= 3; d++) contrast = Math.max(contrast,
        distance(i - step * d, i + step * d), distance(i, i - step * d), distance(i, i + step * d));
      if (contrast < 24) unsupported++;
      if (!background) continue;
      const inside = i - step * 3;
      for (let d = 1; d <= 3; d++) {
        const outside = i + step * d;
        if (mask[outside]! > 32) continue;
        // Missing shoulders and base chips are open to the exterior, so an enclosed-hole test misses them.
        if (backgroundDistance(outside) > 36 && distance(outside, inside) + 18 < backgroundDistance(outside)) missing++;
      }
    }
  }
  return {
    unsupportedEdgeFraction: edges ? unsupported / edges : 1,
    missingSubjectFraction: edges ? missing / (edges * 3) : 0,
    backgroundLikeInteriorFraction: interior ? ambiguous / interior : 0,
  };
}

/** Low contrast is uncertainty, including clear glass whose apparent interior belongs to the backdrop. */
export function subjectCutoutNeedsEdgeCheck(quality: SubjectCutoutQuality): boolean {
  return quality.unsupportedEdgeFraction > .32 || quality.missingSubjectFraction > .08
    || (quality.backgroundLikeInteriorFraction > .20 && quality.unsupportedEdgeFraction > .10);
}

/** A studio rim must cross a local source edge above measured exterior sweep noise. */
export function measureStudioRimAgreement(width: number, height: number, rgba: Uint8Array, alpha: Uint8Array, sweep: StudioSweepField): number {
  // A small area of compression noise can inflate the exterior percentile above the lighting fit’s residual.
  const minimum = Math.max(6, 2.5 * Math.min(sweep.noiseSigma, sweep.fieldRms));
  const steps = [-1, 1, -width, width];
  let supported = 0, crossings = 0;
  for (let y = 4; y < height - 4; y++) for (let x = 4; x < width - 4; x++) {
    const i = y * width + x;
    if (alpha[i]! < 128) continue;
    for (const step of steps) {
      if (alpha[i + step]! >= 128) continue;
      crossings++;
      let gradient = 0;
      for (let d = -2; d <= 1; d++) {
        const from = (i + d * step) * 4, to = from + step * 12;
        for (let c = 0; c < 3; c++) gradient = Math.max(gradient, Math.abs(rgba[from + c]! - rgba[to + c]!));
      }
      if (gradient >= minimum) supported++;
    }
  }
  return crossings ? supported / crossings : 0;
}

/**
 * A rectangular remnant outside the base has a coherent step across its width.
 * Smooth floor falloff may be much darker, but lacks that broad, abrupt return to the sweep.
 */
export function studioBaseHasResidual(width: number, height: number, rgba: Uint8Array, alpha: Uint8Array, sweep: StudioSweepField): boolean {
  let bottom = -1, left = width, right = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (alpha[y * width + x]! < 128) continue;
    bottom = y;
    left = Math.min(left, x); right = Math.max(right, x);
  }
  const backdrop = new Float64Array(3);
  const span = right - left + 1;
  for (let y = bottom + 3; bottom >= 0 && y < Math.min(height - 2, bottom + Math.max(16, span * 0.18)); y++) {
    let stepPixels = 0, square = 0;
    for (let x = left; x <= right; x++) {
      sampleStudioSweepAt(sweep, x, y - 1, backdrop);
      const from = ((y - 1) * width + x) * 4, to = ((y + 1) * width + x) * 4;
      let drop = 0, residual = 0;
      for (let c = 0; c < 3; c++) {
        drop += rgba[to + c]! - rgba[from + c]!;
        residual += backdrop[c]! - rgba[from + c]!;
      }
      if (drop / 3 >= 6 && (residual / 3 > 4 || rgba[to]! >= backdrop[0]! - 2)) {
        stepPixels++;
        square += (drop / 3) ** 2;
      }
    }
    if (stepPixels > span * 0.65 && Math.sqrt(square / span) > 4) return true;
  }
  return false;
}
