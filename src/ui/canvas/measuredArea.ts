import type { Document } from '@/model/Document';
import type { Selection } from '@/model/Selection';

const EVERYWHERE = new Float32Array(0);

/**
 * The whole canvas as an area to measure a layer's tones in. A crop keeps what it cut away on the layer, and the
 * scanner bed round an old print must not count as part of the photo. `selectionSampleWeights` takes an area without
 * data as selected everywhere.
 */
export function canvasArea({ height, width }: Pick<Document, 'height' | 'width'>): Selection {
  return { id: 'canvas', width, height, data: EVERYWHERE, bounds: null, feather: 0 };
}

/** Where the histogram and the Auto commands measure a layer: in the selection, or else on the whole canvas. */
export function measuredArea(document: Document | null): Selection | null {
  return document && (document.selection ?? canvasArea(document));
}
