import { matchesDocumentResourceRedo, useEditorStore, type DocumentIsolationToken } from './editorStore';
import { disposeHistoryCommands, type Command } from './history';

/** Keep's tentative command cannot dispose the prior timeline before the project row commits. */
export function deferProjectPhotoKeepHistory(token: DocumentIsolationToken) {
  const before = useEditorStore.getState();
  before.assertDocumentIsolation(token);
  const cleanups: Array<() => void> = [];
  const restoreCursor = () => {
    useEditorStore.setState({
      document: before.document,
      history: before.history,
      dirty: before.dirty,
      activeLayerId: before.activeLayerId,
      selectedLayerIds: before.selectedLayerIds,
      activeEditTarget: before.activeEditTarget,
      selectedEffectId: before.selectedEffectId,
      effectSoloTarget: before.effectSoloTarget,
      compareEffectsEnabled: before.compareEffectsEnabled,
      compareEffectsPeek: before.compareEffectsPeek,
      viewport: before.viewport,
      viewportFollowsCanvas: before.viewportFollowsCanvas,
      historyMemoryWarning: before.historyMemoryWarning,
      historyThumbnailCaptureTarget: before.historyThumbnailCaptureTarget,
      pendingInitialFit: before.pendingInitialFit,
      documentStartContext: before.documentStartContext,
    });
  };
  return {
    options: {
      isolationToken: token,
      deferHistoryCleanup: (cleanup: () => void) => { cleanups.push(cleanup); },
    },
    finish() {
      for (const cleanup of cleanups.splice(0)) cleanup();
    },
    rollback(command: Command) {
      cleanups.length = 0;
      useEditorStore.getState().undo({ token, command });
      const restored = useEditorStore.getState();
      if (restored.document !== before.document || restored.history.redoStack.at(-1) !== command) {
        throw new Error('The project photo could not be restored after Keep was refused.');
      }
      restoreCursor();
      if (!before.history.redoStack.includes(command)) disposeHistoryCommands([command]);
    },
    rollbackUndo(command: Command) {
      cleanups.length = 0;
      const undone = useEditorStore.getState().document;
      useEditorStore.getState().redo({ token, command, deferHistoryCleanup: () => undefined });
      const restored = useEditorStore.getState();
      if (!undone || !restored.document || restored.history.undoStack.at(-1) !== command
        || !matchesDocumentResourceRedo(command, undone, restored.document)) {
        throw new Error('The project photo could not be restored after Undo was refused.');
      }
      restoreCursor();
    },
  };
}
