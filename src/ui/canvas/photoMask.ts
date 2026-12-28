import type { BackdropReplacementPreviewSpec } from '@/engine/backdropReplacementPreview';
import type { Compositor } from '@/engine/Compositor';
import type { CutoutMendView } from '@/engine/gl/cutoutMendMask';
import { byteRgbaToHex } from '@/lib/color/color';
import { madeByPlacedLight } from '@/lib/effect/effectName';
import { layerDocumentBounds, layerDocumentCorners, sourceSelectionToDocument } from '@/lib/layer/layerTransform';
import { layerHasPaint } from '@/lib/layer/layerContentBounds';
import { layerMaskEditLockedReason } from '@/lib/layer/layerMaskActions';
import { BACKGROUND_REPLACEMENT_COPY as COPY } from '@/lib/selection/backgroundReplacementCopy';
import { layerShowsInSelection, maskedPhotoLayer, photoLayerSeen, photoMaskTarget, photoOnAnother } from '@/lib/selection/photoLayers';
import { cutoutEdge, type CutoutEdgeJob, type CutoutEdgeTile } from '@/lib/selection/cutoutEdgeColor';
import { cutOutOn, type CutoutEdge, type PhotoMaskTarget } from '@/lib/selection/photoMaskLayers';
import type { Document } from '@/model/Document';
import type { MaskFill } from '@/model/EditorValueTypes';
import { activeLayerOf, findLayerById, type Layer } from '@/model/Layer';
import { createSelectionFromNormalizedMask, rasterizePolygon, type Selection, type SelectionBounds } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { shadowOfThing } from '@/state/slices/addFromAnotherPhoto';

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

type Pixels = CutoutEdgeJob['photo'];

/** What of a layer a selection of the document holds. */
const heldBy = (subject: Selection, { offset, quad, rotation, size, sourceSize }: Layer): CutoutEdgeJob['kept'] =>
  ({ subject, layer: { offset, quad: quad ?? null, rotation, size, sourceSize } });

/** A plain box is a piece of the picture, not a thing cut out of its background. */
function isBox({ bounds, data, width }: Selection): boolean {
  if (!bounds) return true;
  for (let y = bounds.y; y < bounds.y + bounds.h; y += 1) {
    for (let x = bounds.x; x < bounds.x + bounds.w; x += 1) if (data[y * width + x]! < 0.99) return false;
  }
  return true;
}

/**
 * The pictures whose edge changes: all that `subject` will cut, or without it those a mask cuts already. What is locked or
 * a Smart Object keeps its pixels, and a masked copy inside a group blends into its own photo: their edges stay as they are.
 */
function picturesCut(document: Document, cutOut: Layer, subject: Selection | null, renderer: Compositor): Layer[] {
  if (subject && isBox(subject)) return [];
  const pictures = cutOut.type === 'group' ? document.layers.filter(({ parentId }) => parentId === cutOut.id) : [cutOut];
  return pictures.filter((layer, at) => layer.type === 'raster' && layer.visible && !layer.text && !layer.vector && !layer.smartObject
    && !layerMaskEditLockedReason(document, layer)
    && (subject || (layer.hasMask && layer.maskEnabled && !pictures.slice(0, at).some((under) => under.visible && showSamePicture(renderer, layer, under)))));
}

/** A layer to read its mask by, inverted and moved as it is, but sharp: there the photo mixes both colors, however soft the mask was made. */
const sharplyMasked = (layer: Layer): Layer => ({ ...layer, maskProperties: { ...layer.maskProperties, density: 1, feather: 0 } });

/** The old background's color taken out of the edge of each picture the mask will cut, or already cuts when there is no `subject`. */
function edgesOf(document: Document, cutOut: Layer, subject: Selection | null, renderer: Compositor | null): Required<Pick<PhotoMaskTarget, 'edges' | 'readyEdges'>> {
  let found: readonly CutoutEdge[] | null = null, making: Promise<void> | null = null;
  const jobOf = (layer: Layer, photo: Pixels | null, mask: Pixels | null): CutoutEdgeJob | null => {
    const kept = subject ? heldBy(subject, layer) : mask && { mask };
    return photo && kept && { photo, kept };
  };
  const edgeOf = ({ id }: Layer, { height, width }: Pixels, tiles: readonly CutoutEdgeTile[]): CutoutEdge[] =>
    (tiles.length > 0 ? [{ layerId: id, size: { w: width, h: height }, tiles }] : []);
  return {
    edges: () => {
      if (found || !renderer) return found ?? [];
      // Without its pixels a photo keeps its edge; that is no reason to refuse the mask.
      found = [];
      try { found = picturesCut(document, cutOut, subject, renderer).flatMap((layer) => {
        const job = jobOf(layer, renderer.readLayerPixelsSrgb(layer), subject ? null : renderer.captureEffectiveMaskSample(sharplyMasked(layer), Infinity));
        return job ? edgeOf(layer, job.photo, cutoutEdge(job)) : [];
      }); } catch { /* The graphics card gave nothing back. */ }
      return found;
    },
    readyEdges: () => making ??= (async () => {
      if (found || !renderer) return;
      const { runCutoutEdgeWorker } = await import('./segmentation-lazy/subjectCutoutWorkerClient');
      const made: CutoutEdge[] = [];
      for (const layer of picturesCut(document, cutOut, subject, renderer)) {
        const mask = subject ? null : renderer.readEffectiveMaskPixelsSrgbAsync(sharplyMasked(layer));
        const job = jobOf(layer, ...await Promise.all([renderer.readLayerPixelsSrgbAsync(layer), mask]));
        // Without pixels here, and without a worker, `edges` does it all itself.
        if (!job) return;
        made.push(...edgeOf(layer, job.photo, await runCutoutEdgeWorker(job)));
      }
      found ??= made;
    })().catch(() => undefined),
  };
}

/** The same for the selected pixels of a layer on a layer of their own, where the rest of each square is clear. */
export async function edgeOfCut(layer: Layer, selection: Selection, read: () => Promise<Pixels | null | undefined>): Promise<CutoutEdgeTile[]> {
  if (isBox(selection)) return [];
  const jobNow = async (): Promise<CutoutEdgeJob | null> => {
    const photo = await read();
    return photo ? { photo, kept: heldBy(selection, layer), alone: true } : null;
  };
  const job = await jobNow();
  if (!job) return [];
  try {
    const { runCutoutEdgeWorker } = await import('./segmentation-lazy/subjectCutoutWorkerClient');
    return await runCutoutEdgeWorker(job);
  } catch {
    // Where no worker runs, the page does it, on pixels read again: the worker was given the first ones.
    const again = await jobNow();
    return again ? cutoutEdge(again) : [];
  }
}

/** The part of the document that shows the subject, or null after saying why it cannot be masked. */
export function findPhotoMaskTarget(document: Document, subject: Selection, renderer: Compositor | null, refuse: Refuse): PhotoMaskTarget | null {
  const found = photoMaskTarget(document, subject, COPY.group, (a, b) => renderer !== null && showSamePicture(renderer, a, b));
  if (found.status === 'ready') {
    const { copiesBelow, document: masked, layer } = found.target;
    return { ...found.target, frame: photoOnAnother(masked, layer, copiesBelow, (under) => plainColor(under, renderer) !== null), ...edgesOf(masked, layer, subject, renderer) };
  }
  refuse(found.status === 'locked' ? COPY.locked(found.name) : COPY.noPhoto, 'refused');
  return null;
}

/** The photo when it is already cut out: `undefined` when it is not, null after saying that its lock is in the way. */
export function findCutOutPhoto(document: Document, renderer: Compositor | null, refuse: Refuse): PhotoMaskTarget | null | undefined {
  // The ground (solid color, photo backdrop, or its contact shadow) a person has picked stands for the cut-out on it.
  const active = activeLayerOf(document);
  let layer: Layer | null = null;
  const picked = cutOutOn(document.layers, active);
  if (picked && backdropUnder(document, picked, renderer)) {
    layer = picked;
  } else if (active) {
    const at = document.layers.indexOf(active);
    const above1 = at >= 0 ? document.layers[at + 1] : undefined;
    const above2 = at >= 0 ? document.layers[at + 2] : undefined;
    if (above1?.hasMask && above1.maskEnabled && above1.type !== 'adjustment' && shadowOfThing(document, above1) === active && photoBackdropUnder(document, above1, renderer)) {
      layer = above1;
    } else if (above2?.hasMask && above2.maskEnabled && above2.type !== 'adjustment' && shadowOfThing(document, above2) === above1 && photoBackdropUnder(document, above2, renderer)?.layer === active) {
      layer = above2;
    }
  }
  layer ??= maskedPhotoLayer(document);
  if (!layer) return undefined;
  if (!layerMaskEditLockedReason(document, layer)) {
    return { layer, document, copiesBelow: [], frame: photoOnAnother(document, layer, [], (under) => plainColor(under, renderer) !== null), ...edgesOf(document, layer, null, renderer) };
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

/** A photo backdrop layer (with optional contact shadow above it) placed behind a cut-out, or null. */
export function photoBackdropUnder(document: Document, cutOut: Layer, renderer: Compositor | null): { layer: Layer; shadow: Layer | null } | null {
  const { height, layers, width } = document;
  const shadow = shadowOfThing(document, cutOut);
  const above = shadow ?? cutOut;
  const candidate = layers[layers.indexOf(above) - 1];
  if (!candidate || candidate.parentId !== cutOut.parentId || candidate.type !== 'raster'
    || candidate.text || candidate.vector || candidate.hasMask
    || !candidate.visible || candidate.opacity !== 1 || candidate.blendMode !== 'normal') return null;
  if (plainColor(candidate, renderer) !== null) return null;
  const cutBounds = layerDocumentBounds(cutOut);
  const cutFillsDoc = cutBounds.x <= 1 && cutBounds.y <= 1 && cutBounds.x + cutBounds.w >= width - 1 && cutBounds.y + cutBounds.h >= height - 1;
  if (!shadow && !cutOut.effects.some(madeByPlacedLight) && !cutFillsDoc) return null;
  const { x, y, w, h } = layerDocumentBounds(candidate);
  const targetBounds = cutFillsDoc ? { x: 0, y: 0, w: width, h: height } : cutBounds;
  const covers = x <= targetBounds.x + 1 && y <= targetBounds.y + 1
    && x + w >= targetBounds.x + targetBounds.w - 1 && y + h >= targetBounds.y + targetBounds.h - 1;
  return covers ? { layer: candidate, shadow } : null;
}

/** Either a plain-color ground or a photo backdrop lying under a cut-out, for Replace Background reuse. */
export function backdropUnder(
  document: Document,
  cutOut: Layer,
  renderer: Compositor | null,
): { readonly layer: Layer; readonly color: string | null; readonly fills: boolean; readonly shadow: Layer | null } | null {
  const plain = groundUnder(document, cutOut, renderer);
  if (plain) return { ...plain, shadow: null };
  const photo = photoBackdropUnder(document, cutOut, renderer);
  return photo ? { layer: photo.layer, color: null, fills: false, shadow: photo.shadow } : null;
}

/**
 * A cut-out as if its mask were still to come and its ground were gone: what a transparent background shows before it is
 * kept. Null when the graphics card gave nothing back.
 */
async function withoutGround(document: Document, { ground, layer }: PhotoMaskTarget, renderer: Compositor | null): Promise<{ target: PhotoMaskTarget; selection: Selection } | null> {
  const mask = await renderer?.readEffectiveMaskPixelsSrgbAsync(layer);
  if (!mask) return null;
  const { data, height, width } = mask, bare: Layer = { ...layer, hasMask: false };
  const kept = createSelectionFromNormalizedMask(width, height, Float32Array.from({ length: width * height }, (_, at) => data[at * 4]! / 255));
  const shadow = ground ? shadowOfThing(document, layer) : null;
  const hiddenBelow = [
    ...(ground ? [ground.id] : []),
    ...(shadow && ground && document.layers.indexOf(shadow) === document.layers.indexOf(ground) + 1 ? [shadow.id] : []),
  ];
  return {
    target: { layer: bare, document: { ...document, layers: document.layers.map((other) => (other === layer ? bare : other)) }, copiesBelow: hiddenBelow },
    selection: sourceSelectionToDocument(kept, bare, document),
  };
}

interface ShownBackdrop { source: Document; spec: BackdropReplacementPreviewSpec }

/** Shows a cut-out without its ground once its mask has been read, unless something else than `asked` shows by then. */
export async function showWithoutGround({ source, target }: { readonly source: Document; readonly target: PhotoMaskTarget }, renderer: Compositor | null, preview: { current: ShownBackdrop | null }, asked: ShownBackdrop | null): Promise<void> {
  const bare = await withoutGround(source, target, renderer);
  if (bare && preview.current === asked) preview.current = { source, spec: { layerId: target.layer.id, target: bare.target, subjectSelection: bare.selection, color: null } };
}

/** Past the photo's frame: more than a kept pixel has, so that no stroke changes it there, and drawn like one that is kept. */
const BEYOND = 1.001;

/** What shows while a cut-out is mended: on another picture the color stays in the photo's own frame, as it will when it is kept. */
export function mendInFrame(view: CutoutMendView, document: Document, renderer: Compositor | null): CutoutMendView {
  const { mask } = view, { data: kept, height, width } = mask, found = createSelectionFromNormalizedMask(width, height, kept), active = activeLayerOf(document);
  // While nothing is kept, it is the chosen photo in which a person points at something.
  const frame = found.bounds ? findPhotoMaskTarget(document, found, renderer, () => undefined)?.frame
    : active?.type === 'raster' ? photoOnAnother(document, active, [], (under) => plainColor(under, renderer) !== null) : null;
  if (!frame) return view;
  const { data } = rasterizePolygon(layerDocumentCorners(frame), { height, width });
  for (let at = 0; at < data.length; at += 1) data[at] = data[at]! < 0.5 ? BEYOND : kept[at]!;
  const follow = ({ h, w, x, y }: SelectionBounds) => {
    for (let row = y; row < y + h; row += 1) for (let at = row * width + x; at < row * width + x + w; at += 1) if (data[at]! <= 1) data[at] = kept[at]!;
  };
  return { ...view, mask: { width, height, data, takeDirty: () => { const dirty = mask.takeDirty(); if (dirty) follow(dirty); return dirty; } } };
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
export async function maskPhotoInstead(fill: MaskFill, renderer: Compositor | null, showToast: ShowToast): Promise<boolean> {
  const { addLayerMask, document, replaceLayerBackground, resourceBridge, setActiveLayer } = useEditorStore.getState();
  const active = activeLayerOf(document);
  if (!document || !resourceBridge || active?.type !== 'raster') return false;
  const selection = fill === 'selection' || fill === 'selection-inverted' ? document.selection : null;
  const changed = () => useEditorStore.getState().document !== document;
  if (selection?.bounds ? layerShowsInSelection(document, active.id, selection) : layerHasPaint(active)) {
    if (fill !== 'selection' || !selection?.bounds || !standsOnAnother(document, active, renderer)) return false;
    const { edges, readyEdges } = edgesOf(document, active, selection, renderer);
    await readyEdges();
    if (changed()) return true;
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
    } else {
      await target.readyEdges?.();
      if (changed()) return true;
      if (!replaceLayerBackground(document, resourceBridge, selection, null, target, COPY.maskHistory)) {
        showToast(COPY.unavailable, 'refused');
        return true;
      }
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
