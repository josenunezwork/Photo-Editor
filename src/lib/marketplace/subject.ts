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
import { alphaExtent } from './layout';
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
}

/** Measures the final source-grid matte for the checker. */
export function measureSourceSubject(
  alpha: ArrayLike<number>,
  size: Size,
  enlargement: number,
  segmentation: SourceSubjectEvidence['segmentation'],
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
  };
}
