/**
 * For tests: CanvasView's own `autosaveRecovery` and what it hands the copy writer, cut from its source (the component has
 * no headless WebGL harness), on the real stores and the real context restore. The renderer is the test's own.
 */
import { readFileSync } from 'node:fs';

import ts from 'typescript';

import type { DocumentTabSession } from '@/lib/document/documentTabs';
import { cleanupRecoveryCheckpoint } from '@/lib/platform/sessionRecovery';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';

import { restoreContextFromCheckpoint } from './contextRestoreApply';
import { contextAutosaveStillAllowed, contextCheckpointCaptureStillCurrent, contextCheckpointDeferMs, contextRestoreStoreBusy } from './contextRestorePlan';
import type { useRecoveryCopies } from './hooks/useRecoveryCopies';
import { createLostCardSessionHolder } from './lostCardSession';
import { createRecoveryDeferredCleanup, type DeferredRecoveryCleanupEntry } from './recoveryDeferredCleanup';
import { resourceCheckpointSignature } from './snapshot/snapshotEncode';

type Ports = Parameters<typeof useRecoveryCopies>[0];
type WriteCopies = ReturnType<typeof useRecoveryCopies>['writeCopies'];

const source = readFileSync('src/ui/canvas/CanvasView.tsx', 'utf8');
function cut(from: string, to: string): string {
  const start = source.indexOf(from) + from.length, end = source.indexOf(to, start);
  if (start < from.length || end < 0) throw new Error(`CanvasView.tsx no longer holds: ${from}`);
  return ts.transpileModule('const piece = ' + source.slice(start, end + 4), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText + '; return piece;';
}
const portsText = cut('useRecoveryCopies(', '\n  });');
const autosaveText = cut('const autosaveRecovery = useCallback(', '\n  }, [activeDocumentTabIdRef, documentTabsRef, sourceDocumentEditIsActive')
  .replaceAll("import('./hooks/documentTabPaging')", 'loadPaging()');
const deferText = cut('const autosaveDeferMs = useCallback(', '\n  }, [canvasInteractionState.panRef, pinchRef');
const fill = (text: string, scope: object): unknown => new Function(...Object.keys(scope), text)(...Object.values(scope));

export function mountCanvasViewAutosave({ tabId, newCompositor, strokeIsActive = () => false, textIsOpen = () => false }: { tabId: string; newCompositor: () => object; strokeIsActive?: () => boolean; textIsOpen?: () => boolean }) {
  const store = () => useEditorStore.getState();
  const tabsRef = { current: [] as DocumentTabSession[] }, activeTabRef = { current: tabId };
  const heldSession = createLostCardSessionHolder(), cleanup = createRecoveryDeferredCleanup();
  const compositorRef = { current: newCompositor() }, haltedRef = { current: false }, pendingRef = { current: false };
  const no = () => false, nothing = () => {}, later = () => Promise.resolve();
  /** Puts the photo in front, as the store has it, into the tab list. */
  const syncTab = () => {
    const session = store().captureDocumentSession()!, id = activeTabRef.current;
    const tab: DocumentTabSession = { id, title: 'Photo', kind: 'document', dirty: session.dirty, memoryBytes: 0, session };
    tabsRef.current = tabsRef.current.some((open) => open.id === id) ? tabsRef.current.map((open) => (open.id === id ? tab : open)) : [...tabsRef.current, tab];
  };
  const scope = {
    compositorRef, documentTabsRef: tabsRef, resourceCheckpointRef: heldSession, renderHaltedRef: haltedRef, contextRestorePendingRef: pendingRef,
    canvasRef: { current: { getContext: () => ({ isContextLost: () => false }) } }, setCanvasGeneration: () => { bringDisplayBack(); },
    tabTransitionRef: { current: false }, activeDocumentTabIdRef: activeTabRef, useEditorStore, useDocumentTabsStore,
    contextAutosaveStillAllowed, contextCheckpointCaptureStillCurrent, contextRestoreStoreBusy, resourceCheckpointSignature, CONTEXT_RESOURCE_SNAPSHOT_MAX_BYTES: 1,
    loadPaging: () => Promise.resolve({ copyPhotosLeftLoaded: later, acquireDocumentResourceVisit: () => Promise.resolve(nothing), hydrateDocumentResources: later, pageOtherDocuments: later }),
    syncLiveDocumentTab: syncTab, hasActiveMaskPropertiesDraft: no, hasPendingRasterCommit: no, sourceDocumentEditIsActive: () => strokeIsActive() || textIsOpen(),
    // The copy on the device may be written while a text is open.
    photoEditIsActive: (_goingToAnotherPhoto: boolean, forCopy = false) => strokeIsActive() || (!forCopy && textIsOpen()), contextCheckpointDeferMs,
    isAskUserTyping: no, yieldToAskInput: later, graphicsCaughtUp: later, forgetContextReopenSources: nothing, pruneContextReopenSources: nothing, pruneSavedRevertFiles: nothing,
    canvasInteractionState: { panRef: { current: null } }, pinchRef: { current: null }, lastViewportActivityAtRef: { current: 0 }, refreshPagedTabBytes: later, showToast: nothing,
    deferredRecoveryCleanupRef: { current: cleanup }, runDeferredRecoveryCleanup: (entry: DeferredRecoveryCleanupEntry) => { void cleanupRecoveryCheckpoint(entry.tabId, entry.witness); },
  };

  /** A refused restore leaves rendering halted and the restore pending, as in CanvasView. */
  const bringDisplayBack = () => {
    const outcome = restoreContextFromCheckpoint({
      checkpoint: heldSession.current, resourceOwner: { pagedResourceSignature: () => '' },
      target: { restoreResourceSnapshot: nothing, adoptPagedResources: nothing, clearRestoredResources: nothing },
      currentSignature: resourceCheckpointSignature(tabsRef.current), currentTabs: tabsRef.current, currentActiveTabId: activeTabRef.current,
      currentActiveHistory: store().history, currentActiveDocument: store().document, currentSavedSelections: store().savedSelections, tabTransitionActive: false,
      publishActiveSession: (session) => store().restoreDocumentSession(session), captureActiveSession: () => store().captureDocumentSession()!,
      publishTabs: (tabs) => { tabsRef.current = tabs; },
    });
    compositorRef.current = newCompositor();
    haltedRef.current = pendingRef.current = outcome.kind === 'none';
    return outcome.kind;
  };
  /** The display is lost and comes back. */
  const loseDisplay = () => { syncTab(); return bringDisplayBack(); };
  return {
    activeTabRef, cleanup, haltedRef, heldSession, loseDisplay, syncTab, tabsRef,
    ports: fill(portsText, scope) as Ports,
    autosaveDeferMs: fill(deferText, scope) as () => number,
    autosaveWith: (writeCopies: WriteCopies) => fill(autosaveText, { ...scope, writeCopies }) as () => Promise<{ ok: boolean }>,
  };
}
