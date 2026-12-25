import type { Compositor } from '@/engine/Compositor';
import { documentSelectionToSource } from '@/lib/layer/layerTransform';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';

/** Paste Into: the pasted layer with the selection as its mask. The mask is made with the layer, so both are one Undo step. */
export function maskedToSelection(layer: Layer, document: Document, compositor: Compositor): Layer {
  if (!document.selection?.bounds) return layer;
  const masked: Layer = { ...layer, hasMask: true, maskEnabled: true, maskLinked: false };
  const { data, height, width } = documentSelectionToSource(document.selection, masked);
  compositor.createMask(masked, 1);
  compositor.uploadMaskDataTopDown(layer.id, width, height, data);
  return masked;
}
