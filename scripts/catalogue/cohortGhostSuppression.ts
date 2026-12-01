import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { squaredDistanceTransform } from '@/lib/marketplace/morphology';
import { maskCrop } from '../engine-eval/removalMaskAtlas';

export interface CohortInk {
  readonly rgb: readonly [number, number, number];
  readonly opacity: number;
}

const MAX_HUE_TANGENT = Math.tan(18 * Math.PI / 180);
const RING_INNER = 2;
const RING_OUTER = 12;
const MIN_RING_SAMPLES = 32;

function percentile(sorted: Float32Array, fraction: number): number {
  const index = (sorted.length - 1) * fraction;
  const low = Math.floor(index);
  return sorted[low]! + (sorted[Math.ceil(index)]! - sorted[low]!) * (index - low);
}

function supportBounds(mask: Uint8Array, width: number, height: number) {
  let left = width, top = height, right = -1, bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!mask[y * width + x]) continue;
      if (x < left) left = x;
      if (y < top) top = y;
      if (x > right) right = x;
      if (y > bottom) bottom = y;
    }
  }
  if (right < 0) return;
  const x = Math.max(0, left - RING_OUTER), y = Math.max(0, top - RING_OUTER);
  return { x, y, width: Math.min(width, right + 1 + RING_OUTER) - x,
    height: Math.min(height, bottom + 1 + RING_OUTER) - y };
}

// Relax the four-connected Dirichlet problem with the opaque exterior held fixed.
function relaxChroma(along: Float32Array, across: Float32Array, unknown: Uint32Array, width: number, height: number) {
  const lastRow = width * (height - 1);
  for (let sweep = 0; sweep < 24; sweep++) {
    const step = sweep % 2 ? -1 : 1;
    let change = 0;
    for (let j = step > 0 ? 0 : unknown.length - 1; j >= 0 && j < unknown.length; j += step) {
      const i = unknown[j]!;
      const x = i % width;
      let sumU = 0, sumV = 0, count = 0;
      if (x) { sumU += along[i - 1]!; sumV += across[i - 1]!; count++; }
      if (x + 1 < width) { sumU += along[i + 1]!; sumV += across[i + 1]!; count++; }
      if (i >= width) { sumU += along[i - width]!; sumV += across[i - width]!; count++; }
      if (i < lastRow) { sumU += along[i + width]!; sumV += across[i + width]!; count++; }
      const nextU = sumU / count, nextV = sumV / count;
      change = Math.max(change, Math.abs(nextU - along[i]!), Math.abs(nextV - across[i]!));
      along[i] = nextU;
      across[i] = nextV;
    }
    if (change < 0.05) break;
  }
}

function unmixChannel(observed: number, pigment: number, opacity: number) {
  // The cohort optics fit estimates ink and transmission in gamma-encoded sRGB.
  return Math.round(Math.max(0, Math.min(255, (observed - opacity * pigment) / (1 - opacity))));
}

/** Undo a measured remnant of registered ink after the existing fill and rail repair. */
export function suppressCatalogueInkGhosts(source: Raster, draft: Raster, permission: Uint8Array,
  ink: CohortInk, protectedPixels?: Uint8Array,
) {
  const started = performance.now();
  const stats = { entered: 1, ringSamples: 0, ringP99: 0, threshold: 0,
    examined: 0, sourceRejected: 0, envelopeRejected: 0, hueRejected: 0,
    residualBefore: 0, residualAfter: 0, corrected: 0 };
  const finish = (raster = draft) => ({ raster, stats: { ...stats, milliseconds: performance.now() - started } });
  const { width, height } = source;
  if (width !== draft.width || height !== draft.height || source.data.length !== width * height * 4
    || draft.data.length !== source.data.length || permission.length !== width * height
    || (protectedPixels && protectedPixels.length !== permission.length)) {
    throw new Error('Ink suppression requires matching source, fill and permission grids.');
  }
  if (!Array.isArray(ink.rgb) || ink.rgb.length !== 3 || !ink.rgb.every(value => Number.isFinite(value) && value >= 0 && value <= 255)
    || !(ink.opacity > 0 && ink.opacity <= 1)) return finish();

  const [r, g, b] = ink.rgb;
  if (r - g <= 2.5 * Math.abs(g - b)) return finish();
  const mean = (r + g + b) / 3;
  const inkChroma = Math.hypot(r - mean, g - mean, b - mean);
  if (inkChroma < 12) return finish();
  const uR = (r - mean) / inkChroma, uG = (g - mean) / inkChroma, uB = (b - mean) / inkChroma;
  const vR = (uG - uB) / Math.sqrt(3), vG = (uB - uR) / Math.sqrt(3);
  const project = (rgb: Uint8Array, offset: number) => uR * (rgb[offset]! - rgb[offset + 2]!)
    + uG * (rgb[offset + 1]! - rgb[offset + 2]!);

  const bounds = supportBounds(permission, width, height);
  if (!bounds) return finish();
  const mask = maskCrop(permission, width, bounds);
  const distances = squaredDistanceTransform(mask, bounds.width, bounds.height);
  const along = new Float32Array(mask.length);
  const across = new Float32Array(mask.length);
  const unknown = new Uint32Array(mask.length);
  const samples = new Float32Array(mask.length);
  let acrossSum = 0, unknownCount = 0;
  for (let y = 0; y < bounds.height; y++) {
    for (let x = 0; x < bounds.width; x++) {
      const i = y * bounds.width + x, p = (bounds.y + y) * width + bounds.x + x;
      const offset = p * 4;
      const distance = distances[i]!;
      // The immediate exterior can still carry JPEG chroma spill from the artwork.
      if (distance <= RING_INNER ** 2 || protectedPixels?.[p] || source.data[offset + 3] !== 255) {
        unknown[unknownCount++] = i;
        continue;
      }
      const chroma = project(source.data, offset);
      along[i] = chroma;
      across[i] = vR * (source.data[offset]! - source.data[offset + 2]!)
        + vG * (source.data[offset + 1]! - source.data[offset + 2]!);
      if (distance <= RING_OUTER ** 2) {
        samples[stats.ringSamples++] = chroma;
        acrossSum += across[i]!;
      }
    }
  }
  if (stats.ringSamples < MIN_RING_SAMPLES) return finish();
  const ring = samples.subarray(0, stats.ringSamples).sort();
  const median = percentile(ring, 0.5);
  stats.ringP99 = percentile(ring, 0.99);
  stats.threshold = Math.max(12, 3.5 * percentile(ring.map(value => Math.abs(value - median)).sort(), 0.5));
  const acrossMean = acrossSum / stats.ringSamples;
  const interior = unknown.subarray(0, unknownCount);
  for (const i of interior) {
    along[i] = median;
    across[i] = acrossMean;
  }
  relaxChroma(along, across, interior, bounds.width, bounds.height);

  const opacityCap = Math.min(0.78, ink.opacity + 0.18);
  let output: Uint8Array | undefined;
  for (let y = 0; y < bounds.height; y++) {
    for (let x = 0; x < bounds.width; x++) {
      const i = y * bounds.width + x, p = (bounds.y + y) * width + bounds.x + x;
      if (mask[i] !== 255 || protectedPixels?.[p]) continue;
      const offset = p * 4;
      if (source.data[offset + 3] !== 255 || draft.data[offset + 3] !== 255) continue;
      stats.examined++;
      const chroma = project(draft.data, offset);
      const residual = chroma > stats.ringP99 + 18;
      stats.residualBefore += Number(residual);
      const target = along[i]!;
      const delta = chroma - target;
      const envelope = Math.max(target, stats.ringP99) + stats.threshold;
      const sourceChroma = project(source.data, offset);
      if (delta <= stats.threshold || target >= inkChroma) continue;
      if (sourceChroma <= target + stats.threshold) {
        stats.sourceRejected += Number(chroma > envelope);
        continue;
      }
      const R = draft.data[offset]!, G = draft.data[offset + 1]!, B = draft.data[offset + 2]!;
      const offAxis = vR * (R - B) + vG * (G - B) - across[i]!;
      const hueMatches = Math.abs(offAxis) <= MAX_HUE_TANGENT * delta && R - G > 2.5 * Math.abs(G - B);
      if (chroma <= envelope || sourceChroma <= envelope) {
        stats.envelopeRejected += Number(hueMatches);
        continue;
      }
      if (!hueMatches) {
        stats.hueRejected++;
        continue;
      }
      const opacity = Math.min(opacityCap, delta / (inkChroma - target));
      const rr = unmixChannel(R, r, opacity), gg = unmixChannel(G, g, opacity), bb = unmixChannel(B, b, opacity);
      if (rr === R && gg === G && bb === B) continue;
      output ??= draft.data.slice();
      output[offset] = rr;
      output[offset + 1] = gg;
      output[offset + 2] = bb;
      stats.corrected++;
      stats.residualAfter += Number(project(output, offset) > stats.ringP99 + 18) - Number(residual);
    }
  }
  stats.residualAfter += stats.residualBefore;
  return finish(output ? { ...draft, data: output } : draft);
}
