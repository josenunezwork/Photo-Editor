import type { Compositor } from '@/engine/Compositor';
import { byteRgbaToHex } from '@/lib/color/color';
import { documentSelectionToSource, layerDocumentBounds } from '@/lib/layer/layerTransform';
import { layerHasPaint } from '@/lib/layer/layerContentBounds';
import { layerMaskEditLockedReason } from '@/lib/layer/layerMaskActions';
import { BACKGROUND_REPLACEMENT_COPY as COPY } from '@/lib/selection/backgroundReplacementCopy';
import { layerShowsInSelection, maskedPhotoLayer, photoLayerSeen, photoMaskTarget, photoOnAnother } from '@/lib/selection/photoLayers';
import { cutoutEdgeTiles, type CutoutEdgeTile } from '@/lib/selection/cutoutEdgeColor';
import { cutOutOn, type CutoutEdge, type PhotoMaskTarget } from '@/lib/selection/photoMaskLayers';
import type { Document } from '@/model/Document';
import type { MaskFill } from '@/model/EditorValueTypes';
import { activeLayerOf, findLayerById, type Layer } from '@/model/Layer';
import type { Selection } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';

type Refuse = (message: string, kind: 'refused') => void;
type ShowToast = (message: string, kind: 'refused' | 'info') => void;

/** Mean difference per channel, of 255: a retouched copy stays under it, another photo does not. */
const COPY_DIFFERENCE = 12;

/** Where a layer lies, in words that are the same for two layers in one place. */
const frame = ({ offset, quad, rotation, size }: Layer): string => JSON.stringify([offset.x, offset.y, size.w, size.h, rotation, quad ?? null]);

/** Whether two layers show the same photo in the same place, as a layer and its duplicate do. */
function showSamePicture(renderer: Compositor, a: Layer, b: Layer): boolean {
  if (frame(a) !== frame(b)) return false;
  const first = renderer.readLayerSampleSrgb(a, 64)?.pixels, second = renderer.readLayerSampleSrgb(b, 64)?.pixels;
  if (!first || !second || first.data.length !== second.data.length) return false;
  let difference = 0;
  for (let at = 0; at < first.data.length; at += 1) difference += Math.abs(first.data[at]! - second.data[at]!);
  return difference / first.data.length < COPY_DIFFERENCE;
}

type Pixels = { readonly width: number; readonly height: number; readonly data: Uint8Array };

/** How much of each of a layer's pixels a selection of the document holds, 0 to 255. */
function keptBy(subject: Selection, layer: Layer, { height, width }: Pixels): Uint8Array | null {
  const coverage = documentSelectionToSource(subject, layer);
  return coverage.width === width && coverage.height === height ? Uint8Array.from(coverage.data, (value) => Math.round(value * 255)) : null;
}

/** A plain box is a piece of the picture, not a thing cut out of its background. */
function isBox({ bounds, data, width }: Selection): boolean {
  if (!bounds) return true;
  for (let y = bounds.y; y < bounds.y + bounds.h; y += 1) {
    for (let x = bounds.x; x < bounds.x + bounds.w; x += 1) if (data[y * width + x]! < 0.99) return false;
  }
  return true;
}

/** The old background's color taken out of the edge of each picture the mask will cut, or already cuts when there is no `subject`. */
function edgesOf({ layers }: Document, cutOut: Layer, subject: Selection | null, renderer: Compositor | null): () => readonly CutoutEdge[] {
  let found: readonly CutoutEdge[] | null = null;
  return () => {
    if (found || !renderer || (subject && isBox(subject))) return found ?? [];
    const pictures = (cutOut.type === 'group' ? layers.filter(({ parentId }) => parentId === cutOut.id) : [cutOut])
      .filter(({ text, type, vector, visible }) => type === 'raster' && !text && !vector && visible);
    // Without its pixels a photo keeps its edge; that is no reason to refuse the mask.
    found = [];
    try { found = pictures.flatMap((layer): CutoutEdge[] => {
      const photo = renderer.readLayerPixelsSrgb(layer), mask = subject || !layer.hasMask ? null : renderer.readMaskPixelsSrgb(layer);
      if (!photo) return [];
      const { data: rgba, height, width } = photo;
      const kept = subject ? keptBy(subject, layer, photo)
        : mask?.width === width && mask.height === height ? Uint8Array.from({ length: width * height }, (_, at) => mask.data[at * 4]!) : null;
      const tiles = kept ? cutoutEdgeTiles({ width, height, rgba, kept }) : [];
      return tiles.length > 0 ? [{ layerId: layer.id, size: { w: width, h: height }, tiles }] : [];
    }); } catch { /* The graphics card gave nothing back. */ }
    return found;
  };
}

/** The same for the selected pixels of a layer on a layer of their own, where the rest of each square is clear. */
export function edgeOfCut(layer: Layer, selection: Selection, photo: Pixels | null | undefined): CutoutEdgeTile[] {
  const kept = photo && !isBox(selection) ? keptBy(selection, layer, photo) : null;
  if (!photo || !kept) return [];
  const { data: rgba, height, width } = photo;
  return cutoutEdgeTiles({ width, height, rgba, kept }).map(({ pixels, rect }) => {
    for (let y = 0; y < rect.h; y += 1) {
      for (let x = 0; x < rect.w; x += 1) {
        const alpha = (y * rect.w + x) * 4 + 3;
        pixels[alpha] = Math.round(pixels[alpha]! * kept[(rect.y + y) * width + rect.x + x]! / 255);
      }
    }
    return { pixels, rect };
  });
}

/** The part of the document that shows the subject, or null after saying why it cannot be masked. */
export function findPhotoMaskTarget(document: Document, subject: Selection, renderer: Compositor | null, refuse: Refuse): PhotoMaskTarget | null {
  const found = photoMaskTarget(document, subject, COPY.group, (a, b) => renderer !== null && showSamePicture(renderer, a, b));
  if (found.status === 'ready') {
    const { copiesBelow, document: masked, layer } = found.target;
    return { ...found.target, frame: photoOnAnother(masked, layer, copiesBelow, (under) => plainColor(under, renderer) !== null), edges: edgesOf(masked, layer, subject, renderer) };
  }
  refuse(found.status === 'locked' ? COPY.locked(found.name) : COPY.noPhoto, 'refused');
  return null;
}

/** The photo when it is already cut out: `undefined` when it is not, null after saying that its lock is in the way. */
export function findCutOutPhoto(document: Document, renderer: Compositor | null, refuse: Refuse): PhotoMaskTarget | null | undefined {
  // The ground a person has picked stands for the cut-out on it.
  const picked = cutOutOn(document.layers, activeLayerOf(document));
  const layer = picked && groundUnder(document, picked, renderer) ? picked : maskedPhotoLayer(document);
  if (!layer) return undefined;
  if (!layerMaskEditLockedReason(document, layer)) {
    return { layer, document, copiesBelow: [], frame: photoOnAnother(document, layer, [], (under) => plainColor(under, renderer) !== null), edges: edgesOf(document, layer, null, renderer) };
  }
  refuse(COPY.locked(layer.name), 'refused');
  return null;
}

/** The one color of a plain layer, which hides all that lies under it, or null. */
function plainColor(layer: Layer, renderer: Compositor | null): string | null {
  if (layer.type !== 'raster' || !layer.visible || layer.opacity !== 1
    || layer.hasMask || layer.effects.length > 0 || layer.styles.length > 0 || layer.blendMode !== 'normal') return null;
  const data = renderer?.readLayerSampleSrgb(layer, 64)?.pixels.data;
  return !data || data.length < 4 || data[3] !== 255 || data.some((value, at) => Math.abs(value - data[at % 4]!) > 1) ? null : byteRgbaToHex(data, 0);
}

/** The plain layer right under a cut-out, its one color and whether it lies where a new one would, or null when something else lies there. */
export function groundUnder(document: Document, cutOut: Layer, renderer: Compositor | null): { layer: Layer; color: string; fills: boolean } | null {
  const { height, layers, width } = document, ground = layers[layers.indexOf(cutOut) - 1];
  const color = ground?.parentId === cutOut.parentId ? plainColor(ground, renderer) : null;
  if (!ground || color === null) return null;
  const { x, y, w, h } = layerDocumentBounds(ground);
  const photo = photoOnAnother(document, cutOut, [], (under) => under === ground);
  const fills = photo ? frame(ground) === frame(photo) : !ground.rotation && !ground.quad && x <= 0 && y <= 0 && x + w >= width && y + h >= height;
  return { layer: ground, color, fills };
}

/** Whether other pictures lie under a layer, and none of them is the same one: a masked copy blends into its own photo and keeps its edge. */
function standsOnAnother({ layers }: Document, layer: Layer, renderer: Compositor | null): boolean {
  const under = layers.slice(0, layers.indexOf(layer)).filter(({ type, visible }) => type === 'raster' && visible);
  return renderer !== null && !layer.text && !layer.vector && under.length > 0 && !under.some((other) => showSamePicture(renderer, layer, other));
}

/**
 * Add Mask while the selected layer shows nothing the mask could hide: an empty layer, or one with nothing in the
 * selection. The photo's own layer gets the mask then, and the person is told which one. False when the selected layer
 * is the right one, unless it is cut out onto another picture: then its edge also loses the old background's color.
 */
export function maskPhotoInstead(fill: MaskFill, renderer: Compositor | null, showToast: ShowToast): boolean {
  const { addLayerMask, document, replaceLayerBackground, resourceBridge, setActiveLayer } = useEditorStore.getState();
  const active = activeLayerOf(document);
  if (!document || !resourceBridge || active?.type !== 'raster') return false;
  const selection = fill === 'selection' || fill === 'selection-inverted' ? document.selection : null;
  if (selection?.bounds ? layerShowsInSelection(document, active.id, selection) : layerHasPaint(active)) {
    if (fill !== 'selection' || !selection?.bounds || !standsOnAnother(document, active, renderer)) return false;
    const edges = edgesOf(document, active, selection, renderer);
    return edges().length > 0 && replaceLayerBackground(document, resourceBridge, selection, null, { layer: active, document, copiesBelow: [], edges }, COPY.maskHistory);
  }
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
