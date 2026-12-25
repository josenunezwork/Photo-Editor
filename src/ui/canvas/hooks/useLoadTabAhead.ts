import { useCallback, type RefObject } from 'react';

import type { Compositor } from '@/engine/Compositor';
import type { DocumentTabSession } from '@/lib/document/documentTabs';
import { useEditorStore } from '@/state/editorStore';
import { twoUpArrival } from '@/state/twoUpStore';

type Ports = Readonly<{
  activeDocumentTabIdRef: { readonly current: string };
  compositorRef: RefObject<Compositor | null>;
  documentTabsRef: { readonly current: DocumentTabSession[] };
  refreshPagedTabBytes: () => Promise<void>;
  sourceDocumentEditIsActive: () => boolean;
  tabTransitionRef: { readonly current: boolean };
}>;

/** Two Up: the pointer is over the second photo, so a click there is likely. Loading it now makes that click quick. */
export function useLoadTabAhead({ activeDocumentTabIdRef, compositorRef, documentTabsRef, refreshPagedTabBytes, sourceDocumentEditIsActive, tabTransitionRef }: Ports) {
  return useCallback(async (tabId: string) => {
    const renderer = compositorRef.current;
    const tabOf = (id: string) => documentTabsRef.current.find((tab) => tab.id === id);
    const mayLoad = () => !tabTransitionRef.current && !useEditorStore.getState().automationDocumentIsolationActive && !sourceDocumentEditIsActive()
      && activeDocumentTabIdRef.current !== tabId && twoUpArrival(tabId) !== null;
    if (!renderer || !mayLoad()) return;
    const { acquireDocumentResourceVisit, loadDocumentAhead, photosFitTogether } = await import('./documentTabPaging');
    const release = await acquireDocumentResourceVisit(renderer);
    try {
      const [open, ahead] = [tabOf(activeDocumentTabIdRef.current), tabOf(tabId)];
      if (!mayLoad() || compositorRef.current !== renderer || !open || !ahead?.session?.document || !photosFitTogether(open, ahead)) return;
      await loadDocumentAhead(renderer, ahead.session.document);
      await refreshPagedTabBytes();
    } catch { /* The switch itself loads it again, and says so if it cannot. */ } finally { release(); }
  }, [activeDocumentTabIdRef, compositorRef, documentTabsRef, refreshPagedTabBytes, sourceDocumentEditIsActive, tabTransitionRef]);
}
