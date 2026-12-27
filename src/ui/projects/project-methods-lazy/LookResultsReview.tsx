import { lazy, memo, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentPropsWithoutRef, type FocusEvent, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Check, CircleMinus } from 'lucide-react';
import { PhotoArches } from '@/ui/primitives/PhotoArches';
import { useLibraryThumbnailVisibility } from '@/ui/projects/LibraryThumbnailImage';
import { automationJobsDatabase, type AutomationJobControlAction } from '@/lib/automation/project/jobs/database';
import { keepProjectMethodResults, reconcileProjectMethodKeep, reconcileProjectMethodUndo, undoProjectMethodResult, type ProjectMethodKeepOutcome,
  type ProjectMethodKeepRefusal, type ProjectMethodKeepSelection, type ProjectMethodStaleLookReason, type ProjectMethodUndoOutcome } from '@/lib/automation/project/jobs/projectMethodKeep';
import { methodCapabilityBindingsSuperseded, requireCurrentProjectLook } from '@/lib/automation/project/jobs/projectMethodPlan';
import { answerRunEnded, answerRunOf, sameAnswerRun } from '@/lib/automation/project/decide';
import { markProjectMethodTiming, measureProjectMethodTiming } from '@/lib/automation/project/jobs/projectMethodTiming';
import { projectMethodRunRestIds } from './projectMethodRunRest';
import { ProjectMethodInspector, type ProjectMethodInspectorPrefetch } from './ProjectMethodInspector';
import { ProjectMethodStorefrontTile } from './ProjectMethodStorefrontTile';
import { projectMethodBackdropOf, projectMethodGuidesOf } from './projectMethodGuides';
import { ProjectMethodComparisonCache } from './projectMethodComparisonCache';
import { differenceLine, ProjectMethodResultMetrics, rankResults, rankResultsAgainst, referenceDifferenceLine, RESULT_DIFFERENCE_MIN_ROWS, startResultMeasureWorker, type ResultMeasureClient, type ResultPixels } from './projectMethodResultDifference';
import { ProjectMethodReviewRasters } from '@/lib/automation/project/jobs/projectMethodReviewRasters';
import { buildApprovedMarginTextSetting, deserializeBrandMarkSet } from '@/lib/automation/generalImage/methodBrandMarks';
import { isMethodCapabilityBindingEnabled, type GeneralImageMethodApprovedMarginMark } from '@/lib/automation/generalImage/methodRecipeTypes';
import { parseStoredGeneralImageMethodVersion } from '@/lib/automation/generalImage/methodProtocol';
import { parseStoredMethodSampleProof } from '@/lib/automation/generalImage/methodSampleProof';
import { LOCAL_METHOD_REVIEW_EDGE } from '@/lib/automation/generalImage/methodLocalRunner';
import { isTransparentLookBackground } from '@/lib/library/transparentLookBackground';
import { loadProjectStrict } from '@/lib/library/libraryDb';
import { subscribeLibraryChanges } from '@/lib/library/libraryNotifications';
import { projectSnapshotStorageHeadroom } from '@/lib/library/projectDocuments';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { projectMethodReviewInterruptedResumable, projectMethodReviewIsLive, projectMethodReviewItemUnfinished, projectMethodReviewPaused, projectMethodReviewStopped } from '@/ui/projects/projectMethodReviewModel';
import { isProjectPhotoConflictMessage } from '@/ui/projects/projectLinkedCopy';
import { readProjectMethodSource } from '@/lib/automation/project/jobs/projectMethodSourceReader';
import {
  isMarginTextReviewOverride,
  type ProjectMethodRekeepEditorRefusal,
  type ProjectMethodReviewOverride,
} from '@/lib/automation/project/jobs/projectMethodTypes';
import { ensureReadPermission } from '@/lib/platform/fsAccess';
import { useDecide } from '@/ui/projects/decide/useDecide';
import type { ProjectMethodReviewSection } from '@/ui/projects/projectMethodsRequest';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { generalImageConnection } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import { browserProjectMethodSubjectEvidence } from './projectMethodBrowserSubject';
import { FindLargerOriginalsDialog, type LargerOriginalFileItem } from './FindLargerOriginalsDialog';
import { prepareMethodComparison, ProjectMethodComparison, type ProjectMethodSectionComparisonView } from './ProjectMethodComparison';
import type { ProjectMethodFixKind } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import { reviewKeptCounts } from './reviewKeptCounts';
import { deriveProjectMethodRowFreshness, passingOrdinals, projectMethodResultRows, projectMethodRowsFromItems, type ProjectMethodResultRow, type SavedProjectMethod } from './projectMethodFlow';
import { beginCatalogueKeepAll, catalogueKeepAllProgress, endCatalogueKeepAll, reportCatalogueKeepAll, stopCatalogueKeepAll, subscribeCatalogueKeepAll } from '@/ui/projects/catalogue-flow/catalogueKeepAllState';
import { PROJECT_STATUS_BAND_COPY } from '@/ui/projects/catalogue-flow/projectStatusBandCopy';
import { useExportHeldUnderPointer } from '@/ui/projects/catalogue-flow/exportHeldUnderPointer';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { useHeldAfterSwap } from '@/ui/primitives/startHeldAfterStop';
import { projectMethodKeepPorts, projectMethodRekeepCardState, withBulkProjectMethodKeepPorts, type ProjectMethodKeepEstimate, type ProjectMethodRekeepRefusal } from './projectMethodKeepHost';
import { warmProjectMethodKeepWorker } from './projectMethodKeepPool';
import {
  resolveNeedCheckGroupInReview,
  saveApprovedMarginMarksToLook,
  scanMarginTextGroupMarks,
  type ReviewStillHeld,
} from './projectMethodReviewResolve';
import { noDraftLine } from './projectMethodStillHeldCopy';
import { formatMethodResultCardMarks, PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { OPEN_PROJECTS_FOR_STORAGE, STORAGE_FULL_OPERATION, storageFullMessage } from '@/lib/platform/storageFullCopy';
import { openProjectsForStorage } from '@/lib/shell/projectHub';
import { ProjectMethodProofSheetDialog } from './ProjectMethodProofSheetDialog';
import { PROJECT_METHOD_PROOF_SHEET_COPY as PROOF_SHEET_COPY } from './projectMethodProofSheetCopy';
import { DANGER_GHOST } from '@/ui/projects/projectButtonStyles';
import { BUTTON, CARD_KEEP, FOCUS_CARD, GHOST, GHOST_TOGGLE, PRIMARY } from './projectMethodsStyles';
import { isProjectMethodStorageLimitReason } from '@/lib/automation/project/jobs/projectMethodCopy';
import { useProjectMethodAutoResumeNote } from './projectMethodAutoResumeNote';
import { PROJECT_METHOD_STORAGE_RELEASE_COPY as RELEASE_COPY } from './projectMethodStorageFullCopy';
import { useProjectMethodStorageRelease } from './projectMethodStorageRelease';
import { ProjectMethodStorageReportDetails } from './ProjectMethodStorageReportDetails';
import { undoProjectMethodResults } from '@/lib/automation/project/jobs/projectMethodUndoAll';
import { focusProjectMethodResultCard, ProjectMethodNeedCheckGroups } from './ProjectMethodNeedCheckGroups';
import type { ExportReviewedSelection } from './projectMethodGroupDecisions';
import { openProjectMethodFixMenu, ProjectMethodRowFixMenu, type ProjectMethodFixes } from './ProjectMethodFixMenu';
import { ProjectMethodFixLearn } from './ProjectMethodFixLearn';
import { PROJECT_METHOD_GROUP_DECISION_COPY as GROUP_DECISION_COPY } from './projectMethodGroupDecisionCopy';
import { canShowNeedCheckProduct, groupNeedCheckRows, ledgerDeliveryOriginalIds, splitNeedCheckDecisions, type ProjectMethodNeedCheckGroup } from './projectMethodNeedCheckModel';
import { ProjectMethodRunningView, runningHoldReasons } from './ProjectMethodRunningView';
import { RUN_NOW_DONE_SLOTS } from './ProjectMethodRunningNow';
import { PROJECT_METHOD_RUNNING_COPY as RUNNING_COPY } from './projectMethodRunningCopy';
import { useLibraryStore } from '@/state/libraryStore';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';
import { ProjectMethodUndoAllDialog, type ProjectMethodUndoAllPhase } from './ProjectMethodUndoAll';
import { PROJECT_METHOD_REVIEW_COPY as REVIEW_COPY } from './projectMethodReviewCopy';
import { unusualReadyOrdinals } from './projectMethodReadyLens';
import { PROJECT_METHOD_INSPECTOR_COPY as INSPECT_COPY } from './projectMethodInspectorCopy';
import { PROJECT_METHOD_REVIEW_KEYS_COPY as KEYS_COPY } from './projectMethodReviewKeysCopy';
import { loadHoldsWithAsides, pruneHolds } from '@/ui/projects/projectMethodReviewHolds';
import { changeReviewHold } from '@/ui/projects/first-row/setAside';
import { useKeepJoin } from '@/ui/projects/keep-join/useKeepJoin';
import { PROJECT_METHOD_RUN_CONTROL_COPY as CONTROL_COPY } from './projectMethodRunControlCopy';
import { useProjectMethodRunWorkerStatus } from './projectMethodSlowPhoto';
import { useProjectMethodReviewSeen } from './projectMethodReviewSeen';
import { useProjectMethodRunControls } from './useProjectMethodRunControls';
import { useRovingResultSection } from './useRovingResultSection';
import {
  buildReviewWindowLayout,
  computeReviewWindowRange,
  REVIEW_CARD_ESTIMATED_HEIGHT,
  REVIEW_CARD_GAP,
  REVIEW_STOREFRONT_ESTIMATED_HEIGHT,
  REVIEW_STOREFRONT_GAP,
  reviewRowScrollTarget,
  reviewSectionColumns,
  storefrontColumnsClass,
  shouldWindowReviewSection,
  type ReviewWindowViewport,
} from './projectMethodReviewWindow';
import { LookResultsReviewShortcuts } from './LookResultsReviewShortcuts';
import { LookResultsReviewMoreMenu, REVIEW_SEGMENT, REVIEW_SEGMENTS, type LookResultsReviewMoreItem } from './LookResultsReviewMoreMenu';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { ObjectModelNeedLine } from '@/ui/projects/away/ObjectModelNeedLine';
import { ObjectModelRunLine } from '@/ui/projects/away/ObjectModelRunLine';
import { useObjectModelNeed } from '@/ui/projects/away/objectModelNeed';
import { resolveAndRecordChoice } from '@/ui/projects/remember/catalogueResolveGroup';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Module Constants and Props — Constants, digests, and the props contract shared by the review surface.
//   2. Result Messages and Card Shell — Result and keep summary shapes, the card shell, and keyboard stepping between cards.
//   3. ReviewJob State and Subscriptions — Store subscriptions, refs, previews, proof sheet, undo-all, and run-control state.
//   4. Look Freshness and Profile Derivation — Method version, look freshness, logo policy, and transparency derived from the job plan.
//   5. Group Resolution and Keep Refusals — Resolve-group, keep, and re-keep flows with their refusal handling.
//   6. Progress Counts and Keep Readiness — Done and remaining counts, check reads, kept ids, and keep-all readiness.
//   7. Prepared Sections and Review JSX — Roving section helpers, holds, per-state card sections, the live running view and paused or stopped banner, the past-choices suggestion strip, and the returned JSX.
// Search for "── N." to jump. Readers that parse this file as text: none.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Module Constants and Props ────────────────────────────────────────────
const ShowProductDialog = lazy(() => import('./ShowProductDialog'));
const CARD = 'grid min-w-0 grid-cols-1 content-start gap-2 rounded bg-panel-raised p-3';
const NONE_MARK_SET_DIGEST = '0'.repeat(64);
const isPrepared = ({ state }: ProjectMethodResultRow) => state === 'changed' || state === 'kept' || state === 'undone';
const comparisonKey = (row: ProjectMethodResultRow) => JSON.stringify([row.documentRefId, row.candidateDigest]);
const engineConnected = () => __AGENTIC_PROVIDERS__ && generalImageConnection.get().phase === 'connected';

interface LookResultsReviewProps {
  readonly jobId: string;
  readonly initialSection?: ProjectMethodReviewSection;
  /** Open the ready results in Storefront Grid, Most Different First. */
  readonly together?: boolean;
  readonly focusAfterRefId?: string;
  /** Need a check opens on this photo's own card (its click-the-product control when offered); `focusAfterRefId` wins. */
  readonly focusRefId?: string;
  readonly project: LibraryProject;
  /** The page's answers that settle each photo, so a photo kept and then left out is not counted as kept here either. */
  readonly fixKinds?: ReadonlyMap<string, ProjectMethodFixKind>;
  readonly actions: CanvasActions | null;
  readonly footerHost: HTMLElement | null;
  readonly onDone: () => void;
  readonly onStopRun?: () => Promise<boolean>;
  readonly onOpenInAsk?: (documentRefId: string) => void;
  readonly onOpenInEditor?: (documentRefId: string, opener: HTMLButtonElement) => void;
  readonly onChangeSettings?: () => void;
  readonly onApplyAgain?: (documentRefId: string, undoneOperationId: string) => void;
  readonly onRetryChangedPhoto?: (documentRefId: string) => void;
  readonly onRetryStaleLook?: () => void;
  readonly onApplyUpdatedLook?: () => void;
  readonly onTurnOffStep?: (capabilityId: string, stepName: string) => void;
  readonly turningOffCapabilityId?: string | null;
  readonly onExportReviewed?: ExportReviewedSelection;
  readonly onExportKept?: (photoIds: readonly string[], lookName: string, hasTransparency: boolean) => void;
  readonly onTryGroupAgain?: (photoIds: readonly string[]) => void;
  /** Opens Run for a check group with the same saved Look. */
  readonly onRetryGroupSameLook?: (photoIds: readonly string[]) => void;
  /** Opens Run for the photos a stopped run never reached. */
  readonly onRunRest?: (photoIds: readonly string[]) => void;
  readonly onSelectInProject?: (photoIds: readonly string[]) => void;
  readonly savedMethod?: SavedProjectMethod | null;
  readonly onLookSaved?: () => void;
  readonly staleLookUnavailable?: boolean;
  readonly onTeachStep?: (input: {
    readonly group: ProjectMethodNeedCheckGroup;
    readonly readyPhotoIds: readonly string[];
    readonly opener: HTMLButtonElement;
  }) => void;
}

const NO_FIX_KINDS: ReadonlyMap<string, ProjectMethodFixKind> = new Map();

export function LookResultsReview(props: LookResultsReviewProps) {
  const { project, jobId } = props;
  return <ReviewJob key={JSON.stringify([project.id, project.createdAt, jobId])} {...props} />;
}

// ── 2. Result Messages and Card Shell ────────────────────────────────────────
interface ResultMessage {
  text: string;
  storageDetail?: string;
  state: ProjectMethodResultRow['state'];
  undoneOperationId?: string;
}

interface KeepSummary {
  readonly requested: number;
  readonly kept: number;
  readonly notKept: readonly { ordinal: number; outcome: Exclude<ProjectMethodKeepOutcome, 'kept' | 'already-kept'> }[];
}

function messageForRow(messages: ReadonlyMap<number, ResultMessage>, row: ProjectMethodResultRow, includeStorageDetail = false): string | undefined {
  const message = messages.get(row.ordinal);
  return message?.state === row.state && message.undoneOperationId === row.undoneOperationId
    ? (includeStorageDetail ? message.storageDetail : message.text) : undefined;
}

// Every card and windowed section shares one ResizeObserver instead of constructing one per mounted card.
// Created on first watch and released when the last watch unmounts, so tests stubbing ResizeObserver get a fresh instance.
const reviewResizeWatches = new Map<Element, Set<(entry: ResizeObserverEntry) => void>>();
let sharedReviewResizeObserver: ResizeObserver | null = null;

function observeReviewResize(
  element: Element,
  onResize: (entry: ResizeObserverEntry) => void,
  options?: ResizeObserverOptions,
): () => void {
  if (typeof ResizeObserver === 'undefined') return () => undefined;
  sharedReviewResizeObserver ??= new ResizeObserver(entries => {
    for (const entry of entries) {
      const listeners = reviewResizeWatches.get(entry.target);
      if (!listeners) continue;
      for (const listener of [...listeners]) listener(entry);
    }
  });
  let listeners = reviewResizeWatches.get(element);
  if (!listeners) {
    listeners = new Set();
    reviewResizeWatches.set(element, listeners);
    sharedReviewResizeObserver.observe(element, options);
  }
  listeners.add(onResize);
  return () => {
    const current = reviewResizeWatches.get(element);
    if (!current) return;
    current.delete(onResize);
    if (current.size === 0) {
      reviewResizeWatches.delete(element);
      sharedReviewResizeObserver?.unobserve?.(element);
      if (reviewResizeWatches.size === 0) {
        sharedReviewResizeObserver?.disconnect();
        sharedReviewResizeObserver = null;
      }
    }
  };
}

function findReviewScrollHost(start: HTMLElement | null): HTMLElement | null {
  let scrollHost: HTMLElement | null = start;
  while (scrollHost?.parentElement && !/(auto|scroll)/u.test(getComputedStyle(scrollHost).overflowY)) {
    scrollHost = scrollHost.parentElement;
  }
  return scrollHost;
}

function isDocumentScrollHost(element: HTMLElement): boolean {
  return element === document.documentElement || element === document.body;
}

const ResultCardShell = memo(function ResultCardShell({ ordinal, title, pending = false, pinned = false, bodyReady = true, onVisible, observeSeen, onSeen, onHeightMeasured, renderBody, ...props }: ComponentPropsWithoutRef<'li'> & {
  readonly ordinal: number;
  readonly title: string;
  readonly pending?: boolean;
  readonly pinned?: boolean;
  readonly bodyReady?: boolean;
  readonly onVisible?: (ordinal: number, visible: boolean) => void;
  readonly observeSeen?: (ordinal: number, element: HTMLElement) => (() => void) | void;
  readonly onSeen?: (ordinal: number) => void;
  readonly onHeightMeasured?: (ordinal: number, height: number) => void;
  readonly renderBody: () => ReactNode;
}) {
  const { host, near } = useLibraryThumbnailVisibility<HTMLLIElement>();
  const [focused, setFocused] = useState(false);
  const slot = useRef<HTMLDivElement>(null);
  const measuredHeight = useRef<number>();
  const heightMeasuredRef = useRef(onHeightMeasured);
  heightMeasuredRef.current = onHeightMeasured;
  const visible = near || focused;
  const showBody = visible || pinned;
  // A layout effect runs before useLibraryThumbnailVisibility's effect, so the near-viewport observer stays the last one constructed; Review tests that stub one observer slot drive that one.
  useLayoutEffect(() => {
    const element = host.current;
    if (!observeSeen || !element) return;
    return observeSeen(ordinal, element);
  }, [host, observeSeen, ordinal]);
  useEffect(() => {
    if (!onVisible || !visible) return;
    onVisible(ordinal, true);
    return () => onVisible(ordinal, false);
  }, [onVisible, ordinal, visible]);
  useEffect(() => {
    const element = slot.current;
    if (!showBody || !bodyReady || !element) return;
    return observeReviewResize(element, entry => {
      const height = entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height;
      // A hidden parent may report zero. Keep the last height that reserved space in the list.
      if (Number.isFinite(height) && height > 0) {
        measuredHeight.current = height;
        const cardHeight = host.current?.getBoundingClientRect().height;
        heightMeasuredRef.current?.(ordinal, cardHeight && cardHeight > height ? cardHeight : height);
      }
    }, { box: 'border-box' });
  }, [bodyReady, host, ordinal, showBody]);
  const height = measuredHeight.current ?? (pending ? 144 : 240);
  const titleClass = 'truncate text-[12px] font-medium text-primary';
  return <li {...props} aria-label={title} ref={host} tabIndex={props.tabIndex ?? -1} title={title} onFocus={() => {
    setFocused(true);
    onSeen?.(ordinal);
  }} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
  }}>
    {pending ? <h4 className={titleClass} title={title}>{title}</h4> : null}
    {showBody ? <div className="grid min-w-0 gap-2" data-project-method-card-body="true" ref={slot} style={{ minHeight: bodyReady ? undefined : height }}>{renderBody()}</div>
      : pending ? <div data-project-method-card-placeholder="true" style={{ height }} />
        : <h4 className={titleClass} data-project-method-card-placeholder="true" style={{ height }} title={title}>{title}</h4>}
  </li>;
});

interface PreparedResultCardProps {
  readonly row: ProjectMethodResultRow;
  readonly title: string;
  readonly photo: LibraryDocumentRef | undefined;
  readonly storefront: { readonly guides: boolean; readonly mostDifferent?: boolean } | undefined;
  readonly sectionView: ProjectMethodSectionComparisonView | undefined;
  readonly previewEntry: { readonly key: string; readonly pixels: ReturnType<typeof prepareMethodComparison> | null } | undefined;
  readonly held: boolean;
  readonly pinnedRef: boolean;
  readonly difference: string | null;
  readonly refusal: ProjectMethodKeepRefusal | ProjectMethodRekeepRefusal | ProjectMethodRekeepEditorRefusal | undefined;
  readonly checking: boolean;
  readonly storedMessage: string | undefined;
  readonly quotaDetail: string | undefined;
  readonly redone: boolean;
  readonly readyUndone: boolean;
  readonly checkingUndone: boolean;
  readonly smallerSize: { readonly width: number; readonly height: number } | undefined;
  readonly tabIndex: 0 | -1;
  readonly busy: boolean;
  readonly terminal: boolean;
  readonly staleLook: boolean;
  readonly checkingLookVersion: boolean;
  readonly allowRerun: boolean;
  readonly hasActions: boolean;
  readonly hasOpenInEditor: boolean;
  readonly hasApplyAgain: boolean;
  readonly lookBackdrop: ReturnType<typeof projectMethodBackdropOf>;
  readonly lookGuides: ReturnType<typeof projectMethodGuidesOf>;
  readonly connected: boolean;
  readonly fixes: ProjectMethodFixes;
  // Primitive fix states ensure memo re-renders this card whenever its own fix ledger state changes.
  readonly fixRecorded: ReturnType<ProjectMethodFixes['recorded']>;
  readonly fixFailed: boolean;
  readonly fixRecordable: boolean;
  readonly fixUnreadable: boolean;
  readonly operationPinned: boolean;
  /** Set only while the section is windowed, so a screen reader still hears "photo 212 of 500". */
  readonly position?: { readonly posInSet: number; readonly setSize: number };
  readonly onVisible: (ordinal: number, visible: boolean) => void;
  readonly observeSeen?: (ordinal: number, element: HTMLElement) => (() => void) | void;
  readonly onSeen?: (ordinal: number) => void;
  readonly onHeightMeasured?: (ordinal: number, height: number) => void;
  readonly onInspect: (ordinal: number, opener: HTMLButtonElement) => void;
  readonly onToggleHold: (ordinal: number) => void;
  readonly onTogglePin: (row: ProjectMethodResultRow) => void;
  readonly onKeepCard: (ordinal: number, opener: HTMLButtonElement) => void;
  readonly onUndoCard: (ordinal: number, opener: HTMLButtonElement) => void;
  readonly onCheckAgain: (ordinal: number) => void;
  readonly onApplyAgainCard: (documentRefId: string, undoneOperationId: string) => void;
  readonly onOpenInEditorCard: (documentRefId: string, opener: HTMLButtonElement) => void;
  readonly onOpenInAskCard?: (documentRefId: string) => void;
  readonly onSetAsideFix: (row: ProjectMethodResultRow) => void;
}

const PreparedResultCard = memo(function PreparedResultCard({
  row,
  title,
  photo,
  storefront,
  sectionView,
  previewEntry,
  held,
  pinnedRef,
  difference,
  refusal,
  checking,
  storedMessage,
  quotaDetail,
  redone,
  readyUndone,
  checkingUndone,
  smallerSize,
  tabIndex,
  busy,
  terminal,
  staleLook,
  checkingLookVersion,
  allowRerun,
  hasActions,
  hasOpenInEditor,
  hasApplyAgain,
  lookBackdrop,
  lookGuides,
  connected,
  fixes,
  operationPinned,
  position,
  onVisible,
  observeSeen,
  onSeen,
  onHeightMeasured,
  onInspect,
  onToggleHold,
  onTogglePin,
  onKeepCard,
  onUndoCard,
  onCheckAgain,
  onApplyAgainCard,
  onOpenInEditorCard,
  onOpenInAskCard,
  onSetAsideFix,
}: PreparedResultCardProps) {
  const pinned = Boolean(storedMessage || refusal || redone || operationPinned);
  const expectedKey = comparisonKey(row);
  const bodyReady = previewEntry?.key === expectedKey;
  const renderBody = () => {
    const comparison = bodyReady ? previewEntry.pixels : undefined;
    const canApplyAgain = Boolean(allowRerun && row.undoneOperationId && hasApplyAgain && photo
      && (refusal === 'stale-source' || refusal === 'rekeep-fresh'));
    const editorConflict = isProjectPhotoConflictMessage(storedMessage ?? null);
    const message = editorConflict ? storedMessage : refusal === 'stale-source' && !canApplyAgain ? COPY.stalePhoto : refusal ? COPY.keepOutcome[refusal]
      : storedMessage !== COPY.keepOutcome['rekeep-fresh'] && storedMessage !== COPY.keepOutcome['redone-undo-first'] ? storedMessage : undefined;
    if (storefront) {
      // The grid is for spotting outliers; Keep, Fix and their messages stay on the Before/After card.
      return <>
        <ProjectMethodStorefrontTile title={title} after={comparison?.whole.after ?? null} backdrop={lookBackdrop}
          fallback={comparison === null ? COPY.previewUnavailable : COPY.loadingPreview}
          guides={storefront.guides ? lookGuides : null} held={row.state === 'changed' && held} holdDisabled={busy}
          difference={difference}
          onHold={row.state === 'changed' && terminal ? () => onToggleHold(row.ordinal) : undefined}
          onInspect={row.state === 'changed' ? opener => onInspect(row.ordinal, opener) : undefined} tabIndex={tabIndex}
          pinned={pinnedRef} onPin={row.candidateDigest ? () => onTogglePin(row) : undefined} />
        {message ? <p className="text-[11px] text-secondary">{message}</p> : null}
      </>;
    }
    const needsEditor = refusal === 'keep-storage' || refusal === 'versions-full'
      || message === COPY.keepOutcome['keep-storage'] || message === COPY.keepOutcome['versions-full']
      || refusal === 'stale-source' || refusal === 'redone-undo-first' || refusal === 'rekeep-fresh' || redone || message === COPY.undoOutcome.edited
      || message === COPY.undoOutcome['editor-check'] || message === COPY.undoOutcome['close-editor'] || editorConflict;
    const cardMarks = formatMethodResultCardMarks(row);
    const cardNotes = [...(smallerSize ? [COPY.smallerResultSize(smallerSize.width, smallerSize.height)] : []), ...cardMarks.visible].join(' · ');
    const extraCardDetails = [...cardMarks.overflow, ...cardMarks.details];
    return <>
      <ResultCardComparison inspectUnavailable={comparison === null} afterFallback={comparison === null ? COPY.previewUnavailable : COPY.loadingPreview}
        ordinal={row.ordinal} inspect={row.state === 'changed' ? onInspect : undefined} tabIndex={tabIndex}
        comparison={comparison ?? null} sectionView={sectionView} thumbnail={photo?.thumbnail} title={title} />
      {cardNotes ? <p className="text-[11px] text-secondary" data-project-method-card-notes="true">{cardNotes}</p> : null}
      {extraCardDetails.length ? <details className="text-[11px] text-secondary" data-project-method-card-details="true">
        <summary className="focus-ring w-fit cursor-pointer" tabIndex={tabIndex}>{COPY.cardDetails}</summary>
        <ul className="mt-1 grid gap-1 pl-3">
          {extraCardDetails.map(detail => <li key={detail}>{detail}</li>)}
        </ul>
      </details> : null}
      <div className="flex min-h-8 flex-wrap items-center gap-2">
        {row.state === 'changed' && terminal && hasActions && !refusal && !staleLook
          ? <button tabIndex={tabIndex} className={CARD_KEEP} disabled={busy || checking || checkingLookVersion} onClick={event => onKeepCard(row.ordinal, event.currentTarget)} type="button">{COPY.keep}</button> : null}
        {row.state === 'changed' && terminal
          ? <button tabIndex={tabIndex} aria-pressed={held} className={GHOST_TOGGLE} data-testid="drive-review-hold" disabled={busy}
            onClick={() => onToggleHold(row.ordinal)} type="button">{held ? <CircleMinus aria-hidden="true" className="h-3.5 w-3.5" /> : null}{held ? REVIEW_COPY.held : REVIEW_COPY.hold}</button> : null}
        {row.state === 'changed' && terminal ? <ProjectMethodRowFixMenu connected={connected} disabled={busy} fixes={fixes}
          onOpenInAsk={onOpenInAskCard} onOpenInEditor={hasOpenInEditor ? onOpenInEditorCard : undefined} photo={photo} row={row} tabIndex={tabIndex}
          onSetAside={onSetAsideFix} /> : null}
        {(refusal === 'keep-storage' || refusal === 'keep-check-unavailable') && hasActions
          ? <button tabIndex={tabIndex} className={BUTTON} disabled={busy} onClick={() => onCheckAgain(row.ordinal)} type="button">{COPY.checkAgain}</button> : null}
        {row.state === 'kept' ? <>
          <span className="inline-flex items-center gap-1 text-[12px] font-medium text-primary"><Check aria-hidden="true" className="h-3.5 w-3.5" />{COPY.kept}</span>
          {terminal && hasActions ? <button tabIndex={tabIndex} className={BUTTON} disabled={busy} onClick={event => onUndoCard(row.ordinal, event.currentTarget)} type="button">{COPY.undo}</button> : null}
        </> : null}
        {row.state === 'undone' ? <>
          <span className="text-[12px] text-secondary">{COPY.undone}</span>
          {!staleLook && (readyUndone || checkingUndone) ? <button tabIndex={tabIndex} className={CARD_KEEP} disabled={busy || checkingLookVersion || checkingUndone} onClick={event => onKeepCard(row.ordinal, event.currentTarget)} type="button">{COPY.keep}</button> : null}
        </> : null}
        {canApplyAgain
          ? <button tabIndex={tabIndex} className={BUTTON} disabled={busy} onClick={() => onApplyAgainCard(row.documentRefId, row.undoneOperationId!)} type="button">{COPY.applyAgain}</button> : null}
        {needsEditor ? <button className={BUTTON} tabIndex={tabIndex}
          disabled={busy || !hasOpenInEditor || !photo || photo.source.kind === 'placeholder'}
          onClick={event => onOpenInEditorCard(row.documentRefId, event.currentTarget)} type="button">{COPY.openInEditor}</button> : null}
        {quotaDetail ? <button tabIndex={tabIndex} className={BUTTON} disabled={busy} onClick={openProjectsForStorage} type="button">{OPEN_PROJECTS_FOR_STORAGE}</button> : null}
      </div>
      {redone && <p className="text-[12px] text-secondary" role="status">{COPY.redoneCanKeep}</p>}
      {message && message !== COPY.kept && message !== COPY.undone && <p className="focus-ring rounded text-[12px] text-secondary" data-project-method-card-message="true" role="status" tabIndex={-1}>
        {quotaDetail ?? message}
      </p>}
      {editorConflict ? <p className="text-[12px] text-secondary">{COPY.editorConflictNext}</p> : null}
    </>;
  };
  return <ResultCardShell className={storefront ? 'focus-ring scroll-mb-2 scroll-mt-24 min-w-0 rounded p-1' : `${CARD} ${FOCUS_CARD} focus-ring scroll-mb-2 scroll-mt-24`}
    data-project-method-result={row.documentRefId} data-project-method-result-state={row.state}
    ordinal={row.ordinal} onVisible={onVisible} observeSeen={observeSeen}
    onSeen={onSeen} onHeightMeasured={onHeightMeasured} pinned={pinned} tabIndex={tabIndex} bodyReady={bodyReady} title={title}
    data-project-method-keep-refusal={refusal ?? undefined} data-project-method-keep-checking={checking || undefined}
    aria-posinset={position?.posInSet} aria-setsize={position?.setSize}
    renderBody={renderBody} />;
});

function WindowedPreparedList({
  state,
  sectionRows,
  storefront,
  rovingActive,
  rovingTabIndex,
  onFocus,
  onKeyDown,
  reviewHeaderRef,
  registerReveal,
  renderRow,
}: {
  readonly state: ProjectMethodResultRow['state'];
  readonly sectionRows: readonly ProjectMethodResultRow[];
  readonly storefront: boolean;
  readonly rovingActive: string | null;
  readonly rovingTabIndex: (id: string) => 0 | -1;
  readonly onFocus: (event: FocusEvent<HTMLUListElement>) => void;
  readonly onKeyDown?: (event: KeyboardEvent<HTMLUListElement>, reveal: (refId: string, focus: boolean) => boolean) => void;
  readonly reviewHeaderRef: RefObject<HTMLDivElement>;
  readonly registerReveal: (state: ProjectMethodResultRow['state'], reveal: ((refId: string, focus: boolean) => boolean) | null) => void;
  readonly renderRow: (
    row: ProjectMethodResultRow,
    tabIndex: 0 | -1,
    onHeightMeasured: (ordinal: number, height: number) => void,
    position: { readonly posInSet: number; readonly setSize: number } | undefined,
  ) => ReactNode;
}) {
  const ulRef = useRef<HTMLUListElement>(null);
  const [viewport, setViewport] = useState<ReviewWindowViewport | null>(null);
  const measuredHeights = useRef(new Map<number, number>());
  const [heightRevision, setHeightRevision] = useState(0);
  const pendingFocusRef = useRef<string | null>(null);
  const focusedRefId = useRef<string | null>(null);
  const prevStorefront = useRef(storefront);
  if (prevStorefront.current !== storefront) {
    prevStorefront.current = storefront;
    measuredHeights.current.clear();
  }
  const gap = storefront ? REVIEW_STOREFRONT_GAP : REVIEW_CARD_GAP;
  const defaultRowHeight = storefront ? REVIEW_STOREFRONT_ESTIMATED_HEIGHT : REVIEW_CARD_ESTIMATED_HEIGHT;
  const windowed = shouldWindowReviewSection(sectionRows.length, viewport);
  const ordinals = useMemo(() => sectionRows.map(row => row.ordinal), [sectionRows]);
  const layout = useMemo(
    () => (windowed && viewport
      ? buildReviewWindowLayout(ordinals, viewport.columns, defaultRowHeight, gap, measuredHeights.current)
      : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- heightRevision triggers layout recompute when card heights measure.
    [windowed, viewport?.columns, ordinals, defaultRowHeight, gap, heightRevision],
  );
  const range = useMemo(
    () => (layout && viewport ? computeReviewWindowRange(layout, sectionRows.length, viewport.top, viewport.height) : null),
    [layout, viewport, sectionRows.length],
  );
  const latest = useRef({ sectionRows, storefront, viewport, layout, range });
  latest.current = { sectionRows, storefront, viewport, layout, range };

  const readViewport = useCallback((): ReviewWindowViewport | null => {
    const ul = ulRef.current;
    if (!ul) return null;
    const scrollHost = findReviewScrollHost(ul);
    if (!scrollHost) return null;
    const width = ul.clientWidth;
    const height = isDocumentScrollHost(scrollHost) ? window.innerHeight : scrollHost.clientHeight;
    if (width <= 0 || height <= 0) return null;
    const hostTop = isDocumentScrollHost(scrollHost) ? 0 : scrollHost.getBoundingClientRect().top + scrollHost.clientTop;
    const top = Math.round(hostTop - ul.getBoundingClientRect().top);
    const viewportWidth = typeof window !== 'undefined' && window.innerWidth > 0 ? window.innerWidth : width;
    const columns = reviewSectionColumns(width, latest.current.storefront, viewportWidth, latest.current.sectionRows.length);
    return { width, top, height, columns };
  }, []);

  const syncViewport = useCallback((): boolean => {
    const next = readViewport();
    if (!next) {
      if (latest.current.viewport !== null) setViewport(null);
      return false;
    }
    const { viewport: current, layout: currentLayout, range: currentRange, sectionRows: currentRows } = latest.current;
    if (current && currentLayout && currentRange && current.width === next.width && current.height === next.height && current.columns === next.columns) {
      const nextRange = computeReviewWindowRange(currentLayout, currentRows.length, next.top, next.height);
      if (nextRange.startRow === currentRange.startRow && nextRange.endRow === currentRange.endRow) return false;
    }
    setViewport(next);
    return true;
  }, [readViewport]);

  useLayoutEffect(() => {
    const ul = ulRef.current;
    if (!ul) return;
    const scrollHost = findReviewScrollHost(ul);
    if (!scrollHost) return;
    syncViewport();
    const scrollTarget: EventTarget = isDocumentScrollHost(scrollHost) ? window : scrollHost;
    const onScroll = () => { syncViewport(); };
    scrollTarget.addEventListener('scroll', onScroll, { passive: true });
    const unobserveUl = observeReviewResize(ul, () => { syncViewport(); });
    const unobserveHost = scrollHost !== ul && !isDocumentScrollHost(scrollHost)
      ? observeReviewResize(scrollHost, () => { syncViewport(); })
      : () => undefined;
    return () => {
      scrollTarget.removeEventListener('scroll', onScroll);
      unobserveUl();
      unobserveHost();
    };
  }, [syncViewport]);

  useLayoutEffect(() => {
    syncViewport();
  }, [storefront, syncViewport]);

  const revealCard = useCallback((refId: string, focus: boolean): boolean => {
    const { sectionRows: currentRows, layout: currentLayout } = latest.current;
    const index = currentRows.findIndex(row => row.documentRefId === refId);
    if (index < 0) return false;
    const ul = ulRef.current;
    const mounted = ul ? Array.from(ul.querySelectorAll<HTMLElement>(':scope > [data-project-method-result]'))
      .find(element => element.dataset.projectMethodResult === refId) : undefined;
    if (mounted) {
      pendingFocusRef.current = null;
      if (focus) focusProjectMethodResultCard(mounted);
      else mounted.scrollIntoView?.({ block: 'nearest' });
      return true;
    }
    if (!ul || !currentLayout) return false;
    const scrollHost = findReviewScrollHost(ul);
    if (!scrollHost) return false;
    const docHost = isDocumentScrollHost(scrollHost);
    const currentScrollTop = docHost ? window.scrollY : scrollHost.scrollTop;
    const hostTop = docHost ? 0 : scrollHost.getBoundingClientRect().top + scrollHost.clientTop;
    const viewportHeight = docHost ? window.innerHeight : scrollHost.clientHeight;
    const listTop = Math.round(ul.getBoundingClientRect().top - hostTop + currentScrollTop);
    const headerRect = reviewHeaderRef.current?.getBoundingClientRect();
    const insetTop = headerRect ? Math.max(0, Math.round(headerRect.bottom - hostTop)) : 0;
    const targetTop = reviewRowScrollTarget(currentLayout, index, listTop, viewportHeight, currentScrollTop, 'nearest', insetTop);
    if (focus) pendingFocusRef.current = refId;
    if (targetTop !== null) {
      if (docHost) window.scrollTo({ top: targetTop });
      else scrollHost.scrollTop = targetTop;
    }
    syncViewport();
    return true;
  }, [reviewHeaderRef, syncViewport]);

  useEffect(() => {
    registerReveal(state, revealCard);
    return () => registerReveal(state, null);
  }, [registerReveal, revealCard, state]);

  useLayoutEffect(() => {
    const targetId = pendingFocusRef.current;
    if (!targetId) return;
    const ul = ulRef.current;
    if (!ul) return;
    const target = Array.from(ul.querySelectorAll<HTMLElement>(':scope > [data-project-method-result]'))
      .find(element => element.dataset.projectMethodResult === targetId);
    if (!target) return;
    pendingFocusRef.current = null;
    focusProjectMethodResultCard(target);
  });

  const handleHeightMeasured = useCallback((ordinal: number, height: number) => {
    if (!Number.isFinite(height) || height <= 0) return;
    const previous = measuredHeights.current.get(ordinal);
    if (previous !== undefined && Math.abs(previous - height) < 1) return;
    const { sectionRows: currentRows, layout: currentLayout, range: currentRange, storefront: isStorefront } = latest.current;
    const index = currentRows.findIndex(row => row.ordinal === ordinal);
    const defaultH = isStorefront ? REVIEW_STOREFRONT_ESTIMATED_HEIGHT : REVIEW_CARD_ESTIMATED_HEIGHT;
    let delta = 0;
    let aboveViewport = false;
    if (currentLayout && currentRange && index >= 0) {
      const row = Math.floor(index / currentLayout.columns);
      if (row < currentRange.firstVisibleRow) {
        aboveViewport = true;
        const oldRowHeight = currentLayout.offsets[row + 1]! - currentLayout.offsets[row]! - currentLayout.gap;
        measuredHeights.current.set(ordinal, height);
        const start = row * currentLayout.columns;
        const end = Math.min(currentRows.length, start + currentLayout.columns);
        let maxRow = 0;
        for (let i = start; i < end; i += 1) {
          const h = measuredHeights.current.get(currentRows[i]!.ordinal);
          if (h !== undefined && h > maxRow) maxRow = h;
        }
        const newRowHeight = maxRow > 0 ? maxRow : defaultH;
        delta = newRowHeight - oldRowHeight;
      } else {
        measuredHeights.current.set(ordinal, height);
      }
    } else {
      measuredHeights.current.set(ordinal, height);
    }
    if (aboveViewport && delta !== 0 && ulRef.current) {
      const scrollHost = findReviewScrollHost(ulRef.current);
      if (scrollHost) {
        if (isDocumentScrollHost(scrollHost)) window.scrollBy(0, delta);
        else scrollHost.scrollTop += delta;
      }
    }
    setHeightRevision(revision => revision + 1);
  }, []);

  const mountedRows = range ? sectionRows.slice(range.startIndex, range.endIndex) : sectionRows;
  // When the roving active card is scrolled out of the mounted window, keep one visible card tabbable so Tab still enters the section.
  const activeMounted = rovingActive !== null && mountedRows.some(row => row.documentRefId === rovingActive);
  const visibleFallbackId = !activeMounted && range
    ? (sectionRows[Math.min(sectionRows.length - 1, range.firstVisibleRow * (layout?.columns ?? 1))]?.documentRefId ?? mountedRows[0]?.documentRefId ?? null)
    : null;
  const listStyle = range && (range.paddingTop > 0 || range.paddingBottom > 0)
    ? { paddingTop: range.paddingTop || undefined, paddingBottom: range.paddingBottom || undefined }
    : undefined;

  // A focused card that scrolls out of the window unmounts and drops focus to <body>, where J/K and Tab no longer
  // reach the section. Hand focus to the first visible card instead, without scrolling back.
  useLayoutEffect(() => {
    const lost = focusedRefId.current;
    const ul = ulRef.current;
    if (!lost || !ul || pendingFocusRef.current || !visibleFallbackId) return;
    const active = ul.ownerDocument.activeElement;
    if (active && active !== ul.ownerDocument.body) return;
    if (mountedRows.some(row => row.documentRefId === lost)) return;
    Array.from(ul.querySelectorAll<HTMLElement>(':scope > [data-project-method-result]'))
      .find(element => element.dataset.projectMethodResult === visibleFallbackId)?.focus({ preventScroll: true });
  });

  return <ul ref={ulRef} data-testid="drive-review-grid" style={listStyle}
    className={storefront ? `grid items-start gap-2 ${storefrontColumnsClass(sectionRows.length)}` : 'grid items-start gap-3 grid-cols-[repeat(auto-fill,minmax(min(100%,520px),1fr))]'}
    onFocus={event => {
      focusedRefId.current = event.target.closest<HTMLElement>('[data-project-method-result]')?.dataset.projectMethodResult ?? null;
      onFocus(event);
    }}
    onBlur={event => {
      // A card removed while focused is disconnected by the time this runs; only a real move away clears the memory.
      const left = event.target;
      queueMicrotask(() => { if (left.isConnected && !ulRef.current?.contains(left.ownerDocument.activeElement)) focusedRefId.current = null; });
    }}
    onKeyDown={onKeyDown ? event => onKeyDown(event, revealCard) : undefined}>
    {mountedRows.map((row, offset) => {
      const tab: 0 | -1 = activeMounted ? rovingTabIndex(row.documentRefId) : (row.documentRefId === visibleFallbackId ? 0 : -1);
      return renderRow(row, tab, handleHeightMeasured, range ? { posInSet: range.startIndex + offset + 1, setSize: sectionRows.length } : undefined);
    })}
  </ul>;
}

// Each serial candidate read updates Review. Only the comparison with new pixels needs to render again.
const ResultCardComparison = memo(function ResultCardComparison({ ordinal, inspect, ...props }:
  Omit<ComponentPropsWithoutRef<typeof ProjectMethodComparison>, 'onInspect'> & {
    readonly ordinal: number;
    readonly inspect?: (ordinal: number, opener: HTMLButtonElement) => void;
  }) {
  return <ProjectMethodComparison {...props} onInspect={inspect ? opener => inspect(ordinal, opener) : undefined} />;
});

/** The pinned header fades into the results beneath it, so a card scrolled up to it never meets its border edge-on. */
const HEADER_FADE = 'after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-3 after:bg-gradient-to-b after:from-elevated after:to-transparent';

/** The strip puts focus on a section's heading; J from there goes to its first photo, as J goes on from any photo. */
function enterFirstCard(event: KeyboardEvent<HTMLElement>, enter: () => void) {
  if (event.target !== event.currentTarget || event.key.toLowerCase() !== 'j'
    || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
  event.preventDefault();
  event.stopPropagation();
  enter();
}

function stepReadyCard(
  event: KeyboardEvent<HTMLUListElement>,
  onHold?: (card: HTMLElement) => void,
  onInspect?: (card: HTMLElement) => void,
  onFix?: (card: HTMLElement) => boolean,
  sectionRows?: readonly ProjectMethodResultRow[],
  revealCard?: (refId: string, focus: boolean) => boolean,
) {
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey
    || event.nativeEvent.isComposing || !(event.target instanceof Element)
    || event.target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]')) return;
  const key = event.key.toLowerCase();
  if (key !== 'j' && key !== 'k' && key !== 'home' && key !== 'end'
    && !(key === 'h' && onHold)
    && !(key === 'enter' && onInspect) && !(key === 'x' && onFix)) return;
  const card = event.target.closest<HTMLElement>('[data-project-method-result]');
  if (card?.parentElement !== event.currentTarget) return;
  if (key === 'enter') {
    // Only Enter on the card itself opens the inspector; controls inside keep their own Enter.
    if (event.target !== card) return;
    event.preventDefault();
    event.stopPropagation();
    onInspect?.(card);
    return;
  }
  if (key === 'h') {
    event.preventDefault();
    event.stopPropagation();
    onHold?.(card);
    return;
  }
  if (key === 'x') {
    if (onFix?.(card)) {
      event.preventDefault();
      event.stopPropagation();
    }
    return;
  }
  if (sectionRows && sectionRows.length > 0 && revealCard) {
    const currentId = card.dataset.projectMethodResult;
    const currentIndex = currentId ? sectionRows.findIndex(row => row.documentRefId === currentId) : -1;
    if (currentIndex >= 0) {
      const targetIndex = key === 'j' ? currentIndex + 1 : key === 'k' ? currentIndex - 1
        : key === 'home' ? 0 : sectionRows.length - 1;
      if (targetIndex < 0 || targetIndex >= sectionRows.length || targetIndex === currentIndex) return;
      const targetRow = sectionRows[targetIndex]!;
      event.preventDefault();
      event.stopPropagation();
      revealCard(targetRow.documentRefId, true);
      return;
    }
  }
  const next = key === 'j' ? card.nextElementSibling : key === 'k' ? card.previousElementSibling
    : key === 'home' ? event.currentTarget.firstElementChild : event.currentTarget.lastElementChild;
  if (!(next instanceof HTMLElement) || next === card) return;
  event.preventDefault();
  event.stopPropagation();
  focusProjectMethodResultCard(next);
}

// ── 3. ReviewJob State and Subscriptions ─────────────────────────────────────
function ReviewJob({ jobId, project, fixKinds = NO_FIX_KINDS, actions, footerHost, initialSection, together = false, focusAfterRefId, focusRefId, onDone, onOpenInAsk, onOpenInEditor, onChangeSettings, onApplyAgain, onRetryChangedPhoto, onRetryGroupSameLook, onRetryStaleLook, onApplyUpdatedLook, onTurnOffStep, turningOffCapabilityId, onExportKept, onExportReviewed, onTryGroupAgain, onRunRest, onSelectInProject, savedMethod, onLookSaved, staleLookUnavailable, onTeachStep }: LookResultsReviewProps) {
  const connected = useSyncExternalStore(generalImageConnection.subscribe, engineConnected);
  // A Keep All Ready the band started: a second one is refused, so Review shows that one's progress instead.
  const bandKeeping = useSyncExternalStore(subscribeCatalogueKeepAll, () => catalogueKeepAllProgress(project.id));
  const job = useAutomationJobsStore(state => state.jobs.find(item => item.id === jobId) ?? null);
  const scope = job?.plan.projectMethod;
  const targets = scope?.targets;
  const answers = useDecide(project, jobId, job);
  const { read: decisions, fixes } = answers;
  const [activeInspectorOrdinal, setActiveInspectorOrdinal] = useState<number | null>(null);
  const inspectorOpener = useRef<HTMLElement | null>(null);
  const lastInspectorRefId = useRef<string | null>(null);
  // Where the inspected photo stood in the list, so Next and Previous still work after it leaves Ready under the inspector.
  const lastInspectorIndex = useRef(0);
  const inspect = useCallback((ordinal: number, opener: HTMLElement) => {
    inspectorOpener.current = opener.closest<HTMLElement>('[data-project-method-result]');
    lastInspectorRefId.current = inspectorOpener.current?.dataset.projectMethodResult ?? null;
    setActiveInspectorOrdinal(ordinal);
  }, []);
  const [rawRows, setRows] = useState<readonly ProjectMethodResultRow[]>([]);
  const loadedRows = useRef<{ rows: readonly ProjectMethodResultRow[]; targets: typeof targets } | null>(null);
  const [holds, setHolds] = useState(() => {
    const saved = loadHoldsWithAsides(project, jobId, ordinal => targets?.[ordinal]?.documentRefId);
    return { documents: saved.ok ? saved.holds : new Map<number, string>(), unreadable: !saved.ok };
  });
  const [unsavedHolds, setUnsavedHolds] = useState<ReadonlySet<number>>(() => new Set());
  const [previews, setPreviews] = useState<ReadonlyMap<number, { key: string; pixels: ReturnType<typeof prepareMethodComparison> | null }>>(new Map());
  const [sectionComparisonViews, setSectionComparisonViews] = useState<Partial<Record<ProjectMethodResultRow['state'], ProjectMethodSectionComparisonView>>>({});
  // A section in storefront mode shows After-only tiles; guides draw the Look's margin over each one.
  // Most Different First is view state: it orders tiles and never changes History, row state or Keep All Ready.
  const [storefrontSections, setStorefrontSections] = useState<Partial<Record<ProjectMethodResultRow['state'], { readonly guides: boolean; readonly mostDifferent?: boolean }>>>(() => together ? { changed: { guides: false, mostDifferent: true } } : {});
  // Pin as Reference is view state too: one per review, gone when Review closes or the pinned result changes.
  const [referencePin, setReferencePin] = useState<{ readonly ordinal: number; readonly digest: string } | null>(null);
  const [referenceCleared, setReferenceCleared] = useState(false);
  // Numbers only; survives the pixel cache's eviction and re-measures a new candidate digest.
  const resultMetrics = useRef(new ProjectMethodResultMetrics());
  const [metricsRevision, setMetricsRevision] = useState(0);
  // The only reader of the metrics is Most Different First (a pinned reference ranks inside it; the inspector measures
  // its own pair). With no section reading, a visible row is not copied or measured; the idle pass fills it once one does.
  const mostDifferentStates = (['changed', 'kept'] as const).filter(state => storefrontSections[state]?.mostDifferent).join();
  const metricsRead = useRef(false);
  metricsRead.current = mostDifferentStates !== '';
  // One measure worker for the review's life, made on the first row measured; null once it cannot run.
  const measureWorker = useRef<ResultMeasureClient | null | undefined>(undefined);
  const resultMeasurer = useCallback((): ResultMeasureClient | null => {
    if (measureWorker.current === undefined) {
      measureWorker.current = typeof Worker === 'function'
        ? startResultMeasureWorker(() => new Worker(new URL('./projectMethodResultMeasure.worker.ts', import.meta.url), { type: 'module' }))
        : null;
    }
    return measureWorker.current?.failed ? null : measureWorker.current;
  }, []);
  useEffect(() => () => { measureWorker.current?.dispose(); measureWorker.current = undefined; }, []);
  // Belongs to Review, not the inspector, so it holds across opening and closing the inspector.
  const [inspectorAutoAdvance, setInspectorAutoAdvance] = useState(false);
  const comparisonCache = useRef(new ProjectMethodComparisonCache());
  const appliedComparisonRows = useRef(new Map<number, ProjectMethodResultRow>());
  const visibleOrdinals = useRef(new Set<number>());
  // The exact candidate preview a visible row's read returned (no copy), kept only while that row still needs metrics,
  // so Most Different First measures it without reading IndexedDB again. Dropped with the row's preview.
  const measurePreviews = useRef(new Map<number, { readonly key: string; readonly digest: string; readonly pixels: ResultPixels }>());
  const [visibilityRevision, setVisibilityRevision] = useState(0);
  const onVisible = useCallback((ordinal: number, visible: boolean) => {
    if (visible) visibleOrdinals.current.add(ordinal);
    else {
      visibleOrdinals.current.delete(ordinal);
      measurePreviews.current.delete(ordinal);
      setPreviews(current => {
        if (!current.has(ordinal)) return current;
        const next = new Map(current);
        next.delete(ordinal);
        return next;
      });
    }
    setVisibilityRevision(revision => revision + 1);
  }, []);
  const runControl = useProjectMethodRunControls(job, project);
  const runStatusRef = useRef<HTMLParagraphElement | null>(null);
  const requestRunControl = (action: AutomationJobControlAction, opener: HTMLButtonElement) => {
    if (opener.ownerDocument.activeElement === opener) runStatusRef.current?.focus({ preventScroll: true });
    void runControl.request(action);
  };
  const [activity, setActivity] = useState<
    | { kind: 'keep'; done: number; total: number; stopping: boolean }
    // `stoppable`: a dialog-less Undo All (Undo the N That Differ) shows its Stop in the footer; the dialog keeps its own.
    | { kind: 'undo-all'; done: number; total: number; stoppable: boolean; stopping: boolean }
    | { kind: 'undo' }
    | { kind: 'group-resolve'; override: ProjectMethodReviewOverride; done: number; total: number }
    | { kind: 'save-look' }
    | null
  >(null);
  const [operationPins, setOperationPins] = useState<ReadonlySet<number> | null>(null);
  const [proofSheetOpen, setProofSheetOpen] = useState(false);
  const [showProduct, setShowProduct] = useState<Pick<ComponentPropsWithoutRef<typeof ShowProductDialog>, 'first' | 'photos' | 'project'> | null>(null);
  const [largerOriginalsFiles, setLargerOriginalsFiles] = useState<readonly LargerOriginalFileItem[] | null>(null);
  const [groupResolveNotice, setGroupResolveNotice] = useState<{
    readonly override: ProjectMethodReviewOverride;
    readonly promoted: number;
    readonly total: number;
    /** Why the photos without a draft have none, from the press itself; absent when it did not answer for all of them. */
    readonly why?: readonly ReviewStillHeld[];
    readonly saveState: 'idle' | 'saving' | 'saved' | 'failed';
    readonly savedName?: string;
    readonly savedVersion?: number;
  } | null>(null);
  const modelNeed = useObjectModelNeed();
  const groupResolveAbort = useRef<AbortController | null>(null);
  const smallerResultsNotice = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (groupResolveNotice?.override !== 'smaller-result') return;
    smallerResultsNotice.current?.focus({ preventScroll: true });
    smallerResultsNotice.current?.scrollIntoView?.({ block: 'start' });
  }, [groupResolveNotice]);
  const busy = activity !== null;
  const [undoAllPhase, setUndoAllPhase] = useState<ProjectMethodUndoAllPhase | null>(null);
  const keepAbort = useRef<AbortController | null>(null);
  // A multi-photo Keep is tracked per project outside this component (the band shows its progress and Stop), so closing
  // Review does not stop it: it finishes where it started unless Stop is pressed.
  const keepOutlivesReview = useRef(false);
  const reviewGone = useRef(false);
  const reviewMutationInProgress = useRef(false);
  const reviewRasters = useRef<ProjectMethodReviewRasters | null>(null);
  const [inspectorRasters, setInspectorRasters] = useState<ProjectMethodReviewRasters | null>(null);
  const stopUndoAll = useRef(false);
  const [keepSummary, setKeepSummary] = useState<KeepSummary | null>(null);
  /** A Keep refused a draft because the saved look changed since the run: Review offers the newest look as the way back. */
  const [earlierLookRefused, setEarlierLookRefused] = useState(false);
  // The photos of the last Undo All, and those it left kept; counts are read from the rows so they stay true afterwards.
  const [undoAllSummary, setUndoAllSummary] = useState<{ ordinals: readonly number[]; leftKept: ReadonlySet<number>; stopped?: boolean } | null>(null);
  const undoAllSummaryFocus = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (!undoAllSummary || undoAllPhase) return;
    // Wait a frame so this runs after the closing Undo All alertdialog's focus-restore rAF.
    const frame = requestAnimationFrame(() => {
      undoAllSummaryFocus.current?.focus({ preventScroll: true });
      undoAllSummaryFocus.current?.scrollIntoView?.({ block: 'start' });
    });
    return () => cancelAnimationFrame(frame);
  }, [undoAllPhase, undoAllSummary]);
  const [showOnly, setShowOnly] = useState<
    | { readonly kind: 'undo-left-kept'; readonly ordinals: ReadonlySet<number> }
    | { readonly kind: 'smaller-results' }
    | { readonly kind: 'held' }
    | { readonly kind: 'unusual' }
    | { readonly kind: 'unseen'; readonly ordinals: ReadonlySet<number> }
    | null
  >(null);
  const { seen: seenReady, markSeen: markReadySeen, observe: observeReadySeen } = useProjectMethodReviewSeen();
  // Leaving the review stops a one-photo Keep before the next photo; a multi-photo Keep carries on in the background
  // (see `keepOutlivesReview`) and is stopped from its Stop, here or in the project's status band.
  useEffect(() => {
    reviewGone.current = false;
    return () => {
      reviewGone.current = true;
      if (!keepOutlivesReview.current) keepAbort.current?.abort();
      stopUndoAll.current = true;
      groupResolveAbort.current?.abort();
      reviewRasters.current?.dispose();
      reviewRasters.current = null;
    };
  }, []);
  const [messages, setMessages] = useState<ReadonlyMap<number, ResultMessage>>(new Map());
  const [keepChecks, setKeepChecks] = useState<ReadonlyMap<number, ProjectMethodKeepEstimate>>(new Map());
  const [undoneChecks, setUndoneChecks] = useState<ReadonlyMap<number, {
    operationId: string; refusal: ProjectMethodRekeepRefusal | null;
  }>>(new Map());
  const watchRekeepEditor = !busy && rawRows.some(row => row.undoneOperationId);
  const editorDocument = useEditorStore(state => watchRekeepEditor ? state.document : null);
  const editorHistory = useEditorStore(state => watchRekeepEditor ? state.history : null);
  const editorTabs = useDocumentTabsStore(state => watchRekeepEditor ? state.tabs : null);
  const activeEditorTab = useDocumentTabsStore(state => watchRekeepEditor ? state.activeTabId : null);
  const [availableBytes, setAvailableBytes] = useState<number | null>();
  const keepRequests = useRef(new Map<number, Promise<ProjectMethodKeepEstimate>>());
  const headroomRequest = useRef<Promise<number | null> | null>(null);
  const loading = useRef(false);
  const refreshVersion = useRef(0);
  const applyRows = useRef<{ key: string; rows: readonly ProjectMethodResultRow[] }>();
  const lastRefresh = useRef<{ terminal: boolean; updatedAt: number | undefined }>();
  const terminal = job ? !projectMethodReviewIsLive(job) : false;
  const paused = job !== null && projectMethodReviewPaused(job);
  const cancelling = runControl.pending === 'cancel';
  const showPaused = paused && !cancelling;
  // A closed tab or crash stopped this run between photos: Resume continues it without redoing prepared results.
  const resumeStopped = job !== null && projectMethodReviewInterruptedResumable(job);
  const runControlMode = !job || cancelling ? null : paused || resumeStopped ? 'resume' : terminal ? null : 'pause';
  const runControlButton = useRef<HTMLButtonElement | null>(null);
  const settledRunControlMode = useRef<typeof runControlMode>(null);
  const runControlSettled = runControl.pending === null;
  useEffect(() => {
    if (!runControlSettled || !runControlMode) return;
    const previous = settledRunControlMode.current;
    settledRunControlMode.current = runControlMode;
    // Pause and Resume move focus to the run status while they wait; hand it to the control that replaced them.
    const button = runControlButton.current;
    if (previous && previous !== runControlMode && button && button.ownerDocument.activeElement === runStatusRef.current) {
      button.focus({ preventScroll: true });
    }
  }, [runControlMode, runControlSettled]);
  const allowRerun = !paused && runControl.pending !== 'pause';
  const reviewBody = useRef<HTMLElement>(null);
  const wheelIdle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const revealPreparedRegistry = useRef(new Map<ProjectMethodResultRow['state'], (refId: string, focus: boolean) => boolean>());
  const registerPreparedReveal = useCallback((state: ProjectMethodResultRow['state'], reveal: ((refId: string, focus: boolean) => boolean) | null) => {
    if (reveal) revealPreparedRegistry.current.set(state, reveal);
    else revealPreparedRegistry.current.delete(state);
  }, []);
  // Need a check windows large groups and folds later ones, so a check card may not be in the page: it reveals its own.
  const revealCheckRef = useRef<((refId: string) => boolean) | null>(null);
  const registerCheckReveal = useCallback((reveal: ((refId: string) => boolean) | null) => { revealCheckRef.current = reveal; }, []);
  const revealPreparedCard = useCallback((refId: string, focus: boolean): boolean => {
    for (const reveal of revealPreparedRegistry.current.values()) {
      if (reveal(refId, focus)) return true;
    }
    return false;
  }, []);
  useEffect(() => {
    const body = reviewBody.current;
    const scrollHost = findReviewScrollHost(body);
    if (!body || !scrollHost) return;
    const resume = () => {
      if (wheelIdle.current === null) return;
      clearTimeout(wheelIdle.current);
      wheelIdle.current = null;
      setVisibilityRevision(revision => revision + 1);
    };
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.deltaY === 0) return;
      if (wheelIdle.current !== null) clearTimeout(wheelIdle.current);
      // Decode the window a person pauses on, not every card that passes during a wheel gesture.
      wheelIdle.current = setTimeout(resume, 120);
    };
    scrollHost.addEventListener('wheel', wheel, { passive: true });
    body.addEventListener('focusin', resume);
    return () => {
      scrollHost.removeEventListener('wheel', wheel);
      body.removeEventListener('focusin', resume);
      if (wheelIdle.current !== null) clearTimeout(wheelIdle.current);
      wheelIdle.current = null;
    };
  }, []);
  const sectionTarget = useRef<HTMLElement | null>(null);
  const reviewKeepStatus = useRef<HTMLParagraphElement | null>(null);
  const reviewActivityStatus = useRef<HTMLSpanElement | null>(null);
  const statusFocusHandoff = useRef<'activity' | 'keep' | null>(null);
  const keepStopButton = useRef<HTMLButtonElement | null>(null);
  const focusKeepStop = useRef(false);
  const bindReviewKeepStatus = useCallback((el: HTMLParagraphElement | null) => {
    const prev = reviewKeepStatus.current; reviewKeepStatus.current = el;
    if (!el && prev && prev === prev.ownerDocument.activeElement) statusFocusHandoff.current = 'activity';
    else if (el && statusFocusHandoff.current === 'keep') { statusFocusHandoff.current = null; el.focus({ preventScroll: true }); }
  }, []);
  const bindActivityStatus = useCallback((el: HTMLSpanElement | null) => {
    const prev = reviewActivityStatus.current; reviewActivityStatus.current = el;
    if (!el && prev && prev === prev.ownerDocument.activeElement) {
      if (reviewKeepStatus.current) reviewKeepStatus.current.focus({ preventScroll: true });
      else { statusFocusHandoff.current = 'keep'; runStatusRef.current?.focus({ preventScroll: true }); }
    } else if (el && statusFocusHandoff.current === 'activity') { statusFocusHandoff.current = null; el.focus({ preventScroll: true }); }
  }, []);
  const bindKeepStop = useCallback((button: HTMLButtonElement | null) => {
    const previous = keepStopButton.current; keepStopButton.current = button;
    const active = (button ?? previous)?.ownerDocument.activeElement;
    if (!button && previous && previous === active) {
      const next = reviewKeepStatus.current ?? reviewActivityStatus.current;
      if (next) next.focus({ preventScroll: true }); else statusFocusHandoff.current = 'keep';
    }
    if (button && focusKeepStop.current) {
      focusKeepStop.current = false;
      if (active === reviewKeepStatus.current || active === reviewActivityStatus.current) button.focus({ preventScroll: true });
    }
  }, []);
  const setSectionTarget = useCallback((element: HTMLElement | null) => { sectionTarget.current = element; }, []);
  const bindRunStatus = useCallback((element: HTMLParagraphElement | null) => {
    runStatusRef.current = element;
    if (terminal && initialSection === 'stopped') setSectionTarget(element);
  }, [initialSection, setSectionTarget, terminal]);
  const focusedSection = useRef(false);
  // Keep Passing's record read is in flight: a second press waits for it.
  const joiningKeep = useRef(false);
  // The record's "Keep N" answer as the page keeps it up to date: each new answer makes Keep Passing read its count again.
  const keepJoinRead = useKeepJoin(project, jobId);
  const rows = useMemo(() => deriveProjectMethodRowFreshness(rawRows, project, scope), [rawRows, project, scope]);
  const held = useMemo(() => new Set(rows.flatMap(row => row.state === 'changed'
    && targets?.[row.ordinal]?.documentRefId === row.documentRefId
    && holds.documents.get(row.ordinal) === row.documentRefId ? [row.ordinal] : [])), [rows, targets, holds.documents]);
  const changeHold = (ordinal: number, documentRefId: string, on: boolean) => {
    const failed = !changeReviewHold({ project, jobId, ordinal, documentRefId }, on, held.has(ordinal));
    setUnsavedHolds(current => {
      if (current.has(ordinal) === failed) return current;
      const next = new Set(current);
      next[failed ? 'add' : 'delete'](ordinal);
      return next;
    });
    if (on || !failed) setHolds(current => {
      const unreadable = failed && current.unreadable;
      if (!on && current.documents.get(ordinal) !== documentRefId) {
        return unreadable === current.unreadable ? current : { ...current, unreadable };
      }
      const documents = new Map(current.documents);
      if (on) documents.set(ordinal, documentRefId);
      else documents.delete(ordinal);
      return { documents, unreadable };
    });
  };
  const toggleHold = (ordinal: number) => {
    const documentRefId = targets?.[ordinal]?.documentRefId;
    if (documentRefId) changeHold(ordinal, documentRefId, !held.has(ordinal));
  };
  // ── 4. Look Freshness and Profile Derivation ─────────────────────────────────
  const versionJson = job?.plan.projectMethod?.versionJson;
  const proofJson = job?.plan.projectMethod?.proofJson;
  const projectId = project.id;
  const jobVersion = useMemo(() => {
    if (!versionJson) return null;
    try {
      return parseStoredGeneralImageMethodVersion(JSON.parse(versionJson));
    } catch { return null; }
  }, [versionJson]);
  const lookDefinition = jobVersion?.definition ?? null;
  const [lookFreshness, setLookFreshness] = useState<{ readonly versionJson: string; readonly stale: boolean } | null>(null);
  useEffect(() => {
    if (!versionJson || !jobVersion) return;
    let active = true;
    void requireCurrentProjectLook(jobVersion)
      .then(() => { if (active) setLookFreshness({ versionJson, stale: false }); })
      .catch(() => { if (active) setLookFreshness({ versionJson, stale: true }); });
    return () => { active = false; };
  }, [jobVersion, versionJson]);
  const checkingLookVersion = Boolean(versionJson && jobVersion && lookFreshness?.versionJson !== versionJson);
  const staleJobVersion = Boolean(versionJson && jobVersion && lookFreshness?.versionJson === versionJson && lookFreshness.stale);
  const supersededCapabilityProof = Boolean(
    jobVersion && methodCapabilityBindingsSuperseded(jobVersion, savedMethod?.versions.at(-1)?.version),
  );
  const proofParameters = useMemo(() => {
    if (!proofJson) return undefined;
    try {
      return parseStoredMethodSampleProof(JSON.parse(proofJson))?.parameters;
    } catch { return undefined; }
  }, [proofJson]);
  const lookGuides = useMemo(() => projectMethodGuidesOf(lookDefinition, proofParameters), [lookDefinition, proofParameters]);
  const lookBackdrop = projectMethodBackdropOf(lookDefinition);
  const profile = lookDefinition?.schema === 'general-image-method-v6' ? lookDefinition.artifact.targetProfile : null;
  const reviewPlan = scope?.reviewDrafts && profile && Math.max(profile.width, profile.height) > LOCAL_METHOD_REVIEW_EDGE
    && typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined' ? job?.plan : undefined;
  const logoPolicy = lookDefinition?.schema === 'general-image-method-v6' ? lookDefinition.artifact.logos?.policy : undefined;
  const wantsLogoRemoval = logoPolicy === 'remove' || logoPolicy === 'replace';
  const markSetDigest = job?.methodMarkLearning?.status === 'ok' ? job.methodMarkLearning.markSetDigest : null;
  const [learnedTemplateCount, setLearnedTemplateCount] = useState<{ readonly digest: string; readonly count: number } | null>(null);
  useEffect(() => {
    if (!wantsLogoRemoval || !markSetDigest || markSetDigest === NONE_MARK_SET_DIGEST) return;
    let active = true;
    void automationJobsDatabase.readProjectMethodMarkSetJson?.(jobId)
      .then(json => {
        if (!active || !json) return;
        const parsed = deserializeBrandMarkSet(json);
        if (parsed) setLearnedTemplateCount({ digest: markSetDigest, count: parsed.templates.length });
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, [jobId, markSetDigest, wantsLogoRemoval]);
  const noSharedLogoLearned = wantsLogoRemoval && markSetDigest !== null && (
    markSetDigest === NONE_MARK_SET_DIGEST
    || (learnedTemplateCount?.digest === markSetDigest && learnedTemplateCount.count === 0)
  );
  const lookName = lookDefinition?.name ?? '';
  const hasTransparency = isTransparentLookBackground(profile?.background);

  const refresh = useCallback(async (recoverIntents = false) => {
    const version = ++refreshVersion.current;
    loadedRows.current = null;
    const latest = useAutomationJobsStore.getState().jobs.find(item => item.id === jobId);
    const finished = latest && !projectMethodReviewIsLive(latest);
    const targets = latest?.plan.projectMethod?.targets;
    const apply = (next: readonly ProjectMethodResultRow[]) => {
      if (version !== refreshVersion.current) return;
      loadedRows.current = { rows: next, targets };
      appliedComparisonRows.current = new Map(next.map(row => [row.ordinal, row]));
      const keys = new Map(next.map(row => [row.ordinal, comparisonKey(row)]));
      for (const [ordinal, entry] of measurePreviews.current) if (entry.key !== keys.get(ordinal)) measurePreviews.current.delete(ordinal);
      setPreviews(current => new Map([...current].filter(([ordinal, entry]) => entry.key === keys.get(ordinal))));
      setRows(next);
    };
    try {
      const summary = latest?.batchSummary;
      if (latest && !finished && targets && summary?.candidateStorageBytes !== undefined) {
        const key = JSON.stringify([jobId, latest.fencingEpoch, latest.methodMarkLearning]);
        const prior = applyRows.current;
        const prefix = prior?.key === key && prior.rows.length <= summary.nextOrdinal ? prior.rows : [];
        const patch = await measureProjectMethodTiming('review.ledger-refresh',
          () => automationJobsDatabase.listItemsSince(jobId, prefix.length, summary.nextOrdinal));
        if (patch.corruptCount || patch.items.length !== summary.nextOrdinal - prefix.length
          || patch.items.some((item, index) => item.documentRefId !== targets[prefix.length + index]?.documentRefId)) {
          throw new Error('The staged result ledger is incomplete.');
        }
        const rows = [...prefix, ...await projectMethodRowsFromItems(patch.items)];
        if (version === refreshVersion.current) {
          applyRows.current = { key, rows };
          apply([...rows, ...targets.slice(rows.length).map((target, index): ProjectMethodResultRow => ({
            ordinal: rows.length + index, documentRefId: target.documentRefId,
            state: summary.activeOrdinal === rows.length + index ? 'running' : 'pending', reason: null,
          }))]);
        }
        return;
      }
      applyRows.current = undefined;
      const next = await measureProjectMethodTiming('review.ledger-refresh', () => projectMethodResultRows(automationJobsDatabase, jobId, {
        finishedTargets: finished ? latest.plan.projectMethod?.targets : undefined,
        project,
        projectCreatedAt: latest?.plan.projectMethod?.projectCreatedAt,
        reconcileUndo: finished && recoverIntents ? item => reconcileProjectMethodUndo(jobId, item, { database: automationJobsDatabase, getProject: loadProjectStrict }, 'review') : undefined,
        reconcileKeep: finished && recoverIntents ? ordinal => reconcileProjectMethodKeep(jobId, ordinal, { database: automationJobsDatabase, getProject: loadProjectStrict }, 'review') : undefined,
      }));
      apply(next);
    } catch { /* The job record remains the durable source. */ }
  }, [jobId, project]);
  useEffect(() => {
    if (reviewMutationInProgress.current) return;
    const previous = lastRefresh.current;
    if (previous?.terminal !== terminal || previous.updatedAt !== job?.updatedAt) {
      lastRefresh.current = { terminal, updatedAt: job?.updatedAt };
      void refresh(terminal);
    }
  }, [refresh, terminal, job?.updatedAt]);
  useEffect(() => {
    // Only a settled ledger read for these targets can show that a photo left Ready.
    if (!targets?.length || !rawRows.length || loadedRows.current?.rows !== rawRows || loadedRows.current.targets !== targets) return;
    const keepOrdinals = new Set(rows.flatMap(row =>
      (row.state === 'changed' || row.state === 'pending' || row.state === 'running' || row.missing)
      && targets[row.ordinal]?.documentRefId === row.documentRefId ? [row.ordinal] : []));
    setHolds(current => {
      const documents = new Map([...current.documents].filter(([ordinal]) => keepOrdinals.has(ordinal)));
      return documents.size === current.documents.size ? current : { ...current, documents };
    });
    pruneHolds(project, jobId, keepOrdinals);
  }, [jobId, project, rawRows, rows, targets]);
  useEffect(() => {
    if (terminal) return;
    // Each item write bumps the job revision, which already triggers a ledger read above.
    const timer = window.setInterval(() => { void useAutomationJobsStore.getState().refresh().catch(() => refresh()); }, 700);
    return () => window.clearInterval(timer);
  }, [refresh, terminal]);
  useEffect(() => {
    if (!terminal) return;
    return subscribeLibraryChanges(change => {
      if (!reviewMutationInProgress.current && (!change || change.kind === 'look-results-changed' && change.jobId === jobId)) void refresh(true);
    });
  }, [jobId, refresh, terminal]);
  useEffect(() => {
    if (!rows.some(row => row.peerBusy)) return;
    // A peer can release its lock without another journal write, such as when its tab closes.
    const timer = window.setTimeout(() => { if (!reviewMutationInProgress.current) void refresh(true); }, 700);
    return () => window.clearTimeout(timer);
  }, [refresh, rows]);
  useEffect(() => {
    if (!initialSection || focusedSection.current || !sectionTarget.current) return;
    const frame = requestAnimationFrame(() => {
      const target = sectionTarget.current;
      if (!target) return;
      focusedSection.current = true;
      if (initialSection === 'checks' && focusAfterRefId) {
        const cards = Array.from(target.parentElement?.querySelectorAll<HTMLElement>('[data-project-method-result]') ?? []);
        const index = cards.findIndex(card => card.dataset.projectMethodResult === focusAfterRefId);
        let next = cards[index + 1] ?? cards[0];
        const anchor = index < 0 ? rows.find(row => row.documentRefId === focusAfterRefId) : undefined;
        if (anchor && cards.length) {
          const byRef = new Map(cards.map(card => [card.dataset.projectMethodResult, card]));
          const following = rows.find(row => row.ordinal > anchor.ordinal && byRef.has(row.documentRefId));
          if (following) next = byRef.get(following.documentRefId) ?? next;
        }
        if (next) {
          focusProjectMethodResultCard(next);
          return;
        }
      } else if (initialSection === 'checks' && focusRefId) {
        const card = Array.from(target.parentElement?.querySelectorAll<HTMLElement>('[data-project-method-result]') ?? [])
          .find(card => card.dataset.projectMethodResult === focusRefId && !card.closest('[data-project-method-resolved]'));
        if (card) {
          focusProjectMethodResultCard(card);
          Array.from(card.querySelectorAll<HTMLButtonElement>('button[data-project-method-point-cutout]')).find(button => !button.disabled)?.focus({ preventScroll: true });
          return;
        }
        if (revealCheckRef.current?.(focusRefId)) return;
      } else if (initialSection === 'ready' && (focusAfterRefId || focusRefId)) {
        const readyRows = rows.filter(row => row.state === 'changed');
        if (readyRows.length > 0) {
          let targetRefId: string | undefined;
          if (focusAfterRefId) {
            const index = readyRows.findIndex(row => row.documentRefId === focusAfterRefId);
            if (index >= 0) {
              targetRefId = (readyRows[index + 1] ?? readyRows[0])?.documentRefId;
            } else {
              const anchor = rows.find(row => row.documentRefId === focusAfterRefId);
              targetRefId = (anchor ? readyRows.find(row => row.ordinal > anchor.ordinal) : undefined)?.documentRefId ?? readyRows[0]?.documentRefId;
            }
          } else if (focusRefId) {
            targetRefId = readyRows.find(row => row.documentRefId === focusRefId)?.documentRefId;
          }
          if (targetRefId && revealPreparedCard(targetRefId, true)) return;
        }
      }
      target.focus({ preventScroll: true });
      target.scrollIntoView?.({ block: 'start' });
    });
    return () => cancelAnimationFrame(frame);
  }, [focusAfterRefId, focusRefId, initialSection, revealPreparedCard, rows, terminal]);
  const undoneCheckCurrent = useCallback((row: ProjectMethodResultRow) => {
    const check = undoneChecks.get(row.ordinal);
    return check && check.operationId === row.undoneOperationId ? check : undefined;
  }, [undoneChecks]);
  // Watch tab state for editor Undo and Redo without reading the source again.
  const undoneEditorStates = useMemo(() => {
    const states = new Map<number, ReturnType<typeof projectMethodRekeepCardState>>();
    for (const { ordinal, undoneOperationId } of rows) {
      const target = targets?.[ordinal];
      if (terminal && actions && scope && target && undoneOperationId) {
        states.set(ordinal, projectMethodRekeepCardState(project, scope, target, undoneOperationId));
      }
    }
    return states;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the editor values are triggers: the card state reads the editor store itself.
  }, [actions, activeEditorTab, editorDocument, editorHistory, editorTabs, project, rows, scope, targets, terminal]);
  const comparisonLifetime = useRef<symbol | null>(null);
  useEffect(() => {
    comparisonLifetime.current = Symbol();
    return () => { comparisonLifetime.current = null; };
  }, []);
  const settlingPhotos = activity?.kind === 'keep' || activity?.kind === 'undo' || activity?.kind === 'undo-all';
  useEffect(() => {
    // Native reads stay serial. A bounded display cache survives card remounts; it is never used for Keep.
    const lifetime = comparisonLifetime.current;
    // A live run shows the running view, so its workers keep IndexedDB to themselves.
    if (!lifetime || settlingPhotos || !terminal) return;
    const needsPreview = (row: ProjectMethodResultRow) => visibleOrdinals.current.has(row.ordinal)
      && isPrepared(row) && previews.get(row.ordinal)?.key !== comparisonKey(row);
    const waiting = rows.filter(needsPreview);
    const cachedHits: { readonly ordinal: number; readonly key: string; readonly pixels: NonNullable<ReturnType<typeof prepareMethodComparison>> }[] = [];
    for (const row of waiting) {
      const cached = comparisonCache.current.get(row);
      if (cached) cachedHits.push({ ordinal: row.ordinal, key: comparisonKey(row), pixels: cached });
    }
    if (cachedHits.length > 0) {
      setPreviews(current => {
        let next: Map<number, { key: string; pixels: ReturnType<typeof prepareMethodComparison> | null }> | null = null;
        for (const hit of cachedHits) {
          if (current.get(hit.ordinal)?.key === hit.key) continue;
          next ??= new Map(current);
          next.set(hit.ordinal, { key: hit.key, pixels: hit.pixels });
        }
        return next ?? current;
      });
      return;
    }
    if (loading.current) return;
    const undone = !busy && terminal && actions && scope
      ? rows.find(row => visibleOrdinals.current.has(row.ordinal) && row.undoneOperationId && targets?.[row.ordinal] && !undoneCheckCurrent(row)) : undefined;
    const next = undone ?? (wheelIdle.current === null ? waiting[0] : undefined);
    if (!next) return;
    loading.current = true;
    void (async () => {
      const record = await automationJobsDatabase.readMethodCandidate(jobId, next.ordinal).catch(() => null);
      const stillInReview = () => {
        const current = appliedComparisonRows.current.get(next.ordinal);
        if (comparisonLifetime.current === lifetime && current && isPrepared(current) && comparisonKey(current) === comparisonKey(next)) return true;
        loading.current = false;
        if (comparisonLifetime.current) setVisibilityRevision(revision => revision + 1);
        return false;
      };
      if (!stillInReview()) return;
      let comparison: ReturnType<typeof prepareMethodComparison> | null = null;
      const matchingRecord = record && (!next.candidateDigest || record.payloadDigest === next.candidateDigest) ? record : null;
      // The tile keeps the preview, so the worker measures a copy; the page measures when no worker runs. Read at
      // settle time, so a toggle flipped during the read counts.
      const filled = matchingRecord && metricsRead.current ? resultMetrics.current.fillVisible(next, matchingRecord.candidate.preview, resultMeasurer()) : false;
      if (filled === true) setMetricsRevision(revision => revision + 1);
      else if (filled) void filled.then(stored => { if (stored && comparisonLifetime.current === lifetime) setMetricsRevision(revision => revision + 1); });
      if (matchingRecord && previews.get(next.ordinal)?.key !== comparisonKey(next)) {
        try { comparison = prepareMethodComparison(matchingRecord.candidate, 360, matchingRecord.receipt.measurements?.sourceBounds); }
        catch { /* A display failure does not invalidate the saved candidate. */ }
      }
      const target = targets?.[next.ordinal];
      const refusal = undone && actions && scope && target
        ? matchingRecord ? await projectMethodKeepPorts(actions).checkRekeepSource(projectId, scope, target).catch(() => 'storage-refused' as const)
          : 'storage-refused' as const
        : null;
      if (!stillInReview()) return;
      loading.current = false;
      if (comparison) comparisonCache.current.set(next, comparison);
      if (needsPreview(next)) {
        if (matchingRecord?.payloadDigest && matchingRecord.payloadDigest === next.candidateDigest && resultMetrics.current.needs(next)) {
          measurePreviews.current.set(next.ordinal, { key: comparisonKey(next), digest: matchingRecord.payloadDigest, pixels: matchingRecord.candidate.preview });
        }
        setPreviews(current => new Map(current).set(next.ordinal, { key: comparisonKey(next), pixels: comparison }));
      } else {
        // A scroll can replace the queue while the one in-flight read settles.
        setVisibilityRevision(revision => revision + 1);
      }
      const operationId = undone?.undoneOperationId;
      if (operationId) setUndoneChecks(current => new Map(current).set(next.ordinal, { operationId, refusal }));
    })();
  }, [actions, busy, jobId, rows, previews, projectId, resultMeasurer, scope, settlingPhotos, targets, terminal, undoneCheckCurrent, visibilityRevision]);
  const pinnedRow = referencePin ? rows.find(row => row.ordinal === referencePin.ordinal) : undefined;
  if (referencePin && rows.length && (pinnedRow?.candidateDigest !== referencePin.digest || (pinnedRow.state !== 'changed' && pinnedRow.state !== 'kept'))) {
    // Undone, fixed or re-run: the pinned pixels are gone, so is the pin.
    setReferencePin(null);
    setReferenceCleared(true);
  }
  const togglePin = (row: ProjectMethodResultRow) => {
    setReferenceCleared(false);
    setReferencePin(current => current?.ordinal === row.ordinal || !row.candidateDigest ? null : { ordinal: row.ordinal, digest: row.candidateDigest });
  };
  useEffect(() => {
    // Most Different First measures rows nobody scrolled to: one candidate read per idle callback, serial with previews.
    const lifetime = comparisonLifetime.current;
    if (!mostDifferentStates || !lifetime || settlingPhotos || !terminal || loading.current) return;
    const next = rows.find(row => mostDifferentStates.split(',').includes(row.state) && resultMetrics.current.needs(row));
    if (!next) return;
    let started = false;
    const run = () => {
      if (loading.current || comparisonLifetime.current !== lifetime) return;
      started = true;
      loading.current = true;
      // A visible row's preview read already holds the same candidate pixels: measure a copy (the tile keeps the original).
      const loaded = measurePreviews.current.get(next.ordinal);
      const current = loaded && loaded.key === comparisonKey(next) && loaded.digest === next.candidateDigest ? loaded.pixels : null;
      measurePreviews.current.delete(next.ordinal);
      const read = current ? Promise.resolve({ width: current.width, height: current.height, rgba: current.rgba.slice() })
        : automationJobsDatabase.readMethodCandidate(jobId, next.ordinal).catch(() => null)
          .then(record => record && record.payloadDigest === next.candidateDigest ? record.candidate.preview : null);
      void read.then(async pixels => {
        // The pixels are this pass's own (read or copied), so the worker takes them; a failed worker leaves the row
        // unmeasured and the next pass reads it again and measures it here.
        const worker = pixels && comparisonLifetime.current === lifetime ? resultMeasurer() : null;
        const offPage = worker && pixels ? await worker.measure(next.documentRefId, pixels).then(metrics => ({ metrics }), () => null) : null;
        loading.current = false;
        if (comparisonLifetime.current !== lifetime) return;
        if (offPage) resultMetrics.current.record(next, offPage.metrics);
        else if (!worker) resultMetrics.current.fill(next, pixels);
        setMetricsRevision(revision => revision + 1);
        setVisibilityRevision(revision => revision + 1);
      });
    };
    const idle = typeof requestIdleCallback === 'function' ? requestIdleCallback(run, { timeout: 250 }) : null;
    const timer = idle === null ? setTimeout(run, 0) : null;
    return () => {
      if (started) return;
      if (idle !== null) cancelIdleCallback(idle);
      if (timer !== null) clearTimeout(timer);
    };
  }, [jobId, metricsRevision, mostDifferentStates, previews, resultMeasurer, rows, settlingPhotos, terminal, visibilityRevision]);
  const changed = useMemo(() => terminal ? passingOrdinals(rows) : [], [rows, terminal]);
  const warmKeep = useRef<ReturnType<typeof warmProjectMethodKeepWorker> | null>(null);
  const canWarmKeep = !!actions && !!profile && changed.length > 1;
  useEffect(() => {
    if (!canWarmKeep || typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') return;
    const warm = warmProjectMethodKeepWorker();
    warmKeep.current = warm;
    return () => { warm.dispose(); warmKeep.current = null; };
  }, [canWarmKeep, jobId]);
  const smallerResultSizes = useMemo(() => new Map(rows.flatMap(row => profile && row.resultSize
    && row.resultSize.width <= profile.width && row.resultSize.height <= profile.height
    && (row.resultSize.width < profile.width || row.resultSize.height < profile.height)
    ? [[row.ordinal, row.resultSize] as const] : [])), [profile, rows]);
  const refreshHeadroom = useCallback(() => {
    const request = projectSnapshotStorageHeadroom().catch(() => null);
    headroomRequest.current = request;
    return request.then(bytes => {
      if (headroomRequest.current === request) setAvailableBytes(bytes);
    });
  }, []);
  // One batch estimate per pass: the texture limit, open tabs and saved headers are read once for every photo.
  const checkCapacity = useCallback((ordinals: readonly number[]) => {
    if (!actions || !profile) return;
    const entries = ordinals.flatMap(ordinal => {
      const target = targets?.[ordinal];
      const size = smallerResultSizes.get(ordinal);
      return target ? [{ ordinal, target, profile: size ? { ...profile, ...size } : profile }] : [];
    });
    if (!entries.length) return;
    const batch = projectMethodKeepPorts(actions).estimatePublications(projectId, entries)
      .catch(() => new Map<number, ProjectMethodKeepEstimate>());
    for (const { ordinal } of entries) {
      const request = batch.then(estimates => estimates.get(ordinal) ?? null);
      keepRequests.current.set(ordinal, request);
      void request.then(estimate => {
        if (keepRequests.current.get(ordinal) !== request) return;
        setKeepChecks(previous => new Map(previous).set(ordinal, estimate));
        setMessages(previous => {
          const message = previous.get(ordinal)?.text;
          if (message !== COPY.keepOutcome['keep-storage'] && message !== COPY.keepOutcome['keep-check-unavailable']) return previous;
          const next = new Map(previous);
          next.delete(ordinal);
          return next;
        });
      });
    }
  }, [actions, profile, projectId, smallerResultSizes, targets]);
  useEffect(() => {
    if (!actions || !profile || busy || !changed.some(ordinal => targets?.[ordinal])) return;
    if (!headroomRequest.current) refreshHeadroom();
    // Review refreshes the job rows while results load. Each ordinal needs just one initial estimate.
    checkCapacity(changed.filter(ordinal => !keepRequests.current.has(ordinal)));
    const refreshCapacity = () => {
      refreshHeadroom();
      checkCapacity(changed);
    };
    window.addEventListener('focus', refreshCapacity);
    return () => window.removeEventListener('focus', refreshCapacity);
  }, [actions, busy, changed, checkCapacity, profile, refreshHeadroom, targets]);

  useEffect(() => {
    if (!actions || !profile || !terminal || busy) return;
    const undone = rows.filter(row => row.undoneOperationId && !undoneCheckCurrent(row)?.refusal && !keepRequests.current.has(row.ordinal));
    if (!undone.length) return;
    if (!headroomRequest.current) refreshHeadroom();
    checkCapacity(undone.map(row => row.ordinal));
  }, [actions, busy, checkCapacity, profile, refreshHeadroom, rows, terminal, undoneCheckCurrent]);

  // A single Keep parks focus on the status line. When it settles, focus returns to the grid so J/K keep working.
  const keepFocus = useRef<{ readonly refId: string; readonly order: readonly string[]; kept: boolean } | null>(null);
  const keepSettled = activity === null;
  useEffect(() => {
    const plan = keepFocus.current;
    if (!keepSettled || !plan) return;
    keepFocus.current = null;
    const status = reviewKeepStatus.current;
    if (!status || status.ownerDocument.activeElement !== status) return;
    const ready = new Map(Array.from(reviewBody.current?.querySelectorAll<HTMLElement>('[data-project-method-result][data-project-method-result-state="changed"]') ?? [],
      card => [card.dataset.projectMethodResult, card]));
    const same = ready.get(plan.refId);
    if (same) {
      // The Keep failed and the card is still Ready: its message says why.
      (same.querySelector<HTMLElement>('[data-project-method-card-message]') ?? same).focus({ preventScroll: true });
      same.scrollIntoView?.({ block: 'nearest' });
      return;
    }
    if (!plan.kept) return;
    const index = plan.order.indexOf(plan.refId);
    const candidates = [...plan.order.slice(index + 1), ...plan.order.slice(0, index).reverse()];
    const next = candidates.map(refId => ready.get(refId)).find(Boolean);
    if (next) {
      focusProjectMethodResultCard(next);
      return;
    }
    for (const refId of candidates) {
      if (revealPreparedCard(refId, true)) return;
    }
  }, [keepSettled, revealPreparedCard]);
  const focusReviewStatus = (owner: HTMLButtonElement) => {
    if (owner.ownerDocument.activeElement !== owner) return false;
    const target = reviewKeepStatus.current ?? reviewActivityStatus.current ?? runStatusRef.current;
    if (!target) return false;
    target.focus({ preventScroll: true });
    return true;
  };
  const keep = async (
    ordinals: readonly number[],
    mode: ProjectMethodKeepSelection,
    owner?: HTMLButtonElement,
    onSettled?: (keptSingle: boolean) => void,
  ) => {
    if (!actions || busy || reviewMutationInProgress.current || !ordinals.length) return;
    // A second bulk Keep over a running one (started from the band) would race it for the same photos.
    const shared = ordinals.length > 1 ? beginCatalogueKeepAll(project.id, ordinals.length) : null;
    if (ordinals.length > 1 && !shared) return;
    keepOutlivesReview.current = shared !== null;
    setOperationPins(new Set(ordinals));
    // "Review their sizes before keeping them" is over once a Keep starts; a margin-text line still offers its save.
    setGroupResolveNotice(current => current && !isMarginTextReviewOverride(current.override) ? null : current);
    const ownerCard = owner?.closest<HTMLElement>('[data-project-method-result][data-project-method-result-state="changed"]') ?? null;
    const ownedFocus = owner ? focusReviewStatus(owner) : false;
    focusKeepStop.current = ownedFocus && ordinals.length > 1;
    keepFocus.current = ownedFocus && ordinals.length === 1 && mode === 'card' && ownerCard?.dataset.projectMethodResult ? {
      refId: ownerCard.dataset.projectMethodResult, kept: false,
      order: orderedReadyIdsRef.current.length > 0
        ? orderedReadyIdsRef.current
        : Array.from(ownerCard.parentElement?.children ?? [], card => (card as HTMLElement).dataset?.projectMethodResult ?? ''),
    } : null;
    const controller = new AbortController();
    keepAbort.current = controller;
    // A bulk Keep stops through the shared run's signal, so Stop in Review and Stop in the band are one thing.
    const signal = shared ?? controller.signal;
    reviewMutationInProgress.current = true;
    const rasters = reviewRasters.current ?? (reviewPlan && profile
      ? new ProjectMethodReviewRasters(reviewPlan, jobId, automationJobsDatabase, profile.width * profile.height) : undefined);
    // A Keep owns its selected work until the loop stops, even as completed cards leave the Ready section.
    reviewRasters.current = null;
    setInspectorRasters(null);
    refreshVersion.current += 1;
    setActivity({ kind: 'keep', done: 0, total: ordinals.length, stopping: false });
    setKeepSummary(null);
    // A Keep changes what the last Undo All summary counted.
    setUndoAllSummary(null);
    setShowOnly(current => mode === 'card' && current?.kind === 'smaller-results' ? current : null);
    let summary: KeepSummary | null = null;
    let keptSingle = false;
    try {
      const onProgress = (done: number) => {
        if (shared) reportCatalogueKeepAll(project.id, done, ordinals.length);
        setActivity(current => current?.kind === 'keep' ? { ...current, done } : current);
      };
      const onResult = async (ordinal: number, outcome: ProjectMethodKeepOutcome) => {
        // These outcomes acknowledge a settled journal. Review can move the card without reopening the ledger.
        if (outcome !== 'kept' && outcome !== 'already-kept') return;
        const documentRefId = targets?.[ordinal]?.documentRefId;
        if (mode === 'card' && documentRefId) changeHold(ordinal, documentRefId, false);
        setRows(current => current.map(row => {
          if (row.ordinal !== ordinal) return row;
          const { undoneOperationId: _undone, ...keptRow } = row;
          return { ...keptRow, state: 'kept' };
        }));
      };
      const storageDetails = new Map<number, string>();
      const onStorageRefusal = (ordinal: number, message: string) => { storageDetails.set(ordinal, message); };
      // Why each draft made with an earlier look was refused: an earlier version of the look and an earlier version of
      // the editor have different ways back, so each card names its own.
      const staleReasons = new Map<number, ProjectMethodStaleLookReason>();
      const onStaleLook = (ordinal: number, reason: ProjectMethodStaleLookReason) => { staleReasons.set(ordinal, reason); };
      const outcomes = ordinals.length > 1
        ? await measureProjectMethodTiming('review.bulk-keep', () => withBulkProjectMethodKeepPorts(actions,
          ports => keepProjectMethodResults(jobId, ordinals, { ...ports, reviewRasters: rasters, onStorageRefusal, onStaleLook }, onResult, mode, signal, onProgress), () => warmKeep.current?.take()))
        : await keepProjectMethodResults(jobId, ordinals, { ...projectMethodKeepPorts(actions), reviewRasters: rasters, onStorageRefusal, onStaleLook }, onResult, mode, signal, onProgress);
      const earlierLook = (ordinal: number, outcome: ProjectMethodKeepOutcome | undefined) => outcome === 'stale-look' && staleReasons.get(ordinal) === 'look-changed';
      if (outcomes.some((outcome, index) => earlierLook(ordinals[index]!, outcome))) setEarlierLookRefused(true);
      keptSingle = outcomes[0] === 'kept' || outcomes[0] === 'already-kept';
      if (keepFocus.current) keepFocus.current.kept = keptSingle;
      const singleFullSizeFailure = ordinals.length === 1 && outcomes[0] === 'full-size-check-failed';
      if (ordinals.length > 1 || singleFullSizeFailure) {
        summary = {
          requested: ordinals.length,
          kept: outcomes.filter(outcome => outcome === 'kept' || outcome === 'already-kept').length,
          notKept: outcomes.flatMap((outcome, index) => outcome && outcome !== 'kept' && outcome !== 'already-kept'
            ? [{ ordinal: ordinals[index]!, outcome }] : []),
        };
      }
      setMessages(current => {
        const next = new Map(current);
        for (let i = 0; i < outcomes.length; i++) {
          const ordinal = ordinals[i]!;
          const row = rows.find(candidate => candidate.ordinal === ordinal);
          const outcome = outcomes[i];
          if (outcome === undefined) continue;
          if (!row || outcome === 'kept') next.delete(ordinal);
          else if (outcome === 'already-kept') next.set(ordinal, { text: COPY.keepOutcome[outcome], state: 'kept' });
          else next.set(ordinal, { text: earlierLook(ordinal, outcome) ? COPY.keptWithEarlierLookOne : COPY.keepOutcome[outcome],
            storageDetail: storageDetails.get(ordinal), state: row.state, undoneOperationId: row.undoneOperationId });
        }
        return next;
      });
    } finally {
      rasters?.dispose();
      if (shared) endCatalogueKeepAll(project.id);
      keepOutlivesReview.current = false;
      await Promise.all([
        measureProjectMethodTiming('review.jobs-refresh', () => useAutomationJobsStore.getState().refresh().catch(() => undefined)),
        measureProjectMethodTiming('review.capacity-refresh', refreshHeadroom),
      ]);
      const latest = useAutomationJobsStore.getState().jobs.find(item => item.id === jobId);
      lastRefresh.current = { terminal: Boolean(latest && !projectMethodReviewIsLive(latest)), updatedAt: latest?.updatedAt };
      if (reviewGone.current) {
        // Review closed mid-Keep: the project page reads the same job store, so only the person's message is left to say.
        if (summary && summary.kept < summary.requested && !signal.aborted) actions.showToast(PROJECT_STATUS_BAND_COPY.keptSome(summary.kept, summary.requested), 'error');
      } else {
        await refresh(true);
        reviewMutationInProgress.current = false;
        focusKeepStop.current = false;
        // The smaller-results filter hides Need a check, where a rejected draft can land.
        if (summary?.requested === 1) setShowOnly(null);
        setKeepSummary(summary);
        setOperationPins(null);
        onSettled?.(keptSingle);
        setActivity(null);
        keepAbort.current = null;
      }
      markProjectMethodTiming('review.keep-complete');
    }
  };
  const undo = async (ordinal: number, owner: HTMLButtonElement) => {
    if (!actions || busy) return;
    setOperationPins(new Set([ordinal]));
    focusReviewStatus(owner);
    setActivity({ kind: 'undo' });
    setKeepSummary(null);
    try {
      let storageDetail: string | undefined;
      const outcome = await undoProjectMethodResult(jobId, ordinal, {
        ...projectMethodKeepPorts(actions),
        onStorageRefusal: (_ordinal, detail) => { storageDetail = detail; },
      });
      setMessages(current => {
        const next = new Map(current);
        if (outcome === 'undone') next.delete(ordinal);
        else next.set(ordinal, { text: COPY.undoOutcome[outcome], storageDetail, state: 'kept' });
        return next;
      });
    } finally {
      keepRequests.current.delete(ordinal);
      setKeepChecks(current => { const next = new Map(current); next.delete(ordinal); return next; });
      await refresh();
      await useAutomationJobsStore.getState().refresh().catch(() => undefined);
      setAvailableBytes(undefined);
      refreshHeadroom();
      setOperationPins(null);
      setActivity(null);
    }
  };
  // `dialog: false` runs without the Undo Every Keep dialog (Undo the N That Differ); progress stays in the footer.
  const undoAll = async (ordinals: readonly number[], { dialog = true }: { readonly dialog?: boolean } = {}) => {
    if (!actions || busy || reviewMutationInProgress.current || !ordinals.length) return;
    reviewMutationInProgress.current = true;
    refreshVersion.current += 1;
    stopUndoAll.current = false;
    setKeepSummary(null);
    setUndoAllSummary(null);
    setShowOnly(null);
    setOperationPins(new Set(ordinals));
    if (dialog) setUndoAllPhase({ kind: 'running', done: 0, total: ordinals.length, stopping: false });
    else setUndoAllPhase(null);
    setActivity({ kind: 'undo-all', done: 0, total: ordinals.length, stoppable: !dialog, stopping: false });
    const outcomes = new Map<number, ProjectMethodUndoOutcome>();
    const storageDetails = new Map<number, string>();
    let notTried = 0;
    try {
      const report = await withBulkProjectMethodKeepPorts(actions, ports => undoProjectMethodResults(jobId, ordinals, {
        ...ports, onStorageRefusal: (ordinal, detail) => { storageDetails.set(ordinal, detail); },
      }, {
        shouldStop: () => stopUndoAll.current,
        onProgress: (done, total) => {
          setActivity(current => current?.kind === 'undo-all' ? { ...current, done, total } : current);
          setUndoAllPhase(phase => phase?.kind === 'running' ? { ...phase, done } : phase);
        },
        onResult: async ({ ordinal, outcome }) => {
          outcomes.set(ordinal, outcome);
          if (outcome === 'undone') setRows(current => current.map(row =>
            row.ordinal === ordinal ? { ...row, state: 'undone' } : row));
        },
      }));
      notTried = report.notTried.length;
    } finally {
      setMessages(current => {
        const next = new Map(current);
        for (const [ordinal, outcome] of outcomes) {
          if (outcome === 'undone') next.delete(ordinal);
          else next.set(ordinal, { text: COPY.undoOutcome[outcome], storageDetail: storageDetails.get(ordinal), state: 'kept' });
        }
        return next;
      });
      for (const ordinal of outcomes.keys()) keepRequests.current.delete(ordinal);
      setKeepChecks(current => {
        const next = new Map(current);
        for (const ordinal of outcomes.keys()) next.delete(ordinal);
        return next;
      });
      setUndoAllSummary({ ordinals, leftKept: new Set(ordinals.filter(ordinal => outcomes.get(ordinal) !== 'undone')),
        stopped: !dialog && notTried > 0 });
      setUndoAllPhase(null);
      await useAutomationJobsStore.getState().refresh().catch(() => undefined);
      const latest = useAutomationJobsStore.getState().jobs.find(item => item.id === jobId);
      lastRefresh.current = { terminal: Boolean(latest && !projectMethodReviewIsLive(latest)), updatedAt: latest?.updatedAt };
      await refresh(true);
      reviewMutationInProgress.current = false;
      setAvailableBytes(undefined);
      refreshHeadroom();
      setOperationPins(null);
      setActivity(null);
    }
  };
  // ── 5. Group Resolution and Keep Refusals ────────────────────────────────────
  const resolveGroup = async (override: ProjectMethodReviewOverride, ordinals: readonly number[]) => {
    if (busy || !terminal || !ordinals.length) return;
    groupResolveAbort.current?.abort();
    const controller = new AbortController();
    groupResolveAbort.current = controller;
    setGroupResolveNotice(null);
    modelNeed.clear();
    const needToken = modelNeed.start();
    const subjectEvidence = modelNeed.watch(browserProjectMethodSubjectEvidence);
    setActivity({ kind: 'group-resolve', override, done: 0, total: ordinals.length });
    const readSource = (proj: LibraryProject, id: string) => readProjectMethodSource(proj, id, { ensureReadPermission });
    const onProgress = (done: number, total: number) => setActivity({ kind: 'group-resolve', override, done, total });
    try {
      if (override === 'keep-size' || override === 'smaller-result') {
        // A plain choice is the person's: it reaches the project record for the photos it made a draft for.
        const outcome = await resolveAndRecordChoice({ project, jobId, choice: override, ordinals, rows, signal: controller.signal, onProgress }, {
          resolve: resolveNeedCheckGroupInReview, database: automationJobsDatabase, readSource, subjectEvidence,
          listItems: id => automationJobsDatabase.listItems(id), refresh: () => Promise.resolve(),
        });
        if (!controller.signal.aborted) {
          setGroupResolveNotice({ override, promoted: outcome.promoted.length, total: outcome.requested, why: outcome.why, saveState: 'idle' });
        }
        return;
      }
      const held = new Map<number, ReviewStillHeld>();
      const outcome = await resolveNeedCheckGroupInReview({
        onStillHeld: (ordinal, why) => { held.set(ordinal, why); },
        jobId,
        ordinals,
        override,
        project,
        database: automationJobsDatabase,
        readSource,
        subjectEvidence,
        signal: controller.signal,
        onProgress,
      });
      if (!controller.signal.aborted) {
        setGroupResolveNotice({ override, promoted: outcome.promoted, total: outcome.total,
          ...(held.size === outcome.total - outcome.promoted ? { why: [...held.values()] } : {}), saveState: 'idle' });
      }
    } catch {
      if (!controller.signal.aborted) {
        setGroupResolveNotice({ override, promoted: 0, total: ordinals.length, saveState: 'idle' });
      }
    } finally {
      if (groupResolveAbort.current === controller) groupResolveAbort.current = null;
      if (!controller.signal.aborted) modelNeed.finish(needToken);
      await refresh(true);
      await useAutomationJobsStore.getState().refresh().catch(() => undefined);
      setActivity(null);
    }
  };
  const resolveMarginText = async (
    ordinals: readonly number[],
    selectedMarks: readonly GeneralImageMethodApprovedMarginMark[],
  ) => {
    if (busy || !terminal || !ordinals.length || !selectedMarks.length) return;
    const existingSetting = lookDefinition?.schema === 'general-image-method-v6'
      ? lookDefinition.artifact.marginText
      : undefined;
    const existingMarks = typeof existingSetting === 'object' ? existingSetting.marks : [];
    const bySha = new Map<string, GeneralImageMethodApprovedMarginMark>();
    for (const mark of existingMarks) bySha.set(mark.sha256, mark);
    for (const mark of selectedMarks) bySha.set(mark.sha256, mark);
    let marginText;
    try {
      marginText = await buildApprovedMarginTextSetting([...bySha.values()]);
    } catch {
      return;
    }
    await resolveGroup({ kind: 'margin-text-leave-out', marginText }, ordinals);
  };
  const scanReviewMarginMarks = useCallback(
    (scanProject: LibraryProject, ordinals: readonly number[], signal: AbortSignal) => scanMarginTextGroupMarks({
      jobId,
      ordinals,
      project: scanProject,
      database: automationJobsDatabase,
      readSource: (proj, id) => readProjectMethodSource(proj, id, { ensureReadPermission }),
      signal,
    }),
    [jobId],
  );
  const saveMarginTextToLook = async () => {
    if (busy || !savedMethod || !isMarginTextReviewOverride(groupResolveNotice?.override)) return;
    setActivity({ kind: 'save-look' });
    modelNeed.clear();
    const needToken = modelNeed.start();
    setGroupResolveNotice(current => current ? { ...current, saveState: 'saving' } : current);
    try {
      const persistedMarkSet = await automationJobsDatabase.readProjectMethodMarkSetJson?.(jobId).catch(() => null);
      const markSet = persistedMarkSet ? deserializeBrandMarkSet(persistedMarkSet) : undefined;
      const outcome = await saveApprovedMarginMarksToLook({
        project,
        savedMethod,
        approvedMarks: groupResolveNotice.override.marginText.marks,
        readSource: (proj, id) => readProjectMethodSource(proj, id, { ensureReadPermission }),
        subjectEvidence: modelNeed.watch(browserProjectMethodSubjectEvidence),
        signal: modelNeed.signal(),
        markSet: markSet ?? undefined,
      });
      if (outcome.status === 'saved') {
        setGroupResolveNotice(current => current
          ? { ...current, saveState: 'saved', savedName: outcome.name, savedVersion: outcome.version }
          : current);
        onLookSaved?.();
      } else if (outcome.status === 'already-set') {
        const latest = savedMethod.versions.at(-1);
        setGroupResolveNotice(current => current
          ? { ...current, saveState: 'saved', savedName: savedMethod.name, savedVersion: latest?.version.version ?? 1 }
          : current);
      } else {
        setGroupResolveNotice(current => current ? { ...current, saveState: 'failed' } : current);
      }
    } catch {
      setGroupResolveNotice(current => current ? { ...current, saveState: 'failed' } : current);
    } finally {
      modelNeed.finish(needToken);
      setActivity(null);
    }
  };
  const latestSavedDef = savedMethod?.versions.at(-1)?.version.definition;
  const latestSavedArtifact = latestSavedDef?.schema === 'general-image-method-v6' ? latestSavedDef.artifact : null;
  const savedApprovedShas = new Set(
    typeof latestSavedArtifact?.marginText === 'object'
      ? latestSavedArtifact.marginText.marks.map(mark => mark.sha256)
      : [],
  );
  const canSaveMarginTextToLook = Boolean(
    isMarginTextReviewOverride(groupResolveNotice?.override)
    && groupResolveNotice.promoted > 0
    && savedMethod
    && latestSavedArtifact
    && groupResolveNotice.override.marginText.marks.some(mark => !savedApprovedShas.has(mark.sha256)),
  );
  const prepared = useMemo(() => rows.filter(isPrepared), [rows]);
  const waitingElsewhere = (row: ProjectMethodResultRow) => row.state === 'uncertain' && row.peerBusy && row.hasCandidate;
  const preparedCount = prepared.length + rows.filter(waitingElsewhere).length;
  const keptCounts = reviewKeptCounts({ rows, prepared: row => isPrepared(row) || Boolean(waitingElsewhere(row)), documents: project.documents, fixKinds });
  // The kept results' cards: what Undo and the Kept section act on. What is said to be kept is `keptCounts`.
  const kept = prepared.filter(row => row.state === 'kept').length;
  const keptOrdinals = prepared.filter(row => row.state === 'kept').map(row => row.ordinal);
  const showingSmallerResults = showOnly?.kind === 'smaller-results' && smallerResultSizes.size > 0;
  const showingUndoLeftKept = showOnly?.kind === 'undo-left-kept';
  const showingHeld = showOnly?.kind === 'held' && held.size > 0;
  const showingUnseen = showOnly?.kind === 'unseen' && showOnly.ordinals.size > 0;
  const unusualOrdinals = useMemo(() => unusualReadyOrdinals(rows), [rows]);
  const showingUnusual = showOnly?.kind === 'unusual' && unusualOrdinals.size > 0;
  useEffect(() => {
    if (showOnly?.kind === 'held' && held.size === 0) setShowOnly(null);
    if (showOnly?.kind === 'unusual' && unusualOrdinals.size === 0) setShowOnly(null);
  }, [held.size, showOnly?.kind, unusualOrdinals.size]);
  const activeShowOnly = showingSmallerResults
    ? smallerResultSizes
    : showingUndoLeftKept
      ? showOnly.ordinals
      : showingHeld
        ? held
        : showingUnseen
          ? showOnly.ordinals
          : showingUnusual
            ? unusualOrdinals
            : null;
  const shownPrepared = useMemo(() => (activeShowOnly ? prepared.filter(row => activeShowOnly.has(row.ordinal)) : prepared), [activeShowOnly, prepared]);
  const putBackCount = undoAllSummary ? undoAllSummary.ordinals.filter(ordinal => rows.find(row => row.ordinal === ordinal)?.state === 'undone').length : 0;
  const awaitingCapacity = (ordinal: number) => terminal && Boolean(actions && profile && targets?.[ordinal])
    && (!keepChecks.has(ordinal) || (typeof keepChecks.get(ordinal) === 'number' && availableBytes === undefined));
  const refusals = new Map<number, ProjectMethodKeepRefusal | ProjectMethodRekeepRefusal | ProjectMethodRekeepEditorRefusal>();
  const checkingUndone = new Set<number>();
  const readyUndone = new Set<number>();
  const repeatOperations = new Map<number, string>();
  const passing: number[] = [];
  let remainingBytes = availableBytes;
  let repeatBytes = availableBytes;
  let spaceExcluded = 0;
  for (const row of prepared) {
    const { ordinal } = row;
    if (!terminal || row.state === 'kept') continue;
    const estimate = keepChecks.get(ordinal);
    const individuallyShort = typeof estimate === 'number' && availableBytes != null && estimate > availableBytes;
    const message = messageForRow(messages, row);
    if (row.state === 'undone') {
      if (!actions) continue;
      const check = undoneCheckCurrent(row);
      const editor = undoneEditorStates.get(ordinal);
      const sourceRefusal = message === COPY.keepOutcome['stale-source'] ? 'stale-source' : check?.refusal;
      if (editor === 'redone-undo-first' || (editor === 'redone' && sourceRefusal)) refusals.set(ordinal, 'redone-undo-first');
      else if (editor && editor !== 'redone') refusals.set(ordinal, editor);
      else if (sourceRefusal) refusals.set(ordinal, sourceRefusal);
      else if (!check || awaitingCapacity(ordinal)) checkingUndone.add(ordinal);
      else if (typeof estimate === 'string') refusals.set(ordinal, estimate);
      else if (individuallyShort || message === COPY.keepOutcome['keep-storage']) refusals.set(ordinal, 'keep-storage');
      else if (typeof estimate === 'number' && availableBytes != null && message !== COPY.keepOutcome['keep-check-unavailable']) readyUndone.add(ordinal);
      else refusals.set(ordinal, 'keep-check-unavailable');
      // Offscreen cards defer candidate reads. Repeat Keep checks the source and draft again at publication.
      if (row.undoneOperationId && scope && !refusals.has(ordinal) && !isProjectPhotoConflictMessage(message ?? null)
        && typeof estimate === 'number' && repeatBytes != null && estimate <= repeatBytes
        && message !== COPY.keepOutcome['keep-storage'] && message !== COPY.keepOutcome['keep-check-unavailable']) {
        repeatOperations.set(ordinal, row.undoneOperationId);
        repeatBytes -= estimate;
      }
      continue;
    }
    if (message === COPY.keepOutcome['stale-source']) refusals.set(ordinal, 'stale-source');
    else if (typeof estimate === 'string') refusals.set(ordinal, estimate);
    else if (individuallyShort || message === COPY.keepOutcome['keep-storage']) refusals.set(ordinal, 'keep-storage');
  }
  for (const row of prepared) {
    const { ordinal } = row;
    if (!terminal || row.state !== 'changed' || held.has(ordinal)) continue;
    const estimate = keepChecks.get(ordinal);
    const message = messageForRow(messages, row);
    if (typeof estimate !== 'number' || remainingBytes == null || isProjectPhotoConflictMessage(message ?? null)) continue;
    if (estimate > remainingBytes) {
      spaceExcluded++;
    } else if (!refusals.has(ordinal)) {
      passing.push(ordinal);
      remainingBytes -= estimate;
    }
  }
  const blockedByStaleRun = job?.outcome?.kind === 'failed' && job.outcome.error === COPY.staleRun;
  const blockedByStaleLook = blockedByStaleRun || (job?.outcome?.kind === 'failed' && job.outcome.error === COPY.staleLook);
  const staleBecauseStepsChanged = supersededCapabilityProof && !staleJobVersion && !blockedByStaleLook;
  const staleLook = blockedByStaleLook || staleJobVersion || supersededCapabilityProof || rows.some(row => row.staleLook);
  const rasterOrdinals = (terminal ? changed : passingOrdinals(rows)).filter(ordinal => !activeShowOnly || activeShowOnly.has(ordinal)).join(',');
  useLayoutEffect(() => {
    if (!reviewPlan || !actions || !profile || !rasterOrdinals || busy || staleLook || reviewMutationInProgress.current) {
      reviewRasters.current?.dispose();
      reviewRasters.current = null;
      setInspectorRasters(null);
      return;
    }
    if (!reviewRasters.current?.matches(reviewPlan, jobId)) {
      reviewRasters.current?.dispose();
      reviewRasters.current = new ProjectMethodReviewRasters(reviewPlan, jobId, automationJobsDatabase, profile.width * profile.height);
    }
    reviewRasters.current.updateReview(rasterOrdinals.split(',').map(Number), terminal);
    setInspectorRasters(current => current === reviewRasters.current ? current : reviewRasters.current);
  }, [actions, busy, jobId, profile, rasterOrdinals, reviewPlan, staleLook, terminal]);
  useEffect(() => {
    if (activeInspectorOrdinal === null) return;
    markReadySeen(activeInspectorOrdinal);
    const row = rows.find(candidate => candidate.ordinal === activeInspectorOrdinal);
    if (row) lastInspectorRefId.current = row.documentRefId;
  }, [activeInspectorOrdinal, markReadySeen, rows]);
  // Keep All Ready names the count it would keep: the passing results not held that the record lets join, by the same
  // read the press makes (which reads again, so a later change still wins). Until this read answers, it names the unheld.
  const unheldPassingKey = passing.filter(ordinal => !held.has(ordinal)).join(',');
  const joinReadKey = `${jobId}|${unheldPassingKey}|${seenReady.size.toString()}`;
  const [joinablePassing, setJoinablePassing] = useState<{ readonly key: string; readonly count: number } | null>(null);
  useEffect(() => {
    let current = true;
    const ordinals = unheldPassingKey ? unheldPassingKey.split(',').map(Number) : [];
    void import('@/lib/automation/project/keepJoin/keepJoin')
      .then(({ keepJoinOrdinals }) => keepJoinOrdinals({ id: project.id, createdAt: project.createdAt }, jobId, ordinals))
      .then(joined => { if (current) setJoinablePassing({ key: joinReadKey, count: joined.length }); }, () => undefined);
    return () => { current = false; };
    // `keepJoinRead` changes when the record answers again (a set-aside or Keep on the page): read the count again then.
  }, [jobId, joinReadKey, keepJoinRead, project.createdAt, project.id, unheldPassingKey]);
  const keepPassingCount = joinablePassing?.key === joinReadKey ? joinablePassing.count
    : unheldPassingKey ? unheldPassingKey.split(',').length : 0;
  const enabledLatestCapabilityIds = useMemo(() => {
    if (!latestSavedArtifact) return undefined;
    const caps = latestSavedArtifact.capabilities ?? [];
    return new Set(caps.filter(isMethodCapabilityBindingEnabled).map(cap => cap.capabilityId));
  }, [latestSavedArtifact]);
  const stepActivityParts = useMemo(() => {
    const counts = new Map<string, { name: string; cleaned: number; cutOut: number; held: number }>();
    const ensure = (capabilityId: string, name: string) => {
      let entry = counts.get(capabilityId);
      if (!entry) {
        entry = { name, cleaned: 0, cutOut: 0, held: 0 };
        counts.set(capabilityId, entry);
      }
      return entry;
    };
    if (lookDefinition?.schema === 'general-image-method-v6') {
      for (const cap of lookDefinition.artifact.capabilities ?? []) {
        ensure(cap.capabilityId, cap.name);
      }
    }
    for (const row of rows) {
      if (isPrepared(row) && row.appliedCapabilities?.length) {
        for (const cap of row.appliedCapabilities) {
          if (!cap.acted) continue;
          if (cap.outputKind === 'exclusion-mask') ensure(cap.capabilityId, cap.name).cleaned += 1;
          else if (cap.outputKind === 'subject-mask') ensure(cap.capabilityId, cap.name).cutOut += 1;
        }
      } else if (row.state === 'needs-check') {
        const failed = row.failure?.failedCapability;
        if (failed) {
          ensure(failed.capabilityId, failed.name).held += 1;
        } else {
          const failedVerdict = row.failure?.capabilityVerdicts?.find(v => !v.pass);
          if (failedVerdict) ensure(failedVerdict.capabilityId, failedVerdict.name).held += 1;
        }
      }
    }
    const parts: string[] = [];
    for (const entry of counts.values()) {
      if (entry.cleaned > 0) parts.push(COPY.reviewStepCleaned(entry.name, entry.cleaned));
      if (entry.cutOut > 0) parts.push(COPY.reviewStepCutOut(entry.name, entry.cutOut));
      if (entry.held > 0) parts.push(COPY.reviewStepHeld(entry.name, entry.held));
    }
    return parts;
  }, [lookDefinition, rows]);
  // ── 6. Progress Counts and Keep Readiness ────────────────────────────────────
  const done = rows.filter(row => !row.missing && !projectMethodReviewItemUnfinished(row.state)).length;
  const total = job?.plan.projectMethod?.targets.length || rows.length;
  const stopped = !blockedByStaleLook && job && projectMethodReviewStopped(job, done, total);
  const refs = useMemo(() => new Map(project.documents.map(ref => [ref.id, ref])), [project.documents]);
  const remaining = rows.filter(row => !isPrepared(row) && !row.staleLook);
  const unfinished = remaining.filter(row => projectMethodReviewItemUnfinished(row.state));
  const allChecks = terminal && !paused && !stopped && !blockedByStaleLook ? remaining
    : remaining.filter(row => !projectMethodReviewItemUnfinished(row.state));
  const deliveryTerminal = job ? answerRunEnded(job) : false;
  const partition = splitNeedCheckDecisions(allChecks, decisions, { project, scope, terminal: deliveryTerminal && terminal });
  const checks = partition.unresolved;
  // Free… shows wherever the screen says prepared results filled the room: a storage-full group or a run paused for it.
  const storageHeld = job?.methodHold?.kind === 'storage-full' && (paused || resumeStopped);
  const storageRelease = useProjectMethodStorageRelease(automationJobsDatabase, project.id,
    storageHeld || allChecks.some(row => isProjectMethodStorageLimitReason(row.reason)), job?.updatedAt);
  const storageReportRefreshKey = `${job?.updatedAt ?? ''}:${storageRelease.message ?? ''}`;
  const autoResumeNote = useProjectMethodAutoResumeNote(automationJobsDatabase, jobId, resumeStopped || Boolean(stopped), job?.updatedAt);
  const resolvedCount = partition.original.length + partition.omit.length;
  // Ready cards resolved through Fix this photo (Use the original) count too, by the export's own ledger checks.
  const ledgerOriginals = scope && fixes.ledger
    ? ledgerDeliveryOriginalIds(project, scope, rows, decisions, partition, fixes.ledger) : [];
  const originalIds = [...new Set([...partition.original.map(({ row }) => row.documentRefId), ...ledgerOriginals])];
  const readCurrentChecks = async () => {
    if (!job || !scope) return () => null;
    const { items, corruptCount } = await automationJobsDatabase.listItems(jobId);
    if (corruptCount) throw new Error('Unreadable review rows');
    const freshRows = await projectMethodRowsFromItems(items, { finishedTargets: scope.targets });
    return () => {
      const freshJob = useAutomationJobsStore.getState().jobs.find(item => item.id === jobId);
      const freshProject = useLibraryStore.getState().projects.find(item => item.id === project.id);
      if (!freshJob || !sameAnswerRun(answerRunOf(job), answerRunOf(freshJob)) || projectMethodReviewIsLive(freshJob)
        || !freshProject || freshProject.createdAt !== project.createdAt) return null;
      return { rows: freshRows, project: freshProject };
    };
  };
  const leftToProcess = stopped ? unfinished.filter(row => refs.has(row.documentRefId)).length : 0;
  const runRestIds = onRunRest ? projectMethodRunRestIds({ terminal, stopped: Boolean(stopped), resumable: resumeStopped, allowRerun, staleLook,
    checkingLook: checkingLookVersion, unfinishedRefIds: unfinished.map(row => row.documentRefId), inProject: id => refs.has(id) }) : [];
  const checkOrdinals = keepSummary ? new Set(checks.filter(row => row.state === 'needs-check').map(row => row.ordinal)) : null;
  const movedToChecks = keepSummary?.notKept.filter(({ ordinal, outcome }) =>
    outcome === 'full-size-check-failed' && checkOrdinals?.has(ordinal)).length ?? 0;
  const singleKeepFailure = keepSummary?.requested === 1;
  const rejectedRow = singleKeepFailure ? rows.find(row => row.ordinal === keepSummary.notKept[0]?.ordinal) : undefined;
  const shownRefs = keepSummary ? new Map([...shownPrepared, ...(activeShowOnly ? [] : checks)].map(row => [row.ordinal, row.documentRefId])) : null;
  const firstNotKeptRef = keepSummary?.notKept.map(({ ordinal }) => shownRefs?.get(ordinal)).find(Boolean);
  const showKeepResult = () => {
    const card = Array.from(reviewBody.current?.querySelectorAll<HTMLElement>('[data-project-method-result]') ?? [])
      .find(element => element.dataset.projectMethodResult === firstNotKeptRef);
    if (card) focusProjectMethodResultCard(card);
    else if (firstNotKeptRef && !revealCheckRef.current?.(firstNotKeptRef)) revealPreparedCard(firstNotKeptRef, true);
  };
  const showBulkKeepSummary = keepSummary && (keepSummary.kept < keepSummary.requested || kept < preparedCount);
  const keepStatus = singleKeepFailure
    ? rejectedRow ? COPY.singleKeepCheckFailed(refs.get(rejectedRow.documentRefId)?.title ?? rejectedRow.documentRefId,
      rejectedRow.state === 'needs-check' ? rejectedRow.reason : null) : COPY.keepOutcome['full-size-check-failed']
    : showBulkKeepSummary ? COPY.bulkKeepSummary(keepSummary.requested, keepSummary.kept, keepSummary.notKept.length, movedToChecks)
      : COPY.keptCount(keptCounts.kept, keptCounts.total, keptCounts.leftOut);
  const keptIds = rows.filter(row => row.state === 'kept' && refs.has(row.documentRefId)).map(row => row.documentRefId);
  // A Ready card the person answered another way leaves Keep All Ready.
  const leaveReady = ({ state, ordinal }: ProjectMethodResultRow) => { if (state === 'changed' && !held.has(ordinal)) toggleHold(ordinal); };
  // The held photos as the person sees them, so the next one opens in the same order.
  const showProductOf = ({ ordinal }: ProjectMethodResultRow) => setShowProduct({ first: ordinal, project, photos: checks.filter(canShowNeedCheckProduct)
    .map(row => ({ ordinal: row.ordinal, documentRefId: row.documentRefId, title: refs.get(row.documentRefId)?.title ?? row.documentRefId })) });
  const fixMenu = (row: ProjectMethodResultRow, tabIndex?: number) => <ProjectMethodRowFixMenu connected={connected} disabled={busy} fixes={fixes}
    onOpenInAsk={onOpenInAsk} onOpenInEditor={onOpenInEditor} photo={refs.get(row.documentRefId)} row={row} tabIndex={tabIndex}
    onShowProduct={terminal && !staleLook ? showProductOf : undefined}
    onSetAside={leaveReady} />;

  const awaitingBulkCapacity = changed.some(ordinal => !held.has(ordinal) && awaitingCapacity(ordinal));
  const keepAllReady = (owner: HTMLButtonElement) => {
    // Another tab can finish saving a Hold after this Review computed its bulk selection.
    const saved = loadHoldsWithAsides(project, jobId, ordinal => targets?.[ordinal]?.documentRefId);
    setHolds(current => current.unreadable === !saved.ok ? current : { ...current, unreadable: !saved.ok });
    if (!saved.ok) return;
    const unheld = passing.filter(ordinal => {
      const documentRefId = targets?.[ordinal]?.documentRefId;
      return !held.has(ordinal) && (!documentRefId || saved.holds.get(ordinal) !== documentRefId);
    });
    // The "Keep N" rule, read from the record at the press: a result set aside, or one nobody looked at where the
    // record asks for a look, stays out. A record that cannot answer keeps as before. One read at a time.
    if (joiningKeep.current) return;
    joiningKeep.current = true;
    void import('@/lib/automation/project/keepJoin/keepJoin')
      .then(({ keepJoinOrdinals }) => keepJoinOrdinals(project, jobId, unheld))
      .then(joined => { joiningKeep.current = false; return keep(joined, 'ready-only', owner); },
        () => { joiningKeep.current = false; });
  };
  const heldIds = [...new Set(
    rows.filter(row => row.state === 'changed' && held.has(row.ordinal)
      && refs.has(row.documentRefId) && refs.get(row.documentRefId)?.source.kind !== 'placeholder')
      .map(row => row.documentRefId),
  )];
  const unseenPassing = passing.filter(ordinal => !seenReady.has(ordinal));
  const unresolved = held.size + checks.length;
  const showKeepAllReady = terminal && Boolean(actions) && prepared.length > 0 && !staleLook
    && (passing.length > 0 || awaitingBulkCapacity);
  const showKeepAgain = terminal && Boolean(actions) && !staleLook && repeatOperations.size > 0;
  // The footer's right group is More, Proof Sheet, Close and the one forward action; the rest of what a state adds lives in More.
  // One undone photo does not take Export's seat: Keep Again leads only once nothing kept is left to export.
  const exportKeptPrimary = terminal && !showKeepAllReady && keptIds.length > 0 && Boolean(onExportKept);
  const doneIsPrimary = terminal && !showKeepAllReady && !showKeepAgain && !exportKeptPrimary && !(job && (paused || resumeStopped) && runControlMode);
  // Export Kept Photos… arrives in Keep All Ready's seat when a Keep ends: held under the pointer that pressed Keep, as the band's Export is.
  const exportKeptHeld = useExportHeldUnderPointer(exportKeptPrimary ? 'export' : showKeepAllReady || showKeepAgain ? 'keep-ready' : undefined);
  // Run in Background gives its seat to Keep All Ready when the run ends; a late press on it must not keep or export.
  const footerHeld = useHeldAfterSwap(!terminal ? 'background' : showKeepAllReady ? 'keep-ready' : exportKeptPrimary ? 'export' : showKeepAgain ? 'keep-again' : null);
  const readyCount = prepared.filter(row => row.state === 'changed').length;
  const undoneCount = prepared.length - readyCount - kept;
  // Held drafts stay in this section, but its tab counts only the photos Keep All Ready would keep.
  const heldReady = (sectionRows: readonly ProjectMethodResultRow[]) => sectionRows.filter(row => row.state === 'changed' && held.has(row.ordinal)).length;
  const heldReadyCount = heldReady(prepared);
  const readySection = { state: 'changed', id: 'method-review-prepared', count: readyCount, heading: COPY.readySection, label: REVIEW_COPY.ready(readyCount - heldReadyCount, heldReadyCount) } as const;
  const keptLabel = (sectionRows: readonly ProjectMethodResultRow[]) => {
    const out = sectionRows.filter(row => keptCounts.keptThenLeftOut.has(row.ordinal)).length;
    return REVIEW_COPY.keptResults(sectionRows.length - out, out);
  };
  const otherSections = [
    { state: 'kept', id: 'method-review-kept', count: kept, heading: null, label: keptLabel(prepared.filter(row => row.state === 'kept')) },
    { state: 'undone', id: 'method-review-undone', count: undoneCount, heading: REVIEW_COPY.undone, label: REVIEW_COPY.undone(undoneCount) },
  ] as const;
  const sections = [readySection, ...otherSections];
  const firstResultSection = sections.find(section => section.count > 0);
  // The strip stays in the held-only view too, with a selected Held segment; the other filtered views hide it.
  const navigationShown = (prepared.length > 0 || checks.length > 0 || resolvedCount > 0) && (!activeShowOnly || showingHeld) && terminal;
  const heldSegmentId = 'method-review-held';
  const navigationIds = navigationShown ? showingHeld ? [
    ...(readySection.count > 0 ? [readySection.id] : []),
    ...(checks.length > 0 ? ['method-review-checks'] : []),
    heldSegmentId,
  ] : [
    ...(readySection.count > 0 ? [readySection.id] : []),
    ...(checks.length > 0 ? ['method-review-checks'] : []),
    ...(resolvedCount > 0 ? ['method-review-resolved'] : []),
    ...otherSections.filter(section => section.count > 0).map(section => section.id),
  ] : [];
  const navigationKey = navigationIds.join(' ');
  // The segmented strip marks the section under the header; it follows scrolling as well as clicks.
  const reviewHeader = useRef<HTMLDivElement>(null);
  const [trackedSection, setCurrentSection] = useState<string | null>(null);
  const currentSection = showingHeld ? heldSegmentId
    : trackedSection && navigationIds.includes(trackedSection) ? trackedSection : navigationIds[0] ?? null;
  useEffect(() => {
    const ids = navigationKey ? navigationKey.split(' ') : [];
    if (ids.length < 2 || ids.includes(heldSegmentId)) return;
    const scrollHost = findReviewScrollHost(reviewBody.current);
    if (!scrollHost) return;
    const scrollTarget: EventTarget = isDocumentScrollHost(scrollHost) ? window : scrollHost;
    let frame = 0;
    const track = () => {
      frame = 0;
      const edge = (reviewHeader.current?.getBoundingClientRect().bottom ?? 0) + 32;
      let current = ids[0]!;
      for (const id of ids) {
        const top = document.getElementById(id)?.getBoundingClientRect().top;
        if (top !== undefined && top <= edge) current = id;
      }
      // A short last section never reaches the header; at the end of the scroll it is the one being read.
      const view = isDocumentScrollHost(scrollHost) ? document.documentElement : scrollHost;
      if (view.scrollTop > 0 && view.scrollTop + view.clientHeight >= view.scrollHeight - 2) current = ids.at(-1)!;
      setCurrentSection(current);
    };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(track); };
    scrollTarget.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      scrollTarget.removeEventListener('scroll', onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [navigationKey]);
  // Choosing Ready or Need a check from the held-only view leaves it first; the jump waits for those sections to render.
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [pendingJump, setPendingJump] = useState<string | null>(null);
  useEffect(() => {
    if (!pendingJump || showingHeld) return;
    setPendingJump(null);
    document.getElementById(pendingJump)?.focus({ preventScroll: true });
    document.getElementById(pendingJump)?.scrollIntoView?.({ block: 'start' });
  }, [pendingJump, showingHeld]);
  const focusSection = (id: string) => {
    const heading = document.getElementById(id);
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView?.({ block: 'start' });
  };
  const sectionLink = (id: string, label: string) => <a aria-current={currentSection === id ? 'location' : undefined} className={REVIEW_SEGMENT} href={`#${id}`} key={id} onClick={event => {
    event.preventDefault();
    setCurrentSection(id);
    if (showingHeld && id !== heldSegmentId) {
      if (busy) return;
      setShowOnly(null);
      setPendingJump(id);
      return;
    }
    focusSection(id === heldSegmentId ? readySection.id : id);
  }}>{label}</a>;
  const smallerResultsToggle = smallerResultSizes.size > 0 ? (
    <button
      className={BUTTON}
      data-project-method-show-smaller-results="true"
      disabled={busy}
      onClick={() => setShowOnly(showingSmallerResults ? null : { kind: 'smaller-results' })}
      type="button"
    >
      {showingSmallerResults ? COPY.undoAllShowAll : COPY.showSmallerResults(smallerResultSizes.size)}
    </button>
  ) : null;
  const showSmallerToggleInBanner = groupResolveNotice?.override === 'smaller-result' && smallerResultSizes.size > 0;
  const workerStatus = useProjectMethodRunWorkerStatus(jobId, !terminal && !showPaused);
  const slowRefId = workerStatus.slowOrdinal === null ? undefined : job?.plan.projectMethod?.targets[workerStatus.slowOrdinal]?.documentRefId
    ?? rows.find(row => row.ordinal === workerStatus.slowOrdinal)?.documentRefId;
  const slowNote = slowRefId ? CONTROL_COPY.stillWorking(refs.get(slowRefId)?.title ?? slowRefId) : null;
  const pausedCompleted = job?.batchSummary?.completed ?? done;
  const pendingRunStatus = runControl.pending ? {
    cancel: CONTROL_COPY.cancelling,
    pause: CONTROL_COPY.pausing,
    checking: CONTROL_COPY.checkingSources(runControl.checking?.done ?? 0, runControl.checking?.total ?? 0),
    resume: CONTROL_COPY.resuming,
  }[runControl.pending] : null;
  const holdNote = storageHeld ? CONTROL_COPY.storageHold : null;
  const withNotes = (status: string) => [status, holdNote, autoResumeNote].filter(Boolean).join(' ');
  const runStatus = pendingRunStatus ?? (showPaused ? withNotes(CONTROL_COPY.pausedProgress(pausedCompleted, total, total - pausedCompleted))
    : terminal ? stopped ? resumeStopped ? withNotes(CONTROL_COPY.stoppedResumable(pausedCompleted, total, total - pausedCompleted))
      : withNotes(COPY.runStopped(done, total, leftToProcess)) : null
    : [total ? COPY.preparing(done, total) : COPY.starting, slowNote].filter(Boolean).join('. '));
  const live = !terminal;
  const runBanner = job && (paused || resumeStopped) ? paused ? 'paused' : 'stopped' : null;
  const liveReasons = useMemo(() => live ? runningHoldReasons(groupNeedCheckRows(allChecks, { lookDefinition })) : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- allChecks is derived from rows each render; rows is the trigger.
    [live, rows, lookDefinition]);
  // Held photos join the strip with their own badge, so a photo the run held is seen while the run is live.
  const runningRecent = live ? rows.filter(row => row.state === 'changed' || row.state === 'needs-check').slice(-RUN_NOW_DONE_SLOTS).reverse().map(row => ({
    id: row.documentRefId, title: refs.get(row.documentRefId)?.title ?? row.documentRefId, thumbnail: refs.get(row.documentRefId)?.thumbnail,
    state: row.state === 'changed' ? 'ready' as const : 'held' as const,
  })) : [];
  // ── 7. Prepared Sections and Review JSX ──────────────────────────────────────
  const holdReadyCard = (card: HTMLElement) => {
    // H mirrors the card's own Hold button, which exists only on a Ready card of a finished run.
    const row = rows.find(candidate => candidate.documentRefId === card.dataset.projectMethodResult);
    if (row?.state !== 'changed' || !terminal || busy) return;
    if (showingHeld) {
      // Bringing a photo back removes its card from this view: hand focus to a neighbour first, so the keys keep working.
      const ids = orderedReadyIdsRef.current, at = ids.indexOf(row.documentRefId);
      const neighbour = ids[at + 1] ?? ids[at - 1];
      if (neighbour) revealPreparedCard(neighbour, true);
    }
    toggleHold(row.ordinal);
  };
  const inspectReadyCard = (card: HTMLElement) => {
    const row = rows.find(candidate => candidate.documentRefId === card.dataset.projectMethodResult);
    if (row?.state === 'changed') inspect(row.ordinal, card);
  };
  const differenceRankings = useMemo(() => new Map(mostDifferentStates ? mostDifferentStates.split(',').map(state => {
    const measuredRows = shownPrepared.flatMap(row => row.state === state ? [{ key: row.ordinal, metrics: resultMetrics.current.get(row) }] : []);
    // With a pin in this section, each row is measured against it instead of the set median.
    return [state, referencePin && pinnedRow?.state === state ? rankResultsAgainst(measuredRows, referencePin.ordinal)
      : { ...rankResults(measuredRows), reference: false }] as const;
  }) : []),
  // eslint-disable-next-line react-hooks/exhaustive-deps -- metricsRevision triggers re-ranking as resultMetrics fills.
  [metricsRevision, mostDifferentStates, pinnedRow?.state, referencePin, shownPrepared]);
  // Visible order: J/K and the roving tab stop step through cards as the section shows them.
  const orderedByState = useMemo(() => {
    const order = (state: 'changed' | 'kept' | 'undone') => {
      const sectionRows = shownPrepared.filter(row => row.state === state);
      const ranking = differenceRankings.get(state);
      const byOrdinal = new Map(sectionRows.map(row => [row.ordinal, row]));
      const ordered = ranking?.ranked ? ranking.order.flatMap(ordinal => byOrdinal.get(ordinal) ?? []) : sectionRows;
      // The Reference tile takes the first cell of its Storefront Grid (a cell, never an overlay).
      const pinned = state !== 'undone' && storefrontSections[state] && referencePin ? byOrdinal.get(referencePin.ordinal) : undefined;
      return pinned ? [pinned, ...ordered.filter(row => row !== pinned)] : ordered;
    };
    return { changed: order('changed'), kept: order('kept'), undone: order('undone') };
  }, [differenceRankings, referencePin, shownPrepared, storefrontSections]);
  const orderedReadyIdsRef = useRef<readonly string[]>([]);
  orderedReadyIdsRef.current = orderedByState.changed.map(row => row.documentRefId);
  const orderedSectionRows = (state: ProjectMethodResultRow['state']) =>
    state === 'changed' ? orderedByState.changed : state === 'kept' ? orderedByState.kept : state === 'undone' ? orderedByState.undone : [];
  const cardActionsRef = useRef({
    toggleHold,
    togglePin,
    keep,
    undo,
    refreshHeadroom,
    checkCapacity,
    onApplyAgain,
    onOpenInEditor,
    onOpenInAsk,
    leaveReady,
  });
  cardActionsRef.current = {
    toggleHold,
    togglePin,
    keep,
    undo,
    refreshHeadroom,
    checkCapacity,
    onApplyAgain,
    onOpenInEditor,
    onOpenInAsk,
    leaveReady,
  };
  const fixesRef = useRef(fixes);
  fixesRef.current = fixes;
  const stableFixes = useMemo<ProjectMethodFixes>(() => ({
    get unreadable() { return fixesRef.current.unreadable; },
    get ledger() { return fixesRef.current.ledger; },
    failed: row => fixesRef.current.failed(row),
    recorded: row => fixesRef.current.recorded(row),
    recordable: row => fixesRef.current.recordable(row),
    begin: (row, kind) => fixesRef.current.begin(row, kind),
    answer: (row, kind) => fixesRef.current.answer(row, kind),
    clear: row => fixesRef.current.clear(row),
  }), []);
  const handleToggleHoldCard = useCallback((ordinal: number) => cardActionsRef.current.toggleHold(ordinal), []);
  const handleTogglePinCard = useCallback((row: ProjectMethodResultRow) => cardActionsRef.current.togglePin(row), []);
  const handleKeepCard = useCallback((ordinal: number, opener: HTMLButtonElement) => { void cardActionsRef.current.keep([ordinal], 'card', opener); }, []);
  const handleUndoCard = useCallback((ordinal: number, opener: HTMLButtonElement) => { void cardActionsRef.current.undo(ordinal, opener); }, []);
  const handleCheckAgainCard = useCallback((ordinal: number) => {
    cardActionsRef.current.refreshHeadroom();
    cardActionsRef.current.checkCapacity([ordinal]);
  }, []);
  const handleApplyAgainCard = useCallback((documentRefId: string, undoneOperationId: string) => {
    cardActionsRef.current.onApplyAgain?.(documentRefId, undoneOperationId);
  }, []);
  const handleOpenInEditorCard = useCallback((documentRefId: string, opener: HTMLButtonElement) => {
    cardActionsRef.current.onOpenInEditor?.(documentRefId, opener);
  }, []);
  const handleOpenInAskCard = useCallback((documentRefId: string) => {
    cardActionsRef.current.onOpenInAsk?.(documentRefId);
  }, []);
  const handleSetAsideFixCard = useCallback((fixed: ProjectMethodResultRow) => cardActionsRef.current.leaveReady(fixed), []);
  const differenceStatus = (state: ProjectMethodResultRow['state'], total: number) => {
    const ranking = differenceRankings.get(state);
    if (!ranking) return null;
    if (ranking.measured < total) return REVIEW_COPY.differenceChecked(ranking.measured, total);
    return [ranking.comparable < RESULT_DIFFERENCE_MIN_ROWS ? REVIEW_COPY.differenceTooFew
      : ranking.flagged ? REVIEW_COPY.differenceFound(ranking.flagged, total) : REVIEW_COPY.differenceNone(ranking.comparable),
    ...ranking.unreadable ? [REVIEW_COPY.differenceUnreadable(ranking.unreadable)] : []].join(' · ');
  };
  // Ready tiles Most Different First flagged once the whole section is measured, still unheld and holdable.
  const differingToHold = (state: ProjectMethodResultRow['state'], sectionRows: readonly ProjectMethodResultRow[]) => {
    const ranking = differenceRankings.get(state);
    if (state !== 'changed' || !terminal || !ranking || ranking.measured < sectionRows.length) return [];
    const readyOrdinals = new Set(sectionRows.flatMap(row => row.state === 'changed' ? [row.ordinal] : []));
    return [...ranking.results.keys()].filter(ordinal => readyOrdinals.has(ordinal) && !held.has(ordinal) && Boolean(targets?.[ordinal]?.documentRefId));
  };
  const holdDiffering = (ordinals: readonly number[]) => {
    // Another tab can finish saving a Hold after this Review ranked the section, as Keep All Ready re-reads.
    const saved = loadHoldsWithAsides(project, jobId, ordinal => targets?.[ordinal]?.documentRefId);
    setHolds(current => current.unreadable === !saved.ok ? current : { ...current, unreadable: !saved.ok });
    if (!saved.ok) return;
    for (const ordinal of ordinals) {
      const documentRefId = targets?.[ordinal]?.documentRefId;
      if (documentRefId && saved.holds.get(ordinal) !== documentRefId) changeHold(ordinal, documentRefId, true);
    }
  };
  // Kept tiles Most Different First flagged once the whole Kept section is measured; each goes through the card's own Undo.
  const differingToUndo = (state: ProjectMethodResultRow['state'], sectionRows: readonly ProjectMethodResultRow[]) => {
    const ranking = differenceRankings.get(state);
    if (state !== 'kept' || !terminal || !actions || !ranking || ranking.measured < sectionRows.length) return [];
    const keptRows = new Set(sectionRows.flatMap(row => row.state === 'kept' ? [row.ordinal] : []));
    return [...ranking.results.keys()].filter(ordinal => keptRows.has(ordinal)).sort((a, b) => a - b);
  };
  const differenceOf = (state: ProjectMethodResultRow['state'], ordinal: number) => {
    const ranking = differenceRankings.get(state);
    const reason = ranking?.results.get(ordinal)?.reason;
    return reason ? ranking.reference ? referenceDifferenceLine(reason) : differenceLine(reason) : null;
  };
  const sectionRefIds = (state: ProjectMethodResultRow['state']) => orderedSectionRows(state).map(row => row.documentRefId);
  // One tab stop per results section, so the footer stays a few Tabs away however many photos there are.
  const roving = {
    changed: useRovingResultSection(sectionRefIds('changed')),
    kept: useRovingResultSection(sectionRefIds('kept')),
    undone: useRovingResultSection(sectionRefIds('undone')),
  };
  const readyInHeader = navigationShown && !runBanner && shownPrepared.some(row => row.state === 'changed');
  // `split` is the sticky header: Logo Detail and Storefront Grid stay on its first row, and the controls that only
  // exist while Storefront Grid is pressed go to a second row. A section's own toolbar keeps them in one row.
  // Tiles are far shorter than cards, so the same scroll offset is another photo: stay with the one being looked at.
  const gridAnchor = useRef<string | null>(null);
  const firstCardInView = (state: ProjectMethodResultRow['state']): string | null => {
    const edge = reviewHeader.current?.getBoundingClientRect().bottom ?? 0;
    const cards = [...reviewBody.current?.querySelectorAll<HTMLElement>(`[data-project-method-result-state="${state}"]`) ?? []];
    if (!cards[0] || cards[0].getBoundingClientRect().top >= edge) return null;
    return cards.find(card => card.getBoundingClientRect().bottom > edge + 32)?.dataset.projectMethodResult ?? null;
  };
  useLayoutEffect(() => {
    const anchor = gridAnchor.current;
    gridAnchor.current = null;
    if (!anchor) return;
    const frame = requestAnimationFrame(() => { revealPreparedCard(anchor, false); });
    return () => cancelAnimationFrame(frame);
  }, [revealPreparedCard, storefrontSections]);
  const sectionViewControls = (state: ProjectMethodResultRow['state'], sectionRows: readonly ProjectMethodResultRow[], split = false) => {
    const sectionView = sectionComparisonViews[state];
    const storefront = state === 'undone' ? undefined : storefrontSections[state];
    const differing = storefront?.mostDifferent ? differingToHold(state, sectionRows) : [];
    const differingKept = storefront?.mostDifferent ? differingToUndo(state, sectionRows) : [];
    const showLogoChoice = sectionRows.some(row => row.markAction === 'replaced' || (previews.get(row.ordinal)?.key === comparisonKey(row) && previews.get(row.ordinal)?.pixels?.logo));
    const storefrontToggle = <button aria-pressed={Boolean(storefront)} className={GHOST_TOGGLE} type="button" data-testid="drive-review-storefront-toggle"
      onClick={() => {
        gridAnchor.current = firstCardInView(state);
        setStorefrontSections(current => ({ ...current, [state]: current[state] ? undefined : { guides: false } }));
      }}>
      {REVIEW_COPY.storefrontGrid}
    </button>;
    const logoButton = showLogoChoice ? <button aria-pressed={sectionView?.view === 'logo'} className={GHOST_TOGGLE}
      onClick={() => setSectionComparisonViews(current => ({
        ...current,
        [state]: { view: current[state]?.view === 'logo' ? 'whole' : 'logo' },
      }))}
      type="button">{COPY.sectionLogoDetail}</button> : null;
    const storefrontButton = state !== 'undone'
      ? (state === 'changed' ? <Tooltip content={KEYS_COPY.readyKeys} side="bottom">{storefrontToggle}</Tooltip> : storefrontToggle) : null;
    const extras = state !== 'undone' ? <>
        {storefront && lookGuides ? <button aria-pressed={storefront.guides} className={GHOST_TOGGLE} type="button"
          onClick={() => setStorefrontSections(current => ({ ...current, [state]: { ...current[state], guides: !current[state]?.guides } }))}>
          {REVIEW_COPY.guides}
        </button> : null}
        {storefront ? <button aria-pressed={Boolean(storefront.mostDifferent)} className={GHOST_TOGGLE} type="button" data-project-method-most-different="true"
          disabled={sectionRows.length < RESULT_DIFFERENCE_MIN_ROWS} title={sectionRows.length < RESULT_DIFFERENCE_MIN_ROWS ? REVIEW_COPY.mostDifferentNeedsThree : undefined}
          onClick={() => setStorefrontSections(current => ({ ...current, [state]: { guides: current[state]?.guides ?? false, mostDifferent: !current[state]?.mostDifferent } }))}>
          {REVIEW_COPY.mostDifferentFirst}
        </button> : null}
        {storefront?.mostDifferent ? <span className="text-[11px] text-secondary" data-project-method-difference-status="true" role="status">{differenceStatus(state, sectionRows.length)}</span> : null}
        {storefront?.mostDifferent && differing.length > 0 ? <button className={GHOST} type="button" data-project-method-hold-differing="true"
          disabled={busy} onClick={() => holdDiffering(differing)}>{REVIEW_COPY.holdDiffering(differing.length)}</button> : null}
        {differingKept.length > 0 ? <button className={GHOST} type="button" data-project-method-undo-differing="true"
          disabled={busy} onClick={() => void undoAll(differingKept, { dialog: false })}>{REVIEW_COPY.undoDiffering(differingKept.length)}</button> : null}
      </> : null;
    if (split) return {
      main: <div className="ml-auto flex items-center gap-1">{logoButton}{storefrontButton}</div>,
      extra: storefront ? <div className="flex h-7 basis-full items-center gap-1" data-project-method-review-header-extras="true">{extras}</div> : null,
    };
    return <div className="ml-auto flex items-center gap-1">{logoButton}{storefrontButton}{extras}</div>;
  };
  const headerControls = readyInHeader ? sectionViewControls('changed', shownPrepared.filter(row => row.state === 'changed'), true) as { main: ReactNode; extra: ReactNode } : null;
  const renderPreparedSection = (section: typeof sections[number]) => {
    const { active: rovingActive, onFocus: trackActiveCard, tabIndex: cardTabIndex } = roving[section.state];
    const sectionRows = orderedSectionRows(section.state);
    if (!sectionRows.length) return null;
    const sectionView = sectionComparisonViews[section.state];
    const storefront = section.state === 'undone' ? undefined : storefrontSections[section.state];
    // Ready's own heading row folds into the review header: the strip already names it, and its view toggles sit at the right.
    const inHeader = section.state === 'changed' && readyInHeader;
    // The shortcut hint stays the section's description; on screen it lives in the Storefront Grid tooltip.
    // `relative` keeps Ready's visually hidden heading inside the scroller, so the strip can scroll back to it.
    return <section aria-labelledby={section.id} aria-describedby={section.state === 'changed' ? 'method-review-ready-keys' : undefined} className="relative grid gap-2 [&>#method-review-ready-keys]:sr-only" key={section.state}>
      <div className={inHeader ? 'contents' : 'flex flex-wrap items-center justify-between gap-2'}>
        <h4 className={`${inHeader ? 'sr-only ' : ''}scroll-mt-16 text-[13px] font-semibold text-primary`} id={section.id} onKeyDown={event => enterFirstCard(event, () => revealPreparedCard(sectionRows[0]!.documentRefId, true))}
          ref={initialSection === 'ready' && section === firstResultSection ? setSectionTarget : undefined} tabIndex={-1}>
          {section.heading === null ? keptLabel(sectionRows) : REVIEW_COPY.withHeld(section.heading(sectionRows.length - heldReady(sectionRows)), heldReady(sectionRows))}
        </h4>
        {inHeader ? null : sectionViewControls(section.state, sectionRows) as ReactNode}
      </div>
      {section.state === 'changed' ? <p className="text-[11px] text-secondary" id="method-review-ready-keys">{KEYS_COPY.readyKeys}</p> : null}
      <WindowedPreparedList
        state={section.state}
        sectionRows={sectionRows}
        storefront={Boolean(storefront)}
        rovingActive={rovingActive}
        rovingTabIndex={cardTabIndex}
        onFocus={trackActiveCard}
        reviewHeaderRef={reviewHeader}
        registerReveal={registerPreparedReveal}
        onKeyDown={activeInspectorOrdinal === null ? (event, reveal) => stepReadyCard(
          event,
          section.state === 'changed' ? holdReadyCard : undefined,
          section.state === 'changed' ? inspectReadyCard : undefined,
          section.state === 'changed' && terminal ? openProjectMethodFixMenu : undefined,
          sectionRows,
          reveal,
        ) : undefined}
        renderRow={(row, tab, onHeightMeasured, position) => {
          const photo = refs.get(row.documentRefId);
          const title = photo?.title ?? row.documentRefId;
          const refusal = refusals.get(row.ordinal);
          const checking = row.state === 'changed' ? awaitingCapacity(row.ordinal) : checkingUndone.has(row.ordinal);
          const storedMessage = messageForRow(messages, row);
          const estimate = keepChecks.get(row.ordinal);
          const quotaDetail = messageForRow(messages, row, true)
            ?? (refusal === 'keep-storage' && typeof estimate === 'number' && availableBytes != null && estimate > availableBytes
              ? storageFullMessage(STORAGE_FULL_OPERATION.keep, estimate, availableBytes) : undefined);
          const redone = readyUndone.has(row.ordinal) && undoneEditorStates.get(row.ordinal) === 'redone';
          return <PreparedResultCard
            key={row.ordinal}
            row={row}
            title={title}
            photo={photo}
            storefront={storefront}
            sectionView={sectionView}
            previewEntry={previews.get(row.ordinal)}
            held={row.state === 'changed' && held.has(row.ordinal)}
            pinnedRef={referencePin?.ordinal === row.ordinal}
            difference={differenceOf(section.state, row.ordinal)}
            refusal={refusal}
            checking={checking}
            storedMessage={storedMessage}
            quotaDetail={quotaDetail}
            redone={redone}
            readyUndone={readyUndone.has(row.ordinal)}
            checkingUndone={checkingUndone.has(row.ordinal)}
            smallerSize={smallerResultSizes.get(row.ordinal)}
            tabIndex={tab}
            busy={busy}
            terminal={terminal}
            staleLook={staleLook}
            checkingLookVersion={checkingLookVersion}
            allowRerun={allowRerun}
            hasActions={Boolean(actions)}
            hasOpenInEditor={Boolean(onOpenInEditor)}
            hasApplyAgain={Boolean(onApplyAgain)}
            lookBackdrop={lookBackdrop}
            lookGuides={lookGuides}
            connected={connected}
            fixes={stableFixes}
            fixRecorded={fixes.recorded(row)}
            fixFailed={fixes.failed(row)}
            fixRecordable={fixes.recordable(row)}
            fixUnreadable={fixes.unreadable}
            operationPinned={Boolean(operationPins?.has(row.ordinal))}
            onVisible={onVisible}
            observeSeen={section.state === 'changed' ? observeReadySeen : undefined}
            onSeen={section.state === 'changed' ? markReadySeen : undefined}
            onHeightMeasured={onHeightMeasured}
            position={position}
            onInspect={inspect}
            onToggleHold={handleToggleHoldCard}
            onTogglePin={handleTogglePinCard}
            onKeepCard={handleKeepCard}
            onUndoCard={handleUndoCard}
            onCheckAgain={handleCheckAgainCard}
            onApplyAgainCard={handleApplyAgainCard}
            onOpenInEditorCard={handleOpenInEditorCard}
            onOpenInAskCard={onOpenInAsk ? handleOpenInAskCard : undefined}
            onSetAsideFix={handleSetAsideFixCard}
          />;
        }}
      />
    </section>;
  };
  // One reason for every busy-disabled More item; "press Stop" only when the footer shows a Stop.
  const disabledReason = !activity ? undefined : activity.kind === 'keep' ? activity.total > 1 ? REVIEW_COPY.busyReason.keep : REVIEW_COPY.busyReason.keepOne
    : activity.kind === 'undo-all' ? activity.stoppable ? REVIEW_COPY.busyReason.undoAll : REVIEW_COPY.busyReason.undo
      : activity.kind === 'undo' ? REVIEW_COPY.busyReason.undo : activity.kind === 'group-resolve' ? REVIEW_COPY.busyReason.groupResolve : REVIEW_COPY.busyReason.saveLook;
  const moreItems: LookResultsReviewMoreItem[] = [
    // Proof Sheet leads More so the footer holds only More, Done or Close Review, and Keep All Ready.
    ...(terminal && (kept > 0 || changed.length > 0) ? [{ key: 'proof-sheet', label: PROOF_SHEET_COPY.launch, disabled: busy, disabledReason,
      hook: { 'data-project-method-proof-sheet': 'true' }, onSelect: () => setProofSheetOpen(true) }] : []),
    ...(terminal && unusualOrdinals.size > 0 && !showingUnusual ? [{ key: 'unusual', label: REVIEW_COPY.showUnusual(unusualOrdinals.size), disabled: busy, disabledReason,
      hook: { 'data-project-method-show-unusual': 'true' }, onSelect: () => setShowOnly({ kind: 'unusual' }) }] : []),
    ...(showKeepAllReady && unseenPassing.length > 0 && !showingUnseen ? [{ key: 'unseen', label: REVIEW_COPY.showUnseen, help: REVIEW_COPY.notYetSeen(unseenPassing.length), disabled: busy, disabledReason,
      hook: { 'data-project-method-show-unseen': 'true' }, onSelect: () => setShowOnly({ kind: 'unseen', ordinals: new Set(unseenPassing) }) }] : []),
    ...(terminal && heldIds.length > 0 && onSelectInProject ? [{ key: 'select-held', label: REVIEW_COPY.selectHeldInProject, disabled: busy, disabledReason,
      hook: { 'data-project-method-select-held': 'true' }, onSelect: () => onSelectInProject(heldIds) }] : []),
    ...(terminal && allowRerun && heldIds.length >= 3 && onTryGroupAgain ? [{ key: 'try-held', label: REVIEW_COPY.tryHeldAgain, disabled: busy, disabledReason,
      hook: { 'data-project-method-try-held': 'true' }, onSelect: () => onTryGroupAgain(heldIds) }] : []),
    ...(terminal && actions && keptOrdinals.length > 0 ? [{ key: 'undo-all-kept', label: COPY.undoAllKept(keptOrdinals.length), disabled: busy, disabledReason,
      hook: { 'data-project-method-undo-all-kept': 'true' }, onSelect: () => setUndoAllPhase({ kind: 'confirm', count: keptOrdinals.length }) }] : []),
    ...(terminal && firstNotKeptRef ? [{ key: 'show-result', label: singleKeepFailure ? COPY.showSingleKeepResult : COPY.showBulkKeepResult, disabled: busy, disabledReason,
      hook: { 'data-project-method-show-keep-result': 'true' }, onSelect: showKeepResult }] : []),
    ...(terminal && keptIds.length > 0 && onExportKept && !exportKeptPrimary ? [{ key: 'export-kept', label: COPY.exportKept, disabled: busy, disabledReason,
      hook: { 'data-project-method-export-kept': 'true' }, onSelect: () => onExportKept(keptIds, lookName, hasTransparency) }] : []),
    ...(terminal && deliveryTerminal && lookName && onExportReviewed && (keptIds.length > 0 || originalIds.length > 0) ? [{ key: 'export-reviewed', label: GROUP_DECISION_COPY.exportReviewed, disabled: busy, disabledReason,
      hook: { 'data-project-method-export-reviewed': 'true' }, onSelect: () => onExportReviewed([...new Set(keptIds)], originalIds, lookName, hasTransparency) }] : []),
    ...(showKeepAgain && showKeepAllReady ? [{ key: 'keep-again', label: COPY.keepAgain(repeatOperations.size), disabled: busy || checkingLookVersion, disabledReason: disabledReason ?? (checkingLookVersion ? REVIEW_COPY.checkingLookReason : undefined),
      hook: { 'data-project-method-keep-again': 'true' }, onSelect: () => void keep([...repeatOperations.keys()], { undoneOperations: repeatOperations }, undefined) }] : []),
    ...(showingHeld || showingUnusual || showingUnseen ? [{ key: 'show-all', label: COPY.undoAllShowAll, disabled: busy, disabledReason,
      hook: { 'data-project-method-show-all': 'true' }, onSelect: () => setShowOnly(null) }] : []),
    ...(allowRerun && terminal && !staleLook && onChangeSettings ? [{ key: 'rerun', label: COPY.changeSettings, help: COPY.changeSettingsHelp, disabled: busy, disabledReason,
      hook: { 'data-project-method-change-settings': 'true' }, onSelect: onChangeSettings }] : []),
  ];
  const sizeMeta = profile ? smallerResultSizes.size > 0
    ? COPY.mixedResultSize(profile.width, profile.height, smallerResultSizes.size)
    : REVIEW_COPY.resultSizeMeta(profile.width, profile.height) : null;
  return <section aria-labelledby="project-method-review-title" className="grid gap-4" data-project-method-review={showPaused ? 'paused' : terminal && !cancelling ? 'ready' : 'running'} ref={reviewBody}
    onKeyDown={event => {
      // "?" opens the keyboard sheet from anywhere in Review's own body; dialogs inside or portalled out of it keep their keys.
      if (event.key !== '?' || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.nativeEvent.isComposing
        || !terminal || runBanner || activeInspectorOrdinal !== null || !(event.target instanceof Element)
        || !reviewBody.current?.contains(event.target)
        || event.target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]')) return;
      const nestedDialog = event.target.closest('[role="dialog"], [role="alertdialog"]');
      if (nestedDialog && reviewBody.current.contains(nestedDialog)) return;
      event.preventDefault();
      setShortcutsOpen(true);
    }}>
    {/* Header: title and size, the section strip, and Ready's view toggles on one row; Storefront Grid's own controls on a second. A paused or stopped run pins its status
        and Resume above the results instead, so opening at Ready never scrolls them away. The same elements stay mounted
        across Pause and Resume, which keeps the status element's focus. */}
    <div className={`${HEADER_FADE} ${runBanner ? 'sticky -top-4 z-10 grid gap-2 border-b border-border bg-elevated py-2'
      : 'sticky -top-4 z-10 flex min-h-12 flex-wrap items-center gap-x-4 gap-y-2 border-b border-border bg-elevated py-2'}`}
      data-project-method-review-header="true" data-project-method-run-banner={runBanner ?? undefined} ref={reviewHeader}>
    <div className={runBanner ? 'flex flex-wrap items-center gap-2 rounded bg-panel-raised px-3 py-2' : 'flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1'}>
      <h3 className="focus-ring rounded text-[15px] font-semibold text-primary" data-project-method-step-heading id="project-method-review-title" ref={initialSection === 'progress' ? setSectionTarget : undefined} tabIndex={-1}>{REVIEW_COPY.title}</h3>
      {sizeMeta ? <p className="text-[11px] tabular-nums text-secondary" data-project-method-result-size="true">{sizeMeta}</p> : null}
      {!showSmallerToggleInBanner ? smallerResultsToggle : null}
      {runStatus ? <p className={`focus-ring rounded text-[12px] ${runBanner ? 'text-primary' : 'text-secondary'}`} ref={bindRunStatus} role="status" tabIndex={-1}>{runStatus}</p> : null}
      {storageRelease.message ? <p className="text-[12px] text-secondary" data-project-method-storage-release-status="true" role="status">{storageRelease.message}</p> : null}
      {runRestIds.length ? <button className={BUTTON} data-project-method-run-rest="true" disabled={busy} onClick={() => onRunRest?.(runRestIds)}
        title={REVIEW_COPY.runRestHelp} type="button">{REVIEW_COPY.runRest(runRestIds.length)}</button> : null}
      {runBanner ? <div className="ml-auto flex flex-wrap items-center gap-2">
        {storageHeld && storageRelease.offer ? <button className={BUTTON} data-project-method-free-stopped-runs="true"
          disabled={busy || storageRelease.offer.pending} onClick={storageRelease.offer.onFree} title={RELEASE_COPY.freeHelp} type="button">
          <SteadyLabel busy={storageRelease.offer.pending} rest={RELEASE_COPY.free(storageRelease.offer.bytes, storageRelease.offer.runs)} working={RELEASE_COPY.freeing} />
        </button> : null}
        {runControlMode ? <button className={PRIMARY} disabled={runControl.pending !== null}
          onClick={event => requestRunControl(runControlMode, event.currentTarget)} ref={runControlButton} type="button">
          {pendingRunStatus ?? CONTROL_COPY.resume}
        </button> : null}
      </div> : null}
      {storageHeld ? <ProjectMethodStorageReportDetails className="w-full min-w-0" refreshKey={storageReportRefreshKey} /> : null}
    </div>
    {navigationShown ? <nav aria-label={REVIEW_COPY.navigation} className="flex min-w-0 flex-wrap items-center gap-2" data-project-method-review-navigation="true">
      {navigationIds.length > 0 ? <div className={REVIEW_SEGMENTS}>
        {readySection.count > 0 ? sectionLink(readySection.id, readySection.label) : null}
        {checks.length > 0 ? sectionLink('method-review-checks', REVIEW_COPY.checks(checks.length)) : null}
        {resolvedCount > 0 && !showingHeld ? sectionLink('method-review-resolved', GROUP_DECISION_COPY.goToResolved) : null}
        {showingHeld ? sectionLink(heldSegmentId, REVIEW_COPY.heldSegment(held.size))
          : otherSections.filter(section => section.count > 0).map(section => sectionLink(section.id, section.label))}
      </div> : null}
      {held.size > 0 && !showingHeld ? <a aria-disabled={busy || undefined} className={`${GHOST}${busy ? ' pointer-events-none opacity-dim' : ''}`} data-project-method-nav-show-held="true" href={`#${readySection.id}`} onClick={event => {
        event.preventDefault();
        if (busy) return;
        setShowOnly({ kind: 'held' });
        focusSection(readySection.id);
      }}>{REVIEW_COPY.showHeld(held.size)}</a> : null}
    </nav> : null}
    {headerControls?.main}
    {terminal && !runBanner ? <div className={readyInHeader ? undefined : 'ml-auto'}>
      <LookResultsReviewShortcuts onOpenChange={setShortcutsOpen} open={shortcutsOpen} />
    </div> : null}
    {headerControls?.extra}
    </div>
    {stepActivityParts.length > 0 ? (
      <p className="text-[12px] text-secondary" data-project-method-step-activity="true">
        {COPY.reviewStepActivity(stepActivityParts)}
      </p>
    ) : null}
    {noSharedLogoLearned ? <p className="text-[12px] text-secondary" data-project-method-no-shared-logo="true" role="status">{COPY.reviewNoSharedLogoLearned}</p> : null}
    <ObjectModelNeedLine need={modelNeed} />
    {terminal && modelNeed.photos === 0 ? <ObjectModelRunLine projectId={project.id} jobId={jobId} held={checks} /> : null}
    {groupResolveNotice ? (
      <div className="scroll-mt-16 flex flex-wrap items-center gap-2 rounded bg-panel-raised px-3 py-2 text-[12px]" data-project-method-group-resolve-banner="true" role="status"
        ref={smallerResultsNotice} tabIndex={groupResolveNotice.override === 'smaller-result' ? -1 : undefined}>
        <span className="text-primary">
          {isMarginTextReviewOverride(groupResolveNotice.override)
            ? COPY.marginTextResolvedSummary(groupResolveNotice.promoted, groupResolveNotice.total)
            : groupResolveNotice.override === 'smaller-result'
              ? COPY.smallerResultsSummary(groupResolveNotice.promoted, groupResolveNotice.total)
              : COPY.keepOwnSizeSummary(groupResolveNotice.promoted, groupResolveNotice.total)}
          {noDraftLine(groupResolveNotice.override, groupResolveNotice.promoted, groupResolveNotice.total, groupResolveNotice.why)}
        </span>
        {showSmallerToggleInBanner ? smallerResultsToggle : null}
        {canSaveMarginTextToLook && groupResolveNotice.saveState === 'idle' ? (
          <button
            className={BUTTON}
            data-project-method-save-margin-text="true"
            disabled={busy}
            onClick={() => void saveMarginTextToLook()}
            type="button"
          >
            {COPY.useMarginTextForLook}
          </button>
        ) : null}
        {groupResolveNotice.saveState === 'saving' ? (
          <span className="text-secondary">{COPY.savingMarginTextForLook}</span>
        ) : groupResolveNotice.saveState === 'saved' && groupResolveNotice.savedName && groupResolveNotice.savedVersion ? (
          <span className="text-secondary">{COPY.savedMarginTextForLook(groupResolveNotice.savedName, groupResolveNotice.savedVersion)}</span>
        ) : groupResolveNotice.saveState === 'failed' ? (
          <span className="text-secondary">{COPY.saveMarginTextForLookFailed}</span>
        ) : null}
      </div>
    ) : null}
    {staleLook ? <div
      className="flex flex-wrap items-center gap-2 rounded bg-panel-raised px-3 py-2"
      data-project-method-stale-banner={staleBecauseStepsChanged ? 'steps-changed' : 'look-stale'}
      ref={initialSection === 'checks' && !checks.length ? setSectionTarget : undefined}
      tabIndex={-1}
    >
      <p className="text-[12px] text-secondary" role="status">
        {blockedByStaleRun ? COPY.editorUpdatedRun : staleBecauseStepsChanged ? COPY.staleLookSteps : COPY.editorUpdatedLook}
      </p>
      {!allowRerun ? null : staleBecauseStepsChanged && onApplyUpdatedLook ? (
        <button className={PRIMARY} data-project-method-apply-updated-look="true" disabled={busy} onClick={onApplyUpdatedLook} type="button">
          {COPY.applyUpdatedLook}
        </button>
      ) : onRetryStaleLook ? (
        <button className={PRIMARY} disabled={busy} onClick={onRetryStaleLook} type="button">{COPY.retryStaleLook}</button>
      ) : staleLookUnavailable ? (
        <p className="text-[12px] text-secondary">{COPY.retryUnavailable}</p>
      ) : null}
    </div> : null}
    {earlierLookRefused && !staleLook ? <div className="flex flex-wrap items-center gap-2 rounded bg-panel-raised px-3 py-2"
      data-project-method-earlier-look="true">
      <p className="text-[12px] text-secondary" role="status">{COPY.earlierLookBanner}</p>
      {allowRerun && onApplyUpdatedLook ? <button className={PRIMARY} disabled={busy} onClick={onApplyUpdatedLook} type="button">
        {COPY.applyUpdatedLook}</button> : null}
    </div> : null}
    {terminal && !actions && (changed.length > 0 || kept > 0) ? <p className="text-[12px] text-secondary">{COPY.keepUnavailable}</p> : null}
    {undoAllSummary ? <div className="scroll-mt-16 flex flex-wrap items-center gap-2 rounded bg-panel-raised px-3 py-2" data-project-method-undo-all-summary="true">
        <p className="focus-ring scroll-mt-12 rounded text-[12px] tabular-nums text-primary" ref={undoAllSummaryFocus} role="status" tabIndex={-1}>{COPY.undoAllSummary(putBackCount, undoAllSummary.ordinals.length - putBackCount)}</p>
        {showingUndoLeftKept ? <button className={BUTTON} onClick={() => setShowOnly(null)} type="button">{COPY.undoAllShowAll}</button>
          : undoAllSummary.leftKept.size > 0 && putBackCount < undoAllSummary.ordinals.length
            ? <button className={BUTTON} onClick={() => setShowOnly({ kind: 'undo-left-kept', ordinals: undoAllSummary.leftKept })} type="button">{COPY.undoAllShowThose}</button> : null}
      </div> : null}
    {live ? <ProjectMethodRunningView jobId={jobId} photoOf={id => refs.get(id)} projectId={projectId} recent={runningRecent} summary={{
      completed: done, total, ready: readyCount, needsCheck: allChecks.length, holdReasons: liveReasons, retried: workerStatus.retried,
    }} /> : null}
    {referenceCleared && !live ? <p className="text-[11px] text-secondary" data-project-method-reference-cleared="true" role="status">{REVIEW_COPY.referenceCleared}</p> : null}
    {live ? null : renderPreparedSection(readySection)}
    {__AGENTIC_PROVIDERS__ && onTeachStep && terminal && !activeShowOnly ? <ProjectMethodFixLearn busy={busy} jobId={jobId} project={project}
      readyPhotoIds={prepared.map(row => row.documentRefId)} rows={rows} onTeach={(group, readyPhotoIds, opener) => onTeachStep({ group, opener, readyPhotoIds })} /> : null}
    {allChecks.length && !activeShowOnly && !live ? <section aria-labelledby="method-review-checks" className="grid gap-2">
      <h4 className="scroll-mt-16 text-[13px] font-semibold text-primary" id="method-review-checks"
        onKeyDown={event => enterFirstCard(event, () => {
          const first = reviewBody.current?.querySelector<HTMLElement>('[data-project-method-check-groups] [data-project-method-result]');
          if (first) focusProjectMethodResultCard(first);
        })}
        ref={initialSection === 'checks' ? setSectionTarget : undefined} tabIndex={-1}>
        {checks.length > 0 ? COPY.checksSection(checks.length) : GROUP_DECISION_COPY.decisionsSection}
      </h4>
      <ProjectMethodNeedCheckGroups
        busy={busy}
        connected={connected}
        delivery={{ ...answers, scope, partition, readCurrent: readCurrentChecks }}
        enabledCapabilityIds={enabledLatestCapabilityIds}
        jobId={jobId}
        lookDefinition={lookDefinition}
        marginMarkSetDigest={markSetDigest}
        onFindLargerOriginals={groupRows => {
          setLargerOriginalsFiles(groupRows.map(item => {
            const ref = refs.get(item.documentRefId);
            const width = item.failure?.sourceSize?.width ?? ref?.width ?? 0;
            const height = item.failure?.sourceSize?.height ?? ref?.height ?? 0;
            return { id: item.documentRefId, title: ref?.title ?? item.documentRefId, width, height };
          }));
        }}
        onKeepOwnSize={ordinals => void resolveGroup('keep-size', ordinals)}
        onTrySmallerResults={ordinals => void resolveGroup('smaller-result', ordinals)}
        onLeaveOutMarginText={(ordinals, marks) => void resolveMarginText(ordinals, marks)}
        onOpenInAsk={onOpenInAsk ? documentRefId => { if (engineConnected()) onOpenInAsk(documentRefId); } : undefined}
        onOpenInEditor={onOpenInEditor}
        renderFixMenu={fixMenu}
        onRetryChangedPhoto={allowRerun && jobVersion && !staleLook && !checkingLookVersion ? onRetryChangedPhoto : undefined}
        onRetryGroupSameLook={allowRerun && jobVersion && !staleLook && !checkingLookVersion ? onRetryGroupSameLook : undefined}
        onSelectInProject={onSelectInProject}
        onTeachStep={__AGENTIC_PROVIDERS__ && onTeachStep ? (group, opener) => onTeachStep({ group, opener, readyPhotoIds: prepared.map(row => row.documentRefId) }) : undefined}
        onTryGroupAgain={onTryGroupAgain}
        onTurnOffStep={onTurnOffStep}
        parameters={proofParameters}
        project={project}
        registerReveal={registerCheckReveal}
        resolvedId="method-review-resolved"
        rows={allChecks}
        scanMarginMarks={scanReviewMarginMarks}
        storageRelease={storageRelease.offer}
        storageReportRefreshKey={storageReportRefreshKey}
        terminal={terminal}
        turningOffCapabilityId={turningOffCapabilityId}
      />
    </section> : null}
    {live ? null : otherSections.map(renderPreparedSection)}
    {footerHost ? createPortal(<div className="flex w-full flex-wrap items-center gap-x-3 gap-y-2" data-project-method-review-footer="true">
      {runControl.refusal ?? runControl.notice ? <div className="flex w-full flex-wrap items-center gap-2">
        <p className="text-[12px] text-primary" role="status">{runControl.refusal ?? runControl.notice}</p>
        {runControl.grantAccess ? <button className={BUTTON} onClick={() => void runControl.grantAccess?.()} type="button">{CONTROL_COPY.grantAccess}</button> : null}
      </div> : null}
      {/* One row: counts and progress at the left; at the right the few actions, the one primary last. */}
      <div className="flex w-full min-w-0 items-center gap-3">
      {/* Stop Run opens the row and stays mounted across Pause, so a person who moved focus to it keeps it when the run settles. */}
      {job && (live || paused) ? <button className={DANGER_GHOST} data-project-method-run-cancel="true" disabled={cancelling}
        onClick={event => requestRunControl('cancel', event.currentTarget)} type="button"><SteadyLabel busy={cancelling} rest={CONTROL_COPY.cancelRun} working={CONTROL_COPY.cancelling} /></button> : null}
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
        {activity ? <div className="flex flex-wrap items-center gap-2" data-project-method-activity={activity.kind}>
          <span className="focus-ring rounded text-[12px] tabular-nums text-secondary" ref={bindActivityStatus} role="status" tabIndex={-1}>{activity.kind === 'undo'
            ? COPY.undoing
            : activity.kind === 'save-look' ? COPY.savingMarginTextForLook
            : activity.kind === 'group-resolve'
              ? (isMarginTextReviewOverride(activity.override)
                ? COPY.leavingOutMarginText(activity.done, activity.total)
                : activity.override === 'smaller-result'
                  ? COPY.preparingSmallerResults(activity.done, activity.total)
                  : COPY.keepingOwnSize(activity.done, activity.total))
            : activity.kind === 'undo-all' ? activity.stopping ? REVIEW_COPY.undoDifferingStopping : COPY.undoAllProgress(activity.done, activity.total)
              : activity.total === 1 ? COPY.keeping
                : activity.stopping ? COPY.keepStopping : COPY.keepProgress(activity.done, activity.total)}</span>
          {activity.kind === 'keep' && activity.total > 1 ? <>
            <div
              aria-label={COPY.keepProgress(activity.done, activity.total)}
              aria-valuemax={activity.total}
              aria-valuemin={0}
              aria-valuenow={activity.done}
              className="flex items-center"
              data-project-method-keep-progress="true"
              role="progressbar"
            >
              <PhotoArches className="max-w-60" done={activity.done} total={activity.total} />
            </div>
            <button
              className={BUTTON}
              data-project-method-keep-stop="true"
              disabled={activity.stopping}
              onClick={event => {
                focusReviewStatus(event.currentTarget);
                if (keepOutlivesReview.current) stopCatalogueKeepAll(project.id); else keepAbort.current?.abort();
                setActivity(current => current?.kind === 'keep' ? { ...current, stopping: true } : current);
              }}
              ref={bindKeepStop}
              type="button"
            >
              {COPY.keepStop}
            </button>
          </> : null}
          {/* Same flag as the Undo Every Keep dialog's Stop: the photo in flight finishes, no further photo is undone. */}
          {activity.kind === 'undo-all' && activity.stoppable ? <button className={BUTTON} data-project-method-undo-differing-stop="true"
            disabled={activity.stopping} type="button" onClick={event => {
              focusReviewStatus(event.currentTarget);
              stopUndoAll.current = true;
              setActivity(current => current?.kind === 'undo-all' ? { ...current, stopping: true } : current);
            }}>{REVIEW_COPY.undoDifferingStop}</button> : null}
        </div> : null}
        {!activity && undoAllSummary?.stopped ? <p className="text-[12px] tabular-nums text-primary" data-project-method-undo-differing-stopped="true" role="status">
          {REVIEW_COPY.undoDifferingStopped(putBackCount, undoAllSummary.ordinals.length - putBackCount)}
        </p> : null}
        {/* One status line, 12 px at full contrast: kept, held and need-a-check read as one sentence. */}
        {terminal && !(paused && keptCounts.total === 0) && activity?.kind !== 'keep' ? <p className="focus-ring rounded text-[12px] tabular-nums text-primary" id="method-review-keep-status" ref={bindReviewKeepStatus} role="status" tabIndex={-1}>
          {keepStatus}
        </p> : null}
        {terminal && spaceExcluded > 0 ? <p className="text-[12px] text-secondary" role="status">{COPY.bulkStorageFit(passing.length, passing.length + spaceExcluded)}</p> : null}
        {holds.unreadable ? <p className="text-[12px] text-primary" role="status">{REVIEW_COPY.holdsUnreadable}</p> : null}
        {unsavedHolds.size > 0 ? <p className="text-[12px] text-primary" role="status">{REVIEW_COPY.holdNotSaved}</p> : null}
        {/* The not-yet-seen rule is Keep All Ready's description and tooltip, not a line of its own. */}
        {showKeepAllReady && unseenPassing.length > 0 ? (
          <span className="sr-only" id="method-review-unseen-status">{REVIEW_COPY.notYetSeen(unseenPassing.length)}</span>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-2" onPointerEnter={exportKeptHeld.enter} onPointerLeave={exportKeptHeld.leave}>
        <LookResultsReviewMoreMenu items={moreItems} />
        {/* Pause sits beside the forward action; Stop Run is at the far left of the row, never next to it. */}
        {job && live && runControlMode ? <button className={BUTTON} disabled={runControl.pending !== null}
          onClick={event => requestRunControl(runControlMode, event.currentTarget)} ref={runControlButton} type="button">
          {pendingRunStatus ?? CONTROL_COPY.pause}
        </button> : null}
        <button className={doneIsPrimary || live ? PRIMARY : BUTTON} disabled={busy} onClick={onDone} type="button">
          {live ? RUNNING_COPY.runInBackground : unresolved > 0 ? REVIEW_COPY.closeReview : COPY.done}
        </button>
        {showKeepAllReady ? (() => {
          const keepAll = <button aria-describedby={unseenPassing.length > 0 ? 'method-review-unseen-status' : undefined} className={PRIMARY}
            disabled={busy || bandKeeping !== null || checkingLookVersion || keepPassingCount === 0 || awaitingBulkCapacity}
            {...busyRefusal(footerHeld, event => keepAllReady(event.currentTarget))} type="button">
            {bandKeeping && !busy ? PROJECT_STATUS_BAND_COPY.keeping(bandKeeping.done, bandKeeping.total) : COPY.keepPassing(keepPassingCount)}
          </button>;
          return unseenPassing.length > 0 ? <Tooltip content={REVIEW_COPY.notYetSeen(unseenPassing.length)} side="top">{keepAll}</Tooltip> : keepAll;
        })() : showKeepAgain ? <button className={exportKeptPrimary ? BUTTON : PRIMARY} disabled={busy || checkingLookVersion}
          {...busyRefusal(footerHeld, event => void keep([...repeatOperations.keys()], { undoneOperations: repeatOperations }, event.currentTarget))} type="button">
          {COPY.keepAgain(repeatOperations.size)}
        </button> : null}
        {exportKeptPrimary && onExportKept ? <button className={PRIMARY} data-project-method-export-kept-primary="true" disabled={busy}
          {...busyRefusal(exportKeptHeld.held || footerHeld, () => onExportKept(keptIds, lookName, hasTransparency))} type="button">{COPY.exportKept}</button> : null}
      </div>
      </div>
    </div>, footerHost) : null}
    {undoAllPhase ? <ProjectMethodUndoAllDialog phase={undoAllPhase} onConfirm={() => void undoAll(keptOrdinals)}
      returnFocusFallback={() => undoAllSummaryFocus.current ?? reviewKeepStatus.current ?? runStatusRef.current}
      onStop={() => {
        stopUndoAll.current = true;
        setUndoAllPhase(phase => phase?.kind === 'running' ? { ...phase, stopping: true } : phase);
      }}
      onClose={() => {
        if (undoAllPhase.kind === 'running') stopUndoAll.current = true;
        setUndoAllPhase(null);
      }} /> : null}
    {activeInspectorOrdinal !== null ? (() => {
      // The order on screen, so J and K here step through the same photos as in the list.
      const readyRows = orderedByState.changed;
      const index = readyRows.findIndex(row => row.ordinal === activeInspectorOrdinal);
      const active = readyRows[index];
      const keeping = activity?.kind === 'keep';
      const activeRow = active ?? (keeping ? rows.find(row => row.ordinal === activeInspectorOrdinal) : undefined);
      // A photo that left Ready (it failed the full-size check, or was brought back from the set-aside view) keeps its name and its place.
      const shownRow = activeRow ?? rows.find(row => row.ordinal === activeInspectorOrdinal);
      const shownTitle = shownRow ? refs.get(shownRow.documentRefId)?.title ?? shownRow.documentRefId : '';
      if (active) lastInspectorIndex.current = index;
      const place = lastInspectorIndex.current;
      const previous = readyRows[place - 1], next = readyRows[active ? place + 1 : place];
      const refusal = active ? refusals.get(active.ordinal) : undefined;
      const stored = active ? messageForRow(messages, active) : undefined;
      const notice = busy ? null
        : active ? messageForRow(messages, active, true) ?? (isProjectPhotoConflictMessage(stored ?? null) ? stored
          : refusal === 'stale-source' ? COPY.stalePhoto : refusal ? COPY.keepOutcome[refusal] : stored)
          : shownRow?.state === 'needs-check' ? COPY.singleKeepCheckFailed(shownTitle, shownRow.reason) : null;
      const pageInspector = (row: ProjectMethodResultRow) => {
        lastInspectorRefId.current = row.documentRefId;
        setActiveInspectorOrdinal(row.ordinal);
      };
      const keepFromInspector = (ordinal: number) => {
        // Move to a photo still waiting for a decision; a set-aside one would be kept by the next Enter.
        const undecided = (row: ProjectMethodResultRow) => showingHeld || !held.has(row.ordinal);
        const nextRow = readyRows.slice(index + 1).find(undecided) ?? readyRows.slice(0, Math.max(0, index)).reverse().find(undecided) ?? null;
        void keep([ordinal], 'card', undefined, keptPhoto => {
          if (!keptPhoto) return;
          setActiveInspectorOrdinal(current => {
            if (current !== ordinal) return current;
            if (nextRow) {
              lastInspectorRefId.current = nextRow.documentRefId;
              return nextRow.ordinal;
            }
            return null;
          });
        });
      };
      // The rasters warm both neighbours at background priority (at most two, protected from eviction).
      const prefetch: ProjectMethodInspectorPrefetch | undefined = inspectorRasters && !busy && !staleLook
        ? ordinals => inspectorRasters.prefetch(ordinals) : undefined;
      const activePhoto = activeRow ? refs.get(activeRow.documentRefId) : undefined;
      const openActiveInEditor = activeRow && onOpenInEditor && !busy && activePhoto && activePhoto.source.kind !== 'placeholder'
        ? (opener: HTMLButtonElement) => {
          onOpenInEditor(activeRow.documentRefId, opener);
          setActiveInspectorOrdinal(null);
        } : undefined;
      const returnInspectorFocus = () => {
        const refId = lastInspectorRefId.current;
        if (refId) {
          const card = Array.from(reviewBody.current?.querySelectorAll<HTMLElement>('[data-project-method-result]') ?? [])
            .find(element => element.dataset.projectMethodResult === refId);
          if (card?.isConnected) return card;
          if (revealCheckRef.current?.(refId) || revealPreparedCard(refId, true)) return null;
        }
        return inspectorOpener.current?.isConnected ? inspectorOpener.current : document.getElementById('method-review-prepared');
      };
      return <ProjectMethodInspector jobId={jobId} plan={reviewPlan} ordinal={activeInspectorOrdinal}
        title={shownTitle} position={active ? INSPECT_COPY.position(index + 1, readyRows.length) : undefined} keyHelp notice={notice}
        rasters={busy || staleLook ? null : inspectorRasters} refresh={rawRows} ready={Boolean(active) || Boolean(keeping && activeRow)}
        previous={!busy && previous ? () => pageInspector(previous) : undefined}
        next={!busy && next ? () => pageInspector(next) : undefined}
        held={activeRow ? held.has(activeRow.ordinal) : false}
        holdDisabled={busy}
        onHold={activeRow && terminal ? toggleHold : undefined}
        keepDisabled={busy || (active ? awaitingCapacity(active.ordinal) : false) || checkingLookVersion}
        keeping={keeping}
        onKeep={activeRow && terminal && actions && !refusals.has(activeRow.ordinal) && !staleLook ? keepFromInspector : undefined}
        onClose={() => setActiveInspectorOrdinal(null)}
        guides={lookGuides} autoAdvance={inspectorAutoAdvance} onAutoAdvance={setInspectorAutoAdvance}
        nextOrdinal={next?.ordinal} previousOrdinal={previous?.ordinal} prefetch={prefetch} onOpenInEditor={openActiveInEditor}
        reference={referencePin ? { ordinal: referencePin.ordinal, title: pinnedRow ? refs.get(pinnedRow.documentRefId)?.title ?? pinnedRow.documentRefId : '' } : null}
        readDraft={ordinal => automationJobsDatabase.readMethodCandidate(jobId, ordinal).then(record =>
          record && (!activeRow?.candidateDigest || record.payloadDigest === activeRow.candidateDigest) ? record.candidate : null)}
        returnFocus={returnInspectorFocus} />;
    })() : null}
    {proofSheetOpen ? (
      <ProjectMethodProofSheetDialog
        fixKinds={fixKinds}
        onClose={() => setProofSheetOpen(false)}
        project={project}
        source={{ kind: 'job', jobId }}
      />
    ) : null}
    {showProduct ? <Suspense fallback={null}>
      <ShowProductDialog {...showProduct} jobId={jobId} onClose={() => setShowProduct(null)}
        onChanged={() => { void refresh(true); void useAutomationJobsStore.getState().refresh().catch(() => undefined); }} />
    </Suspense> : null}
    {largerOriginalsFiles ? (
      <FindLargerOriginalsDialog
        files={largerOriginalsFiles}
        onClose={() => setLargerOriginalsFiles(null)}
        open
        projectName={project.name}
      />
    ) : null}
  </section>;
}
