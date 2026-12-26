import { admitDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { transientLayerIdIsUncommitted } from '@/lib/shell/transientResourcePlane';
import type { Document } from '@/model/Document';
import { findLayerById } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { createSourceLayerPixels } from '@/state/sourceLayerPixels';

import type { ScreenshotPlan, StoredBackdrop } from './screenshotPlan';

export function disposeScreenshotLayerIds(bridge: LayerResourceBridge, ids: readonly string[]): void {
  if (useEditorStore.getState().resourceBridge !== bridge) return;
  for (let i = ids.length - 1; i >= 0; i -= 1) {
    try { bridge.disposeLayer(ids[i]!); } catch { /* Best-effort GPU cleanup. */ }
  }
}

/** Installs GPU textures for every created layer in a plan; rolls back on error. */
export function installScreenshotPlanResources(plan: ScreenshotPlan, bridge: LayerResourceBridge, sourceDocument: Document | null = null): string[] {
  const installed: string[] = [];
  const sourcePixels = createSourceLayerPixels(() => bridge);
  try {
    for (const id of plan.createdIds) {
      if (sourceDocument && !transientLayerIdIsUncommitted(sourceDocument, id)) throw new Error('Preview id collided.');
      const layer = findLayerById(plan.after.layers, id);
      if (!layer || layer.type === 'group') continue;
      const raster = plan.rasters.get(id);
      if (raster) {
        bridge.createLayer(layer); installed.push(id);
        const ok = bridge.replaceLayerPixelsChecked?.(layer, raster.width, raster.height, raster.data) === true
          || bridge.installLayerPixelsChecked?.(layer, raster.width, raster.height, raster.data) === true;
        if (!ok) throw new Error('Could not upload screenshot layer pixels.');
      } else if (plan.vectorIds.has(id)) {
        bridge.createLayer(layer); installed.push(id); sourcePixels.renderVectorLayerPixels(layer);
      } else if (plan.textIds.has(id)) {
        bridge.createLayer(layer); installed.push(id); sourcePixels.renderTextLayerPixels(layer);
      }
    }
    if (useEditorStore.getState().resourceBridge !== bridge) throw new Error('Renderer changed.');
    return installed;
  } catch (error) {
    for (let i = installed.length - 1; i >= 0; i -= 1) { try { bridge.disposeLayer(installed[i]!); } catch { /* Preserve original error. */ } }
    throw error;
  }
}

/** Atomically commits a ScreenshotPlan as one History Undo step. */
export function commitScreenshotPlan(before: Document, plan: ScreenshotPlan, label = 'Make Screenshot Presentable'): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
  const store = useEditorStore.getState(), bridge = store.resourceBridge;
  if (!bridge || store.document !== before) return { ok: false, reason: 'The document changed before keeping.' };
  const admission = admitDocumentByteGrowth({ beforeDocument: before, afterDocument: plan.after, historyBytes: store.history.estimatedMemoryBytes, history: store.history });
  if (!admission.admitted) return { ok: false, reason: admission.refusal.message };
  let installed: string[] = [];
  try { installed = installScreenshotPlanResources(plan, bridge); } catch { return { ok: false, reason: 'Could not prepare the screenshot layers.' }; }
  let bytes = 0;
  for (const r of plan.rasters.values()) bytes += r.data.byteLength;
  const redo = () => { const b = useEditorStore.getState().resourceBridge; if (!b) throw new Error('Renderer unavailable.'); installScreenshotPlanResources(plan, b); };
  const undo = () => { const b = useEditorStore.getState().resourceBridge; if (!b) throw new Error('Renderer unavailable.'); disposeScreenshotLayerIds(b, plan.createdIds); };
  const witness = store.commitCompletedDocumentResourceCommand(label, before, plan.after, redo, undo, [], bytes, {
    fitViewportOnSizeChange: true, selectedLayerIdsAfter: plan.after.activeLayerId ? [plan.after.activeLayerId] : [],
  });
  if (!witness) { disposeScreenshotLayerIds(bridge, installed); return { ok: false, reason: 'Could not commit the screenshot layers.' }; }
  return { ok: true };
}

/** Decodes a local image File into a bounded sRGB RGBA buffer using the app's image decoder. */
export async function decodeLocalBackdropPhoto(file: File, maxEdge = 1600): Promise<StoredBackdrop | null> {
  try {
    const [{ openImageFile }, { readSrgbExportBitmapPixels }, { downsamplePixelBuffer }] = await Promise.all([
      import('@/lib/image/open'), import('@/lib/image/readSrgbExportBitmapPixels'), import('@/lib/image/downsamplePixelBuffer'),
    ]);
    const opened = await openImageFile(file, { maxTextureSize: maxEdge });
    try {
      const raw = opened.pixels ?? (opened.bitmap instanceof ImageBitmap ? readSrgbExportBitmapPixels(opened.bitmap) : null);
      if (!raw) return null;
      const fitted = downsamplePixelBuffer(raw, maxEdge);
      return { width: fitted.width, height: fitted.height, data: fitted.data, name: file.name || 'Backdrop photo' };
    } finally {
      if ('close' in opened.bitmap && typeof opened.bitmap.close === 'function') opened.bitmap.close();
    }
  } catch { return null; }
}
