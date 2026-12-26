/** Edit ▸ Hide Private Details: the faces and the clicked things it finds, and the one step of Undo that hides them. */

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
import type { Document as EditorDocument } from '@/model/Document';
import { createId, createRasterLayer, layerSourceSize, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';
import { paintPastTransparencyLock } from '@/state/transparencyLock';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { PromptDownloadProgress } from '@/ui/canvas/segmentation-lazy/promptSegmentationProtocol';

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
 * The clicked thing, with its edge: from the object finder Ask uses, or, when its model is not on this device, from the
 * colors around the click.
 */
export async function pickThingAtClick(options: {
  readonly sampleKey: string;
  readonly actions: CanvasActions;
  readonly preview: RgbaImageBuffer;
  readonly docWidth: number;
  readonly docHeight: number;
  readonly docX: number;
  readonly docY: number;
  readonly worker: HidePrivateDetailsWorkerClient;
  readonly signal: AbortSignal;
  readonly onDownloadProgress?: (progress: PromptDownloadProgress, cancel: () => void) => void;
}): Promise<HidePrivateRegion | null> {
  const { sampleKey, actions, preview, docWidth, docHeight, docX, docY, worker, signal, onDownloadProgress } = options;
  if (signal.aborted) return null;

  const hidden = ({ rect, mask, contours }: Pick<HidePrivateRegion, 'rect' | 'mask' | 'contours'>): HidePrivateRegion => ({
    id: createId('hide'), kind: 'object', status: 'hidden', rect, mask, contours, seed: freshRedactionSeed(),
  });

  try {
    const { selectAskObject } = await import('@/ui/canvas/segmentation-lazy/askObjectSelector');
    if (signal.aborted) return null;
    const answer = await selectAskObject({
      sampleKey,
      read: () => ({ width: preview.width, height: preview.height, data: preview.data.slice() }),
      readAt: async (maxEdge: number) => {
        if (signal.aborted) return null;
        const liveBridge = useEditorStore.getState().resourceBridge;
        if (liveBridge?.captureCompositeSampleAsync) {
          return liveBridge.captureCompositeSampleAsync(maxEdge, signal);
        }
        return actions.sampleMergedPixels(maxEdge);
      },
      docWidth,
      docHeight,
      points: [{ x: docX, y: docY }],
      mode: 'click',
      signal,
      ...(onDownloadProgress ? { onProgress: onDownloadProgress } : {}),
    });
    if (signal.aborted) return null;
    if (answer.ok) {
      const compact = await worker.compactClickMask(answer.mask, docWidth, docHeight, docX, docY, signal);
      if (signal.aborted) return null;
      if (compact) return hidden(compact);
    }
  } catch {
    if (signal.aborted) return null;
  }

  const local = await worker.clickFallback(preview.data, preview.width, preview.height, docWidth, docHeight, docX, docY, signal);
  return signal.aborted ? null : hidden(local);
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

  const cleared: Cleared[] = [];
  const copies = () => cleared.flatMap(({ before, after }) => [before, after]);
  try {
    const layers: Layer[] = [];
    for (const [index, layer] of doc.layers.entries()) {
      const clear = (kind: Cleared['kind']) => clearUnderneath(bridge, layer, kind, tiles, signal, (item) => { cleared.push(item); });
      const pictureCleared = clearBelow && layer.type === 'raster' && await clear('layer');
      if (clearBelow && layer.hasMask) await clear('mask');
      layers.push(pictureCleared ? asPlainPixels(layer) : layer);
      onProgress?.(0.6 + ((index + 1) / doc.layers.length) * 0.3);
    }
    if (useEditorStore.getState().document !== doc || !drawCover(bridge, cover, tileSet)) throw new Error(COPY.commitFailed);

    // The files that placed layers came from leave the document with the last layer that needs them.
    const needed = new Set(layers.flatMap(({ smartObject }) => smartObject?.originalSourceId ?? []));
    const after: EditorDocument = {
      ...doc,
      layers: [...layers, cover],
      activeLayerId: cover.id,
      originalEmbeddedSources: Object.fromEntries(Object.entries(doc.originalEmbeddedSources).filter(([id]) => needed.has(id))),
    };
    const live = () => useEditorStore.getState().resourceBridge as Painter | null;
    const redo = () => {
      const target = live();
      if (!target) return;
      for (const item of cleared) putBack(target, item, item.after);
      drawCover(target, cover, tileSet);
    };
    const undo = () => {
      const target = live();
      if (!target) return;
      target.disposeLayer(cover.id);
      for (const item of cleared) putBack(target, item, item.before);
    };
    const bytes = tiles.reduce((sum, tile) => sum + tile.rgba.byteLength + tile.mask.byteLength, 0) + cleared.reduce((sum, item) => sum + item.bytes, 0);
    if (!useEditorStore.getState().commitCompletedDocumentResourceCommand(
      'Hide Private Details', doc, after, redo, undo, copies(), bytes, { selectedLayerIdsAfter: [cover.id] },
    )) throw new Error(COPY.commitFailed);
    return true;
  } catch (error) {
    // Whatever went wrong, the photo is as it was.
    for (const item of cleared) putBack(bridge, item, item.before);
    for (const copy of copies()) bridge.disposeBackup(copy);
    bridge.disposeLayer(cover.id);
    throw error;
  }
}
