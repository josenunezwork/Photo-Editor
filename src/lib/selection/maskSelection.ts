import type { ReadbackPixels } from '@/engine/CompositorReadback';
import { sourceSelectionToDocumentOwned, type RasterLayerGeometry } from '@/lib/layer/layerTransform';
import { combineSelectionsOwned, createSelectionFromNormalizedMask, type Selection, type SelectionCombineMode } from '@/model/Selection';
import { ensureSelectionBlockSummary, type SelectionBlockSummary } from '@/model/selectionBlockSummary';

export interface MaskSelectionRequest {
  pixels: ReadbackPixels;
  geometry: RasterLayerGeometry;
  width: number;
  height: number;
  current: Selection | null;
  mode?: SelectionCombineMode;
}

export type PreparedMaskSelection = {
  selection: Selection | null;
  summary?: SelectionBlockSummary;
} | 'empty';

export function buildMaskSelection(request: MaskSelectionRequest): PreparedMaskSelection {
  const { pixels, geometry, width, height, current, mode } = request;
  const coverage = new Float32Array(pixels.width * pixels.height);
  for (let index = 0; index < coverage.length; index += 1) {
    coverage[index] = (pixels.data[index * 4] ?? 0) / 255;
  }
  const source = createSelectionFromNormalizedMask(pixels.width, pixels.height, coverage);
  const mapped = sourceSelectionToDocumentOwned(source, geometry, { width, height });
  // The unqualified menu command preserves any existing selection when the mask has no canvas coverage.
  if (!mapped.bounds && mode === undefined) return 'empty';

  const selection = combineSelectionsOwned(current, mapped, mode ?? 'replace', width, height);
  return { selection, summary: selection ? ensureSelectionBlockSummary(selection) : undefined };
}
