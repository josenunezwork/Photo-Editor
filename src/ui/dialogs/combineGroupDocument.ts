/**
 * Document creation, GPU pixel/mask upload with transactional cleanup, and RGBA thumbnail helpers for
 * Edit ▸ Combine Group Photos….
 */

import type { BuiltFullResGroup } from '@/lib/combineGroup/combineGroupWorkerClient';
import { admitDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { createDocument, type Document as EditorDocument } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

import { COMBINE_GROUP_COPY as COPY } from './combineGroupPhotosCopy';

/** Renders straight sRGB RGBA bytes into a PNG data URL for tiny spot/base thumbnails. */
export function rgbaToDataUrl(rgba: Uint8Array | ArrayBuffer, width: number, height: number): string {
  const bytes = rgba instanceof Uint8Array ? rgba : new Uint8Array(rgba);
  const canvas = globalThis.document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { colorSpace: 'srgb' });
  if (!ctx) return '';
  const copy = new Uint8ClampedArray(width * height * 4);
  copy.set(bytes.subarray(0, copy.length));
  ctx.putImageData(new ImageData(copy, width, height), 0, 0);
  return canvas.toDataURL('image/png');
}

/**
 * Opens a fresh tab first so any previous photo pages out before new textures are allocated, then installs the
 * combined base shot and every taken part (each as its own masked layer named after its photo) onto the GPU without
 * blocking the window. Any failure or cancellation disposes every layer installed so far, leaving nothing behind.
 */
export async function openCombinedGroupDocument(
  built: BuiltFullResGroup,
  actions: CanvasActions,
  signal: AbortSignal,
  onProgress?: (fraction: number, step: string) => void,
): Promise<void> {
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
  onProgress?.(0.05, 'Preparing canvas…');
  await actions.ensureRendererReady?.();
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');

  const initialBridge = useEditorStore.getState().resourceBridge;
  if (!initialBridge) throw new Error(COPY.rendererUnavailable);

  const maxTex = initialBridge.maxTextureSize ?? 8192;
  if (built.width > maxTex || built.height > maxTex) {
    throw new Error(COPY.tooLargeForGpu(maxTex));
  }

  const baseLayer = createRasterLayer({
    name: built.baseName || 'Base Photo',
    width: built.width,
    height: built.height,
  });

  const nameCounts = new Map<string, number>();
  const patchLayers: Layer[] = built.layers.map((item) => {
    const rawName = item.name || 'Photo';
    const seen = (nameCounts.get(rawName) ?? 0) + 1;
    nameCounts.set(rawName, seen);
    const name = seen === 1 ? rawName : `${rawName} (${seen.toString()})`;
    return createRasterLayer({
      name,
      width: item.width,
      height: item.height,
      offset: { x: item.x, y: item.y },
      hasMask: true,
      maskEnabled: true,
    });
  });

  const title = COPY.documentTitle(built.baseName || 'Group Photo');
  const nextDocument: EditorDocument = createDocument({
    name: title,
    width: built.width,
    height: built.height,
    layers: [baseLayer, ...patchLayers],
    activeLayerId: baseLayer.id,
  });

  const verdict = admitDocumentByteGrowth({
    beforeDocument: null,
    afterDocument: nextDocument,
    historyBytes: 0,
  });
  if (!verdict.admitted) throw new Error(COPY.memoryRefused);

  // Create a 1x1 placeholder tab first so the previous document pages out cleanly before we allocate our new textures;
  // installing textures before a tab transition would let pageTransitionDocument page them out as unowned resources.
  const docBeforeId = useEditorStore.getState().document?.id ?? null;
  const tabBefore = useDocumentTabsStore.getState().activeTabId;
  await actions.createNewDocument({ width: 1, height: 1, dpi: 72, fill: 'transparent' });
  const placeholderDoc = useEditorStore.getState().document;
  const placeholderTabId = useDocumentTabsStore.getState().activeTabId;
  const createdFreshTab = placeholderTabId !== null && placeholderTabId !== tabBefore;
  // Never overwrite or dispose a user's open document if the placeholder tab could not be created.
  if (!placeholderDoc || placeholderDoc.id === docBeforeId || placeholderDoc.width !== 1 || placeholderDoc.height !== 1) {
    throw new Error(COPY.installFailed);
  }
  const placeholderLayerIds = placeholderDoc.layers.map((l) => l.id);

  const bridge = useEditorStore.getState().resourceBridge;
  if (!bridge) throw new Error(COPY.rendererUnavailable);

  const installedIds: string[] = [];
  const rollback = async () => {
    const live = useEditorStore.getState().resourceBridge;
    if (live) {
      for (const id of installedIds) {
        try { live.disposeLayer(id); } catch { /* Best-effort cleanup after failure or cancel. */ }
      }
    }
    if (createdFreshTab && placeholderTabId) {
      try { await actions.closeDocumentTab(placeholderTabId); } catch { /* Best-effort rollback of placeholder tab. */ }
    } else {
      // Reused an empty initial tab: remove the 1x1 placeholder so Cancel/failure leaves nothing behind.
      if (live) {
        for (const id of placeholderLayerIds) {
          try { live.disposeLayer(id); } catch { /* Best-effort cleanup of placeholder layer. */ }
        }
      }
      try { useEditorStore.getState().setDocument(null); } catch { /* Best-effort reset of empty tab. */ }
    }
  };

  try {
    if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    onProgress?.(0.15, `Preparing ${baseLayer.name}…`);
    const baseOk = bridge.installLayerPixelsCheckedAsync
      ? await bridge.installLayerPixelsCheckedAsync(baseLayer, built.width, built.height, built.baseRgba, {
        signal,
        stripRows: 256,
        onProgress: (f) => onProgress?.(0.15 + f * 0.45, `Preparing ${baseLayer.name}…`),
      })
      : bridge.installLayerPixelsChecked?.(baseLayer, built.width, built.height, built.baseRgba) === true;
    if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    if (!baseOk) throw new Error(COPY.installFailed);
    installedIds.push(baseLayer.id);

    for (let i = 0; i < built.layers.length; i += 1) {
      const part = built.layers[i]!;
      const layer = patchLayers[i]!;
      const stepBase = 0.6 + (i / Math.max(1, built.layers.length)) * 0.35;
      onProgress?.(stepBase, `Adding ${layer.name}…`);

      const pixels = new Uint8Array(part.pixels);
      const alpha8 = new Uint8Array(part.maskAlpha8);

      const pxOk = bridge.installLayerPixelsCheckedAsync
        ? await bridge.installLayerPixelsCheckedAsync(layer, part.width, part.height, pixels, { signal, stripRows: 256 })
        : bridge.installLayerPixelsChecked?.(layer, part.width, part.height, pixels) === true;
      if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      if (!pxOk) throw new Error(COPY.installFailed);
      installedIds.push(layer.id);

      let maskOk = false;
      if (bridge.installLayerMaskCheckedAsync) {
        maskOk = await bridge.installLayerMaskCheckedAsync(layer, part.width, part.height, alpha8, { signal, stripRows: 256 });
      } else {
        bridge.createMask(layer, 0);
        const floats = new Float32Array(alpha8.length);
        for (let k = 0; k < alpha8.length; k += 1) floats[k] = alpha8[k]! * (1 / 255);
        (bridge.uploadMaskTopDown ?? bridge.uploadMask)(layer.id, part.width, part.height, floats);
        maskOk = true;
      }
      if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      if (!maskOk) throw new Error(COPY.installFailed);
    }

    onProgress?.(0.98, 'Opening combined photo…');
    // Mark dirty so closing the unsaved combined photo prompts before discarding it.
    useEditorStore.getState().setDocument(nextDocument, { dirty: true });

    // Free the tiny 1x1 placeholder layer now that the combined document owns the tab.
    for (const id of placeholderLayerIds) {
      try { bridge.disposeLayer(id); } catch { /* Already disposed. */ }
    }

    // Update the tab strip label so it immediately reads the combined photo's name.
    const tabsState = useDocumentTabsStore.getState();
    if (tabsState.activeTabId) {
      const updatedTabs = tabsState.tabs.map((tab) => (
        tab.id === tabsState.activeTabId ? { ...tab, title, displayTitle: title } : tab
      ));
      tabsState.publish(updatedTabs, tabsState.activeTabId);
    }
  } catch (error) {
    await rollback();
    throw error;
  }
}
