import type { PixelRect, Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import { detectUnmaskedSiblings, UNMASKED_SIBLING_COLOR_SIM_MIN, unmaskedSiblingsSearchBox } from './unmaskedSiblings';

/**
 * Removal witness cause 4 as an advisory read: after a clean-up whose matte holds several separate instances (crumbs,
 * specks, the letters of an overlay), instances of the same kind the matte never covered still sit in the draft. The
 * other witness reads look only at and around the matte, so they cannot see them.
 *
 * It reports boxes for the critic's crops and the verification dossier and nothing else: it never makes a draft a
 * defect and never decides a call. On nine saved live crumb clean-ups the unprotected read put half its boxes on the
 * kept spoon's highlights, so the witness runs it only with a protection mask from the caller; with the plan's kept
 * parts masked, 16 of 18 boxes were crumbs still in the result. It stays advisory: a matte broken into thousands of
 * fragments still teaches it a weak signature (the two wrong boxes).
 */

/** Boxes reported per draft: the strongest matches (step x core area). The critic's crop ranker keeps two hotspots. */
export const MISSED_SIBLING_MAX_HOTSPOTS = 2;
/** A matte is a set of instances only with this many components of at least `MISSED_SIBLING_MIN_INSTANCE_PX`. */
export const MISSED_SIBLING_MIN_INSTANCES = 3;
export const MISSED_SIBLING_MIN_INSTANCE_PX = 9;
/** ... and when no single component holds more than this share of the matte's pixels. */
export const MISSED_SIBLING_MAX_DOMINANT_SHARE = 0.5;
/** Each box is grown by this much so a crop shows the instance with its surround. */
export const MISSED_SIBLING_BOX_PAD_PX = 6;

export interface MissedSiblingHotspot {
  /** Box on the input raster grid. */
  readonly box: PixelRect;
  /** Cosine between the match's Lab step and the removed instances' step. */
  readonly score: number;
  readonly threshold: number;
}

export interface MissedSiblingRead {
  readonly hotspots: readonly MissedSiblingHotspot[];
  /** Every matching instance found, not only the boxed ones; 0 when the detector refused or was not run. */
  readonly missed: number;
  /** Removed instances the signature was learned from; 0 when the detector was not run. */
  readonly removed: number;
  /** Why nothing was searched or reported: the detector's refusal, or `not-an-instance-set` before it ran. */
  readonly refusal: string | null;
}

const NONE = (refusal: string | null, removed = 0): MissedSiblingRead =>
  Object.freeze({ hotspots: Object.freeze([]), missed: 0, removed, refusal });

/**
 * Whether the roi alpha (>= 128) is a set of separate instances: at least `MISSED_SIBLING_MIN_INSTANCES` 8-connected
 * components of `MISSED_SIBLING_MIN_INSTANCE_PX` or more, none holding more than `MISSED_SIBLING_MAX_DOMINANT_SHARE`
 * of the matte. An executed single-object matte is not one piece either: fringe and shadow growth leave hundreds of
 * stray fragments beside it (saved live captures: 890 components on one cable, the cable itself 95% of the pixels),
 * and a signature learned from those fragments matches ordinary surface grain.
 */
function isInstanceSet(alpha: Uint8Array, width: number, height: number): boolean {
  const seen = new Uint8Array(alpha.length);
  const stack: number[] = [];
  let total = 0, largest = 0, instances = 0;
  for (let seed = 0; seed < alpha.length; seed += 1) {
    if (seen[seed] || alpha[seed]! < 128) continue;
    let area = 0;
    seen[seed] = 1;
    stack.push(seed);
    while (stack.length) {
      const i = stack.pop()!;
      area += 1;
      const x = i % width, y = (i - x) / width;
      for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= width || yy >= height) continue;
        const j = yy * width + xx;
        if (!seen[j] && alpha[j]! >= 128) { seen[j] = 1; stack.push(j); }
      }
    }
    total += area;
    largest = Math.max(largest, area);
    if (area >= MISSED_SIBLING_MIN_INSTANCE_PX) instances += 1;
  }
  return instances >= MISSED_SIBLING_MIN_INSTANCES && largest <= MISSED_SIBLING_MAX_DOMINANT_SHARE * total;
}

/**
 * Reads a removal draft for same-kind instances outside its matte. A matte that is not a set of instances (an object,
 * a cable, one sticker, with or without stray fragments) returns at once with nothing, so single-object removals pay
 * one pass over the roi alpha.
 */
export function measureMissedSiblings(input: Readonly<{
  before: Raster; draft: Raster; matte: ResolvedMatte;
  /**
   * Frame-sized mask, non-zero = never searched (kept products, protected parts; `missedSiblingProtection.ts`).
   * Asked for only once the matte has passed the instance-set gate.
   */
  protection?: () => Uint8Array | null;
}>): MissedSiblingRead {
  const { before, draft, matte } = input;
  const { roi } = matte;
  const { width, height } = before;
  if (draft.width !== width || draft.height !== height || matte.alpha.length !== roi.width * roi.height
    || roi.x < 0 || roi.y < 0 || roi.x + roi.width > width || roi.y + roi.height > height) return NONE('size-mismatch');
  if (!isInstanceSet(matte.alpha, roi.width, roi.height)) return NONE('not-an-instance-set');
  const removedMatte = new Uint8Array(width * height);
  for (let y = 0; y < roi.height; y += 1) {
    const row = (roi.y + y) * width + roi.x;
    for (let x = 0; x < roi.width; x += 1) if (matte.alpha[y * roi.width + x]! >= 128) removedMatte[row + x] = 1;
  }
  const protectedFrame = input.protection?.() ?? null;
  const result = detectUnmaskedSiblings({
    before, after: draft, removedMatte, maxFindings: MISSED_SIBLING_MAX_HOTSPOTS,
    ...(protectedFrame?.length === width * height ? { protectedMask: protectedFrame } : {}),
    searchBox: unmaskedSiblingsSearchBox(removedMatte, width, height),
  });
  const removed = result.signature?.instances ?? 0;
  if (result.status !== 'measured') return NONE(result.reason, removed);
  const hotspots = result.clusters.map((cluster): MissedSiblingHotspot => {
    const x0 = Math.max(0, Math.floor(cluster.box[0] * width / 10_000) - MISSED_SIBLING_BOX_PAD_PX);
    const y0 = Math.max(0, Math.floor(cluster.box[1] * height / 10_000) - MISSED_SIBLING_BOX_PAD_PX);
    const x1 = Math.min(width, Math.ceil(cluster.box[2] * width / 10_000) + MISSED_SIBLING_BOX_PAD_PX);
    const y1 = Math.min(height, Math.ceil(cluster.box[3] * height / 10_000) + MISSED_SIBLING_BOX_PAD_PX);
    return Object.freeze({ box: Object.freeze({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 }),
      score: cluster.colorSim, threshold: UNMASKED_SIBLING_COLOR_SIM_MIN });
  });
  return Object.freeze({ hotspots: Object.freeze(hotspots), missed: result.missedSiblingCount, removed, refusal: null });
}
