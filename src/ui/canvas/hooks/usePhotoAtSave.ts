import { useCallback, useEffect, type MutableRefObject } from 'react';

import type { Compositor } from '@/engine/Compositor';
import type { ShowNotification } from '@/lib/platform/notifications';
import type { Document } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { hasPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { capturePhotoAtSave, warmPhotoReads, type PhotoAtSavePorts, type PhotoToSave } from './photoAtSave';

/** How Save takes a photo from this canvas. */
export function usePhotoAtSave({ activeDocumentTabIdRef, compositorRef, hasDocument, noteStoredVersion, showToast, sourceDocumentEditIsActive }: {
  readonly activeDocumentTabIdRef: { readonly current: string };
  readonly compositorRef: MutableRefObject<Compositor | null>;
  readonly hasDocument: boolean;
  readonly noteStoredVersion: PhotoAtSavePorts['noteStoredVersion'];
  readonly showToast: ShowNotification;
  readonly sourceDocumentEditIsActive: () => boolean;
}): (document: Document) => PhotoToSave {
  useEffect(() => {
    if (hasDocument) void warmPhotoReads(compositorRef.current).catch(() => undefined);
  }, [compositorRef, hasDocument]);

  return useCallback((document) => {
    const compositor = compositorRef.current;
    if (!compositor) throw new Error('The editor is still starting. Try again in a moment.');
    return capturePhotoAtSave(document, {
      compositor,
      savedSelections: useEditorStore.getState().savedSelectionsForDocument(document.id),
      tabId: activeDocumentTabIdRef.current,
      holdsUnchanged: (taken) => useEditorStore.getState().document === taken
        ? !sourceDocumentEditIsActive() && !hasPendingRasterCommit()
        : useDocumentTabsStore.getState().tabs.some((tab) => tab.session?.document === taken),
      noteStoredVersion,
      showToast,
    });
  }, [activeDocumentTabIdRef, compositorRef, noteStoredVersion, showToast, sourceDocumentEditIsActive]);
}
