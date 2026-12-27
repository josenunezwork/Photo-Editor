/** Puts the lights of Add Light on the photo, for its window and for the command that brings its values along. */
import {
  admitAddLightKeep, buildAddLightPlan, createAddLightLayerIds, type LightMaskPayload,
} from '@/lib/light/addLightPlan';
import { alpha8ToBottomUpFloatMask, alpha8ToFloatMask } from '@/lib/light/lightField';
import { isLightLayer } from '@/lib/shell/addLightState';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import type { AddedLightLamp } from '@/model/AddedLight';
import type { Document } from '@/model/Document';
import { findLayerById } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';

import { ADD_LIGHT_COPY as COPY } from './addLightCopy';

interface CapturedOldMask {
  readonly layerId: string;
  readonly width: number;
  readonly height: number;
  readonly alpha8: Uint8Array;
}

function nextFrame(): Promise<void> {
  return new Promise<void>((resolve) => {
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => resolve());
    } else {
      setTimeout(resolve, 0);
    }
  });
}

export function disposeLayerIds(bridge: LayerResourceBridge, layerIds: readonly string[]): void {
  if (useEditorStore.getState().resourceBridge !== bridge) return;
  for (let i = layerIds.length - 1; i >= 0; i -= 1) {
    try { bridge.disposeLayer(layerIds[i]!); } catch { /* Best-effort GPU cleanup. */ }
  }
}

/**
 * Installs full-resolution lamp masks onto uncommitted layer ids without stalling the main thread.
 * Prefers `installLayerMaskCheckedAsync` (8 ms yielding slices, no 96 MB Float32Array on 24 MP)
 * and falls back to `createMask` + `uploadMaskTopDown` with frame yields when unavailable.
 */
export async function installFullMasksAsync(
  bridge: LayerResourceBridge,
  document: Document,
  items: readonly LightMaskPayload[],
  signal: AbortSignal,
): Promise<string[] | null> {
  const installed: string[] = [];
  const isLarge = document.width * document.height > 4_000_000;
  try {
    for (let i = 0; i < items.length; i += 1) {
      if (signal.aborted || useEditorStore.getState().resourceBridge !== bridge) {
        disposeLayerIds(bridge, installed);
        return null;
      }
      const item = items[i]!;
      const layer = findLayerById(document.layers, item.layerId);
      if (!layer) continue;

      if (typeof bridge.installLayerMaskCheckedAsync === 'function') {
        const ok = await bridge.installLayerMaskCheckedAsync(layer, item.width, item.height, item.alpha8, { signal });
        if (!ok || signal.aborted || useEditorStore.getState().resourceBridge !== bridge) {
          if (ok) installed.push(layer.id);
          disposeLayerIds(bridge, installed);
          return null;
        }
        installed.push(layer.id);
      } else {
        bridge.createMask(layer, 1);
        installed.push(layer.id);
        if (bridge.uploadMaskTopDown) {
          bridge.uploadMaskTopDown(layer.id, item.width, item.height, alpha8ToFloatMask(item.alpha8));
        } else {
          bridge.uploadMask(layer.id, item.width, item.height, alpha8ToBottomUpFloatMask(item.alpha8, item.width, item.height));
        }
        if (isLarge && i + 1 < items.length) {
          await nextFrame();
        }
      }
    }
    if (signal.aborted || useEditorStore.getState().resourceBridge !== bridge) {
      disposeLayerIds(bridge, installed);
      return null;
    }
    return installed;
  } catch {
    disposeLayerIds(bridge, installed);
    return null;
  }
}

/** Reads masks of replaced lamp adjustment children asynchronously so 24 MP re-edit Keep never stalls or corrupts Undo. */
async function captureExistingLampMasksAsync(
  document: Document,
  existingGroupId: string | null,
  signal: AbortSignal,
): Promise<CapturedOldMask[] | null> {
  if (!existingGroupId) return [];
  const renderer = shopReadyPort()?.renderer();
  const bridge = useEditorStore.getState().resourceBridge;
  const captured: CapturedOldMask[] = [];

  for (const layer of document.layers) {
    if (!isLightLayer(layer, existingGroupId) || !layer.hasMask) continue;
    if (signal.aborted) return null;
    const pixels = renderer && typeof renderer.readMaskPixelsSrgbAsync === 'function'
      ? await renderer.readMaskPixelsSrgbAsync(layer, signal)
      : bridge?.readMaskPixels?.(layer) ?? null;
    if (signal.aborted || !pixels) return null;
    const alpha8 = new Uint8Array(pixels.width * pixels.height);
    for (let i = 0, off = 0; i < alpha8.length; i += 1, off += 4) {
      alpha8[i] = pixels.data[off]!;
    }
    captured.push({ layerId: layer.id, width: pixels.width, height: pixels.height, alpha8 });
  }
  return captured;
}

function uploadMaskItemsSync(
  document: Document,
  items: ReadonlyArray<Pick<LightMaskPayload, 'layerId' | 'width' | 'height' | 'alpha8'>>,
): string[] {
  const bridge = useEditorStore.getState().resourceBridge;
  if (!bridge) throw new Error('The canvas backing store is unavailable for light masks.');
  const installed: string[] = [];
  try {
    for (const item of items) {
      const layer = findLayerById(document.layers, item.layerId);
      if (!layer) continue;
      bridge.createMask(layer, 1);
      installed.push(layer.id);
      if (bridge.uploadMaskTopDown) {
        bridge.uploadMaskTopDown(layer.id, item.width, item.height, alpha8ToFloatMask(item.alpha8));
      } else {
        bridge.uploadMask(layer.id, item.width, item.height, alpha8ToBottomUpFloatMask(item.alpha8, item.width, item.height));
      }
    }
    if (useEditorStore.getState().resourceBridge !== bridge) {
      throw new Error('The canvas backing store changed while creating light masks.');
    }
    return installed;
  } catch (error) {
    for (const id of installed.reverse()) {
      try { bridge.disposeLayer(id); } catch { /* Preserve original upload error. */ }
    }
    throw error;
  }
}

function installCommittedLightMasks(
  before: Document,
  after: Document,
  newMasks: readonly LightMaskPayload[],
  oldMasks: readonly CapturedOldMask[],
): { redo: () => void; undo: () => void } {
  const redo = () => {
    uploadMaskItemsSync(after, newMasks);
    const bridge = useEditorStore.getState().resourceBridge;
    if (bridge) {
      for (const old of oldMasks) {
        try { bridge.disposeLayer(old.layerId); } catch { /* Best-effort cleanup of replaced children. */ }
      }
    }
  };
  const undo = () => {
    const bridge = useEditorStore.getState().resourceBridge;
    if (!bridge) throw new Error('The canvas backing store is unavailable for light mask undo.');
    for (let i = newMasks.length - 1; i >= 0; i -= 1) {
      bridge.disposeLayer(newMasks[i]!.layerId);
    }
    if (oldMasks.length > 0) {
      uploadMaskItemsSync(before, oldMasks);
    }
  };
  return { redo, undo };
}

export interface LightsToKeep {
  readonly source: Document;
  readonly existingGroupId: string | null;
  readonly lamps: readonly AddedLightLamp[];
  /** Each light's mask in the photo's own size. */
  readonly alpha8ByLampId: ReadonlyMap<string, Uint8Array>;
}

/** One step of History. `letGo` drops the preview once there is room for the masks. Returns why the photo stays as it was. */
export async function keepLights({ source, existingGroupId, lamps, alpha8ByLampId }: LightsToKeep, signal: AbortSignal, letGo?: () => void): Promise<string | null> {
  // Read before any live resource is touched, for Undo.
  const oldMasks = await captureExistingLampMasksAsync(source, existingGroupId, signal);
  if (!oldMasks) return COPY.unavailable;
  const store = useEditorStore.getState();
  if (store.document !== source) return COPY.changed;
  const plan = buildAddLightPlan({
    document: source, lamps, alpha8ByLampId, maskWidth: source.width, maskHeight: source.height,
    ids: createAddLightLayerIds(lamps.length, 'add-light'), existingGroupId, isPreview: false,
  });
  const retainedOldMaskBytes = oldMasks.reduce((sum, item) => sum + item.alpha8.byteLength, 0);
  const newMaskBytes = plan.masks.reduce((sum, item) => sum + item.alpha8.byteLength, 0);
  const admission = admitAddLightKeep({ beforeDocument: source, plan, retainedOldMaskBytes, historyBytes: store.history.estimatedMemoryBytes, history: store.history });
  if (!admission.admitted) return admission.refusal.message;

  // The preview's textures go before the lasting ones come, so that graphics memory is used again and not doubled.
  letGo?.();
  const bridge = useEditorStore.getState().resourceBridge;
  const installedIds = bridge && await installFullMasksAsync(bridge, plan.after, plan.masks, signal);
  if (!bridge || !installedIds) return COPY.unavailable;
  if (signal.aborted || useEditorStore.getState().document !== source || useEditorStore.getState().resourceBridge !== bridge) {
    disposeLayerIds(bridge, installedIds);
    return COPY.changed;
  }
  const { redo, undo } = installCommittedLightMasks(source, plan.after, plan.masks, oldMasks);
  try {
    const witness = useEditorStore.getState().commitCompletedDocumentResourceCommand(plan.historyLabel, source, plan.after, redo, undo, [], newMaskBytes + retainedOldMaskBytes);
    if (!witness) {
      disposeLayerIds(bridge, installedIds);
      return COPY.changed;
    }
  } catch {
    disposeLayerIds(bridge, installedIds);
    return COPY.unavailable;
  }
  // The replaced lights' masks go only after the new document is in place.
  for (const old of oldMasks) {
    try { bridge.disposeLayer(old.layerId); } catch { /* Best-effort cleanup of replaced children. */ }
  }
  shopReadyPort()?.markDirty();
  return null;
}
