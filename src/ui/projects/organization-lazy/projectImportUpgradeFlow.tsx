import { readLinkedFile } from '@/lib/library/linkedSource';
import type { ProjectImportUpgradeUndoReceipt } from '@/lib/library/organization-lazy/projectImportUpgradeActions';
import { replaceProjectImportUpgrades, undoProjectImportUpgrades } from '@/lib/library/organization-lazy/projectImportUpgradeActions';
import { PROJECT_IMPORT_UPGRADE_COPY } from '@/lib/library/organization-lazy/projectImportUpgradeCopy';
import {
  findImportUpgradeMatches,
  summarizeImportUpgradeMatches,
  type FindImportUpgradeMatchesInput,
  type ImportUpgradeMatchPair,
} from '@/lib/library/organization-lazy/projectImportUpgradeMatch';
import { compareThumbnailsLookDifferent } from '@/lib/library/organization-lazy/projectImportUpgradeVisual';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';
import { projectExportOriginalSource } from '@/ui/projects/projectEditExport';
import { projectEditorSession } from '@/ui/projects/projectEditorSession';
import type { ProjectImportResult, ProjectImportUpgradeState } from '@/ui/projects/projectImportResultModel';
import type {
  ImportResultsVisit,
  ImportUpgradeController,
  ProjectImportResultReview,
  ProjectImportResults,
} from '@/ui/projects/useProjectImportResults';
import { ProgressStatus } from '@/ui/projects/ProgressStatus';

function isPhotoOpenInCurrentTab(projectId: string, refId: string): boolean {
  const tabs = useDocumentTabsStore.getState();
  return projectEditorSession(projectId, refId, tabs.tabs, tabs.activeTabId, useEditorStore.getState().document) !== null;
}

const RETRYABLE_TAB_REFUSAL_REASONS = new Set<string>([
  PROJECT_IMPORT_UPGRADE_COPY.refusal.openInEditor,
  PROJECT_IMPORT_UPGRADE_COPY.refusal.openInOtherTab,
  PROJECT_IMPORT_UPGRADE_COPY.refusal.peerTab,
  PROJECT_IMPORT_UPGRADE_COPY.refusal.editorBusy,
]);

function selectRetryablePairs(
  selectedPairs: readonly ImportUpgradeMatchPair[],
  skipped: readonly { readonly existingId: string; readonly reason: string }[],
): ImportUpgradeMatchPair[] {
  const retryableIds = new Set(
    skipped.filter(item => RETRYABLE_TAB_REFUSAL_REASONS.has(item.reason)).map(item => item.existingId),
  );
  return selectedPairs.filter(pair => retryableIds.has(pair.existingId));
}

/** The file an edited photo was made from, without asking for permission. */
async function readOwnFile(ref: LibraryDocumentRef): Promise<File | null> {
  const source = projectExportOriginalSource(ref);
  const read = source ? await readLinkedFile(source, { mustBe: ref, prompt: false }) : null;
  return read?.ok ? read.file : null;
}

export async function detectImportUpgradeState(
  input: FindImportUpgradeMatchesInput & { readonly signal: AbortSignal },
): Promise<ProjectImportUpgradeState | null> {
  const pairs = await findImportUpgradeMatches({
    documents: input.documents,
    priorDocumentIds: input.priorDocumentIds,
    written: input.written,
    attemptedSourceNames: input.attemptedSourceNames,
    evaluateVisualMismatches: input.evaluateVisualMismatches
      ?? (candidates => compareThumbnailsLookDifferent(candidates, input.documents, input.signal, readOwnFile)),
    signal: input.signal,
  });
  if (input.signal.aborted || pairs.length === 0) return null;
  const summary = summarizeImportUpgradeMatches(pairs);
  return {
    phase: 'available',
    pairs,
    noticeText: PROJECT_IMPORT_UPGRADE_COPY.matchNotice(pairs.length, summary),
    actionLabel: PROJECT_IMPORT_UPGRADE_COPY.replaceAction(pairs.length),
  };
}

export async function executeImportUpgradeSelection(input: {
  readonly projectId: string;
  readonly projectCreatedAt: number;
  readonly selectedPairs: readonly ImportUpgradeMatchPair[];
  readonly signal: AbortSignal;
  readonly onProgress: (done: number, total: number) => void;
}): Promise<ProjectImportUpgradeState> {
  const runResult = await replaceProjectImportUpgrades(
    {
      projectId: input.projectId,
      projectCreatedAt: input.projectCreatedAt,
      pairs: input.selectedPairs,
      signal: input.signal,
      onProgress: input.onProgress,
    },
    { isPhotoOpenInCurrentTab },
  );
  const replacedIds = new Set(runResult.undoReceipt?.entries.map(entry => entry.existingId) ?? []);
  const replacedPairs = input.selectedPairs.filter(pair => replacedIds.has(pair.existingId));
  const allLarger = replacedPairs.length > 0 && replacedPairs.every(pair => pair.sizeChange === 'larger');
  const retryPairs = selectRetryablePairs(input.selectedPairs, runResult.skipped);
  return {
    phase: 'replaced',
    replacedCount: runResult.replacedCount,
    allLarger,
    skipped: runResult.skipped,
    ...(retryPairs.length > 0 ? { retryPairs } : {}),
    summaryText: PROJECT_IMPORT_UPGRADE_COPY.replacedSummary(
      runResult.replacedCount,
      runResult.skipped,
      runResult.stopped,
      allLarger,
    ),
    undoReceipt: runResult.undoReceipt,
    undoing: false,
    undoError: null,
  };
}

export async function executeImportUpgradeUndo(
  receipt: ProjectImportUpgradeUndoReceipt,
  allLarger = false,
): Promise<
  | { readonly status: 'undone'; readonly state: ProjectImportUpgradeState }
  | { readonly status: 'refused'; readonly reason: string }
> {
  const outcome = await undoProjectImportUpgrades(receipt, { isPhotoOpenInCurrentTab });
  if (outcome.status === 'undone') {
    const summaryText = PROJECT_IMPORT_UPGRADE_COPY.undoneSummary(
      outcome.restoredCount,
      outcome.skippedTitles,
      allLarger,
      outcome.openTitles,
    );
    if (outcome.remainingReceipt) {
      return {
        status: 'undone',
        state: {
          phase: 'replaced',
          replacedCount: outcome.remainingReceipt.entries.length,
          allLarger,
          skipped: [],
          summaryText,
          undoReceipt: outcome.remainingReceipt,
          undoing: false,
          undoError: null,
        },
      };
    }
    return {
      status: 'undone',
      state: {
        phase: 'undone',
        summaryText,
      },
    };
  }
  return { status: 'refused', reason: outcome.reason };
}

export function createImportUpgradeController(host: {
  readonly current: () => ImportResultsVisit | null;
  readonly updateReport: (
    owner: ImportResultsVisit,
    id: number,
    map: (entry: ProjectImportResult) => ProjectImportResult,
  ) => void;
  readonly setReview: (shown: ProjectImportResultReview | null) => void;
  readonly setRetrying: (owner: ImportResultsVisit, id: number, active: boolean) => void;
  readonly syncSettledUpgrade: (
    owner: ImportResultsVisit,
    report: ProjectImportResult,
    upgrade: ProjectImportUpgradeState,
  ) => void;
  readonly hubProjectId: () => string | null;
}): ImportUpgradeController {
  const openUpgrade = (id: number, opener: HTMLButtonElement) => {
    const owner = host.current();
    const report = owner?.reports.find(entry => entry.id === id);
    if (!owner || report?.upgrade?.phase !== 'available') return;
    if (owner.review && (owner.review.id !== id || owner.review.mode === 'upgrade')) return;
    const anchor = (owner.review?.opener.deref()?.isConnected ? owner.review.opener.deref()! : null) ?? opener;
    if (!anchor.isConnected) return;
    anchor.focus({ preventScroll: true });
    const root = anchor.closest('[data-project-import-results]')?.parentElement;
    const shown: ProjectImportResultReview = {
      id,
      mode: 'upgrade',
      projectId: host.hubProjectId(),
      opener: new WeakRef(anchor),
      fallback: root ? new WeakRef(root) : null,
      phase: 'loading',
      Body: null,
    };
    owner.focus = null;
    owner.review = shown;
    host.setReview(shown);
    void import('@/ui/projects/organization-lazy/ProjectImportUpgradeDialog').then(module => {
      if (host.current() !== owner || owner.review !== shown) return;
      const button = shown.opener.deref();
      if (!button?.isConnected || button.ownerDocument.activeElement !== button
        || button.closest('[hidden], [inert], [aria-hidden="true"]')
        || button.ownerDocument.visibilityState !== 'visible' || !button.ownerDocument.hasFocus()) {
        owner.review = null;
        host.setReview(null);
        return;
      }
      const ready: ProjectImportResultReview = { ...shown, phase: 'ready', Body: module.ProjectImportUpgradeDialog };
      owner.review = ready;
      host.setReview(ready);
    }).catch(() => {
      if (host.current() !== owner || owner.review !== shown) return;
      const unavailable: ProjectImportResultReview = { ...shown, phase: 'unavailable' };
      owner.review = unavailable;
      host.setReview(unavailable);
    });
  };
  const dismissUpgrade = (id: number) => {
    const owner = host.current();
    if (!owner) return;
    owner.matchControllers.get(id)?.abort();
    owner.matchControllers.delete(id);
    if (owner.review?.id === id && owner.review.mode === 'upgrade') {
      owner.focus = owner.review.phase === 'ready' ? owner.review : null;
      owner.review = null;
      host.setReview(null);
    }
    host.updateReport(owner, id, entry => {
      const { upgrade: _removed, ...rest } = entry;
      return rest;
    });
  };
  const stopUpgrade = (id: number) => {
    const owner = host.current();
    if (!owner) return;
    const controller = owner.upgradeRunControllers.get(id);
    if (!controller) return;
    controller.abort();
    host.updateReport(owner, id, entry =>
      entry.upgrade?.phase === 'replacing' && !entry.upgrade.stopping
        ? { ...entry, upgrade: { ...entry.upgrade, stopping: true } }
        : entry);
  };
  const startUpgrade = (id: number, selectedIds: ReadonlySet<string>, shown: ProjectImportResultReview) => {
    const owner = host.current();
    const report = owner?.reports.find(entry => entry.id === id);
    if (!owner || report?.upgrade?.phase !== 'available' || owner.upgradeRunControllers.has(id)) return;
    const allPairs = report.upgrade.pairs;
    const selectedPairs = allPairs.filter(pair => selectedIds.has(pair.existingId));
    if (selectedPairs.length === 0) return;
    const controller = new AbortController();
    owner.upgradeRunControllers.set(id, controller);
    host.updateReport(owner, id, entry => ({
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
    void executeImportUpgradeSelection({
      projectId: report.projectId,
      projectCreatedAt: report.projectCreatedAt,
      selectedPairs,
      signal: controller.signal,
      onProgress: (done, total) => {
        host.updateReport(owner, id, entry =>
          entry.upgrade?.phase === 'replacing'
            ? { ...entry, upgrade: { ...entry.upgrade, done, total } }
            : entry);
      },
    }).then(replacedState => {
      host.syncSettledUpgrade(owner, report, replacedState);
      if (host.current() !== owner) return;
      host.updateReport(owner, id, entry => ({ ...entry, upgrade: replacedState }));
      if (owner.review === shown) {
        owner.focus = shown;
        owner.review = null;
        host.setReview(null);
      }
    }).catch(() => {
      if (host.current() !== owner) return;
      if (owner.review === shown) {
        owner.focus = shown;
        owner.review = null;
        host.setReview(null);
      }
    }).finally(() => {
      owner.upgradeRunControllers.delete(id);
    });
  };
  const completeUpgrade = (id: number, upgrade: ProjectImportUpgradeState, shown: ProjectImportResultReview) => {
    const owner = host.current();
    if (!owner) return;
    host.updateReport(owner, id, entry => ({ ...entry, upgrade }));
    if (owner.review === shown) {
      owner.focus = shown;
      owner.review = null;
      host.setReview(null);
    }
  };
  const retryUpgrade = (id: number) => {
    const owner = host.current();
    const report = owner?.reports.find(entry => entry.id === id);
    if (!owner || report?.upgrade?.phase !== 'replaced' || report.upgrade.undoing) return;
    const retryPairs = report.upgrade.retryPairs;
    if (!retryPairs || retryPairs.length === 0 || owner.upgradeRunControllers.has(id)) return;
    const priorReplaced = report.upgrade;
    const controller = new AbortController();
    owner.upgradeRunControllers.set(id, controller);
    host.setRetrying(owner, id, true);
    host.updateReport(owner, id, entry => entry.upgrade?.phase === 'replaced'
      ? { ...entry, upgrade: { ...entry.upgrade, undoError: null } }
      : entry);
    void replaceProjectImportUpgrades(
      {
        projectId: report.projectId,
        projectCreatedAt: report.projectCreatedAt,
        pairs: retryPairs,
        signal: controller.signal,
      },
      { isPhotoOpenInCurrentTab },
    ).then(runResult => {
      const newlyReplacedIds = new Set(runResult.undoReceipt?.entries.map(entry => entry.existingId) ?? []);
      const runSkippedIds = new Set(runResult.skipped.map(item => item.existingId));
      const attemptedIds = new Set([...newlyReplacedIds, ...runSkippedIds]);
      const preservedSkipped = priorReplaced.skipped.filter(item => !attemptedIds.has(item.existingId));
      const mergedSkipped = [...preservedSkipped, ...runResult.skipped];
      const unattemptedRetryPairs = retryPairs.filter(pair => !attemptedIds.has(pair.existingId));
      const nextRetryPairs = [...unattemptedRetryPairs, ...selectRetryablePairs(retryPairs, runResult.skipped)];
      const newlyReplacedPairs = retryPairs.filter(pair => newlyReplacedIds.has(pair.existingId));
      const newAllLarger = newlyReplacedPairs.every(pair => pair.sizeChange === 'larger');
      const totalReplaced = priorReplaced.replacedCount + runResult.replacedCount;
      const allLarger = totalReplaced > 0
        && (priorReplaced.replacedCount === 0 || Boolean(priorReplaced.allLarger))
        && (runResult.replacedCount === 0 || newAllLarger);
      const mergedReceipt: ProjectImportUpgradeUndoReceipt | null = priorReplaced.undoReceipt && runResult.undoReceipt
        ? {
            ...priorReplaced.undoReceipt,
            entries: [...priorReplaced.undoReceipt.entries, ...runResult.undoReceipt.entries],
          }
        : priorReplaced.undoReceipt ?? runResult.undoReceipt;
      const nextUpgrade: ProjectImportUpgradeState = (runResult.stopped && attemptedIds.size === 0)
        ? priorReplaced
        : {
            phase: 'replaced',
            replacedCount: totalReplaced,
            allLarger,
            skipped: mergedSkipped,
            ...(nextRetryPairs.length > 0 ? { retryPairs: nextRetryPairs } : {}),
            summaryText: PROJECT_IMPORT_UPGRADE_COPY.replacedSummary(
              totalReplaced,
              mergedSkipped,
              runResult.stopped,
              allLarger,
            ),
            undoReceipt: mergedReceipt,
            undoing: false,
            undoError: null,
          };
      // Always sync the settled outcome to the retained store so a returning Hub
      // visit sees the settled result (including Undo Replace) or remaining Try Again.
      host.syncSettledUpgrade(owner, report, nextUpgrade);
      if (host.current() !== owner) return;
      host.updateReport(owner, id, entry => ({
        ...entry,
        upgrade: nextUpgrade,
      }));
    }).catch(() => {
      // Live retrying state clears in finally; report stays unchanged for another retry.
    }).finally(() => {
      owner.upgradeRunControllers.delete(id);
      host.setRetrying(owner, id, false);
    });
  };
  const undoUpgrade = (id: number) => {
    const owner = host.current();
    const report = owner?.reports.find(entry => entry.id === id);
    if (!owner || report?.upgrade?.phase !== 'replaced' || !report.upgrade.undoReceipt || report.upgrade.undoing || owner.upgradeRunControllers.has(id)) return;
    const priorReplaced = report.upgrade;
    const receipt = priorReplaced.undoReceipt;
    if (!receipt) return;
    const allLarger = priorReplaced.allLarger ?? false;
    host.updateReport(owner, id, entry => entry.upgrade?.phase === 'replaced'
      ? { ...entry, upgrade: { ...entry.upgrade, undoing: true, undoError: null } }
      : entry);
    void executeImportUpgradeUndo(receipt, allLarger).then(outcome => {
      const nextUpgrade: ProjectImportUpgradeState = outcome.status !== 'undone'
        ? { ...priorReplaced, undoing: false, undoError: outcome.reason }
        : outcome.state.phase === 'replaced'
          ? {
              ...outcome.state,
              skipped: priorReplaced.skipped,
              ...(priorReplaced.retryPairs ? { retryPairs: priorReplaced.retryPairs } : {}),
            }
          : outcome.state;
      host.syncSettledUpgrade(owner, report, nextUpgrade);
      if (host.current() !== owner) return;
      host.updateReport(owner, id, entry => (
        entry.upgrade?.phase === 'replaced' ? { ...entry, upgrade: nextUpgrade } : entry
      ));
    }).catch(() => {
      if (host.current() !== owner) return;
      host.updateReport(owner, id, entry => entry.upgrade?.phase === 'replaced'
        ? { ...entry, upgrade: { ...entry.upgrade, undoing: false } }
        : entry);
    });
  };
  return { openUpgrade, dismissUpgrade, stopUpgrade, startUpgrade, completeUpgrade, retryUpgrade, undoUpgrade };
}

export interface ProjectImportUpgradeStripProps {
  readonly result: ProjectImportResult;
  readonly shown: ProjectImportResultReview | null;
  readonly workflow: ProjectImportResults;
}

export function ProjectImportUpgradeStrip({ result, shown, workflow }: ProjectImportUpgradeStripProps) {
  const { upgrade } = result;
  const openTabs = useDocumentTabsStore(state => state.tabs);
  const activeTabId = useDocumentTabsStore(state => state.activeTabId);
  const liveDocument = useEditorStore(state => state.document);
  if (!upgrade) return null;
  const retryPairs = upgrade.phase === 'replaced' ? (upgrade.retryPairs ?? []) : [];
  const retrying = Boolean(workflow.isRetryingUpgrade?.(result.id));
  const stillOpenInCurrentTab = retryPairs.some(
    pair => projectEditorSession(result.projectId, pair.existingId, openTabs, activeTabId, liveDocument) !== null
      || projectEditorSession(result.projectId, pair.incomingId, openTabs, activeTabId, liveDocument) !== null,
  );
  return (
    <div data-project-import-upgrade={upgrade.phase} className="flex flex-wrap items-center gap-x-2.5 gap-y-1 border-t border-border pt-1.5">
      {upgrade.phase === 'available' ? (
        <>
          <span className="min-w-0 flex-1 text-primary">{upgrade.noticeText}</span>
          <button
            aria-disabled={shown !== null}
            className={upgrade.pairs.some(pair => pair.defaultSelected)
              ? 'btn btn-solid focus-ring mo-press inline-flex h-7 items-center rounded border border-action-border bg-action px-2.5 text-[12px] font-medium text-on-action transition-colors duration-150 ease-pro hover:bg-action-hover [@media(pointer:coarse)]:min-h-11'
              : 'btn btn-quiet focus-ring mo-press inline-flex h-7 items-center rounded border border-transparent bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11'}
            data-project-import-upgrade-open
            onClick={event => workflow.openUpgrade?.(result.id, event.currentTarget)}
            type="button"
          >
            {upgrade.actionLabel}
          </button>
          <button
            className="btn btn-quiet focus-ring mo-press inline-flex h-7 items-center rounded border border-transparent bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
            data-project-import-upgrade-keep-separate
            disabled={shown?.phase === 'ready'}
            onClick={() => workflow.dismissUpgrade?.(result.id)}
            type="button"
          >
            {PROJECT_IMPORT_UPGRADE_COPY.keepSeparate}
          </button>
        </>
      ) : upgrade.phase === 'replacing' ? (
        <ProgressStatus as="span" className="min-w-0 flex-1 text-secondary" phase={upgrade.stopping ? 'stopping' : 'replacing'}
          done={upgrade.done} total={upgrade.total}
          text={upgrade.stopping
            ? PROJECT_IMPORT_UPGRADE_COPY.stoppingProgress(upgrade.done, upgrade.total)
            : PROJECT_IMPORT_UPGRADE_COPY.replacingProgress(upgrade.done, upgrade.total)} />
      ) : upgrade.phase === 'replaced' ? (
        <>
          <span className="min-w-0 flex-1 text-primary" role="status">
            {upgrade.summaryText}
            {upgrade.undoError ? ` · ${upgrade.undoError}` : ''}
          </span>
          {retryPairs.length > 0 ? (
            <button
              className="btn btn-quiet focus-ring mo-press inline-flex h-7 items-center rounded border border-transparent bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
              data-project-import-upgrade-retry
              disabled={stillOpenInCurrentTab || retrying || upgrade.undoing || shown?.phase === 'ready'}
              onClick={() => workflow.retryUpgrade?.(result.id)}
              title={stillOpenInCurrentTab ? PROJECT_IMPORT_UPGRADE_COPY.closeTabToRetryHint : undefined}
              type="button"
            >
              <SteadyLabel busy={retrying} rest={PROJECT_IMPORT_UPGRADE_COPY.tryAgainAction} working={PROJECT_IMPORT_UPGRADE_COPY.retryingAction} />
            </button>
          ) : null}
          {upgrade.undoReceipt ? (
            <>
              <span className="text-secondary">{PROJECT_IMPORT_UPGRADE_COPY.undoLifetime}</span>
              <button
                className="btn btn-quiet focus-ring mo-press inline-flex h-7 items-center rounded border border-transparent bg-button-fill px-2.5 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
                data-project-import-upgrade-undo
                disabled={upgrade.undoing || retrying || shown?.phase === 'ready'}
                onClick={() => workflow.undoUpgrade?.(result.id)}
                type="button"
              >
                <SteadyLabel busy={upgrade.undoing} rest={PROJECT_IMPORT_UPGRADE_COPY.undoAction} working={PROJECT_IMPORT_UPGRADE_COPY.undoingAction} />
              </button>
            </>
          ) : null}
        </>
      ) : (
        <span className="min-w-0 flex-1 text-secondary" role="status">{upgrade.summaryText}</span>
      )}
    </div>
  );
}
