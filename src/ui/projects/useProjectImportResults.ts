import { useLayoutEffect, useRef, useState, type ComponentType } from 'react';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { ProjectImportResultDialogProps } from '@/ui/projects/organization-lazy/ProjectImportResultDialog';
import { importResultText, projectImportResult, PROJECT_IMPORT_RESULT_LIMITS,
  type ProjectImportResult, type ProjectImportResultTicket, type ProjectImportRoute,
  type ProjectImportSettlement, type ProjectImportUpgradeState } from './projectImportResultModel';

export interface ProjectImportResultPublisher {
  capture: (projectId: string, route: ProjectImportRoute) => ProjectImportResultTicket | null;
  publish: (ticket: ProjectImportResultTicket | null, settlement: ProjectImportSettlement) => void;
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
interface Visit {
  token: object;
  active: boolean;
  serial: number;
  reports: readonly ProjectImportResult[];
  review: ProjectImportResultReview | null;
  focus: ProjectImportResultReview | null;
  matchControllers: Map<number, AbortController>;
  upgradeRunControllers: Map<number, AbortController>;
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
  undoUpgrade?: (id: number) => void;
}
function projectsVisible(): boolean {
  return useEditorStore.getState().hubOpen && useLibraryStore.getState().hubSection === 'projects';
}

/** A Hub departure invalidates tickets and loading continuations, without touching native requests. */
export function useProjectImportResults(): ProjectImportResults {
  const visit = useRef<Visit | null>(null);
  const [reports, setReports] = useState<readonly ProjectImportResult[]>([]);
  const [review, setReview] = useState<ProjectImportResultReview | null>(null);
  useLayoutEffect(() => {
    const owner: Visit = {
      token: {},
      active: projectsVisible(),
      serial: 0,
      reports: [],
      review: null,
      focus: null,
      matchControllers: new Map(),
      upgradeRunControllers: new Map(),
    };
    visit.current = owner;
    setReports([]); setReview(null);
    const abortBackground = () => {
      for (const controller of owner.matchControllers.values()) controller.abort();
      owner.matchControllers.clear();
      for (const controller of owner.upgradeRunControllers.values()) controller.abort();
      owner.upgradeRunControllers.clear();
    };
    const retire = () => {
      if (!owner.active) return;
      abortBackground();
      owner.active = false; owner.reports = []; owner.review = null; owner.focus = null;
      if (visit.current === owner) { setReports([]); setReview(null); }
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
        if (visit.current === owner) setReview(null);
      }
    });
    return () => {
      offEditor(); offLibrary(); abortBackground(); owner.active = false; owner.reports = []; owner.review = null; owner.focus = null;
      if (visit.current === owner) visit.current = null;
    };
  }, []);
  const current = () => {
    const owner = visit.current;
    return owner?.active && projectsVisible() ? owner : null;
  };
  const updateReport = (owner: Visit, id: number, map: (entry: ProjectImportResult) => ProjectImportResult) => {
    if (current() !== owner || !owner.reports.some(entry => entry.id === id)) return;
    owner.reports = owner.reports.map(entry => (entry.id === id ? map(entry) : entry));
    setReports(owner.reports);
  };
  const capture = (projectId: string, route: ProjectImportRoute): ProjectImportResultTicket | null => {
    const owner = current();
    const project = useLibraryStore.getState().projects.find(entry => entry.id === projectId);
    if (!owner || !project) return null;
    return { visit: owner.token, projectId, projectCreatedAt: project.createdAt,
      projectName: importResultText(project.name, PROJECT_IMPORT_RESULT_LIMITS.name), route,
      priorDocumentIds: new Set(project.documents.map(ref => ref.id)), consumed: false };
  };
  const publish = (ticket: ProjectImportResultTicket | null, settlement: ProjectImportSettlement) => {
    const owner = current();
    if (!ticket || ticket.consumed || !owner || ticket.visit !== owner.token) return;
    ticket.consumed = true;
    if (useLibraryStore.getState().projects.find(entry => entry.id === ticket.projectId)?.createdAt !== ticket.projectCreatedAt) return;
    try {
      const result = projectImportResult(++owner.serial, ticket, settlement);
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
        void Promise.all([
          import('@/lib/library/organization-lazy/projectImportUpgradeMatch'),
          import('@/lib/library/organization-lazy/projectImportUpgradeCopy'),
        ]).then(async ([matchMod, copyMod]) => {
          if (current() !== owner || controller.signal.aborted || !owner.reports.some(entry => entry.id === result.id)) return;
          const liveProject = useLibraryStore.getState().projects.find(entry => entry.id === ticket.projectId);
          if (!liveProject || liveProject.createdAt !== ticket.projectCreatedAt) return;
          const pairs = await matchMod.findImportUpgradeMatches({
            documents: liveProject.documents,
            priorDocumentIds: ticket.priorDocumentIds!,
            written: settlement.written,
            attemptedSourceNames: settlement.sources.map(source => source.file.name),
            signal: controller.signal,
          });
          if (current() !== owner || controller.signal.aborted || pairs.length === 0) return;
          const summary = matchMod.summarizeImportUpgradeMatches(pairs);
          const upgrade: ProjectImportUpgradeState = {
            phase: 'available',
            pairs,
            noticeText: copyMod.PROJECT_IMPORT_UPGRADE_COPY.matchNotice(pairs.length, summary),
            actionLabel: copyMod.PROJECT_IMPORT_UPGRADE_COPY.replaceAction(pairs.length),
          };
          updateReport(owner, result.id, entry => (entry.upgrade ? entry : { ...entry, upgrade }));
        }).catch(() => {}).finally(() => { owner.matchControllers.delete(result.id); });
      }
    } catch { /* Formatting cannot change the native import result or its release path. */ }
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
  const openUpgrade = (id: number, opener: HTMLButtonElement) => {
    const owner = current();
    const report = owner?.reports.find(entry => entry.id === id);
    if (!owner || report?.upgrade?.phase !== 'available') return;
    if (owner.review && (owner.review.id !== id || owner.review.mode === 'upgrade')) return;
    const anchor = (owner.review?.opener.deref()?.isConnected ? owner.review.opener.deref()! : null) ?? opener;
    if (!anchor.isConnected) return;
    anchor.focus({ preventScroll: true });
    const root = anchor.closest('[data-project-import-results]')?.parentElement;
    const shown: ProjectImportResultReview = { id, mode: 'upgrade', projectId: useLibraryStore.getState().hubProjectId,
      opener: new WeakRef(anchor), fallback: root ? new WeakRef(root) : null, phase: 'loading', Body: null };
    owner.focus = null; owner.review = shown; setReview(shown);
    void import('@/ui/projects/organization-lazy/ProjectImportUpgradeDialog').then(module => {
      if (current() !== owner || owner.review !== shown) return;
      const button = shown.opener.deref();
      if (!button?.isConnected || button.ownerDocument.activeElement !== button
        || button.closest('[hidden], [inert], [aria-hidden="true"]')
        || button.ownerDocument.visibilityState !== 'visible' || !button.ownerDocument.hasFocus()) {
        owner.review = null; setReview(null); return;
      }
      const ready: ProjectImportResultReview = { ...shown, phase: 'ready', Body: module.ProjectImportUpgradeDialog };
      owner.review = ready; setReview(ready);
    }).catch(() => {
      if (current() !== owner || owner.review !== shown) return;
      const unavailable: ProjectImportResultReview = { ...shown, phase: 'unavailable' };
      owner.review = unavailable; setReview(unavailable);
    });
  };
  const dismissUpgrade = (id: number) => {
    const owner = current();
    if (!owner) return;
    owner.matchControllers.get(id)?.abort();
    owner.matchControllers.delete(id);
    if (owner.review?.id === id && owner.review.mode === 'upgrade') {
      owner.focus = owner.review.phase === 'ready' ? owner.review : null;
      owner.review = null; setReview(null);
    }
    updateReport(owner, id, entry => {
      const { upgrade: _removed, ...rest } = entry;
      return rest;
    });
  };
  const stopUpgrade = (id: number) => {
    const owner = current();
    if (!owner) return;
    const controller = owner.upgradeRunControllers.get(id);
    if (!controller) return;
    controller.abort();
    updateReport(owner, id, entry =>
      entry.upgrade?.phase === 'replacing' && !entry.upgrade.stopping
        ? { ...entry, upgrade: { ...entry.upgrade, stopping: true } }
        : entry);
  };
  const startUpgrade = (id: number, selectedIds: ReadonlySet<string>, shown: ProjectImportResultReview) => {
    const owner = current();
    const report = owner?.reports.find(entry => entry.id === id);
    if (!owner || report?.upgrade?.phase !== 'available' || owner.upgradeRunControllers.has(id)) return;
    const allPairs = report.upgrade.pairs;
    const selectedPairs = allPairs.filter(pair => selectedIds.has(pair.existingId));
    if (selectedPairs.length === 0) return;
    const controller = new AbortController();
    owner.upgradeRunControllers.set(id, controller);
    updateReport(owner, id, entry => ({
      ...entry,
      upgrade: {
        phase: 'replacing',
        pairs: allPairs,
        selectedIds: new Set(selectedIds),
        done: 0,
        total: selectedPairs.length,
        stopping: false,
      },
    }));
    void Promise.all([
      import('@/lib/library/organization-lazy/projectImportUpgradeActions'),
      import('@/lib/library/organization-lazy/projectImportUpgradeCopy'),
      import('./projectEditorSession'),
      import('@/state/documentTabsStore'),
    ]).then(async ([actionsMod, copyMod, sessionMod, tabsMod]) => {
      const isPhotoOpenInCurrentTab = (projectId: string, refId: string): boolean => {
        const tabs = tabsMod.useDocumentTabsStore.getState();
        return sessionMod.projectEditorSession(projectId, refId, tabs.tabs, tabs.activeTabId, useEditorStore.getState().document) !== null;
      };
      const runResult = await actionsMod.replaceProjectImportUpgrades({
        projectId: report.projectId,
        projectCreatedAt: report.projectCreatedAt,
        pairs: selectedPairs,
        signal: controller.signal,
        onProgress: (done, total) => {
          updateReport(owner, id, entry =>
            entry.upgrade?.phase === 'replacing'
              ? { ...entry, upgrade: { ...entry.upgrade, done, total } }
              : entry);
        },
      }, { isPhotoOpenInCurrentTab });
      if (current() !== owner) return;
      const replacedState: ProjectImportUpgradeState = {
        phase: 'replaced',
        replacedCount: runResult.replacedCount,
        skipped: runResult.skipped,
        summaryText: copyMod.PROJECT_IMPORT_UPGRADE_COPY.replacedSummary(
          runResult.replacedCount,
          runResult.skipped,
          runResult.stopped,
        ),
        undoReceipt: runResult.undoReceipt,
        undoing: false,
        undoError: null,
      };
      updateReport(owner, id, entry => ({ ...entry, upgrade: replacedState }));
      if (owner.review === shown) {
        owner.focus = shown;
        owner.review = null;
        setReview(null);
      }
    }).catch(() => {
      if (current() !== owner) return;
      if (owner.review === shown) {
        owner.focus = shown;
        owner.review = null;
        setReview(null);
      }
    }).finally(() => {
      owner.upgradeRunControllers.delete(id);
    });
  };
  const completeUpgrade = (id: number, upgrade: ProjectImportUpgradeState, shown: ProjectImportResultReview) => {
    const owner = current();
    if (!owner) return;
    updateReport(owner, id, entry => ({ ...entry, upgrade }));
    if (owner.review === shown) {
      owner.focus = shown;
      owner.review = null; setReview(null);
    }
  };
  const undoUpgrade = (id: number) => {
    const owner = current();
    const report = owner?.reports.find(entry => entry.id === id);
    if (!owner || report?.upgrade?.phase !== 'replaced' || !report.upgrade.undoReceipt || report.upgrade.undoing) return;
    const receipt = report.upgrade.undoReceipt;
    updateReport(owner, id, entry => entry.upgrade?.phase === 'replaced'
      ? { ...entry, upgrade: { ...entry.upgrade, undoing: true, undoError: null } }
      : entry);
    void Promise.all([
      import('@/lib/library/organization-lazy/projectImportUpgradeActions'),
      import('@/lib/library/organization-lazy/projectImportUpgradeCopy'),
      import('./projectEditorSession'),
      import('@/state/documentTabsStore'),
    ]).then(async ([actionsMod, copyMod, sessionMod, tabsMod]) => {
      const isPhotoOpenInCurrentTab = (projectId: string, refId: string): boolean => {
        const tabs = tabsMod.useDocumentTabsStore.getState();
        return sessionMod.projectEditorSession(projectId, refId, tabs.tabs, tabs.activeTabId, useEditorStore.getState().document) !== null;
      };
      const outcome = await actionsMod.undoProjectImportUpgrades(receipt, { isPhotoOpenInCurrentTab });
      if (current() !== owner) return;
      updateReport(owner, id, entry => {
        if (entry.upgrade?.phase !== 'replaced') return entry;
        if (outcome.status === 'undone') {
          return {
            ...entry,
            upgrade: {
              phase: 'undone',
              summaryText: copyMod.PROJECT_IMPORT_UPGRADE_COPY.undoneSummary(
                outcome.restoredCount,
                outcome.skippedTitles,
              ),
            },
          };
        }
        return { ...entry, upgrade: { ...entry.upgrade, undoing: false, undoError: outcome.reason } };
      });
    }).catch(() => {
      if (current() !== owner) return;
      updateReport(owner, id, entry => entry.upgrade?.phase === 'replaced'
        ? { ...entry, upgrade: { ...entry.upgrade, undoing: false } }
        : entry);
    });
  };
  const close = (shown: ProjectImportResultReview) => {
    const owner = current();
    if (!owner || owner.review !== shown) return;
    if (shown.mode === 'upgrade') {
      stopUpgrade(shown.id);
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
  return { reports, review, capture, publish, open, close, dismiss, restoreFocus, openUpgrade, dismissUpgrade, startUpgrade, stopUpgrade, completeUpgrade, undoUpgrade };
}
