import { askPhotoConversationKey } from '@/lib/library/askPhotoConversations';
import { markAskPhotoKeepsBaked } from '@/lib/library/askPhotoEditMemory';
import type { LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { getProjectDocumentLink } from './projectDocumentLinkage';

export function projectAskPhotoStorageKey(documentId: string, projects: readonly LibraryProject[]): string | null {
  const link = getProjectDocumentLink(documentId);
  if (!link) return null;
  const project = projects.find(candidate => candidate.id === link.projectId && candidate.documents.some(photo => photo.id === link.refId));
  return project ? askPhotoConversationKey(project.id, project.createdAt, link.refId) : null;
}

/** Observe History beside the editor so a command also reaches memory while Ask is closed. */
export function observeProjectAskPhotoMemory(): () => void {
  return useEditorStore.subscribe((next, previous) => {
    if (next.history === previous.history || next.documentReplacementEpoch !== previous.documentReplacementEpoch) return;
    const command = next.history.undoStack.at(-1);
    if (!command?.rasterizedAdjustments?.length || command === previous.history.undoStack.at(-1)
      || next.history.redoStack.length > previous.history.redoStack.length) return;
    const documentId = next.document?.id;
    if (!documentId || documentId !== previous.document?.id) return;
    const key = projectAskPhotoStorageKey(documentId, useLibraryStore.getState().projects);
    if (key) markAskPhotoKeepsBaked(key, command.rasterizedAdjustments);
  });
}
