import type { Document } from '@/model/Document';
import type { Selection } from '@/model/Selection';

const EVERYWHERE = new Float32Array(0);

/**
 * Where a layer's tones are measured for the histogram and the Auto commands: the selection, or else the whole canvas.
 * A crop keeps what it cut away on the layer, and the scanner bed round an old print must not count as part of the
 * photo. `selectionSampleWeights` takes an area without data as selected everywhere.
 */
export function measuredArea(document: Document | null): Selection | null {
  if (!document) return null;
  const { height, selection, width } = document;
  return selection ?? { id: 'canvas', width, height, data: EVERYWHERE, bounds: null, feather: 0 };
}
