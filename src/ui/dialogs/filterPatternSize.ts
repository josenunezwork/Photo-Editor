import type { EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import { PLAIN_EDGE, patternGrowth } from '@/lib/effect/patternSize';
import { WHOLE_LAYER_FILTER_PARAMS } from '@/lib/wholeLayerFilterParams';
import { activeLayerOf, layerSourceSize } from '@/model/Layer';
import type { Document } from '@/model/Document';

/**
 * Where a filter's window starts, instead of its table's defaults: those stay what a recipe or an agent that names no
 * settings gets. Marks are written for a photo 1000 px wide.
 */
const STARTS: Readonly<Record<string, EditorCommandParameters>> = {
  adaptiveEqualize: { clipLimit: 0.8 },
  cannyEdges: { highPercentile: 0.9 },
  dehazeImage: { omega: 0.5, smoothRadius: 24 },
  generateNormalMap: { strength: 3 },
  inkSketch: { epsilon: 0.35, phi: 8 },
  oilPaintImage: { radius: 8 },
  stippleImage: { density: 0.12, dotRadius: 1, iterations: 3 },
  superpixelMosaic: { compactness: 40 },
  surfaceBlur: { radius: 6, rangeSigma: 45 },
  tvDenoise: { iterations: 20, lambda: 4 },
};

/** Sizes measured on the reduced copy a filter works on: its longest edge, and the size as a share of that. */
const COPY_SIZES: Readonly<Record<string, { readonly edge: number; readonly name: string; readonly share: number }>> = {
  lowPolyImage: { edge: 1600, name: 'cellSize', share: 1 / 52 },
  superpixelMosaic: { edge: 2048, name: 'regionSize', share: 1 / 32 },
};

/** Marks a photo action draws at a set number of the photo's own pixels. The other sizes already follow the photo. */
const MARK_SIZES: Readonly<Record<string, readonly string[]>> = {
  cannyEdges: ['sigma'],
  crosshatchImage: ['spacing', 'lineWidth'],
  halftoneImage: ['cellSize'],
  inkSketch: ['sigma'],
  stippleImage: ['dotRadius'],
};

/** How much larger marks start on the active layer than on a photo 1000 px wide. */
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

/** The start before its marks have grown; a preset is laid over it, with pieces that many times the size. */
export function startDefaults(method: string, growth: number, pieces = 1): EditorCommandParameters {
  const copy = COPY_SIZES[method];
  const size = copy && { [copy.name]: Math.max(8, Math.round(Math.min(copy.edge, growth * PLAIN_EDGE) * copy.share * pieces)) };
  return { ...WHOLE_LAYER_FILTER_PARAMS[method]?.defaults, ...STARTS[method], ...size };
}

/** The settings a photo action starts with on this photo. */
export function filterStartValues(method: string, growth: number): EditorCommandParameters {
  return growMarks(method, startDefaults(method, growth), growth);
}
