import type { MarkRemovalPatch } from '@/lib/automation/agent/creativePartner/markRemovalPatch';
import { MARK_REMOVAL_LAYER_NAME } from '@/lib/layer/photoPatch';
import { addLayer, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';

export function markRemovalLayer(patch: MarkRemovalPatch) {
  return createRasterLayer({ name: MARK_REMOVAL_LAYER_NAME, width: patch.width, height: patch.height,
    offset: { x: patch.x, y: patch.y } });
}

export function addMarkRemovalLayer(document: Document, layer: ReturnType<typeof markRemovalLayer>): Document {
  return { ...addLayer(document, layer), activeLayerId: document.activeLayerId, revision: document.revision };
}
