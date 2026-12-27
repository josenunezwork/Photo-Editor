/** Puts a sky's mood on the photo, for the Sky window and for the command that brings its values along. */
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import {
  admitSkyMoodKeep, alpha8ToBottomUpFloatMask, alpha8ToFloatMask, type SkyMoodMaskPayload, type SkyMoodPlan,
} from '@/lib/sky/skyMood';
import type { Document } from '@/model/Document';
import { findLayerById } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

import { SKY_MOOD_COPY as COPY } from './skyMoodCopy';

function installCommittedMasks(
  document: Document,
  masks: readonly SkyMoodMaskPayload[],
): { redo: () => void; undo: () => void } {
  const apply = () => {
    const bridge = useEditorStore.getState().resourceBridge;
    if (!bridge) throw new Error('The canvas backing store is unavailable for sky masks.');
    const installed: string[] = [];
    try {
      for (const item of masks) {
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
        throw new Error('The canvas backing store changed while creating sky masks.');
      }
    } catch (error) {
      for (const id of installed.reverse()) {
        try { bridge.disposeLayer(id); } catch { /* Preserve the original upload error. */ }
      }
      throw error;
    }
  };
  const remove = () => {
    const bridge = useEditorStore.getState().resourceBridge;
    if (!bridge) throw new Error('The canvas backing store is unavailable for sky mask undo.');
    for (let i = masks.length - 1; i >= 0; i -= 1) {
      bridge.disposeLayer(masks[i]!.layerId);
    }
  };
  return { redo: apply, undo: remove };
}

/** One step of History. `letGo` drops the preview once there is room for the masks. Returns why the photo stays as it was. */
export function keepSky(source: Document, plan: SkyMoodPlan, letGo?: () => void): string | null {
  const store = useEditorStore.getState();
  if (store.document !== source) return COPY.changed;
  const admission = admitSkyMoodKeep({ beforeDocument: source, plan, historyBytes: store.history.estimatedMemoryBytes, history: store.history });
  if (!admission.admitted) return admission.refusal.message;
  letGo?.();

  const { redo, undo } = installCommittedMasks(plan.after, plan.masks);
  const memoryBytes = plan.masks.reduce((sum, item) => sum + item.alpha8.byteLength, 0);
  try {
    redo();
    const witness = store.commitCompletedDocumentResourceCommand(plan.historyLabel, source, plan.after, redo, undo, [], memoryBytes, { selectedLayerIdsAfter: [plan.skyLayerId] });
    if (!witness) {
      try { undo(); } catch { /* Best-effort rollback on refused commit. */ }
      return COPY.changed;
    }
  } catch {
    if (useEditorStore.getState().document === source) {
      try { undo(); } catch { /* Ignore cleanup failure after upload error. */ }
    }
    return COPY.unavailable;
  }
  shopReadyPort()?.markDirty();
  return null;
}
