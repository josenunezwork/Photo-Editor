import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

/**
 * Takes back a color pick that wrote the document live under one coalesced History entry, so a cancelled pick leaves
 * no Undo step. Does nothing once anything else has touched the document: that newer work is not the pick's to undo.
 */
export function undoColorPick(pick: { key: string; document: Document | null } | null): void {
  const state = useEditorStore.getState();
  if (!pick?.document || pick.document !== state.document || state.history.undoStack.at(-1)?.coalesceKey !== pick.key) return;
  state.undo();
}
