/**
 * Keeps a whole-layer filter inside the active selection.
 *
 * The filter itself always runs on the whole layer, so pixels near the selection's edge are computed from their real
 * neighbours; only what is written back is limited. Which filters do this is `clipsToSelection` in
 * wholeLayerFilterParams.ts.
 */
import type { Layer } from '@/model/Layer';
import type { Selection } from '@/model/Selection';
import { WHOLE_LAYER_FILTER_PARAMS } from '@/lib/wholeLayerFilterParams';
import { eraseCoverageForTarget, type SelectionEditCoverage } from './coverage';

/** `whole`: write every pixel. `none`: a selection is active and misses the layer, so there is nothing to change. */
export type WholeLayerFilterCoverage = SelectionEditCoverage | 'whole' | 'none';

/**
 * Explicit caller intent for whether a whole-layer filter may clip to the active selection.
 *
 * The selection belongs to the person at the filter window (`'selection'`), never to a replayed
 * recipe, project batch, agent `apply-photo-action`, or headless `run-editor-command` (`'whole'`).
 */
export type WholeLayerFilterSelectionScope = 'selection' | 'whole';

/** Computes layer coverage for a whole-layer filter given the caller's explicit selection scope. */
export function wholeLayerFilterCoverage(
  method: string,
  selectionScope: WholeLayerFilterSelectionScope,
  layer: Layer,
  size: { readonly width: number; readonly height: number },
  selection: Selection | null,
): WholeLayerFilterCoverage {
  if (selectionScope !== 'selection' || !selection || !WHOLE_LAYER_FILTER_PARAMS[method]?.clipsToSelection) return 'whole';
  const coverage = eraseCoverageForTarget({ layer, kind: 'layer', ...size, offset: { x: 0, y: 0 } }, selection);
  if (!coverage) return 'none';
  const { rect, bytes } = coverage;
  return !bytes && rect.w === size.width && rect.h === size.height ? 'whole' : coverage;
}
