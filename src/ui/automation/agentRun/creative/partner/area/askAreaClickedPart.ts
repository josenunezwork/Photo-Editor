import {
  clearDroppedMaskCells,
  keepClickedMaskPart,
  MASK_PART_CLICK_REACH,
  MASK_PART_GRID_EDGE,
  maskGridDistance,
} from '@/lib/selection/clickedMaskPart';
import type { AskAreaPoint } from './askAreaBrushRaster';

/**
 * How one Point click's mask is cut down to the object under the click (delegated to `clickedMaskPart.ts`), and how
 * much of the photo a mark covers for Ask's Send warning.
 */
export const ASK_AREA_PART_GRID_EDGE = MASK_PART_GRID_EDGE;
export const ASK_AREA_PART_CLICK_REACH = MASK_PART_CLICK_REACH;
/** Above this share of the photo a mark is said to cover most of it, before Send. */
export const ASK_AREA_MOSTLY_PHOTO = 0.5;

export const askAreaGridDistance = maskGridDistance;
export const clearDroppedAskAreaCells = clearDroppedMaskCells;

/**
 * A Point mark (document-sized, 0..1) cut down to the connected part under `click` (document pixels): every other
 * separate part is cleared with its feather ramp. The mask comes back unchanged (the same array) when it is one part,
 * or when no part lies under or right beside the click. `dropped` counts the grid cells cleared.
 */
export function keepClickedAskAreaPart(mask: Float32Array, docWidth: number, docHeight: number, click: AskAreaPoint): { mask: Float32Array; dropped: number } {
  const { mask: next, dropped } = keepClickedMaskPart(mask, docWidth, docHeight, click);
  return { mask: next, dropped };
}

const coverageByMask = new WeakMap<Float32Array, number>();

/** Share of the photo a mark covers (pixels at one half or more). Remembered per mask, which is never edited in place. */
export function askAreaMarkCoverage(mask: Float32Array): number {
  const known = coverageByMask.get(mask);
  if (known !== undefined) return known;
  let n = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i]! >= 0.5) n++;
  const share = mask.length ? n / mask.length : 0;
  coverageByMask.set(mask, share);
  return share;
}

/** The mark covers most of the photo, so Ask says so before Send. */
export function askAreaMarkCoversMostOfPhoto(mask: Float32Array | null): boolean {
  return mask !== null && askAreaMarkCoverage(mask) > ASK_AREA_MOSTLY_PHOTO;
}
