/**
 * Decides how a finished whole-layer filter result is written back to the layer.
 *
 * The filter always reads and processes the whole layer at 8 bits, so edge pixels see their real
 * neighbours. Writing the whole 8-bit result back would requantise every stored texel, including
 * 16-bit values and earlier GPU edits outside the selection. With a selection, only the
 * selection's rectangle is written, so everything outside it keeps its exact stored value.
 */
import type { WholeLayerFilterCoverage } from './wholeLayerFilterSelection';
import {
  clampRegionRect,
  regionTileRects,
  regionTilesAreCheaper,
  type PixelRegionRect,
  type TileCaptureRect,
} from './regionTileHistory';

export type WholeLayerFilterUploadPlan =
  /** Today's path: upload and verify the whole layer, keep two full snapshots for history. */
  | { readonly kind: 'full' }
  /**
   * Upload only `rect`. `tiles`: history keeps the changed tiles of `tileRects`. `snapshots`:
   * the tiles would cost more than two full snapshots, so history keeps the snapshots.
   */
  | {
    readonly kind: 'region';
    readonly rect: PixelRegionRect;
    readonly tileRects: readonly TileCaptureRect[];
    readonly history: 'tiles' | 'snapshots';
  };

export interface WholeLayerFilterUploadPlanInput {
  /** The coverage the filter ran with, in layer source pixels. */
  readonly coverage: WholeLayerFilterCoverage;
  /** Layer source size. */
  readonly width: number;
  readonly height: number;
  /** False when the layer or bridge cannot read, upload or capture a sub-rectangle (e.g. a quad layer). */
  readonly regionSupported: boolean;
}

const FULL: WholeLayerFilterUploadPlan = { kind: 'full' };

/** Pure: a selection with a usable rectangle smaller than the layer gives a region plan; anything else the full plan. */
export function planWholeLayerFilterUpload(input: WholeLayerFilterUploadPlanInput): WholeLayerFilterUploadPlan {
  const { coverage, width, height } = input;
  if (!input.regionSupported || coverage === 'whole' || coverage === 'none') return FULL;
  const rect = clampRegionRect(coverage.rect, width, height);
  if (!rect || (rect.x === 0 && rect.y === 0 && rect.w === width && rect.h === height)) return FULL;
  const tileRects = regionTileRects(rect, width, height);
  if (tileRects.length === 0) return FULL;
  return {
    kind: 'region',
    rect,
    tileRects,
    history: regionTilesAreCheaper(tileRects, width, height) ? 'tiles' : 'snapshots',
  };
}

