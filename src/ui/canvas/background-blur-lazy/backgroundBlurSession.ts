/**
 * Non-destructive layer management, canonical matte extraction, and re-edit persistence for
 * Background Blur.
 *
 * Background Blur leaves the original photo layer untouched and writes the lens-blurred pixels
 * onto a dedicated `Background Blur` layer directly above it in one History step, carrying over
 * the source layer's live adjustments, mask, opacity, blend mode, styles, and transform while
 * hiding the original underneath so existing work is never buried or double-composited.
 *
 * Editable lens parameters live on `Layer.backgroundBlur` inside the Document model, so Undo,
 * Redo, and saved `.gimpshop` projects stay completely consistent. Only the optional subject matte
 * is cached in memory as a pure speed optimization across re-opens.
 */

import { admitDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { bakedFilterSourceRefusal } from '@/lib/layer/bakedFilterTarget';
import { documentSelectionToSource } from '@/lib/layer/layerTransform';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { replaceLayers, type Document } from '@/model/Document';
import {
  activeLayerOf,
  createId,
  createRasterLayer,
  findLayerById,
  layerSourceSize,
  type BackgroundBlurLayerMeta,
  type Layer,
  type LayerQuad,
  type LayerStyle,
} from '@/model/Layer';
import type { Selection } from '@/model/Selection';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';

import type { BackgroundBlurParams } from './backgroundBlurDepth';

export const BACKGROUND_BLUR_LAYER_NAME = 'Background Blur';

interface CachedSubjectMatte {
  readonly width: number;
  readonly height: number;
  readonly sourceRevision: number | null;
  readonly matteAlpha8: Uint8Array;
}

/** Keeps the last 6 subject mattes in memory so re-opening skips segmentation without storing parameters outside History. */
const cachedMattes = new Map<string, CachedSubjectMatte>();
const MAX_CACHED_MATTES = 6;

function matteCacheKey(documentId: string, sourceLayerId: string): string {
  return `${documentId}:${sourceLayerId}`;
}

export function rememberBackgroundBlurMatte(
  documentId: string,
  sourceLayerId: string,
  width: number,
  height: number,
  matteAlpha8: Uint8Array | null,
  sourceRevision: number | null = null,
): void {
  const key = matteCacheKey(documentId, sourceLayerId);
  cachedMattes.delete(key);
  if (!matteAlpha8) return;
  cachedMattes.set(key, { width, height, sourceRevision, matteAlpha8 });
  while (cachedMattes.size > MAX_CACHED_MATTES) {
    const oldest = cachedMattes.keys().next().value;
    if (oldest === undefined) break;
    cachedMattes.delete(oldest);
  }
}

export function findCachedBackgroundBlurMatte(
  documentId: string,
  sourceLayerId: string,
  expectedWidth: number,
  expectedHeight: number,
  sourceRevision: number | null = null,
): Uint8Array | null {
  const hit = cachedMattes.get(matteCacheKey(documentId, sourceLayerId));
  if (!hit || hit.width !== expectedWidth || hit.height !== expectedHeight) return null;
  if (sourceRevision !== null && hit.sourceRevision !== null && hit.sourceRevision !== sourceRevision) return null;
  return hit.matteAlpha8;
}

export function clearCachedBackgroundBlurMattes(): void {
  cachedMattes.clear();
}

export interface BackgroundBlurTarget {
  readonly sourceLayer: Layer;
  readonly existingBlurLayer: Layer | null;
  readonly savedParams: BackgroundBlurParams | null;
}

function paramsFromMeta(meta: BackgroundBlurLayerMeta | undefined): BackgroundBlurParams | null {
  if (!meta) return null;
  return {
    aperture: meta.aperture,
    focus: meta.focus,
    groundY: meta.groundY,
    hasGround: meta.hasGround,
  };
}

function isEditablePhotoLayer(layer: Layer | null | undefined): layer is Layer {
  return Boolean(layer && layer.type === 'raster' && !layer.locked && !bakedFilterSourceRefusal(layer));
}

/**
 * Resolves the untouched source photo layer and any existing `Background Blur` layer paired with it.
 * Works whether the person selected the original photo layer OR the Background Blur layer itself,
 * and reads persisted lens parameters directly from `Layer.backgroundBlur`.
 */
export function resolveBackgroundBlurTarget(document: Document): BackgroundBlurTarget | null {
  const active = activeLayerOf(document);
  if (!isEditablePhotoLayer(active)) return null;

  // Case 1: The person selected an existing Background Blur layer directly.
  if (active.backgroundBlur) {
    const source = findLayerById(document.layers, active.backgroundBlur.sourceLayerId);
    if (isEditablePhotoLayer(source)) {
      return { sourceLayer: source, existingBlurLayer: active, savedParams: paramsFromMeta(active.backgroundBlur) };
    }
  }
  if (active.name === BACKGROUND_BLUR_LAYER_NAME) {
    const idx = document.layers.findIndex((layer) => layer.id === active.id);
    const below = idx > 0 ? document.layers[idx - 1] : null;
    if (isEditablePhotoLayer(below) && below.parentId === active.parentId) {
      return { sourceLayer: below, existingBlurLayer: active, savedParams: paramsFromMeta(active.backgroundBlur) };
    }
  }

  // Case 2: The person selected the source photo layer and a Background Blur layer is paired with it.
  const linked = document.layers.find((layer) => (
    layer.type === 'raster'
    && layer.id !== active.id
    && layer.backgroundBlur?.sourceLayerId === active.id
    && !layer.locked
  ));
  if (linked) {
    return { sourceLayer: active, existingBlurLayer: linked, savedParams: paramsFromMeta(linked.backgroundBlur) };
  }
  const activeIdx = document.layers.findIndex((layer) => layer.id === active.id);
  const above = activeIdx >= 0 && activeIdx + 1 < document.layers.length ? document.layers[activeIdx + 1] : null;
  if (above && isEditablePhotoLayer(above) && above.parentId === active.parentId && above.name === BACKGROUND_BLUR_LAYER_NAME) {
    return {
      sourceLayer: active,
      existingBlurLayer: above,
      savedParams: paramsFromMeta(above.backgroundBlur),
    };
  }

  return { sourceLayer: active, existingBlurLayer: null, savedParams: null };
}

/** Resamples a single-channel byte or float matte to `(targetW, targetH)` as `Uint8Array`. */
export function resampleMatteToBytes(
  matte: Float32Array | Uint8Array,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
): Uint8Array {
  const isByte = matte instanceof Uint8Array;
  if (srcW === dstW && srcH === dstH) {
    if (isByte) return matte.slice();
    const out = new Uint8Array(dstW * dstH);
    for (let i = 0; i < out.length; i += 1) {
      out[i] = Math.max(0, Math.min(255, Math.round(matte[i]! * 255)));
    }
    return out;
  }
  const out = new Uint8Array(dstW * dstH);
  const scale = isByte ? 1 : 255;
  for (let y = 0; y < dstH; y += 1) {
    const fy = Math.max(0, Math.min(srcH - 1, ((y + 0.5) * srcH) / dstH - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(srcH - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < dstW; x += 1) {
      const fx = Math.max(0, Math.min(srcW - 1, ((x + 0.5) * srcW) / dstW - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(srcW - 1, x0 + 1);
      const tx = fx - x0;
      const v00 = matte[y0 * srcW + x0]!;
      const v10 = matte[y0 * srcW + x1]!;
      const v01 = matte[y1 * srcW + x0]!;
      const v11 = matte[y1 * srcW + x1]!;
      const v = (v00 * (1 - tx) + v10 * tx) * (1 - ty) + (v01 * (1 - tx) + v11 * tx) * ty;
      out[y * dstW + x] = Math.max(0, Math.min(255, Math.round(v * scale)));
    }
  }
  return out;
}

/**
 * Extracts a document-space selection directly onto a target grid (e.g. preview size) using the
 * codebase's canonical `documentSelectionToSource` transform, preserving offset, scale, rotation,
 * and perspective quad.
 */
export function extractLayerMatteBytes(
  selection: Selection,
  sourceLayer: Layer,
  targetWidth: number,
  targetHeight: number,
): Uint8Array {
  const mapped = documentSelectionToSource(selection, {
    offset: sourceLayer.offset,
    rotation: sourceLayer.rotation,
    size: sourceLayer.size,
    ...(sourceLayer.quad ? { quad: sourceLayer.quad } : {}),
    sourceSize: { w: targetWidth, h: targetHeight },
  });
  const out = new Uint8Array(targetWidth * targetHeight);
  const src = mapped.data;
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Math.max(0, Math.min(255, Math.round(src[i]! * 255)));
  }
  return out;
}

/**
 * Non-blocking full-size matte extraction for 24 MP Apply: uses canonical `documentSelectionToSource`
 * for any transformed layer and slices the float-to-byte pack into short chunks so rAF never drops.
 */
export async function extractLayerMatteBytesAsync(
  selection: Selection,
  sourceLayer: Layer,
  targetWidth: number,
  targetHeight: number,
  signal?: AbortSignal,
): Promise<Uint8Array | null> {
  if (signal?.aborted) return null;
  const isIdentity = !sourceLayer.quad
    && sourceLayer.rotation === 0
    && sourceLayer.offset.x === 0
    && sourceLayer.offset.y === 0
    && sourceLayer.size.w === targetWidth
    && sourceLayer.size.h === targetHeight
    && selection.width === targetWidth
    && selection.height === targetHeight;

  const src = isIdentity
    ? selection.data
    : documentSelectionToSource(selection, {
      offset: sourceLayer.offset,
      rotation: sourceLayer.rotation,
      size: sourceLayer.size,
      ...(sourceLayer.quad ? { quad: sourceLayer.quad } : {}),
      sourceSize: { w: targetWidth, h: targetHeight },
    }).data;

  if (signal?.aborted) return null;
  const total = targetWidth * targetHeight;
  const out = new Uint8Array(total);
  const chunk = 262_144; // ~256k pixels (~1 ms per slice)
  let sliceStart = performance.now();
  for (let start = 0; start < total; start += chunk) {
    const end = Math.min(total, start + chunk);
    for (let i = start; i < end; i += 1) {
      const v = src[i]!;
      out[i] = v <= 0 ? 0 : v >= 1 ? 255 : Math.round(v * 255);
    }
    if (end < total && performance.now() - sliceStart >= 6) {
      await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
      if (signal?.aborted) return null;
      sliceStart = performance.now();
    }
  }
  return out;
}

function cloneAdjustmentNodes(effects: readonly AdjustmentNode[]): AdjustmentNode[] {
  return effects.map((node) => ({
    ...node,
    id: createId('effect'),
    params: { ...node.params },
    ...(node.area ? { area: structuredClone(node.area) } : {}),
  }));
}

function cloneLayerStyles(styles: readonly LayerStyle[]): LayerStyle[] {
  return styles.map((style) => ({
    ...style,
    id: createId('style'),
    params: { ...style.params },
  }));
}

function cloneLayerQuad(quad: LayerQuad | undefined): LayerQuad | undefined {
  if (!quad) return undefined;
  return {
    corners: [
      { ...quad.corners[0] },
      { ...quad.corners[1] },
      { ...quad.corners[2] },
      { ...quad.corners[3] },
    ],
  };
}

function restoreLayerOrThrow(bridge: LayerResourceBridge, sourceId: string, targetId: string): void {
  if (bridge.restoreLayerChecked) {
    if (!bridge.restoreLayerChecked(sourceId, targetId)) {
      throw new Error('Background Blur pixels could not be restored.');
    }
    return;
  }
  bridge.restoreLayer(sourceId, targetId);
}

export interface CommitBackgroundBlurInput {
  readonly documentId: string;
  readonly sourceLayerId: string;
  readonly existingBlurLayerId: string | null;
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8Array;
  readonly params: BackgroundBlurParams;
  readonly matteAlpha8: Uint8Array | null;
  readonly signal: AbortSignal;
  readonly onProgress?: (fraction: number) => void;
}

/**
 * Installs or updates the full-resolution blurred pixels on a non-destructive `Background Blur`
 * layer above the untouched source photo in one reversible History step.
 *
 * Preserves live adjustments, mask, opacity, blend mode, styles, and geometry; uses async chunked
 * GPU staging for both initial Apply and re-edit so 24 MP updates stay responsive and cancellable;
 * and checks every checked restore return so History replay never fails silently.
 */
export async function commitBackgroundBlurLayer(input: CommitBackgroundBlurInput): Promise<boolean> {
  const {
    documentId,
    existingBlurLayerId,
    height,
    matteAlpha8,
    onProgress,
    params,
    pixels,
    signal,
    sourceLayerId,
    width,
  } = input;

  const state = useEditorStore.getState();
  const before = state.document;
  const bridge = state.resourceBridge;
  if (!before || before.id !== documentId || !bridge) return false;
  if (signal.aborted) return false;

  const sourceLayer = findLayerById(before.layers, sourceLayerId);
  if (!isEditablePhotoLayer(sourceLayer)) return false;

  const meta: BackgroundBlurLayerMeta = {
    version: 1,
    sourceLayerId: sourceLayer.id,
    aperture: params.aperture,
    focus: params.focus,
    groundY: params.groundY,
    hasGround: params.hasGround,
  };
  const sourceRev = bridge.getLayerSourceRevision?.(sourceLayer.id) ?? null;

  const existingLayer = existingBlurLayerId ? findLayerById(before.layers, existingBlurLayerId) : null;
  const isUpdate = Boolean(existingLayer && existingLayer.type === 'raster' && !existingLayer.locked);

  if (isUpdate && existingLayer) {
    const existingSource = layerSourceSize(existingLayer);
    const sourceSizeChanged = existingSource.w !== width || existingSource.h !== height;
    const syncStyleFromSource = !existingLayer.visible && sourceLayer.visible;
    const sourceQuad = cloneLayerQuad(sourceLayer.quad);

    const updatedLayer: Layer = {
      ...existingLayer,
      visible: true,
      offset: { ...sourceLayer.offset },
      rotation: sourceLayer.rotation,
      size: { ...sourceLayer.size },
      sourceSize: { w: width, h: height },
      backgroundBlur: meta,
      ...(syncStyleFromSource ? {
        opacity: sourceLayer.opacity,
        blendMode: sourceLayer.blendMode,
        clipToBelow: sourceLayer.clipToBelow,
        effects: cloneAdjustmentNodes(sourceLayer.effects),
        styles: cloneLayerStyles(sourceLayer.styles),
        ...(sourceLayer.blendIf ? { blendIf: structuredClone(sourceLayer.blendIf) } : { blendIf: undefined }),
      } : {}),
    };
    if (sourceQuad) updatedLayer.quad = sourceQuad;
    else delete updatedLayer.quad;

    const nextLayers = before.layers.map((layer) => {
      if (layer.id === existingLayer.id) return updatedLayer;
      if (layer.id === sourceLayer.id) return { ...layer, visible: false };
      return layer;
    });
    const afterDoc = replaceLayers(before, nextLayers, existingLayer.id);

    const admitted = admitDocumentByteGrowth({
      beforeDocument: before,
      afterDocument: afterDoc,
      historyBytes: state.history.estimatedMemoryBytes,
      history: state.history,
    });
    if (!admitted.admitted) return false;

    // Stage the new full-res pixels off the live layer asynchronously so 24 MP re-edits never
    // freeze the main thread and Cancel leaves `existingLayer` completely untouched.
    const afterBackupId = `bg-blur-after-${crypto.randomUUID()}`;
    const stageLayer: Layer = {
      ...updatedLayer,
      id: afterBackupId,
      hasMask: false,
      sourceSize: { w: width, h: height },
    };
    const staged = bridge.installLayerPixelsCheckedAsync
      ? await bridge.installLayerPixelsCheckedAsync(stageLayer, width, height, pixels, {
        signal,
        stripRows: 256,
        ...(onProgress ? { onProgress } : {}),
      })
      : bridge.installLayerPixelsChecked?.(stageLayer, width, height, pixels) === true;

    if (!staged || signal.aborted) {
      try { bridge.disposeLayer(afterBackupId); } catch { /* Never installed. */ }
      return false;
    }

    if (useEditorStore.getState().document !== before) {
      try { bridge.disposeLayer(afterBackupId); } catch { /* Clean up stale stage. */ }
      return false;
    }

    const backupId = `bg-blur-before-${crypto.randomUUID()}`;
    const copyOk = bridge.copyLayerChecked
      ? bridge.copyLayerChecked(existingLayer.id, backupId)
      : (() => { bridge.copyLayer(existingLayer.id, backupId); return true; })();
    if (!copyOk) {
      try { bridge.disposeLayer(afterBackupId); } catch { /* Ignore. */ }
      return false;
    }

    const maskBackupId = sourceSizeChanged && existingLayer.hasMask
      ? `bg-blur-mask-${crypto.randomUUID()}`
      : undefined;
    if (maskBackupId) {
      try {
        bridge.copyMask(existingLayer.id, maskBackupId);
      } catch {
        try { bridge.disposeBackup(backupId); bridge.disposeLayer(afterBackupId); } catch { /* Ignore. */ }
        return false;
      }
    }

    try {
      if (sourceSizeChanged) {
        bridge.replaceLayer(afterBackupId, existingLayer.id, maskBackupId);
      } else {
        restoreLayerOrThrow(bridge, afterBackupId, existingLayer.id);
      }
    } catch {
      try {
        if (sourceSizeChanged) bridge.replaceLayer(backupId, existingLayer.id, maskBackupId);
        else restoreLayerOrThrow(bridge, backupId, existingLayer.id);
      } catch { /* Best-effort rollback. */ }
      try {
        bridge.disposeBackup(backupId);
        bridge.disposeLayer(afterBackupId);
        if (maskBackupId) bridge.disposeBackup(maskBackupId);
      } catch { /* Ignore. */ }
      return false;
    }

    const redo = () => {
      const liveBridge = useEditorStore.getState().resourceBridge;
      if (!liveBridge) throw new Error('The photo is not ready to be changed.');
      if (sourceSizeChanged) {
        liveBridge.replaceLayer(afterBackupId, existingLayer.id, maskBackupId);
      } else {
        restoreLayerOrThrow(liveBridge, afterBackupId, existingLayer.id);
      }
    };
    const undo = () => {
      const liveBridge = useEditorStore.getState().resourceBridge;
      if (!liveBridge) throw new Error('The photo is not ready to be changed.');
      if (sourceSizeChanged) {
        liveBridge.replaceLayer(backupId, existingLayer.id, maskBackupId);
      } else {
        restoreLayerOrThrow(liveBridge, backupId, existingLayer.id);
      }
    };

    const backupIds = maskBackupId ? [backupId, afterBackupId, maskBackupId] : [backupId, afterBackupId];
    const witness = useEditorStore.getState().commitCompletedDocumentResourceCommand(
      'Edit Background Blur',
      before,
      afterDoc,
      redo,
      undo,
      backupIds,
      pixels.byteLength,
      { selectedLayerIdsAfter: [existingLayer.id] },
    );
    if (!witness) {
      try { undo(); } catch { /* Rollback failed. */ }
      try { for (const id of backupIds) bridge.disposeBackup(id); } catch { /* Ignore. */ }
      return false;
    }

    rememberBackgroundBlurMatte(documentId, sourceLayer.id, width, height, matteAlpha8, sourceRev);
    shopReadyPort()?.markDirty();
    return true;
  }

  // Create a brand-new non-destructive Background Blur layer directly above the source photo,
  // carrying over live adjustments, mask, opacity, blend mode, styles, and transform while hiding
  // the untouched original underneath so nothing is buried or double-composited.
  const blurLayer = createRasterLayer({
    name: BACKGROUND_BLUR_LAYER_NAME,
    width: sourceLayer.size.w,
    height: sourceLayer.size.h,
    offset: { ...sourceLayer.offset },
    rotation: sourceLayer.rotation,
    opacity: sourceLayer.opacity,
    blendMode: sourceLayer.blendMode,
    hasMask: sourceLayer.hasMask,
    maskEnabled: sourceLayer.maskEnabled,
    maskLinked: sourceLayer.maskLinked,
    clipToBelow: sourceLayer.clipToBelow,
    ...(sourceLayer.blendIf ? { blendIf: structuredClone(sourceLayer.blendIf) } : {}),
    sourceSize: { w: width, h: height },
    parentId: sourceLayer.parentId,
    backgroundBlur: meta,
  });
  const sourceQuad = cloneLayerQuad(sourceLayer.quad);
  const positionedLayer: Layer = {
    ...blurLayer,
    visible: true,
    effects: cloneAdjustmentNodes(sourceLayer.effects),
    styles: cloneLayerStyles(sourceLayer.styles),
    ...(sourceLayer.maskProperties ? { maskProperties: { ...sourceLayer.maskProperties } } : {}),
    ...(sourceQuad ? { quad: sourceQuad } : {}),
  };

  const sourceIdx = before.layers.findIndex((layer) => layer.id === sourceLayer.id);
  const nextLayers = before.layers.map((layer) => (
    layer.id === sourceLayer.id ? { ...layer, visible: false } : layer
  ));
  nextLayers.splice(sourceIdx + 1, 0, positionedLayer);
  const afterDoc = replaceLayers(before, nextLayers, positionedLayer.id);

  const admitted = admitDocumentByteGrowth({
    beforeDocument: before,
    afterDocument: afterDoc,
    historyBytes: state.history.estimatedMemoryBytes,
    history: state.history,
  });
  if (!admitted.admitted) return false;

  const installed = bridge.installLayerPixelsCheckedAsync
    ? await bridge.installLayerPixelsCheckedAsync(positionedLayer, width, height, pixels, {
      signal,
      stripRows: 256,
      ...(onProgress ? { onProgress } : {}),
    })
    : bridge.installLayerPixelsChecked?.(positionedLayer, width, height, pixels) === true;

  if (!installed || signal.aborted) {
    try { bridge.disposeLayer(positionedLayer.id); } catch { /* Never installed. */ }
    return false;
  }

  if (useEditorStore.getState().document !== before) {
    try { bridge.disposeLayer(positionedLayer.id); } catch { /* Clean up. */ }
    return false;
  }

  const maskBackupId = sourceLayer.hasMask ? `bg-blur-new-mask-${crypto.randomUUID()}` : null;
  if (maskBackupId) {
    try {
      bridge.copyMask(sourceLayer.id, maskBackupId);
      bridge.restoreMask(maskBackupId, positionedLayer.id);
    } catch {
      try { bridge.disposeLayer(positionedLayer.id); bridge.disposeBackup(maskBackupId); } catch { /* Clean up. */ }
      return false;
    }
  }

  const redoBackupId = `bg-blur-new-${crypto.randomUUID()}`;
  const backupOk = bridge.copyLayerChecked
    ? bridge.copyLayerChecked(positionedLayer.id, redoBackupId)
    : (() => { bridge.copyLayer(positionedLayer.id, redoBackupId); return true; })();
  if (!backupOk) {
    try {
      bridge.disposeLayer(positionedLayer.id);
      if (maskBackupId) bridge.disposeBackup(maskBackupId);
    } catch { /* Clean up. */ }
    return false;
  }

  const redo = () => {
    const liveBridge = useEditorStore.getState().resourceBridge;
    if (!liveBridge) throw new Error('The photo is not ready to be changed.');
    liveBridge.createLayer(positionedLayer);
    restoreLayerOrThrow(liveBridge, redoBackupId, positionedLayer.id);
    if (maskBackupId) liveBridge.restoreMask(maskBackupId, positionedLayer.id);
  };
  const undo = () => {
    const liveBridge = useEditorStore.getState().resourceBridge;
    if (!liveBridge) throw new Error('The photo is not ready to be changed.');
    liveBridge.disposeLayer(positionedLayer.id);
  };

  const backupIds = maskBackupId ? [redoBackupId, maskBackupId] : [redoBackupId];
  const witness = useEditorStore.getState().commitCompletedDocumentResourceCommand(
    'Background Blur',
    before,
    afterDoc,
    redo,
    undo,
    backupIds,
    pixels.byteLength,
    { selectedLayerIdsAfter: [positionedLayer.id] },
  );
  if (!witness) {
    try {
      bridge.disposeLayer(positionedLayer.id);
      for (const id of backupIds) bridge.disposeBackup(id);
    } catch { /* Ignore. */ }
    return false;
  }

  rememberBackgroundBlurMatte(documentId, sourceLayer.id, width, height, matteAlpha8, sourceRev);
  shopReadyPort()?.markDirty();
  return true;
}
