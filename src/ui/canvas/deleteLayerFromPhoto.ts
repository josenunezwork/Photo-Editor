import { fullResolutionBlockReason } from '@/lib/image/fullResolution';
import { layerHasLockedAncestry, layerMoveCarriesLock } from '@/lib/layer/layerTransform';
import type { ShowNotification } from '@/lib/platform/notifications';
import { layersDeletedText } from '@/lib/shell/layersDeletedText';
import { QUICK_MASK_LAYER_EDIT_REFUSAL } from '@/lib/shell/statusHints';
import { flushPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { expandedLayerTreeIds, operationLayerIdsForRequestedLayer } from '@/state/layerStateHelpers';

import { showDocumentEditSuccess } from './documentEditNotifications';
import { lockedLayerMoveRefusalMessage } from './textEditCopy';

const COPY = {
  noLayer: 'Select a layer first.',
  mask: 'You are editing the mask. Click the layer’s picture in Layers first.',
  directSelect: 'Click a point of the shape first, or delete the shape from its row in Layers.',
  lockedInside: (name: string) => '“' + name + '” holds a locked layer. Unlock that layer first.',
  last: 'This would empty the photo. Delete it from Layers if you mean to.',
} as const;

/** Delete with the keyboard on the photo: the chosen layers go as from their row in Layers, with the same Undo. A locked layer or the
 * last one is refused here, because on the photo no row shows what the key is about to take. */
export function deleteLayerFromPhoto(notify: ShowNotification): void {
  // Settle pending pixels first so Undo of the delete cannot revert them.
  flushPendingRasterCommit();
  const before = useEditorStore.getState();
  const { activeEditTarget, activeTool, document, quickMaskActive, selectedLayerIds } = before;
  if (!document) return;
  const blocked = fullResolutionBlockReason(document.id);
  if (blocked) return notify(blocked, 'info');
  if (quickMaskActive) return notify(QUICK_MASK_LAYER_EDIT_REFUSAL, 'info');
  const layer = document.layers.find(({ id }) => id === document.activeLayerId);
  if (!layer) return notify(COPY.noLayer, 'refused');
  if (activeEditTarget?.kind === 'mask') return notify(COPY.mask, 'refused');
  if (activeTool === 'directSelect' && layer.vector) return notify(COPY.directSelect, 'refused');
  const picked = operationLayerIdsForRequestedLayer(document, selectedLayerIds, layer.id, 'structural');
  const locked = document.layers.find((other) => picked.includes(other.id) && layerMoveCarriesLock(document, other));
  if (locked) return notify(layerHasLockedAncestry(document, locked) ? lockedLayerMoveRefusalMessage(locked) : COPY.lockedInside(locked.name), 'refused');
  const total = expandedLayerTreeIds(document, picked).size;
  if (total === document.layers.length) return notify(COPY.last, 'refused');
  before.deleteActiveLayer();
  showDocumentEditSuccess(notify, layersDeletedText(layer.name, picked.length, total), before);
}
