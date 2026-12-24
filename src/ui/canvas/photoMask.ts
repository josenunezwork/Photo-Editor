import type { Compositor } from '@/engine/Compositor';
import { layerMaskEditLockedReason } from '@/lib/layer/layerMaskActions';
import { BACKGROUND_REPLACEMENT_COPY as COPY } from '@/lib/selection/backgroundReplacementCopy';
import { layerShowsInSelection, maskedPhotoLayer, photoMaskTarget } from '@/lib/selection/photoLayers';
import type { PhotoMaskTarget } from '@/lib/selection/photoMaskLayers';
import type { Document } from '@/model/Document';
import { activeLayerOf, type Layer } from '@/model/Layer';
import type { Selection } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';

type Refuse = (message: string, kind: 'refused') => void;

/** Mean difference per channel, of 255: a retouched copy stays under it, another photo does not. */
const COPY_DIFFERENCE = 12;

/** Whether two layers show the same photo in the same place, as a layer and its duplicate do. */
function showSamePicture(renderer: Compositor, a: Layer, b: Layer): boolean {
  const frame = ({ offset, quad, rotation, size }: Layer) => JSON.stringify([offset.x, offset.y, size.w, size.h, rotation, quad ?? null]);
  if (frame(a) !== frame(b)) return false;
  const first = renderer.readLayerSampleSrgb(a, 64)?.pixels, second = renderer.readLayerSampleSrgb(b, 64)?.pixels;
  if (!first || !second || first.data.length !== second.data.length) return false;
  let difference = 0;
  for (let at = 0; at < first.data.length; at += 1) difference += Math.abs(first.data[at]! - second.data[at]!);
  return difference / first.data.length < COPY_DIFFERENCE;
}

/** The part of the document that shows the subject, or null after saying why it cannot be masked. */
export function findPhotoMaskTarget(document: Document, subject: Selection, renderer: Compositor | null, refuse: Refuse): PhotoMaskTarget | null {
  const found = photoMaskTarget(document, subject, COPY.group, (a, b) => renderer !== null && showSamePicture(renderer, a, b));
  if (found.status === 'ready') return found.target;
  refuse(found.status === 'locked' ? COPY.locked(found.name) : COPY.noPhoto, 'refused');
  return null;
}

/** The photo when it is already cut out: `undefined` when it is not, null after saying that its lock is in the way. */
export function findCutOutPhoto(document: Document, refuse: Refuse): PhotoMaskTarget | null | undefined {
  const layer = maskedPhotoLayer(document);
  if (!layer) return undefined;
  if (!layerMaskEditLockedReason(document, layer)) return { layer, document, copiesBelow: [] };
  refuse(COPY.locked(layer.name), 'refused');
  return null;
}

/**
 * Add Mask from the bars on the photo promises to hide the rest of the photo. When the selected layer shows nothing in
 * the selection, its mask would hide nothing, so the photo's own layer gets it. False when the selected layer is right.
 */
export function maskPhotoToSelection(renderer: Compositor | null, refuse: Refuse): boolean {
  const { document, resourceBridge, replaceLayerBackground } = useEditorStore.getState();
  const active = activeLayerOf(document);
  if (!document?.selection?.bounds || !resourceBridge || active?.type !== 'raster' || layerShowsInSelection(document, active.id, document.selection)) return false;
  const target = findPhotoMaskTarget(document, document.selection, renderer, refuse);
  if (target && !replaceLayerBackground(document, resourceBridge, document.selection, null, target, COPY.maskHistory)) refuse(COPY.unavailable, 'refused');
  return true;
}
