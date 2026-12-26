import { askHistoryRecordingToStop, tieHistoryRecordingTab, useHistoryRecordingStore } from '@/state/historyRecordingStore';
import { ChevronLeft, ChevronRight, Files, Plus, X } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { documentTabLimitMessage } from '@/lib/document/documentTabLimit';
import { labeledDocumentTabs } from '@/lib/document/documentTabLabels';
import { documentTabStripKeyboardAction } from '@/lib/document/documentTabs';
import { useSizeNews } from '@/lib/shell/anotherSizeState';
import { shortenName } from '@/lib/shell/copyFormat';
import { SHORTCUTS } from '@/lib/shell/shortcutLabels';
import { openProjectHub, showPhotoInProject } from '@/lib/shell/projectHub';
import { tabInFront, useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { Tooltip } from '@/ui/primitives';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { DoorMark } from '@/ui/primitives/DoorMark';
import { ListMotion } from '@/ui/primitives/layoutMotion';
import { rememberDialogOpener } from '@/ui/primitives/useDialogFocusRestore';
import { useCanvasActionsView } from '@/ui/canvas/CanvasActionsContext';
import { UpdateSizes } from '@/ui/icons/glyphs/file';
import { BUTTON_ICON } from '@/ui/primitives/buttonStyles';
import { useDocumentIsBeingWritten, useDocumentTabUnsaved } from '@/ui/projects/projectCollectionSaveState';
import { getProjectDocumentLink, linkedProjectPhoto, useProjectDocumentLinkStore } from '@/ui/projects/projectDocumentLinkState';

import type { DocumentTabMenuVisit } from './DocumentTabMenu';
import { DOCUMENT_TAB_STRIP_COPY } from './documentTabStripCopy';
import { OPEN_DOCUMENTS_COPY } from './openDocumentsCopy';
import { OpenDocumentsLoadBoundary, OpenDocumentsLoadFailureNotice } from './OpenDocumentsLoadBoundary';
import { retryableSurface } from './LazySurfaceBoundary';
import { useOpenDocumentsLauncher } from './useOpenDocumentsLauncher';
import { useRestedTabLoad } from './useRestedTabLoad';
import { DocumentTabRecovery } from './DocumentTabRecovery';
import { closePhotoWhenFree } from './stepPhoto';
import { useDocumentTabDrag } from './useDocumentTabDrag';
import { useDocumentTabRecovery } from './useDocumentTabRecovery';

const OpenDocumentsHost = retryableSurface(async () => ({ default: (await import('./OpenDocumentsHost')).OpenDocumentsHost }), 'Document Navigator', 'dialog', { widthClass: 'w-[min(480px,calc(100vw-24px))]', rows: 5, title: OPEN_DOCUMENTS_COPY.title });

const DocumentTabMenu = lazy(async () => ({ default: (await import('./DocumentTabMenu')).DocumentTabMenu }));

// A missing Canvas host has one stable empty tab inventory; keeping the
// fallback at module scope prevents needless keyboard callback churn.
const EMPTY_DOCUMENT_TABS = [] as const;

type TabOverflow = Readonly<{ atEnd: boolean; atStart: boolean; present: boolean }>;
const NO_TAB_OVERFLOW: TabOverflow = { atEnd: true, atStart: true, present: false };

/** Tabs run out under the arrows instead of being cut: clear for the arrow's seat, then a short ramp. */
const edgeFade = (start: boolean, end: boolean) => `linear-gradient(to right, ${start ? 'transparent 24px, #000 56px' : '#000 0'}, ${end ? '#000 calc(100% - 56px), transparent calc(100% - 24px)' : '#000 100%'})`;

// Known file types only: “Vol. 1” and “Vol. 2” are two names, not one.
const withoutExtension = (name: string) => name.trim().replace(/\.(?:jpe?g|png|webp|gif|tiff?|bmp|avif|hei[cf]|psd|psb|ora|gates|gimpshop)$/iu, '');

function scrollBehavior(): ScrollBehavior {
  return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
}

type TabDocumentLog = {
  documents: Map<string, string>;
  last: Readonly<{ tabId: string; documentId: string }> | null;
  // The log before a render where only one of tab id or document moved, and which half moved.
  pending: Readonly<{ at: number; before: Map<string, string>; moved: 'tab' | 'document' }> | null;
};

// Both halves of one tab switch land within the same switch; a half older than this was a real
// in-place change, and a later switch must not undo it and name the wrong file.
const PENDING_HALF_MS = 1000;

// A tab switch publishes the tab id and the editor document in either order, so one render
// pairs a tab with the other tab's document. When the next render moves the other half, that
// half-way pairing is undone; a tab that really changed document keeps its new one. A document
// lives in one tab, so seeing it in a tab drops it from any other.
function observeTabDocument(log: TabDocumentLog, tabId: string, documentId: string | null): void {
  if (!tabId || !documentId) return;
  const last = log.last;
  if (last && last.tabId === tabId && last.documentId === documentId) return;
  const moved = !last ? null : last.tabId === tabId ? 'document' : last.documentId === documentId ? 'tab' : null;
  const now = performance.now();
  if (log.pending && now - log.pending.at > PENDING_HALF_MS) log.pending = null;
  const undo = log.pending !== null && moved !== null && moved !== log.pending.moved;
  if (undo && log.pending) log.documents = new Map(log.pending.before);
  log.pending = moved && !undo ? { at: now, before: new Map(log.documents), moved } : null;
  for (const [otherTab, otherDocument] of log.documents) {
    if (otherDocument === documentId && otherTab !== tabId) log.documents.delete(otherTab);
  }
  log.documents.set(tabId, documentId);
  log.last = { tabId, documentId };
}

/** Its surface is dark in Light too, so there the small door is the logo's own coral. */
const ACTIVE_TAB = "mt-[3px] rounded-t-inner bg-canvas text-primary [--door:var(--ask-action)] [[data-theme='light']_&]:text-on-canvas";

/** The two small curves where the active tab's foot runs out into the photo area. */
function TabFeet() {
  const foot = 'pointer-events-none absolute bottom-0 h-1.5 w-1.5 ';
  return <>
    <span aria-hidden="true" className={foot + '-left-1.5 bg-[radial-gradient(circle_at_0_0,transparent_5.5px,var(--bg-canvas)_6px)]'} />
    <span aria-hidden="true" className={foot + '-right-1.5 bg-[radial-gradient(circle_at_100%_0,transparent_5.5px,var(--bg-canvas)_6px)]'} />
  </>;
}

/** Unlinked photos return to the hub section the person left, with matching label and destination. */
const RETURN_HUB_SECTION = {
  start: { text: DOCUMENT_TAB_STRIP_COPY.start, label: DOCUMENT_TAB_STRIP_COPY.backToStart },
  recents: { text: DOCUMENT_TAB_STRIP_COPY.recents, label: DOCUMENT_TAB_STRIP_COPY.backToRecents },
  projects: { text: DOCUMENT_TAB_STRIP_COPY.projects, label: DOCUMENT_TAB_STRIP_COPY.backToProjects },
} as const;

export function DocumentTabStrip() {
  const actions = useCanvasActionsView();
  const recovery = useDocumentTabRecovery();
  const openDocuments = useOpenDocumentsLauncher();
  const tabLoad = useRestedTabLoad(actions);
  const tabs = actions?.documentTabs ?? EMPTY_DOCUMENT_TABS;
  const tabUnsaved = useDocumentTabUnsaved();
  const isBeingWritten = useDocumentIsBeingWritten();
  const activeDocumentId = useEditorStore((state) => state.document?.id ?? null);
  const projects = useLibraryStore((state) => state.projects);
  const hubSection = useLibraryStore((state) => state.hubSection);
  const hubAdaptiveLandingPending = useLibraryStore((state) => state.hubAdaptiveLandingPending);
  useProjectDocumentLinkStore((state) => state.epoch);
  const activeTabId = actions?.activeDocumentTabId ?? '';
  const busy = actions?.documentTabsBusy ?? true;
  // A pressed tab looks chosen at once, while its photo is still on the way.
  const chosenTabId = useDocumentTabsStore(tabInFront) ?? activeTabId;
  // Gateway reads deliberately materialize a fresh summary array. Membership
  // changes matter to viewport observation; unrelated summary refreshes do not.
  const tabOrderKey = tabs.map((tab) => tab.id).join('\u0001');
  const [operationPending, setOperationPending] = useState(false);
  const [operationRevision, setOperationRevision] = useState(0);
  const [overflow, setOverflow] = useState<TabOverflow>(NO_TAB_OVERFLOW);
  const tabRefs = useRef(new Map<string, HTMLButtonElement>());
  const tabRowRef = useRef<HTMLDivElement | null>(null);
  const tabViewportRef = useRef<HTMLDivElement | null>(null);
  const tabDrag = useDocumentTabDrag(tabViewportRef, tabRowRef);
  const [movedNotice, setMovedNotice] = useState('');
  const [tabMenu, setTabMenu] = useState<DocumentTabMenuVisit | null>(null);
  const activeTabIdRef = useRef(activeTabId);
  const tabsRef = useRef(tabs);
  const operationInFlightRef = useRef(false);
  const focusAfterOperationRef = useRef(false);
  const operationFocusOriginRef = useRef<HTMLElement | null>(null);
  const keyboardOperationRef = useRef(false);
  const mountedRef = useRef(true);
  const transitionBusy = busy || operationPending;
  const newTabUnavailable = !actions || transitionBusy || !actions.canAddDocumentTab;
  const sizeNews = useSizeNews();
  const recordingDocumentId = useHistoryRecordingStore((state) => state.documentId);
  const recordingTabId = useHistoryRecordingStore((state) => state.tabId);
  // Which document each tab was last seen showing (the active tab with the editor document).
  // The pill's tab is derived from this each render rather than from a stored tie, so a render
  // where the tab id lands before the document cannot move the recording to another tab, and a
  // tab later seen with another document stops being named.
  const tabDocumentsRef = useRef<TabDocumentLog>({ documents: new Map(), last: null, pending: null });
  observeTabDocument(tabDocumentsRef.current, activeTabId, activeDocumentId);
  const showsRecording = (tabId: string | null | undefined) => (
    !!tabId && !!recordingDocumentId && tabDocumentsRef.current.documents.get(tabId) === recordingDocumentId
  );
  const recordingTab = !recordingDocumentId
    ? undefined
    : showsRecording(recordingTabId)
      ? tabs.find((tab) => tab.id === recordingTabId)
      : tabs.find((tab) => showsRecording(tab.id));
  const derivedRecordingTabId = recordingTab?.id;
  useEffect(() => {
    if (recordingDocumentId && derivedRecordingTabId) tieHistoryRecordingTab(recordingDocumentId, derivedRecordingTabId);
  }, [derivedRecordingTabId, recordingDocumentId]);

  activeTabIdRef.current = activeTabId;
  tabsRef.current = tabs;
  const latestRef = useRef({ actions, tabUnsaved });
  latestRef.current = { actions, tabUnsaved };

  useEffect(() => {
    // Strict Mode replays effects during development. Re-arm the guard on every
    // setup so a legitimate later operation is not mistaken for an unmount.
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const viewport = tabViewportRef.current;

    if (!viewport) {
      return;
    }

    const refreshOverflow = () => {
      const maxScrollLeft = Math.max(0, viewport.scrollWidth - viewport.clientWidth);
      const next = {
        atEnd: viewport.scrollLeft >= maxScrollLeft - 1,
        atStart: viewport.scrollLeft <= 1,
        present: maxScrollLeft > 1,
      };

      setOverflow((current) => (
        current.atEnd === next.atEnd && current.atStart === next.atStart && current.present === next.present
          ? current
          : next
      ));
    };

    refreshOverflow();
    let lastClientWidth = viewport.clientWidth;
    viewport.addEventListener('scroll', refreshOverflow, { passive: true });
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
      if (viewport.clientWidth !== lastClientWidth) {
        lastClientWidth = viewport.clientWidth;
        const activeButton = tabRefs.current.get(activeTabIdRef.current);
        (activeButton?.closest<HTMLElement>('[data-document-tab]') ?? activeButton)
          ?.scrollIntoView({ behavior: 'auto', block: 'nearest', inline: 'nearest' });
      }
      refreshOverflow();
    });
    observer?.observe(viewport);
    const tabContent = viewport.firstElementChild;
    if (tabContent) {
      observer?.observe(tabContent);
    }

    return () => {
      viewport.removeEventListener('scroll', refreshOverflow);
      observer?.disconnect();
    };
  }, [tabOrderKey]);

  // A committed tab should stay reachable when another surface changes it, but
  // that external change must not take keyboard focus away from its initiator.
  // Scroll the whole tab wrapper so its Close button clears the overflow arrow too.
  useLayoutEffect(() => {
    const button = tabRefs.current.get(activeTabId);
    (button?.closest<HTMLElement>('[data-document-tab]') ?? button)
      ?.scrollIntoView({ behavior: scrollBehavior(), block: 'nearest', inline: 'nearest' });
  }, [activeTabId]);

  // Strip commands can be refused (for example, a dirty-close cancel). Focus
  // only after their promise has settled, using the current published active id
  // and the surviving DOM tab instead of the requested target.
  useLayoutEffect(() => {
    if (!focusAfterOperationRef.current || operationPending) {
      return;
    }

    const focusOrigin = operationFocusOriginRef.current;
    const focusedElement = globalThis.document.activeElement;
    const focusedDialog = focusedElement instanceof HTMLElement
      ? focusedElement.closest('[role="alertdialog"], [role="dialog"]') : null;
    const focusIsInClosingDialog = focusedDialog?.getAttribute('data-state') === 'closed';
    const mayRestoreFocus = focusedElement === focusOrigin
      // Disabling the tab during a switch drops its focus to the page, where the next arrow key would
      // move the layer. After a mouse click the page keeps the keys, so canvas shortcuts work at once.
      || (focusedElement === globalThis.document.body && (!focusOrigin?.isConnected || keyboardOperationRef.current))
      // Radix moves focus into a close-confirmation dialog, then removes the
      // opener on discard. Its exit animation must not strand focus on body.
      || (!focusOrigin?.isConnected && focusIsInClosingDialog);
    const committedActive = activeTabIdRef.current;
    const target = tabsRef.current.some((tab) => tab.id === committedActive)
      ? tabRefs.current.get(committedActive)
      : undefined;

    const recoveryStillOwnsFocus = focusOrigin?.isConnected && focusedElement === focusOrigin
      && Boolean(focusOrigin.closest('[data-document-tab-recovery]'));
    if (mayRestoreFocus && target && !recoveryStillOwnsFocus) {
      target.focus();
      (target.closest<HTMLElement>('[data-document-tab]') ?? target)
        .scrollIntoView({ behavior: scrollBehavior(), block: 'nearest', inline: 'nearest' });
    }
    focusAfterOperationRef.current = false;
    keyboardOperationRef.current = false;
    operationFocusOriginRef.current = null;
  }, [activeTabId, operationPending, operationRevision, tabOrderKey]);

  /** A photo asked for here may be exchanged for another while it is on its way. */
  const showTab = useCallback((tabId: string): Promise<void> => {
    if (!actions) return Promise.resolve();
    useDocumentTabsStore.getState().askForTab(tabId);
    return recovery.run('switch', tabId, (observer) => actions.switchDocumentTab(tabId, observer));
  }, [actions, recovery]);

  const runStripOperation = useCallback(async (operation: () => Promise<void>, focusOrigin?: HTMLElement | null) => {
    if (operationInFlightRef.current) {
      return;
    }

    operationInFlightRef.current = true;
    operationFocusOriginRef.current = focusOrigin ?? (
      globalThis.document.activeElement instanceof HTMLElement ? globalThis.document.activeElement : null
    );
    setOperationPending(true);
    try {
      await operation();
    } finally {
      operationInFlightRef.current = false;
      if (mountedRef.current) {
        focusAfterOperationRef.current = true;
        setOperationPending(false);
        setOperationRevision((revision) => revision + 1);
      }
    }
  }, []);

  const moveDocumentTabs = useCallback((direction: 'next' | 'previous') => {
    const viewport = tabViewportRef.current;
    if (!viewport) {
      return;
    }
    viewport.scrollBy({
      behavior: scrollBehavior(),
      left: (direction === 'next' ? 1 : -1) * Math.max(120, Math.floor(viewport.clientWidth * 0.75)),
    });
  }, []);

  const openTabMenuRef = useRef<(tabId: string, x: number, y: number) => void>(() => undefined);
  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
        const tab = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-document-tab]') : null;
        if (!tab?.dataset.documentTab) return;
        event.preventDefault();
        const box = tab.getBoundingClientRect();
        openTabMenuRef.current(tab.dataset.documentTab, box.left + 8, box.bottom);
        return;
      }
      if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) {
        return;
      }
      // Arrow keys belong to the strip: one the strip does not use (Up, Down,
      // Shift+arrow) would otherwise reach the canvas and nudge the layer.
      if (event.key.startsWith('Arrow')) {
        event.preventDefault();
      }
      if (transitionBusy || !actions) {
        return;
      }

      const targetTab = event.target instanceof Element
        ? event.target.closest<HTMLButtonElement>('[role="tab"]')
        : null;
      const tabIds = tabs.map((tab) => tab.id);
      // An external switch may leave focus on an earlier tab; keyboard actions
      // follow that tab, while keys from its close button stay with the button.
      const focusedTabId = tabs.find((tab) => tabRefs.current.get(tab.id) === targetTab)?.id;
      const anchorId = focusedTabId ?? (event.target === event.currentTarget ? activeTabId : null);
      if (!anchorId || !tabIds.includes(anchorId)) {
        return;
      }

      if (event.shiftKey) {
        // Shift+arrow carries the focused tab one place; it stops at the ends, where a wrap would jump it across the strip.
        const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
        const from = tabIds.indexOf(anchorId);
        const beforeId = step === 1 ? tabIds[from + 2] ?? null : tabIds[from - 1];
        if (step !== 0 && beforeId !== undefined && useDocumentTabsStore.getState().moveBefore(anchorId, beforeId)) {
          setMovedNotice(DOCUMENT_TAB_STRIP_COPY.moved(from + step + 1, tabIds.length));
          const moved = tabRefs.current.get(anchorId);
          (moved?.closest<HTMLElement>('[data-document-tab]') ?? moved)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }
        return;
      }

      const action = documentTabStripKeyboardAction(
        event.key,
        anchorId,
        tabIds,
      );

      if (!action) {
        return;
      }

      event.preventDefault();
      keyboardOperationRef.current = true;

      if (action.type === 'activate') {
        void runStripOperation(() => showTab(action.tabId));
      } else {
        void runStripOperation(() => recovery.run('close', action.tabId, (observer) => actions.closeDocumentTab(action.tabId, observer)));
      }
    },
    [actions, activeTabId, recovery, runStripOperation, showTab, tabs, transitionBusy],
  );

  const memoryStatus = DOCUMENT_TAB_STRIP_COPY.status(
    actions?.documentTabsMemoryLabel ?? DOCUMENT_TAB_STRIP_COPY.loadingStatus,
  );
  // A live region carries the transition, never the ambient figure: the memory
  // label is already exposed non-live one span below (`data-document-tabs-memory`),
  // and republishing it on every document or history change made "214.6 MB
  // retained" the most frequent thing the product says. Mounted at rest and
  // empty, it speaks only while the strip is genuinely changing documents.
  const status = transitionBusy ? DOCUMENT_TAB_STRIP_COPY.busyStatus : movedNotice;
  const projectOf = (documentId: string | null | undefined) => {
    const link = documentId ? getProjectDocumentLink(documentId) : undefined;
    const project = link && projects.find((candidate) => candidate.id === link.projectId
      && candidate.deletedAt === undefined
      && (link.projectCreatedAt === undefined || candidate.createdAt === link.projectCreatedAt));
    return project && { project, photo: linkedProjectPhoto(project, link) };
  };
  const tabDocumentId = (tabId: string) => tabId === activeTabId ? activeDocumentId
    : useDocumentTabsStore.getState().tabs.find((tab) => tab.id === tabId)?.session?.document?.id;
  const linkedProject = projectOf(activeDocumentId)?.project;
  // Two projects can each hold a "Front", and a photo renamed in its project keeps its file name on the tab.
  const projectPlace = (tabId: string, tabTitle: string) => {
    const place = projectOf(tabDocumentId(tabId));
    if (!place?.photo) return '';
    const photoName = withoutExtension(place.photo.title);
    return DOCUMENT_TAB_STRIP_COPY.inProject(place.project.name,
      photoName === withoutExtension(tabTitle) ? undefined : place.photo.title);
  };
  const closeTab = (tabId: string, origin?: HTMLElement | null) => {
    if (!actions) return;
    // The last moments of a change of photos, when the canvas no longer stops the press.
    if (transitionBusy) { void closePhotoWhenFree(tabId, () => latestRef.current.actions); return; }
    void runStripOperation(() => recovery.run('close', tabId, (observer) => actions.closeDocumentTab(tabId, observer)), origin);
  };
  /**
   * Closes several tabs one at a time, each through the same close (and the same question) as its ×. A cancelled or
   * refused close stops the rest. The active tab goes last, so the canvas changes photo once.
   */
  const closeTabs = (tabIds: readonly string[], origin: HTMLElement | null, onlySaved = false) => {
    if (!actions || transitionBusy) return;
    const queue = [...tabIds.filter((id) => id !== activeTabId), ...tabIds.filter((id) => id === activeTabId)];
    void runStripOperation(async () => {
      for (const id of queue) {
        const { actions: current, tabUnsaved: unsaved } = latestRef.current;
        const tab = useDocumentTabsStore.getState().tabs.find((candidate) => candidate.id === id)
          ?? tabsRef.current.find((candidate) => candidate.id === id);
        if (!current || !tab || !mountedRef.current) return;
        if (onlySaved && unsaved(tab)) continue;
        let closed = false;
        await recovery.run('close', id, (observer) => current.closeDocumentTab(id, (observation) => {
          if (observation.phase === 'settled') closed = observation.outcome.disposition === 'completed';
          observer?.(observation);
        }));
        if (!closed) return;
      }
    }, origin);
  };
  const openTabMenu = (tabId: string, x: number, y: number) => {
    if (transitionBusy || !actions) return;
    recovery.dismiss();
    setTabMenu({ tabId, x, y });
  };
  openTabMenuRef.current = openTabMenu;
  const dismissTabMenu = () => {
    const tab = tabMenu && tabRefs.current.get(tabMenu.tabId);
    setTabMenu(null);
    // Only the active tab is in the Tab order; focus on another would strand the arrow keys there.
    if (tab && tabMenu.tabId === activeTabId) tab.focus({ preventScroll: true });
  };
  // Saving one photo makes a project of the same name; beside its tab the button would print that name a second time.
  const activeTitle = tabs.find((tab) => tab.id === activeTabId)?.title;
  const repeatsTab = !!linkedProject && activeTitle !== undefined
    && linkedProject.documents.length === 1 && !linkedProject.unreadablePhotos?.length
    && withoutExtension(linkedProject.name) === withoutExtension(activeTitle);
  const hasActiveProjects = projects.some((candidate) => candidate.deletedAt === undefined && candidate.archivedAt === undefined);
  const returnSection = hubSection === 'projects' && hubAdaptiveLandingPending && !hasActiveProjects
    ? 'start'
    : hubSection;
  const returnFallback = RETURN_HUB_SECTION[returnSection];
  const returnText = linkedProject && !repeatsTab
    ? shortenName(linkedProject.name, 18)
    : linkedProject
      ? DOCUMENT_TAB_STRIP_COPY.projects
      : returnFallback.text;
  const returnLabel = !linkedProject
    ? returnFallback.label
    : repeatsTab ? DOCUMENT_TAB_STRIP_COPY.backToProjectInProjects(linkedProject.name)
      : DOCUMENT_TAB_STRIP_COPY.backToProject(linkedProject.name);
  const returnTarget = linkedProject
    ? { section: 'projects' as const, projectId: linkedProject.id }
    : { section: returnSection };

  return (
    <nav
      aria-label="Open documents"
      className="graphite-tabs relative flex h-8 min-h-8 min-w-0 items-stretch bg-app shadow-[inset_0_-1px_0_var(--border-strong)] [@media(pointer:coarse)]:h-12 [@media(pointer:coarse)]:min-h-12"
      data-document-tab-strip="true"
      data-document-tabs-busy={transitionBusy ? 'true' : 'false'}
    >
      <div className="flex shrink-0 items-center pl-1 pr-2">
        <Tooltip content={returnLabel} side="bottom">
        <button
          aria-label={returnLabel}
          className="btn btn-ghost focus-ring mo-press inline-flex h-6 max-w-[168px] items-center gap-1 rounded pl-1 pr-2 text-[12px] text-muted transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary"
          data-tab-return-project={linkedProject ? 'true' : undefined}
          onClick={() => {
            if (actions?.leaveEditorForProjectHub) void actions.leaveEditorForProjectHub(returnTarget);
            else openProjectHub(returnTarget);
          }}
          type="button"
        >
          <ChevronLeft aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{returnText}</span>
        </button>
        </Tooltip>
      </div>
      <div className="relative min-w-0 flex-initial">
        {overflow.present ? <p className="sr-only" id="document-tab-overflow-hint">{DOCUMENT_TAB_STRIP_COPY.overflowHint}</p> : null}
        <div
          aria-busy={transitionBusy}
          aria-describedby={overflow.present ? 'document-tab-overflow-hint' : undefined}
          aria-label="Open document tabs"
          aria-orientation="horizontal"
          // No scrollbar: the styled one takes 10px of this 32px row the moment tabs overflow. The scroll
          // padding clears the faded ends, where the arrows sit.
          className="flex h-full min-w-0 items-stretch overflow-x-auto overscroll-x-contain scroll-px-14 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          onKeyDown={handleKeyDown}
          onWheel={(event) => {
            // A plain mouse wheel only sends deltaY, which a sideways row ignores.
            if (event.ctrlKey || event.shiftKey || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
            event.currentTarget.scrollLeft += event.deltaY * (event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1);
          }}
          ref={tabViewportRef}
          style={overflow.present ? { maskImage: edgeFade(!overflow.atStart, !overflow.atEnd) } : undefined}
          role="tablist"
        >
          {/*
            The scrolling viewport is the tablist, so this intermediate flex
            container sat between it and its tabs as a `role=generic`: the list
            did not directly own them and posinset/setsize need not be computed.
            The per-tab wrappers below already carry the same treatment.
          */}
          <div className="flex h-full min-w-max px-1.5" ref={tabRowRef} role="presentation">
            <ListMotion of={tabRowRef} order={tabs.map((tab) => tab.id)} />
            {labeledDocumentTabs(tabs).map((tab, index) => {
          const active = tab.id === activeTabId;
          const chosen = tab.id === chosenTabId;
          const tabDirty = tabUnsaved(tab);
          const baseTitle = tabs.find(candidate => candidate.id === tab.id)?.title ?? tab.title;
          const suffix = tab.title.slice(baseTitle.length);
          const tabSaving = isBeingWritten(tabDocumentId(tab.id));
          const saveState = tabSaving ? ', saving' : tabDirty ? ', unsaved changes' : '';
          const newer = sizeNews.behind.has(tab.id) && sizeNews.from ? shortenName(sizeNews.from.title, DOCUMENT_TAB_STRIP_COPY.nameMax) : '';
          const label = tab.title + saveState + (newer && DOCUMENT_TAB_STRIP_COPY.behindAfter(newer));
          const { drag } = tabDrag;
          // Nothing over the row while a tab is held or its menu is open.
          const tabTip = drag || tabMenu ? null : [tab.title, tabSaving ? DOCUMENT_TAB_STRIP_COPY.saving : '', newer && DOCUMENT_TAB_STRIP_COPY.behind(newer), projectPlace(tab.id, baseTitle), DOCUMENT_TAB_STRIP_COPY.origin(tab.origin)].filter(Boolean).join(' · ');
          const dropHere = drag !== null && drag.beforeId === tab.id;
          const dropLast = drag !== null && drag.beforeId === null && index === tabs.length - 1;

          return (
            <div
              // The active tab is the photo area's own colour and stands on it; the others lie on the bar, a hairline apart.
              className={`group relative flex min-w-[120px] max-w-[240px] shrink-0 items-center transition-[color,opacity] duration-150 ease-pro ${drag?.tabId === tab.id ? 'opacity-55 ' : ''}${chosen ? ACTIVE_TAB : 'text-muted hover:text-primary'}`}
              data-document-tab={tab.id}
              data-document-tab-active={active ? 'true' : 'false'}
              key={tab.id}
              // On the whole tab, so a middle-click on its × or its edges closes it too.
              onAuxClick={(event) => {
                if (event.button !== 1) return;
                event.preventDefault();
                closeTab(tab.id, tabRefs.current.get(tab.id));
              }}
              onContextMenu={(event) => {
                event.preventDefault();
                openTabMenu(tab.id, event.clientX, event.clientY);
              }}
              onMouseDown={(event) => {
                // A middle press closes on release; without this the browser starts autoscroll first.
                if (event.button === 1) event.preventDefault();
              }}
              onPointerDown={(event) => { if (!transitionBusy) tabDrag.onPointerDown(tab.id, event); }}
              onPointerEnter={() => { if (!active) tabLoad.enter(tab.id); }}
              onPointerLeave={tabLoad.leave}
              role="presentation"
            >
              {chosen ? <TabFeet /> : <span aria-hidden="true" className="pointer-events-none absolute inset-x-0.5 inset-y-1 rounded-inner transition-colors duration-150 ease-pro group-hover:bg-button-fill" />}
              {!chosen && index < tabs.length - 1 && tabs[index + 1]?.id !== chosenTabId
                ? <span aria-hidden="true" className="pointer-events-none absolute right-0 top-1/2 h-3.5 w-px -translate-y-1/2 bg-[var(--hairline-fine)]" /> : null}
              {dropHere || dropLast ? (
                <span aria-hidden="true" className={`pointer-events-none absolute inset-y-0 z-10 w-0.5 bg-accent ${dropLast ? 'right-0' : 'left-0'}`} data-tab-drop-line="true" />
              ) : null}
              <Tooltip content={tabTip} side="bottom">
              <button
                aria-controls="canvas-workspace"
                aria-label={label}
                aria-selected={chosen}
                className="focus-ring relative flex h-full min-w-0 flex-1 items-center gap-2 rounded-t-inner pl-2.5 pr-1.5 text-left text-[12px]"
                aria-disabled={transitionBusy || undefined}
                id={`document-tab-${tab.id}`}
                onClick={(event) => {
                  if (tabDrag.swallowsClick(event.detail) || transitionBusy) return;
                  actions?.applyOpenText?.();
                  if (actions) void runStripOperation(() => showTab(tab.id), event.currentTarget);
                }}
                ref={(node) => {
                  if (node) {
                    tabRefs.current.set(tab.id, node);
                  } else {
                    tabRefs.current.delete(tab.id);
                  }
                }}
                role="tab"
                tabIndex={active ? 0 : -1}
                type="button"
              >
                <span aria-hidden="true" className="grid h-5 w-6 shrink-0 place-items-center relative overflow-hidden rounded-sm bg-panel after:absolute after:inset-0 after:rounded-sm after:shadow-[inset_0_0_0_1px_var(--hairline)]">
                  {tab.preview ? <img alt="" className="h-full w-full object-contain" src={tab.preview} /> : null}
                </span>
                <span className="flex min-w-0 gap-1">
                  <span className="min-w-0 truncate">{shortenName(baseTitle, DOCUMENT_TAB_STRIP_COPY.nameMax)}</span>
                  {suffix ? <span className="shrink-0">{suffix.trim()}</span> : null}
                </span>
                {newer ? <UpdateSizes className="-ml-0.5 h-3.5 w-3.5 shrink-0 text-accent" data-tab-behind="true" /> : null}
              </button>
              </Tooltip>
              {recordingTab?.id === tab.id ? (
                <DocumentRecordingPill
                  disabled={transitionBusy}
                  onShow={(origin) => {
                    if (transitionBusy) return;
                    const focusHistory = () => useEditorStore.getState().focusPanel('history');
                    if (!actions || tab.id === activeTabIdRef.current) {
                      focusHistory();
                      return;
                    }
                    void runStripOperation(async () => {
                      await showTab(tab.id);
                      // A refused switch resolves too (toast and recovery banner); History must not
                      // collapse the panel being edited and open on the other document. The store,
                      // not the render-time ref, says where the switch landed.
                      if (useDocumentTabsStore.getState().activeTabId === tab.id) focusHistory();
                    }, origin);
                  }}
                  tabTitle={tab.title}
                />
              ) : null}
              <Tooltip content={tabSaving ? DOCUMENT_TAB_STRIP_COPY.closeSaving : DOCUMENT_TAB_STRIP_COPY.closeTab(tabDirty)} side="bottom">
              <button
                aria-label={`Close ${tab.title}${saveState}`}
                aria-disabled={transitionBusy || undefined}
                data-tab-close="true"
                data-tab-no-drag="true"
                className={`btn btn-hit btn-ghost focus-ring mo-press relative mr-1.5 grid h-5 w-5 shrink-0 place-items-center rounded-inner transition-colors duration-150 ease-pro ${transitionBusy ? 'cursor-default text-[var(--button-disabled-text)]' : 'group/close text-current hover:bg-button-fill-hover'}`}
                onClick={(event) => {
                  // aria-disabled, not disabled: a disabled native button opens no tooltip.
                  closeTab(tab.id, event.currentTarget);
                }}
                tabIndex={-1}
                type="button"
              >
                {/* One rule: the small door means unsaved, nothing means saved. The door rests in the close
                    button's seat, so a tab never shifts on save, turns into the busy mark while the photo is written, and gives way to the X under the
                    pointer or focus. Touch has no hover, so there both stay, the door at the corner. */}
                {tabSaving ? (
                  <span
                    aria-hidden="true"
                    className="col-start-1 row-start-1 grid transition-opacity duration-150 ease-pro group-hover:opacity-0 group-focus-visible/close:opacity-0 [@media(pointer:coarse)]:-translate-y-2 [@media(pointer:coarse)]:translate-x-2 [@media(pointer:coarse)]:opacity-100"
                    data-tab-saving="true"
                  >
                    <BusyMark size={12} onFill />
                  </span>
                ) : tabDirty ? (
                  <DoorMark
                    className="col-start-1 row-start-1 transition-opacity duration-150 ease-pro group-hover:opacity-0 group-focus-visible/close:opacity-0 [@media(pointer:coarse)]:-translate-y-2 [@media(pointer:coarse)]:translate-x-2 [@media(pointer:coarse)]:opacity-100"
                    data-tab-unsaved-dot="true"
                  />
                ) : null}
                <X aria-hidden="true" className={`col-start-1 row-start-1 h-3 w-3 transition-opacity duration-150 ease-pro group-hover:opacity-100 group-focus-visible/close:opacity-100 [@media(pointer:coarse)]:opacity-100 ${tabSaving || tabDirty || !chosen ? 'opacity-0' : 'opacity-70'}`} />
              </button>
              </Tooltip>
            </div>
          );
            })}
          </div>
        </div>
        {overflow.present && !overflow.atStart ? (
          <Tooltip content={DOCUMENT_TAB_STRIP_COPY.previous} side="bottom">
          <button
            aria-label={DOCUMENT_TAB_STRIP_COPY.previous}
            className="focus-ring absolute inset-y-0 left-0 z-10 my-1 grid w-6 place-items-center rounded-inner text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary"
            onClick={() => moveDocumentTabs('previous')}
            type="button"
          >
            <ChevronLeft aria-hidden="true" className="h-3.5 w-3.5" />
          </button>
          </Tooltip>
        ) : null}
        {overflow.present && !overflow.atEnd ? (
          <Tooltip content={DOCUMENT_TAB_STRIP_COPY.next} side="bottom">
          <button
            aria-label={DOCUMENT_TAB_STRIP_COPY.next}
            className="focus-ring absolute inset-y-0 right-0 z-10 my-1 grid w-6 place-items-center rounded-inner text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary"
            onClick={() => moveDocumentTabs('next')}
            type="button"
          >
            <ChevronRight aria-hidden="true" className="h-3.5 w-3.5" />
          </button>
          </Tooltip>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center px-0.5">
        {/* A disabled native button takes no focus and opens no tooltip, so an unavailable
            New button is aria-disabled on the same focusable button (as the view bar's 100%). */}
        <Tooltip content={actions?.canAddDocumentTab === false ? documentTabLimitMessage() : DOCUMENT_TAB_STRIP_COPY.newTab} shortcut={newTabUnavailable ? undefined : SHORTCUTS.newDocument} side="bottom">
          <button
            aria-disabled={newTabUnavailable || undefined}
            aria-label={DOCUMENT_TAB_STRIP_COPY.newTabLabel}
            className={`btn btn-ghost focus-ring mo-press grid h-6 w-6 shrink-0 place-items-center rounded transition-colors duration-150 ease-pro ${newTabUnavailable ? 'cursor-default text-[var(--button-disabled-text)]' : 'text-secondary hover:bg-button-fill hover:text-primary'}`}
            onClick={() => {
              if (newTabUnavailable) return;
              recovery.dismiss();
              void actions?.createNewDocument({ width: 1600, height: 1000, dpi: 72, fill: 'transparent' });
            }}
            type="button"
          >
            <Plus aria-hidden="true" className="h-4 w-4" />
          </button>
        </Tooltip>
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-0.5 px-1">
        {sizeNews.UpdateButton ? <sizeNews.UpdateButton activeTabId={activeTabId} /> : null}
        <Tooltip content={OPEN_DOCUMENTS_COPY.open} side="bottom">
          <button aria-label={OPEN_DOCUMENTS_COPY.open} className={BUTTON_ICON}
            onClick={(event) => { rememberDialogOpener(event.currentTarget); recovery.dismiss(); openDocuments.showOpenDocuments(); }} type="button">
            <Files aria-hidden="true" className="h-4 w-4" />
          </button>
        </Tooltip>
        <span className="sr-only" data-document-tabs-memory>
          {memoryStatus}
        </span>
        <span aria-atomic="true" aria-live="polite" className="sr-only" role="status">
          {status}
        </span>
      </div>
      {openDocuments.visit ? (
        <OpenDocumentsLoadBoundary key={openDocuments.visit.id} visit={openDocuments.visit} onFailure={openDocuments.failOpenDocumentsLoad}>
          <Suspense fallback={null}>
            <OpenDocumentsHost onLoadClose={() => openDocuments.closeOpenDocuments(openDocuments.visit!)}
              visit={openDocuments.visit} onClose={openDocuments.closeOpenDocuments} />
          </Suspense>
        </OpenDocumentsLoadBoundary>
      ) : null}
      {tabMenu ? (
        <Suspense fallback={null}>
          <DocumentTabMenu canAdd={actions?.canAddDocumentTab ?? false} key={`${tabMenu.tabId}:${tabMenu.x.toString()}`}
            onClose={(ids, onlySaved) => closeTabs(ids, tabRefs.current.get(tabMenu.tabId) ?? null, onlySaved)}
            onDismiss={dismissTabMenu}
            onDuplicate={actions?.duplicateDocumentTab && (() => {
              void runStripOperation(() => actions.duplicateDocumentTab!(tabMenu.tabId), tabRefs.current.get(tabMenu.tabId));
            })}
            onShowProject={(projectId) => {
              const photoId = projectOf(tabDocumentId(tabMenu.tabId))?.photo?.id;
              const target = { section: 'projects' as const, projectId, onApplied: () => { if (photoId) showPhotoInProject(photoId); } };
              if (actions?.leaveEditorForProjectHub) void actions.leaveEditorForProjectHub(target);
              else openProjectHub(target);
            }}
            project={projectOf(tabDocumentId(tabMenu.tabId))?.project}
            tabs={labeledDocumentTabs(tabs)} unsaved={tabUnsaved} visit={tabMenu} />
        </Suspense>
      ) : null}
      {openDocuments.loadFailed ? <OpenDocumentsLoadFailureNotice onDismiss={openDocuments.dismissOpenDocumentsLoadFailure} /> : null}
      <DocumentTabRecovery view={recovery.view}
        onRetry={(view, origin) => {
          if (!actions || transitionBusy) return;
          void runStripOperation(() => recovery.run(view.action, view.targetId,
            (observer) => view.action === 'close' ? actions.closeDocumentTab(view.targetId, observer)
              : actions.switchDocumentTab(view.targetId, observer), view.attempt), origin);
        }}
        onDismiss={(view) => {
          if (recovery.dismiss(view.attempt)) tabRefs.current.get(activeTabIdRef.current)?.focus();
        }} />
      {recordingDocumentId && !recordingTab ? (
        <div className="flex shrink-0 items-center px-1">
          <DocumentRecordingPill onShow={() => useEditorStore.getState().focusPanel('history')} />
        </div>
      ) : null}
    </nav>
  );
}

/**
 * While a recording runs, a small pill and its Stop stay in reach whichever panels are open.
 * They sit on the recording document's tab; the pill names it and brings that tab and History forward.
 */
function DocumentRecordingPill({ disabled, onShow, tabTitle }: { disabled?: boolean; onShow: (origin: HTMLElement) => void; tabTitle?: string }) {
  const isStopping = useHistoryRecordingStore((state) => state.stopAsked);
  const action = tabTitle ? `Recording in ${tabTitle}: show it and History to stop or cancel` : DOCUMENT_TAB_STRIP_COPY.recordingAction;
  return (
    <>
    <button
      aria-label={action}
      className="btn btn-ghost focus-ring mo-press mr-0.5 inline-flex h-5 shrink-0 items-center gap-1 rounded px-1.5 text-[11px] font-medium text-current hover:bg-[color-mix(in_srgb,currentColor_12%,transparent)]"
      data-tab-no-drag="true"
      data-recording-pill={tabTitle ? 'tab' : 'strip'}
      disabled={disabled}
      onClick={(event) => onShow(event.currentTarget)}
      tabIndex={0}
      title={action}
      type="button"
    >
      <span aria-hidden="true" className="h-2 w-2 rounded-full bg-danger-action" />
      {DOCUMENT_TAB_STRIP_COPY.recording}
    </button>
    <button
      aria-label={DOCUMENT_TAB_STRIP_COPY.stopRecording}
      className="btn btn-ghost focus-ring mo-press mr-1 inline-flex h-5 shrink-0 items-center rounded bg-[color-mix(in_srgb,currentColor_16%,transparent)] px-1.5 text-[11px] font-medium text-current hover:bg-[color-mix(in_srgb,currentColor_28%,transparent)]"
      data-recording-stop=""
      data-tab-no-drag="true"
      disabled={isStopping}
      onClick={askHistoryRecordingToStop}
      title={DOCUMENT_TAB_STRIP_COPY.stopRecordingHint}
      type="button"
    >
      {DOCUMENT_TAB_STRIP_COPY.stop}
    </button>
    </>
  );
}
