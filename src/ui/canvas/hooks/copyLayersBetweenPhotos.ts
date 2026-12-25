import type { Compositor } from '@/engine/Compositor';
import { admitDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { replaceLayers, type Document } from '@/model/Document';
import { cloneEmbeddedSources } from '@/model/EmbeddedSource';
import { createId, type Layer } from '@/model/Layer';
import { assertLutAssetAdmission, cloneLutAssets, lutAssetForDigest } from '@/model/LutAsset';
import { useEditorStore } from '@/state/editorStore';
import { cloneLayerForest, expandedLayerTreeIds, insertionIndexAboveActive, layerCountHistoryLabel, parentForNewLayer } from '@/state/layerStateHelpers';
import { LAYER_CARRY_COPY } from '@/ui/canvas/layerCarryCopy';
import { acquireDocumentResourceVisit, pageInactiveDocument } from './documentTabPaging';
import { updateMovedLayerOffsets } from './gestureGeometry';
import { frameForPlacedImage } from './placedSet';

interface CopiedLayers {
  readonly after: Document;
  readonly textures: ReadonlyArray<{ readonly sourceId: string; readonly target: Layer }>;
}

/** Whether the layer it is clipped to is copied too; alone it would clip to whatever lies under it in the other photo. */
function baseGoesAlong(source: Document, layer: Layer, copied: ReadonlySet<string>): boolean {
  const siblings = source.layers.filter((other) => other.parentId === layer.parentId);
  let at = siblings.indexOf(layer) - 1;
  while (at >= 0 && siblings[at]!.clipToBelow) at -= 1;
  return at >= 0 && copied.has(siblings[at]!.id);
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
export function documentWithLayersFrom(source: Document, rootIds: readonly string[], target: Document, shift: { x: number; y: number }): CopiedLayers {
  const { clones, idMap, resourcePairs } = cloneLayerForest(source, rootIds);
  const copied = expandedLayerTreeIds(source, rootIds);
  const originals = new Map(source.layers.filter((layer) => copied.has(layer.id)).map((layer) => [idMap.get(layer.id)!, layer]));
  const parentId = parentForNewLayer(target);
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
      clipToBelow: clone.clipToBelow && (!isRoot || baseGoesAlong(source, original, copied)),
      effects,
      ...(coversPhoto ? { size: { w: target.width, h: target.height }, sourceSize: { w: target.width, h: target.height } } : {}),
    };
  });

  const stack = [...target.layers];
  const onTop = parentId === null && marksForThePhoto(layers, target);
  stack.splice(onTop ? stack.length : insertionIndexAboveActive(target, parentId), 0, ...layers);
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
  const byId = new Map(after.layers.map((layer) => [layer.id, layer]));
  return { after, textures: resourcePairs.map(({ sourceId, target: { id } }) => ({ sourceId, target: byId.get(id)! })) };
}

/** The copy in the empty frame it was dropped on, filling it; as it was when that frame has gone. */
function inFrame({ after, textures }: CopiedLayers, frameId: string): CopiedLayers {
  const [{ sourceId, target }] = textures as [CopiedLayers['textures'][number]];
  const seat = frameForPlacedImage(after, target.size, { intoFrame: frameId });
  if (!seat || seat.frame.id !== frameId || seat.replaced) return { after, textures };
  const photo: Layer = { ...target, clipToBelow: true, offset: seat.offset, parentId: seat.frame.parentId, size: seat.size };
  const layers = after.layers.filter((layer) => layer.id !== target.id);
  layers.splice(layers.indexOf(seat.frame) + 1, 0, photo);
  return { after: replaceLayers(after, layers, photo.id), textures: [{ sourceId, target: photo }] };
}

/** Copies layers of a photo that is no longer the open one into the open one, as one step. Returns why it could not, or null. */
export async function copyLayersIntoOpenPhoto({ intoFrame, renderer, source, rootIds, targetId, shift, mayCopy }: {
  renderer: Compositor; source: Document; rootIds: readonly string[]; targetId: string; shift: { x: number; y: number }; intoFrame?: string; mayCopy: () => boolean;
}): Promise<string | null> {
  const release = await acquireDocumentResourceVisit(renderer);
  let loadedHere = false;
  try {
    const wanted = expandedLayerTreeIds(source, rootIds);
    for (const layer of source.layers) {
      if (!wanted.has(layer.id) || !renderer.resources.isLayerResourcePaged(layer.id)) continue;
      loadedHere = true;
      await renderer.resources.hydrateLayerResource(layer.id);
    }
    // Nothing below waits: what is read here is what the step is made from.
    const { commitDocumentChange, document: target, history } = useEditorStore.getState();
    if (target?.id !== targetId || !mayCopy()) return LAYER_CARRY_COPY.changed;
    let copied: CopiedLayers;
    try { copied = documentWithLayersFrom(source, rootIds, target, shift); }
    // What a photo may hold of 3D LUTs and embedded files has a limit, and the limit names itself.
    catch (error) { return error instanceof Error ? error.message : LAYER_CARRY_COPY.failed; }
    const { after, textures } = intoFrame ? inFrame(copied, intoFrame) : copied;
    const admission = admitDocumentByteGrowth({ beforeDocument: target, afterDocument: after, historyBytes: history.estimatedMemoryBytes, history });
    if (!admission.admitted) return admission.refusal.message;
    const made: string[] = [];
    try {
      for (const { sourceId, target: layer } of textures) {
        made.push(layer.id);
        renderer.duplicateLayerTexture(sourceId, layer);
      }
      commitDocumentChange(layerCountHistoryLabel('Copy', rootIds.length), target, after);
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
