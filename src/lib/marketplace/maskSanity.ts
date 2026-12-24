/**
 * Mask polarity: whether a matte holds a product rather than the backdrop or specks.
 *
 * Split from `subject.ts` so the local-segmentation cutout (`plainBackgroundCutout.ts`) can apply the
 * same test without statically importing the batch chunk; `subject.ts` re-exports every name here.
 */
import type { Size } from './types';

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
/**
 * The ceiling for a product that fills its frame yet stands free of it on a studio backdrop (a cloth laid flat covered
 * 0.869). A flood that kept the backdrop reaches the frame, or leaves too little of it: the least on record left 0.106.
 */
export const FREE_STANDING_COVERAGE_MAX = 0.88;
/** Below this coverage the mask is specks, not a product. */
export const MASK_COVERAGE_MIN = 0.002;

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
export function measureOn(on: (index: number) => boolean, size: Size): { borderContact: number; coverage: number } {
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

/** `sanity` for a mask on a plain studio backdrop: a large product clear of every frame edge gets the higher ceiling. */
export function judgeOnStudioBackdrop(sanity: MaskSanity): MaskSanity {
  return sanity.borderContact === 0 && sanity.coverage > MASK_COVERAGE_MAX && sanity.coverage <= FREE_STANDING_COVERAGE_MAX
    ? { ...sanity, sane: true, reason: null } : sanity;
}

/** Polarity test for an alpha8 mask (`>= 128` is product) on its own grid. */
export function maskSanity(mask: ArrayLike<number>, size: Size): MaskSanity {
  // The plane check `assertPlane` makes, inline so this module imports no batch runtime code.
  if (mask.length !== size.width * size.height) throw new RangeError('Mask must hold one value per pixel.');
  const { borderContact, coverage } = measureOn((i) => mask[i]! >= 128, size);
  return judgeMaskSanity(borderContact, coverage);
}
