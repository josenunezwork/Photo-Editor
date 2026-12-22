import type { EditorState } from '@/state/editorStore';
import { GeometryCompanion } from '@/ui/canvas/geometryCompanion';

/**
 * The same store, whose completed geometry command also replays the companion. Compensation mirrors it: a Redo that
 * fails takes the pixels out again, and an Undo that fails puts them back.
 */

export function withGeometryCompanion(state: EditorState, companion: GeometryCompanion | undefined): EditorState {
  if (!companion) return state;
  return {
    ...state,
    commitCompletedDocumentResourceCommand: (label, before, after, redo, undo, backupIds, memoryBytes, options) => {
      const recovery = options?.resourceReplayRecovery;
      return state.commitCompletedDocumentResourceCommand(label, before, after,
        () => { redo(); companion.install(); },
        () => { undo(); companion.remove(); },
        backupIds, memoryBytes,
        recovery && options ? {
          ...options,
          resourceReplayRecovery: {
            ...recovery,
            compensateRedo: () => { companion.remove(); recovery.compensateRedo(); },
            compensateUndo: () => { recovery.compensateUndo(); companion.install(); },
          },
        } : options);
    },
  };
}
