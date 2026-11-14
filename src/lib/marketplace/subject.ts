/**
 * Subject-presence evidence: the numbers that tell a real product cutout from
 * an empty, inverted or wrong one.
 *
 * Background, fill, size, centre and shadow pass by construction once the
 * layout has run, so they cannot notice that the matte holds the backdrop
 * instead of the product. These measurements can: how much of the source
 * frame the matte touches, how much of the source it covers, how far the
 * layout enlarged it, and whether the segmentation stage trusted its own mask.
 *
 * The same polarity test (`maskSanity`) is used by the batch CLI to choose
 * between mask candidates and by the checker, so a mask the segmenter would
 * have rejected cannot pass the checker.
 */
import { srgb8ToLabInto } from '@/lib/automation/agent/agentColorDifference';

import { alphaExtent } from './layout';
import { squaredDistanceTransform } from './morphology';
import { assertPlane, type Size } from './types';

/**
 * A matte touching more than this fraction of the source's outermost pixel
 * ring is not a product: it is the backdrop, or the product is inverted.
 * Calibrated 2026-11-06 on the 49 ABO pack shots (white flood masks touch at
 * most 0.102 of the ring, boots standing on the frame edge) against the bad
 * SAM masks of run 20261106T010354 (0.25 to 0.77).
 */
export const MASK_BORDER_CONTACT_MAX = 0.2;
/**
 * A matte covering more than this fraction of the source frame is the frame,
 * not a product. The largest ABO product covers 0.816 of its frame
 * (abo_kitchen_71CxUHc-4iL); the white-path mask that kept a whole pink photo
 * (ov_wine-glass_f1b791cf) covered 0.894.
 */
export const MASK_COVERAGE_MAX = 0.85;
/** Below this coverage the mask is specks, not a product. */
export const MASK_COVERAGE_MIN = 0.002;

export type SegmentationStatus = 'ok' | 'uncertain';

export interface MaskSanity {
  /** Fraction of the outermost one-pixel ring where the mask is on. */
  readonly borderContact: number;
  /** Fraction of the frame where the mask is on. */
  readonly coverage: number;
  readonly sane: boolean;
  /** Why the mask is not sane; `null` when it is. */
  readonly reason: string | null;
}

/** `on(i)` says whether pixel `i` belongs to the product. */
function measureOn(on: (index: number) => boolean, size: Size): { borderContact: number; coverage: number } {
  const { width: W, height: H } = size;
  let ring = 0, touching = 0, covered = 0;
  for (let y = 0; y < H; y += 1) {
    const edgeRow = y === 0 || y === H - 1;
    for (let x = 0; x < W; x += 1) {
      const i = y * W + x, hit = on(i);
      if (hit) covered += 1;
      if (edgeRow || x === 0 || x === W - 1) { ring += 1; if (hit) touching += 1; }
    }
  }
  return { borderContact: ring ? touching / ring : 0, coverage: covered / (W * H) };
}

export function judgeMaskSanity(borderContact: number, coverage: number): MaskSanity {
  let reason: string | null = null;
  if (coverage < MASK_COVERAGE_MIN) reason = `mask covers ${coverage.toFixed(4)} of the frame (< ${MASK_COVERAGE_MIN.toString()})`;
  else if (coverage > MASK_COVERAGE_MAX) reason = `mask covers ${coverage.toFixed(3)} of the frame (> ${MASK_COVERAGE_MAX.toString()})`;
  else if (borderContact > MASK_BORDER_CONTACT_MAX) reason = `mask touches ${borderContact.toFixed(3)} of the frame border (> ${MASK_BORDER_CONTACT_MAX.toString()})`;
  return { borderContact, coverage, sane: reason === null, reason };
}

/** Polarity test for an alpha8 mask (`>= 128` is product) on its own grid. */
export function maskSanity(mask: ArrayLike<number>, size: Size): MaskSanity {
  assertPlane(mask, size, 'Mask');
  const { borderContact, coverage } = measureOn((i) => mask[i]! >= 128, size);
  return judgeMaskSanity(borderContact, coverage);
}

/** What the caller knows about the subject on the source grid; the checker judges it. */
export interface SourceSubjectEvidence {
  readonly separation?: { readonly retainedComponents: number; readonly removedPixels: number };
  /**
   * Fraction of the source's outermost pixel ring where the final matte is
   * `>= 0.5`; `null` when the frame is not a photograph's edge (an alpha input).
   */
  readonly borderContact: number | null;
  /** Fraction of the source frame where the final matte is `>= 0.5`. */
  readonly coverage: number;
  /** Longest side of the matte's 0.5 extent, in source pixels. */
  readonly subjectLongestPx: number;
  /** Canvas pixels per source pixel (the layout scale). Above 1 the product was enlarged. */
  readonly enlargement: number;
  readonly segmentation: { readonly status: SegmentationStatus; readonly reason: string | null };
  /**
   * Whether the matte outlines an object or cuts a piece out of texture
   * (`measureSubjectContrast`). `null` when the caller did not pass the source
   * pixels; the checker then warns that it was not measured.
   */
  readonly contrast?: SubjectContrast | null;
}

/**
 * Does the matte outline an object, or cut a fragment out of texture?
 *
 * Measured on a copy of the source reduced (box average) to at most
 * `CONTRAST_GRID` pixels on its long side:
 * - `edgeRatio`: the mean Sobel gradient of L* on the matte outline, divided
 *   by (1 + the mean gradient in a ring 3 px to max(6, 10 % of the subject)
 *   outside it). A product's outline is a stronger edge than whatever surrounds
 *   it; a fragment of wood grain, brick or a room is cut along edges no
 *   stronger than the texture around them (ratio near or below 1).
 * - `colourOverlap`: the Bhattacharyya coefficient of the coarse L*a*b*
 *   histograms (8 × 8 × 8) inside the matte (3 px in) and in that ring. 1 means
 *   the subject is made of the same colours as its surroundings.
 * - `ringGradient`: the ring's mean gradient, so a flat backdrop (a white
 *   studio sweep, where a white product legitimately matches it) can be told
 *   from textured surroundings.
 */
export interface SubjectContrast {
  /** False when the matte is too small or too close to the frame to measure; the other values are then 0. */
  readonly measured: boolean;
  readonly edgeRatio: number;
  readonly boundaryGradient: number;
  readonly ringGradient: number;
  readonly colourOverlap: number;
}

/** Long side of the reduced grid the contrast is measured on. */
export const CONTRAST_GRID = 512;
const CONTRAST_INSIDE_PX = 3;
const CONTRAST_RING_MIN_PX = 3;
const CONTRAST_RING_FLOOR_PX = 6;
const CONTRAST_RING_FRACTION = 0.1;
const CONTRAST_OUTLINE_PX = 1.5;
const CONTRAST_MIN_SAMPLES = 20;
const NOT_MEASURED: SubjectContrast = Object.freeze({ measured: false, edgeRatio: 0, boundaryGradient: 0, ringGradient: 0, colourOverlap: 0 });

/** Sobel gradient magnitude of a plane, mirroring the edge pixel at the frame (SciPy `mode="reflect"`). */
function sobelMagnitude(plane: Float64Array, width: number, height: number): Float64Array {
  const at = (x: number, y: number): number => plane[Math.min(height - 1, Math.max(0, y)) * width + Math.min(width - 1, Math.max(0, x))]!;
  const out = new Float64Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const gx = (at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1)) - (at(x - 1, y - 1) + 2 * at(x - 1, y) + at(x - 1, y + 1));
      const gy = (at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1)) - (at(x - 1, y - 1) + 2 * at(x, y - 1) + at(x + 1, y - 1));
      out[y * width + x] = Math.hypot(gx, gy);
    }
  }
  return out;
}

function labBin(l: number, a: number, b: number): number {
  const q = (value: number): number => Math.min(7, Math.max(0, Math.floor(value)));
  return q((l / 100) * 8) * 64 + q((a + 64) / 16) * 8 + q((b + 64) / 16);
}

/** See `SubjectContrast`. `rgba` is the source (straight alpha ignored), `alpha` the final matte, both on the source grid. */
export function measureSubjectContrast(rgba: Uint8Array, alpha: ArrayLike<number>, size: Size): SubjectContrast {
  assertPlane(alpha, size, 'Alpha');
  if (rgba.length !== size.width * size.height * 4) throw new RangeError('Source must be RGBA on the matte grid.');
  const k = Math.max(1, Math.ceil(Math.max(size.width, size.height) / CONTRAST_GRID));
  const W = Math.floor(size.width / k), H = Math.floor(size.height / k), N = W * H;
  if (W < 3 || H < 3) return NOT_MEASURED;
  const lightness = new Float64Array(N), bins = new Uint16Array(N), on = new Uint8Array(N), off = new Uint8Array(N);
  const lab = new Float64Array(3), area = k * k;
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let dy = 0; dy < k; dy += 1) {
        for (let dx = 0; dx < k; dx += 1) {
          const i = (y * k + dy) * size.width + x * k + dx;
          r += rgba[i * 4]!; g += rgba[i * 4 + 1]!; b += rgba[i * 4 + 2]!; a += alpha[i]!;
        }
      }
      const i = y * W + x;
      srgb8ToLabInto(Math.round(r / area), Math.round(g / area), Math.round(b / area), lab);
      lightness[i] = lab[0]!;
      bins[i] = labBin(lab[0]!, lab[1]!, lab[2]!);
      on[i] = a / area >= 0.5 ? 1 : 0;
      off[i] = on[i] ? 0 : 1;
    }
  }
  // Squared distance from each pixel to the nearest product (outside it) and to the nearest non-product (inside it).
  const toProduct = squaredDistanceTransform(on, W, H), toBackground = squaredDistanceTransform(off, W, H);
  let minX = W, minY = H, maxX = -1, maxY = -1;
  for (let i = 0; i < N; i += 1) {
    if (!on[i]) continue;
    const x = i % W, y = (i - x) / W;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  if (maxX < 0) return NOT_MEASURED;
  const ring = Math.max(CONTRAST_RING_FLOOR_PX, CONTRAST_RING_FRACTION * (Math.max(maxX - minX, maxY - minY) + 1));
  const gradient = sobelMagnitude(lightness, W, H);
  const inside = new Float64Array(512), around = new Float64Array(512);
  let insideCount = 0, ringCount = 0, ringSum = 0, outlineCount = 0, outlineSum = 0;
  for (let i = 0; i < N; i += 1) {
    const dIn = on[i] ? Math.sqrt(toBackground[i]!) : 0, dOut = on[i] ? 0 : Math.sqrt(toProduct[i]!);
    if ((dOut > 0 && dOut <= CONTRAST_OUTLINE_PX) || (dIn > 0 && dIn <= CONTRAST_OUTLINE_PX)) { outlineSum += gradient[i]!; outlineCount += 1; }
    if (dOut >= CONTRAST_RING_MIN_PX && dOut <= ring) { ringSum += gradient[i]!; ringCount += 1; around[bins[i]!] += 1; }
    if (dIn >= CONTRAST_INSIDE_PX) { insideCount += 1; inside[bins[i]!] += 1; }
  }
  if (insideCount < CONTRAST_MIN_SAMPLES || ringCount < CONTRAST_MIN_SAMPLES || outlineCount === 0) return NOT_MEASURED;
  let overlap = 0;
  for (let bin = 0; bin < 512; bin += 1) overlap += Math.sqrt((inside[bin]! / insideCount) * (around[bin]! / ringCount));
  const boundaryGradient = outlineSum / outlineCount, ringGradient = ringSum / ringCount;
  return { measured: true, edgeRatio: boundaryGradient / (ringGradient + 1), boundaryGradient, ringGradient, colourOverlap: overlap };
}

/** Measures the final source-grid matte for the checker. */
export function measureSourceSubject(
  alpha: ArrayLike<number>,
  size: Size,
  enlargement: number,
  segmentation: SourceSubjectEvidence['segmentation'],
  /** The source RGBA on the same grid; without it the contrast is not measured (`contrast: null`). */
  sourceRgba?: Uint8Array,
): SourceSubjectEvidence {
  assertPlane(alpha, size, 'Alpha');
  const { borderContact, coverage } = measureOn((i) => alpha[i]! >= 0.5, size);
  const extent = alphaExtent(alpha, size);
  return {
    borderContact,
    coverage,
    subjectLongestPx: extent ? Math.max(extent.width, extent.height) : 0,
    enlargement,
    segmentation,
    contrast: sourceRgba ? measureSubjectContrast(sourceRgba, alpha, size) : null,
  };
}
