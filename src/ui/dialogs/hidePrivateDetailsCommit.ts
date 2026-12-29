/** Edit ▸ Hide Private Details: the faces and the clicked things it finds, and the one step of Undo that hides them. */

import { opSpatialPadPx } from '@/engine/ops/opSpatialClass';
import { getOpDefinition, opDisplayLabel } from '@/engine/ops/registry';
import type { DetectedFaceCandidate } from '@/lib/pixelOps/hidePrivate/findPrivateFaces';
import {
  HIDE_PRIVATE_LAYER_NAME,
  type HidePrivateRegion,
  type HidePrivateStyle,
} from '@/lib/pixelOps/hidePrivate/hidePrivateTypes';
import type { HidePrivateDetailsWorkerClient } from '@/lib/pixelOps/hidePrivate/hidePrivateDetailsWorkerClient';
import {
  freshRedactionSeed,
  type RenderedRedactionPatch,
  type RenderedRedactionTileSet,
  type RgbaImageBuffer,
} from '@/lib/pixelOps/hidePrivate/redactPixels';
import { maskCompositeGeometry, maskGeometry } from '@/lib/layer/maskProperties';
import type { AdjustmentOpType } from '@/model/AdjustmentNode';
import type { Document as EditorDocument } from '@/model/Document';
import { createId, createRasterLayer, layerSourceSize, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';
import { expandedLayerTreeIds, removeLayerForest } from '@/state/layerStateHelpers';
import { paintPastTransparencyLock } from '@/state/transparencyLock';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { FinderDownload, FinderUse, PressedPicture, PressPoint } from '@/ui/canvas/put-behind-lazy/thingInPicture';

import { HIDE_PRIVATE_COPY as COPY } from './hidePrivateDetailsCopy';
import { buildLayerEraseClusters } from './hidePrivateLayerErase';

export interface FindFacesResult {
  readonly faces: readonly DetectedFaceCandidate[];
  /** True when the on-device LiteRT face model could not run in this environment (not an abort). */
  readonly unavailable?: boolean;
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

const cancelled = () => new DOMException('Cancelled', 'AbortError');

/** Runs the bundled model of a person over overlapping parts of the photo, in the worker that holds it. */
export async function findFacesOnDevice(
  preview: RgbaImageBuffer,
  docWidth: number,
  docHeight: number,
  signal: AbortSignal,
  onProgress?: (fraction: number) => void,
): Promise<FindFacesResult> {
  if (signal.aborted) throw cancelled();
  try {
    const { runFindPrivateFacesWorker } = await import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient');
    if (signal.aborted) throw cancelled();
    const faces = await runFindPrivateFacesWorker(
      { width: preview.width, height: preview.height, rgba: preview.data },
      docWidth,
      docHeight,
      signal,
      onProgress,
    );
    return { faces };
  } catch (error) {
    if (signal.aborted || isAbortError(error)) throw cancelled();
    return { faces: [], unavailable: true };
  }
}

/**
 * The clicked thing with its edge, looked for as Put Behind looks for it, but only what lies right at the click: the
 * plate, not the car. With `guess` (the person wants no object finder) it goes by what is round the click.
 */
export async function pickThingAtClick({ picture, point, worker, signal, guess, onDownload }: {
  readonly picture: PressedPicture;
  readonly point: PressPoint;
  readonly worker: HidePrivateDetailsWorkerClient;
  readonly signal: AbortSignal;
  readonly guess: boolean;
  readonly onDownload: (progress: FinderDownload) => void;
}): Promise<{ readonly region: HidePrivateRegion | null; readonly finder: FinderUse }> {
  const { thingInPicture } = await import('@/ui/canvas/put-behind-lazy/thingInPicture');
  const { finder, thing } = await thingInPicture(picture, point, signal, { guess, onDownload, part: true });
  const found = thing && await worker.compactClickMask(thing, picture.width, picture.height, point.x, point.y, signal);
  return { finder, region: found && { id: createId('hide'), kind: 'object', status: 'hidden', ...found, seed: freshRedactionSeed() } };
}

type Painter = LayerResourceBridge & Required<Pick<LayerResourceBridge, 'applyImageRegion' | 'applySelectionCoverage'>>;

/** One picture or mask that was cleared under the cover, with the copies Undo and Redo put back. */
interface Cleared {
  readonly layerId: string;
  readonly kind: 'layer' | 'mask';
  readonly before: string;
  readonly after: string;
  readonly bytes: number;
}

function putBack(bridge: LayerResourceBridge, { layerId, kind }: Cleared, copy: string): void {
  if (kind === 'mask') bridge.restoreMask(copy, layerId);
  else bridge.restoreLayer(copy, layerId);
}

/**
 * Clears the hidden places out of one layer's picture, its colors first and then its opacity, as a file keeps the colors
 * of clear pixels too. A mask can hold the photo as well (made from a color or from the light in it): there the places
 * turn white, which nobody sees under the cover. `begin` is told before anything changes. False when none lies on it.
 */
async function clearUnderneath(
  bridge: Painter,
  layer: Layer,
  kind: Cleared['kind'],
  tiles: readonly RenderedRedactionPatch[],
  signal: AbortSignal,
  begin: (cleared: Cleared) => void,
): Promise<boolean> {
  const { w, h } = layerSourceSize(layer);
  const clusters = await buildLayerEraseClusters(kind === 'mask' ? maskCompositeGeometry(maskGeometry(layer)) : layer, tiles, {
    sourceWidth: w,
    sourceHeight: h,
    pixelBounds: kind === 'layer' ? bridge.readLayerPixelBounds?.(layer) ?? null : null,
    signal,
  });
  if (signal.aborted) throw cancelled();
  if (clusters.length === 0) return false;

  const copy = (id: string) => { if (kind === 'mask') bridge.copyMask(layer.id, id); else bridge.copyLayer(layer.id, id); };
  // A layer that keeps its transparency would keep the shape of what is hidden.
  const paint = (from: string, color: readonly [number, number, number, number], erase: boolean) => paintPastTransparencyLock(() => {
    for (const { rect, coverage } of clusters) {
      if (!bridge.applySelectionCoverage(layer.id, kind, from, w, h, rect, coverage, color, erase)) throw new Error(COPY.commitFailed);
    }
  });
  const cleared: Cleared = {
    layerId: layer.id, kind, before: createId('hide-before'), after: createId('hide-after'), bytes: w * h * (kind === 'mask' ? 1 : 8) * 2,
  };
  copy(cleared.before);
  begin(cleared);
  if (kind === 'mask') {
    paint(cleared.before, [1, 1, 1, 1], false);
  } else {
    paint(cleared.before, [0, 0, 0, 1], false);
    copy(cleared.after);
    paint(cleared.after, [0, 0, 0, 0], true);
  }
  copy(cleared.after);
  return true;
}

/** Plain pixels: the words, the shape or the placed file a layer was drawn from would still show what is hidden in it. */
function asPlainPixels({ smartObject: _file, text, vector: _shape, ...layer }: Layer): Layer {
  // A text layer is often named after its words.
  return text ? { ...layer, name: 'Text' } : layer;
}

/** Draws the cover place by place, so nothing as large as the photo is held for Undo. */
function drawCover(bridge: Painter, cover: Layer, { unionRect, tiles }: RenderedRedactionTileSet): boolean {
  bridge.createLayer(cover, [0, 0, 0, 0]);
  return tiles.every(({ x, y, width, height, rgba }) => bridge.applyImageRegion(
    cover.id, 'layer', '', unionRect.w, unionRect.h, { x: x - unionRect.x, y: y - unionRect.y, w: width, h: height }, rgba, 1, true, 'srgb',
  ));
}

/** One dropped layer behind Cleaned Page, with the GPU copies Undo restores. */
interface DroppedLayerBackup {
  readonly layer: Layer;
  readonly layerBackup: string | null;
  readonly maskBackup: string | null;
  readonly bytes: number;
}

function restoreDroppedLayers(bridge: LayerResourceBridge, backups: readonly DroppedLayerBackup[]): void {
  for (const backup of backups) {
    if (backup.layerBackup) {
      bridge.replaceLayer(backup.layerBackup, backup.layer.id, backup.maskBackup ?? undefined);
    } else if (backup.maskBackup) {
      bridge.createMask(backup.layer, 1);
      bridge.replaceMask(backup.maskBackup, backup.layer.id);
    }
  }
}

/**
 * Top-level hidden layer roots strictly below a visible full-canvas `Cleaned Page` layer.
 * Only these raw source layers hidden by Clean Up a Page are dropped on destructive redaction —
 * unrelated hidden layers in the document or above Cleaned Page are left untouched.
 */
export function cleanedPageHiddenSourceRootIds(doc: EditorDocument): readonly string[] {
  let cleanedIndex = -1;
  for (let index = doc.layers.length - 1; index >= 0; index -= 1) {
    const layer = doc.layers[index]!;
    if (
      layer.id.startsWith('cleaned-page-')
      && layer.type === 'raster'
      && layer.visible
      && layer.parentId === null
      && !layer.clipToBelow
      && layer.opacity >= 0.99
      && layer.blendMode === 'normal'
      && !layer.hasMask
      && !layer.rotation
      && !layer.quad
      && layer.offset.x <= 0
      && layer.offset.y <= 0
      && layer.offset.x + layer.size.w >= doc.width
      && layer.offset.y + layer.size.h >= doc.height
    ) {
      cleanedIndex = index;
      break;
    }
  }
  if (cleanedIndex <= 0) return [];
  const topLevelBelow = doc.layers.slice(0, cleanedIndex).filter((layer) => layer.parentId === null);
  const rootIds: string[] = [];
  for (let i = 0; i < topLevelBelow.length; i += 1) {
    const layer = topLevelBelow[i]!;
    if (layer.visible) continue;
    const nextVisible = topLevelBelow.slice(i + 1).find((sibling) => sibling.visible);
    if (nextVisible?.clipToBelow) continue;
    rootIds.push(layer.id);
  }
  return rootIds;
}

/** A shift of a few pixels stays inside the edge people and the finder leave round a thing. */
const SMALL_SHIFT_PX = 8;

/**
 * The settings that move the photo; while all of them are zero it lies where its layer holds it. A filter without a row
 * counts as moving it. Chromatic Aberration moves red and blue only, round a photo that stays.
 */
const MOVED_BY: Partial<Record<AdjustmentOpType, readonly string[]>> = {
  'lens-correction': ['main', 'edge', 'zoom'],
  'lens-distortion': ['main', 'edge', 'zoom'],
  twirl: ['angle'],
  pinch: ['amount'],
  glitch: ['amount'],
  'chromatic-aberration': [],
};

/**
 * The first filter that shows the photo somewhere else than its layer holds it, or null. The cut goes by where layers
 * lie, so under such a filter it would miss, and layered files would still hold what is hidden. A layer that is switched
 * off counts too, a filter that is switched off on its own layer or group does nothing.
 */
function filterThatBends(doc: EditorDocument): string | null {
  for (const layer of doc.layers) {
    if (!layer.visible && layer.type !== 'raster') continue;
    for (const node of layer.effects) {
      if (!node.enabled || MOVED_BY[node.type]?.every((name) => node.params[name] === 0)) continue;
      const { category } = getOpDefinition(node.type);
      // A blur smears to both sides of a thing that stays in its place, Radial Blur too.
      if (category === 'Blur') continue;
      const reach = opSpatialPadPx(node, layerSourceSize(layer));
      if (reach === null || (reach > SMALL_SHIFT_PX && category === 'Distort')) return opDisplayLabel(node.type);
    }
  }
  return null;
}

/**
 * Puts one layer, "Hidden details", over the document, as one step of Undo. With `clearBelow` nothing of what it hides is
 * left in the layers under it, so no file made of the document holds it. Stopped or failed, it changes nothing.
 */
export async function commitHiddenDetailsToDocument(options: {
  readonly doc: EditorDocument;
  readonly actions: CanvasActions;
  readonly preview: RgbaImageBuffer;
  readonly regions: readonly HidePrivateRegion[];
  readonly style: HidePrivateStyle;
  readonly clearBelow: boolean;
  readonly worker: HidePrivateDetailsWorkerClient;
  readonly signal: AbortSignal;
  readonly onProgress?: (fraction: number) => void;
}): Promise<boolean> {
  const { doc, actions, preview, style, clearBelow, worker, signal, onProgress } = options;
  const regions = options.regions.filter((item) => item.status === 'hidden');
  if (regions.length === 0) return false;

  const bridge = useEditorStore.getState().resourceBridge as Painter | null;
  if (!bridge) throw new Error(COPY.commitFailed);
  const bends = clearBelow ? filterThatBends(doc) : null;
  if (bends) throw new Error(COPY.bentPhoto(bends));

  const whole = preview.width === doc.width && preview.height === doc.height;
  const photo = whole ? preview
    : actions.readExportPreviewPixels
      ? await actions.readExportPreviewPixels({ document: doc, revision: doc.revision, signal, scope: 'document' })
      : actions.sampleMergedPixels(Math.max(doc.width, doc.height));
  if (signal.aborted) throw cancelled();
  if (!photo || useEditorStore.getState().document !== doc) throw new Error(COPY.commitFailed);

  const tileSet = await worker.renderFull(
    photo.data, photo.width, photo.height, regions, style, signal, (fraction) => onProgress?.(0.1 + fraction * 0.5), !whole,
  );
  if (signal.aborted) throw cancelled();
  if (!tileSet || tileSet.tiles.length === 0) return false;

  const { unionRect, tiles } = tileSet;
  const cover = createRasterLayer({
    name: HIDE_PRIVATE_LAYER_NAME,
    width: unionRect.w,
    height: unionRect.h,
    offset: { x: unionRect.x, y: unionRect.y },
  });

  const dropRootIds = clearBelow ? cleanedPageHiddenSourceRootIds(doc) : [];
  const droppedIds = dropRootIds.length > 0 ? expandedLayerTreeIds(doc, dropRootIds) : new Set<string>();
  const droppedLayers = droppedIds.size > 0 ? doc.layers.filter((layer) => droppedIds.has(layer.id)) : [];
  const droppedEffectIds = droppedLayers.flatMap((layer) => layer.effects.map((effect) => effect.id));

  const cleared: Cleared[] = [];
  const droppedBackups: DroppedLayerBackup[] = [];
  const capturedDropBackupIds: string[] = [];
  let disposedDropped = false;
  const copies = () => [
    ...cleared.flatMap(({ before, after }) => [before, after]),
    ...capturedDropBackupIds,
  ];
  try {
    for (const dropped of droppedLayers) {
      if (dropped.type !== 'raster' && !dropped.hasMask) continue;
      const sourceSize = layerSourceSize(dropped);
      const layerBackup = dropped.type === 'raster' ? createId('hide-drop-layer') : null;
      const maskBackup = dropped.hasMask ? createId('hide-drop-mask') : null;
      if (layerBackup) {
        bridge.copyLayer(dropped.id, layerBackup);
        capturedDropBackupIds.push(layerBackup);
      }
      if (maskBackup) {
        bridge.copyMask(dropped.id, maskBackup);
        capturedDropBackupIds.push(maskBackup);
      }
      const retainedTextures = Number(layerBackup !== null) + Number(maskBackup !== null);
      droppedBackups.push({ layer: dropped, layerBackup, maskBackup, bytes: sourceSize.w * sourceSize.h * 8 * retainedTextures });
    }

    const baseDoc = dropRootIds.length > 0 ? removeLayerForest(doc, dropRootIds) : doc;
    const layers: Layer[] = [];
    for (const [index, layer] of baseDoc.layers.entries()) {
      const clear = (kind: Cleared['kind']) => clearUnderneath(bridge, layer, kind, tiles, signal, (item) => { cleared.push(item); });
      const pictureCleared = clearBelow && layer.type === 'raster' && await clear('layer');
      if (clearBelow && layer.hasMask) await clear('mask');
      layers.push(pictureCleared ? asPlainPixels(layer) : layer);
      onProgress?.(0.6 + ((index + 1) / Math.max(1, baseDoc.layers.length)) * 0.3);
    }
    if (useEditorStore.getState().document !== doc || !drawCover(bridge, cover, tileSet)) throw new Error(COPY.commitFailed);

    if (droppedIds.size > 0) {
      for (const layerId of droppedIds) bridge.disposeLayer(layerId);
      bridge.invalidateEffectCaches?.(droppedEffectIds);
      disposedDropped = true;
    }

    // The files that placed layers came from leave the document with the last layer that needs them.
    const needed = new Set(layers.flatMap(({ smartObject }) => smartObject?.originalSourceId ?? []));
    const after: EditorDocument = {
      ...baseDoc,
      layers: [...layers, cover],
      activeLayerId: cover.id,
      originalEmbeddedSources: Object.fromEntries(Object.entries(doc.originalEmbeddedSources).filter(([id]) => needed.has(id))),
    };
    const live = () => useEditorStore.getState().resourceBridge as Painter | null;
    const redo = () => {
      const target = live();
      if (!target) return;
      for (const item of cleared) putBack(target, item, item.after);
      if (droppedIds.size > 0) {
        for (const layerId of droppedIds) target.disposeLayer(layerId);
        target.invalidateEffectCaches?.(droppedEffectIds);
      }
      drawCover(target, cover, tileSet);
    };
    const undo = () => {
      const target = live();
      if (!target) return;
      target.disposeLayer(cover.id);
      if (droppedBackups.length > 0) restoreDroppedLayers(target, droppedBackups);
      for (const item of cleared) putBack(target, item, item.before);
    };
    const bytes = tiles.reduce((sum, tile) => sum + tile.rgba.byteLength + tile.mask.byteLength, 0)
      + cleared.reduce((sum, item) => sum + item.bytes, 0)
      + droppedBackups.reduce((sum, item) => sum + item.bytes, 0);
    if (!useEditorStore.getState().commitCompletedDocumentResourceCommand(
      'Hide Private Details', doc, after, redo, undo, copies(), bytes, { selectedLayerIdsAfter: [cover.id] },
    )) throw new Error(COPY.commitFailed);
    return true;
  } catch (error) {
    // Whatever went wrong, the photo is as it was.
    if (disposedDropped) restoreDroppedLayers(bridge, droppedBackups);
    for (const item of cleared) putBack(bridge, item, item.before);
    for (const copy of copies()) bridge.disposeBackup(copy);
    bridge.disposeLayer(cover.id);
    throw error;
  }
}
