import { Suspense, useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import { isEditableTarget } from '@/lib/shell/keymap';
import { getHandleFromDataTransferItem } from '@/lib/platform/fsAccess';
import { emptyCanvasActionMeta, emptyCanvasSampleTourItems, type EmptyCanvasSampleTourItem } from '@/lib/shell/emptyCanvas';
import { toDocumentTabSummary } from '@/lib/document/documentTabs';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { subscribeLibraryProjectRefresh, useLibraryStore } from '@/state/libraryStore';
import { useOptionalCanvasActions, type NewDocumentRequest } from '@/ui/canvas/CanvasActionsContext';
import { canvasIsAsked, earlyCanvasActions, subscribeCanvasAsked } from '@/ui/canvas/earlyCanvasActions';
import { useWindowFileDrop } from '@/ui/canvas/hooks/useWindowFileDrop';
import { RecoveryReviewHost, useHostedRecoveryReview } from '@/ui/canvas/recoveryReviewHost';
import { WaitLine } from '@/ui/primitives/Waiting';
import { WAITING_COPY } from '@/ui/primitives/waitingCopy';
import { CullWait } from '@/ui/projects/CullWait';

import { LazySurfaceBoundary, retryableSurface } from '@/ui/layout/LazySurfaceBoundary';

import { ProjectHub } from './ProjectHub';
import { ProjectsLoading } from './ProjectsLoading';

let hasCanvasCode = false;
const CanvasView = retryableSurface(async () => {
  const module = await import('@/ui/canvas/CanvasView');
  hasCanvasCode = true;
  return { default: module.CanvasView };
}, 'Editor', 'page', false, { catches: 'loads' });
const ProjectsSection = retryableSurface(async () => ({ default: (await import('./ProjectsSection')).ProjectsSection }), 'Projects', 'inline');
const CullMode = retryableSurface(async () => ({ default: (await import('@/ui/projects/CullMode')).CullMode }), 'Cull', 'page');

const QUICK_CANVAS_REQUEST: NewDocumentRequest = { width: 1600, height: 1000, dpi: 72, fill: 'transparent' };

/**
 * True once the canvas may mount: its code has come, asked for right after the first picture. Mounted sooner it would
 * suspend, and React then keeps its place empty for up to half a second after the code is there. A load that fails while
 * nobody needs the canvas stays quiet and is tried again with the connection; a needed one says so and offers Try Again,
 * because then `CanvasView` mounts and its own boundary speaks.
 */
function useCanvasMounts(isNeeded: boolean): boolean {
  const [state, setState] = useState<'coming' | 'here' | 'failed'>('coming');
  const isHere = state === 'here';
  useEffect(() => {
    if (isHere) return undefined;
    let isWanted = true;
    const load = () => { void CanvasView.preload().then(() => { if (isWanted) setState(hasCanvasCode ? 'here' : 'failed'); }); };
    let timer = 0;
    // A timeout queued inside a frame runs after that frame is painted; a hidden tab paints none and loads all the same.
    const frame = window.requestAnimationFrame(() => { window.clearTimeout(timer); timer = window.setTimeout(load, 0); });
    timer = window.setTimeout(load, 250);
    window.addEventListener('online', load);
    return () => {
      isWanted = false;
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      window.removeEventListener('online', load);
    };
  }, [isHere]);
  const isAsked = useSyncExternalStore(subscribeCanvasAsked, canvasIsAsked, canvasIsAsked);
  // Once Try Again has brought it, it stays, on the start page too.
  return isHere || (state === 'failed' && (hasCanvasCode || isNeeded || isAsked));
}

/** Files dropped or pasted on the start page before the canvas listens; it opens them when it comes. */
function EarlyFiles() {
  useWindowFileDrop(useCallback((event: DragEvent) => {
    const files = Array.from(event.dataTransfer?.files ?? []);
    const handles = Array.from(event.dataTransfer?.items ?? []).filter((item) => item.kind === 'file').map((item) => getHandleFromDataTransferItem(item));
    void earlyCanvasActions.openDroppedFiles(files, handles, event.altKey);
  }, []));
  useEffect(() => {
    const paste = (event: ClipboardEvent) => {
      const files = Array.from(event.clipboardData?.files ?? []);
      if (files.length === 0 || event.defaultPrevented || isEditableTarget(event.target)) return;
      event.preventDefault();
      void earlyCanvasActions.openDroppedFiles(files, []);
    };
    window.addEventListener('paste', paste);
    return () => { window.removeEventListener('paste', paste); };
  }, []);
  return null;
}

/** The start page. All it needs of the canvas goes through the actions, which wait while the canvas is on its way. */
function StartPage() {
  const actions = useOptionalCanvasActions() ?? earlyCanvasActions;
  const review = useHostedRecoveryReview();
  const tabs = useDocumentTabsStore((state) => state.tabs);
  const activeTabId = useDocumentTabsStore((state) => state.activeTabId);
  const documentTabsBusy = useDocumentTabsStore((state) => state.busy);
  const hasLiveDocument = useEditorStore((state) => state.document !== null);
  const recentFiles = useEditorStore((state) => state.recentFiles);
  const recentAssets = useLibraryStore((state) => state.recentAssets);
  const openSampleTour = async (item: EmptyCanvasSampleTourItem) => {
    if (!await actions.createSample()) return;
    const state = useEditorStore.getState();
    if (!state.showPanels) state.togglePanels();
    state.focusPanel(item.targetPanel);
  };
  return (
    <LazySurfaceBoundary catches="defects" name="Projects" presentation="page"><ProjectHub
      activeTabId={activeTabId}
      continueTabs={tabs.map(toDocumentTabSummary)}
      documentTabsBusy={documentTabsBusy}
      hasLiveDocument={hasLiveDocument}
      newMeta={emptyCanvasActionMeta('new')}
      onActivateTab={async (tabId) => {
        const isOpen = () => useDocumentTabsStore.getState().tabs.some((tab) => tab.id === tabId);
        if (useDocumentTabsStore.getState().busy || !isOpen()) return false;
        await actions.switchDocumentTab(tabId);
        return useDocumentTabsStore.getState().activeTabId === tabId && isOpen();
      }}
      onCreateNewDocument={(request) => void actions.createNewDocument(request)}
      onCreateSample={() => void actions.createSample()}
      onImportFolder={() => void actions.openFolderPicker()}
      onOpenFilePicker={() => void actions.openFilePicker()}
      onOpenNewDocumentSetup={() => actions.openNewDocumentSetup?.()}
      onOpenRecent={(entry) => void actions.openRecentEntry?.(entry)}
      onOpenSampleTour={(item) => void openSampleTour(item)}
      onPasteImage={() => void actions.pasteImageFromClipboard()}
      onReviewRecovery={review.review}
      openMeta={emptyCanvasActionMeta('open')}
      pasteMeta={emptyCanvasActionMeta('paste')}
      projectsSlot={<Suspense fallback={<ProjectsLoading />}><ProjectsSection /></Suspense>}
      quickCanvasRequest={QUICK_CANVAS_REQUEST}
      recentAssets={recentAssets}
      recentPreview={recentFiles.slice(0, 12)}
      recoveryNotice={review.startupNotice}
      recoveryReviewOpen={review.open}
      sampleMeta={emptyCanvasActionMeta('sample')}
      sampleTourItems={emptyCanvasSampleTourItems()}
    /></LazySurfaceBoundary>
  );
}

/**
 * The start page beside the canvas. The page is the first picture; the canvas, a third of the start-up code, loads right
 * after it and stays mounted from then on. Nothing here may import from the canvas's own files but by `import()`.
 */
export function EditorStage() {
  const hubOpen = useEditorStore((state) => state.hubOpen);
  const cullRequest = useLibraryStore((state) => state.cullRequest);
  const canvasMounts = useCanvasMounts(!hubOpen);
  const waiting = <><EarlyFiles />{hubOpen ? null : <div className="grid min-h-0 flex-1 place-items-center"><WaitLine long={WAITING_COPY.longLoad('the editor')} /></div>}</>;
  // Read once at the start, mostly by `main.tsx` already, so that Recents show pictures and open from kept handles. A failure leaves the plain list.
  useEffect(() => {
    const { hydrated, hydrateLibrary } = useLibraryStore.getState();
    if (!hydrated) void hydrateLibrary();
    return subscribeLibraryProjectRefresh();
  }, []);
  return (
    <RecoveryReviewHost>
      {canvasMounts ? <Suspense fallback={waiting}><CanvasView /></Suspense> : waiting}
      {hubOpen ? <StartPage /> : null}
      {/* Cull shares the start page's place and reads its target from the store. */}
      {hubOpen && cullRequest ? (
        <Suspense fallback={<CullWait onClose={() => useLibraryStore.getState().closeCull()} />}>
          <CullMode onLoadClose={() => useLibraryStore.getState().closeCull()} />
        </Suspense>
      ) : null}
    </RecoveryReviewHost>
  );
}
