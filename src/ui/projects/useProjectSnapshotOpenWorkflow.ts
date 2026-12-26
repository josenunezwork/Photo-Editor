import { sameSnapshotOpenTabDocuments } from '@/ui/projects/snapshot-open-lazy/snapshotOpenTabIdentity';
import { MOST_PHOTOS_AT_ONCE, photosToOpenNow, projectPhotoCanOpen } from './projectSelectedOpenModel';
import { useLayoutEffect, useRef, useState } from 'react';
import { documentTabLimitMessage } from '@/lib/document/documentTabLimit';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { useCreativeStudioLayoutStore } from '@/lib/automation/studio/creativeStudioLayout';
import { useEditorStore } from '@/state/editorStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { OpenLibrarySnapshotResult } from '@/ui/canvas/CanvasActionsContext';
import { rememberDialogOpener } from '@/ui/primitives/useDialogFocusRestore';
import { PROJECT_SNAPSHOT_OPEN_COPY as COPY } from './projectSnapshotOpenCopy';
import type { SnapshotOpenRunPorts, SnapshotOpenTarget, SnapshotOpenView, SnapshotPublicationObserver } from '@/ui/projects/snapshot-open-lazy/snapshotOpenModel';

type Reservation = { current: () => boolean; finish: () => void };
interface Ports {
  reserve: () => Reservation | null;
  openTab: SnapshotOpenRunPorts['openTab'];
  open: (target: SnapshotOpenTarget) => Promise<OpenLibrarySnapshotResult>;
  linked: (target: SnapshotOpenTarget, documentId: string) => Promise<void>;
}
interface Visit {
  active: boolean;
  pending: boolean;
  stopped: boolean;
  sourcesValid: boolean;
  createdAt: number;
  view: SnapshotOpenView;
  reservation: Reservation;
  observer: SnapshotPublicationObserver | null;
  resetBaseline: () => void;
  dispose: () => void;
  run: ((rows: SnapshotOpenView['rows'], ports: SnapshotOpenRunPorts) => Promise<SnapshotOpenView['rows']>) | null;
}

function identity(ref: LibraryDocumentRef): string {
  return JSON.stringify([ref.id, ref.title, ref.addedAt, ref.width, ref.height, ref.layerCount, ref.revisionAtAdd,
    ref.source.kind, ref.source.kind === 'snapshot' ? ref.source.tileDocumentId : null,
    ref.source.kind === 'snapshot' ? ref.source.fidelity : null]);
}
function libraryShown(projectId: string, library: ReturnType<typeof useLibraryStore.getState>): boolean {
  return library.hubSection === 'projects' && library.hubProjectId === projectId
    && library.cullRequest === null && library.projectAutomationProjectId === null;
}
function shown(projectId: string): boolean {
  return useEditorStore.getState().hubOpen && !useCreativeStudioLayoutStore.getState().open
    && libraryShown(projectId, useLibraryStore.getState());
}
function sourcesCurrent(projectId: string, visit: Visit, library = useLibraryStore.getState()): boolean {
  if (!visit.sourcesValid) return false;
  const projects = library.projects.filter(project => project.id === projectId);
  if (projects.length !== 1 || projects[0].createdAt !== visit.createdAt) return false;
  return visit.view.rows.every(({ target }) => {
    const refs = projects[0].documents.filter(ref => ref.id === target.id);
    return refs.length === 1 && identity(refs[0]) === target.identity;
  });
}

/** Holds the selection reservation through admitted settlement, even after the view departs. */
export function useProjectSnapshotOpenWorkflow(projectId: string, bindings: Ports) {
  const mounted = useRef(false);
  const owner = useRef<Visit | null>(null);
  const ports = useRef(bindings);
  ports.current = bindings;
  const [view, setView] = useState<SnapshotOpenView | null>(null);

  useLayoutEffect(() => {
    mounted.current = true;
    setView(null);
    return () => {
      mounted.current = false;
      const visit = owner.current;
      if (visit) {
        visit.active = false; visit.stopped = true;
        if (!visit.pending) { visit.dispose(); visit.reservation.finish(); }
      }
      owner.current = null;
    };
  }, [projectId]);

  const current = (visit: Visit) => mounted.current && owner.current === visit && visit.active
    && visit.reservation.current() && shown(projectId);
  const publish = (visit: Visit, next: SnapshotOpenView) => {
    visit.view = next;
    if (current(visit)) setView(next);
  };
  const retire = (visit: Visit) => {
    visit.active = false; visit.stopped = true;
    if (!visit.pending) { visit.dispose(); visit.reservation.finish(); }
    if (owner.current === visit) {
      if (!visit.pending) owner.current = null;
      if (mounted.current) setView(null);
    }
  };
  /** Opens each of these photos in a tab of its own, in the order given. Asks first only when they do not all fit. */
  const begin = (ids: readonly string[], opener: HTMLButtonElement) => {
    if (!mounted.current || owner.current || !shown(projectId)) return;
    const project = useLibraryStore.getState().projects.find(candidate => candidate.id === projectId);
    if (!project) return;
    const reservation = ports.current.reserve();
    if (!reservation) return;
    const targets = ids.flatMap((id): SnapshotOpenTarget[] => {
      const ref = project.documents.find(candidate => candidate.id === id);
      return ref ? [{ id, title: ref.title, identity: identity(ref), kind: ref.source.kind === 'folder' ? 'handle' : ref.source.kind, revisionAtAdd: ref.revisionAtAdd,
        tileDocumentId: ref.source.kind === 'snapshot' ? ref.source.tileDocumentId : null }] : [];
    });
    const here = targets.filter(projectPhotoCanOpen);
    const { now, left } = photosToOpenNow(here, target => ports.current.openTab(target) !== null);
    const refusal = here.length === 0 ? COPY.notHere : now.length === 0 ? documentTabLimitMessage() : null;
    const asks = refusal === null && left > 0;
    const visit: Visit = { active: true, pending: false, stopped: false, sourcesValid: true, createdAt: project.createdAt,
      reservation, observer: null, resetBaseline: () => {}, dispose: () => {}, run: null,
      view: { count: now.length + (asks ? left : targets.length - here.length), rows: now.map(target => ({ target, status: 'not-started' })),
        phase: refusal !== null ? 'settled' : asks ? 'question' : 'running', stopped: false, Body: null,
        message: refusal ?? (!asks ? COPY.opening : now.length === MOST_PHOTOS_AT_ONCE ? COPY.most(now.length, left) : COPY.room(left)) } };
    owner.current = visit;
    const initialDocument = useEditorStore.getState().document;
    let editorDocument = initialDocument ? new WeakRef(initialDocument) : null;
    let history = new WeakRef(useEditorStore.getState().history);
    let epoch = useEditorStore.getState().documentReplacementEpoch;
    let tabs = new WeakRef(useDocumentTabsStore.getState().tabs);
    let activeTabId = useDocumentTabsStore.getState().activeTabId;
    visit.resetBaseline = () => {
      const editor = useEditorStore.getState();
      editorDocument = editor.document ? new WeakRef(editor.document) : null;
      history = new WeakRef(editor.history); epoch = editor.documentReplacementEpoch;
      tabs = new WeakRef(useDocumentTabsStore.getState().tabs);
      activeTabId = useDocumentTabsStore.getState().activeTabId;
    };
    const offLibrary = useLibraryStore.subscribe((next, previous) => {
      if (!sourcesCurrent(projectId, visit, next) || !sourcesCurrent(projectId, visit, previous) || !sourcesCurrent(projectId, visit)) {
        visit.sourcesValid = false; retire(visit);
      } else if (!libraryShown(projectId, next) || !libraryShown(projectId, previous) || !shown(projectId)) retire(visit);
    });
    const offEditor = useEditorStore.subscribe((next, previous) => {
      if (visit.observer) visit.observer.editor(next, previous);
      else if (next.document !== (editorDocument?.deref() ?? null) || previous.document !== (editorDocument?.deref() ?? null)
        || next.history !== history.deref() || previous.history !== history.deref()
        || next.documentReplacementEpoch !== epoch || previous.documentReplacementEpoch !== epoch
        || next.resourceBridge !== previous.resourceBridge) retire(visit);
      if (!next.hubOpen || !previous.hubOpen) retire(visit);
    });
    const offTabs = useDocumentTabsStore.subscribe((next, previous) => {
      if (visit.observer) visit.observer.tabs(next, previous);
      else if (!sameSnapshotOpenTabDocuments(next.tabs, tabs.deref() ?? []) || !sameSnapshotOpenTabDocuments(previous.tabs, tabs.deref() ?? []) || next.activeTabId !== activeTabId
        || previous.activeTabId !== activeTabId || next.busy || next.transitioning
        || next.automationLease !== null || next.automationIsolation !== null) retire(visit);
      else tabs = new WeakRef(next.tabs);
    });
    const offStudio = useCreativeStudioLayoutStore.subscribe((next, previous) => { if (next.open || previous.open) retire(visit); });
    const leavePage = () => retire(visit);
    window.addEventListener('pagehide', leavePage);
    visit.dispose = () => {
      offLibrary(); offEditor(); offTabs(); offStudio();
      window.removeEventListener('pagehide', leavePage);
      visit.observer = null;
    };
    rememberDialogOpener(opener);
    setView(visit.view);
    void Promise.all([
      import('@/ui/projects/snapshot-open-lazy/ProjectSnapshotOpenDialog'),
      import('@/ui/projects/snapshot-open-lazy/snapshotOpenCoordinator'),
    ]).then(([body, coordinator]) => {
      if (!current(visit)) return;
      visit.run = coordinator.runSnapshotOpenQueue;
      publish(visit, { ...visit.view, Body: body.ProjectSnapshotOpenDialog });
      if (visit.view.phase === 'running') void run(visit);
    }).catch(() => {
      if (current(visit)) publish(visit, { ...visit.view, phase: 'settled', rows: [], message: COPY.unavailable });
    });
  };
  /** The yes to the question. The photos it left out are no longer part of what is reported. */
  const start = () => {
    const visit = owner.current;
    if (!visit || !current(visit) || visit.pending || visit.view.phase !== 'question') return;
    publish(visit, { ...visit.view, phase: 'running', count: visit.view.rows.length, message: COPY.opening });
    void run(visit);
  };
  const run = async (visit: Visit) => {
    if (!visit.run || visit.pending) return;
    if (!sourcesCurrent(projectId, visit)) { retire(visit); return; }
    const openTab = ports.current.openTab;
    const open = ports.current.open;
    const linked = ports.current.linked;
    visit.pending = true;
    let allOpened = false;
    try {
      const rows = await visit.run(visit.view.rows, {
        current: () => current(visit), sourcesCurrent: () => sourcesCurrent(projectId, visit), stopped: () => visit.stopped,
        observe: observer => { visit.observer = observer; if (!observer) visit.resetBaseline(); },
        publish: rows => {
          const opening = rows.find(row => row.status === 'opening');
          publish(visit, { ...visit.view, rows: [...rows],
            message: visit.stopped ? COPY.stopping : opening ? COPY.openingDocument(opening.target.title) : visit.view.message });
        },
        openTab, open, linked,
      });
      const opened = rows.filter(row => row.status === 'opened').length;
      const { count } = visit.view;
      allOpened = !visit.stopped && opened === count;
      if (!allOpened) publish(visit, { ...visit.view, rows, phase: 'settled', message: COPY.result(opened, count, count - rows.length, visit.stopped) });
    } catch {
      publish(visit, { ...visit.view, phase: 'settled', message: COPY.unconfirmed,
        rows: visit.view.rows.map(row => row.status === 'opening' ? { ...row, status: 'unconfirmed', reason: COPY.unconfirmed } : row) });
    } finally {
      visit.observer = null;
      visit.pending = false;
      if (!visit.active) {
        visit.dispose(); visit.reservation.finish();
        if (owner.current === visit) owner.current = null;
      }
    }
    if (allOpened && current(visit)) toEditor(visit);
  };
  const stop = () => {
    const visit = owner.current;
    if (!visit || !current(visit) || !visit.pending || visit.stopped) return;
    visit.stopped = true;
    publish(visit, { ...visit.view, stopped: true, message: COPY.stopping });
  };
  const close = () => { if (owner.current) retire(owner.current); };
  const toEditor = (visit: Visit) => {
    retire(visit);
    useEditorStore.getState().setHubOpen(false);
  };
  const continueEditing = () => {
    const visit = owner.current;
    if (visit && current(visit) && !visit.pending && visit.view.phase === 'settled'
      && visit.view.rows.some(row => row.status === 'opened' || row.status === 'unconfirmed')) toEditor(visit);
  };
  return { view, begin, start, stop, close, continueEditing };
}
