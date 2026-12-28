import type { Compositor } from '@/engine/Compositor';
import { TextureRefusedError } from '@/engine/gl/textureRefusedError';
import type { DocumentTabSession } from '@/lib/document/documentTabs';
import { admitPredictedDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { estimateDocumentRetainedBytes } from '@/lib/document/documentTabs';
import { PLACED_LIGHT_LUT_ID } from '@/lib/effect/effectName';
import { CONTACT_SHADOW_COPY } from '@/lib/layer/contactShadowCopy';
import { nextTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import { documentSelectionToSource } from '@/lib/layer/layerTransform';
import { BACKGROUND_REPLACEMENT_COPY } from '@/lib/selection/backgroundReplacementCopy';
import type { CutoutEdge, PhotoMaskTarget } from '@/lib/selection/photoMaskLayers';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import { pruneUnreferencedLutAssets, replaceLayers, withLutAsset, type Document } from '@/model/Document';
import { createId, createRasterLayer, type Layer } from '@/model/Layer';
import { createLutAsset, lutAssetByteLength, lutAssetForDigest, type LutAsset } from '@/model/LutAsset';
import type { Selection } from '@/model/Selection';
import { cleanCutoutEdges, cutoutEdgeBytes } from '@/state/cutoutEdgeWrite';
import { layerName } from '@/state/editorStateHelpers';
import { useEditorStore } from '@/state/editorStore';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';
import type { ShadowPixels } from '@/state/slices/addFromAnotherPhoto';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { BackdropReview } from '@/ui/canvas/hooks/useBackgroundReplacement';
import { runCutoutEdgeWorker } from '@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient';
import { partOf, type Grain, type Picture, type Rect } from '@/ui/dialogs/add-from-photo-lazy/fitToPlace';
import { openPhotoFile, openPhotoTab, type OtherPhoto } from '@/ui/dialogs/add-from-photo-lazy/otherPhoto';

import {
  applyBackdropFitToEffects,
  applyBackdropFitToMaskProperties,
  backdropFrameRect,
  buildSpreadEdgeTilesAsync,
  computeBackdropFitFromOtherPhoto,
  coverPlacement,
  planPhotoBackdropDocument,
  replacedShadowForGround,
  spreadEdgeColors,
  subjectDocumentBox,
  type PhotoBackdropOptions,
} from './photoBackdropFit';

const THING_EDGE = 512;
const NEAR_SIDE = 512;
const PREVIEW_EDGE = 2048;
const MAX_TEXTURE_FALLBACK = 8192;
const MAX_SPREAD_PX = 8;

export interface BackdropFitSummary {
  readonly light: LutAsset;
  readonly blur: number;
  readonly grain: Grain | null;
  readonly shadow: ShadowPixels | null;
}

export interface PhotoBackdropSession {
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly frame: Rect;
  readonly fit: BackdropFitSummary;
  readonly updatePreview: (options: PhotoBackdropOptions) => void;
  readonly keep: (options: PhotoBackdropOptions, onProgress?: (fraction: number) => void, signal?: AbortSignal) => Promise<boolean | string>;
  readonly dispose: () => void;
}

const isAbortError = (error: unknown): boolean => error instanceof DOMException && error.name === 'AbortError';

const yieldFrame = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const yieldPaint = () => new Promise<void>((resolve) => {
  if (typeof requestAnimationFrame === 'function' && (typeof globalThis.document === 'undefined' || !globalThis.document.hidden)) {
    requestAnimationFrame(() => resolve());
  } else {
    setTimeout(resolve, 0);
  }
});

/** Converts `[0, 1]` float coverage into `Uint8Array` bytes in short slices so 24 MP masks never stall the main thread. */
async function floatMaskToAlpha8Async(data: Float32Array, signal: AbortSignal): Promise<Uint8Array> {
  const out = new Uint8Array(data.length);
  const chunk = 524_288;
  for (let start = 0; start < data.length; start += chunk) {
    if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    const end = Math.min(data.length, start + chunk);
    for (let i = start; i < end; i += 1) {
      const v = data[i]!;
      out[i] = v <= 0 ? 0 : v >= 1 ? 255 : Math.round(v * 255);
    }
    if (end < data.length) await yieldFrame();
  }
  return out;
}

/** Extracts red-channel alpha bytes from an RGBA mask sample in non-blocking slices. */
async function extractRedChannelAsync(rgba: Uint8Array, pixelCount: number, signal: AbortSignal): Promise<Uint8Array> {
  const out = new Uint8Array(pixelCount);
  const chunk = 524_288;
  for (let start = 0; start < pixelCount; start += chunk) {
    if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    const end = Math.min(pixelCount, start + chunk);
    for (let i = start; i < end; i += 1) out[i] = rgba[i * 4]!;
    if (end < pixelCount) await yieldFrame();
  }
  return out;
}

/** True when `layer` maps 1:1 to the document grid, so `selection` needs no resampling copy. */
function isIdentityLayerGrid(layer: Layer, selection: Selection): boolean {
  return layer.offset.x === 0
    && layer.offset.y === 0
    && layer.size.w === selection.width
    && layer.size.h === selection.height
    && layer.sourceSize.w === selection.width
    && layer.sourceSize.h === selection.height
    && !layer.rotation
    && !layer.quad;
}

/** Resamples a document-space `[0, 1]` selection into a `width × height` byte mask in non-blocking slices. */
async function sampleSelectionMaskAsync(selection: Selection, width: number, height: number, signal: AbortSignal): Promise<Uint8Array> {
  const out = new Uint8Array(width * height);
  const { data, height: sh, width: sw } = selection;
  const band = 256;
  for (let y0 = 0; y0 < height; y0 += band) {
    if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    const yEnd = Math.min(height, y0 + band);
    for (let y = y0; y < yEnd; y += 1) {
      const sy = Math.min(sh - 1, Math.floor(((y + 0.5) * sh) / height));
      const sRow = sy * sw, dRow = y * width;
      for (let x = 0; x < width; x += 1) {
        const sx = Math.min(sw - 1, Math.floor(((x + 0.5) * sw) / width));
        const v = data[sRow + sx]!;
        out[dRow + x] = v <= 0 ? 0 : v >= 1 ? 255 : Math.round(v * 255);
      }
    }
    if (yEnd < height) await yieldFrame();
  }
  return out;
}

/** Resamples an RGBA mask sample (red channel) into `width × height` bytes. */
function sampleMaskPicture(mask: Picture, width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height);
  const { data, height: sh, width: sw } = mask;
  for (let y = 0; y < height; y += 1) {
    const sy = Math.min(sh - 1, Math.floor(((y + 0.5) * sh) / height));
    const sRow = sy * sw, dRow = y * width;
    for (let x = 0; x < width; x += 1) {
      const sx = Math.min(sw - 1, Math.floor(((x + 0.5) * sw) / width));
      out[dRow + x] = data[(sRow + sx) * 4]!;
    }
  }
  return out;
}

/** Samples a document-space rectangle of the selection mask into a `rect.w × rect.h` byte mask. */
function cropSelectionMask(selection: Selection, rect: Rect): Uint8Array {
  const w = Math.max(1, Math.round(rect.w)), h = Math.max(1, Math.round(rect.h));
  const out = new Uint8Array(w * h);
  const rx = Math.round(rect.x), ry = Math.round(rect.y);
  for (let y = 0; y < h; y += 1) {
    const sy = Math.max(0, Math.min(selection.height - 1, ry + y));
    for (let x = 0; x < w; x += 1) {
      const sx = Math.max(0, Math.min(selection.width - 1, rx + x));
      out[y * w + x] = Math.round(Math.min(1, Math.max(0, selection.data[sy * selection.width + sx]!)) * 255);
    }
  }
  return out;
}

function descendantIds(layers: readonly Layer[], rootId: string): Set<string> {
  const ids = new Set<string>([rootId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const layer of layers) {
      if (layer.parentId && ids.has(layer.parentId) && !ids.has(layer.id)) {
        ids.add(layer.id);
        grew = true;
      }
    }
  }
  return ids;
}

/** Transient document containing only `target.layer` (and its group children), unmasked and unadjusted, for reading the subject and its original surroundings. */
function unmaskedSubjectDocument(target: PhotoMaskTarget): Document {
  const { document, layer } = target;
  const keep = descendantIds(document.layers, layer.id);
  const layers = document.layers
    .filter((entry) => keep.has(entry.id))
    .map((entry) => (entry.id === layer.id
      ? { ...entry, blendIf: undefined, blendMode: 'normal' as const, clipToBelow: false, effects: [], hasMask: false, opacity: 1, parentId: null, styles: [], visible: true }
      : entry));
  return { ...document, selection: null, revision: nextTransientRenderRevision(document.revision), layers };
}

interface ReadSubjectSamples {
  readonly previewPhoto: Picture | null;
  readonly previewMask: Uint8Array | null;
  readonly thingWhole: Picture;
  readonly thingNear: Picture;
  readonly thingBox: Rect;
}

async function readSubjectSamples(
  renderer: Compositor,
  target: PhotoMaskTarget,
  selection: Selection | null,
  includePreview: boolean,
  signal: AbortSignal,
): Promise<ReadSubjectSamples | null> {
  const { document, layer } = target;
  const unmasked = unmaskedSubjectDocument(target);
  const [previewPhoto, wholePhoto] = await Promise.all([
    includePreview
      ? renderer.captureCompositeSampleAsync(unmasked, PREVIEW_EDGE, signal, undefined, Math.max(document.width, document.height) > PREVIEW_EDGE)
      : Promise.resolve(null),
    renderer.captureCompositeSampleAsync(unmasked, THING_EDGE, signal, undefined, true),
  ]);
  if ((includePreview && !previewPhoto) || !wholePhoto || signal.aborted) return null;

  let previewMask: Uint8Array | null = null;
  let existingMaskFull: Picture | null = null;
  if (selection?.bounds) {
    if (previewPhoto) previewMask = await sampleSelectionMaskAsync(selection, previewPhoto.width, previewPhoto.height, signal);
  } else {
    const maskSample = renderer.captureEffectiveMaskSample(layer, includePreview ? PREVIEW_EDGE : THING_EDGE);
    if (!maskSample) return null;
    existingMaskFull = maskSample;
    if (previewPhoto) previewMask = sampleMaskPicture(maskSample, previewPhoto.width, previewPhoto.height);
  }

  const thingWhole: Picture = { width: wholePhoto.width, height: wholePhoto.height, data: Uint8Array.from(wholePhoto.data) };
  const wholeMask = selection?.bounds
    ? await sampleSelectionMaskAsync(selection, thingWhole.width, thingWhole.height, signal)
    : sampleMaskPicture(existingMaskFull!, thingWhole.width, thingWhole.height);
  for (let i = 0; i < wholeMask.length; i += 1) thingWhole.data[i * 4 + 3] = wholeMask[i]!;

  const thingBox = subjectDocumentBox(thingWhole, { w: document.width, h: document.height });
  if (!thingBox) return null;

  const nearW = Math.min(NEAR_SIDE, document.width);
  const nearH = Math.min(NEAR_SIDE, document.height);
  const nearX = Math.round(Math.min(document.width - nearW, Math.max(0, thingBox.x + thingBox.w / 2 - nearW / 2)));
  const nearY = Math.round(Math.min(document.height - nearH, Math.max(0, thingBox.y + thingBox.h / 2 - nearH / 2)));
  const nearRect: Rect = { x: nearX, y: nearY, w: nearW, h: nearH };
  const nearRead = previewPhoto && previewPhoto.width === document.width && previewPhoto.height === document.height
    ? partOf(previewPhoto, nearRect, 1)
    : await renderer.readCompositeRegionPixelsSrgbAsync(unmasked, nearRect, signal);
  if (!nearRead || signal.aborted) return null;
  const thingNear: Picture = { width: nearRead.width, height: nearRead.height, data: Uint8Array.from(nearRead.data) };

  let nearMask: Uint8Array;
  if (selection?.bounds) {
    nearMask = cropSelectionMask(selection, nearRect);
  } else {
    const sx0 = (nearRect.x / document.width) * existingMaskFull!.width;
    const sy0 = (nearRect.y / document.height) * existingMaskFull!.height;
    const sw = (nearRect.w / document.width) * existingMaskFull!.width;
    const sh = (nearRect.h / document.height) * existingMaskFull!.height;
    nearMask = new Uint8Array(thingNear.width * thingNear.height);
    for (let y = 0; y < thingNear.height; y += 1) {
      const my = Math.min(existingMaskFull!.height - 1, Math.max(0, Math.floor(sy0 + ((y + 0.5) * sh) / thingNear.height)));
      for (let x = 0; x < thingNear.width; x += 1) {
        const mx = Math.min(existingMaskFull!.width - 1, Math.max(0, Math.floor(sx0 + ((x + 0.5) * sw) / thingNear.width)));
        nearMask[y * thingNear.width + x] = existingMaskFull!.data[(my * existingMaskFull!.width + mx) * 4]!;
      }
    }
  }
  for (let i = 0; i < nearMask.length; i += 1) thingNear.data[i * 4 + 3] = nearMask[i]!;

  return { previewPhoto, previewMask, thingWhole, thingNear, thingBox };
}

/**
 * Cleans cutout edge tiles in paint-friendly slices so 24 MP photos never stall the main thread.
 * Captures all pre-edit backup tiles before writing any cleaned tiles so GPU reads never wait on
 * freshly submitted writes (avoiding per-batch GPU pipeline flushes).
 */
async function cleanCutoutEdgesAsync(
  bridge: LayerResourceBridge,
  edges: readonly CutoutEdge[],
  signal: AbortSignal,
): Promise<(live: LayerResourceBridge) => void> {
  const before: { id: string; tiles: ReturnType<NonNullable<LayerResourceBridge['captureDrawableTiles']>> }[] = [];
  const putBack = (live: LayerResourceBridge) => {
    for (const { id, tiles } of before) live.restoreDrawableTiles?.(id, 'layer', tiles);
  };
  if (!bridge.captureDrawableTiles || !bridge.restoreDrawableTiles || !bridge.applyImageRegion) return putBack;
  const READ_BATCH = 8;
  const WRITE_BATCH = 6;
  try {
    // Phase 1: capture all original tiles before any writes (zero read-after-write hazards).
    for (const { layerId, tiles } of edges) {
      let sliceStart = performance.now();
      for (let i = 0; i < tiles.length; i += READ_BATCH) {
        if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
        const chunk = tiles.slice(i, i + READ_BATCH);
        const rects = chunk.map(({ rect: { x, y, w, h } }) => ({ x, y, width: w, height: h }));
        before.push({ id: layerId, tiles: bridge.captureDrawableTiles(layerId, 'layer', layerId, rects, { preferHalfFloat: true }) });
        if (i + READ_BATCH < tiles.length && performance.now() - sliceStart >= 8) {
          await yieldPaint();
          sliceStart = performance.now();
        }
      }
    }
    await yieldPaint();
    // Phase 2: write all cleaned tiles in short animation-frame slices.
    for (const { layerId, size, tiles } of edges) {
      let sliceStart = performance.now();
      for (let i = 0; i < tiles.length; i += WRITE_BATCH) {
        if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
        const end = Math.min(tiles.length, i + WRITE_BATCH);
        for (let k = i; k < end; k += 1) {
          const { pixels, rect } = tiles[k]!;
          if (!bridge.applyImageRegion(layerId, 'layer', layerId, size.w, size.h, rect, pixels, 1, true)) {
            throw new Error('The edge of the cut-out could not be cleaned.');
          }
        }
        if (end < tiles.length && performance.now() - sliceStart >= 8) {
          await yieldPaint();
          sliceStart = performance.now();
        }
      }
    }
  } catch (error) {
    putBack(bridge);
    throw error;
  }
  return putBack;
}

async function installPixelsAsync(
  bridge: LayerResourceBridge,
  layer: Layer,
  width: number,
  height: number,
  data: Uint8Array,
  signal: AbortSignal,
  onProgress?: (fraction: number) => void,
): Promise<boolean> {
  if (bridge.installLayerPixelsCheckedAsync) {
    return bridge.installLayerPixelsCheckedAsync(layer, width, height, data, { signal, stripRows: 128, onProgress }).catch(() => false);
  }
  return bridge.installLayerPixelsChecked?.(layer, width, height, data) === true;
}

async function installMaskAsync(
  bridge: LayerResourceBridge,
  layer: Layer,
  width: number,
  height: number,
  alpha8: Uint8Array,
  signal: AbortSignal,
): Promise<boolean> {
  if (bridge.installLayerMaskCheckedAsync) {
    return bridge.installLayerMaskCheckedAsync(layer, width, height, alpha8, { signal, stripRows: 128 }).catch(() => false);
  }
  const floats = new Float32Array(alpha8.length);
  for (let i = 0; i < alpha8.length; i += 1) floats[i] = alpha8[i]! / 255;
  bridge.createMask(layer, 1);
  (bridge.uploadMaskTopDown ?? bridge.uploadMask)(layer.id, width, height, floats);
  return true;
}

/** Shared atomic 1-Undo Keep used by both interactive `PhotoBackdropSession.keep` and headless `applyPhotoBackdropFromTab`. */
async function commitPhotoBackdrop(params: {
  readonly source: Document;
  readonly bridge: LayerResourceBridge;
  readonly renderer: Compositor;
  readonly target: PhotoMaskTarget;
  readonly selection: Selection | null;
  readonly other: OtherPhoto;
  readonly fit: BackdropFitSummary;
  readonly frame: Rect;
  readonly options: PhotoBackdropOptions;
  readonly keepSignal: AbortSignal;
  readonly isAlive: () => boolean;
  readonly onProgress?: (fraction: number) => void;
  readonly beforeInstall?: () => void;
}): Promise<boolean | string> {
  const { bridge, fit, frame, isAlive, keepSignal, onProgress, options, other, renderer, selection, source, target } = params;
  const alive = () => !keepSignal.aborted && isAlive()
    && useEditorStore.getState().document === source
    && useEditorStore.getState().resourceBridge === bridge;

  if (!alive()) return keepSignal.aborted ? false : BACKGROUND_REPLACEMENT_COPY.unavailable;

  onProgress?.(0.05);
  let bgFull: Picture;
  try {
    const [full] = await Promise.all([
      other.readFull(),
      target.readyEdges?.() ?? Promise.resolve(),
    ]);
    bgFull = full;
  } catch (error) {
    if (keepSignal.aborted || isAbortError(error)) return false;
    return BACKGROUND_REPLACEMENT_COPY.unavailable;
  }
  if (!alive()) return keepSignal.aborted ? false : BACKGROUND_REPLACEMENT_COPY.unavailable;
  onProgress?.(0.18);

  const placement = coverPlacement(frame, { w: bgFull.width, h: bgFull.height }, options.panX, options.panY, options.zoom);
  const bgLayer: Layer = {
    ...createRasterLayer({
      ...other.origin,
      name: layerName(source, other.name),
      width: bgFull.width,
      height: bgFull.height,
      parentId: target.layer.parentId,
    }),
    offset: { x: placement.x, y: placement.y },
    size: { w: placement.w, h: placement.h },
  };
  const shadowLayer: Layer | null = options.shadow && fit.shadow
    ? {
        ...createRasterLayer({
          name: layerName(source, CONTACT_SHADOW_COPY.layer),
          width: fit.shadow.width,
          height: fit.shadow.height,
          parentId: target.layer.parentId,
        }),
        offset: { x: fit.shadow.at.x, y: fit.shadow.at.y },
        size: { w: fit.shadow.at.w, h: fit.shadow.at.h },
      }
    : null;

  let finalEdges: readonly CutoutEdge[] = target.edges?.() ?? [];
  const coverage = !target.layer.hasMask && selection
    ? (isIdentityLayerGrid(target.layer, selection) ? selection : documentSelectionToSource(selection, target.layer))
    : null;

  let maskAlpha8: Uint8Array | null = null;
  try {
    maskAlpha8 = coverage ? await floatMaskToAlpha8Async(coverage.data, keepSignal) : null;
    if (!alive()) return keepSignal.aborted ? false : BACKGROUND_REPLACEMENT_COPY.unavailable;

    if (options.softness && fit.blur > 0 && target.layer.type === 'raster' && !target.layer.text && !target.layer.vector && !target.layer.smartObject) {
      const layerPixels = await (bridge.readLayerPixelsAsync ? bridge.readLayerPixelsAsync(target.layer) : Promise.resolve(bridge.readLayerPixels?.(target.layer) ?? null));
      if (!alive()) return keepSignal.aborted ? false : BACKGROUND_REPLACEMENT_COPY.unavailable;
      if (layerPixels) {
        let edgeMask: Uint8Array | null = maskAlpha8;
        if (!edgeMask) {
          const rawMask = await renderer.readEffectiveMaskPixelsSrgbAsync(target.layer, keepSignal);
          if (!alive()) return keepSignal.aborted ? false : BACKGROUND_REPLACEMENT_COPY.unavailable;
          if (rawMask) edgeMask = await extractRedChannelAsync(rawMask.data, rawMask.width * rawMask.height, keepSignal);
        }
        if (edgeMask && edgeMask.length === layerPixels.width * layerPixels.height) {
          const existingForLayer = finalEdges.find(({ layerId }) => layerId === target.layer.id)?.tiles ?? [];
          const radius = Math.min(MAX_SPREAD_PX, Math.ceil(fit.blur * 2));
          const spreadTiles = await buildSpreadEdgeTilesAsync(
            layerPixels.data,
            edgeMask,
            layerPixels.width,
            layerPixels.height,
            existingForLayer,
            radius,
            keepSignal,
          );
          if (spreadTiles.length > 0) {
            finalEdges = [
              ...finalEdges.filter(({ layerId }) => layerId !== target.layer.id),
              { layerId: target.layer.id, size: { w: layerPixels.width, h: layerPixels.height }, tiles: spreadTiles },
            ];
          }
        }
      }
    }
  } catch (error) {
    if (keepSignal.aborted || isAbortError(error)) return false;
    return BACKGROUND_REPLACEMENT_COPY.unavailable;
  }

  if (!alive()) return keepSignal.aborted ? false : BACKGROUND_REPLACEMENT_COPY.unavailable;
  onProgress?.(0.32);

  const planned = planPhotoBackdropDocument(source, target, bgLayer, shadowLayer, fit, options, bgLayer.id);
  const takenSelection = !target.layer.hasMask && selection ? source.selection : null;
  const afterDoc = takenSelection ? { ...planned.after, selection: null } : planned.after;

  const oldGround = target.ground ?? null;
  const oldShadow = planned.replacedShadow;
  const oldGroundBackupId = oldGround ? createId('replaced-ground') : null;
  const oldShadowBackupId = oldShadow ? createId('replaced-shadow') : null;
  const shadowData = shadowLayer && fit.shadow ? fit.shadow.data : null;
  const extraBytes = bgFull.data.byteLength
    + (shadowData?.byteLength ?? 0)
    + (maskAlpha8?.byteLength ?? 0)
    + cutoutEdgeBytes(finalEdges)
    + (options.light ? lutAssetByteLength(fit.light) : 0)
    + (oldGround ? oldGround.size.w * oldGround.size.h * 8 : 0)
    + (oldShadow ? oldShadow.size.w * oldShadow.size.h * 8 : 0);

  const { history } = useEditorStore.getState();
  const admission = admitPredictedDocumentByteGrowth({
    beforeDocument: source,
    predictedAfterRetainedBytes: estimateDocumentRetainedBytes(afterDoc),
    historyBytes: history.estimatedMemoryBytes,
    additionalCommandHistoryBytes: extraBytes,
    history,
  });
  if (!admission.admitted) return admission.refusal.message;

  // Clear preview textures before installing committed full-res textures so peak VRAM stays low.
  params.beforeInstall?.();

  let bgInstalled = false;
  let shadowInstalled = false;
  let maskInstalled = false;
  let restoreEdges: ((live: LayerResourceBridge) => void) | null = null;
  let oldGroundCopied = false;
  let oldShadowCopied = false;

  const releaseMask = (live: LayerResourceBridge) => {
    if (target.layer.type === 'raster') live.deleteMask(target.layer.id);
    else live.disposeLayer(target.layer.id);
  };

  const rollbackInitial = () => {
    const live = useEditorStore.getState().resourceBridge;
    if (!live) return;
    try { restoreEdges?.(live); } catch { /* ignore */ }
    if (maskInstalled) try { releaseMask(live); } catch { /* ignore */ }
    if (shadowInstalled && shadowLayer) try { live.disposeLayer(shadowLayer.id); } catch { /* ignore */ }
    if (bgInstalled) try { live.disposeLayer(bgLayer.id); } catch { /* ignore */ }
    if (oldGroundCopied && oldGround && oldGroundBackupId) try { live.replaceLayer(oldGroundBackupId, oldGround.id); } catch { /* ignore */ }
    if (oldShadowCopied && oldShadow && oldShadowBackupId) try { live.replaceLayer(oldShadowBackupId, oldShadow.id); } catch { /* ignore */ }
  };

  try {
    if (!await installPixelsAsync(bridge, bgLayer, bgFull.width, bgFull.height, bgFull.data, keepSignal, (f) => onProgress?.(0.32 + f * 0.36))) {
      if (keepSignal.aborted || !alive()) { rollbackInitial(); return false; }
      throw new TextureRefusedError('No room for the background photo.');
    }
    bgInstalled = true;
    if (!alive()) { rollbackInitial(); return keepSignal.aborted ? false : BACKGROUND_REPLACEMENT_COPY.unavailable; }

    if (shadowLayer && shadowData && fit.shadow) {
      if (!await installPixelsAsync(bridge, shadowLayer, fit.shadow.width, fit.shadow.height, shadowData, keepSignal)) {
        if (keepSignal.aborted || !alive()) { rollbackInitial(); return false; }
        throw new TextureRefusedError('No room for the contact shadow.');
      }
      shadowInstalled = true;
      if (!alive()) { rollbackInitial(); return keepSignal.aborted ? false : BACKGROUND_REPLACEMENT_COPY.unavailable; }
    }
    onProgress?.(0.72);

    if (coverage && maskAlpha8) {
      if (!await installMaskAsync(bridge, planned.subjectLayer, coverage.width, coverage.height, maskAlpha8, keepSignal)) {
        if (keepSignal.aborted || !alive()) { rollbackInitial(); return false; }
        throw new TextureRefusedError('No room for the subject mask.');
      }
      maskInstalled = true;
      if (!alive()) { rollbackInitial(); return keepSignal.aborted ? false : BACKGROUND_REPLACEMENT_COPY.unavailable; }
    }
    onProgress?.(0.84);

    await bridge.whenPhotoDrawn?.(keepSignal);
    if (!alive()) { rollbackInitial(); return keepSignal.aborted ? false : BACKGROUND_REPLACEMENT_COPY.unavailable; }
    restoreEdges = await cleanCutoutEdgesAsync(bridge, finalEdges, keepSignal);
    if (!alive()) { rollbackInitial(); return keepSignal.aborted ? false : BACKGROUND_REPLACEMENT_COPY.unavailable; }

    if (oldGround && oldGroundBackupId) {
      bridge.copyLayer(oldGround.id, oldGroundBackupId);
      oldGroundCopied = true;
      bridge.disposeLayer(oldGround.id);
    }
    if (oldShadow && oldShadowBackupId) {
      bridge.copyLayer(oldShadow.id, oldShadowBackupId);
      oldShadowCopied = true;
      bridge.disposeLayer(oldShadow.id);
    }
  } catch (error) {
    rollbackInitial();
    if (keepSignal.aborted || isAbortError(error)) return false;
    if (error instanceof TextureRefusedError) return error.message;
    return BACKGROUND_REPLACEMENT_COPY.unavailable;
  }

  // Final check right before publishing to History so Cancel never mutates the document.
  if (!alive()) {
    rollbackInitial();
    return keepSignal.aborted ? false : BACKGROUND_REPLACEMENT_COPY.unavailable;
  }

  onProgress?.(0.95);

  const liveBridge = () => {
    const live = useEditorStore.getState().resourceBridge;
    if (!live) throw new Error('The photo is not ready to be changed.');
    return live;
  };

  const undo = () => {
    const live = liveBridge();
    restoreEdges?.(live);
    if (coverage) releaseMask(live);
    if (shadowLayer) live.disposeLayer(shadowLayer.id);
    live.disposeLayer(bgLayer.id);
    if (oldGround && oldGroundBackupId) live.replaceLayer(oldGroundBackupId, oldGround.id);
    if (oldShadow && oldShadowBackupId) live.replaceLayer(oldShadowBackupId, oldShadow.id);
  };

  const redo = () => {
    const live = liveBridge();
    let didBg = false, didShadow = false, didMask = false;
    restoreEdges = null;
    try {
      if (live.installLayerPixelsChecked?.(bgLayer, bgFull.width, bgFull.height, bgFull.data) !== true) {
        throw new TextureRefusedError('No room for the background photo.');
      }
      didBg = true;
      if (shadowLayer && shadowData && fit.shadow) {
        if (live.installLayerPixelsChecked?.(shadowLayer, fit.shadow.width, fit.shadow.height, shadowData) !== true) {
          throw new TextureRefusedError('No room for the contact shadow.');
        }
        didShadow = true;
      }
      if (coverage) {
        live.createMask(target.layer, 1);
        (live.uploadMaskTopDown ?? live.uploadMask)(target.layer.id, coverage.width, coverage.height, coverage.data);
        didMask = true;
      }
      restoreEdges = cleanCutoutEdges(live, finalEdges);
      if (oldGround) live.disposeLayer(oldGround.id);
      if (oldShadow) live.disposeLayer(oldShadow.id);
      if (takenSelection?.bounds) useEditorStore.setState({ droppedSelection: { documentId: source.id, selection: takenSelection } });
    } catch (error) {
      restoreEdges?.(live);
      if (didMask) try { releaseMask(live); } catch { /* ignore */ }
      if (didShadow && shadowLayer) try { live.disposeLayer(shadowLayer.id); } catch { /* ignore */ }
      if (didBg) try { live.disposeLayer(bgLayer.id); } catch { /* ignore */ }
      throw error;
    }
  };

  const backupIds = [
    ...(oldGroundBackupId ? [oldGroundBackupId] : []),
    ...(oldShadowBackupId ? [oldShadowBackupId] : []),
  ];
  const committed = Boolean(useEditorStore.getState().commitCompletedDocumentResourceCommand(
    BACKGROUND_REPLACEMENT_COPY.history,
    source,
    afterDoc,
    redo,
    undo,
    backupIds,
    extraBytes,
    { selectedLayerIdsAfter: [bgLayer.id] },
  ));
  if (!committed) {
    undo();
    return BACKGROUND_REPLACEMENT_COPY.unavailable;
  }
  if (takenSelection?.bounds) {
    useEditorStore.setState({ droppedSelection: { documentId: source.id, selection: takenSelection } });
  }
  onProgress?.(1);
  shopReadyPort()?.markDirty();
  return true;
}

/**
 * Prepares an interactive Photo Background session backed by `otherPhoto.ts`'s worker,
 * with live preview and an abort-safe, atomic 1-Undo Keep.
 */
export async function createPhotoBackdropSession(
  review: BackdropReview,
  other: OtherPhoto,
  actions: CanvasActions,
  initialOptions: PhotoBackdropOptions,
  signal: AbortSignal,
  onTrouble?: (message: string) => void,
): Promise<PhotoBackdropSession> {
  const renderer = shopReadyPort()?.renderer();
  if (!renderer) {
    other.close();
    throw new Error(BACKGROUND_REPLACEMENT_COPY.unavailable);
  }
  const { bridge, selection, source, target } = review;
  const ownerToken = createId('photo-backdrop-preview');
  const previewBgId = createId('bg-photo-prev');
  const previewShadowId = createId('bg-shadow-prev');
  const previewSubjectId = createId('bg-subject-prev');
  const installedPreviewIds: string[] = [];
  let previewLease: string | null = null;
  let disposed = false;
  let activeKeepAbort: AbortController | null = null;

  const cleanupPreview = () => {
    if (previewLease) {
      actions.previewTransientDocument({ kind: 'clear', ownerToken, leaseToken: previewLease });
      previewLease = null;
    }
    if (useEditorStore.getState().resourceBridge === bridge) {
      for (const id of installedPreviewIds) bridge.disposeLayer(id);
    }
    installedPreviewIds.length = 0;
  };

  try {
    // Kick off full-resolution edge decontamination immediately in its worker so Keep rarely waits on it.
    void target.readyEdges?.();
    const subjectSamples = await readSubjectSamples(renderer, target, selection, true, signal);
    signal.throwIfAborted();
    if (!subjectSamples || !subjectSamples.previewPhoto || !subjectSamples.previewMask) {
      throw new Error(BACKGROUND_REPLACEMENT_COPY.unavailable);
    }

    const frame = backdropFrameRect(source, target);
    const basePlacement = coverPlacement(frame, { w: other.fullWidth, h: other.fullHeight }, initialOptions.panX, initialOptions.panY, initialOptions.zoom);
    const measured = await computeBackdropFitFromOtherPhoto({
      thingWhole: subjectSamples.thingWhole,
      thingNear: subjectSamples.thingNear,
      thingBox: subjectSamples.thingBox,
      layer: target.layer,
      canvas: { w: source.width, h: source.height },
      bgRect: basePlacement,
      bgName: other.name,
    }, other, signal);
    signal.throwIfAborted();

    const rawLightAsset = await createLutAsset(createId(PLACED_LIGHT_LUT_ID), measured.lightCube);
    const lightAsset = lutAssetForDigest(source.lutAssets, rawLightAsset.digest) ?? rawLightAsset;
    const fit: BackdropFitSummary = {
      light: lightAsset,
      blur: measured.blur,
      grain: measured.grain,
      shadow: measured.shadow,
    };

    // Clean edges of the <=2048px subject preview via the existing cutout edge worker, then spread colors if softness blur is active.
    const { previewMask, previewPhoto } = subjectSamples;
    const previewRgba = previewPhoto.data.slice();
    const previewScale = previewPhoto.width / Math.max(1, source.width);
    const previewBlur = fit.blur * previewScale;
    const spreadRadius = previewBlur > 0 ? Math.min(MAX_SPREAD_PX, Math.ceil(previewBlur * 2)) : 0;
    const previewMaskRgba = new Uint8Array(previewMask.length * 4);
    for (let i = 0; i < previewMask.length; i += 1) {
      const v = previewMask[i]!;
      const o = i * 4;
      previewMaskRgba[o] = v; previewMaskRgba[o + 1] = v; previewMaskRgba[o + 2] = v; previewMaskRgba[o + 3] = 255;
    }
    const edgeTiles = await runCutoutEdgeWorker({
      photo: { width: previewPhoto.width, height: previewPhoto.height, data: previewRgba.slice() },
      kept: { mask: { width: previewPhoto.width, height: previewPhoto.height, data: previewMaskRgba } },
    }).catch(() => []);
    signal.throwIfAborted();
    for (const { pixels, rect } of edgeTiles) {
      for (let row = 0; row < rect.h; row += 1) {
        previewRgba.set(pixels.subarray(row * rect.w * 4, (row + 1) * rect.w * 4), ((rect.y + row) * previewPhoto.width + rect.x) * 4);
      }
    }
    if (spreadRadius > 0) {
      spreadEdgeColors(previewRgba, previewMask, previewPhoto.width, previewPhoto.height, spreadRadius);
    }

    const previewBgBase: Layer = {
      ...createRasterLayer({ name: 'Photo backdrop preview', width: other.look.width, height: other.look.height, parentId: target.layer.parentId }),
      id: previewBgId,
    };
    if (!await installPixelsAsync(bridge, previewBgBase, other.look.width, other.look.height, other.look.data, signal)) {
      throw new TextureRefusedError('No room for the background photo preview.');
    }
    installedPreviewIds.push(previewBgId);

    const previewSubjectBase: Layer = {
      ...createRasterLayer({ name: target.layer.name, width: previewPhoto.width, height: previewPhoto.height, parentId: target.layer.parentId, hasMask: true }),
      id: previewSubjectId,
      offset: { x: 0, y: 0 },
      size: { w: source.width, h: source.height },
      maskEnabled: true,
      maskLinked: true,
    };
    if (!await installPixelsAsync(bridge, previewSubjectBase, previewPhoto.width, previewPhoto.height, previewRgba, signal)) {
      throw new TextureRefusedError('No room for the subject preview.');
    }
    installedPreviewIds.push(previewSubjectId);
    if (!await installMaskAsync(bridge, previewSubjectBase, previewPhoto.width, previewPhoto.height, previewMask, signal)) {
      throw new TextureRefusedError('No room for the subject mask preview.');
    }

    let previewShadowBase: Layer | null = null;
    if (fit.shadow) {
      previewShadowBase = {
        ...createRasterLayer({ name: CONTACT_SHADOW_COPY.layer, width: fit.shadow.width, height: fit.shadow.height, parentId: target.layer.parentId }),
        id: previewShadowId,
        offset: { x: fit.shadow.at.x, y: fit.shadow.at.y },
        size: { w: fit.shadow.at.w, h: fit.shadow.at.h },
      };
      if (await installPixelsAsync(bridge, previewShadowBase, fit.shadow.width, fit.shadow.height, fit.shadow.data, signal)) {
        installedPreviewIds.push(previewShadowId);
      } else {
        previewShadowBase = null;
      }
    }

    const removedInPreview = descendantIds(target.document.layers, target.layer.id);
    if (target.ground) removedInPreview.add(target.ground.id);
    const replacedShadow = replacedShadowForGround(target.document, target.layer, target.ground);
    if (replacedShadow) removedInPreview.add(replacedShadow.id);

    const updatePreview = (options: PhotoBackdropOptions) => {
      if (disposed || useEditorStore.getState().document !== source) return;
      const placement = coverPlacement(frame, { w: other.fullWidth, h: other.fullHeight }, options.panX, options.panY, options.zoom);
      const bgPreviewLayer: Layer = {
        ...previewBgBase,
        offset: { x: placement.x, y: placement.y },
        size: { w: placement.w, h: placement.h },
      };
      const previewFit = {
        light: fit.light,
        blur: fit.blur * previewScale,
        grain: fit.grain ? { ...fit.grain, size: Math.min(5, Math.max(0.5, fit.grain.size * previewScale)) } : null,
      };
      const activeBlur = options.softness && previewFit.blur > 0 ? previewFit.blur : 0;
      const subjectPreviewLayer: Layer = {
        ...previewSubjectBase,
        effects: applyBackdropFitToEffects(target.layer.effects, previewFit, options),
        maskProperties: applyBackdropFitToMaskProperties(previewSubjectBase, activeBlur),
      };

      const baseLayers = target.document.layers;
      const subjectPos = baseLayers.findIndex(({ id }) => id === target.layer.id);
      const layers: Layer[] = [];
      let inserted = false;
      for (let i = 0; i < baseLayers.length; i += 1) {
        const entry = baseLayers[i]!;
        if (i === subjectPos) {
          layers.push(bgPreviewLayer);
          if (options.shadow && previewShadowBase) layers.push(previewShadowBase);
          layers.push(subjectPreviewLayer);
          inserted = true;
        }
        if (!removedInPreview.has(entry.id)) layers.push(entry);
      }
      if (!inserted) {
        layers.push(bgPreviewLayer);
        if (options.shadow && previewShadowBase) layers.push(previewShadowBase);
        layers.push(subjectPreviewLayer);
      }

      let previewDocument = replaceLayers(source, layers, previewSubjectId);
      if (options.light) previewDocument = withLutAsset(previewDocument, fit.light);
      previewDocument = pruneUnreferencedLutAssets(previewDocument);

      const answer = actions.previewTransientDocument({
        kind: 'show',
        ownerToken,
        sourceDocument: source,
        previewDocument: { ...previewDocument, revision: source.revision },
        affectedEffectNodeIds: [],
        presentation: { previewAtViewport: true, visualLabel: '', announceShown: 'Photo background preview shown.', announceCleared: '' },
        onCleared: (reason) => {
          previewLease = null;
          if (reason === 'source-changed') onTrouble?.(BACKGROUND_REPLACEMENT_COPY.unavailable);
        },
      });
      previewLease = answer.code === 'shown' ? answer.leaseToken : null;
    };

    updatePreview(initialOptions);

    const dispose = () => {
      if (disposed) return;
      disposed = true;
      activeKeepAbort?.abort();
      activeKeepAbort = null;
      cleanupPreview();
      other.close();
    };

    const keep = async (
      options: PhotoBackdropOptions,
      onProgress?: (fraction: number) => void,
      externalSignal?: AbortSignal,
    ): Promise<boolean | string> => {
      if (disposed || externalSignal?.aborted) return false;
      const keepAbort = new AbortController();
      activeKeepAbort = keepAbort;
      const onExternalAbort = () => keepAbort.abort();
      externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
      try {
        const kept = await commitPhotoBackdrop({
          source,
          bridge,
          renderer,
          target,
          selection,
          other,
          fit,
          frame,
          options,
          keepSignal: keepAbort.signal,
          isAlive: () => !disposed,
          ...(onProgress ? { onProgress } : {}),
          beforeInstall: cleanupPreview,
        });
        if (kept === true) dispose();
        return kept;
      } finally {
        externalSignal?.removeEventListener('abort', onExternalAbort);
        if (activeKeepAbort === keepAbort) activeKeepAbort = null;
      }
    };

    return {
      name: other.name,
      width: other.fullWidth,
      height: other.fullHeight,
      frame,
      fit,
      updatePreview,
      keep,
      dispose,
    };
  } catch (error) {
    cleanupPreview();
    other.close();
    throw error;
  }
}

/** Max texture size from the live bridge, bounded for safe background decoding. */
export function maxBackdropTextureSize(): number {
  return Math.min(MAX_TEXTURE_FALLBACK, useEditorStore.getState().resourceBridge?.maxTextureSize ?? MAX_TEXTURE_FALLBACK);
}

/** Opens a background photo file via `otherPhoto.ts`'s shared worker. */
export const loadBackdropPhotoFromFile = (file: File, signal: AbortSignal): Promise<OtherPhoto> =>
  openPhotoFile(file, maxBackdropTextureSize(), signal);

/** Opens a background photo from another open tab via `otherPhoto.ts`'s shared worker. */
export const loadBackdropPhotoFromTab = (tab: DocumentTabSession, actions: CanvasActions, signal: AbortSignal): Promise<OtherPhoto | null> =>
  openPhotoTab(tab, actions, signal);

/**
 * Headless Replace Background with another open photo tab (for commands/automation):
 * skips all preview texture allocation and runs the exact same fit and atomic 1-Undo commit.
 */
export async function applyPhotoBackdropFromTab(
  source: Document,
  target: PhotoMaskTarget,
  selection: Selection | null,
  tab: DocumentTabSession,
  actions: CanvasActions,
  options: PhotoBackdropOptions,
  signal: AbortSignal,
  isStillActive: () => boolean = () => true,
): Promise<boolean | string> {
  const renderer = shopReadyPort()?.renderer();
  const bridge = useEditorStore.getState().resourceBridge;
  if (!renderer || !bridge) return BACKGROUND_REPLACEMENT_COPY.unavailable;

  const other = await openPhotoTab(tab, actions, signal);
  if (!other) return BACKGROUND_REPLACEMENT_COPY.unavailable;
  try {
    void target.readyEdges?.();
    const subjectSamples = await readSubjectSamples(renderer, target, selection, false, signal);
    if (signal.aborted) return false;
    if (!subjectSamples) return BACKGROUND_REPLACEMENT_COPY.unavailable;

    const frame = backdropFrameRect(source, target);
    const basePlacement = coverPlacement(frame, { w: other.fullWidth, h: other.fullHeight }, options.panX, options.panY, options.zoom);
    const measured = await computeBackdropFitFromOtherPhoto({
      thingWhole: subjectSamples.thingWhole,
      thingNear: subjectSamples.thingNear,
      thingBox: subjectSamples.thingBox,
      layer: target.layer,
      canvas: { w: source.width, h: source.height },
      bgRect: basePlacement,
      bgName: other.name,
    }, other, signal);
    if (signal.aborted) return false;

    const rawLightAsset = await createLutAsset(createId(PLACED_LIGHT_LUT_ID), measured.lightCube);
    const lightAsset = lutAssetForDigest(source.lutAssets, rawLightAsset.digest) ?? rawLightAsset;
    const fit: BackdropFitSummary = {
      light: lightAsset,
      blur: measured.blur,
      grain: measured.grain,
      shadow: measured.shadow,
    };

    return await commitPhotoBackdrop({
      source,
      bridge,
      renderer,
      target,
      selection,
      other,
      fit,
      frame,
      options,
      keepSignal: signal,
      isAlive: isStillActive,
    });
  } catch (error) {
    if (signal.aborted || isAbortError(error)) return false;
    return BACKGROUND_REPLACEMENT_COPY.unavailable;
  } finally {
    other.close();
  }
}
