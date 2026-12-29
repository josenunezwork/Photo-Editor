import type { Compositor } from '@/engine/Compositor';
import type { ContentBox } from '@/lib/layer/layerContentBounds';
import { duplicateLayerNameDraft } from '@/lib/layer/layerNames';
import { layerWithMappedAreas, mappedLayer, type LayerSetMap } from '@/lib/layer/layerSetTransform';
import { photoForFrame, withPhotoFrames } from '@/lib/layer/photoFrame';
import type { Document } from '@/model/Document';
import { createId, layerSourceSize, type Layer } from '@/model/Layer';
import type { Point } from '@/model/types';
import { besideOriginals, withNextNumbers } from '@/state/badgeCopies';
import type { CopiedLayers } from '@/state/copiedLayers';
import { useEditorStore } from '@/state/editorStore';
import { cloneLayerForest, expandedLayerTreeIds, normalizeLayerOperationIds, normalizeSelectedLayerIds } from '@/state/layerStateHelpers';
import { LAYER_CARRY_COPY } from '@/ui/canvas/layerCarryCopy';

import { copyLayersIntoOpenPhoto, looseLayerIds, seenBounds, withLayersAsIn, type LayersPasted } from './copyLayersBetweenPhotos';
import { frameForPlacedImage } from './placedSet';

/** Up to this much, copied layers have pixels of their own; what is larger stays with its photo until it is pasted. */
const OWN_PIXELS_BYTES = 64 * 1024 * 1024;
/** The owner of those pixels, so that no photo takes them along when its tab is left. */
const OWNER = 'copied-layers';
const ownIds = new Set<string>();

export interface HeldLayers extends Omit<CopiedLayers, 'picture'> { readonly what: string }

/** A photo of one plain layer is its own picture, and a paste of that has always been one more layer of it. */
const isPicture = ({ layers: [only, ...more] }: Document): boolean => more.length === 0 && only?.type === 'raster' && !only.text && !only.vector
  && !only.hasMask && !only.smartObject && only.effects.length === 0 && only.styles.length === 0;

/** The chosen layers as they are now. Nothing here waits, so what a person does right after the copy cannot change it. */
export function holdChosenLayers(renderer: Compositor, photo: Document): HeldLayers | null {
  if (isPicture(photo)) return null;
  const { selectedLayerIds } = useEditorStore.getState();
  const rootIds = normalizeLayerOperationIds(photo, withPhotoFrames(photo.layers, normalizeSelectedLayerIds(photo, selectedLayerIds)), 'structural');
  if (rootIds.length === 0) return null;
  const { clones, idMap, resourcePairs } = cloneLayerForest(photo, rootIds);
  const known = {
    documentId: photo.id, originalIds: rootIds,
    what: LAYER_CARRY_COPY.what(photo.layers.filter(({ id }) => rootIds.includes(id)).map(({ name }) => name)),
  };
  const loose = looseLayerIds(photo, rootIds);
  const inPhoto: HeldLayers = { ...known, source: photo, rootIds, looseIds: loose, release: () => undefined };
  const bytes = resourcePairs.reduce((sum, { target }) => sum + layerSourceSize(target).w * layerSourceSize(target).h * 4, 0);
  if (bytes > OWN_PIXELS_BYTES) return inPhoto;

  const made: string[] = [];
  const release = () => {
    for (const id of made) { ownIds.delete(id); renderer.disposeLayerResource(id); }
    renderer.resources.rememberDocumentResourceIds(OWNER, [...ownIds]);
  };
  try {
    for (const { sourceId, target } of resourcePairs) {
      made.push(target.id);
      ownIds.add(target.id);
      renderer.duplicateLayerTexture(sourceId, target);
    }
  } catch {
    // No room for copies on the graphics card: the photo has the pixels.
    release();
    return inPhoto;
  }
  renderer.resources.rememberDocumentResourceIds(OWNER, [...ownIds]);
  const names = new Map(photo.layers.map(({ id, name }) => [idMap.get(id), name]));
  return {
    ...known,
    source: { ...photo, id: createId('copied'), activeLayerId: idMap.get(photo.activeLayerId ?? '') ?? null, layers: clones.map((layer) => ({ ...layer, name: names.get(layer.id)! })) },
    rootIds: rootIds.map((id) => idMap.get(id)!),
    looseIds: new Set([...loose].map((id) => idMap.get(id)!)),
    release,
  };
}

/** The side of the small versions two pictures are compared by. */
const LOOK = 96;
/** Browsers write a copied picture anew, which may move a color by a shade. */
const SHADES = 4;

async function lookOf(picture: Blob): Promise<{ readonly w: number; readonly h: number; readonly data: Uint8ClampedArray } | null> {
  const bitmap = await createImageBitmap(picture);
  try {
    const context = new OffscreenCanvas(LOOK, LOOK).getContext('2d', { willReadFrequently: true });
    context?.drawImage(bitmap, 0, 0, LOOK, LOOK);
    return context && { w: bitmap.width, h: bitmap.height, data: context.getImageData(0, 0, LOOK, LOOK).data };
  } finally { bitmap.close(); }
}

/** Width and height as the head of a PNG has them; null for another kind of file. */
async function pngSize(picture: Blob): Promise<string | null> {
  const head = new DataView(await picture.slice(0, 24).arrayBuffer());
  return head.byteLength === 24 && head.getUint32(0) === 0x89504e47 && head.getUint32(12) === 0x49484452 ? `${head.getUint32(16)} × ${head.getUint32(20)}` : null;
}

/** For each copied picture, the file the clipboard gave for it: with the same bytes the next paste need not open either. */
const provenFiles = new WeakMap<Blob, string>();
const digestOf = async (file: Blob): Promise<string | null> => (globalThis.crypto?.subtle
  ? new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer())).join() : null);

/** False once another app, or another tab of the browser, has put a picture of its own on the clipboard. */
async function samePicture(copied: Blob, pasted: Blob): Promise<boolean> {
  const [size, pastedSize] = await Promise.all([pngSize(copied), pngSize(pasted)]);
  if (size && pastedSize && size !== pastedSize) return false;
  const digest = await digestOf(pasted);
  if (digest && provenFiles.get(copied) === digest) return true;
  const isSame = looksSame(...await Promise.all([lookOf(copied), lookOf(pasted)]));
  if (isSame && digest) provenFiles.set(copied, digest);
  return isSame;
}

type Look = Awaited<ReturnType<typeof lookOf>>;
function looksSame(a: Look, b: Look): boolean {
  if (!a || !b || a.w !== b.w || a.h !== b.h) return false;
  return a.data.every((value, index) => {
    // Under a see-through pixel a browser may keep any color.
    const alpha = index - (index % 4) + 3;
    return Math.abs(value * (index === alpha ? 1 : a.data[alpha]! / 255) - b.data[index]! * (index === alpha ? 1 : b.data[alpha]! / 255)) <= SHADES;
  });
}

/** How to put layers that lay at `box` in another photo onto this one. */
interface Landing { readonly shift: Point; readonly scale: number }

/** Their own place, moved in as far as a photo of another size needs, or the middle of an area marked for them. */
function landing(box: ContentBox | null, from: Document, onto: Document): Landing {
  const area = onto.selection?.bounds;
  if (!box || (!area && from.width === onto.width && from.height === onto.height)) return { shift: { x: 0, y: 0 }, scale: 1 };
  const scale = Math.min(1, onto.width / box.w, onto.height / box.h);
  const w = box.w * scale, h = box.h * scale;
  const middleOf = area ?? (scale < 1 ? { x: 0, y: 0, w: onto.width, h: onto.height } : null);
  const inside = (at: number, room: number) => Math.round(Math.max(0, Math.min(room, at)));
  return { scale, shift: {
    x: inside(middleOf ? middleOf.x + (middleOf.w - w) / 2 : box.x, onto.width - w) - Math.round(box.x),
    y: inside(middleOf ? middleOf.y + (middleOf.h - h) / 2 : box.y, onto.height - h) - Math.round(box.y),
  } };
}

/** The new layers a share of their size, with the corner of their box where it is; as they are where a mask of a group would not follow. */
function smaller(photo: Document, ids: ReadonlySet<string>, corner: Point, scale: number): Document {
  if (photo.layers.some((layer) => ids.has(layer.id) && layer.type !== 'raster' && layer.hasMask)) return photo;
  const map: LayerSetMap = { a: scale, b: 0, c: 0, d: scale, e: corner.x * (1 - scale), f: corner.y * (1 - scale) };
  return { ...photo, layers: photo.layers.map((layer): Layer => (!ids.has(layer.id) ? layer
    : layer.type === 'raster' ? mappedLayer(layer, map) ?? layer : layerWithMappedAreas(layer, map, photo))) };
}

/** A name that is taken gets "copy", as for a duplicate; in another photo a layer keeps its own. */
function named(photo: Document, rootCopyIds: readonly string[]): Document {
  const roots = new Set(rootCopyIds);
  const others = photo.layers.filter((layer) => !roots.has(layer.id));
  return { ...photo, layers: photo.layers.map((layer) => {
    if (!roots.has(layer.id)) return layer;
    const own = others.some(({ name, parentId }) => name === layer.name && parentId === layer.parentId) ? { ...layer, name: duplicateLayerNameDraft(others, layer) } : layer;
    others.push(own);
    return own;
  }) };
}

/**
 * Pastes the layers that were copied with the picture on the clipboard. Null when the clipboard holds another picture
 * by now, or their pixels went with their photo: then the picture itself is what is pasted.
 */
export async function pasteCopiedLayers({ file, layers, mayPaste, renderer }: {
  readonly file: Blob; readonly layers: CopiedLayers; readonly mayPaste: () => boolean; readonly renderer: Compositor;
}): Promise<{ readonly refusal: string | null; readonly scale: number } | null> {
  const { documentId, looseIds, originalIds, picture, rootIds, source } = layers;
  const wanted = expandedLayerTreeIds(source, rootIds);
  const there = () => source.layers.every((layer) => !wanted.has(layer.id) || (layer.type !== 'raster' && !layer.hasMask)
    || renderer.resources.isLayerResourcePaged(layer.id) || Boolean(renderer.resources.getTexture(layer.id) ?? renderer.resources.getMask(layer.id)));
  const targetId = useEditorStore.getState().document?.id;
  if (!targetId || !there() || !(await samePicture(picture, file).catch(() => false)) || !there()) return null;

  const box = seenBounds(source, rootIds);
  let scale = 1;
  const pasted = (onto: Document): LayersPasted => {
    // A copy made meanwhile lets go of these, and a layer too large for a copy can have been deleted from its photo.
    if (!there()) throw new Error(LAYER_CARRY_COPY.changedAtPaste);
    const { shift, ...place } = landing(box, source, onto);
    scale = place.scale;
    const finish: LayersPasted['finish'] = (brought) => {
      const roots = rootIds.map((id) => brought.copyIds.get(id)!), all = new Set(brought.copyIds.values());
      const active = brought.after.activeLayerId && roots.includes(brought.after.activeLayerId) ? brought.after.activeLayerId : roots.at(-1)!;
      const sized = box && scale < 1 ? smaller(brought.after, all, { x: box.x + shift.x, y: box.y + shift.y }, scale) : brought.after;
      const seated = besideOriginals(named({ ...sized, activeLayerId: active }, roots), brought.copyIds);
      return withLayersAsIn(withNextNumbers(seated, brought.copyIds), brought);
    };
    // With the copied layers still the chosen ones, theirs go right above them, where clipped ones have the same layer below.
    const beside = onto.id === documentId && originalIds.includes(onto.activeLayerId ?? '');
    const photo = rootIds.length === 1 && photoForFrame(source.layers, rootIds);
    return {
      finish, shift, looseIds: beside ? new Set() : looseIds, above: beside ? onto.layers.filter(({ id }) => originalIds.includes(id)).at(-1)?.id : undefined,
      intoFrame: photo ? frameForPlacedImage(onto, photo.size, { pasted: true })?.frame.id : undefined,
    };
  };
  const refusal = await copyLayersIntoOpenPhoto({
    renderer, source, rootIds, targetId, pasted, mayCopy: mayPaste, ownPixels: source.id !== documentId,
  });
  return { refusal, scale };
}
