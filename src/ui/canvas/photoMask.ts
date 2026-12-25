import type { Compositor } from '@/engine/Compositor';
import { byteRgbaToHex } from '@/lib/color/color';
import { layerHasPaint } from '@/lib/layer/layerContentBounds';
import { layerMaskEditLockedReason } from '@/lib/layer/layerMaskActions';
import { BACKGROUND_REPLACEMENT_COPY as COPY } from '@/lib/selection/backgroundReplacementCopy';
import { layerShowsInSelection, maskedPhotoLayer, photoLayerSeen, photoMaskTarget } from '@/lib/selection/photoLayers';
import type { PhotoMaskTarget } from '@/lib/selection/photoMaskLayers';
import type { Document } from '@/model/Document';
import type { MaskFill } from '@/model/EditorValueTypes';
import { activeLayerOf, findLayerById, type Layer } from '@/model/Layer';
import type { Selection } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';

type Refuse = (message: string, kind: 'refused') => void;
type ShowToast = (message: string, kind: 'refused' | 'info') => void;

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

/** The one color of the plain layer right under a cut-out, or null when something else lies there. */
export function groundColorUnder({ layers }: Document, cutOut: Layer, renderer: Compositor | null): string | null {
  const ground = layers[layers.indexOf(cutOut) - 1];
  if (!ground || ground.type !== 'raster' || ground.parentId !== cutOut.parentId || !ground.visible || ground.opacity !== 1
    || ground.hasMask || ground.effects.length > 0) return null;
  const data = renderer?.readLayerSampleSrgb(ground, 64)?.pixels.data;
  if (!data || data.length < 4 || data[3] !== 255 || data.some((value, at) => Math.abs(value - data[at % 4]!) > 1)) return null;
  return byteRgbaToHex(data, 0);
}

/**
 * Add Mask while the selected layer shows nothing the mask could hide: an empty layer, or one with nothing in the
 * selection. The photo's own layer gets the mask then, and the person is told which one. False when the selected layer
 * is the right one.
 */
export function maskPhotoInstead(fill: MaskFill, renderer: Compositor | null, showToast: ShowToast): boolean {
  const { addLayerMask, document, replaceLayerBackground, resourceBridge, setActiveLayer } = useEditorStore.getState();
  const active = activeLayerOf(document);
  if (!document || !resourceBridge || active?.type !== 'raster') return false;
  const selection = fill === 'selection' || fill === 'selection-inverted' ? document.selection : null;
  if (selection?.bounds ? layerShowsInSelection(document, active.id, selection) : layerHasPaint(active)) return false;
  let name: string;
  if (fill === 'selection' && selection?.bounds) {
    const target = findPhotoMaskTarget(document, selection, renderer, showToast);
    if (!target) return true;
    if (target.document === document && target.copiesBelow.length === 0) {
      // One plain layer: its own Add Mask, which also takes the selection.
      setActiveLayer(target.layer.id);
      addLayerMask(fill);
      if (!findLayerById(useEditorStore.getState().document?.layers, target.layer.id)?.hasMask) return true;
    } else if (!replaceLayerBackground(document, resourceBridge, selection, null, target, COPY.maskHistory)) {
      showToast(COPY.unavailable, 'refused');
      return true;
    }
    name = target.layer.name;
  } else {
    const photo = photoLayerSeen(document);
    if (!photo) return false;
    const refusal = layerMaskEditLockedReason(document, photo) ? COPY.locked(photo.name) : photo.hasMask ? COPY.photoHasMask(photo.name, active.name) : null;
    if (refusal) {
      showToast(refusal, 'refused');
      return true;
    }
    setActiveLayer(photo.id);
    addLayerMask(fill);
    // Refused for want of memory, which has already been said.
    if (!findLayerById(useEditorStore.getState().document?.layers, photo.id)?.hasMask) return true;
    name = photo.name;
  }
  showToast(COPY.photoMasked(name, active.name, selection !== null), 'info');
  return true;
}
