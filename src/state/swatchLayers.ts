import { layerHasLockedAncestry } from '@/lib/layer/layerTransform';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { shapeWithWords } from '@/model/shapeWithWords';
import { isSizeLineShape } from '@/model/sizeLineIdentity';

import type { useEditorStore } from './editorStore';
import { maskPaintActive } from './slices/workspaceSlice';

type State = Pick<ReturnType<typeof useEditorStore.getState>, 'activeEditTarget' | 'document' | 'quickMaskActive' | 'selectedLayerIds'>;

/** A text or a shape, which has a color of its own to change (size lines change ink together in Measure). */
export const canColor = (document: Document, layer: Layer): boolean => Boolean(layer.text ?? (layer.vector && !isSizeLineShape(layer))) && !layerHasLockedAncestry(document, layer);

/** The selected text and shape layers a swatch colors, a badge by its shape; none while the paint goes into a mask. */
export function layersASwatchColors(state: State): readonly Layer[] {
  const { document, selectedLayerIds } = state;
  if (!document || maskPaintActive(state)) return [];
  const picked = new Set<string | null>([...selectedLayerIds, document.activeLayerId]);
  const inBadge = (layer: Layer) => Boolean(layer.vector) && layer.parentId !== null && picked.has(layer.parentId) && shapeWithWords(document, layer) !== null;
  return document.layers.filter((layer) => (picked.has(layer.id) || inBadge(layer)) && canColor(document, layer));
}
