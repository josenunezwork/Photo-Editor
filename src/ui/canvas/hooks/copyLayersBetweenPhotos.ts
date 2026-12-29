import type { Compositor } from '@/engine/Compositor';
import { admitDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { layerContentBounds, unionBox, type ContentBox } from '@/lib/layer/layerContentBounds';
import { photoFrameHolding } from '@/lib/layer/photoFrame';
import { replaceLayers, type Document } from '@/model/Document';
import { cloneEmbeddedSources } from '@/model/EmbeddedSource';
import { createId, findLayerById, layerSourceSize, type Layer } from '@/model/Layer';
import { assertLutAssetAdmission, cloneLutAssets, lutAssetForDigest } from '@/model/LutAsset';
import { flushPendingRasterCommit, hasLiveRasterGesture, useEditorStore } from '@/state/editorStore';
import {
  cloneLayerForest, expandedLayerTreeIds, insertionIndexAboveActive, layerCountHistoryLabel, parentBesideActive, parentForNewLayer,
} from '@/state/layerStateHelpers';
import { createSourceLayerPixels } from '@/state/sourceLayerPixels';
import { LAYER_CARRY_COPY } from '@/ui/canvas/layerCarryCopy';
import { acquireDocumentResourceVisit, pageInactiveDocument } from './documentTabPaging';
import { updateMovedLayerOffsets } from './gestureGeometry';
import { frameForPlacedImage } from './placedSet';

export interface LayersBroughtIn {
  readonly after: Document;
  /** The new layer of each copied one. */
  readonly copyIds: ReadonlyMap<string, string>;
  readonly textures: ReadonlyArray<{ readonly sourceId: string; readonly target: Layer }>;
}

/** What Paste does otherwise than a drag to another photo. */
export interface LayersPasted {
  readonly shift: { readonly x: number; readonly y: number };
  readonly intoFrame?: string;
  /** The layer they go right above, in the same group as it; left out, that is the active one. */
  readonly above?: string;
  /** Clipped layers that come without the layer they were clipped to. */
  readonly looseIds: ReadonlySet<string>;
  /** Puts the new layers where they belong and names them; nothing has pixels yet. */
  readonly finish: (brought: LayersBroughtIn, target: Document) => LayersBroughtIn;
}

/** Whether the layer it is clipped to is copied too; alone it would clip to whatever lies under it in the other photo. */
function baseGoesAlong(source: Document, layer: Layer, copied: ReadonlySet<string>): boolean {
  const siblings = source.layers.filter((other) => other.parentId === layer.parentId);
  let at = siblings.indexOf(layer) - 1;
  while (at >= 0 && siblings[at]!.clipToBelow) at -= 1;
  return at >= 0 && copied.has(siblings[at]!.id);
}

/** The chosen layers that are clipped to one that is not chosen. */
export function looseLayerIds(source: Document, rootIds: readonly string[]): ReadonlySet<string> {
  const copied = expandedLayerTreeIds(source, rootIds);
  return new Set(source.layers.filter((layer) => rootIds.includes(layer.id) && layer.clipToBelow && !baseGoesAlong(source, layer, copied)).map(({ id }) => id));
}

/** Words and shapes brought to a photo whose photo layer is the chosen one: right above it, a blur over the photo would smear them. */
function marksForThePhoto(layers: readonly Layer[], target: Document): boolean {
  return target.layers.find(({ type }) => type === 'raster')?.id === target.activeLayerId
    && layers.every(({ text, type, vector }) => type === 'group' || Boolean(text ?? vector));
}

/**
 * The target photo with the layers above its active one, or on top of everything when they are marks for the photo
 * itself: text, masks, styles and effects stay what they are.
 */
export function documentWithLayersFrom(
  source: Document, rootIds: readonly string[], target: Document, shift: { x: number; y: number }, { above, looseIds }: Partial<Pick<LayersPasted, 'above' | 'looseIds'>> = {},
): LayersBroughtIn {
  const { clones, idMap, resourcePairs } = cloneLayerForest(source, rootIds);
  const copied = expandedLayerTreeIds(source, rootIds);
  const originals = new Map(source.layers.filter((layer) => copied.has(layer.id)).map((layer) => [idMap.get(layer.id)!, layer]));
  const seat = above === undefined ? target : { ...target, activeLayerId: above };
  const parentId = above === undefined ? parentForNewLayer(target) : parentBesideActive(seat);
  let lutAssets = target.lutAssets;
  const embedded = { ...target.originalEmbeddedSources };

  const layers = clones.map((clone): Layer => {
    const original = originals.get(clone.id)!;
    const isRoot = original.parentId === null || !copied.has(original.parentId);
    const effects = clone.effects.map((effect) => {
      const asset = effect.type === '3d-lut' && typeof effect.params.assetId === 'string' ? source.lutAssets[effect.params.assetId] : undefined;
      if (!asset) return effect;
      const held = lutAssetForDigest(lutAssets, asset.digest);
      if (held) return { ...effect, params: { ...effect.params, assetId: held.id } };
      const own = lutAssets[asset.id] ? { ...asset, data: asset.data, id: createId('lut') } : asset;
      assertLutAssetAdmission(lutAssets, own);
      lutAssets = cloneLutAssets({ ...lutAssets, [own.id]: own });
      return { ...effect, params: { ...effect.params, assetId: own.id } };
    });
    const embeddedId = clone.smartObject?.originalSourceId;
    if (embeddedId && source.originalEmbeddedSources[embeddedId]) embedded[embeddedId] = source.originalEmbeddedSources[embeddedId];
    // An adjustment or a group without a mask covers its photo, whatever that photo's size.
    const coversPhoto = clone.type !== 'raster' && !clone.hasMask && clone.offset.x === 0 && clone.offset.y === 0
      && clone.size.w === source.width && clone.size.h === source.height;
    return {
      ...clone,
      name: original.name,
      parentId: isRoot ? parentId : clone.parentId,
      clipToBelow: clone.clipToBelow && (!isRoot || (looseIds ? !looseIds.has(original.id) : baseGoesAlong(source, original, copied))),
      effects,
      ...(coversPhoto ? { size: { w: target.width, h: target.height }, sourceSize: { w: target.width, h: target.height } } : {}),
    };
  });

  const stack = [...target.layers];
  const onTop = parentId === null && marksForThePhoto(layers, target);
  stack.splice(onTop ? stack.length : insertionIndexAboveActive(seat, parentId), 0, ...layers);
  const activeId = (source.activeLayerId && idMap.get(source.activeLayerId)) || idMap.get(rootIds[rootIds.length - 1]!)!;
  const placed = replaceLayers({ ...target, lutAssets, originalEmbeddedSources: cloneEmbeddedSources(embedded) }, stack, activeId);
  // Every mask travels with its layer here, also one that is not linked to it.
  const linked = new Set(layers.map((layer) => layer.id));
  const together = { ...placed, layers: placed.layers.map((layer) => (linked.has(layer.id) && !layer.maskLinked ? { ...layer, maskLinked: true } : layer)) };
  const offsets = Object.fromEntries(together.layers.filter((layer) => linked.has(layer.id)).map((layer) => [layer.id, layer.offset]));
  const moved = updateMovedLayerOffsets(together, offsets, shift.x, shift.y);
  const after = { ...moved, layers: moved.layers.map((layer) => {
    const original = originals.get(layer.id);
    return original && original.maskLinked !== layer.maskLinked ? { ...layer, maskLinked: original.maskLinked } : layer;
  }) };
  return withLayersAsIn(after, { copyIds: idMap, textures: resourcePairs });
}

/** The same layers brought in, as `after` has them now. */
export function withLayersAsIn(after: Document, { copyIds, textures }: Omit<LayersBroughtIn, 'after'>): LayersBroughtIn {
  const byId = new Map(after.layers.map((layer) => [layer.id, layer]));
  return { after, copyIds, textures: textures.map(({ sourceId, target }) => ({ sourceId, target: byId.get(target.id)! })) };
}

/** The copy in the empty frame it was dropped on, filling it; as it was when that frame has gone. */
function inFrame(brought: LayersBroughtIn, frameId: string): LayersBroughtIn {
  const { after, textures } = brought;
  const [{ sourceId, target }] = textures as [LayersBroughtIn['textures'][number]];
  const seat = frameForPlacedImage(after, target.size, { intoFrame: frameId });
  if (!seat || seat.frame.id !== frameId || seat.replaced) return brought;
  const photo: Layer = { ...target, clipToBelow: true, offset: seat.offset, parentId: seat.frame.parentId, size: seat.size };
  const layers = after.layers.filter((layer) => layer.id !== target.id);
  layers.splice(layers.indexOf(seat.frame) + 1, 0, photo);
  return { ...brought, after: replaceLayers(after, layers, photo.id), textures: [{ sourceId, target: photo }] };
}

/** The box a person sees of these layers; null for layers without pixels, which act on the whole photo. */
export function seenBounds(photo: Document, rootIds: readonly string[]): ContentBox | null {
  const ids = expandedLayerTreeIds(photo, rootIds);
  const pictures = photo.layers.filter((layer) => ids.has(layer.id) && layer.type === 'raster'
    && !(layer.clipToBelow && ids.has(photoFrameHolding(photo.layers, layer)?.id ?? '')));
  const shown = pictures.filter((layer) => layer.visible);
  return unionBox((shown.length > 0 ? shown : pictures).map(layerContentBounds));
}

const STEP_POLL_MS = 30;
/** An edit that stays open, such as a crop, is not waited for longer; a stroke is, for as long as the pointer is down. */
const LONGEST_STEP_MS = 4000;

/** A stroke begun after the paste key ends first: a step that lands inside it would take it back. */
async function stepInProgressEnded(targetId: string, mayCopy: () => boolean): Promise<void> {
  const deadline = Date.now() + LONGEST_STEP_MS;
  while (useEditorStore.getState().document?.id === targetId && (hasLiveRasterGesture() || (!mayCopy() && Date.now() < deadline))) {
    await new Promise((resolve) => { setTimeout(resolve, STEP_POLL_MS); });
  }
}

/**
 * Copies layers into the open photo as one step, out of a photo that is no longer the open one or, when they are
 * `pasted`, out of what was copied. `pasted` is asked at the landing, for the photo as it is then: a person may have worked
 * on it since the key. Layers with `ownPixels` need no photo loaded, so they do not wait for one that is being put away.
 * Returns why it could not, or null.
 */
export async function copyLayersIntoOpenPhoto({ ownPixels, renderer, source, rootIds, targetId, mayCopy, pasted, ...dragged }: {
  renderer: Compositor; source: Document; rootIds: readonly string[]; targetId: string; mayCopy: () => boolean; ownPixels?: boolean;
} & ({ shift: { x: number; y: number }; intoFrame?: string; pasted?: undefined } | { shift?: undefined; intoFrame?: undefined; pasted: (target: Document) => LayersPasted })): Promise<string | null> {
  const release = ownPixels ? () => undefined : await acquireDocumentResourceVisit(renderer);
  let loadedHere = false;
  try {
    const wanted = expandedLayerTreeIds(source, rootIds);
    for (const layer of source.layers) {
      if (!wanted.has(layer.id) || !renderer.resources.isLayerResourcePaged(layer.id)) continue;
      loadedHere = true;
      await renderer.resources.hydrateLayerResource(layer.id);
    }
    if (pasted) await stepInProgressEnded(targetId, mayCopy);
    // Nothing below waits: what is read here is what the step is made from.
    if (pasted) flushPendingRasterCommit();
    const { commitDocumentChange, document: target, history } = useEditorStore.getState();
    if (target?.id !== targetId || !mayCopy()) return pasted ? LAYER_CARRY_COPY.changedAtPaste : LAYER_CARRY_COPY.changed;
    let copied: LayersBroughtIn;
    let { intoFrame } = dragged;
    try {
      const paste = pasted?.(target);
      copied = documentWithLayersFrom(source, rootIds, target, paste?.shift ?? dragged.shift!, paste);
      if (paste) { copied = paste.finish(copied, target); intoFrame = paste.intoFrame; }
    }
    // What a photo may hold of 3D LUTs and embedded files has a limit, and the limit names itself.
    catch (error) { return error instanceof Error ? error.message : LAYER_CARRY_COPY.failed; }
    const { after, copyIds, textures } = intoFrame ? inFrame(copied, intoFrame) : copied;
    const admission = admitDocumentByteGrowth({ beforeDocument: target, afterDocument: after, historyBytes: history.estimatedMemoryBytes, history });
    if (!admission.admitted) return admission.refusal.message;
    const made: string[] = [];
    try {
      for (const { sourceId, target: layer } of textures) {
        made.push(layer.id);
        const original = findLayerById(source.layers, sourceId)!, from = layerSourceSize(original), to = layerSourceSize(layer);
        // A badge that came to one with the same number says the next one, which can need more room than its layer had.
        if (from.w === to.w && from.h === to.h) renderer.duplicateLayerTexture(sourceId, layer);
        else renderer.createLayerTexture(layer);
        if (layer.text !== original.text) createSourceLayerPixels(() => useEditorStore.getState().resourceBridge).renderTextLayerPixels(layer);
      }
      commitDocumentChange(layerCountHistoryLabel(pasted ? 'Paste' : 'Copy', rootIds.length), target, after,
        pasted ? { selectedLayerIdsAfter: rootIds.map((id) => copyIds.get(id)!) } : undefined);
    } catch (error) {
      for (const id of made) renderer.disposeLayerResource(id);
      throw error;
    }
    return null;
  } finally {
    if (loadedHere) await pageInactiveDocument(renderer, source).catch(() => { /* The next visit tries again. */ });
    release();
  }
}
