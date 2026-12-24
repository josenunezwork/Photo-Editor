import { useCallback, useEffect, type MutableRefObject } from 'react';

import type { Compositor } from '@/engine/Compositor';
import type { ShowNotification } from '@/lib/platform/notifications';
import type { Document } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { hasPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { capturePhotoAtSave, warmPhotoReads, type PhotoAtSavePorts, type PhotoToSave } from './photoAtSave';

/** How Save takes a photo from this canvas. */
export function usePhotoAtSave({ activeDocumentTabIdRef, compositorRef, hasDocument, noteMaskLeftOut, showToast, sourceDocumentEditIsActive }: {
  readonly activeDocumentTabIdRef: { readonly current: string };
  readonly compositorRef: MutableRefObject<Compositor | null>;
  readonly hasDocument: boolean;
  readonly noteMaskLeftOut: PhotoAtSavePorts['noteMaskLeftOut'];
  readonly showToast: ShowNotification;
  readonly sourceDocumentEditIsActive: () => boolean;
}): (document: Document) => PhotoToSave {
  useEffect(() => {
    if (hasDocument) void warmPhotoReads(compositorRef.current).catch(() => undefined);
  }, [compositorRef, hasDocument]);

  return useCallback((document) => {
    const compositor = compositorRef.current;
    if (!compositor) throw new Error('The WebGL editor is not ready.');
    return capturePhotoAtSave(document, {
      compositor,
      tabId: activeDocumentTabIdRef.current,
      holdsUnchanged: (taken) => useEditorStore.getState().document === taken
        ? !sourceDocumentEditIsActive() && !hasPendingRasterCommit()
        : useDocumentTabsStore.getState().tabs.some((tab) => tab.session?.document === taken),
      noteMaskLeftOut,
      showToast,
    });
  }, [activeDocumentTabIdRef, compositorRef, noteMaskLeftOut, showToast, sourceDocumentEditIsActive]);
}
