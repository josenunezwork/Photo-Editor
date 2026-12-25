import { create } from 'zustand';

import { layerUngroupLosses } from '@/lib/layer/layerUngroupLoss';
import { useEditorStore } from '@/state/editorStore';

/**
 * The group a person was asked about. Only its address is kept: the menu bar reads what would change from the photo as
 * it is, so the question survives a visit to another window and goes by itself when the group does.
 */
export const useLayerUngroupQuestion = create<{ readonly asked: { readonly documentId: string; readonly groupId: string } | null }>(() => ({ asked: null }));

export function closeLayerUngroupQuestion(): void {
  useLayerUngroupQuestion.setState({ asked: null });
}

/** Returns whether it asked. Ungroups at once when the layers only move out of the group; asks first when something would look different or be lost. */
export function ungroupOrAsk(groupId: string): boolean {
  const { document, ungroupLayer } = useEditorStore.getState();
  const losses = layerUngroupLosses(document, groupId);
  if (!document || !losses) return false;
  if (losses.length === 0) { ungroupLayer(groupId); return false; }
  useLayerUngroupQuestion.setState({ asked: { documentId: document.id, groupId } });
  return true;
}
