import { useCallback, useEffect, useRef, type RefObject } from 'react';

import type { Compositor } from '@/engine/Compositor';
import type { DocumentTabSession } from '@/lib/document/documentTabs';
import { isTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import { reportLateRecoveryCopies } from '@/lib/platform/autosaveStatus';
import { changeOfPhotosWaitsForCopies, registerRecoveryCopyWriter, type RecoveryCheckpointResult } from '@/lib/platform/recoveryCheckpointPort';
import { recoveryCopyIsHeld } from '@/lib/platform/recoveryHold';
import { lookWhetherStorageIsKept } from '@/lib/platform/storageOutlivesWindow';
import type { Document } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { hasActiveMaskPropertiesDraft, useEditorStore } from '@/state/editorStore';
import type { ShowNotification } from '@/lib/platform/notifications';
import { contextCheckpointDeferMs, contextRestoreStoreBusy } from '@/ui/canvas/contextRestorePlan';
import { reportLostMasks } from '@/ui/canvas/missingLayerMasks';
import { checkpointPixels, copiedState, copyHoldsPhoto, photoComesBack, RecoveryCopyWaits, writeRecoveryCheckpointTabs } from '@/ui/canvas/recoveryCheckpointWriter';
import { createRecoveryCopySchedule, type UnstoredPhoto } from '@/ui/canvas/recoveryCopySchedule';
import { graphicsCaughtUp } from './graphicsCaughtUp';

interface RecoveryCopyPorts {
  readonly activeDocumentTabIdRef: { readonly current: string };
  readonly compositorRef: RefObject<Compositor | null>;
  readonly documentTabsRef: { readonly current: DocumentTabSession[] };
  readonly tabTransitionRef: { readonly current: boolean };
  /** A lost, degraded or half-restored context holds no pixels of the open photos. */
  readonly rendererIsWhole: () => boolean;
  /** A pan or pinch has hold of the view. */
  readonly viewIsHeld: () => boolean;
  /** A stroke or open edit has hold of the photo in front. */
  readonly editIsHeld: () => boolean;
  readonly lastViewportActivityAtRef: { readonly current: number };
  readonly syncLiveDocumentTab: (tabId: string) => void;
  readonly refreshPagedTabBytes: () => Promise<void>;
  /** A copy of this photo is about to land: whatever a lost context would resume from must not be older than it. */
  readonly beforeLanding: (document: Document) => void;
  readonly afterLanding: (landed: boolean) => void;
  readonly onTabsSaved: (tabIds: string[]) => void;
  readonly showToast: ShowNotification;
}

/** Keeps a copy of every changed photo on this device, and knows which photos have one. */
export function useRecoveryCopies(ports: RecoveryCopyPorts) {
  const portsRef = useRef(ports);
  portsRef.current = ports;
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());

  /** One write at a time; `tabIds` left out means every open photo, which also clears the copies of saved ones. */
  const writeCopies = useCallback((tabIds?: readonly string[]): Promise<RecoveryCheckpointResult & { readonly stored: ReadonlySet<string> }> => {
    const work = async () => {
      const { activeDocumentTabIdRef, compositorRef, documentTabsRef, tabTransitionRef, ...port } = portsRef.current;
      const compositor = compositorRef.current;
      const stored = new Set<string>();
      if (!compositor || !port.rendererIsWhole()) {
        return { ok: false, saved: 0, failed: documentTabsRef.current.filter((tab) => tab.session?.dirty).map((tab) => tab.title), stored };
      }
      const paging = await import('./documentTabPaging');
      let visit = null as (() => void) | null;
      let broughtIn = false;
      const saved: string[] = [];
      const result = await writeRecoveryCheckpointTabs(
        // While photos change places the store and the tab in front are for a moment not of the same photo.
        () => { if (!tabTransitionRef.current) port.syncLiveDocumentTab(activeDocumentTabIdRef.current); return documentTabsRef.current; },
        // During a live mask drag the tab still holds the last committed session; capturing would end the drag.
        (id) => id === activeDocumentTabIdRef.current && !tabTransitionRef.current && !hasActiveMaskPropertiesDraft()
          ? useEditorStore.getState().captureDocumentSession()
          : documentTabsRef.current.find((tab) => tab.id === id)?.session ?? null,
        {
          ...checkpointPixels(compositor),
          onLostMasks: (settled) => { reportLostMasks(settled, 'noticed', port.showToast); },
          onTabSaved: (tabId) => { saved.push(tabId); },
          onTabStored: (tabId) => { stored.add(tabId); },
          mustGiveWay: () => tabTransitionRef.current && !changeOfPhotosWaitsForCopies(),
          // On another renderer the session has come back, perhaps from before this copy, and goes on from there. While none has, the copy is all there is.
          beforeLanding: (document) => {
            if (port.rendererIsWhole() && compositorRef.current !== compositor) return false;
            port.beforeLanding(document);
            return true;
          },
          afterLanding: port.afterLanding,
          isBeingEdited: (tabId) => tabId === activeDocumentTabIdRef.current && port.editIsHeld(),
          takePicture: async (tab, document) => (await import('@/ui/canvas/snapshot/recoveryPicture')).takeRecoveryPicture(compositor, tab, document),
          prepareDocument: async (document) => {
            visit = await paging.acquireDocumentResourceVisit(compositor);
            if (!port.rendererIsWhole()) throw new RecoveryCopyWaits();
            broughtIn = document?.layers.some((layer) => compositor.resources.isLayerResourcePaged(layer.id)) === true;
            if (document && broughtIn) await paging.hydrateDocumentResources(compositor, document);
            await graphicsCaughtUp(compositor);
          },
          releaseDocument: async (document) => {
            const release = visit;
            visit = null;
            if (!release) return;
            // Pages out only what was brought in for the copy: a photo left loaded for a quick way back has its own time.
            try { if (document && broughtIn) { await paging.pageInactiveDocument(compositor, document, paging.nobodyChangesPhotos); await port.refreshPagedTabBytes(); } } finally { release(); }
          },
        },
        tabIds,
      );
      await lookWhetherStorageIsKept();
      if (saved.length > 0 && !tabTransitionRef.current && port.rendererIsWhole()) port.onTabsSaved(saved);
      return { ...result, ok: result.ok && !tabTransitionRef.current && port.rendererIsWhole(), stored };
    };
    const next = queueRef.current.then(work, work);
    queueRef.current = next.catch(() => undefined);
    return next;
  }, []);

  useEffect(() => registerRecoveryCopyWriter(writeCopies), [writeCopies]);

  useEffect(() => {
    const unstored = (): UnstoredPhoto[] => {
      const { activeDocumentTabIdRef, documentTabsRef, tabTransitionRef } = portsRef.current;
      const live = useEditorStore.getState();
      return documentTabsRef.current.flatMap((tab) => {
        const inFront = tab.id === activeDocumentTabIdRef.current;
        const isLive = inFront && !tabTransitionRef.current;
        const document = isLive ? live.document : tab.session?.document;
        const dirty = isLive ? live.dirty : tab.session?.dirty;
        if (!document || !(dirty || recoveryCopyIsHeld(tab.id)) || copyHoldsPhoto(tab.id, document)) return [];
        return [{ tabId: tab.id, inFront, state: copiedState(document) }];
      });
    };
    const schedule = createRecoveryCopySchedule({
      unstored,
      deferMs: (overdue) => {
        const { editIsHeld, lastViewportActivityAtRef, rendererIsWhole, viewIsHeld } = portsRef.current;
        const { tabs: _tabs, ...tabs } = useDocumentTabsStore.getState();
        const state = useEditorStore.getState();
        return contextCheckpointDeferMs({
          now: Date.now(),
          lastViewportActivityAt: overdue ? 0 : lastViewportActivityAtRef.current,
          // A preview still on its way in one tab holds up no copy of another: only the store's own state counts.
          gestureActive: viewIsHeld() || editIsHeld() || !rendererIsWhole() || contextRestoreStoreBusy(state, tabs)
            || (state.document !== null && isTransientRenderRevision(state.document.revision)),
        });
      },
      write: async (tabIds) => (await writeCopies(tabIds)).stored,
      tellLate: (tabIds) => {
        const { documentTabsRef } = portsRef.current;
        reportLateRecoveryCopies(tabIds.map((tabId) => ({ tabId, documentName: documentTabsRef.current.find((tab) => tab.id === tabId)?.session?.document?.name })));
      },
    });
    const stopEditor = useEditorStore.subscribe((now, before) => {
      if (now.document !== before.document || now.dirty !== before.dirty || now.savedSelections !== before.savedSelections) schedule.look();
    });
    const stopTabs = useDocumentTabsStore.subscribe((now, before) => {
      if (now.tabs !== before.tabs || now.activeTabId !== before.activeTabId || now.busy !== before.busy) schedule.look();
    });
    // The last moment that still has time to write: a page being closed is hidden first, a warning is answered by a person.
    const hurry = () => { if (window.document.visibilityState === 'hidden') schedule.hurry(); };
    window.document.addEventListener('visibilitychange', hurry);
    window.addEventListener('beforeunload', schedule.hurry);
    // An erase, here or in another window, takes the copies with it: once all have heard, the photos count as without one.
    const erased = () => { setTimeout(schedule.look); };
    window.addEventListener('gimpshop:workspace-erase', erased);
    window.addEventListener('gimpshop:recovery-repair-needed', erased);
    schedule.look();
    void lookWhetherStorageIsKept();
    return () => {
      stopEditor();
      stopTabs();
      window.document.removeEventListener('visibilitychange', hurry);
      window.removeEventListener('beforeunload', schedule.hurry);
      window.removeEventListener('gimpshop:workspace-erase', erased);
      window.removeEventListener('gimpshop:recovery-repair-needed', erased);
      schedule.stop();
    };
  }, [writeCopies]);

  const comesBack = useCallback((tabId: string, document: Document | null | undefined): boolean => !!document && photoComesBack(tabId, document), []);

  /** Ends once every copy asked for so far has landed or failed. */
  const whenWritten = useCallback((): Promise<unknown> => queueRef.current, []);

  return { writeCopies, comesBack, whenWritten };
}
