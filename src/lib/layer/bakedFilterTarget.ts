import { BAKED_FILTER_SOURCE_COPY } from '@/lib/wholeLayerFilterCopy';
import type { Layer } from '@/model/Layer';

/** An edit to the live source would redraw the texture and discard baked pixels. */
export function bakedFilterSourceRefusal(layer: Layer): string | undefined {
  if (layer.text) return BAKED_FILTER_SOURCE_COPY.text;
  if (layer.vector) return BAKED_FILTER_SOURCE_COPY.vector;
  if (layer.smartObject) return BAKED_FILTER_SOURCE_COPY.smartObject;
  return undefined;
}
