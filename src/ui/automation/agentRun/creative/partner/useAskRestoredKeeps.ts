import { useMemo } from 'react';
import { readAskPhotoEditMemory } from '@/lib/library/askPhotoEditMemory';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { projectAskPhotoStorageKey } from '@/ui/projects/projectAskPhotoMemory';
import type { AskMessage } from './askPresentationTypes';
import type { AskKeepStanding } from './askTurnFate';
import { isAskRestoredTurn, withAskRestoredKeeps } from './host/askDocumentConversations';

/** `keeps` with the reopened thread's own Keeps the open photo still carries. Only a thread with restored turns reads anything. */
export function useAskRestoredKeeps(keeps: AskKeepStanding, messages: readonly AskMessage[]): AskKeepStanding {
  const reopened = messages.some(isAskRestoredTurn);
  const document = useEditorStore(state => reopened ? state.document : null);
  const projects = useLibraryStore(state => state.projects);
  const documentId = document?.id ?? null;
  const storageKey = documentId === null ? null : projectAskPhotoStorageKey(documentId, projects);
  // Read once a photo, not on each edit: a Keep made since then is in History, which `keeps` already reads.
  const stored = useMemo(() => storageKey === null ? [] : readAskPhotoEditMemory(storageKey), [storageKey]);
  return useMemo(() => withAskRestoredKeeps(keeps, messages, stored, document), [keeps, messages, stored, document]);
}
