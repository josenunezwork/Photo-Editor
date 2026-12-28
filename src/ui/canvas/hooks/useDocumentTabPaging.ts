import { useCallback, useEffect, useRef, type MutableRefObject } from 'react';

import type { Compositor } from '@/engine/Compositor';
import type { DocumentTabSession } from '@/lib/document/documentTabs';
import type { ShowNotification } from '@/lib/platform/notifications';
import type { Document as EditorDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import type { DeferredPagingSlot } from './documentTabPaging';
import { useLoadTabAhead } from './useLoadTabAhead';

type PagingModule = typeof import('./documentTabPaging');

export interface DocumentTabPagingPorts {
  readonly activeDocumentTabIdRef: { readonly current: string };
  readonly commitDocumentTabState: (tabs: DocumentTabSession[], activeTabId?: string) => void;
  readonly compositorRef: MutableRefObject<Compositor | null>;
  readonly deferHeavyWorkRef: { readonly current: ReadonlySet<{ readonly dropOnLeaving?: () => void }> };
  readonly documentTabsRef: { readonly current: DocumentTabSession[] };
  readonly showToast: ShowNotification;
  readonly sourceDocumentEditIsActive: () => boolean;
  readonly tabOperationBusyRef: { readonly current: boolean };
  readonly tabTransitionRef: { readonly current: boolean };
}

/** Wires local photo paging, hover preload, and deferred post-open paging for the document lifecycle hook. */
export function useDocumentTabPaging({
  activeDocumentTabIdRef,
  commitDocumentTabState,
  compositorRef,
  deferHeavyWorkRef,
  documentTabsRef,
  showToast,
  sourceDocumentEditIsActive,
  tabOperationBusyRef,
  tabTransitionRef,
}: DocumentTabPagingPorts) {
  const deferredPagingRef = useRef<DeferredPagingSlot>({ active: null, mounted: true });
  const cancelDeferredPaging = useCallback((): DeferredPagingSlot['active'] => {
    const prev = deferredPagingRef.current.active;
    deferredPagingRef.current.active = null;
    prev?.cancel();
    return prev;
  }, []);
  useEffect(() => {
    const state = deferredPagingRef.current;
    state.mounted = true;
    return () => { state.mounted = false; cancelDeferredPaging(); };
  }, [cancelDeferredPaging]);

  const refreshPagedTabBytes = useCallback(async () => {
    const renderer = compositorRef.current;
    if (!renderer) return;
    const { residentTabBytes } = await import('./documentTabPaging');
    commitDocumentTabState(documentTabsRef.current.map(tab => ({ ...tab, memoryBytes: residentTabBytes(renderer, tab) })));
  }, [commitDocumentTabState, compositorRef, documentTabsRef]);

  const armAgainRef = useRef<(paging: PagingModule) => void>(() => {});
  const prepareAskSetPaging = useCallback(async (resourceVisitOwned = false, keepLoaded?: ReadonlySet<string>) => {
    const renderer = compositorRef.current;
    if (!renderer) return;
    const paging = await import('./documentTabPaging');
    await paging.pageOtherTabsForVisit(
      renderer, () => documentTabsRef.current, resourceVisitOwned, keepLoaded,
      () => tabTransitionRef.current, cancelDeferredPaging, refreshPagedTabBytes,
    );
    // A photo whose copy did not land stayed loaded, and the visit ended the timer that would have come back for it.
    if (!resourceVisitOwned && paging.photosAwaitingCopy(renderer, documentTabsRef.current).length > 0) armAgainRef.current(paging);
  }, [cancelDeferredPaging, compositorRef, documentTabsRef, refreshPagedTabBytes, tabTransitionRef]);

  const armDeferredPaging = useCallback((paging: PagingModule) => {
    paging.armDeferredPagingSlot(deferredPagingRef.current, {
      compositor: () => compositorRef.current,
      tabs: () => documentTabsRef.current,
      preparePaging: () => prepareAskSetPaging(),
      refreshBytes: refreshPagedTabBytes,
      isEditActive: sourceDocumentEditIsActive,
      isTabBusy: () => tabOperationBusyRef.current,
      hasDeferredWork: () => deferHeavyWorkRef.current.size > 0,
    });
  }, [compositorRef, deferHeavyWorkRef, documentTabsRef, prepareAskSetPaging, refreshPagedTabBytes, sourceDocumentEditIsActive, tabOperationBusyRef]);

  armAgainRef.current = armDeferredPaging;

  const loadDocumentTabAhead = useLoadTabAhead({
    activeDocumentTabIdRef, compositorRef, documentTabsRef, onBeforeLoadAhead: cancelDeferredPaging,
    refreshPagedTabBytes, sourceDocumentEditIsActive, tabTransitionRef,
  });

  const hydratePagedDocument = useCallback(async (document: EditorDocument, skipFailedPages = false) => {
    if (!compositorRef.current) return;
    await (await import('./documentTabPaging')).hydrateDocumentForTab(compositorRef.current, document, skipFailedPages, showToast, refreshPagedTabBytes);
  }, [compositorRef, refreshPagedTabBytes, showToast]);

  const pageSourceForTransition = useCallback(async (tab: DocumentTabSession, keepLoaded = false) => {
    if (!compositorRef.current || !tab.session?.document) return;
    await (await import('./documentTabPaging')).pageTabForTransition(
      compositorRef.current, tab, keepLoaded,
      (preview, previewRevision) => commitDocumentTabState(documentTabsRef.current.map(candidate => candidate.id === tab.id ? { ...candidate, preview, ...(previewRevision !== undefined ? { previewRevision } : {}) } : candidate)),
      () => tabTransitionRef.current && useEditorStore.getState().document === tab.session?.document,
      refreshPagedTabBytes,
    );
  }, [commitDocumentTabState, compositorRef, documentTabsRef, refreshPagedTabBytes, tabTransitionRef]);

  return {
    armDeferredPaging,
    cancelDeferredPaging,
    hydratePagedDocument,
    loadDocumentTabAhead,
    pageSourceForTransition,
    prepareAskSetPaging,
    refreshPagedTabBytes,
  };
}
