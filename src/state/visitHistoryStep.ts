import { hasActiveMaskPropertiesDraft, useEditorStore, type EditorState } from './editorStore';
import { currentHistoryIndex } from './history';

/**
 * Goes to a step of History, calls `look` there and comes back, all by Undo and Redo and before the next frame, so
 * nothing moves on screen. Steps on disk are loaded first. The answer is null, and nothing has moved, when the photo
 * was edited meanwhile, an edit is still open or `wanted` no longer holds: going would end what the person is doing.
 */
export async function visitHistoryStep<Result>(index: number, look: (there: EditorState) => Result, wanted = () => true): Promise<Result | null> {
  const { history } = useEditorStore.getState();
  const loaded = await Promise.all(history.undoStack.slice(index + 1).map(({ spill }) => !spill?.needsHydration() || spill.hydrate()));
  const start = useEditorStore.getState();
  if (start.history !== history || start.effectDraft || start.opacityDraft || hasActiveMaskPropertiesDraft() || !wanted()) return null;
  if (!loaded.every(Boolean)) throw new Error('A step on the way could not be loaded.');
  if (index === currentHistoryIndex(history)) return look(start);
  try {
    start.jumpToHistory(index);
    const there = useEditorStore.getState();
    if (currentHistoryIndex(there.history) !== index) throw new Error('The step was not reached.');
    return look(there);
  } finally {
    start.jumpToHistory(currentHistoryIndex(history));
    // Each Undo and Redo picks the layer its step was made on.
    start.setLayerSelection(start.selectedLayerIds, start.activeLayerId ?? undefined);
    start.setActiveEditTarget(start.activeEditTarget);
    start.selectEffect(start.selectedEffectId);
  }
}
