import { useCallback, useRef, type MutableRefObject } from 'react';

import type { Document } from '@/model/Document';

/** Lets a closing tab wait for the save that is writing it: only then is it known whether anything is left to ask about. */
export function useCloseAfterSave({ documentFileHandlesRef, pendingPhotoSave, readTabDocument, saveInFlightRef }: {
  readonly documentFileHandlesRef: MutableRefObject<Map<string, FileSystemFileHandle>>;
  readonly pendingPhotoSave: (documentId: string) => Promise<boolean> | undefined;
  readonly readTabDocument: (tabId: string) => Document | null;
  readonly saveInFlightRef: MutableRefObject<Set<string>>;
}) {
  const waitingTabsRef = useRef(new Set<string>());
  const fileSaveWaitersRef = useRef<Array<() => void>>([]);

  const noteFileSaveEnded = useCallback(() => {
    for (const resolve of fileSaveWaitersRef.current.splice(0)) resolve();
  }, []);

  const runningSaveOf = useCallback((tabId: string): Promise<unknown> | undefined => {
    const documentId = readTabDocument(tabId)?.id;
    const saving = saveInFlightRef.current;
    // Another tab's save may be writing the very file this tab came from.
    const mayWriteItsFile = saving.has(tabId) || (saving.size > 0 && documentFileHandlesRef.current.has(tabId));
    return (documentId === undefined ? undefined : pendingPhotoSave(documentId))
      ?? (mayWriteItsFile ? new Promise<void>((resolve) => { fileSaveWaitersRef.current.push(resolve); }) : undefined);
  }, [documentFileHandlesRef, pendingPhotoSave, readTabDocument, saveInFlightRef]);

  /** Null when no save writes this tab. Otherwise ends with false when an earlier close of the tab is already waiting. */
  const waitForSavesOf = useCallback((tabId: string): Promise<boolean> | null => {
    if (waitingTabsRef.current.has(tabId)) return Promise.resolve(false);
    const first = runningSaveOf(tabId);
    if (!first) return null;
    waitingTabsRef.current.add(tabId);
    return (async () => {
      try {
        for (let save: Promise<unknown> | undefined = first; save; save = runningSaveOf(tabId)) await save.catch(() => undefined);
        return true;
      } finally { waitingTabsRef.current.delete(tabId); }
    })();
  }, [runningSaveOf]);

  return { noteFileSaveEnded, waitForSavesOf };
}
