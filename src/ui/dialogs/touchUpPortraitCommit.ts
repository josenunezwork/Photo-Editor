/**
 * Non-destructive group builder and single-Undo commit for Filter ▸ Touch Up Portrait.
 *
 * Places every active retouch step on its own layer inside one pass-through group
 * (`Touch Up Portrait`) inserted directly above the active layer (below any text,
 * frames, or global grades above it), in bottom-to-top compositing order:
 *   Spots -> Under Eyes -> Skin -> Teeth -> Eyes
 * so the live Smooth Skin adjustment smooths cleanly over both Spots and Under Eyes,
 * and every strength stays adjustable later in Layers and Adjust.
 */
import { createNewAdjustmentNode } from '@/engine/ops/registry';
import { admitDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import {
  ADJUSTMENT_AREA_LIMIT_MESSAGE,
  MAX_ADJUSTMENT_AREA_DOCUMENT_BYTES,
} from '@/model/AdjustmentArea';
import {
  adjustmentAreaBytesTotal,
  adjustmentAreaFor,
  documentAdjustmentAreaRecords,
  rememberAdjustmentArea,
} from '@/model/adjustmentAreaRecords';
import { replaceLayers, type Document as EditorDocument } from '@/model/Document';
import {
  createAdjustmentLayer,
  createGroupLayer,
  createRasterLayer,
  type Layer,
} from '@/model/Layer';
import { createSavedSelection } from '@/model/SavedSelection';
import { createSelectionFromNormalizedMask } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { insertionIndexAboveActive, parentBesideActive } from '@/state/layerStateHelpers';
import { PORTRAIT_SKIN_NODE_AMOUNT } from '@/tools/portrait/touchUpPortraitProtocol';
import type { BuiltPortraitLayers } from '@/tools/portrait/touchUpPortraitWorkerClient';

import { TOUCH_UP_PORTRAIT_COPY as COPY } from './touchUpPortraitCopy';

interface StagedRaster {
  readonly layer: Layer;
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
}

export interface PortraitCommitResult {
  readonly committed: boolean;
  readonly layerCount: number;
  readonly reason?: string;
}

/**
 * Returns the insertion slot (`parentId`, `insertIndex`) right above the active layer
 * (respecting groups and clipping runs), plus the topmost layer ID below that slot whose
 * visual stack Touch Up Portrait should sample without baking upper overlays.
 */
export function resolvePortraitPlacement(document: EditorDocument): {
  readonly parentId: string | null;
  readonly insertIndex: number;
  readonly anchorLayerId: string | null;
  readonly hasVisibleLayersAbove: boolean;
} {
  const parentId = parentBesideActive(document);
  const insertIndex = insertionIndexAboveActive(document, parentId);
  const anchorLayerId = document.layers[insertIndex - 1]?.id
    ?? document.activeLayerId
    ?? document.layers[document.layers.length - 1]?.id
    ?? null;
  const hasVisibleLayersAbove = insertIndex < document.layers.length
    && document.layers.slice(insertIndex).some((layer) => layer.visible);
  return { parentId, insertIndex, anchorLayerId, hasVisibleLayersAbove };
}

/**
 * Pure document-structure planner for Touch Up Portrait (also used directly in unit tests).
 * Inserts one `Touch Up Portrait` pass-through group directly above the active layer with
 * child layers in bottom-to-top compositing order: Spots -> Under Eyes -> Skin -> Teeth -> Eyes.
 */
export function buildPortraitTouchUpDocument(
  before: EditorDocument,
  built: BuiltPortraitLayers,
): {
  readonly after: EditorDocument;
  readonly group: Layer;
  readonly children: readonly Layer[];
  readonly stagedRasters: readonly StagedRaster[];
  readonly memoryBytes: number;
} | { readonly error: string } {
  const { parentId, insertIndex } = resolvePortraitPlacement(before);
  const group = createGroupLayer({
    name: COPY.groupName,
    width: before.width,
    height: before.height,
    blendMode: 'pass-through',
    collapsed: false,
    parentId,
  });

  const children: Layer[] = [];
  const stagedRasters: StagedRaster[] = [];

  const pushRaster = (kind: 'spots' | 'under-eyes' | 'teeth' | 'eyes', name: string) => {
    const found = built.layers.find((item) => item.kind === kind);
    if (!found || found.opacity <= 0) return;
    const rgba = new Uint8Array(found.rgba);
    const layer = createRasterLayer({
      name,
      width: found.width,
      height: found.height,
      offset: { x: found.x, y: found.y },
      opacity: found.opacity,
      parentId: group.id,
    });
    children.push(layer);
    stagedRasters.push({ layer, width: found.width, height: found.height, rgba });
  };

  // 1. Spots (bottom-most in group so Skin smooths over healed spots)
  pushRaster('spots', COPY.layerNames.spots);

  // 2. Under Eyes (below Skin so live Smooth Skin smooths through lightened under-eyes)
  pushRaster('under-eyes', COPY.layerNames.underEyes);

  // 3. Skin (live GPU smooth-skin adjustment layer with skin coverage area)
  if (built.skin && built.skin.opacity > 0) {
    const alpha8 = new Uint8Array(built.skin.alpha8);
    const floats = new Float32Array(alpha8.length);
    for (let i = 0; i < alpha8.length; i += 1) floats[i] = alpha8[i]! * (1 / 255);
    const selection = createSelectionFromNormalizedMask(built.skin.width, built.skin.height, floats);
    if (selection.bounds) {
      const saved = createSavedSelection({
        id: `area-${crypto.randomUUID()}`,
        name: COPY.layerNames.skin,
        selection,
        maxBytes: Infinity,
      });
      if (saved) {
        const record = rememberAdjustmentArea(saved);
        const existingAreas = documentAdjustmentAreaRecords(before);
        if (
          existingAreas.length > 0
          && adjustmentAreaBytesTotal([...existingAreas, record]) > MAX_ADJUSTMENT_AREA_DOCUMENT_BYTES
        ) {
          return { error: ADJUSTMENT_AREA_LIMIT_MESSAGE };
        }
        const node = createNewAdjustmentNode('smooth-skin');
        node.params.amount = PORTRAIT_SKIN_NODE_AMOUNT;
        node.params.spotSize = built.skin.spotSize;
        const placedNode = {
          ...node,
          area: adjustmentAreaFor(record, [record.width, 0, 0, 0, record.height, 0, 0, 0, 1]),
        };
        const skinLayer = createAdjustmentLayer({
          name: COPY.layerNames.skin,
          width: before.width,
          height: before.height,
          effects: [placedNode],
          opacity: built.skin.opacity,
          parentId: group.id,
        });
        children.push(skinLayer);
      }
    }
  }

  // 4. Teeth
  pushRaster('teeth', COPY.layerNames.teeth);
  // 5. Eyes
  pushRaster('eyes', COPY.layerNames.eyes);

  if (children.length === 0) {
    return { error: COPY.nothingActive };
  }

  const nextLayers = [
    ...before.layers.slice(0, insertIndex),
    group,
    ...children,
    ...before.layers.slice(insertIndex),
  ];
  const after = replaceLayers(before, nextLayers, group.id);
  const memoryBytes = stagedRasters.reduce((sum, item) => sum + item.rgba.byteLength, 0);
  return { after, group, children, stagedRasters, memoryBytes };
}

/**
 * Installs tight-bbox raster patches onto the GPU asynchronously (cancellable, with full
 * rollback on error/cancel) and commits the whole `Touch Up Portrait` group in ONE Undo step.
 */
export async function commitPortraitTouchUp(
  before: EditorDocument,
  built: BuiltPortraitLayers,
  signal: AbortSignal,
  onProgress?: (fraction: number, step: string) => void,
): Promise<PortraitCommitResult> {
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
  const planned = buildPortraitTouchUpDocument(before, built);
  if ('error' in planned) {
    return { committed: false, layerCount: 0, reason: planned.error };
  }

  const { after, group, children, stagedRasters, memoryBytes } = planned;
  const verdict = admitDocumentByteGrowth({
    beforeDocument: before,
    afterDocument: after,
    historyBytes: memoryBytes,
  });
  if (!verdict.admitted) {
    return { committed: false, layerCount: 0, reason: COPY.memoryRefused };
  }

  const store = useEditorStore.getState();
  if (store.document !== before) {
    return { committed: false, layerCount: 0, reason: COPY.changed };
  }

  // Skin-only case (no raster layers needed): one plain document history commit.
  if (stagedRasters.length === 0) {
    const witness = store.commitDocumentChange(COPY.historyLabel, before, after, {
      selectedLayerIdsAfter: [group.id],
    });
    if (!witness) return { committed: false, layerCount: 0, reason: COPY.changed };
    shopReadyPort()?.markDirty();
    return { committed: true, layerCount: children.length };
  }

  const bridge = store.resourceBridge;
  if (!bridge) {
    return { committed: false, layerCount: 0, reason: COPY.unavailable };
  }

  const installedIds: string[] = [];
  const disposeInstalled = () => {
    const live = useEditorStore.getState().resourceBridge;
    if (!live) return;
    for (const id of installedIds) {
      try { live.disposeLayer(id); } catch { /* Best-effort cleanup. */ }
    }
    shopReadyPort()?.markDirty();
  };

  try {
    for (let i = 0; i < stagedRasters.length; i += 1) {
      const item = stagedRasters[i]!;
      onProgress?.(0.1 + (i / stagedRasters.length) * 0.85, `Adding ${item.layer.name}…`);
      const ok = bridge.installLayerPixelsCheckedAsync
        ? await bridge.installLayerPixelsCheckedAsync(item.layer, item.width, item.height, item.rgba, {
          signal,
          stripRows: 256,
        })
        : bridge.installLayerPixelsChecked?.(item.layer, item.width, item.height, item.rgba) === true;
      if (signal.aborted) {
        disposeInstalled();
        throw new DOMException('Cancelled', 'AbortError');
      }
      if (!ok) {
        disposeInstalled();
        return { committed: false, layerCount: 0, reason: COPY.unavailable };
      }
      installedIds.push(item.layer.id);
    }

    // Re-check document identity synchronously right before committing History.
    const liveState = useEditorStore.getState();
    if (liveState.document !== before || liveState.resourceBridge !== bridge) {
      disposeInstalled();
      return { committed: false, layerCount: 0, reason: COPY.changed };
    }

    // Retain compact tight-bbox copies for Redo; released when the History step is evicted.
    let retained: readonly StagedRaster[] | null = stagedRasters;
    const layerIds = stagedRasters.map((s) => s.layer.id);

    const redo = () => {
      const liveBridge = useEditorStore.getState().resourceBridge;
      if (!liveBridge || !retained) throw new Error(COPY.unavailable);
      for (const item of retained) {
        const ok = liveBridge.installLayerPixelsChecked?.(item.layer, item.width, item.height, item.rgba);
        if (ok === false) throw new Error(COPY.unavailable);
        if (ok === undefined) {
          liveBridge.createLayer(item.layer);
          liveBridge.applyImage(item.layer.id, 'layer', item.width, item.height, item.rgba, 1, true);
        }
      }
      shopReadyPort()?.markDirty();
    };

    const undo = () => {
      const liveBridge = useEditorStore.getState().resourceBridge;
      if (!liveBridge) return;
      for (const id of layerIds) {
        try { liveBridge.disposeLayer(id); } catch { /* Already disposed. */ }
      }
      shopReadyPort()?.markDirty();
    };

    const witness = liveState.commitCompletedDocumentResourceCommand(
      COPY.historyLabel,
      before,
      after,
      redo,
      undo,
      [],
      memoryBytes,
      {
        selectedLayerIdsAfter: [group.id],
        disposeRetainedSnapshots: () => { retained = null; },
      },
    );

    if (!witness) {
      disposeInstalled();
      retained = null;
      return { committed: false, layerCount: 0, reason: COPY.changed };
    }

    shopReadyPort()?.markDirty();
    return { committed: true, layerCount: children.length };
  } catch (error) {
    disposeInstalled();
    throw error;
  }
}
