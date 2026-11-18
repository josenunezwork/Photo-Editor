import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { getProjectDocumentLink } from './projectDocumentLinkage';

/** Keep photo memory current even when Ask has never been opened. */
export function observeProjectAskPhotoMemory(): () => void {
  type Update = typeof import('./projectAskPhotoMemory').updateProjectAskPhotoHistory;
  let update: Update | undefined;
  let pending: Parameters<Update>[] = [];
  let loading = false;
  let active = true;
  const unsubscribe = useEditorStore.subscribe((next, previous) => {
    try {
      if (next.history === previous.history || next.documentReplacementEpoch !== previous.documentReplacementEpoch) return;
      const documentId = next.document?.id;
      if (!documentId || documentId !== previous.document?.id || !getProjectDocumentLink(documentId)) return;
      const undo = next.history.redoStack.at(-1);
      const redo = previous.history.redoStack.at(-1);
      const undone = undo !== undefined && undo !== redo && previous.history.undoStack.includes(undo);
      const applied = redo?.rasterizedAdjustments?.length && next.history.undoStack.includes(redo)
        ? redo : next.history.undoStack.at(-1);
      const command = undone ? undo : applied;
      if (!command?.rasterizedAdjustments?.length || (!undone && previous.history.undoStack.includes(command))) return;
      const change = [command, undone, documentId, useLibraryStore.getState().projects] satisfies Parameters<Update>;
      if (update) {
        update(...change);
      } else {
        pending.push(change);
        if (loading) return;
        loading = true;
        void import('./projectAskPhotoMemory').then(module => {
          if (!active) return;
          update = module.updateProjectAskPhotoHistory;
          // Flatten and Undo can both publish before this chunk arrives.
          for (const entry of pending) update(...entry);
        }).catch(() => { /* The editor owns History even if photo memory cannot load. */ })
          .finally(() => { pending = []; loading = false; });
      }
    } catch { /* A photo memory failure must not escape the History publication. */ }
  });
  return () => { active = false; pending = []; unsubscribe(); };
}
