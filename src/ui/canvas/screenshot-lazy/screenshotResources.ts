import { admitDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import type { PlannedRasterUpload, ScreenshotDocumentPlan } from '@/lib/screenshot/screenshotPlan';
import type { ScreenshotPixelBuffer } from '@/lib/screenshot/screenshotTypes';
import { transientLayerIdIsUncommitted } from '@/lib/shell/transientResourcePlane';
import type { Document } from '@/model/Document';
import { findLayerById } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import type { CommandSpillController } from '@/state/history';
import { createSourceLayerPixels } from '@/state/sourceLayerPixels';
import {
  createRegionTileSpillId,
  deleteRegionTileSpillRecord,
  isRegionTileSpillAvailable,
  readRegionTileSpillRecord,
  writeRegionTileSpillRecord,
} from '@/ui/canvas/pixelOps/regionTileSpillStore';

/** Disposes a list of created layer ids cleanly in reverse order, tolerating already-freed ids. */
export function disposeScreenshotLayerIds(bridge: LayerResourceBridge, layerIds: readonly string[]): void {
  if (useEditorStore.getState().resourceBridge !== bridge) return;
  for (let i = layerIds.length - 1; i >= 0; i -= 1) {
    try {
      bridge.disposeLayer(layerIds[i]!);
    } catch {
      // Best-effort GPU cleanup.
    }
  }
}

/**
 * Installs GPU textures for all newly created (non-reused) layers in a ScreenshotDocumentPlan.
 * Rolls back only the layers allocated in this call if any allocation fails.
 */
export function installScreenshotPlanResources(
  plan: ScreenshotDocumentPlan,
  bridge: LayerResourceBridge,
  sourceDocument: Document | null = null,
  rasterOverride?: ReadonlyMap<string, ScreenshotPixelBuffer>,
): string[] {
  const installed: string[] = [];
  const sourcePixels = createSourceLayerPixels(() => bridge);
  const uploadMap = rasterOverride ?? new Map(plan.rasterUploads.map((item) => [item.layerId, item.pixels]));
  const vectorSet = new Set(plan.vectorLayerIds);
  const textSet = new Set(plan.textLayerIds);
  const reusedSet = new Set(plan.reusedLayerIds);

  try {
    for (const id of plan.createdLayerIds) {
      if (reusedSet.has(id)) continue;
      if (sourceDocument && !transientLayerIdIsUncommitted(sourceDocument, id)) {
        throw new Error('Preview layer id collided with a committed layer.');
      }
      const layer = findLayerById(plan.after.layers, id);
      if (!layer || layer.type === 'group') continue;

      const raster = uploadMap.get(id);
      if (raster) {
        bridge.createLayer(layer);
        installed.push(id);
        const ok = bridge.replaceLayerPixelsChecked?.(layer, raster.width, raster.height, raster.data) === true
          || bridge.installLayerPixelsChecked?.(layer, raster.width, raster.height, raster.data) === true;
        if (!ok) throw new Error('Could not upload screenshot layer pixels.');
        continue;
      }

      if (vectorSet.has(id)) {
        bridge.createLayer(layer);
        installed.push(id);
        sourcePixels.renderVectorLayerPixels(layer);
        continue;
      }

      if (textSet.has(id)) {
        bridge.createLayer(layer);
        installed.push(id);
        sourcePixels.renderTextLayerPixels(layer);
      }
    }
    if (useEditorStore.getState().resourceBridge !== bridge) {
      throw new Error('The renderer changed during screenshot layer installation.');
    }
    return installed;
  } catch (error) {
    for (let i = installed.length - 1; i >= 0; i -= 1) {
      try { bridge.disposeLayer(installed[i]!); } catch { /* Preserve original error. */ }
    }
    throw error;
  }
}

/** Estimates GPU/History memory bytes for the newly created raster uploads in a plan. */
export function estimateScreenshotPlanBytes(plan: ScreenshotDocumentPlan): number {
  let bytes = 0;
  for (const upload of plan.rasterUploads) {
    bytes += upload.pixels.data.byteLength;
  }
  return bytes;
}

interface SpillableRasterSlot {
  readonly layerId: string;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  data: Uint8Array | null;
  spillId: string | null;
}

function createScreenshotRasterSpill(uploads: readonly PlannedRasterUpload[]): {
  readonly controller: CommandSpillController;
  readonly snapshotMap: () => Map<string, ScreenshotPixelBuffer>;
  readonly dispose: () => void;
} {
  const slots: SpillableRasterSlot[] = uploads.map((u) => ({
    layerId: u.layerId,
    width: u.pixels.width,
    height: u.pixels.height,
    bytes: u.pixels.data.byteLength,
    data: u.pixels.data,
    spillId: null,
  }));
  let disposed = false;

  const controller: CommandSpillController = {
    prefetch: false,
    canSpill: () => !disposed && isRegionTileSpillAvailable() && slots.some((s) => s.data !== null),
    residentMemoryBytes: () => slots.reduce((sum, s) => sum + (s.data ? s.bytes : 0), 0),
    needsHydration: () => slots.some((s) => s.data === null),
    beginSpill: async () => {
      if (disposed || !isRegionTileSpillAvailable()) return false;
      for (const slot of slots) {
        if (!slot.data) continue;
        const id = slot.spillId ?? createRegionTileSpillId();
        const res = await writeRegionTileSpillRecord(id, slot.data);
        if (disposed) {
          void deleteRegionTileSpillRecord(id);
          return false;
        }
        if (res !== 'opfs' && res !== 'idb') return false;
        slot.spillId = id;
        slot.data = null;
      }
      return true;
    },
    hydrate: async () => {
      if (disposed) return false;
      for (const slot of slots) {
        if (slot.data) continue;
        if (!slot.spillId) return false;
        const loaded = await readRegionTileSpillRecord(slot.spillId);
        if (disposed || !loaded || loaded.byteLength !== slot.bytes) return false;
        slot.data = loaded;
      }
      return true;
    },
  };

  const snapshotMap = (): Map<string, ScreenshotPixelBuffer> => {
    const map = new Map<string, ScreenshotPixelBuffer>();
    for (const slot of slots) {
      if (!slot.data) throw new Error('Spilled screenshot raster data was not hydrated before redo.');
      map.set(slot.layerId, { width: slot.width, height: slot.height, data: slot.data });
    }
    return map;
  };

  const dispose = () => {
    disposed = true;
    for (const slot of slots) {
      slot.data = null;
      if (slot.spillId) {
        const id = slot.spillId;
        slot.spillId = null;
        void deleteRegionTileSpillRecord(id);
      }
    }
  };

  return { controller, snapshotMap, dispose };
}

/**
 * Atomically commits a ScreenshotDocumentPlan as ONE Undo step.
 * Undo disposes all newly created layers and restores the exact original document, dimensions, and viewport.
 * Retained raster uploads spill to OPFS/IndexedDB under History memory pressure.
 */
export function commitScreenshotPlan(
  before: Document,
  plan: ScreenshotDocumentPlan,
  historyLabel: string,
): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
  const store = useEditorStore.getState();
  const bridge = store.resourceBridge;
  if (!bridge || store.document !== before) {
    return { ok: false, reason: 'The document changed before keeping.' };
  }

  const admission = admitDocumentByteGrowth({
    beforeDocument: before,
    afterDocument: plan.after,
    historyBytes: store.history.estimatedMemoryBytes,
    history: store.history,
  });
  if (!admission.admitted) {
    return { ok: false, reason: admission.refusal.message };
  }

  let installed: string[] = [];
  try {
    installed = installScreenshotPlanResources(plan, bridge);
  } catch {
    return { ok: false, reason: 'Could not prepare the screenshot layers.' };
  }

  const hasRasters = plan.rasterUploads.length > 0;
  const spill = hasRasters ? createScreenshotRasterSpill(plan.rasterUploads) : null;
  // Release direct references to raw Uint8Arrays on the plan so only the spillable slots hold them.
  const lightweightPlan: ScreenshotDocumentPlan = hasRasters
    ? { ...plan, rasterUploads: [] }
    : plan;

  const memoryBytes = estimateScreenshotPlanBytes(plan);
  const redo = () => {
    const liveBridge = useEditorStore.getState().resourceBridge;
    if (!liveBridge) throw new Error('Renderer unavailable for redo.');
    installScreenshotPlanResources(lightweightPlan, liveBridge, null, spill?.snapshotMap());
  };
  const undo = () => {
    const liveBridge = useEditorStore.getState().resourceBridge;
    if (!liveBridge) throw new Error('Renderer unavailable for undo.');
    disposeScreenshotLayerIds(liveBridge, lightweightPlan.createdLayerIds);
  };

  const witness = store.commitCompletedDocumentResourceCommand(
    historyLabel,
    before,
    lightweightPlan.after,
    redo,
    undo,
    [],
    memoryBytes,
    {
      fitViewportOnSizeChange: true,
      selectedLayerIdsAfter: lightweightPlan.after.activeLayerId ? [lightweightPlan.after.activeLayerId] : [],
      ...(spill ? { spillController: spill.controller, disposeRetainedSnapshots: spill.dispose } : {}),
    },
  );
  if (!witness) {
    spill?.dispose();
    disposeScreenshotLayerIds(bridge, installed);
    return { ok: false, reason: 'Could not commit the screenshot layers.' };
  }

  return { ok: true };
}

/** Decodes a local image File into a bounded RGBA buffer for the blurred photo backdrop. */
export async function decodeLocalBackdropPhoto(
  file: File,
  maxEdge = 1600,
): Promise<(ScreenshotPixelBuffer & { readonly name: string }) | null> {
  if (typeof createImageBitmap !== 'function') return null;
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(file);
    const scale = Math.min(1, maxEdge / Math.max(1, bitmap.width, bitmap.height));
    const width = Math.max(16, Math.round(bitmap.width * scale));
    const height = Math.max(16, Math.round(bitmap.height * scale));
    const canvas = globalThis.document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0, width, height);
    const img = ctx.getImageData(0, 0, width, height);
    return {
      width,
      height,
      data: new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.byteLength),
      name: file.name || 'Backdrop photo',
    };
  } catch {
    return null;
  } finally {
    bitmap?.close();
  }
}
