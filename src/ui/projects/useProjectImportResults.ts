import { useLayoutEffect, useRef, useState, type ComponentType } from 'react';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { ProjectImportResultDialogProps } from '@/ui/projects/organization-lazy/ProjectImportResultDialog';
import type { ProjectImportUpgradeStripProps } from '@/ui/projects/organization-lazy/projectImportUpgradeFlow';
import {
  PROJECT_IMPORT_RESULT_LIMITS,
  type ProjectImportResult,
  type ProjectImportResultTicket,
  type ProjectImportRoute,
  type ProjectImportSettlement,
  type ProjectImportUpgradeState,
} from './projectImportResultModel';
import { importResultText, projectImportResult } from './projectImportResult';
import { isCleanImportResult } from './projectImportResultCopy';

export interface ProjectImportResultPublisher {
  capture: (projectId: string, route: ProjectImportRoute) => ProjectImportResultTicket | null;
  publish: (ticket: ProjectImportResultTicket | null, settlement: ProjectImportSettlement) => boolean;
}
export interface ProjectImportResultReview {
  id: number;
  mode?: 'result' | 'upgrade';
  projectId: string | null;
  opener: WeakRef<HTMLButtonElement>;
  fallback: WeakRef<HTMLElement> | null;
  phase: 'loading' | 'ready' | 'unavailable';
  Body: ComponentType<ProjectImportResultDialogProps> | null;
}
export interface ImportResultsVisit {
  token: object;
  active: boolean;
  serial: number;
  reports: readonly ProjectImportResult[];
  review: ProjectImportResultReview | null;
  focus: ProjectImportResultReview | null;
  matchControllers: Map<number, AbortController>;
  upgradeRunControllers: Map<number, AbortController>;
}
export interface ImportUpgradeController {
  openUpgrade: (id: number, opener: HTMLButtonElement) => void;
  dismissUpgrade: (id: number) => void;
  startUpgrade: (id: number, selectedIds: ReadonlySet<string>, shown: ProjectImportResultReview) => void;
  stopUpgrade: (id: number) => void;
  completeUpgrade: (id: number, upgrade: ProjectImportUpgradeState, shown: ProjectImportResultReview) => void;
  retryUpgrade: (id: number) => void;
  undoUpgrade: (id: number) => void;
}
export interface ProjectImportResults extends ProjectImportResultPublisher {
  reports: readonly ProjectImportResult[];
  review: ProjectImportResultReview | null;
  open: (id: number, opener: HTMLButtonElement) => void;
  close: (shown: ProjectImportResultReview) => void;
  dismiss: (id: number) => void;
  restoreFocus: (shown: ProjectImportResultReview) => void;
  openUpgrade?: (id: number, opener: HTMLButtonElement) => void;
  dismissUpgrade?: (id: number) => void;
  startUpgrade?: (id: number, selectedIds: ReadonlySet<string>, shown: ProjectImportResultReview) => void;
  stopUpgrade?: (id: number) => void;
  completeUpgrade?: (id: number, upgrade: ProjectImportUpgradeState, shown: ProjectImportResultReview) => void;
  retryUpgrade?: (id: number) => void;
  isRetryingUpgrade?: (id: number) => boolean;
  undoUpgrade?: (id: number) => void;
  UpgradeStrip?: ComponentType<ProjectImportUpgradeStripProps> | null;
}
function projectsVisible(): boolean {
  return useEditorStore.getState().hubOpen && useLibraryStore.getState().hubSection === 'projects';
}

/**
 * True only when the Import Results banner is actually rendered for this project
 * in the current view (the Projects grid shows every project's latest report; a
 * project detail page filters to that project alone).
 */
function reportVisibleInCurrentView(projectId: string, projectCreatedAt: number): boolean {
  if (!projectsVisible()) return false;
  const { hubProjectId, projects } = useLibraryStore.getState();
  if (!hubProjectId) return true;
  const selected = projects.find(entry => entry.id === hubProjectId && entry.deletedAt === undefined) ?? null;
  if (!selected) return true;
  return selected.id === projectId && selected.createdAt === projectCreatedAt;
}

/**
 * In-memory retention for settled upgrade results that still carry an undo
 * receipt or open-tab retry pairs, so leaving the Hub (or an operation settling
 * after unmount) preserves the banner and its actions until dismissed or undone.
 */
const retainedUpgradeReports = new Map<string, ProjectImportResult>();
const retainedUpgradeListeners = new Set<
  (slotKey: string, stored: ProjectImportResult | null, sourceOwner: ImportResultsVisit | null) => void
>();

function retainedSlotKey(projectId: string, projectCreatedAt: number): string {
  return `${projectId}:${projectCreatedAt}`;
}

function hasRetainableUpgrade(upgrade: ProjectImportUpgradeState | undefined): boolean {
  if (upgrade?.phase !== 'replaced') return false;
  return (upgrade.retryPairs?.length ?? 0) > 0
    || (upgrade.undoReceipt !== null && upgrade.undoReceipt.entries.length > 0);
}

function syncRetainedUpgradeReport(
  report: ProjectImportResult,
  sourceOwner: ImportResultsVisit | null = null,
): void {
  const key = retainedSlotKey(report.projectId, report.projectCreatedAt);
  let stored: ProjectImportResult | null = null;
  if (report.upgrade?.phase === 'replaced' && hasRetainableUpgrade(report.upgrade)) {
    // Never cache live in-flight operation flags across Hub unmount/remount.
    stored = {
      ...report,
      upgrade: {
        ...report.upgrade,
        undoing: false,
        undoError: null,
      },
    };
    retainedUpgradeReports.set(key, stored);
  } else {
    retainedUpgradeReports.delete(key);
  }
  for (const listener of retainedUpgradeListeners) {
    listener(key, stored, sourceOwner);
  }
}

function liveRetainedUpgradeReports(): ProjectImportResult[] {
  if (retainedUpgradeReports.size === 0) return [];
  const projects = useLibraryStore.getState().projects;
  const restored: ProjectImportResult[] = [];
  for (const [key, report] of retainedUpgradeReports) {
    const project = projects.find(entry => (
      entry.id === report.projectId
      && entry.createdAt === report.projectCreatedAt
      && entry.deletedAt === undefined
    ));
    if (!project || report.upgrade?.phase !== 'replaced') {
      retainedUpgradeReports.delete(key);
      continue;
    }
    const docIds = new Set(project.documents.map(doc => doc.id));
    const liveRetryPairs = (report.upgrade.retryPairs ?? []).filter(
      pair => docIds.has(pair.existingId) && docIds.has(pair.incomingId),
    );
    const hasLiveRetry = liveRetryPairs.length > 0;
    const hasLiveUndo = Boolean(
      report.upgrade.undoReceipt
      && report.upgrade.undoReceipt.entries.some(entry => docIds.has(entry.existingId)),
    );
    if (!hasLiveRetry && !hasLiveUndo) {
      retainedUpgradeReports.delete(key);
      continue;
    }
    if (report.upgrade.retryPairs && liveRetryPairs.length !== report.upgrade.retryPairs.length) {
      const { retryPairs: _stale, ...upgradeBase } = report.upgrade;
      const pruned: ProjectImportResult = {
        ...report,
        upgrade: liveRetryPairs.length > 0 ? { ...upgradeBase, retryPairs: liveRetryPairs } : upgradeBase,
      };
      retainedUpgradeReports.set(key, pruned);
      restored.push(pruned);
    } else {
      restored.push(report);
    }
  }
  return restored;
}

/** A Hub departure invalidates tickets and loading continuations, without touching native requests. */
export function useProjectImportResults(): ProjectImportResults {
  const visit = useRef<ImportResultsVisit | null>(null);
  const upgradeControllerRef = useRef<ImportUpgradeController | null>(null);
  const upgradeStripRef = useRef<ComponentType<ProjectImportUpgradeStripProps> | null>(null);
  const [reports, setReports] = useState<readonly ProjectImportResult[]>([]);
  const [review, setReview] = useState<ProjectImportResultReview | null>(null);
  const [retryingIds, setRetryingIds] = useState<ReadonlySet<number>>(() => new Set());
  const [, setUpgradeReadyTick] = useState(0);
  const current = () => {
    const owner = visit.current;
    return owner?.active && projectsVisible() ? owner : null;
  };
  const setRetrying = (owner: ImportResultsVisit, id: number, active: boolean) => {
    if (visit.current !== owner || !owner.active) return;
    setRetryingIds(prev => {
      if (active === prev.has(id)) return prev;
      const next = new Set(prev);
      if (active) next.add(id);
      else next.delete(id);
      return next;
    });
  };
  const syncSettledUpgrade = (
    owner: ImportResultsVisit,
    report: ProjectImportResult,
    upgrade: ProjectImportUpgradeState,
  ) => {
    syncRetainedUpgradeReport({ ...report, upgrade }, owner);
  };
  const updateReport = (owner: ImportResultsVisit, id: number, map: (entry: ProjectImportResult) => ProjectImportResult) => {
    if (current() !== owner || !owner.reports.some(entry => entry.id === id)) return;
    owner.reports = owner.reports.map(entry => {
      if (entry.id !== id) return entry;
      const next = map(entry);
      syncRetainedUpgradeReport(next, owner);
      return next;
    });
    setReports(owner.reports);
  };
  const ensureUpgradeFlowLoaded = (owner: ImportResultsVisit) => {
    if (upgradeStripRef.current && upgradeControllerRef.current) return;
    void import('@/ui/projects/organization-lazy/projectImportUpgradeFlow').then(flowMod => {
      if (visit.current !== owner || !owner.active) return;
      upgradeStripRef.current = flowMod.ProjectImportUpgradeStrip;
      upgradeControllerRef.current ??= flowMod.createImportUpgradeController({
        current,
        updateReport,
        setReview,
        setRetrying,
        syncSettledUpgrade,
        hubProjectId: () => useLibraryStore.getState().hubProjectId,
      });
      setUpgradeReadyTick(tick => tick + 1);
    }).catch(() => {});
  };
  // The mount-only effect below must call the current loader without re-subscribing on every render.
  const ensureUpgradeFlowLoadedRef = useRef(ensureUpgradeFlowLoaded);
  useLayoutEffect(() => { ensureUpgradeFlowLoadedRef.current = ensureUpgradeFlowLoaded; });
  useLayoutEffect(() => {
    const visible = projectsVisible();
    const restored = visible ? liveRetainedUpgradeReports() : [];
    const maxRestoredId = restored.reduce((max, item) => Math.max(max, item.id), 0);
    const owner: ImportResultsVisit = {
      token: {},
      active: visible,
      serial: maxRestoredId,
      reports: restored,
      review: null,
      focus: null,
      matchControllers: new Map(),
      upgradeRunControllers: new Map(),
    };
    visit.current = owner;
    setReports(restored); setReview(null); setRetryingIds(new Set());
    if (restored.length > 0) {
      ensureUpgradeFlowLoadedRef.current(owner);
    }
    const onRetainedChange = (
      slotKey: string,
      stored: ProjectImportResult | null,
      sourceOwner: ImportResultsVisit | null,
    ) => {
      if (sourceOwner === owner || current() !== owner) return;
      const existingIndex = owner.reports.findIndex(
        entry => retainedSlotKey(entry.projectId, entry.projectCreatedAt) === slotKey,
      );
      if (!stored) {
        if (existingIndex === -1) return;
        owner.reports = owner.reports.filter((_, index) => index !== existingIndex);
        setReports(owner.reports);
        return;
      }
      if (existingIndex >= 0) {
        const existing = owner.reports[existingIndex]!;
        owner.reports = owner.reports.map((entry, index) => (
          index === existingIndex ? { ...stored, id: existing.id } : entry
        ));
      } else {
        const nextEntry = { ...stored, id: ++owner.serial };
        owner.reports = [...owner.reports, nextEntry].slice(-PROJECT_IMPORT_RESULT_LIMITS.reports);
      }
      ensureUpgradeFlowLoadedRef.current(owner);
      setReports(owner.reports);
    };
    retainedUpgradeListeners.add(onRetainedChange);
    const abortBackground = () => {
      for (const controller of owner.matchControllers.values()) controller.abort();
      owner.matchControllers.clear();
      for (const controller of owner.upgradeRunControllers.values()) controller.abort();
      owner.upgradeRunControllers.clear();
    };
    const retire = () => {
      if (!owner.active) return;
      retainedUpgradeListeners.delete(onRetainedChange);
      abortBackground();
      owner.active = false; owner.reports = []; owner.review = null; owner.focus = null;
      if (visit.current === owner) { setReports([]); setReview(null); setRetryingIds(new Set()); }
    };
    const offEditor = useEditorStore.subscribe(next => { if (!next.hubOpen) retire(); });
    const offLibrary = useLibraryStore.subscribe((next, previous) => {
      if (!owner.active) return;
      if (next.hubSection !== 'projects') { retire(); return; }
      if (next.hubProjectId !== previous.hubProjectId) {
        if (owner.review?.mode === 'upgrade') {
          owner.upgradeRunControllers.get(owner.review.id)?.abort();
        }
        owner.review = null; owner.focus = null;
        // Clean zero-issue notices expire once the person navigates away to another project or back to the project grid.
        const retained = owner.reports.filter(entry => {
          if (!isCleanImportResult(entry) || entry.projectId === next.hubProjectId) return true;
          owner.matchControllers.get(entry.id)?.abort();
          owner.matchControllers.delete(entry.id);
          return false;
        });
        if (retained.length !== owner.reports.length) {
          owner.reports = retained;
          if (visit.current === owner) setReports(owner.reports);
        }
        if (visit.current === owner) setReview(null);
      }
    });
    return () => {
      retainedUpgradeListeners.delete(onRetainedChange);
      offEditor(); offLibrary(); abortBackground(); owner.active = false; owner.reports = []; owner.review = null; owner.focus = null;
      if (visit.current === owner) visit.current = null;
    };
  }, []);
  const capture = (projectId: string, route: ProjectImportRoute): ProjectImportResultTicket | null => {
    const owner = current();
    const project = useLibraryStore.getState().projects.find(entry => entry.id === projectId);
    if (!owner || !project) return null;
    return { visit: owner.token, projectId, projectCreatedAt: project.createdAt,
      projectName: importResultText(project.name, PROJECT_IMPORT_RESULT_LIMITS.name), route,
      priorDocumentIds: new Set(project.documents.map(ref => ref.id)), consumed: false };
  };
  const publish = (ticket: ProjectImportResultTicket | null, settlement: ProjectImportSettlement): boolean => {
    const owner = current();
    if (!ticket || ticket.consumed || !owner || ticket.visit !== owner.token) return false;
    ticket.consumed = true;
    if (useLibraryStore.getState().projects.find(entry => entry.id === ticket.projectId)?.createdAt !== ticket.projectCreatedAt) return false;
    try {
      const result = projectImportResult(++owner.serial, ticket, settlement);
      retainedUpgradeReports.delete(retainedSlotKey(ticket.projectId, ticket.projectCreatedAt));
      const retainedIds = new Set([...owner.reports, result].slice(-PROJECT_IMPORT_RESULT_LIMITS.reports).map(entry => entry.id));
      for (const [id, controller] of owner.matchControllers) {
        if (!retainedIds.has(id)) { controller.abort(); owner.matchControllers.delete(id); }
      }
      for (const [id, controller] of owner.upgradeRunControllers) {
        if (!retainedIds.has(id)) { controller.abort(); owner.upgradeRunControllers.delete(id); }
      }
      owner.reports = [...owner.reports, result].slice(-PROJECT_IMPORT_RESULT_LIMITS.reports);
      if (owner.review && !owner.reports.some(entry => entry.id === owner.review?.id)) {
        const shown = owner.review;
        const active = shown.opener.deref()?.ownerDocument.activeElement;
        const id = shown.id.toString();
        const ownsFocus = active?.isConnected && (
          active.closest('[data-project-import-result]')?.getAttribute('data-project-import-result') === id
          || active.closest('[data-project-import-result-pending]')?.getAttribute('data-project-import-result-pending') === id
        );
        owner.focus = shown.phase === 'ready' || ownsFocus ? shown : null;
        owner.review = null; setReview(null);
      }
      setReports(owner.reports);
      if (settlement.kind === 'returned' && settlement.summary.added > 0 && (ticket.priorDocumentIds?.size ?? 0) > 0) {
        const controller = new AbortController();
        owner.matchControllers.set(result.id, controller);
        void import('@/ui/projects/organization-lazy/projectImportUpgradeFlow').then(async flowMod => {
          upgradeStripRef.current = flowMod.ProjectImportUpgradeStrip;
          upgradeControllerRef.current ??= flowMod.createImportUpgradeController({
            current,
            updateReport,
            setReview,
            setRetrying,
            syncSettledUpgrade,
            hubProjectId: () => useLibraryStore.getState().hubProjectId,
          });
          if (current() !== owner || controller.signal.aborted || !owner.reports.some(entry => entry.id === result.id)) return;
          const liveProject = useLibraryStore.getState().projects.find(entry => entry.id === ticket.projectId);
          if (!liveProject || liveProject.createdAt !== ticket.projectCreatedAt) return;
          const upgrade = await flowMod.detectImportUpgradeState({
            documents: liveProject.documents,
            priorDocumentIds: ticket.priorDocumentIds!,
            written: settlement.written,
            attemptedSourceNames: settlement.sources.map(source => source.file.name),
            signal: controller.signal,
          });
          if (current() !== owner || !upgrade) return;
          updateReport(owner, result.id, entry => (entry.upgrade ? entry : { ...entry, upgrade }));
        }).catch(() => {}).finally(() => { owner.matchControllers.delete(result.id); });
      }
      return reportVisibleInCurrentView(ticket.projectId, ticket.projectCreatedAt);
    } catch { /* Formatting cannot change the native import result or its release path. */ return false; }
  };
  const open = (id: number, opener: HTMLButtonElement) => {
    const owner = current();
    if (!owner || owner.review || !owner.reports.some(entry => entry.id === id) || !opener.isConnected) return;
    opener.focus({ preventScroll: true });
    const root = opener.closest('[data-project-import-results]')?.parentElement;
    const shown: ProjectImportResultReview = { id, projectId: useLibraryStore.getState().hubProjectId,
      opener: new WeakRef(opener), fallback: root ? new WeakRef(root) : null, phase: 'loading', Body: null };
    owner.focus = null; owner.review = shown; setReview(shown);
    void import('@/ui/projects/organization-lazy/ProjectImportResultDialog').then(module => {
      if (current() !== owner || owner.review !== shown) return;
      const button = shown.opener.deref();
      if (!button?.isConnected || button.ownerDocument.activeElement !== button
        || button.closest('[hidden], [inert], [aria-hidden="true"]')
        || button.ownerDocument.visibilityState !== 'visible' || !button.ownerDocument.hasFocus()) {
        owner.review = null; setReview(null); return;
      }
      const ready: ProjectImportResultReview = { ...shown, phase: 'ready', Body: module.ProjectImportResultDialog };
      owner.review = ready; setReview(ready);
    }).catch(() => {
      if (current() !== owner || owner.review !== shown) return;
      const unavailable: ProjectImportResultReview = { ...shown, phase: 'unavailable' };
      owner.review = unavailable; setReview(unavailable);
    });
  };
  const close = (shown: ProjectImportResultReview) => {
    const owner = current();
    if (!owner || owner.review !== shown) return;
    if (shown.mode === 'upgrade') {
      upgradeControllerRef.current?.stopUpgrade(shown.id);
    }
    owner.focus = shown;
    owner.review = null; setReview(null);
    if (shown.phase !== 'ready') restoreFocus(shown);
  };
  const dismiss = (id: number) => {
    const owner = current();
    if (!owner) return;
    owner.matchControllers.get(id)?.abort();
    owner.matchControllers.delete(id);
    owner.upgradeRunControllers.get(id)?.abort();
    owner.upgradeRunControllers.delete(id);
    const removed = owner.reports.find(entry => entry.id === id);
    if (removed) retainedUpgradeReports.delete(retainedSlotKey(removed.projectId, removed.projectCreatedAt));
    owner.reports = owner.reports.filter(entry => entry.id !== id);
    if (owner.review?.id === id) {
      owner.focus = owner.review.phase === 'ready' ? owner.review : null;
      owner.review = null; setReview(null);
    }
    setReports(owner.reports);
  };
  const restoreFocus = (shown: ProjectImportResultReview) => {
    const owner = current();
    if (!owner || owner.focus !== shown || owner.review
      || useLibraryStore.getState().hubProjectId !== shown.projectId) return;
    owner.focus = null;
    const opener = shown.opener.deref();
    const target = opener?.isConnected && !opener.disabled ? opener : shown.fallback?.deref();
    if (!target?.isConnected || target.closest('[hidden], [inert], [aria-hidden="true"]')
      || target.getClientRects().length === 0 || target.ownerDocument.visibilityState !== 'visible'
      || !target.ownerDocument.hasFocus()) return;
    const active = target.ownerDocument.activeElement;
    if (active?.isConnected && active !== target.ownerDocument.body && active !== target.ownerDocument.documentElement
      && !active.closest('[data-project-import-result-dialog], [data-project-import-upgrade-dialog], [data-project-import-results]')) return;
    target.focus({ preventScroll: true });
  };
  // Non-dialog eviction returns focus after removal; a surviving control keeps its focus.
  useLayoutEffect(() => {
    const owner = current();
    const shown = owner?.focus;
    if (!owner || !shown || shown.phase === 'ready') return;
    const focusDocument = shown.opener.deref()?.ownerDocument ?? shown.fallback?.deref()?.ownerDocument;
    const active = focusDocument?.activeElement;
    if (active?.isConnected && active !== focusDocument?.body && active !== focusDocument?.documentElement) {
      owner.focus = null; return;
    }
    restoreFocus(shown);
  });
  return {
    reports,
    review,
    capture,
    publish,
    open,
    close,
    dismiss,
    restoreFocus,
    openUpgrade: (id, opener) => upgradeControllerRef.current?.openUpgrade(id, opener),
    dismissUpgrade: id => upgradeControllerRef.current?.dismissUpgrade(id),
    startUpgrade: (id, selectedIds, shown) => upgradeControllerRef.current?.startUpgrade(id, selectedIds, shown),
    stopUpgrade: id => upgradeControllerRef.current?.stopUpgrade(id),
    completeUpgrade: (id, upgrade, shown) => upgradeControllerRef.current?.completeUpgrade(id, upgrade, shown),
    retryUpgrade: id => upgradeControllerRef.current?.retryUpgrade(id),
    isRetryingUpgrade: id => retryingIds.has(id),
    undoUpgrade: id => upgradeControllerRef.current?.undoUpgrade(id),
    UpgradeStrip: upgradeStripRef.current,
  };
}
