import { useLayoutEffect, useRef, useState } from 'react';
import type { Document } from '@/model/Document';
import type { LibraryProject } from '@/lib/library/types';
import type { DocumentTabTransitionOutcome, DocumentTabTransitionOwner } from '@/lib/document/documentTabTransitionOutcome';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { useProjectCollectionSaveStore } from './projectCollectionSaveState';
import { PROJECT_OPEN_SESSION_COPY as COPY } from './projectOpenSessionCopy';
import { projectOpenSessionIndex, projectOpenSessionTargetMatches, type ProjectOpenSessionTarget } from './projectOpenSessionModel';

interface Reservation { current: () => boolean; finish: () => void; }
interface Ports {
  project: LibraryProject;
  liveDocument: Document | null;
  actions: CanvasActions | null;
  blocked: boolean;
  reserve: () => Reservation | null;
  isCurrentView: () => boolean;
}
type RuntimePorts = Omit<Ports, 'project' | 'liveDocument'> & { projectId: string };
export interface ProjectOpenSessionStatusValue {
  readonly projectId: string;
  readonly refId: string;
  readonly title: string;
  readonly pending: boolean;
  readonly reason?: string;
}
interface View {
  chooser: { refId: string; targets: readonly ProjectOpenSessionTarget[]; visit: object } | null;
  status: ProjectOpenSessionStatusValue | null;
}
interface Owner {
  readonly visit: object;
  active: boolean;
  chooser: boolean;
  pending: boolean;
  dispatching: boolean;
  view: () => boolean;
  opener: WeakRef<HTMLButtonElement>;
  gesture: WeakRef<HTMLElement>;
  sourceTabId: string | null;
  sourceDocument: WeakRef<Document> | null;
  sourceEpoch: number;
  publication: DocumentTabTransitionOwner | null;
  after: DocumentTabTransitionOwner | null;
  settled: DocumentTabTransitionOutcome | null;
  restoreFocus: boolean;
  dispose: () => void;
}

function shown(projectId: string): boolean {
  const library = useLibraryStore.getState();
  return useEditorStore.getState().hubOpen && library.hubSection === 'projects'
    && library.hubProjectId === projectId && library.cullRequest === null
    && library.projectAutomationProjectId === null;
}

function targetMatches(target: ProjectOpenSessionTarget): boolean {
  return projectOpenSessionTargetMatches(target, useLibraryStore.getState().projects,
    useDocumentTabsStore.getState(), useEditorStore.getState().document);
}

function blockedByNativeWork(): boolean {
  const tabs = useDocumentTabsStore.getState();
  const editor = useEditorStore.getState();
  return tabs.busy || tabs.transitioning || tabs.automationLease !== null || tabs.automationIsolation !== null
    || editor.studioPublicationTransitionQuarantine !== null || editor.automationIsolationQuarantine !== null;
}

/** Owns presentation only; native switching and the selection reservation own admitted work. */
export function useProjectOpenSessionWorkflow(bindings: Ports) {
  const { actions, blocked, reserve, isCurrentView } = bindings;
  const projectId = bindings.project.id;
  const runtime: RuntimePorts = { projectId, actions, blocked, reserve, isCurrentView };
  const ports = useRef(runtime);
  const mounted = useRef(false);
  const owner = useRef<Owner | null>(null);
  const [view, setView] = useState<View>({ chooser: null, status: null });
  const tabs = useDocumentTabsStore(state => state.tabs);
  const activeTabId = useDocumentTabsStore(state => state.activeTabId);
  const savedDocumentByTabId = useDocumentTabsStore(state => state.savedDocumentByTabId);
  const dirty = useEditorStore(state => state.dirty);
  useProjectCollectionSaveStore(state => state.epoch);
  // Link producers settle through Library or local UI publication. Recompute on
  // each render so a link recorded after tab publication is not memoized away.
  const sessions = projectOpenSessionIndex(bindings.project, { tabs, activeTabId, savedDocumentByTabId }, bindings.liveDocument, dirty);

  const retire = (attempt: Owner) => {
    attempt.active = false;
    attempt.restoreFocus = false;
    attempt.dispose();
    if (owner.current === attempt) {
      owner.current = null;
      if (mounted.current) setView({ chooser: null, status: null });
    }
  };

  useLayoutEffect(() => {
    mounted.current = true;
    setView({ chooser: null, status: null });
    return () => {
      mounted.current = false;
      if (owner.current) retire(owner.current);
    };
    // The project visit is the lifecycle owner; retire reads only refs and its argument.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- changing render ports must not reset an owned attempt
  }, [projectId]);

  useLayoutEffect(() => {
    ports.current = runtime;
    const attempt = owner.current;
    if (!attempt || !attempt.restoreFocus || attempt.pending || !view.status || !attempt.view()) return;
    attempt.restoreFocus = false;
    const opener = attempt.opener.deref();
    if (opener?.isConnected && !opener.disabled
      && (document.activeElement === document.body || document.activeElement === attempt.gesture.deref()
        || document.activeElement === opener)) opener.focus({ preventScroll: true });
  });

  const current = (attempt: Owner) => mounted.current && owner.current === attempt
    && attempt.active && attempt.view() && shown(ports.current.projectId);

  const captureOwner = (opener: HTMLButtonElement, gesture: HTMLElement): Owner => {
    const editor = useEditorStore.getState();
    return {
      visit: {}, active: true, chooser: false, pending: false, dispatching: false, view: ports.current.isCurrentView,
      opener: new WeakRef(opener), gesture: new WeakRef(gesture),
      sourceTabId: useDocumentTabsStore.getState().activeTabId,
      sourceDocument: editor.document ? new WeakRef(editor.document) : null,
      sourceEpoch: editor.documentReplacementEpoch, publication: null, after: null, settled: null,
      restoreFocus: false, dispose: () => {},
    };
  };

  const watch = (attempt: Owner, projectId: string) => {
    const departure = () => { if (!shown(projectId) || !current(attempt)) retire(attempt); };
    const stopLibrary = useLibraryStore.subscribe((next, previous) => {
      if (next.hubSearchHitRefId !== previous.hubSearchHitRefId) retire(attempt);
      else departure();
    });
    const reconcileNative = () => {
      departure();
      if (!current(attempt) || attempt.dispatching) return;
      const editor = useEditorStore.getState();
      const tabs = useDocumentTabsStore.getState();
      const destination = attempt.after;
      const tabId = destination?.tabId ?? attempt.sourceTabId;
      const document = destination ? destination.document : attempt.sourceDocument;
      const epoch = destination?.epoch ?? attempt.sourceEpoch;
      if (tabs.activeTabId !== tabId || editor.document !== (document?.deref() ?? null)
        || editor.documentReplacementEpoch !== epoch
        || tabs.automationLease !== null || tabs.automationIsolation !== null) retire(attempt);
    };
    const stopEditor = useEditorStore.subscribe(reconcileNative);
    const stopTabs = useDocumentTabsStore.subscribe(reconcileNative);
    const focus = (event: FocusEvent) => {
      if (!attempt.pending || event.target === document.body || event.target === attempt.opener.deref()
        || event.target === attempt.gesture.deref()) return;
      retire(attempt);
    };
    const pointer = () => { if (attempt.pending) retire(attempt); };
    const visibility = () => { if (document.visibilityState !== 'visible') retire(attempt); };
    const pagehide = () => retire(attempt);
    document.addEventListener('focusin', focus, true);
    document.addEventListener('pointerdown', pointer, true);
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', pagehide);
    attempt.dispose = () => {
      stopLibrary(); stopEditor(); stopTabs();
      document.removeEventListener('focusin', focus, true);
      document.removeEventListener('pointerdown', pointer, true);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', pagehide);
    };
  };

  const refuse = (target: ProjectOpenSessionTarget, reason: string) => {
    setView({ chooser: null, status: { projectId: target.projectId, refId: target.refId, title: target.title, pending: false, reason } });
  };

  const settle = async (target: ProjectOpenSessionTarget, attempt: Owner, reservation: Reservation,
    switchDocumentTab: CanvasActions['switchDocumentTab'], isCurrentView: () => boolean) => {
    attempt.pending = true;
    setView({ chooser: null, status: { projectId: target.projectId, refId: target.refId, title: target.title, pending: true } });
    let rejected = false;
    try {
      if (!current(attempt) || !reservation.current() || !targetMatches(target) || blockedByNativeWork()) {
        refuse(target, COPY.unavailable);
        return;
      }
      attempt.dispatching = true;
      // Native switching can publish the tab and document in separate updates after paging awaits.
      await switchDocumentTab(target.tabId, observation => {
        if (!current(attempt)) return;
        if (observation.phase === 'publication') {
          if (observation.owner.tabId === target.tabId && observation.owner.document?.deref() === target.document.deref()
            && observation.owner.epoch === attempt.sourceEpoch + 1) attempt.publication = observation.owner;
          else retire(attempt);
        } else if (observation.phase === 'settled') {
          attempt.settled = { ...observation.outcome, reason: observation.outcome.reason?.slice(0, 2048) };
          const editor = useEditorStore.getState();
          const tabId = useDocumentTabsStore.getState().activeTabId;
          if (tabId !== null) attempt.after = {
            tabId, document: editor.document ? new WeakRef(editor.document) : null,
            epoch: editor.documentReplacementEpoch,
          };
          attempt.dispatching = false;
        }
      });
    } catch {
      rejected = true;
    } finally {
      attempt.dispatching = false;
      attempt.pending = false;
      reservation.finish();
    }
    if (!current(attempt)) return;
    const editor = useEditorStore.getState();
    const tabState = useDocumentTabsStore.getState();
    const outcome = attempt.settled;
    const expected = target.document.deref();
    const sameCurrent = target.tabId === attempt.sourceTabId && editor.documentReplacementEpoch === attempt.sourceEpoch
      && expected === attempt.sourceDocument?.deref();
    const witnessed = outcome?.owner && attempt.publication
      && outcome.owner.tabId === target.tabId && outcome.owner.document?.deref() === expected
      && outcome.owner.epoch === attempt.publication.epoch && editor.documentReplacementEpoch === outcome.owner.epoch;
    const confirmed = !rejected && outcome?.disposition === 'completed' && !!expected && targetMatches(target)
      && tabState.activeTabId === target.tabId && editor.document === expected && (sameCurrent || witnessed);
    if (confirmed && expected && !blockedByNativeWork()) {
      const focusOwner = document.activeElement;
      const opener = attempt.opener.deref();
      const gesture = attempt.gesture.deref();
      const focus = focusOwner === document.body || focusOwner === opener || focusOwner === gesture;
      attempt.active = false;
      attempt.dispose();
      owner.current = null;
      setView({ chooser: null, status: null });
      try { editor.setHubOpen(false); } catch { /* Native activation remains published. */ }
      if (useEditorStore.getState().hubOpen) {
        if (mounted.current && owner.current === null && isCurrentView()) {
          attempt.active = true;
          attempt.sourceTabId = target.tabId;
          attempt.sourceDocument = new WeakRef(expected);
          attempt.sourceEpoch = useEditorStore.getState().documentReplacementEpoch;
          attempt.restoreFocus = true;
          owner.current = attempt;
          watch(attempt, target.projectId);
          refuse(target, COPY.closeRefused);
        }
      } else if (focus && useDocumentTabsStore.getState().activeTabId === target.tabId
        && useEditorStore.getState().document === expected
        && (document.activeElement === focusOwner || document.activeElement === document.body)) {
        document.getElementById('canvas-workspace')?.focus({ preventScroll: true });
      }
      return;
    }
    // A settled state owns refusal presentation even when native rollback or
    // cleanup advances the epoch. It never substitutes for activation evidence.
    const after = attempt.after;
    const presentationHolds = after
      ? tabState.activeTabId === after.tabId && editor.document === (after.document?.deref() ?? null)
        && editor.documentReplacementEpoch === after.epoch
      : tabState.activeTabId === attempt.sourceTabId && editor.document === (attempt.sourceDocument?.deref() ?? null)
        && editor.documentReplacementEpoch === attempt.sourceEpoch;
    if (!presentationHolds) { retire(attempt); return; }
    attempt.sourceTabId = tabState.activeTabId;
    attempt.sourceDocument = editor.document ? new WeakRef(editor.document) : null;
    attempt.sourceEpoch = editor.documentReplacementEpoch;
    attempt.publication = null;
    attempt.restoreFocus = true;
    refuse(target, outcome?.disposition === 'completed-with-cleanup' ? COPY.cleanup
      : outcome?.disposition === 'refused' ? outcome.reason?.slice(0, 2048) || COPY.refused : COPY.uncertain);
  };

  const activate = (target: ProjectOpenSessionTarget, opener: HTMLButtonElement, gesture: HTMLElement) => {
    const port = ports.current;
    if (!mounted.current || !port.isCurrentView() || !shown(target.projectId) || owner.current?.pending) return;
    if (owner.current) retire(owner.current);
    const attempt = captureOwner(opener, gesture);
    owner.current = attempt;
    watch(attempt, target.projectId);
    attempt.restoreFocus = true;
    if (port.blocked || !port.actions || blockedByNativeWork()) { refuse(target, COPY.busy); return; }
    if (!targetMatches(target)) { refuse(target, COPY.unavailable); return; }
    const reservation = port.reserve();
    if (!reservation) { refuse(target, COPY.busy); return; }
    void settle(target, attempt, reservation, port.actions.switchDocumentTab, port.isCurrentView);
  };

  return {
    sessions,
    chooser: view.chooser,
    status: view.status?.projectId === projectId ? view.status : null,
    begin: (targets: readonly ProjectOpenSessionTarget[], opener: HTMLButtonElement) => {
      const port = ports.current;
      if (!mounted.current || port.blocked || !port.actions || !port.isCurrentView() || owner.current?.pending || targets.length === 0) return;
      if (targets.length === 1) { activate(targets[0], opener, opener); return; }
      if (owner.current) retire(owner.current);
      const attempt = captureOwner(opener, opener);
      attempt.chooser = true;
      owner.current = attempt;
      watch(attempt, port.projectId);
      setView({ chooser: { refId: targets[0].refId, targets, visit: attempt.visit }, status: null });
    },
    choose: (target: ProjectOpenSessionTarget, gesture: HTMLElement) => {
      const attempt = owner.current;
      const opener = attempt?.opener.deref();
      if (!attempt || !current(attempt) || !opener || !view.chooser?.targets.includes(target)) return;
      activate(target, opener, gesture);
    },
    closeChooser: (visit: object | undefined) => {
      if (owner.current?.chooser && owner.current.visit === visit) setView(value => ({ ...value, chooser: null }));
    },
    restoreChooserFocus: (visit: object | undefined) => {
      const attempt = owner.current;
      if (!attempt?.chooser || attempt.visit !== visit || !current(attempt)) return;
      const opener = attempt.opener.deref();
      const focused = document.activeElement;
      const inChooser = focused instanceof Element && focused.closest('[data-project-open-session-chooser]') !== null;
      if (opener?.isConnected && !opener.disabled && (focused === document.body || focused === opener || inChooser)) {
        opener.focus({ preventScroll: true });
      }
      retire(attempt);
    },
    dismiss: (gesture: HTMLButtonElement) => {
      const attempt = owner.current;
      if (attempt && !attempt.pending) {
        const opener = attempt.opener.deref();
        if (current(attempt) && document.activeElement === gesture && opener?.isConnected && !opener.disabled) {
          opener.focus({ preventScroll: true });
        }
        retire(attempt);
      } else if (!attempt) setView({ chooser: null, status: null });
    },
  };
}
