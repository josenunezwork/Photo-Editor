import { admitPredictedDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { estimateDocumentRetainedBytes } from '@/lib/document/documentTabs';
import {
  buildRestoreKeepPlan,
  type FullResPixelLayerSpec,
  type RestoreKeepPlan,
} from '@/lib/restoreOldPhoto/applyOldPhotoRestore';
import type { RestorePhotoAnalysis, RestoreSettings } from '@/lib/restoreOldPhoto/restoreTypes';
import { markInspectorEffectCommand } from '@/lib/shell/lastAppliedEffect';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';

import { RESTORE_OLD_PHOTO_COPY as COPY } from './restoreOldPhotoCopy';

/**
 * Compact Undo/Redo pixel backup:
 * - Sparse layers (`dust`, `scratches`, `stains`, typically >95% transparent even inside their cropped bbox) store
 *   only their non-transparent pixels as `(pixelIndex, RGBA)` so Undo/Redo retains kilobytes instead of tens of MB.
 * - Dense layers (`angle`) retain their RGBA8 buffer directly and bill its full byte length to byte admission.
 */
type RetainedLayerPixels =
  | { readonly kind: 'dense'; readonly width: number; readonly height: number; readonly pixels: Uint8Array }
  | { readonly kind: 'sparse'; readonly width: number; readonly height: number; readonly indices: Uint32Array; readonly rgba: Uint8Array };

interface RetainedRasterEntry {
  readonly layer: Layer;
  readonly backup: RetainedLayerPixels;
  readonly retainedBytes: number;
}

function packLayerPixelsForHistory(
  id: 'angle' | 'dust' | 'scratches' | 'stains',
  width: number,
  height: number,
  pixels: Uint8Array,
): { readonly backup: RetainedLayerPixels; readonly retainedBytes: number } {
  if (id === 'angle') {
    return {
      backup: { kind: 'dense', width, height, pixels },
      retainedBytes: pixels.byteLength,
    };
  }
  const totalPixels = width * height;
  let opaqueCount = 0;
  for (let i = 0; i < totalPixels; i += 1) {
    if (pixels[i * 4 + 3]! !== 0) opaqueCount += 1;
  }
  // Sparse encoding takes 8 bytes/pixel (4 index + 4 RGBA); use it whenever it beats dense 4 bytes/pixel.
  if (opaqueCount * 8 < pixels.byteLength) {
    const indices = new Uint32Array(opaqueCount);
    const rgba = new Uint8Array(opaqueCount * 4);
    let out = 0;
    for (let i = 0; i < totalPixels; i += 1) {
      const a = pixels[i * 4 + 3]!;
      if (a === 0) continue;
      indices[out] = i;
      const dst = out * 4;
      const src = i * 4;
      rgba[dst] = pixels[src]!;
      rgba[dst + 1] = pixels[src + 1]!;
      rgba[dst + 2] = pixels[src + 2]!;
      rgba[dst + 3] = a;
      out += 1;
    }
    return {
      backup: { kind: 'sparse', width, height, indices, rgba },
      retainedBytes: indices.byteLength + rgba.byteLength,
    };
  }
  return {
    backup: { kind: 'dense', width, height, pixels },
    retainedBytes: pixels.byteLength,
  };
}

function unpackLayerPixelsForRedo(backup: RetainedLayerPixels): Uint8Array {
  if (backup.kind === 'dense') return backup.pixels;
  const pixels = new Uint8Array(backup.width * backup.height * 4);
  const { indices, rgba } = backup;
  for (let i = 0; i < indices.length; i += 1) {
    const dst = indices[i]! * 4;
    const src = i * 4;
    pixels[dst] = rgba[src]!;
    pixels[dst + 1] = rgba[src + 1]!;
    pixels[dst + 2] = rgba[src + 2]!;
    pixels[dst + 3] = rgba[src + 3]!;
  }
  return pixels;
}

async function installRasterLayersAsync(
  plan: RestoreKeepPlan,
  bridge: LayerResourceBridge,
  signal?: AbortSignal,
  onProgress?: (fraction: number) => void,
): Promise<boolean> {
  const installed: string[] = [];
  const total = Math.max(1, plan.rasterLayers.length);
  try {
    for (let index = 0; index < plan.rasterLayers.length; index += 1) {
      if (signal?.aborted) throw new Error('Cancelled');
      const entry = plan.rasterLayers[index]!;
      let ok = false;
      if (bridge.installLayerPixelsCheckedAsync) {
        ok = await bridge.installLayerPixelsCheckedAsync(entry.layer, entry.width, entry.height, entry.pixels, {
          signal,
          stripRows: 256,
          onProgress: (f) => onProgress?.((index + f) / total),
        });
      } else if (bridge.installLayerPixelsChecked) {
        ok = bridge.installLayerPixelsChecked(entry.layer, entry.width, entry.height, entry.pixels);
      } else {
        bridge.createLayer(entry.layer);
        bridge.applyImage(entry.layer.id, 'layer', entry.width, entry.height, entry.pixels, 1, true);
        ok = true;
      }
      if (!ok || signal?.aborted) throw new Error('Could not install repaired layer.');
      installed.push(entry.layer.id);
    }
    return true;
  } catch {
    for (const id of installed) {
      try { bridge.disposeLayer(id); } catch { /* Best-effort cleanup on rollback. */ }
    }
    return false;
  }
}

function installRetainedLayersSync(entries: readonly RetainedRasterEntry[], bridge: LayerResourceBridge): void {
  const installed: string[] = [];
  try {
    for (const entry of entries) {
      const pixels = unpackLayerPixelsForRedo(entry.backup);
      if (bridge.installLayerPixelsChecked) {
        const ok = bridge.installLayerPixelsChecked(entry.layer, entry.backup.width, entry.backup.height, pixels);
        if (!ok) throw new Error('Could not restore repaired layer.');
      } else {
        bridge.createLayer(entry.layer);
        bridge.applyImage(entry.layer.id, 'layer', entry.backup.width, entry.backup.height, pixels, 1, true);
      }
      installed.push(entry.layer.id);
    }
  } catch (error) {
    for (const id of installed) {
      try { bridge.disposeLayer(id); } catch { /* Rollback before rethrowing. */ }
    }
    throw error;
  }
}

function disposeLayerIds(layerIds: readonly string[], bridge: LayerResourceBridge): void {
  for (const id of layerIds) {
    bridge.disposeLayer(id);
  }
}

export type CommitRestoreResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly message?: string };

/**
 * Commit the `"Restore Old Photo"` group as ONE Undo step above the untouched photo.
 * Bills retained Undo/Redo bytes through `admitPredictedDocumentByteGrowth` and surfaces refusal messages cleanly.
 */
export async function commitRestoreOldPhoto(
  expectedDocument: Document,
  targetLayer: Layer,
  analysis: RestorePhotoAnalysis,
  settings: RestoreSettings,
  pixelLayers: readonly FullResPixelLayerSpec[],
  options: { readonly signal?: AbortSignal; readonly onProgress?: (fraction: number) => void } = {},
): Promise<CommitRestoreResult> {
  const state = useEditorStore.getState();
  const { document: live, history, resourceBridge: bridge, commitCompletedDocumentResourceCommand } = state;
  if (!live || live !== expectedDocument || !bridge || options.signal?.aborted) return { ok: false };

  const plan = buildRestoreKeepPlan(live, targetLayer, analysis, settings, pixelLayers);
  if (!plan) return { ok: false };

  // Pack sparse repair layers into compact backups before admission so Undo/Redo bills and retains exact bytes.
  const retainedEntries: RetainedRasterEntry[] = plan.rasterLayers.map((entry) => {
    const packed = packLayerPixelsForHistory(entry.id, entry.width, entry.height, entry.pixels);
    return { layer: entry.layer, backup: packed.backup, retainedBytes: packed.retainedBytes };
  });
  const memoryBytes = retainedEntries.reduce((sum, entry) => sum + entry.retainedBytes, 0);
  const beforeBuffer = live.selection?.data.buffer;
  const admitted = admitPredictedDocumentByteGrowth({
    beforeDocument: live,
    predictedAfterRetainedBytes: estimateDocumentRetainedBytes(plan.after),
    historyBytes: history.estimatedMemoryBytes,
    additionalCommandHistoryBytes: memoryBytes,
    history,
    afterKeepsLiveSelection: beforeBuffer !== undefined && plan.after.selection?.data.buffer === beforeBuffer,
  });
  if (!admitted.admitted) {
    return { ok: false, message: admitted.refusal.message };
  }

  const installed = await installRasterLayersAsync(plan, bridge, options.signal, options.onProgress);
  if (!installed) return { ok: false };

  const layerIds = retainedEntries.map((entry) => entry.layer.id);
  const currentState = useEditorStore.getState();
  if (currentState.document !== live || options.signal?.aborted) {
    disposeLayerIds(layerIds, bridge);
    return { ok: false };
  }

  const witness = commitCompletedDocumentResourceCommand(
    COPY.history,
    live,
    plan.after,
    () => {
      const activeBridge = useEditorStore.getState().resourceBridge;
      if (!activeBridge) throw new Error('The photo is not ready to be changed.');
      installRetainedLayersSync(retainedEntries, activeBridge);
    },
    () => {
      const activeBridge = useEditorStore.getState().resourceBridge;
      if (!activeBridge) throw new Error('The photo is not ready to be changed.');
      disposeLayerIds(layerIds, activeBridge);
    },
    [],
    memoryBytes,
    { selectedLayerIdsAfter: [plan.groupId] },
  );

  if (!witness) {
    disposeLayerIds(layerIds, bridge);
    return { ok: false };
  }

  shopReadyPort()?.markDirty();
  const command = useEditorStore.getState().history.undoStack.at(-1) ?? null;
  if (command) markInspectorEffectCommand(command);
  return { ok: true };
}
