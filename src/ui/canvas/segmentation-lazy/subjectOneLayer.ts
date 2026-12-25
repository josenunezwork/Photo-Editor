// Select Subject on a photo that lies in another picture: the chosen layer is read alone, from its own pixels at their
// own size, as if it were open in a tab of its own. What is found is then put where the layer lies.

import type { Compositor } from '@/engine/Compositor';
import { layerHasVisibleAncestry, sourceSelectionToDocument } from '@/lib/layer/layerTransform';
import type { Document } from '@/model/Document';
import { activeLayerOf, type Layer } from '@/model/Layer';
import { createSelectionFromNormalizedMask, invertSelection, type Selection } from '@/model/Selection';

export interface PhotoToRead {
  /** The picture a subject is looked for in: the whole document, or the chosen photo alone. Never carries a selection. */
  readonly document: Document;
  /** The layer it is, when it is one alone. */
  readonly layer: Layer | null;
}

/** Side of the small sample a layer is judged by, and the least share of it that is opaque on a photo. */
const SAMPLE = 48, OPAQUE = 0.9;
/** Greatest difference in a plain layer, of 255. */
const PLAIN = 3;

const photos = new WeakMap<Compositor, Map<string, boolean>>();
const read = new WeakMap<Document, PhotoToRead>();

/** A backdrop of one colour, an empty layer or one with a few strokes on it is not what a person looks for a subject in. */
function showsPhoto(layer: Layer, renderer: Compositor): boolean {
  const key = `${layer.id}:${renderer.getSourceRevision(layer.id)}`;
  let known = photos.get(renderer);
  if (!known) photos.set(renderer, known = new Map());
  const before = known.get(key);
  if (before !== undefined) return before;
  const data = renderer.readLayerSampleSrgb({ ...layer, effects: [] }, SAMPLE)?.pixels.data;
  if (!data) return false;
  let opaque = 0;
  const low = [255, 255, 255], high = [0, 0, 0];
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3]! < 250) continue;
    opaque += 1;
    for (let c = 0; c < 3; c += 1) { low[c] = Math.min(low[c]!, data[i + c]!); high[c] = Math.max(high[c]!, data[i + c]!); }
  }
  const placed = layer.sourceProvenance !== undefined || layer.smartObject !== undefined;
  const result = opaque > 0 && (placed || opaque * 4 >= data.length * OPAQUE) && high.some((value, c) => value - low[c]! > PLAIN);
  if (known.size > 32) known.clear();
  known.set(key, result);
  return result;
}

function photoAlone(document: Document, renderer: Compositor): Layer | null {
  const layer = activeLayerOf(document);
  if (layer?.type !== 'raster' || !layerHasVisibleAncestry(document, layer) || (layer.hasMask && layer.maskEnabled && !layer.maskLinked)) return null;
  const { offset, quad, rotation, size, sourceSize } = layer;
  if (sourceSize.w < 1 || sourceSize.h < 1) return null;
  const whole = !quad && !rotation && offset.x === 0 && offset.y === 0 && size.w === document.width && size.h === document.height;
  // Adjustments over the one photo there is belong to how it looks.
  if (whole && !document.layers.some(other => other !== layer && other.type !== 'adjustment' && other.type !== 'group' && layerHasVisibleAncestry(document, other))) return null;
  return showsPhoto(layer, renderer) ? layer : null;
}

/** What Select Subject reads. The same answer for the same document. */
export function photoToRead(document: Document, renderer: Compositor | null): PhotoToRead {
  const known = read.get(document);
  if (known) return known;
  const layer = renderer && photoAlone(document, renderer);
  const result: PhotoToRead = layer ? {
    layer,
    document: { ...document, selection: null, width: layer.sourceSize.w, height: layer.sourceSize.h, activeLayerId: layer.id,
      layers: [{ ...layer, parentId: null, offset: { x: 0, y: 0 }, size: layer.sourceSize, rotation: 0, quad: undefined, opacity: 1, blendMode: 'normal', clipToBelow: false, blendIf: undefined, styles: [] }] },
  } : { layer: null, document: document.selection === null ? document : { ...document, selection: null } };
  // A layer still on its way to the graphics card is asked again.
  const { activeLayerId } = document;
  if (renderer && (!activeLayerId || renderer.resources.getTexture(activeLayerId))) read.set(document, result);
  return result;
}

/** Each value the mean of `n` by `n`, for a photo shown smaller than it is: single points would leave a ragged edge. */
function averaged({ data, feather, height, width }: Selection, n: number): Selection {
  const w = Math.ceil(width / n), h = Math.ceil(height / n), out = new Float32Array(w * h), count = new Uint16Array(w * h);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const at = Math.floor(y / n) * w + Math.floor(x / n);
    out[at]! += data[y * width + x]!;
    count[at]! += 1;
  }
  for (let i = 0; i < out.length; i += 1) out[i] = Math.min(1, out[i]! / count[i]!);
  return createSelectionFromNormalizedMask(w, h, out, feather);
}

/** `found`, in the layer's own pixels, where the layer lies in the picture. With `inverted` it is the background, and so is all the rest. */
export function placeOnPhoto(found: Selection, layer: Layer, document: Document, inverted: boolean): Selection {
  const { size, sourceSize } = layer, own = inverted ? invertSelection(found, found.width, found.height) : found;
  const n = Math.max(1, Math.min(8, Math.floor(Math.min(sourceSize.w / Math.max(1, size.w), sourceSize.h / Math.max(1, size.h)))));
  const placed = n === 1 ? sourceSelectionToDocument(own, layer, document)
    : sourceSelectionToDocument(averaged(own, n), { ...layer, sourceSize: { w: sourceSize.w / n, h: sourceSize.h / n } }, document);
  return inverted ? invertSelection(placed, document.width, document.height) : placed;
}
