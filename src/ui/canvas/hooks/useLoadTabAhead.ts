import { useCallback, type RefObject } from 'react';

import type { Compositor } from '@/engine/Compositor';
import type { DocumentTabSession } from '@/lib/document/documentTabs';
import { useEditorStore } from '@/state/editorStore';

type Ports = Readonly<{
  activeDocumentTabIdRef: { readonly current: string };
  compositorRef: RefObject<Compositor | null>;
  documentTabsRef: { readonly current: DocumentTabSession[] };
  onBeforeLoadAhead?: () => void;
  refreshPagedTabBytes: () => Promise<void>;
  sourceDocumentEditIsActive: () => boolean;
  tabTransitionRef: { readonly current: boolean };
}>;

/**
 * The pointer rests on another photo's tab, or on the second photo of Two Up, so a click there is likely. Reading its pixels
 * back is nearly all a change of photo waits for, and doing it now makes that click quick. The caller gives the memory back.
 */
export function useLoadTabAhead({ activeDocumentTabIdRef, compositorRef, documentTabsRef, onBeforeLoadAhead, refreshPagedTabBytes, sourceDocumentEditIsActive, tabTransitionRef }: Ports) {
  return useCallback(async (tabId: string, stillWanted: () => boolean = () => true) => {
    const renderer = compositorRef.current;
    const tabOf = (id: string) => documentTabsRef.current.find((tab) => tab.id === id);
    const mayLoad = () => stillWanted() && !tabTransitionRef.current && !useEditorStore.getState().automationDocumentIsolationActive && !sourceDocumentEditIsActive()
      && activeDocumentTabIdRef.current !== tabId;
    if (!renderer || !mayLoad()) return;
    const { acquireDocumentResourceVisit, loadDocumentAhead, nobodyChangesPhotos, pageOtherDocuments, photosAwaitingCopy, photosFitTogether } = await import('./documentTabPaging');
    const release = await acquireDocumentResourceVisit(renderer);
    try {
      const [open, ahead] = [tabOf(activeDocumentTabIdRef.current), tabOf(tabId)];
      if (!mayLoad() || compositorRef.current !== renderer || !open || !ahead?.session?.document || !photosFitTogether(open, ahead)) return;
      // A photo left a moment ago stays until its recovery copy exists, and three do not fit.
      if (photosAwaitingCopy(renderer, documentTabsRef.current).some((id) => id !== tabId)) return;
      onBeforeLoadAhead?.();
      // One photo at a time is loaded beside the open one, however many tabs the pointer visits.
      await pageOtherDocuments(renderer, documentTabsRef.current, new Set([ahead.session.document.id]), nobodyChangesPhotos);
      if (!mayLoad()) return;
      await loadDocumentAhead(renderer, ahead.session.document);
      await refreshPagedTabBytes();
    } catch { /* The switch itself loads it again, and says so if it cannot. */ } finally { release(); }
  }, [activeDocumentTabIdRef, compositorRef, documentTabsRef, onBeforeLoadAhead, refreshPagedTabBytes, sourceDocumentEditIsActive, tabTransitionRef]);
}
