import type { EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import { patternGrowth } from '@/lib/effect/patternSize';
import { WHOLE_LAYER_FILTER_PARAMS } from '@/lib/wholeLayerFilterParams';
import { activeLayerOf, layerSourceSize } from '@/model/Layer';
import type { Document } from '@/model/Document';

/** Marks a photo action draws at a set number of the photo's own pixels. The other sizes already follow the photo. */
const MARK_SIZES: Readonly<Record<string, readonly string[]>> = {
  crosshatchImage: ['spacing', 'lineWidth'],
  halftoneImage: ['cellSize'],
  inkSketch: ['sigma'],
  stippleImage: ['dotRadius'],
};

/** How much larger marks start on the active layer than on a photo 2000 px wide. */
export function markGrowth(document: Document | null): number {
  const layer = activeLayerOf(document);
  if (!layer) return 1;
  const { h, w } = layerSourceSize(layer);
  return patternGrowth({ height: h, width: w });
}

/** The settings with their marks `growth` times as large, each within its range. */
export function growMarks(method: string, values: EditorCommandParameters, growth: number): EditorCommandParameters {
  const names = MARK_SIZES[method];
  if (!names || growth === 1) return { ...values };
  const grown: Record<string, EditorCommandParameters[string]> = { ...values };
  for (const spec of WHOLE_LAYER_FILTER_PARAMS[method]!.params) {
    const value = values[spec.name];
    if (spec.kind !== 'number' || typeof value !== 'number' || !names.includes(spec.name)) continue;
    const size = Math.min(spec.max, Math.max(spec.min, value * growth));
    grown[spec.name] = spec.integer ? Math.round(size) : Number(size.toFixed(1));
  }
  return grown;
}

/** The settings a photo action starts with on this photo. */
export function filterStartValues(method: string, growth: number): EditorCommandParameters {
  return growMarks(method, WHOLE_LAYER_FILTER_PARAMS[method]?.defaults ?? {}, growth);
}
