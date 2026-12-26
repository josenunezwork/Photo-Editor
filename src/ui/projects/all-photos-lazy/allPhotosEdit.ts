import type { Compositor } from '@/engine/Compositor';
import { pictureLayerOf } from '@/lib/effect/copiedAdjustments';
import { setLayerAlphaReader, setLayerPixelBoundsReader } from '@/lib/layer/layerContentBounds';
import { documentSelectionToSource, layerDocumentBounds } from '@/lib/layer/layerTransform';
import { projectPhotoHead } from '@/lib/library/projectPhotoHead';
import { hasCell, THING_PLANE } from '@/lib/segmentation/photoThings';
import { canReplaceBackground, planNewBackground, type PhotoMaskTarget } from '@/lib/selection/photoMaskLayers';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import { ADJUSTMENT_AREA_LIMIT_MESSAGE, MAX_ADJUSTMENT_AREA_DOCUMENT_BYTES } from '@/model/AdjustmentArea';
import { adjustmentAreaBytesTotal, adjustmentAreaFor, documentAdjustmentAreaRecords, rememberAdjustmentArea } from '@/model/adjustmentAreaRecords';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { replaceLayers, type Document } from '@/model/Document';
import { createAdjustmentLayer, type Layer } from '@/model/Layer';
import { insertionIndexAboveClippingRun } from '@/model/LayerClipping';
import { createSavedSelection } from '@/model/SavedSelection';
import { createSelectionFromNormalizedMask, type Selection } from '@/model/Selection';
import { writeCutoutEdgeTiles } from '@/state/cutoutEdgeWrite';
import { useEditorStore } from '@/state/editorStore';
import type { AllPhotosRequest } from '@/state/giveEditStore';
import { askObjectSelectorWorkSize, enlargeMask, markFromOutline, refineAskObject, warmAskObjectSelector } from '@/ui/canvas/segmentation-lazy/askObjectSelector';
import { PhotoRefused, type PhotoNow, type PhotosEdit } from '@/ui/projects/give-edit-lazy/giveEdit';
import { GIVE_EDIT_COPY } from '@/ui/projects/give-edit-lazy/giveEditCopy';
import { ALL_PHOTOS_COPY as COPY, type AllPhotosWork } from './allPhotosCopy';

/**
 * What tells a photo from another one of its size: its version in the project and, for a linked photo, its file. That one is
 * known by the bytes it was opened from, not by its date: a file from a folder of the desktop app is dated when it is read.
 */
export const photoStamp = ({ file, ref }: PhotoNow, { height, layers, width }: Document): string =>
  JSON.stringify([projectPhotoHead(ref), width, height, file && [file.size, ...layers.map(({ sourceProvenance }) => sourceProvenance?.original.fingerprint?.value)]]);

/** The thing in one photo: a person's mark, 0 to 1 per pixel, or the finder's outline of cells and the {@link photoStamp} of what it was found in. */
export type ThingInPhoto = Float32Array | { readonly bits: Uint32Array; readonly was: string };

const FINDER_EDGE = 1024;

/** The photo at most `edge` long, read without holding the page. Nothing after a stop, or when the graphics card gave up. */
const readPhoto = (document: Document, renderer: Compositor, signal: AbortSignal) => (edge: number) => renderer.captureCompositeSampleAsync({ ...document, selection: null }, edge, signal);

async function readWhole(document: Document, renderer: Compositor, signal: AbortSignal) {
  const pixels = await readPhoto(document, renderer, signal)(Math.max(document.width, document.height));
  signal.throwIfAborted();
  if (!pixels) throw new Error('The photo could not be read.');
  return pixels;
}

// Loops, because `from` with a function holds the page for a second and more in a large photo.
function toBytes(shares: Float32Array): Uint8Array {
  const bytes = new Uint8Array(shares.length);
  for (let at = 0; at < bytes.length; at += 1) bytes[at] = shares[at]! * 255 + 0.5;
  return bytes;
}
function toShares(bytes: Uint8Array): Float32Array {
  const shares = new Float32Array(bytes.length);
  for (let at = 0; at < shares.length; at += 1) shares[at] = bytes[at]! / 255;
  return shares;
}

/** The thing as a mark of the photo's own size. An outline is read again up close, as Ask does with a mark after a click. */
async function markOf(document: Document, renderer: Compositor, thing: ThingInPhoto, signal: AbortSignal): Promise<Float32Array> {
  if (thing instanceof Float32Array) return thing;
  const { height, width } = document;
  const readAt = readPhoto(document, renderer, signal), read = () => renderer.captureCompositeSample({ ...document, selection: null }, FINDER_EDGE);
  // A new key every time: the finder keeps the photo it read last, and this one may have been edited since.
  const size = { docWidth: width, docHeight: height }, sampleKey = `all-photos:${crypto.randomUUID()}`;
  const cells = Float32Array.from({ length: THING_PLANE * THING_PLANE }, (_, cell) => (hasCell(thing.bits, cell) ? 1 : 0));
  const enlarged = (to: { width: number; height: number }) => enlargeMask(cells, THING_PLANE, THING_PLANE, to.width, to.height);
  const close = await warmAskObjectSelector({ sampleKey, read, signal }) ? await refineAskObject({ ...size, sampleKey, mask: enlarged(document), points: [], readAt, signal }) : null;
  signal.throwIfAborted();
  if (close) return close;
  const work = askObjectSelectorWorkSize(width, height);
  return markFromOutline({ ...size, read, readAt }, { alpha: Uint8Array.from(enlarged(work), (share) => (share >= 0.5 ? 255 : 0)), ...work }, signal);
}

/** The layer the photo is on. One as large as the photo over it is a part of it, such as a retouch. */
function photoLayer(document: Document): Layer {
  const { height, layers, width } = document;
  const covers = (layer: Layer) => { const { h, w, x, y } = layerDocumentBounds(layer); return x <= 1 && y <= 1 && x + w >= width - 1 && y + h >= height - 1; };
  const layer = layers.filter((other) => other.type === 'raster' && !other.text && !other.vector && other.visible && covers(other)).at(-1) ?? pictureLayerOf(document);
  if (!layer) throw new PhotoRefused(GIVE_EDIT_COPY.noPicture);
  return layer;
}

/** The document with `node` on what `coverage` covers, on a layer over the photo and all that corrects it already, under words and stickers. */
function withAreaLayer(document: Document, name: string, node: AdjustmentNode, coverage: Float32Array): Document {
  const { height, layers, width } = document;
  const selection = createSelectionFromNormalizedMask(width, height, coverage);
  const area = selection.bounds && createSavedSelection({ id: `area-${crypto.randomUUID()}`, name: 'Area', selection, maxBytes: Infinity });
  if (!area) throw new PhotoRefused(COPY.nothingThere);
  const record = rememberAdjustmentArea(area), others = documentAdjustmentAreaRecords(document);
  if (others.length > 0 && adjustmentAreaBytesTotal([...others, record]) > MAX_ADJUSTMENT_AREA_DOCUMENT_BYTES) throw new PhotoRefused(ADJUSTMENT_AREA_LIMIT_MESSAGE);
  const { id, parentId } = photoLayer(document);
  let at = insertionIndexAboveClippingRun(layers, id, parentId);
  while (layers[at]?.type === 'adjustment' && layers[at]!.parentId === parentId) at = insertionIndexAboveClippingRun(layers, layers[at]!.id, parentId);
  const layer = createAdjustmentLayer({ name, width, height, parentId, effects: [{ ...node, area: adjustmentAreaFor(record, [width, 0, 0, 0, height, 0, 0, 0, 1]) }] });
  return replaceLayers(document, [...layers.slice(0, at), layer, ...layers.slice(at)], document.activeLayerId);
}

type Paint = Pick<AllPhotosRequest, 'ask'> & { readonly color: string };

/** The same recolor as Ask's own, measured on each photo: the thing may stand in the shade there. */
async function recolored(document: Document, renderer: Compositor, mark: Float32Array, { ask, color }: Paint, signal: AbortSignal): Promise<Document> {
  const made = await ask.recolor(color, await readWhole(document, renderer, signal), toBytes(mark), signal);
  signal.throwIfAborted();
  if (!made) throw new PhotoRefused(COPY.noColor);
  return withAreaLayer(document, COPY.work.recolor, made.node, toShares(made.coverage));
}

async function blurred(document: Document, mark: Float32Array, { ask }: Paint): Promise<Document> {
  const node = await ask.blur(document);
  if (!node) throw new Error('There is no blur to be had.');
  return withAreaLayer(document, COPY.work.blur, node, mark);
}

/** What `ask` wants to know of layers is read from `renderer`: the editor's own canvas has none of a photo that is not open. It must ask at once. */
function askCanvas<T>(renderer: Compositor, ask: () => T): T {
  setLayerAlphaReader((...at) => renderer.readLayerAlphaNear(...at));
  setLayerPixelBoundsReader((layer) => renderer.readLayerPixelBounds(layer));
  try { return ask(); } finally {
    const { resourceBridge } = useEditorStore.getState();
    setLayerAlphaReader(resourceBridge?.readLayerAlphaNear ?? null);
    setLayerPixelBoundsReader(resourceBridge?.readLayerPixelBounds ?? null);
  }
}

/** What Cut Out hides, and on which layer: the same as for the mark in one photo. */
async function toCutOut(document: Document, renderer: Compositor, mark: Float32Array, signal: AbortSignal, isOffscreen: boolean): Promise<{ subject: Selection; target: PhotoMaskTarget }> {
  const { edgeFromPhoto } = await import('@/ui/canvas/put-behind-lazy/inFrontEdge');
  const soft = await edgeFromPhoto(mark, await readWhole(document, renderer, signal), null, signal);
  const subject = createSelectionFromNormalizedMask(document.width, document.height, soft);
  const { findPhotoMaskTarget } = await import('@/ui/canvas/photoMask');
  const find = () => findPhotoMaskTarget(document, subject, renderer, (message) => { throw new PhotoRefused(message); });
  const target = isOffscreen ? askCanvas(renderer, find) : find();
  if (!target || !canReplaceBackground(document, target.layer, subject, null, target)) throw new PhotoRefused(COPY.notCut);
  await target.readyEdges?.();
  signal.throwIfAborted();
  return { subject, target };
}

function cutOut(document: Document, renderer: Compositor, { subject, target }: { subject: Selection; target: PhotoMaskTarget }): Document {
  const { layer } = target, { data, height, width } = documentSelectionToSource(subject, layer);
  renderer.createMask(layer, 1);
  renderer.uploadMaskDataTopDown(layer.id, width, height, data);
  for (const { layerId, size, tiles } of target.edges?.() ?? []) writeCutoutEdgeTiles({ applyImageRegion: (...region) => renderer.applyImageRegionToDrawable(...region) }, layerId, size, tiles);
  return { ...replaceLayers(document, planNewBackground(document, layer, null, '', target).layers, layer.id), selection: null };
}

/** One work done to the thing in every photo that has one, each from that photo's own pixels. */
export function allPhotosEdit(work: AllPhotosWork, paint: Paint, things: ReadonlyMap<string, ThingInPhoto>, signal: AbortSignal): PhotosEdit {
  const name = COPY.work[work];
  const markIn = (document: Document, renderer: Compositor, now: PhotoNow) => {
    const thing = things.get(now.ref.id);
    if (!thing) throw new PhotoRefused(COPY.nothingThere);
    // Another version or another file may hold the thing somewhere else.
    if (thing instanceof Float32Array ? thing.length !== document.width * document.height : thing.was !== photoStamp(now, document)) throw new PhotoRefused(COPY.changed);
    return markOf(document, renderer, thing, signal);
  };
  const changed = async (document: Document, renderer: Compositor, mark: Float32Array) =>
    (work === 'recolor' ? recolored(document, renderer, mark, paint, signal) : blurred(document, mark, paint));
  return {
    name,
    offscreen: async ({ document, renderer }, photo) => {
      const mark = await markIn(document, renderer, photo);
      return work === 'cut-out' ? cutOut(document, renderer, await toCutOut(document, renderer, mark, signal, true)) : changed(document, renderer, mark);
    },
    inEditor: async (document, photo, commit) => {
      const canvas = shopReadyPort(), renderer = canvas?.renderer();
      if (!canvas || !renderer) throw new PhotoRefused(GIVE_EDIT_COPY.unavailable);
      const mark = await markIn(document, renderer, photo);
      const cut = work === 'cut-out' ? await toCutOut(document, renderer, mark, signal, false) : null;
      const after = cut ? null : await changed(document, renderer, mark);
      canvas.markDirty();
      const { document: now, replaceLayerBackground, resourceBridge } = useEditorStore.getState();
      if (now !== document) throw new PhotoRefused(COPY.changed);
      if (after) commit(after);
      else if (!cut || !resourceBridge || !replaceLayerBackground(document, resourceBridge, cut.subject, null, cut.target, name)) throw new PhotoRefused(COPY.notCut);
      // As after Cut Out in one photo: there is nothing left round the thing that it could be told from.
      else if (things.get(photo.ref.id) instanceof Float32Array) paint.ask.clearMark();
    },
  };
}
