/**
 * Orchestrates tapped-object finding (`askObjectSelector.ts`), worker-side overlapping-tile face detection
 * (`subjectCutout.worker.ts` + `selfie_multiclass_256x256.tflite`), and single-Undo full-resolution commit
 * for Edit ▸ Hide Private Details….
 */

import type { DetectedFaceCandidate } from '@/lib/pixelOps/hidePrivate/findPrivateFaces';
import {
  HIDE_PRIVATE_LAYER_NAME,
  type HidePrivateRegion,
  type HidePrivateStyle,
} from '@/lib/pixelOps/hidePrivate/hidePrivateTypes';
import type { HidePrivateDetailsWorkerClient } from '@/lib/pixelOps/hidePrivate/hidePrivateDetailsWorkerClient';
import {
  assembleTilesToPatch,
  freshRedactionSeed,
  type RenderedRedactionPatch,
  type RenderedRedactionTileSet,
  type RgbaImageBuffer,
} from '@/lib/pixelOps/hidePrivate/redactPixels';
import type { Document as EditorDocument } from '@/model/Document';
import { createId, createRasterLayer, layerSourceSize, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { PromptDownloadProgress } from '@/ui/canvas/segmentation-lazy/promptSegmentationProtocol';

import { HIDE_PRIVATE_COPY as COPY } from './hidePrivateDetailsCopy';
import {
  buildLayerEraseClusters,
  eraseHiddenPixelsFromLayerRgba,
  layerFootprintHitsHiddenTiles,
} from './hidePrivateLayerErase';

export interface FindFacesResult {
  readonly faces: readonly DetectedFaceCandidate[];
  /** True when the on-device LiteRT face model could not run in this environment (not an abort). */
  readonly unavailable?: boolean;
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

/**
 * Runs the bundled `selfie_multiclass_256x256.tflite` person model over overlapping multi-scale tiles inside the
 * LiteRT worker (`subjectCutout.worker.ts`), keeping all inference off the main UI thread with immediate Cancel and
 * automatic idle worker disposal.
 */
export async function findFacesOnDevice(
  preview: RgbaImageBuffer,
  docWidth: number,
  docHeight: number,
  signal: AbortSignal,
  onProgress?: (fraction: number) => void,
): Promise<FindFacesResult> {
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
  try {
    const { runFindPrivateFacesWorker } = await import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient');
    if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    const faces = await runFindPrivateFacesWorker(
      { width: preview.width, height: preview.height, rgba: preview.data },
      docWidth,
      docHeight,
      signal,
      onProgress,
    );
    return { faces };
  } catch (error) {
    if (signal.aborted || isAbortError(error)) {
      throw new DOMException('Cancelled', 'AbortError');
    }
    return { faces: [], unavailable: true };
  }
}

/**
 * Finds the edge of a clicked thing using `askObjectSelector.ts` (untouched), passing `readAt` for high-resolution
 * zoom refinement and `onDownloadProgress` so any consented model download shows cancelable progress. Compacts the
 * returned document-sized mask off the main thread in `hidePrivateDetails.worker.ts`, falling back to our local
 * edge-aware stroke-bridging grab when the optional object model is unavailable.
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
      if (compact) {
        return {
          id: createId('hide'),
          kind: 'object',
          status: 'hidden',
          rect: compact.rect,
          mask: compact.mask,
          contours: compact.contours,
          seed: freshRedactionSeed(),
        };
      }
    }
  } catch {
    if (signal.aborted) return null;
  }

  // Fallback: fast on-device edge-aware local region grab in our worker (zero network calls).
  const local = await worker.clickFallback(preview.data, preview.width, preview.height, docWidth, docHeight, docX, docY, signal);
  if (signal.aborted) return null;
  return {
    id: createId('hide'),
    kind: 'object',
    status: 'hidden',
    rect: local.rect,
    mask: local.mask,
    contours: local.contours,
    seed: freshRedactionSeed(),
  };
}

function readLayerPixelsBestEffort(bridge: LayerResourceBridge, layer: Layer): Promise<RgbaImageBuffer | null> {
  if (bridge.readLayerPixelsAsync) return bridge.readLayerPixelsAsync(layer);
  return Promise.resolve(bridge.readLayerPixels?.(layer) ?? null);
}

interface CompactSavedTile {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
}

/** Uploads the compact hidden-details tiles into `hiddenLayer` using scissored `applyImageRegion` when available. */
async function uploadHiddenDetailsLayer(
  bridge: LayerResourceBridge,
  hiddenLayer: Layer,
  tileSet: RenderedRedactionTileSet,
  options?: { readonly signal?: AbortSignal; readonly onProgress?: (fraction: number) => void },
): Promise<boolean> {
  const { unionRect, tiles } = tileSet;
  if (bridge.applyImageRegion) {
    bridge.createLayer(hiddenLayer, [0, 0, 0, 0]);
    for (let i = 0; i < tiles.length; i += 1) {
      if (options?.signal?.aborted) return false;
      const tile = tiles[i]!;
      const ok = bridge.applyImageRegion(
        hiddenLayer.id,
        'layer',
        '',
        unionRect.w,
        unionRect.h,
        { x: tile.x - unionRect.x, y: tile.y - unionRect.y, w: tile.width, h: tile.height },
        tile.rgba,
        1,
        true,
        'srgb',
      );
      if (!ok) return false;
      options?.onProgress?.((i + 1) / Math.max(1, tiles.length));
    }
    return true;
  }

  const assembled = assembleTilesToPatch(tileSet);
  if (bridge.installLayerPixelsCheckedAsync) {
    return bridge.installLayerPixelsCheckedAsync(hiddenLayer, assembled.width, assembled.height, assembled.rgba, {
      ...(options?.signal ? { signal: options.signal } : {}),
      stripRows: 256,
      ...(options?.onProgress ? { onProgress: options.onProgress } : {}),
    });
  }
  if (bridge.installLayerPixelsChecked) {
    return bridge.installLayerPixelsChecked(hiddenLayer, assembled.width, assembled.height, assembled.rgba);
  }
  bridge.createLayer(hiddenLayer, [0, 0, 0, 0]);
  bridge.applyImage(hiddenLayer.id, 'layer', assembled.width, assembled.height, assembled.rgba, 1, true, 'srgb');
  return true;
}

/** Reinstalls `"Hidden details"` synchronously during Redo from compact per-region tiles (never retains a full-canvas buffer). */
function replayHiddenDetailsLayer(
  live: LayerResourceBridge,
  hiddenLayer: Layer,
  unionRect: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
  savedTiles: readonly CompactSavedTile[],
): void {
  if (live.applyImageRegion) {
    live.createLayer(hiddenLayer, [0, 0, 0, 0]);
    for (const tile of savedTiles) {
      live.applyImageRegion(
        hiddenLayer.id,
        'layer',
        '',
        unionRect.w,
        unionRect.h,
        { x: tile.x - unionRect.x, y: tile.y - unionRect.y, w: tile.width, h: tile.height },
        tile.rgba,
        1,
        true,
        'srgb',
      );
    }
    return;
  }
  const assembled = assembleTilesToPatch({
    unionRect,
    tiles: savedTiles.map((tile) => ({ ...tile, mask: new Uint8Array(tile.width * tile.height) })),
  });
  if (live.installLayerPixelsChecked) {
    live.installLayerPixelsChecked(hiddenLayer, assembled.width, assembled.height, assembled.rgba);
  } else {
    live.createLayer(hiddenLayer, [0, 0, 0, 0]);
    live.applyImage(hiddenLayer.id, 'layer', assembled.width, assembled.height, assembled.rgba, 1, true, 'srgb');
  }
}

/**
 * Commits all hidden regions to the open document as ONE step of Undo:
 * - Creates one layer named `"Hidden details"` at the top of the layer stack using compact disjoint tiles.
 * - When `removeFromProject` is true, destructively zeroes out hidden pixels (both RGB and alpha) on overlapping
 *   underlying raster layers via GPU dirty-rect `applySelectionCoverage` (preserving 16-bit RGBA16F on every untouched
 *   pixel and honoring rotation in radians and perspective `layer.quad`), detaches hit Smart Objects / live vectors,
 *   and wipes hit editable text layers (`content`, `runs`, `paragraphs`, and `name`).
 * - Records rollback entries BEFORE any live GPU mutation so OOM (`TextureRefusedError`) or Cancel leaves nothing damaged.
 * - One Undo removes `"Hidden details"` and restores every erased layer atomically.
 */
export async function commitHiddenDetailsToDocument(options: {
  readonly doc: EditorDocument;
  readonly actions: CanvasActions;
  readonly preview: RgbaImageBuffer;
  readonly regions: readonly HidePrivateRegion[];
  readonly style: HidePrivateStyle;
  readonly removeFromProject: boolean;
  readonly worker: HidePrivateDetailsWorkerClient;
  readonly signal: AbortSignal;
  readonly onProgress?: (fraction: number, step: string) => void;
}): Promise<boolean> {
  const { doc, actions, preview, regions, style, removeFromProject, worker, signal, onProgress } = options;
  const hiddenRegions = regions.filter((item) => item.status === 'hidden');
  if (hiddenRegions.length === 0) return false;

  const bridge = useEditorStore.getState().resourceBridge;
  if (!bridge) throw new Error(COPY.commitFailed);

  onProgress?.(0.05, COPY.buildingFull);
  let fullSource: RgbaImageBuffer | null = null;
  let ownsFullSource = false;
  if (preview.width === doc.width && preview.height === doc.height) {
    fullSource = preview;
  } else if (actions.readExportPreviewPixels) {
    fullSource = await actions.readExportPreviewPixels({
      document: doc,
      revision: doc.revision,
      signal,
      scope: 'document',
    });
    ownsFullSource = true;
  } else {
    fullSource = actions.sampleMergedPixels(Math.max(doc.width, doc.height));
    ownsFullSource = true;
  }
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
  if (!fullSource) throw new Error(COPY.commitFailed);

  if (useEditorStore.getState().document !== doc) throw new Error(COPY.commitFailed);

  const tileSet = await worker.renderFull(
    fullSource.data,
    fullSource.width,
    fullSource.height,
    hiddenRegions,
    style,
    signal,
    (f) => onProgress?.(0.15 + f * 0.45, COPY.buildingFull),
    ownsFullSource,
  );
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
  if (!tileSet || tileSet.tiles.length === 0) return false;

  const { unionRect, tiles } = tileSet;
  const hiddenLayer: Layer = createRasterLayer({
    name: HIDE_PRIVATE_LAYER_NAME,
    width: unionRect.w,
    height: unionRect.h,
    offset: { x: unionRect.x, y: unionRect.y },
  });

  // Rollback entries are registered BEFORE any live mutation so OOM (`TextureRefusedError`) always restores live layers.
  const rollbackRestores: { readonly layerId: string; readonly beforeId: string }[] = [];
  const modifiedLayers: { readonly layerId: string; readonly beforeId: string; readonly afterId: string; readonly bytes: number }[] = [];
  const createdBackups: string[] = [];
  let hiddenCreated = false;

  const rollback = () => {
    const live = useEditorStore.getState().resourceBridge;
    if (!live) return;
    for (const item of rollbackRestores) {
      try { live.restoreLayer(item.beforeId, item.layerId); } catch { /* Best-effort rollback. */ }
    }
    for (const id of createdBackups) {
      try { live.disposeBackup(id); } catch { /* Best-effort cleanup. */ }
    }
    if (hiddenCreated) {
      try { live.disposeLayer(hiddenLayer.id); } catch { /* Best-effort cleanup. */ }
    }
  };

  try {
    const updatedLayers: Layer[] = doc.layers.map((layer) => ({ ...layer }));
    const strippedSourceIds = new Set<string>();

    if (removeFromProject) {
      onProgress?.(0.62, COPY.erasingBelow);
      const rasterIndices: number[] = [];
      for (let i = 0; i < updatedLayers.length; i += 1) {
        if (updatedLayers[i]!.type === 'raster') rasterIndices.push(i);
      }

      for (let ri = 0; ri < rasterIndices.length; ri += 1) {
        if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
        const layerIndex = rasterIndices[ri]!;
        const layer = updatedLayers[layerIndex]!;

        let didErase = false;

        if (bridge.applySelectionCoverage) {
          // GPU dirty-rect masked erasure: untouched 16-bit RGBA16F pixels stay bit-identical and no full-frame readback runs.
          const canonical = layerSourceSize(layer);
          const srcW = Math.max(1, Math.round(canonical.w));
          const srcH = Math.max(1, Math.round(canonical.h));
          const pixelBounds = bridge.readLayerPixelBounds?.(layer) ?? null;
          const clusters = await buildLayerEraseClusters(layer, tiles, {
            sourceWidth: srcW,
            sourceHeight: srcH,
            pixelBounds,
            signal,
          });
          if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');

          if (clusters.length > 0) {
            const beforeId = createId('hide-before');
            const afterId = createId('hide-after');
            bridge.copyLayer(layer.id, beforeId);
            createdBackups.push(beforeId);
            // Register rollback BEFORE mutating live layer so any subsequent OOM/error restores it cleanly.
            rollbackRestores.push({ layerId: layer.id, beforeId });

            // Pass 1: overwrite RGB inside masked clusters to linear (0, 0, 0) while leaving unmasked 16-bit texels bit-identical.
            for (const cluster of clusters) {
              if (!bridge.applySelectionCoverage(layer.id, 'layer', beforeId, srcW, srcH, cluster.rect, cluster.coverage, [0, 0, 0, 1], false, 1)) {
                throw new Error(COPY.commitFailed);
              }
            }
            // Copy RGB-zeroed layer into `afterId`, then Pass 2 clears alpha to 0 so hidden texels become strictly [0, 0, 0, 0].
            bridge.copyLayer(layer.id, afterId);
            createdBackups.push(afterId);
            for (const cluster of clusters) {
              if (!bridge.applySelectionCoverage(layer.id, 'layer', afterId, srcW, srcH, cluster.rect, cluster.coverage, [0, 0, 0, 0], true, 1)) {
                throw new Error(COPY.commitFailed);
              }
            }
            bridge.copyLayer(layer.id, afterId);

            modifiedLayers.push({
              layerId: layer.id,
              beforeId,
              afterId,
              bytes: srcW * srcH * 8,
            });
            didErase = true;
          }
        } else {
          // Fallback path for minimal non-GPU test bridges: still honors `layerTransform.ts` (radians + perspective quad).
          const layerPixels = await readLayerPixelsBestEffort(bridge, layer);
          if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
          if (layerPixels) {
            const changed = eraseHiddenPixelsFromLayerRgba(
              layerPixels.data,
              layer,
              layerPixels.width,
              layerPixels.height,
              tiles,
            );
            if (changed) {
              const beforeId = createId('hide-before');
              const afterId = createId('hide-after');
              bridge.copyLayer(layer.id, beforeId);
              createdBackups.push(beforeId);
              rollbackRestores.push({ layerId: layer.id, beforeId });

              const replaced = bridge.replaceLayerPixelsChecked
                ? bridge.replaceLayerPixelsChecked(layer, layerPixels.width, layerPixels.height, layerPixels.data)
                : (() => {
                  bridge.applyImage(layer.id, 'layer', layerPixels.width, layerPixels.height, layerPixels.data, 1, true, 'srgb');
                  return true;
                })();
              if (!replaced) throw new Error(COPY.commitFailed);

              bridge.copyLayer(layer.id, afterId);
              createdBackups.push(afterId);
              modifiedLayers.push({
                layerId: layer.id,
                beforeId,
                afterId,
                bytes: layerPixels.width * layerPixels.height * 4,
              });
              didErase = true;
            }
          }
        }

        if (didErase) {
          let nextLayer = updatedLayers[layerIndex]!;
          if (nextLayer.smartObject) {
            if (nextLayer.smartObject.originalSourceId) strippedSourceIds.add(nextLayer.smartObject.originalSourceId);
            const { smartObject: _removedSmart, ...rest } = nextLayer;
            nextLayer = rest;
          }
          if (nextLayer.vector) {
            // Detach live vector geometry so covered vector shapes cannot remain in the project file or re-rasterize on edit.
            const { vector: _removedVector, ...rest } = nextLayer;
            nextLayer = rest;
          }
          updatedLayers[layerIndex] = nextLayer;
        }
        onProgress?.(0.62 + ((ri + 1) / Math.max(1, rasterIndices.length)) * 0.2, COPY.erasingBelow);
      }

      // Wipe editable text metadata ONLY for text layers whose footprint actually intersects a hidden tile mask.
      for (let i = 0; i < updatedLayers.length; i += 1) {
        const layer = updatedLayers[i]!;
        if (layer.text && layerFootprintHitsHiddenTiles(layer, tiles)) {
          const { runs: _runs, paragraphs: _paragraphs, ...textRest } = layer.text;
          updatedLayers[i] = {
            ...layer,
            name: 'Hidden text',
            visible: false,
            text: { ...textRest, content: '' },
          };
        }
      }
    }

    if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    onProgress?.(0.84, COPY.uploadingLayer);

    hiddenCreated = true;
    const installedOk = await uploadHiddenDetailsLayer(bridge, hiddenLayer, tileSet, {
      signal,
      onProgress: (f) => onProgress?.(0.84 + f * 0.14, COPY.uploadingLayer),
    });
    if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    if (!installedOk) throw new Error(COPY.commitFailed);

    // Retain ONLY compact per-region tiles in the Redo closure (never a giant union canvas buffer).
    const savedTiles: readonly CompactSavedTile[] = tiles.map((tile: RenderedRedactionPatch) => ({
      x: tile.x,
      y: tile.y,
      width: tile.width,
      height: tile.height,
      rgba: tile.rgba,
    }));

    // Prune any smart-object embedded source bytes no longer referenced by any remaining layer.
    let nextEmbeddedSources = doc.originalEmbeddedSources;
    if (strippedSourceIds.size > 0 && doc.originalEmbeddedSources) {
      const stillReferenced = new Set<string>();
      for (const layer of updatedLayers) {
        if (layer.smartObject?.originalSourceId) stillReferenced.add(layer.smartObject.originalSourceId);
      }
      const nextMap: Record<string, Blob> = {};
      for (const [key, blob] of Object.entries(doc.originalEmbeddedSources)) {
        if (stillReferenced.has(key)) nextMap[key] = blob;
      }
      nextEmbeddedSources = nextMap;
    }

    const afterDoc: EditorDocument = {
      ...doc,
      layers: [...updatedLayers, hiddenLayer],
      activeLayerId: hiddenLayer.id,
      ...(nextEmbeddedSources !== doc.originalEmbeddedSources ? { originalEmbeddedSources: nextEmbeddedSources } : {}),
    };

    const retainedTileBytes = savedTiles.reduce((sum, tile) => sum + tile.rgba.byteLength, 0);
    const totalBytes = retainedTileBytes + modifiedLayers.reduce((sum, item) => sum + item.bytes * 2, 0);

    const redo = () => {
      const live = useEditorStore.getState().resourceBridge;
      if (!live) return;
      for (const item of modifiedLayers) {
        live.restoreLayer(item.afterId, item.layerId);
      }
      replayHiddenDetailsLayer(live, hiddenLayer, unionRect, savedTiles);
    };

    const undo = () => {
      const live = useEditorStore.getState().resourceBridge;
      if (!live) return;
      live.disposeLayer(hiddenLayer.id);
      for (const item of modifiedLayers) {
        live.restoreLayer(item.beforeId, item.layerId);
      }
    };

    const state = useEditorStore.getState();
    if (state.document !== doc) throw new Error(COPY.commitFailed);
    const witness = state.commitCompletedDocumentResourceCommand(
      'Hide Private Details',
      doc,
      afterDoc,
      redo,
      undo,
      createdBackups,
      totalBytes,
      { selectedLayerIdsAfter: [hiddenLayer.id] },
    );
    if (!witness) throw new Error(COPY.commitFailed);
    onProgress?.(1, COPY.uploadingLayer);
    return true;
  } catch (error) {
    rollback();
    throw error;
  }
}
