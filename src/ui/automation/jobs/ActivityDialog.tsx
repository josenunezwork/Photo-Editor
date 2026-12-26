import { PhotoArches } from '@/ui/primitives/PhotoArches';
import { ProgressFill } from '@/ui/primitives/ProgressFill';
import { WaitRows } from '@/ui/primitives/Waiting';
import { automationJobOutcomeLabel, automationJobHasSkippedPhotos, JOB_OUTCOME_COPY } from '@/lib/automation/project/jobs/jobOutcomeCopy';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { formatBytes } from '@/lib/document/documentStats';
import { exactTimeText, exactTimeTitle, whenFragment, whenText } from '@/lib/shell/timeFormat';
import {
  Fragment,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react';

import * as Dialog from '@radix-ui/react-dialog';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import {
  Activity,
  AlertTriangle,
  ChevronRight,
  CircleAlert,
  Clock,
  Copy,
  Download,
  FileOutput,
  MoreHorizontal,
  Pause,
  Pin,
  Play,
  RefreshCw,
  ShieldCheck,
  Square,
  X,
} from 'lucide-react';

import {
  automationJobNeedsAttention,
  automationJobsDatabase,
  type AutomationJobArtifact,
  type AutomationJobRecord,
  type AutomationJobStatus,
} from '@/lib/automation/project/jobs/index';
import { APP_SLUG } from '@/lib/brand';
import { saveTextFile } from '@/lib/export/exportFormats';
import { loadProjectsStrict, loadProjectStrict, restoreProjectDocumentVersion } from '@/lib/library/libraryDb';
import type { LibraryProject } from '@/lib/library/types';
import { automationJobAllowsSeriesReviewV1 } from '@/lib/automation/project/jobs/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { projectSyncAuthorityProjection, useLibraryStore } from '@/state/libraryStore';
import { ConfirmDialog } from '@/ui/primitives/ConfirmDialog';
import { useQuietCloseTooltip } from '@/ui/primitives/Dialog';
import { PROJECT_EXPORT_ACTIVITY_COPY } from '@/ui/hub/projectExportActivityCopy';
import { useLookRunOpenChecks } from './useLookRunOpenChecks';
import { ActivityExportsSection, ActivityRunningExports, useActivityExportRows } from './ActivityExportsSection';
import { RunStarterNote } from './RunStarterNote';
import { DIALOG_SECTION_LABEL_CLASS, DialogChecklist, DialogEmptyState, DialogIconTile, DialogStatRow, type DialogFact } from '@/ui/primitives/dialogParts';
import { MENU_PLACEMENT, MENU_ROW_CLASS, MENU_ROW_DIM_ALL_CLASS, MENU_ROW_ICON_CLASS, MENU_SEPARATOR_CLASS, MENU_SURFACE_CLASS } from '@/ui/primitives/menuStyles';
import { Tooltip } from '@/ui/primitives/Tooltip';
import { useDialogFocusRestore } from '@/ui/primitives/useDialogFocusRestore';

import { AUTOMATION_JOB_SERIES_COPY } from './automationJobSeriesCopy';
import {
  ACTIVITY_COPY,
  activityRunSummary,
} from './automationJobsCopy';
import {
  AUTOMATION_JOBS_ACKNOWLEDGEMENT_HELP_COPY,
  AUTOMATION_JOBS_ARTIFACT_COPY,
  AUTOMATION_JOBS_EXACT_TARGET_UNVERIFIED_COPY,
  AUTOMATION_JOBS_EMPTY_ACTION_LABEL,
  AUTOMATION_JOBS_LOADING_COPY,
  AUTOMATION_JOBS_HISTORY_SEARCH_COPY,
  AUTOMATION_JOBS_REFRESH_LABEL,
  AUTOMATION_JOBS_RESUME_SAVED_COPY, automationJobsEmptyPresentation,
  automationJobsArtifactPageSummary
} from './activityDialogCopy';
import { groupActivityHistory } from './activityHistory';
import { AutomationJobsHistorySearch } from './AutomationJobsHistorySearch';
import { filterAutomationJobsHistory } from './automationJobsHistoryFilter';
import type { ProjectSeriesReviewDecisionRequestV1 } from '@/lib/automation/agent/project/projectSeriesReview';
import type { ProjectSeriesRestorePortsV1 } from '@/lib/automation/project/jobs/projectSeriesRestore';

import { AutomationJobLiveRegion } from './AutomationJobLiveRegion';
import { AutomationJobControlOutcome } from './AutomationJobControlOutcome';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { useStartHeldAfterStop } from '@/ui/primitives/startHeldAfterStop';
import { SkeletonSheen } from '@/ui/primitives/SkeletonSheen';
import { AUTOMATION_JOB_CONTROL_OUTCOME_COPY, automationJobAlertAcknowledgementAnnouncement, automationJobMixedControlSuccessAnnouncement, automationJobResumeSavedAnnouncement } from './automationJobControlOutcomeCopy';
import { automationJobRowControlOutcome, type AutomationJobControlCommand, type AutomationJobControlKind, type AutomationJobControlOutcomeRecord } from './automationJobControlOutcomes';
import { useAutomationJobControlOutcomes } from './useAutomationJobControlOutcomes';
import {
  AUTOMATION_JOB_NARRATION_IDLE_V1,
  type AutomationJobNarrationStateV1,
} from './automationJobNarration';
import AutomationJobCriticDisclosure, {
  useAutomationJobTerminalCriticSummary,
} from './AutomationJobCriticDisclosure';
import {
  automationJobBatchProgress,
  automationJobDisplayName,
  automationJobEndedAt,
  automationJobSelectedTargetCount,
  automationJobSections,
  automationJobStatCounts,
  type AutomationJobStatCounts,
} from './automationJobsViewModel';
import {
  interactiveAgentRunJobPresentation,
  automationJobInterruptedMessage,
  automationJobUncertaintyMessage,
  automationJobMissionScopePresentation,
  automationJobTechnicalCorrelation,
  automationJobProgress,
  automationJobActiveElapsedMs,
  automationJobBatchProgressLabel,
  automationJobThroughput,
  formatAutomationJobDuration,
  formatAutomationJobRate,
  automationJobPlannerLine,
  automationJobReportSummary,
  automationJobPlannerTechnicalDetails,
  automationJobLiveStatus,
  automationJobExportSource,
  automationJobModelActivity,
  automationJobModelActivityHandoffText,
  automationJobOutcomeSummary,
  automationJobProjectIdentity,
  automationJobRequiresReview,
  AUTOMATION_JOB_REVIEW_FIRST_COPY,
  automationJobResumeMessage,
  canResumeAutomationJob,
  automationJobLateCancelNotice,
  automationJobRowTime,
} from './activityDialogModel';
import type { AutomationJobRunnerState } from '@/automationRuntime/AutomationJobCoordinatorProvider';
import {
  automationJobArtifactMetadataPage,
} from './automationJobTargetResults';
import { AUTOMATION_JOB_TARGET_RESULTS_COPY } from './automationJobTargetResultsCopy';
import { StoredReasonDetails } from './StoredReasonText';
import { storedRunReason, storedRunReportName, storedRunReportText } from './storedRunReason';
import { useAutomationJobTargetResults } from './useAutomationJobTargetResults';
import { INTERACTIVE_RUN_CHECKPOINT_REVIEW_COPY } from './interactiveRunCheckpointReviewCopy';
import { useInteractiveRunCheckpointReview } from './useInteractiveRunCheckpointReview';
import { useAutomationJobHistoryReview } from './useAutomationJobHistoryReview';
import { JOB_HISTORY_REVIEW_COPY } from './jobHistoryReviewCopy';
import { useAutomationJobStartReview } from './useAutomationJobStartReview';
import { JOB_START_REVIEW_COPY } from './jobStartReviewCopy';
import {
  automationJobsHealth,
  type AutomationJobsHealth,
} from './automationJobsHealth';
import { countNoun, countText } from '@/lib/shell/copyFormat';
import {
  automationJobsHealthBody,
  automationJobsRunnerUnavailableBody
} from './automationJobsHealthCopy';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';
import { BUTTON_ICON } from '@/ui/primitives/buttonStyles';
import { DIALOG_OVERLAY_CLASS } from '@/ui/primitives/dialogLayout';

/**
 * The button a review was opened from, in the row Activity rebuilt after the review closed. Its element is new
 * and the disclosure around it is shut again, so it is found by its words and its disclosures are opened.
 */
function reopenedRowControl(row: HTMLElement, label: string | null): HTMLButtonElement | null {
  if (!label) return null;
  const control = [...row.querySelectorAll('button')].find((button) => button.textContent === label && !button.disabled);
  if (!control) return null;
  for (let fold = control.closest('details'); fold; fold = fold.parentElement?.closest('details') ?? null) fold.open = true;
  return control;
}

// Captured target results and their before/after compare load when a review opens, not with Jobs (ADR 0148).
const AutomationJobTargetResults = retryableSurface(async () => {
  const module = await import('@/ui/automation/jobs/target-review-lazy/AutomationJobTargetResultsPanel');
  return { default: module.AutomationJobTargetResults };
}, AUTOMATION_JOB_TARGET_RESULTS_COPY.title, 'dialog', { frameClass: 'fixed inset-0 z-dialog flex flex-col overflow-hidden bg-elevated text-primary outline-none', rows: 12 });

// The recovery checkpoint journal and its deletion review load when a checkpoint review opens (ADR 0148).
const InteractiveRunCheckpointReview = retryableSurface(async () => {
  const module = await import('@/ui/automation/jobs/job-history-lazy/InteractiveRunCheckpointReviewPanel');
  return { default: module.InteractiveRunCheckpointReview };
}, INTERACTIVE_RUN_CHECKPOINT_REVIEW_COPY.title, 'dialog', { widthClass: 'w-[min(800px,calc(100vw-48px))]', rows: 6 });

const ProjectSeriesReview = retryableSurface(async () => {
  const module = await import('@/ui/automation/agentRun/project/ProjectSeriesReview');
  return { default: module.ProjectSeriesReview };
}, 'Series Review', 'inline');

const ProjectSeriesContinuationPanel = retryableSurface(async () => {
  const module = await import('@/ui/automation/agentRun/project/ProjectSeriesContinuationPanel');
  return { default: module.ProjectSeriesContinuationPanel };
}, 'Series Continuation', 'inline');

async function projectSeriesReviewPorts(): Promise<ProjectSeriesRestorePortsV1> {
  const [tabs, links, editor] = await Promise.all([
    import('@/state/documentTabsStore'),
    import('@/ui/projects/projectDocumentLinkage'),
    import('@/state/editorStore'),
  ]);
  return {
    database: automationJobsDatabase, readProject: loadProjectStrict,
    isOpen: (projectId, documentRefId) => {
      const active = editor.useEditorStore.getState().document;
      const activeLink = active ? links.getProjectDocumentLink(active.id) : undefined;
      if (activeLink?.projectId === projectId && activeLink.refId === documentRefId) return true;
      return tabs.useDocumentTabsStore.getState().tabs.some((tab) => {
      const document = tab.session?.document;
      const link = document ? links.getProjectDocumentLink(document.id) : undefined;
      return link?.projectId === projectId && link.refId === documentRefId;
      });
    },
    restore: restoreProjectDocumentVersion,
    createOperationId: () => `series-restore:${crypto.randomUUID()}`, now: () => Date.now(),
  };
}

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Dialog and Recovery Contracts   — Focus, resume, and review handoffs keep interactive-run recovery fail-closed.
//   2. Health and Presentation Helpers — Health feedback, status labels, artifacts, and cancel copy share dialog semantics.
//   3. Artifact and Mission Details    — Artifact lists and mission revalidation present one job's durable evidence.
//   4. Job Row Orchestration           — Controls, progress, review, continuation, and exports remain correlated per job.
//   5. Dialog Store and Render Closure — Store aggregation, focus recovery, health refresh, history, and JSX share one shell.
// Search for "── N." to jump.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Dialog and Recovery Contracts ──────────────────────────────────────────

export interface ActivityDialogProps {
  /** A one-use request to expose an exact durable row. */
  exactTarget?: AutomationJobsExactTarget | null;
  recipeHistoryProjectId?: string | null;
  /** Open at the unresolved attention queue when the global badge prompted the visit. */
  focusAttention?: boolean;
  onOpenChange: (open: boolean) => void;
  onExactTargetResolved?: (target: AutomationJobsExactTarget) => void;
  open: boolean;
  /** The foreground coordinator is mounted; controls remain deliberately read-only. */
  runnerConnected?: boolean;
  runner?: AutomationJobRunnerState;
  onOpenProject?: (projectId: string, reviewJobId?: string) => void;
  onOpenProjects?: () => void;
  onClearProjectScope?: () => void;
  onReturnFromTargetResults?: (jobId: string, ordinals?: readonly number[]) => void;
}

export interface AutomationJobsExactTarget {
  readonly jobId: string;
  readonly requestToken: string;
  readonly source?: 'job-results';
}

const automationJobsOperationalFocusCandidates = [
  '[data-automation-jobs-section="running"] h2',
  '[data-automation-jobs-section="queued"] h2',
  '[data-automation-jobs-section="saved"] h2',
] as const;
const automationJobsAttentionFocusCandidate =
  '[data-automation-jobs-section="attention"] h2';
const automationJobsFallbackFocusCandidates = [
  '#automation-jobs-empty-heading',
  '#automation-jobs-history',
] as const;

/**
 * Candidates are deliberately separate selectors: a comma selector is resolved
 * in document order, which would let the Attention section win even when the
 * workspace requested running, queued, or saved work first.
 */
export function automationJobsFocusCandidates(
  focusAttention: boolean,
  includeHealth: boolean,
): readonly string[] {
  const primary = focusAttention
    ? [
        automationJobsAttentionFocusCandidate,
        ...automationJobsOperationalFocusCandidates,
      ]
    : [
        ...automationJobsOperationalFocusCandidates,
        automationJobsAttentionFocusCandidate,
      ];
  return [
    ...(includeHealth ? ['#automation-jobs-health-heading'] : []),
    ...primary,
    ...automationJobsFallbackFocusCandidates,
  ];
}

/** Returns the first available candidate in product priority, never DOM order. */
export function automationJobsFocusTarget(
  candidates: readonly string[],
  isAvailable: (candidate: string) => boolean,
): string | null {
  return candidates.find(isAvailable) ?? null;
}

/** The row id is opaque persisted data, so CSS.escape is required for lookup. */
export function automationJobsExactTargetSelector(target: AutomationJobsExactTarget): string {
  return `[data-automation-job="${CSS.escape(target.jobId)}"]`;
}

export function automationJobsExactTargetResolution(
  root: ParentNode | null,
  target: AutomationJobsExactTarget,
  hydrationState: 'idle' | 'loading' | 'ready' | 'error',
  openingRefreshSucceeded: boolean,
): 'pending' | 'exact' | 'missing' {
  if (!root) return 'pending';
  if (root.querySelector(automationJobsExactTargetSelector(target))) return 'exact';
  return hydrationState === 'ready' && openingRefreshSucceeded ? 'missing' : 'pending';
}

export function automationJobsShouldResolveExactTarget(
  resolvedToken: string | null,
  target: AutomationJobsExactTarget,
): boolean {
  return resolvedToken !== target.requestToken;
}

export function automationJobsExactTargetHandoff(
  resolution: 'pending' | 'exact' | 'missing',
  mayTakeFocus: boolean,
  unavailable: boolean,
): 'pending' | 'exact' | 'missing' | 'unverified' {
  if (resolution === 'exact') return mayTakeFocus ? 'exact' : 'pending';
  if (resolution === 'missing') return 'missing';
  return unavailable ? 'unverified' : 'pending';
}

export function automationJobsMaySetExactTargetVerification(
  currentGeneration: number,
  completedGeneration: number,
  open: boolean,
  currentToken: string | null,
  expectedToken: string,
): boolean {
  return open && currentGeneration === completedGeneration && currentToken === expectedToken;
}

export interface AutomationJobsRetryFocusAllowance {
  readonly element: HTMLElement;
  readonly generation: number;
  readonly requestToken: string;
}

export function automationJobsMayUseRetryFocusAllowance(
  allowance: AutomationJobsRetryFocusAllowance | null,
  generation: number,
  requestToken: string,
  activeElement: Element | null = document.activeElement,
): boolean {
  return allowance?.generation === generation
    && allowance.requestToken === requestToken
    && allowance.element === activeElement;
}

export function automationJobsMayFocusExactTargetDestination(
  handoff: ReturnType<typeof automationJobsExactTargetHandoff>,
  approvedExactFocus: boolean,
  root: HTMLElement | null,
): boolean {
  return handoff === 'exact'
    ? approvedExactFocus
    : automationJobsMayTakeExactTargetFocus(root);
}

/** Late Jobs hydration never steals a user's typing or a nested modal's focus. */
export function automationJobsMayTakeExactTargetFocus(
  root: HTMLElement | null,
  activeElement: Element | null = document.activeElement,
): boolean {
  if (!root || !(activeElement instanceof HTMLElement)) return true;
  if (activeElement === root || activeElement === document.body) return true;
  const focusLayer = activeElement.closest('[role="dialog"], [role="alertdialog"], [data-gimpshop-focus-layer="true"]');
  if (focusLayer && focusLayer !== root) return false;
  return !root.contains(activeElement);
}

export interface AutomationJobReviewAcknowledgement {
  announcement: string;
  destination: 'saved' | 'history';
}

export interface AutomationJobResumeHandoff {
  announcement: string;
  destination: 'running' | 'queued' | 'saved' | 'history';
  jobId: string;
}

type JobPresentationRequest = {
  readonly exactTargetToken: string | null;
  phase: 'pending' | 'ready' | 'queued' | 'retired';
  readonly producer: 'resume' | 'review';
  readonly root: HTMLDivElement;
  readonly trigger: HTMLElement;
  readonly visit: object;
};

type ResumeHandoffReceipt = Readonly<{
  handoff: AutomationJobResumeHandoff;
  request: JobPresentationRequest;
}>;

type ReviewAcknowledgementReceipt = Readonly<{
  acknowledgement: AutomationJobReviewAcknowledgement;
  jobId: string;
  request: JobPresentationRequest;
}>;

/**
 * Resume changes a paused/interrupted row's section immediately. Keep the
 * returned durable record as the source of truth: the row that initiated the
 * request can already be unmounted by the time its local feedback would paint.
 */
export function automationJobResumeHandoff(
  job: Pick<AutomationJobRecord, 'id' | 'status'>,
): AutomationJobResumeHandoff {
  const destination =
    job.status === 'running'
      ? 'running'
      : job.status === 'queued'
        ? 'queued'
        : job.status === 'paused' || job.status === 'interrupted'
          ? 'saved'
          : 'history';
  return {
    announcement: AUTOMATION_JOBS_RESUME_SAVED_COPY,
    destination,
    jobId: job.id,
  };
}

/**
 * Review mutations are linearized in IndexedDB, so their returned row is the
 * only trustworthy source for where the acknowledged job now belongs. A row
 * rendered before the request may have been terminalized by another tab.
 */
export function automationJobReviewAcknowledgement(
  job: Pick<AutomationJobRecord, 'status'>,
): AutomationJobReviewAcknowledgement {
  const remainsSaved = job.status === 'paused' || job.status === 'interrupted';
  return remainsSaved
    ? {
        announcement: 'Alert acknowledged. The saved run remains operational.',
        destination: 'saved',
      }
    : {
        announcement: 'Alert acknowledged. The run moved to History.',
        destination: 'history',
      };
}

// ── 2. Health and Presentation Helpers ────────────────────────────────────────

function automationJobsFocusDestination(
  root: ParentNode | null,
  candidates: readonly string[],
): HTMLElement | null {
  if (!root) return null;
  const target = automationJobsFocusTarget(
    candidates,
    (candidate) => root.querySelector(candidate) !== null,
  );
  return target ? root.querySelector<HTMLElement>(target) : null;
}

/** Focus fails on a row inside a closed disclosure, and a row moving sections remounts its own: open the path first. */
function openEnclosingDisclosures(element: HTMLElement): void {
  for (let panel = element.parentElement?.closest('details'); panel; panel = panel.parentElement?.closest('details')) {
    panel.open = true;
  }
}

export { AUTOMATION_JOBS_EMPTY_COPY } from './activityDialogCopy';
export const AUTOMATION_JOBS_DIALOG_ANNOUNCEMENT_MS = 2000;

export function activityDialogHealthPresentation(
  health: AutomationJobsHealth,
  runnerReason:
    'insecure-context' | 'web-locks-missing' | 'web-locks-rejected' | null,
): {
  heading: 'Could Not Load Activity' | 'Activity Needs Attention';
  bodies: readonly string[];
} | null {
  if (health.issues.length === 0) return null;
  return {
    heading: health.isFatal
      ? 'Could Not Load Activity'
      : 'Activity Needs Attention',
    bodies: health.issues.map((issue) =>
      issue === 'runner-unavailable'
        ? automationJobsRunnerUnavailableBody(runnerReason)
        : automationJobsHealthBody(issue),
    ),
  };
}

export function activityDialogFooter(
  health: AutomationJobsHealth,
  runnerAvailable: boolean,
): string | null {
  if (health.isFatal)
    return 'Retry loading activity to check the current status.';
  if (health.issues.length > 0)
    return 'Check the notices above before continuing.';
  return runnerAvailable
    ? null
    : 'Queued recipes are saved on this device. They can start when browser coordination is available.';
}

export interface AutomationJobResumeAvailability {
  disabled: boolean;
  description: string | null;
}

/**
 * This is intentionally scoped to the current tab. A failed local runner says
 * nothing about the capability held by another tab, so the row must neither
 * promise nor rule out peer execution.
 */
export function automationJobResumeAvailability(
  runner: AutomationJobRunnerState | undefined,
): AutomationJobResumeAvailability {
  if (!runner || runner.capability.available)
    return { disabled: false, description: null };
  const reason =
    runner.capability.reason === 'web-locks-rejected'
      ? 'This tab could not obtain the Web Locks coordination required to resume runs.'
      : runner.capability.reason === 'insecure-context'
        ? 'This tab must be opened over HTTPS before it can coordinate a resumed run.'
        : 'This tab does not provide the Web Locks coordination required to resume runs.';
  return {
    disabled: true,
    description: `${reason} This applies only to this tab; another tab’s runner may differ.`,
  };
}

export function automationJobsHealthActionLabel(
  health: AutomationJobsHealth,
): 'Retry Loading Activity' | typeof AUTOMATION_JOBS_REFRESH_LABEL | null {
  if (health.isFatal) return 'Retry Loading Activity';
  return health.issues.includes('mutation-unconfirmed') ||
    health.issues.includes('snapshot-stale')
    ? AUTOMATION_JOBS_REFRESH_LABEL
    : null;
}

/**
 * The store records refresh failure in its health state before rejecting so
 * explicit callers can react. Dialog refreshes are observational: consume the
 * rejection here and let the already-published health projection render it.
 * The fulfilled boolean reports whether the list was admitted as current.
 */
export function refreshAutomationJobsWithoutUnhandledRejection(
  refresh: () => Promise<boolean>,
): Promise<boolean> {
  return refresh().then(
    (admitted) => admitted,
    () => false,
  );
}

export interface AutomationJobsRefreshStoreState {
  error: string | null;
  refreshError: string | null;
}

export interface AutomationJobsRefreshFeedback {
  id: number;
  kind: 'status' | 'failure';
  text: string;
}

export function automationJobsRefreshFeedback(
  id: number,
  refreshResolved: boolean,
  state: AutomationJobsRefreshStoreState,
): AutomationJobsRefreshFeedback {
  const recovered =
    refreshResolved && state.error === null && state.refreshError === null;
  return recovered
    ? { id, kind: 'status', text: 'Run list refreshed.' }
    : state.error !== null
      ? {
          id,
          kind: 'failure',
          text: 'Local run history still could not be loaded.',
        }
      : {
          id,
          kind: 'failure',
          text: 'Activity could not refresh. The last saved local snapshot remains shown.',
        };
}

/** Keeps transient feedback truthful as the background store changes. */
export function automationJobsVisibleRefreshFeedback(
  feedback: AutomationJobsRefreshFeedback | null,
  state: AutomationJobsRefreshStoreState,
  hasHealthIssues: boolean,
): AutomationJobsRefreshFeedback | null {
  if (!feedback) return null;
  const degraded = state.error !== null || state.refreshError !== null;
  if (feedback.kind === 'status' && (degraded || hasHealthIssues)) return null;
  if (feedback.kind === 'failure' && !degraded) return null;
  return feedback;
}

export function automationJobsMayFocusAfterRefresh(
  feedback: AutomationJobsRefreshFeedback | null,
  state: AutomationJobsRefreshStoreState,
  hasHealthIssues: boolean,
): boolean {
  return (
    automationJobsVisibleRefreshFeedback(feedback, state, hasHealthIssues)
      ?.kind === 'status'
  );
}

// The stat counts live in the view model so the Hub corner can read them without loading this dialog.
export { automationJobStatCounts, type AutomationJobStatCounts };

function statusClass(status: AutomationJobStatus): string {
  if (status === 'running')
    return 'border-accent bg-accent-surface text-accent-hover';
  if (status === 'succeeded')
    return 'border-success-border bg-success-surface text-primary';
  if (status === 'failed' || status === 'interrupted')
    return 'border-danger bg-danger-surface text-primary';
  if (status === 'cancelled') return 'border-border bg-hover text-secondary';
  return 'border-warn-border bg-warn-surface text-primary';
}

function formatTime(timestamp: number): string {
  return exactTimeText(timestamp);
}

function artifactDescription(
  job: AutomationJobRecord,
  artifact: AutomationJobArtifact,
): string {
  if (artifact.kind === 'report')
    return storedRunReportText(automationJobReportSummary(job, artifact.summary));
  const size =
    artifact.byteLength === null
      ? 'Size unavailable'
      : formatBytes(artifact.byteLength);
  return [artifact.mimeType ?? 'File export', size].join(' · ');
}

interface AutomationJobCancelCopy {
  body: string;
  cancelLabel: string;
  confirmLabel: string;
  title: string;
}

export function automationJobCancelCopy(
  job: Pick<AutomationJobRecord, 'status' | 'plan' | 'batchSummary'>,
): AutomationJobCancelCopy | null {
  const isProjectBatch = job.plan.kind === 'project-batch-v1';
  const retrySubject = isProjectBatch ? 'another run' : 'retrying this run';
  const hasQueuedBatchCheckpoint =
    job.status === 'queued' &&
    isProjectBatch &&
    ((job.batchSummary?.completed ?? 0) > 0 ||
      (job.batchSummary?.exported ?? 0) > 0);
  const browserDownloadCaveat =
    'Prior browser download requests cannot be retracted. Confirm any requested files were saved.';

  switch (job.status) {
    case 'queued':
      return {
        title: hasQueuedBatchCheckpoint
          ? 'Stop the Remaining Photos?'
          : 'Cancel Queued Run?',
        body: hasQueuedBatchCheckpoint
          ? `The photos that are left will not start. ${browserDownloadCaveat}`
          : isProjectBatch
            ? `This queued run will not start. No photos have been worked on and no browser download requests have begun. ${browserDownloadCaveat}`
            : `This queued run will not start. No work or browser download requests have begun. ${browserDownloadCaveat}`,
        cancelLabel: hasQueuedBatchCheckpoint
          ? 'Keep Running'
          : 'Keep Queued',
        confirmLabel: hasQueuedBatchCheckpoint
          ? 'Stop Remaining Photos'
          : 'Cancel Run',
      };
    case 'running':
      return {
        title: 'Cancel This Run?',
        body: isProjectBatch
          ? `The run will stop at a safe point between photos. Any photo interrupted after dispatch will require review before another run. ${browserDownloadCaveat}`
          : `The run will stop at a safe checkpoint. Work interrupted after dispatch will require review before retrying this run. ${browserDownloadCaveat}`,
        cancelLabel: 'Keep Running',
        confirmLabel: 'Cancel Run',
      };
    case 'paused':
      return {
        title: 'Cancel Paused Run?',
        body: isProjectBatch
          ? `The photos that are left will not start. This saved run will be terminally canceled. ${browserDownloadCaveat}`
          : `This saved run will be terminally canceled. ${browserDownloadCaveat}`,
        cancelLabel: 'Keep Paused',
        confirmLabel: 'Cancel Run',
      };
    case 'interrupted':
      return {
        title: 'Cancel Interrupted Run?',
        body: `Cancellation terminalizes this saved run. Uncertain work still requires review before ${retrySubject}. ${browserDownloadCaveat}`,
        cancelLabel: 'Keep Interrupted',
        confirmLabel: 'Cancel Run',
      };
    default:
      return null;
  }
}

// ── 3. Artifact and Mission Details ───────────────────────────────────────────

/** The text-only disclosure heading (More, Learn more). Its details carries `group/quiet`, which turns the chevron. */
function QuietSummary({ children }: { children: ReactNode }) {
  return (
    <summary className="focus-ring inline-flex min-h-7 w-fit cursor-pointer list-none items-center gap-1 rounded px-1.5 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:text-primary [@media(pointer:coarse)]:min-h-11 [&::-webkit-details-marker]:hidden">
      <ChevronRight
        aria-hidden="true"
        className="h-3.5 w-3.5 transition-transform duration-[var(--motion-fast)] ease-pro group-open/quiet:rotate-90"
      />
      {children}
    </summary>
  );
}

/** The one disclosure inside More: a filled panel whose chevron turns as it opens. */
function DetailsPanel({ artifactHeading, children, summary }: {
  /** Marks the Files heading, where focus lands when its pager is gone. */
  artifactHeading?: boolean;
  children: ReactNode;
  summary: ReactNode;
}) {
  return (
    <details className="group/panel mt-3 rounded-floating bg-elevated px-3 py-2 text-[11px] text-secondary ring-1 ring-inset ring-hairline">
      <summary
        className="focus-ring flex min-h-7 w-full cursor-pointer list-none items-center gap-1.5 rounded py-1 text-primary hover:bg-hover [@media(pointer:coarse)]:min-h-11 [&::-webkit-details-marker]:hidden"
        data-automation-artifact-heading={artifactHeading || undefined}
      >
        <ChevronRight
          aria-hidden="true"
          className="h-3.5 w-3.5 shrink-0 transition-transform duration-[var(--motion-fast)] ease-pro group-open/panel:rotate-90"
        />
        {summary}
      </summary>
      {children}
    </details>
  );
}

function ArtifactList({
  job,
  page,
  onPageChange,
  onPagerFocus,
}: {
  job: AutomationJobRecord;
  page: number;
  onPageChange: (page: number) => void;
  onPagerFocus: (element: HTMLElement, action: 'next' | 'previous') => void;
}) {
  const artifacts = job.artifacts;
  if (artifacts.length === 0) return null;
  const { artifacts: displayedArtifacts, page: resolvedPage, pageCount } = automationJobArtifactMetadataPage(
    artifacts,
    page,
  );
  return (
    <DetailsPanel artifactHeading summary={ACTIVITY_COPY.files(artifacts.length)}>
      <p className="mt-1 leading-4 text-secondary">
        {AUTOMATION_JOBS_ARTIFACT_COPY.retainedMetadata}
        {' '}{automationJobsArtifactPageSummary(
          displayedArtifacts.length,
          resolvedPage + 1,
          pageCount,
        )}
      </p>
      <ul className="mt-2 divide-y divide-hairline rounded-floating bg-control-fill ring-1 ring-inset ring-hairline">
        {displayedArtifacts.map((artifact) => (
          <li className="flex items-start gap-2 px-3 py-2" data-automation-artifact={artifact.kind} key={artifact.id}>
            <FileOutput
              aria-hidden="true"
              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted"
            />
            <div className="min-w-0">
              <p className="truncate text-[12px] text-primary">
                {artifact.kind === 'report' ? storedRunReportName(artifact.name) : artifact.name}
              </p>
              {/* A report is several lines; without this they run together as one sentence. */}
              <p className={`mt-0.5 break-words text-[11px] leading-4 text-secondary${artifact.kind === 'report' ? ' whitespace-pre-line' : ''}`}>
                {artifactDescription(job, artifact)}
                {artifact.kind === 'file-export' &&
                automationJobExportSource(job, artifact)
                  ? ` · Source: ${automationJobExportSource(job, artifact)}`
                  : ''}
              </p>
              {artifact.kind === 'report' && artifactDescription(job, artifact) !== automationJobReportSummary(job, artifact.summary)
                ? <StoredReasonDetails stored={automationJobReportSummary(job, artifact.summary)} /> : null}
            </div>
          </li>
        ))}
      </ul>
      {pageCount > 1 ? (
        <div data-automation-artifact-pager="true" className="mt-2 flex items-center justify-between gap-2">
          <button
            data-automation-artifact-action="previous"
            className="btn btn-quiet focus-ring mo-press min-h-7 rounded px-3 text-[11px] bg-button-fill font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
            disabled={resolvedPage === 0}
            onClick={() => onPageChange(resolvedPage - 1)}
            onFocus={(event) => onPagerFocus(event.currentTarget, 'previous')}
            type="button"
          >
            {AUTOMATION_JOBS_ARTIFACT_COPY.previous}
          </button>
          <span className="text-[11px] text-secondary">
            Page {(resolvedPage + 1).toLocaleString()} of {pageCount.toLocaleString()}
          </span>
          <button
            data-automation-artifact-action="next"
            className="btn btn-quiet focus-ring mo-press min-h-7 rounded px-3 text-[11px] bg-button-fill font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
            disabled={resolvedPage === pageCount - 1}
            onClick={() => onPageChange(resolvedPage + 1)}
            onFocus={(event) => onPagerFocus(event.currentTarget, 'next')}
            type="button"
          >
            {AUTOMATION_JOBS_ARTIFACT_COPY.next}
          </button>
        </div>
      ) : null}
    </DetailsPanel>
  );
}

type MissionScopeRevalidationStatus = 'idle' | 'checking' | 'ready' | 'failed';

function MissionScopeDetails({
  hasScope,
  presentation,
  revalidationStatus,
}: {
  hasScope: boolean;
  presentation: ReturnType<typeof automationJobMissionScopePresentation>;
  revalidationStatus: MissionScopeRevalidationStatus;
}) {
  if (!hasScope) return null;
  if (revalidationStatus === 'idle' || revalidationStatus === 'checking') {
    return (
      <DetailsPanel summary="Batch Treatment Scope · Checking…">
        <p className="mt-2 leading-4">
          Loading local Library metadata before revalidating this frozen scope.
        </p>
      </DetailsPanel>
    );
  }
  if (
    revalidationStatus === 'failed' ||
    !presentation ||
    presentation.status === 'unavailable'
  ) {
    return (
      <DetailsPanel summary="Batch Treatment Scope · Unavailable">
        <p className="mt-2 leading-4">
          Current local Batch Treatment provenance is unavailable.
        </p>
      </DetailsPanel>
    );
  }
  return (
    <DetailsPanel summary={<>
      Batch Treatment Scope · {presentation.targetCount.toLocaleString()}{' '}
      frozen {presentation.targetCount === 1 ? 'photo' : 'photos'}
    </>}>
      <div className="mt-2 grid min-w-0 gap-2 leading-4">
        <p>Loaded Library revalidation: current as of this Activity opening.</p>
        <ul className="grid min-w-0 gap-1 break-words">
          {presentation.ruleSummary.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <p>
          Representative: frozen photo {presentation.representativeOrdinal} of{' '}
          {presentation.targetCount}.
        </p>
        <p className="text-muted">
          Local correlation is retained, but its marker is hidden from this view
          because criteria can contain private metadata.
        </p>
        <p className="text-muted">
          Descriptive local provenance only. It does not grant execution
          authority.
        </p>
      </div>
    </DetailsPanel>
  );
}

// ── 4. Job Row Orchestration ──────────────────────────────────────────────────

type JobSummaryCopyKind = 'copy-report' | 'copy-model-activity';
type JobSummaryCopyResult = { readonly text: string };

function JobRow({
  controlPending,
  controlOutcome,
  onRunJobControl,
  onCheckSavedState,
  clipboardBusy,
  isClipboardBusy,
  job,
  copyPending,
  copyResult,
  artifactPage,
  narrationState,
  onArtifactPageChange,
  onArtifactPagerFocus,
  onNarrationStateChange,
  onCopyJobSummary,
  onRetireCopyResult,
  onOpenProject,
  onOpenTargetResults,
  onOpenCheckpointReview,
  onOpenBatchHistory,
  onOpenStartReview,
  onDownloadTargetResults,
  targetResultsPending,
  targetResultsFeedback,
  onResumeJob,
  onRetireRowGesturePresentation,
  onRequestCancel,
  onAcknowledgeJob,
  queuePosition,
  runner,
  scopeProjects,
  scopeRevalidationStatus,
  compact = false,
  openChecks,
  earlier = false,
}: {
  controlPending: AutomationJobControlKind | null;
  controlOutcome: AutomationJobControlOutcomeRecord | null;
  onRunJobControl: (jobId: string, jobName: string, command: AutomationJobControlCommand) => Promise<void>;
  onCheckSavedState: (jobId: string, jobName: string) => Promise<void>;
  clipboardBusy: boolean;
  isClipboardBusy: () => boolean;
  job: AutomationJobRecord;
  copyPending: JobSummaryCopyKind | null;
  copyResult: JobSummaryCopyResult | null;
  artifactPage: number;
  narrationState: AutomationJobNarrationStateV1;
  onArtifactPageChange: (page: number) => void;
  onArtifactPagerFocus: (element: HTMLElement, action: 'next' | 'previous') => void;
  onNarrationStateChange: (state: AutomationJobNarrationStateV1) => void;
  onCopyJobSummary: (jobId: string, kind: JobSummaryCopyKind, text: string) => Promise<void>;
  onRetireCopyResult: (
    jobId: string,
    expected: JobSummaryCopyResult | null,
  ) => void;
  onOpenProject?: (projectId: string, reviewJobId?: string) => void;
  onOpenTargetResults: (jobId: string, trigger: HTMLElement) => void;
  onOpenCheckpointReview: (jobId: string, trigger: HTMLElement) => void;
  onOpenBatchHistory: (jobId: string, trigger: HTMLElement) => void;
  onOpenStartReview: (jobId: string, trigger: HTMLElement) => void;
  onDownloadTargetResults: (jobId: string, trigger: HTMLElement) => Promise<void>;
  targetResultsPending: boolean;
  targetResultsFeedback: string | null;
  onResumeJob: (jobId: string, jobName: string, trigger: HTMLElement) => Promise<void>;
  onRetireRowGesturePresentation: () => void;
  onRequestCancel: (jobId: string, jobName: string, copy: AutomationJobCancelCopy) => void;
  onAcknowledgeJob: (jobId: string, jobName: string, trigger: HTMLElement) => Promise<void>;
  queuePosition?: number;
  runner?: AutomationJobRunnerState;
  scopeProjects: readonly LibraryProject[] | null;
  scopeRevalidationStatus: MissionScopeRevalidationStatus;
  /** One line instead of a card: a running look and every run in History. */
  compact?: boolean;
  /** Checks of this run still open; undefined until read. */
  openChecks?: number;
  /** An older run folded under a newer one of the same work: its time tells it apart, so its time is its heading. */
  earlier?: boolean;
}) {
  const projects = useLibraryStore((state) => state.projects);
  const [seriesReviewOpen, setSeriesReviewOpen] = useState(false);
  const seriesProject = useRef<LibraryProject | null>(null);
  const seriesProjectId = job.plan.projectLookRollout?.projectId;
  const loadSeriesItems = useCallback(async () => {
    const ports = await projectSeriesReviewPorts();
    const { reconcileProjectSeriesRestoreV1 } = await import('@/lib/automation/project/jobs/projectSeriesRestore');
    const listed = await automationJobsDatabase.listItems(job.id);
    for (const item of listed.items) {
      if (item.libraryReviewJournal && item.libraryReviewJournal.state !== 'settled') {
        await reconcileProjectSeriesRestoreV1(job.id, item.ordinal, ports);
      }
    }
    seriesProject.current = seriesProjectId ? await ports.readProject(seriesProjectId) : null;
    return automationJobsDatabase.listItems(job.id);
  }, [job.id, seriesProjectId]);
  const readSeriesProject = useCallback(() => seriesProject.current, []);
  const loadRemainingSeries = useCallback(async () => {
    const { loadCreativeSeriesRemainingV1 } = await import('@/lib/automation/project/jobs/creativeSeriesContinuation');
    return loadCreativeSeriesRemainingV1(
      job.id,
      (projectId) => projectSyncAuthorityProjection(useLibraryStore.getState(), projectId) !== 'local-only',
    );
  }, [job.id]);
  const decideSeries = useCallback(async (request: ProjectSeriesReviewDecisionRequestV1) => {
    if (request.jobId !== job.id) return { status: 'unavailable' as const };
    const { decideProjectSeriesReviewV1 } = await import('@/lib/automation/project/jobs/projectSeriesRestore');
    const result = await decideProjectSeriesReviewV1(request, await projectSeriesReviewPorts());
    await Promise.all([useLibraryStore.getState().hydrateLibrary(), useAutomationJobsStore.getState().refresh()]);
    return result;
  }, [job.id]);
  const [localFeedback, setLocalFeedback] = useState<string | null>(null);
  const setFeedback = (text: string | null) => {
    onRetireCopyResult(job.id, copyResult);
    setLocalFeedback(text);
  };
  const feedback = localFeedback ?? targetResultsFeedback ?? copyResult?.text ?? null;
  const [rowPending, setPending] = useState<
    // No `cancel`: R107 leaves the cancel request un-`pending` on purpose, so
    // the runner's own transactions can never disable this row's controls.
    | 'resume'
    | 'review'
    | 'target-results'
    | 'copy-report'
    | 'copy-model-activity'
    | 'planning-receipt'
    | null
  >(null);
  const pending = controlPending ?? (targetResultsPending ? 'target-results' : copyPending ?? rowPending);
  const progress = automationJobProgress(job);
  const batchProgress = automationJobBatchProgress(job);
  const throughput = batchProgress
    ? automationJobThroughput(job, batchProgress)
    : null;
  const batchElapsedMs = batchProgress
    ? automationJobActiveElapsedMs(job)
    : null;
  const currentStep =
    job.steps.find((step) => step.status === 'running') ?? null;
  const failureReason =
    job.status === 'failed' && job.outcome.kind === 'failed'
      ? storedRunReason(job.outcome.error, 'run')
      : null;
  const failure = failureReason && (failureReason.known ? failureReason.text : ACTIVITY_COPY.jobFailed);
  const failureDetails = failureReason && !failureReason.known
    ? <div className="mt-1"><StoredReasonDetails stored={failureReason.stored} /></div> : null;
  const interrupted =
    job.status === 'interrupted' ? automationJobInterruptedMessage(job) : null;
  const uncertainty = automationJobUncertaintyMessage(job);
  const project = automationJobProjectIdentity(job, projects);
  const projectTarget =
    job.plan.target.kind === 'project' ? job.plan.target : null;
  const currentProject =
    scopeProjects && projectTarget
      ? (scopeProjects.find(
          (candidate) => candidate.id === projectTarget.projectId,
        ) ?? null)
      : null;
  const missionScope =
    scopeRevalidationStatus === 'ready'
      ? automationJobMissionScopePresentation(job, currentProject)
      : null;
  const report =
    job.artifacts.find(
      (
        artifact,
      ): artifact is Extract<AutomationJobArtifact, { kind: 'report' }> =>
        artifact.kind === 'report',
    ) ?? null;
  const reportSummary = report
    ? automationJobReportSummary(job, report.summary)
    : null;
  const outcomeSummary = automationJobOutcomeSummary(job);
  const selectedTargetCount = automationJobSelectedTargetCount(job);
  const technicalCorrelation = automationJobTechnicalCorrelation(job);
  const plannerLine = automationJobPlannerLine(job);
  const plannerDetails = automationJobPlannerTechnicalDetails(job);
  const modelActivity = automationJobModelActivity(job);
  const resumeMessage = automationJobResumeMessage(job);
  const interactiveRun = interactiveAgentRunJobPresentation(job);
  const resumeAvailability = automationJobResumeAvailability(runner);
  // Resume arrives where Pause was, so a second press on Pause would start the run again.
  const resumeHeld = useStartHeldAfterStop(job.status === 'queued' || job.status === 'running');
  const resumeUnavailableDescriptionId = `automation-job-${job.id}-resume-unavailable`;
  const requiresReview = automationJobRequiresReview(job);
  const isLook = job.plan.kind === 'project-method-v1';
  // A started batch shows its counts as numbers (docs/design/dialog-language.md, "Stat row"); the sentence stays below.
  const statCounts = automationJobStatCounts(job, openChecks);
  const batchStats = statCounts ? [
    { label: 'Done', value: statCounts.processed.toLocaleString('en-US') },
    { label: 'Skipped', value: statCounts.skipped.toLocaleString('en-US') },
    ...(statCounts.resolved ? [{ label: 'Resolved', value: statCounts.resolved.toLocaleString('en-US') }] : []),
    ...(statCounts.needsCheck > 0 ? [{ label: 'Need you', value: statCounts.needsCheck.toLocaleString('en-US') }] : []),
    ...(isLook ? [] : [{ label: 'Exported', value: statCounts.exported.toLocaleString('en-US') }]),
  ] : null;
  // Notices are rows with a glyph by meaning, not tinted paragraphs; every sentence stays whole.
  // An interrupted run says it once: what stopped, then the one thing to do before another run.
  const interruptedNext = interactiveRun.recoveryCopy ?? (project ? AUTOMATION_JOB_REVIEW_FIRST_COPY : null);
  const noticeRows: (DialogFact | null)[] = interrupted ? [
    { glyph: AlertTriangle, label: [interrupted, interruptedNext].filter(Boolean).join(' '), tone: 'danger' },
  ] : [
    uncertainty ? { label: uncertainty, tone: 'warn' } : null,
    failure ? { glyph: CircleAlert, label: failure, tone: 'danger' } : null,
    resumeMessage ? { glyph: Play, label: resumeMessage, tone: 'muted' } : null,
    interactiveRun.recoveryCopy ? { glyph: RefreshCw, label: interactiveRun.recoveryCopy, tone: 'muted' } : null,
    requiresReview && project ? { label: `Review Before Trying Again${project.available ? ' in the project.' : ': project is unavailable.'}`, tone: 'warn' } : null,
  ];
  const notices = noticeRows.filter((notice): notice is DialogFact => notice !== null);
  const displayedProgress = batchProgress ?? (isLook ? job.batchSummary : undefined) ?? progress;
  const isRunningLook = compact && job.status === 'running';
  // A look still waiting for its first photo has nothing to review: its button opens the project instead.
  const opensLookReview = isLook && !(job.status === 'queued' && displayedProgress.completed === 0);
  const progressLabel = isRunningLook
    ? `${displayedProgress.completed.toLocaleString('en-US')} of ${displayedProgress.total.toLocaleString('en-US')}`
    : isLook
      ? `${countText(displayedProgress.completed)} of ${countNoun(displayedProgress.total, 'photo')}`
      : batchProgress
        ? automationJobBatchProgressLabel(batchProgress)
        : `${displayedProgress.completed} of ${countNoun(displayedProgress.total, 'step')} finished or skipped`;
  const progressMaximum = Math.max(displayedProgress.total, 1);
  // A run over photos draws an arch for each; the steps of a recipe keep the bar.
  const progressMark = batchProgress || isLook
    ? <PhotoArches atWork={job.status === 'running'} done={displayedProgress.completed} failed={statCounts?.needsCheck} total={displayedProgress.total} />
    : <div className="h-1.5 overflow-hidden rounded-full bg-control-track"><ProgressFill percent={(displayedProgress.completed / progressMaximum) * 100} /></div>;
  const liveStatus = automationJobLiveStatus(job);
  const displayName = automationJobDisplayName(job);
  const title = project
    ? isLook && job.status === 'running'
      ? ACTIVITY_COPY.applyingLook(displayName, project.name)
      : ACTIVITY_COPY.lookInProject(displayName, project.name)
    : displayName;
  const rowMoment = automationJobRowTime(job);
  const rowWhen = whenText(rowMoment.at);
  const rowTime = rowMoment.word ? `${rowMoment.word} ${whenFragment(rowWhen)}` : rowWhen;
  const rowExactTime = exactTimeTitle(rowMoment.at);
  // CR8 — the aggregate pixel-check sentence for a job that settles while this
  // card is mounted. The narration gate decides it rides only the terminal
  // status transition; this hook decides only whether a sentence exists.
  const criticSummary = useAutomationJobTerminalCriticSummary(job);
  const resume = (trigger: HTMLElement) => {
    setFeedback(null);
    void onResumeJob(job.id, displayName, trigger);
  };
  const runJobControl = (command: AutomationJobControlCommand) => {
    setFeedback(null);
    void onRunJobControl(job.id, displayName, command);
  };
  const copyReport = async () => {
    if (!report || isClipboardBusy()) return;
    const jobId = job.id;
    const text = reportSummary ?? '';
    setFeedback(null);
    await onCopyJobSummary(jobId, 'copy-report', text);
  };
  const copyModelActivity = async () => {
    const jobId = job.id;
    const handoff = automationJobModelActivityHandoffText(job);
    if (!handoff || isClipboardBusy()) return;
    setFeedback(null);
    await onCopyJobSummary(jobId, 'copy-model-activity', handoff);
  };
  const downloadReport = () => {
    if (!report) return;
    try {
      // Use the shared download path: it defers Blob URL revocation so browsers
      // (notably Safari) can consume the click before the URL is released.
      saveTextFile(
        `${APP_SLUG}-job-${job.id}-summary.md`,
        (reportSummary ?? '') + '\n',
        'text/markdown;charset=utf-8',
      );
      setFeedback('Report summary download requested. Confirm it saved.');
    } catch {
      setFeedback('Could not download the report summary.');
    }
  };

  const cancelCopy = automationJobCancelCopy(job);
  const markReviewed = async (trigger: HTMLElement) => {
    // Preserve the row's Cancel lock; the dialog retains acknowledgement evidence.
    setPending('review');
    setFeedback(null);
    try { await onAcknowledgeJob(job.id, displayName, trigger); }
    finally { setPending(null); }
  };

  const moreDetailsProps: JobRowMoreDetailsProps = {
    job,
    project,
    queuePosition,
    plannerLine,
    interactiveRun,
    batchProgress,
    batchElapsedMs,
    throughput,
    seriesProjectId,
    seriesReviewOpen,
    onToggleSeriesReview: () => setSeriesReviewOpen((open) => !open),
    loadSeriesItems,
    readSeriesProject,
    decideSeries,
    loadRemainingSeries,
    missionScope,
    scopeRevalidationStatus,
    artifactPage,
    onArtifactPageChange,
    onArtifactPagerFocus,
    pending,
    controlPending,
    clipboardBusy,
    onOpenStartReview,
    onRetireRowGesturePresentation,
    onOpenBatchHistory,
    runJobControl,
    onOpenCheckpointReview,
    opensLookReview,
    onOpenProject,
    markReviewed,
    report,
    copyReport,
    downloadReport,
    onOpenTargetResults,
    setFeedback,
    onDownloadTargetResults,
    onCheckSavedState,
    displayName,
    technicalCorrelation,
    plannerDetails,
    selectedTargetCount,
    modelActivity,
    copyModelActivity,
  };
  const needsYou = !isRunningLook && (statCounts?.needsCheck ?? 0) > 0;
  // A run that waits on the person but has no project to open, and nothing to resume or stop: Acknowledge is its one
  // action, so the card shows it instead of leaving it under More.
  const acknowledgeInRow = !compact && automationJobNeedsAttention(job) && !(project?.available && onOpenProject)
    && !(interactiveRun.showGenericRunnerControls && (canResumeAutomationJob(job) || cancelCopy));
  const compactSummary = !isLook && !statCounts ? automationJobOutcomeLabel(job) : activityRunSummary(
    job.status, statCounts, job.outcome && job.batchSummary ? job.batchSummary.total - job.batchSummary.completed : 0,
  );
  // The compact row's More: after the actions on a running Look, before them otherwise.
  const moreDetails = (
    <CompactJobRowMore moreDetailsProps={{
      ...moreDetailsProps,
      // A running Look keeps Stop out of the row's line; it ends More, apart from the rest, with the same confirm.
      stop: isRunningLook && interactiveRun.showGenericRunnerControls && cancelCopy ? (
        <button
          className="btn btn-quiet focus-ring mo-press ml-auto inline-flex min-h-7 items-center gap-1 rounded px-3 text-[12px] bg-button-fill font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
          disabled={
            rowPending !== null || copyPending !== null ||
            job.control.kind === 'cancel'
          }
          onClick={() => onRequestCancel(job.id, displayName, cancelCopy)}
          type="button"
        >
          <Square aria-hidden="true" className="h-3.5 w-3.5" />
          <span className="inline-flex [&>[data-reserve]]:justify-items-start"><SteadyLabel busy={job.control.kind === 'cancel'} rest="Stop" working="Stopping…" /></span>
        </button>
      ) : null,
    }} />
  );

  return !compact ? (
    <article
      className="rounded-floating bg-control-fill p-3 ring-1 ring-inset ring-hairline sm:p-4"
      aria-labelledby={'automation-job-' + job.id}
      data-automation-job={job.id}
      data-automation-job-status={job.status}
      tabIndex={-1}
    >
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="min-w-0 break-words text-[13px] font-medium" id={'automation-job-' + job.id}>
          {title}
        </h3>
        <span className="shrink-0 text-[11px] leading-4 text-secondary tabular-nums" title={rowExactTime}>{rowTime}</span>
      </div>
      <div className="text-[12px] leading-4 text-secondary"><RunStarterNote job={job} /></div>

      {/*
        This region used to carry `liveStatus` directly, which changes on every
        completed target: a 1,000-target batch queued up to 1,000 announcements,
        and every running card opened its own channel in parallel. The gate
        behind this component reduces that to milestones. The count itself stays
        visible in the progress row below.
      */}
      <AutomationJobLiveRegion
        completed={displayedProgress.completed}
        criticSummary={criticSummary}
        jobName={displayName}
        message={liveStatus}
        narrationState={narrationState}
        onNarrationStateChange={onNarrationStateChange}
        status={job.status}
        total={displayedProgress.total}
      />
      <div className="mt-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-secondary">
          {isLook ? <span className="numeric">{progressLabel}</span> : <>
            <span>{batchProgress ? 'Photo progress' : currentStep?.label ?? 'Step progress'}</span>
            <span className="shrink-0 numeric">{displayedProgress.completed.toLocaleString('en-US')} of {displayedProgress.total.toLocaleString('en-US')} done</span>
          </>}
          <span className={job.status === 'running' || job.status === 'queued' ? 'sr-only'
            : `shrink-0 rounded border px-2 py-1 text-[11px] font-medium ${statusClass(job.status)}`}>
            {automationJobOutcomeLabel(job)}
          </span>
        </div>
        <div
          aria-label={progressLabel}
          aria-valuemax={progressMaximum}
          aria-valuemin={0}
          aria-valuenow={displayedProgress.completed}
          className="mt-1.5"
          role="progressbar"
        >
          {progressMark}
        </div>
      </div>

      {batchStats ? <div className="mt-3"><DialogStatRow label="Photo counts" stats={batchStats} /></div> : null}
      {/* Without counts of its own the sentence only repeats the stat row above it. */}
      {outcomeSummary && !isLook && (outcomeSummary.hasMetrics || !batchStats) ? (
        <p
          className={
            'mt-3 text-[12px] leading-4 ' +
            (outcomeSummary.hasMetrics
              ? 'font-medium text-primary'
              : 'text-secondary')
          }
        >
          {outcomeSummary.text}
        </p>
      ) : null}
      {notices.length > 0 ? <div className="mt-3"><DialogChecklist facts={notices} label="Notices" />{failureDetails}</div> : null}
      <div className="mt-3 flex flex-wrap gap-2" aria-label="Activity actions" role="group">
        {project?.available && onOpenProject ? (
          <button
            className={`btn focus-ring mo-press inline-flex min-h-7 items-center rounded border px-3 text-[12px] font-medium [@media(pointer:coarse)]:min-h-11 ${automationJobNeedsAttention(job)
              ? 'btn-solid border-action-border bg-action text-on-action hover:bg-action-hover'
              : 'btn-quiet border-transparent bg-button-fill text-primary hover:bg-button-fill-hover'}`}
            onClick={() => opensLookReview ? onOpenProject(project.id, job.id) : onOpenProject(project.id)}
            type="button"
          >
            {opensLookReview ? JOB_OUTCOME_COPY.reviewMethodResults : ACTIVITY_COPY.openProject}
          </button>
        ) : null}
        {/* Why this card has no Open Project; a run that needs review already says it in its notice. */}
        {project && !project.available && (interrupted || !requiresReview) ? (
          <span className="self-center text-[11px] text-muted">{PROJECT_EXPORT_ACTIVITY_COPY.unavailableProject}</span>
        ) : null}
        {interactiveRun.showGenericRunnerControls && job.status === 'queued' ? (
          <button
            aria-busy={controlPending === 'pause'}
            className="btn btn-quiet focus-ring mo-press inline-flex min-h-7 items-center gap-1 rounded px-3 text-[12px] bg-button-fill font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
            disabled={pending !== null}
            onClick={() => runJobControl({ kind: 'pause', requested: 'pause' })}
            type="button"
          >
            <Pause className="h-3.5 w-3.5" />
            Pause
          </button>
        ) : null}
        {interactiveRun.showGenericRunnerControls && job.status === 'running' ? (
          <button
            aria-busy={controlPending === 'pause'}
            className="btn btn-quiet focus-ring mo-press inline-flex min-h-7 items-center gap-1 rounded px-3 text-[12px] bg-button-fill font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
            disabled={pending !== null || job.control.kind !== 'none'}
            onClick={() => runJobControl({ kind: 'pause', requested: 'pause' })}
            type="button"
          >
            <Pause className="h-3.5 w-3.5" />
            {job.control.kind === 'pause'
              ? ACTIVITY_COPY.pausingLook
              : ACTIVITY_COPY.pauseLook}
          </button>
        ) : null}
        {interactiveRun.showGenericRunnerControls && canResumeAutomationJob(job) ? (
          <>
            <button
              aria-busy={controlPending === 'resume'}
              aria-describedby={
                resumeAvailability.disabled
                  ? resumeUnavailableDescriptionId
                  : undefined
              }
              className="btn btn-quiet focus-ring mo-press inline-flex min-h-7 items-center gap-1 rounded px-3 text-[12px] bg-button-fill font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
              disabled={pending !== null || resumeAvailability.disabled}
              {...busyRefusal(resumeHeld, (event) => void resume(event.currentTarget))}
              type="button"
            >
              <Play className="h-3.5 w-3.5" />
              Resume
            </button>
            {resumeAvailability.description ? (
              <p
                className="basis-full text-[11px] leading-4 text-muted"
                id={resumeUnavailableDescriptionId}
              >
                {resumeAvailability.description}
              </p>
            ) : null}
          </>
        ) : null}
        {interactiveRun.showGenericRunnerControls && cancelCopy ? (
          <button
            className="btn btn-quiet focus-ring mo-press inline-flex min-h-7 items-center gap-1 rounded px-3 text-[12px] bg-button-fill font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
            disabled={
              rowPending !== null || copyPending !== null ||
              job.control.kind === 'cancel'
            }
            onClick={() => onRequestCancel(job.id, displayName, cancelCopy)}
            type="button"
          >
            <Square aria-hidden="true" className="h-3.5 w-3.5" />
            {/* Only a running run shows "Stopping…", so only its button keeps room for it. */}
            {job.status === 'running'
              ? <span className="inline-flex [&>[data-reserve]]:justify-items-start"><SteadyLabel busy={job.control.kind === 'cancel'} rest="Stop" working="Stopping…" /></span>
              : 'Stop'}
          </button>
        ) : null}
        {acknowledgeInRow ? <>
          <AcknowledgeAlertButton busy={controlPending === 'acknowledge'} className={QUIET_ACTION_CLASS} disabled={pending !== null} onAcknowledge={markReviewed} />
          <p className="basis-full text-[11px] leading-4 text-muted">{AUTOMATION_JOBS_ACKNOWLEDGEMENT_HELP_COPY}</p>
        </> : null}
      </div>
      <details className="group/quiet mt-2 text-[11px] text-secondary" data-automation-job-more>
        <QuietSummary>{ACTIVITY_COPY.more}</QuietSummary>
        <JobRowMoreDetails {...moreDetailsProps} acknowledgeInRow={acknowledgeInRow} />
      </details>
      {job.control.kind !== 'none' ? (
        <p className="mt-2 text-[11px] text-secondary">
          {job.control.kind === 'cancel'
            ? // The stored control remains independent of the historical request outcome.
              (automationJobLateCancelNotice(job) ??
              'Stopping after this photo.')
            : 'Pausing after this photo.'}
        </p>
      ) : null}
      {controlOutcome ? <AutomationJobControlOutcome outcome={controlOutcome} /> : null}
      {feedback ? (
        <p className="mt-2 text-[11px] text-secondary" role="status">
          {feedback}
        </p>
      ) : null}
    </article>
  ) : (
    <article
      className="rounded-floating bg-control-fill px-3 py-1.5 ring-1 ring-inset ring-hairline"
      aria-labelledby={'automation-job-' + job.id}
      data-automation-job={job.id}
      data-automation-job-compact="true"
      data-automation-job-status={job.status}
      tabIndex={-1}
    >
      <AutomationJobLiveRegion
        completed={displayedProgress.completed}
        criticSummary={criticSummary}
        jobName={displayName}
        message={liveStatus}
        narrationState={narrationState}
        onNarrationStateChange={onNarrationStateChange}
        status={job.status}
        total={displayedProgress.total}
      />
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="min-w-0 truncate text-[13px] font-medium leading-5" id={'automation-job-' + job.id}>
          {earlier ? <><span className="sr-only">{title}, </span><span title={rowExactTime}>{rowTime}</span></> : title}
        </h3>
        {earlier ? null : <span className="shrink-0 text-[11px] leading-4 text-secondary tabular-nums" title={rowExactTime}>
          {rowTime}
        </span>}
      </div>
      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
        <p className={`min-w-0 flex-1 truncate text-[12px] leading-4 tabular-nums ${needsYou ? 'text-primary' : 'text-secondary'}`}>
          {needsYou ? <span aria-hidden="true" className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-warn align-middle" data-activity-needs-you /> : null}
          {isRunningLook ? progressLabel : compactSummary}
          <RunStarterNote job={job} separated />
        </p>
        {isRunningLook ? null : moreDetails}
        <div className="flex shrink-0 items-center gap-1.5" aria-label="Activity actions" role="group">
          {project?.available && onOpenProject ? (
            <button
              className="btn btn-quiet focus-ring mo-press inline-flex min-h-7 items-center rounded border border-transparent bg-button-fill px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
              onClick={() => opensLookReview ? onOpenProject(project.id, job.id) : onOpenProject(project.id)}
              type="button"
            >
              {opensLookReview ? JOB_OUTCOME_COPY.reviewMethodResults : ACTIVITY_COPY.openProject}
            </button>
          ) : null}
          {/* Why this row has no button. */}
          {project && !project.available ? (
            <span className="text-[11px] text-muted">{PROJECT_EXPORT_ACTIVITY_COPY.unavailableProject}</span>
          ) : null}
          {isRunningLook && interactiveRun.showGenericRunnerControls ? (
            <button
              aria-busy={controlPending === 'pause'}
              aria-label={job.control.kind === 'pause' ? ACTIVITY_COPY.pausingLook : ACTIVITY_COPY.pauseLook}
              className="btn btn-quiet focus-ring mo-press inline-flex min-h-7 items-center gap-1 rounded px-3 text-[12px] bg-button-fill font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
              disabled={pending !== null || job.control.kind !== 'none'}
              onClick={() => runJobControl({ kind: 'pause', requested: 'pause' })}
              title={ACTIVITY_COPY.pauseLook}
              type="button"
            >
              <Pause aria-hidden="true" className="h-3.5 w-3.5" />
              {job.control.kind === 'pause' ? ACTIVITY_COPY.pausingLook : ACTIVITY_COPY.pause}
            </button>
          ) : null}
        </div>
        {isRunningLook ? moreDetails : null}
      </div>
      {isRunningLook ? (
        <div
          aria-label={progressLabel}
          aria-valuemax={progressMaximum}
          aria-valuemin={0}
          aria-valuenow={displayedProgress.completed}
          className="mt-1.5"
          role="progressbar"
        >
          {progressMark}
        </div>
      ) : null}
      {notices.length > 0 ? <div className="mt-2"><DialogChecklist facts={notices} label="Notices" />{failureDetails}</div> : null}
      {job.control.kind !== 'none' ? (
        <p className="mt-1.5 text-[11px] text-secondary">
          {job.control.kind === 'cancel'
            ? (automationJobLateCancelNotice(job) ??
              'Stopping after this photo.')
            : 'Pausing after this photo.'}
        </p>
      ) : null}
      {controlOutcome ? <AutomationJobControlOutcome outcome={controlOutcome} /> : null}
      {feedback ? (
        <p className="mt-1.5 text-[11px] text-secondary" role="status">
          {feedback}
        </p>
      ) : null}
    </article>
  );
}

interface JobRowMoreDetailsProps {
  job: AutomationJobRecord;
  project: ReturnType<typeof automationJobProjectIdentity>;
  queuePosition?: number;
  plannerLine: ReturnType<typeof automationJobPlannerLine>;
  interactiveRun: ReturnType<typeof interactiveAgentRunJobPresentation>;
  batchProgress: ReturnType<typeof automationJobBatchProgress>;
  batchElapsedMs: number | null;
  throughput: ReturnType<typeof automationJobThroughput>;
  seriesProjectId?: string;
  seriesReviewOpen: boolean;
  onToggleSeriesReview: () => void;
  loadSeriesItems: () => Promise<Awaited<ReturnType<typeof automationJobsDatabase.listItems>>>;
  readSeriesProject: () => LibraryProject | null;
  decideSeries: ComponentProps<typeof ProjectSeriesReview>['onDecision'];
  loadRemainingSeries: ComponentProps<typeof ProjectSeriesContinuationPanel>['loadRemaining'];
  missionScope: ReturnType<typeof automationJobMissionScopePresentation>;
  scopeRevalidationStatus: MissionScopeRevalidationStatus;
  artifactPage: number;
  onArtifactPageChange: (page: number) => void;
  onArtifactPagerFocus: (element: HTMLElement, action: 'next' | 'previous') => void;
  pending: string | null;
  controlPending: AutomationJobControlKind | null;
  clipboardBusy: boolean;
  onOpenStartReview: (jobId: string, trigger: HTMLElement) => void;
  onRetireRowGesturePresentation: () => void;
  onOpenBatchHistory: (jobId: string, trigger: HTMLElement) => void;
  runJobControl: (command: AutomationJobControlCommand) => void;
  onOpenCheckpointReview: (jobId: string, trigger: HTMLElement) => void;
  opensLookReview: boolean;
  onOpenProject?: (projectId: string, reviewJobId?: string) => void;
  markReviewed: (trigger: HTMLElement) => Promise<void>;
  /** The row shows Acknowledge Alert itself, so More does not repeat it. */
  acknowledgeInRow?: boolean;
  report: Extract<AutomationJobArtifact, { kind: 'report' }> | null;
  copyReport: () => Promise<void>;
  downloadReport: () => void;
  onOpenTargetResults: (jobId: string, trigger: HTMLElement) => void;
  setFeedback: (text: string | null) => void;
  onDownloadTargetResults: (jobId: string, trigger: HTMLElement) => Promise<void>;
  onCheckSavedState: (jobId: string, jobName: string) => Promise<void>;
  displayName: string;
  technicalCorrelation: ReturnType<typeof automationJobTechnicalCorrelation>;
  plannerDetails: ReturnType<typeof automationJobPlannerTechnicalDetails>;
  selectedTargetCount: ReturnType<typeof automationJobSelectedTargetCount>;
  modelActivity: ReturnType<typeof automationJobModelActivity>;
  copyModelActivity: () => Promise<void>;
  stop?: ReactNode;
}

function CompactJobRowMore({ moreDetailsProps }: {
  moreDetailsProps: JobRowMoreDetailsProps;
}) {
  return (
    <details
      className="group/quiet flex-none text-[11px] text-secondary open:order-last open:mt-1 open:basis-full open:border-t open:border-hairline open:pt-2"
      data-automation-job-more
      data-details-inline
    >
      <QuietSummary>{ACTIVITY_COPY.more}</QuietSummary>
      <JobRowMoreDetails {...moreDetailsProps} />
    </details>
  );
}

const QUIET_ACTION_CLASS = 'btn btn-quiet focus-ring mo-press inline-flex min-h-7 items-center gap-1 rounded px-3 text-[12px] bg-button-fill font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11';
const GHOST_ACTION_CLASS = 'btn btn-ghost focus-ring mo-press inline-flex min-h-7 items-center gap-1 rounded px-2 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary [@media(pointer:coarse)]:min-h-11';
const ACTION_ITEM_CLASS = `${MENU_ROW_CLASS} ${MENU_ROW_ICON_CLASS} ${MENU_ROW_DIM_ALL_CLASS}`;

function AcknowledgeAlertButton({ busy, className, disabled, onAcknowledge }: {
  readonly busy: boolean;
  readonly className: string;
  readonly disabled: boolean;
  readonly onAcknowledge: (trigger: HTMLElement) => Promise<void>;
}) {
  return (
    <button aria-busy={busy} className={className} disabled={disabled} onClick={(event) => void onAcknowledge(event.currentTarget)} type="button">
      {busy ? <BusyMark /> : <ShieldCheck className="h-3.5 w-3.5" />}
      Acknowledge Alert
    </button>
  );
}

/** Record keeping for one run: its report, its results file, its pin and a fresh read of its saved state. */
function JobRowActionsMenu({ clipboardBusy, controlPending, onCheck, onCopyReport, onDownloadReport, onDownloadResults, onPin, pending, pinned }: {
  clipboardBusy: boolean;
  controlPending: AutomationJobControlKind | null;
  onCheck: () => void;
  onCopyReport: (() => void) | null;
  onDownloadReport: (() => void) | null;
  onDownloadResults: ((trigger: HTMLElement) => void) | null;
  onPin: () => void;
  pending: string | null;
  pinned: boolean;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  // The menu closes as an item starts, so its button carries the wait.
  const working = pending === 'copy-report' || pending === 'target-results' || controlPending === 'pin' || controlPending === 'check';
  return (
    <DropdownMenu.Root>
      <Tooltip content={ACTIVITY_COPY.moreActions}>
        <DropdownMenu.Trigger asChild>
          <button
            aria-busy={working}
            aria-label={ACTIVITY_COPY.moreActions}
            className={`${GHOST_ACTION_CLASS} min-w-7 justify-center`}
            ref={trigger}
            type="button"
          >
            {working ? <BusyMark /> : <MoreHorizontal aria-hidden="true" className="h-4 w-4" />}
          </button>
        </DropdownMenu.Trigger>
      </Tooltip>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="start" sideOffset={4} {...MENU_PLACEMENT} aria-label={ACTIVITY_COPY.moreActions} className={`min-w-48 ${MENU_SURFACE_CLASS}`}>
          {onCopyReport ? (
            <DropdownMenu.Item className={ACTION_ITEM_CLASS} disabled={pending !== null || clipboardBusy} onSelect={onCopyReport}>
              <Copy aria-hidden="true" className="h-3.5 w-3.5" />
              Copy Report Summary
            </DropdownMenu.Item>
          ) : null}
          {onDownloadReport ? (
            <DropdownMenu.Item className={ACTION_ITEM_CLASS} disabled={clipboardBusy} onSelect={onDownloadReport}>
              <Download aria-hidden="true" className="h-3.5 w-3.5" />
              Download Report Summary
            </DropdownMenu.Item>
          ) : null}
          {onDownloadResults ? (
            <DropdownMenu.Item className={ACTION_ITEM_CLASS} disabled={pending !== null} onSelect={() => { if (trigger.current) onDownloadResults(trigger.current); }}>
              <Download aria-hidden="true" className="h-3.5 w-3.5" />
              {pending === 'target-results' ? AUTOMATION_JOB_TARGET_RESULTS_COPY.preparing : AUTOMATION_JOB_TARGET_RESULTS_COPY.download}
            </DropdownMenu.Item>
          ) : null}
          {onCopyReport || onDownloadReport || onDownloadResults ? <DropdownMenu.Separator className={MENU_SEPARATOR_CLASS} /> : null}
          <DropdownMenu.Item className={ACTION_ITEM_CLASS} disabled={pending !== null} onSelect={onPin}>
            <Pin aria-hidden="true" className="h-3.5 w-3.5" />
            {pinned ? 'Unpin' : 'Pin'}
          </DropdownMenu.Item>
          <DropdownMenu.Item className={ACTION_ITEM_CLASS} disabled={pending !== null} onSelect={onCheck}>
            <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />
            {controlPending === 'check' ? AUTOMATION_JOB_CONTROL_OUTCOME_COPY.checking : AUTOMATION_JOB_CONTROL_OUTCOME_COPY.check}
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function JobRowMoreDetails({
  job,
  project,
  queuePosition,
  plannerLine,
  interactiveRun,
  batchProgress,
  batchElapsedMs,
  throughput,
  seriesProjectId,
  seriesReviewOpen,
  onToggleSeriesReview,
  loadSeriesItems,
  readSeriesProject,
  decideSeries,
  loadRemainingSeries,
  missionScope,
  scopeRevalidationStatus,
  artifactPage,
  onArtifactPageChange,
  onArtifactPagerFocus,
  pending,
  controlPending,
  clipboardBusy,
  onOpenStartReview,
  onRetireRowGesturePresentation,
  onOpenBatchHistory,
  runJobControl,
  onOpenCheckpointReview,
  opensLookReview,
  onOpenProject,
  markReviewed,
  acknowledgeInRow = false,
  report,
  copyReport,
  downloadReport,
  onOpenTargetResults,
  setFeedback,
  onDownloadTargetResults,
  onCheckSavedState,
  displayName,
  technicalCorrelation,
  plannerDetails,
  selectedTargetCount,
  modelActivity,
  copyModelActivity,
  stop,
}: JobRowMoreDetailsProps) {
  const elapsedMs = automationJobActiveElapsedMs(job);
  const hasTargetResults = job.plan.kind === 'project-batch-v1' || job.plan.kind === 'project-look-rollout-v1' || job.plan.kind === 'creative-series-adaptation-v1';
  const reportReady = report !== null && (job.status === 'succeeded' || job.status === 'failed' || job.status === 'interrupted' || job.status === 'cancelled');
  // In the order a person needs them: the first is filled, the rest are plain text. The row above holds any solid button.
  const candidates: ({ key: string; render: (look: string) => ReactNode } | null)[] = [
    job.status === 'queued' && job.notBeforeAt !== undefined ? { key: 'start-now', render: look => (
      <button
        aria-busy={pending === 'start-now'}
        className={look}
        disabled={pending !== null}
        onClick={() => runJobControl({ kind: 'start-now', requested: null })}
        type="button"
      >
        {pending === 'start-now' ? (
          <BusyMark />
        ) : (
          <Play className="h-3.5 w-3.5" />
        )}
        Start Now
      </button>
    ) } : null,
    hasTargetResults ? { key: 'results', render: look => (
      <button
        className={look}
        disabled={pending !== null}
        onClick={(event) => {
          onRetireRowGesturePresentation();
          onOpenTargetResults(job.id, event.currentTarget);
        }}
        type="button"
      >
        {automationJobHasSkippedPhotos(job) ? JOB_OUTCOME_COPY.reviewSkipped : AUTOMATION_JOB_TARGET_RESULTS_COPY.review}
      </button>
    ) } : null,
    automationJobNeedsAttention(job) && !acknowledgeInRow ? { key: 'acknowledge', render: look => (
      <AcknowledgeAlertButton busy={controlPending === 'acknowledge'} className={look} disabled={pending !== null} onAcknowledge={markReviewed} />
    ) } : null,
    opensLookReview && project?.available && onOpenProject ? { key: 'open-project', render: look => (
      <button
        className={look}
        onClick={() => onOpenProject(project.id)}
        type="button"
      >
        {ACTIVITY_COPY.openProject}
      </button>
    ) } : null,
    job.status === 'queued' && job.plan.kind === 'project-batch-v1' ? { key: 'start-review', render: look => (
      <button
        className={look}
        disabled={pending !== null}
        onClick={(event) => onOpenStartReview(job.id, event.currentTarget)}
        type="button"
      >
        <Clock aria-hidden="true" className="h-3.5 w-3.5" />
        {job.notBeforeAt === undefined ? JOB_START_REVIEW_COPY.set : JOB_START_REVIEW_COPY.change}
      </button>
    ) } : null,
    interactiveRun.isInteractiveAgentRun ? { key: 'checkpoint', render: look => (
      <button
        className={look}
        disabled={pending !== null}
        onClick={(event) => {
          onRetireRowGesturePresentation();
          onOpenCheckpointReview(job.id, event.currentTarget);
        }}
        type="button"
      >
        {INTERACTIVE_RUN_CHECKPOINT_REVIEW_COPY.review}
      </button>
    ) } : null,
    job.plan.kind === 'project-batch-v1' ? { key: 'history', render: look => (
      <button
        className={look}
        disabled={pending !== null}
        onClick={(event) => {
          onRetireRowGesturePresentation();
          onOpenBatchHistory(job.id, event.currentTarget);
        }}
        type="button"
      >
        {JOB_HISTORY_REVIEW_COPY.inspect}
      </button>
    ) } : null,
  ];
  const actions = candidates.filter(action => action !== null);
  return (
    <>
        <p className="mt-0.5 text-[11px] text-muted">
          {job.outcome ? 'Finished' : 'Updated'} {formatTime(automationJobEndedAt(job))}
          {job.outcome && !batchProgress && elapsedMs !== null ? ` · took ${formatAutomationJobDuration(elapsedMs)}` : ''}
        </p>
        {queuePosition ? (
          <p className="mt-1 text-[11px] leading-4 text-secondary">
            Position {queuePosition} in the queue
          </p>
        ) : null}
        {job.status === 'queued' && job.notBeforeAt !== undefined ? (
          <p className="mt-1 text-[11px] leading-4 text-secondary">
            Starts no earlier than {formatTime(job.notBeforeAt)}.
          </p>
        ) : null}
        {plannerLine ? (
          <p className="mt-1 break-words text-[11px] leading-4 text-secondary">
            {plannerLine}
          </p>
        ) : null}
        {interactiveRun.isInteractiveAgentRun ? (
          <p className="mt-1 text-[11px] leading-4 text-secondary">
            Editor recovery checkpoint
          </p>
        ) : null}
        {batchProgress ? (
          <p className="mt-2 text-[11px] leading-4 text-secondary">
            {automationJobBatchProgressLabel(batchProgress)} ·{' '}
            {countNoun(batchProgress.exported, 'browser download request')}{' '}
            initiated
            {job.status === 'running' &&
            job.batchSummary?.activeOrdinal !== null &&
            job.batchSummary?.activeOrdinal !== undefined
              ? ` · Working on photo ${job.batchSummary.activeOrdinal + 1}`
              : ''}
            {batchElapsedMs === null
              ? ' · running time not recorded'
              : ` · ran for ${formatAutomationJobDuration(batchElapsedMs)}`}
          </p>
        ) : null}
        {throughput ? (
          <p className="mt-1 text-[11px] leading-4 text-secondary">
            About {formatAutomationJobRate(throughput.targetsPerMinute ?? 0)} ·{' '}
            {throughput.estimatedRemainingMs === null
              ? 'time left unavailable'
              : `about ${formatAutomationJobDuration(throughput.estimatedRemainingMs)} left`}
          </p>
        ) : null}
        <AutomationJobCriticDisclosure job={job} />
        {seriesProjectId && automationJobAllowsSeriesReviewV1(job) ? (
          <div className="mt-3">
            <button type="button" className="btn btn-quiet focus-ring mo-press min-h-7 rounded px-3 py-1.5 text-[12px] bg-button-fill font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
              aria-expanded={seriesReviewOpen} onClick={onToggleSeriesReview}>
              {AUTOMATION_JOB_SERIES_COPY.review}
            </button>
            {seriesReviewOpen ? <Suspense fallback={<WaitRows className="mt-2" name="the series review" rows={3} status={AUTOMATION_JOB_SERIES_COPY.loading} />}>
              <ProjectSeriesReview jobId={job.id} loadItems={loadSeriesItems} readProject={readSeriesProject} onDecision={decideSeries} />
              {job.plan.kind === 'creative-series-adaptation-v1' && job.status === 'interrupted' && job.lease === null
                ? <ProjectSeriesContinuationPanel loadRemaining={loadRemainingSeries} /> : null}
            </Suspense> : null}
          </div>
        ) : null}
        <MissionScopeDetails
          hasScope={job.plan.projectMissionScope !== undefined}
          presentation={missionScope}
          revalidationStatus={scopeRevalidationStatus}
        />
        <ArtifactList
          job={job}
          onPageChange={onArtifactPageChange}
          onPagerFocus={onArtifactPagerFocus}
          page={artifactPage}
        />
        <div className="mt-3 flex flex-wrap items-center gap-2" data-automation-job-more-actions>
          {actions.map((action, index) => <Fragment key={action.key}>{action.render(index === 0 ? QUIET_ACTION_CLASS : GHOST_ACTION_CLASS)}</Fragment>)}
          <JobRowActionsMenu
            clipboardBusy={clipboardBusy}
            controlPending={controlPending}
            onCheck={() => { void onCheckSavedState(job.id, displayName); }}
            onCopyReport={reportReady ? () => { void copyReport(); } : null}
            onDownloadReport={reportReady ? downloadReport : null}
            onDownloadResults={hasTargetResults ? (trigger) => {
              setFeedback(null);
              void onDownloadTargetResults(job.id, trigger);
            } : null}
            onPin={() => runJobControl({ kind: 'pin', requested: !job.pinned })}
            pending={pending}
            pinned={job.pinned}
          />
          {stop}
          {automationJobNeedsAttention(job) && !acknowledgeInRow ? (
            <p className="basis-full text-[11px] leading-4 text-muted">
              {AUTOMATION_JOBS_ACKNOWLEDGEMENT_HELP_COPY}
            </p>
          ) : null}
        </div>
        <DetailsPanel summary="Technical Details">
          <dl className="mt-2 grid gap-x-3 gap-y-1 break-all sm:grid-cols-[auto_1fr]">
            {project ? (
              <>
                <dt className="text-muted">Project ID</dt>
                <dd>{project.id}</dd>
              </>
            ) : null}
            <dt className="text-muted">Run ID</dt>
            <dd>{job.id}</dd>
            {technicalCorrelation.hidden ? (
              <>
                <dt className="text-muted">Internal Correlation</dt>
                <dd>{technicalCorrelation.message}</dd>
              </>
            ) : (
              <>
                <dt className="text-muted">Dedupe Key</dt>
                <dd>{technicalCorrelation.dedupeKey}</dd>
                {technicalCorrelation.planFingerprint ? (
                  <>
                    <dt className="text-muted">Plan Fingerprint</dt>
                    <dd>{technicalCorrelation.planFingerprint}</dd>
                  </>
                ) : null}
              </>
            )}
            {plannerDetails ? (
              <>
                <dt className="text-muted">Unverified Planner Fingerprint</dt>
                <dd>{plannerDetails.fingerprint}</dd>
                <dt className="text-muted">Unverified Planner Created</dt>
                <dd>{plannerDetails.plannedAt}</dd>
                <dt className="text-muted">Unverified Planner Source</dt>
                <dd>{plannerDetails.source}</dd>
                <dt className="text-muted">Unverified Planner Intent</dt>
                <dd>{plannerDetails.intent}</dd>
                <dt className="text-muted">Unverified Planner Role</dt>
                <dd>{plannerDetails.role}</dd>
              </>
            ) : null}
            {selectedTargetCount !== null ? (
              <>
                <dt className="text-muted">Selected Photos</dt>
                <dd>{selectedTargetCount}</dd>
              </>
            ) : null}
          </dl>
        </DetailsPanel>
        {modelActivity ? (
          <DetailsPanel summary="Model Activity">
            <div className="mt-2 space-y-1 leading-4">
              <p>{modelActivity.planner}</p>
              {modelActivity.activitySummary ? (
                <p>{modelActivity.activitySummary}</p>
              ) : null}
              <p>{modelActivity.recipeSummary}</p>
              <p>{modelActivity.replaySummary}</p>
              <p className="text-muted">{modelActivity.safetyNotice}</p>
            </div>
            <button
              aria-busy={pending === 'copy-model-activity'}
              className="btn btn-quiet focus-ring mo-press mt-2 inline-flex min-h-7 items-center gap-1 rounded px-3 text-[11px] bg-button-fill font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
              disabled={pending !== null || clipboardBusy}
              onClick={() => void copyModelActivity()}
              type="button"
            >
              {pending === 'copy-model-activity' ? (
                <BusyMark />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              Copy Model Activity
            </button>
          </DetailsPanel>
        ) : null}
    </>
  );
}

/**
 * Local-first durable job history. The coordinator owns execution and this
 * surface records only operator control intent.
 */
// ── 5. Dialog Store and Render Closure ─────────────────────────────────────────

export function activityJobsForProject(
  jobs: readonly AutomationJobRecord[],
  recipeHistoryProjectId: string | null,
): readonly AutomationJobRecord[] {
  if (recipeHistoryProjectId === null) return jobs;
  return jobs.filter(
    (job) => job.plan.target.kind === 'project' && job.plan.target.projectId === recipeHistoryProjectId,
  );
}

/** History this short is read at a glance; a search field above it is one more thing to read. */
const HISTORY_SEARCH_FROM = 5;

export function ActivityDialog({
  exactTarget = null,
  recipeHistoryProjectId = null,
  focusAttention = false,
  onExactTargetResolved,
  onOpenChange,
  open,
  runnerConnected = false,
  runner,
  onOpenProject,
  onOpenProjects,
  onClearProjectScope,
  onReturnFromTargetResults,
}: ActivityDialogProps) {
  const [clearedProjectScope, setClearedProjectScope] = useState<string | null>(null);
  useLayoutEffect(() => {
    setClearedProjectScope(null);
  }, [open, recipeHistoryProjectId]);
  const activeProjectId =
    recipeHistoryProjectId !== null && clearedProjectScope !== recipeHistoryProjectId
      ? recipeHistoryProjectId
      : null;
  const clearProjectScope = useCallback(() => {
    if (recipeHistoryProjectId === null) return;
    setClearedProjectScope(recipeHistoryProjectId);
    onClearProjectScope?.();
  }, [onClearProjectScope, recipeHistoryProjectId]);
  const hydrationState = useAutomationJobsStore(
    (state) => state.hydrationState,
  );
  const allJobs = useAutomationJobsStore((state) => state.jobs);
  const jobs = useMemo(() => activityJobsForProject(allJobs, activeProjectId), [allJobs, activeProjectId]);
  const corruptCount = useAutomationJobsStore((state) => state.corruptCount);
  const error = useAutomationJobsStore((state) => state.error);
  const refreshError = useAutomationJobsStore((state) => state.refreshError);
  const mutationError = useAutomationJobsStore((state) => state.mutationError);
  const hydrate = useAutomationJobsStore((state) => state.hydrate);
  const refresh = useAutomationJobsStore((state) => state.refresh);
  const projects = useLibraryStore((state) => state.projects);
  const sections = useMemo(() => automationJobSections(jobs), [jobs]);
  const [historyQuery, setHistoryQuery] = useState('');
  const exactTargetRequestToken = exactTarget?.requestToken ?? null;
  const historyJobs = useMemo(() => sections.find((section) => section.id === 'history')?.jobs ?? [], [sections]);
  const historyGroups = useMemo(() => groupActivityHistory(historyJobs), [historyJobs]);
  const visibleHistoryJobs = filterAutomationJobsHistory(
    historyJobs,
    exactTargetRequestToken === null ? historyQuery : '',
    projects,
  );
  const emptyPresentation = activeProjectId && corruptCount === 0 && refreshError === null
    ? { heading: ACTIVITY_COPY.emptyRecipeHistory, body: ACTIVITY_COPY.emptyRecipeHistoryHint }
    : automationJobsEmptyPresentation(corruptCount, refreshError !== null);
  const historyProject = projects.find(project => project.id === activeProjectId);
  useEffect(() => {
    if (exactTargetRequestToken !== null) setHistoryQuery('');
  }, [exactTargetRequestToken]);
  // Dialog ownership keeps the confirmation answerable when its row changes section.
  const [cancelConfirmation, setCancelConfirmation] = useState<{
    copy: AutomationJobCancelCopy;
    jobId: string;
    jobName: string;
  } | null>(null);
  useLayoutEffect(() => {
    if (!open) {
      setCancelConfirmation(null);
    }
  }, [open]);
  const jobCount = sections.reduce(
    (total, section) => total + section.jobs.length,
    0,
  );
  const exportRows = useActivityExportRows(activeProjectId);
  const openChecks = useLookRunOpenChecks(jobs, projects);
  const runningExports = exportRows.filter(row => row.kind === 'running');
  const finishedExports = exportRows.filter(row => row.kind === 'finished');
  const attentionCount =
    sections.find((section) => section.id === 'attention')?.jobs.length ?? 0;
  const activeCount =
    (sections.find((section) => section.id === 'running')?.jobs.length ?? 0) + runningExports.length;
  const queuedCount =
    sections.find((section) => section.id === 'queued')?.jobs.length ?? 0;
  const activityCounts = [
    activeCount > 0 ? ACTIVITY_COPY.runningCount(activeCount) : null,
    queuedCount > 0 ? ACTIVITY_COPY.queuedCount(queuedCount) : null,
    attentionCount > 0 ? ACTIVITY_COPY.attentionCount(attentionCount) : null,
  ].filter(label => label !== null);
  const loading =
    hydrationState === 'loading' || (open && hydrationState === 'idle');
  const health = automationJobsHealth({
    fatalLoadUnavailable: error !== null,
    mutationUnconfirmed: mutationError !== null,
    runnerUnavailable: runner ? !runner.capability.available : !runnerConnected,
    runnerStopped:
      runner?.latestPumpFailure !== null &&
      runner?.latestPumpFailure !== undefined,
    snapshotStale: refreshError !== null,
  });
  const healthPresentation = activityDialogHealthPresentation(
    health,
    runner && !runner.capability.available ? runner.capability.reason : null,
  );
  const healthFooter = activityDialogFooter(
    health,
    runnerConnected || runner?.capability.available === true,
  );
  const healthActionLabel = automationJobsHealthActionLabel(health);
  const didInitialFocus = useRef(false);
  const resolvedExactTargetToken = useRef<string | null>(null);
  const unverifiedExactTargetToken = useRef<string | null>(null);
  const exactTargetVerificationGeneration = useRef(0);
  const exactTargetTokenRef = useRef(exactTarget?.requestToken ?? null);
  const recoveryOpenVisitRef = useRef<object | null>(null);
  const getTargetResultsVisit = useCallback(() => recoveryOpenVisitRef.current, []);
  const targetResults = useAutomationJobTargetResults(open, jobs, getTargetResultsVisit);
  const targetResultsReview = open ? targetResults.review : null;
  const targetResultsJob = targetResultsReview
    ? jobs.find((job) => job.id === targetResultsReview.jobId) ?? null
    : null;
  const targetResultsReturnJobIdRef = useRef<string | null>(null);
  const targetResultsOpenerLabelRef = useRef<string | null>(null);
  // Results replace Activity for a while; `open` alone keeps the control that opened Activity as the place to return to.
  useDialogFocusRestore(
    open,
    () => globalThis.document.getElementById('project-hub'),
  );
  const closeTooltip = useQuietCloseTooltip(open && targetResultsReview === null);
  // The loaded review stays mounted until Jobs closes, including its lazy-load failure path.
  const [targetResultsLoaded, setTargetResultsLoaded] = useState(false);
  if (targetResultsReview && !targetResultsLoaded) setTargetResultsLoaded(true);
  const historyReview = useAutomationJobHistoryReview(open, getTargetResultsVisit);
  const startReview = useAutomationJobStartReview(open, jobs, getTargetResultsVisit, exactTargetRequestToken);
  const retireStartReview = startReview.retire;
  const openStartReviewOwner = startReview.openReview;
  const JobStartEditor = startReview.Editor;
  const retireHistoryReview = historyReview.retire;
  const openHistoryReview = historyReview.openReview;
  const JobHistoryWorkspace = historyReview.Workspace;
  const retireTargetResults = targetResults.retire;
  const openTargetResultsReview = targetResults.openReview;
  const downloadTargetResultsDirect = targetResults.downloadDirect;
  const checkpointDeleted = useCallback(() => {
    void refreshAutomationJobsWithoutUnhandledRejection(refresh);
  }, [refresh]);
  const checkpointReview = useInteractiveRunCheckpointReview(
    open, jobs, getTargetResultsVisit, checkpointDeleted,
  );
  const checkpointReviewState = open ? checkpointReview.review : null;
  // Latched like Target Results so close and focus return keep their mounted dialog.
  const [checkpointReviewLoaded, setCheckpointReviewLoaded] = useState(false);
  if (checkpointReviewState && !checkpointReviewLoaded) setCheckpointReviewLoaded(true);
  const retireCheckpointReview = checkpointReview.retire;
  const openInteractiveCheckpointReview = checkpointReview.openReview;
  const handleJobsOpenChange = useCallback((nextOpen: boolean) => {
    if (!nextOpen) {
      recoveryOpenVisitRef.current = null;
      targetResultsReturnJobIdRef.current = null;
      retireTargetResults();
      retireCheckpointReview();
      retireHistoryReview();
      retireStartReview();
    }
    onOpenChange(nextOpen);
  }, [onOpenChange, retireCheckpointReview, retireHistoryReview, retireStartReview, retireTargetResults]);
  const handleOpenProject = useCallback((projectId: string, reviewJobId?: string) => {
    retireTargetResults();
    retireCheckpointReview();
    retireHistoryReview();
    retireStartReview();
    if (reviewJobId) onOpenProject?.(projectId, reviewJobId);
    else onOpenProject?.(projectId);
  }, [onOpenProject, retireCheckpointReview, retireHistoryReview, retireStartReview, retireTargetResults]);
  const handleOpenProjects = useCallback(() => {
    retireTargetResults();
    retireCheckpointReview();
    retireHistoryReview();
    retireStartReview();
    onOpenProjects?.();
  }, [onOpenProjects, retireCheckpointReview, retireHistoryReview, retireStartReview, retireTargetResults]);
  const openTargetResults = useCallback((jobId: string, trigger: HTMLElement) => {
    targetResultsReturnJobIdRef.current = null;
    targetResultsOpenerLabelRef.current = trigger instanceof HTMLButtonElement ? trigger.textContent : null;
    retireCheckpointReview();
    retireHistoryReview();
    retireStartReview();
    openTargetResultsReview(jobId, trigger, jobs.some(job => job.id === jobId && automationJobHasSkippedPhotos(job)));
  }, [retireCheckpointReview, retireHistoryReview, retireStartReview, openTargetResultsReview, jobs]);
  const openCheckpointReview = useCallback((jobId: string, trigger: HTMLElement) => {
    retireTargetResults();
    retireHistoryReview();
    retireStartReview();
    openInteractiveCheckpointReview(jobId, trigger);
  }, [openInteractiveCheckpointReview, retireHistoryReview, retireStartReview, retireTargetResults]);
  const downloadTargetResults = useCallback((jobId: string, trigger: HTMLElement) => {
    retireCheckpointReview();
    retireHistoryReview();
    retireStartReview();
    return downloadTargetResultsDirect(jobId, trigger);
  }, [retireCheckpointReview, retireHistoryReview, retireStartReview, downloadTargetResultsDirect]);
  useLayoutEffect(() => {
    if (exactTargetRequestToken !== null) retireTargetResults();
  }, [exactTargetRequestToken, retireTargetResults]);
  useLayoutEffect(() => { retireHistoryReview(); }, [exactTargetRequestToken, retireHistoryReview]);
  const presentationOwnerRef = useRef<JobPresentationRequest | null>(null);
  const retryExactTargetFocusAllowance = useRef<AutomationJobsRetryFocusAllowance | null>(null);
  const ordinaryHealthRefreshOwnerRef = useRef<{
    feedback: AutomationJobsRefreshFeedback | null;
    trigger: HTMLElement;
    visit: object;
  } | null>(null);
  const latestHealthRefreshFeedbackRef =
    useRef<AutomationJobsRefreshFeedback | null>(null);
  exactTargetTokenRef.current = exactTarget?.requestToken ?? null;
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [contentNode, setContentNode] = useState<HTMLDivElement | null>(null);
  const [reviewAcknowledgement, setReviewAcknowledgement] =
    useState<ReviewAcknowledgementReceipt | null>(null);
  const [resumeHandoff, setResumeHandoff] =
    useState<ResumeHandoffReceipt | null>(null);
  const [surfaceHeight, setSurfaceHeight] = useState<number | null>(null);
  const dialogAnnouncementSequence = useRef(0);
  const [dialogAnnouncement, setDialogAnnouncement] = useState<Readonly<{
    id: number;
    text: string;
    resumeSavedCount: number;
    alertAcknowledgedCount: number;
  }> | null>(null);
  const announceDialog = useCallback((text: string, resumeSaved = false, alertAcknowledged = false) => {
    const id = ++dialogAnnouncementSequence.current;
    setDialogAnnouncement((current) => {
      // Aggregate both success categories within the announcement window without retaining request identities.
      const successfulReturn = resumeSaved || alertAcknowledged;
      const resumeSavedCount = successfulReturn ? (current?.resumeSavedCount ?? 0) + (resumeSaved ? 1 : 0) : 0;
      const alertAcknowledgedCount = successfulReturn ? (current?.alertAcknowledgedCount ?? 0) + (alertAcknowledged ? 1 : 0) : 0;
      return { id, text: resumeSavedCount > 0 && alertAcknowledgedCount > 0
        ? automationJobMixedControlSuccessAnnouncement(resumeSavedCount, alertAcknowledgedCount)
        : resumeSaved ? automationJobResumeSavedAnnouncement(resumeSavedCount)
          : alertAcknowledged ? automationJobAlertAcknowledgementAnnouncement(alertAcknowledgedCount, text) : text,
        resumeSavedCount, alertAcknowledgedCount };
    });
  }, []);
  const [healthRefreshFeedback, setHealthRefreshFeedback] =
    useState<AutomationJobsRefreshFeedback | null>(null);
  latestHealthRefreshFeedbackRef.current = healthRefreshFeedback;
  const visibleHealthRefreshFeedback = automationJobsVisibleRefreshFeedback(
    healthRefreshFeedback,
    { error, refreshError },
    health.issues.length > 0,
  );
  const [healthRefreshPending, setHealthRefreshPending] = useState(false);
  const [exactRequestRetryToken, setExactRequestRetryToken] = useState<string | null>(null);
  const exactRequestRetryDescriptionId = useId();
  const [openingRefreshRecord, setOpeningRefreshRecord] = useState<Readonly<{
    requestToken: string;
    generation: number;
    status: 'pending' | 'succeeded' | 'failed';
  }> | null>(null);
  const [focusAfterHealthRecovery, setFocusAfterHealthRecovery] =
    useState(false);
  const retirePresentation = useCallback(() => {
    const request = presentationOwnerRef.current;
    if (request === null) return;
    request.phase = 'retired';
    if (presentationOwnerRef.current === request)
      presentationOwnerRef.current = null;
  }, []);
  const retireRowGesturePresentation = useCallback(() => {
    retirePresentation();
    ordinaryHealthRefreshOwnerRef.current = null;
    latestHealthRefreshFeedbackRef.current = null;
    setFocusAfterHealthRecovery(false);
  }, [retirePresentation]);
  const retireResumePresentation = useCallback(() => {
    if (presentationOwnerRef.current?.producer !== 'resume') return;
    retirePresentation();
  }, [retirePresentation]);
  const requestCancel = useCallback(
    (jobId: string, jobName: string, copy: AutomationJobCancelCopy) => {
      retirePresentation();
      retireHistoryReview();
      retireStartReview();
      setCancelConfirmation({ copy, jobId, jobName });
    },
    [retireHistoryReview, retirePresentation, retireStartReview],
  );
  useLayoutEffect(() => {
    retirePresentation();
    const visit = open ? {} : null;
    recoveryOpenVisitRef.current = visit;
    return () => {
      retirePresentation();
      if (recoveryOpenVisitRef.current === visit) recoveryOpenVisitRef.current = null;
    };
  }, [open, retirePresentation]);
  useLayoutEffect(() => {
    retirePresentation();
    ordinaryHealthRefreshOwnerRef.current = null;
    setFocusAfterHealthRecovery(false);
  }, [exactTargetRequestToken, open, retirePresentation]);
  const exactRequestRetryCurrent =
    exactRequestRetryToken !== null &&
    exactRequestRetryToken === exactTargetRequestToken;
  const exactRequestRetryDescriptionVisible =
    exactRequestRetryCurrent &&
    exactTarget !== null &&
    !sections.some((section) =>
      section.jobs.some((job) => job.id === exactTarget.jobId),
    );
  const refreshActionLabel =
    healthActionLabel ??
    (exactRequestRetryCurrent ? AUTOMATION_JOBS_REFRESH_LABEL : null);
  const healthRefreshFeedbackId = useRef(0);
  const healthIssueCountRef = useRef(health.issues.length);
  healthIssueCountRef.current = health.issues.length;
  const [clipboardBusy, setClipboardBusy] = useState(false);
  const [summaryCopyPending, setSummaryCopyPending] =
    useState<{ readonly jobId: string; readonly kind: JobSummaryCopyKind } | null>(null);
  const [summaryCopyResults, setSummaryCopyResults] = useState<
    ReadonlyMap<string, JobSummaryCopyResult>
  >(() => new Map());
  const artifactPagesByJob = useRef(new Map<string, number>());
  const artifactPagerFocus = useRef<{
    action: 'next' | 'previous';
    element: HTMLElement;
    jobId: string;
  } | null>(null);
  const jobNarrationById = useRef(new Map<string, AutomationJobNarrationStateV1>());
  const [, setArtifactPageVersion] = useState(0);
  const artifactPageForJob = useCallback(
    (jobId: string) => artifactPagesByJob.current.get(jobId) ?? 0,
    [],
  );
  const setArtifactPageForJob = useCallback((jobId: string, page: number) => {
    artifactPagesByJob.current.set(jobId, page);
    setArtifactPageVersion((version) => version + 1);
  }, []);
  const narrationStateForJob = useCallback(
    (jobId: string) => jobNarrationById.current.get(jobId) ?? AUTOMATION_JOB_NARRATION_IDLE_V1,
    [],
  );
  const setNarrationStateForJob = useCallback(
    (jobId: string, state: AutomationJobNarrationStateV1) => {
      jobNarrationById.current.set(jobId, state);
    },
    [],
  );
  const [scopeProjects, setScopeProjects] = useState<
    readonly LibraryProject[] | null
  >(null);
  const [scopeRevalidationStatus, setScopeRevalidationStatus] =
    useState<MissionScopeRevalidationStatus>('idle');
  const retireControlGesturePresentation = useCallback(() => {
    retireRowGesturePresentation();
    retryExactTargetFocusAllowance.current = null;
    artifactPagerFocus.current = null;
    retireTargetResults();
    retireCheckpointReview();
    retireHistoryReview();
    retireStartReview();
  }, [retireCheckpointReview, retireHistoryReview, retireRowGesturePresentation, retireStartReview, retireTargetResults]);
  const controlOutcomes = useAutomationJobControlOutcomes(
    open, getTargetResultsVisit, retireControlGesturePresentation, announceDialog,
  );
  const runCancel = controlOutcomes.runCancel;
  const confirmCancel = useCallback(() => {
    if (!cancelConfirmation) return;
    const { jobId, jobName } = cancelConfirmation;
    setCancelConfirmation(null);
    void runCancel(jobId, jobName);
  }, [cancelConfirmation, runCancel]);
  const retireControlPresentation = controlOutcomes.retirePresentation;
  const pendingControlFor = controlOutcomes.pendingFor;
  const openBatchHistory = useCallback((jobId: string, trigger: HTMLElement) => {
    retireRowGesturePresentation();
    retireControlPresentation();
    retireTargetResults();
    retireCheckpointReview();
    retireStartReview();
    setCancelConfirmation(null);
    openHistoryReview(jobId, trigger);
  }, [openHistoryReview, retireCheckpointReview, retireControlPresentation, retireRowGesturePresentation, retireStartReview, retireTargetResults]);
  const openStartReview = useCallback((jobId: string, trigger: HTMLElement) => {
    if (pendingControlFor(jobId) !== null) return;
    retireControlGesturePresentation();
    retireControlPresentation();
    setCancelConfirmation(null);
    openStartReviewOwner(jobId, trigger, contentRef.current);
  }, [openStartReviewOwner, pendingControlFor, retireControlGesturePresentation, retireControlPresentation]);
  useLayoutEffect(() => {
    retireControlPresentation();
  }, [exactTargetRequestToken, retireControlPresentation]);
  const clipboardBusyRef = useRef(false);
  const setClipboardLock = useCallback((busy: boolean) => {
    clipboardBusyRef.current = busy;
    setClipboardBusy(busy);
  }, []);
  const retireCopyResult = useCallback(
    (jobId: string, expected: JobSummaryCopyResult | null) => {
      if (expected === null) return;
      setSummaryCopyResults((current) => {
        if (current.get(jobId) !== expected) return current;
        const next = new Map(current);
        next.delete(jobId);
        return next;
      });
    },
    [],
  );
  const copyJobSummary = useCallback(
    async (jobId: string, kind: JobSummaryCopyKind, text: string) => {
      if (clipboardBusyRef.current) return;
      setClipboardLock(true);
      setSummaryCopyPending({ jobId, kind });
      setSummaryCopyResults((current) => {
        const next = new Map(current);
        next.delete(jobId);
        return next;
      });
      try {
        await navigator.clipboard.writeText(text);
        setSummaryCopyResults((current) =>
          new Map(current).set(jobId, {
            text: kind === 'copy-report'
              ? 'Report summary copied.'
              : 'Model activity copied locally. No run authority changed.',
          }),
        );
      } catch {
        setSummaryCopyResults((current) =>
          new Map(current).set(jobId, {
            text: kind === 'copy-report'
              ? 'Could not copy the report summary. Select and copy it from the file instead.'
              : 'Could not copy model activity. Open Model Activity and select the safe summary instead.',
          }),
        );
      } finally {
        setSummaryCopyPending(null);
        setClipboardLock(false);
      }
    },
    [setClipboardLock],
  );
  useEffect(() => {
    if (!open) {
      if (dialogAnnouncement !== null) setDialogAnnouncement(null);
      return;
    }
    if (dialogAnnouncement === null) return;
    const announcement = dialogAnnouncement;
    const timer = window.setTimeout(() => {
      setDialogAnnouncement((current) =>
        current === announcement ? null : current,
      );
    }, AUTOMATION_JOBS_DIALOG_ANNOUNCEMENT_MS);
    return () => window.clearTimeout(timer);
  }, [dialogAnnouncement, open]);
  const setContent = useCallback((node: HTMLDivElement | null) => {
    // Radix replays refs while an admitted handoff owns this connected root.
    // A new node or the open visit cleanup still retires that exact owner.
    if (node === null && contentRef.current?.isConnected
      && presentationOwnerRef.current?.root === contentRef.current) return;
    if (contentRef.current !== node) retirePresentation();
    contentRef.current = node;
    setContentNode(node);
  }, [retirePresentation]);

  const focusTargetResultsReturnRow = useCallback((consume: boolean) => {
    const jobId = targetResultsReturnJobIdRef.current;
    if (!jobId) return false;
    const root = contentRef.current;
    if (!root || !root.isConnected) return false;
    const row = root.querySelector<HTMLElement>(`[data-automation-job="${CSS.escape(jobId)}"]`);
    if (row) openEnclosingDisclosures(row);
    const opener = row ? reopenedRowControl(row, targetResultsOpenerLabelRef.current) : null;
    row?.scrollIntoView({ block: 'nearest' });
    opener?.scrollIntoView({ block: 'nearest' });
    (opener ?? row ?? root).focus({ preventScroll: true });
    if (consume) targetResultsReturnJobIdRef.current = null;
    return true;
  }, []);

  useEffect(() => {
    if (!open || targetResultsReview !== null || !contentNode) return;
    focusTargetResultsReturnRow(true);
  }, [contentNode, focusTargetResultsReturnRow, open, targetResultsReview]);

  useLayoutEffect(() => {
    if (!open || !contentNode) return;
    const measure = () => {
      const scale =
        contentNode.offsetHeight > 0
          ? contentNode.getBoundingClientRect().height /
            contentNode.offsetHeight
          : 1;
      const viewportHeight =
        window.visualViewport?.height ?? window.innerHeight;
      setSurfaceHeight(
        scale > 1.05 ? Math.floor(viewportHeight / scale) : null,
      );
    };
    measure();
    window.addEventListener('resize', measure);
    window.visualViewport?.addEventListener('resize', measure);
    return () => {
      window.removeEventListener('resize', measure);
      window.visualViewport?.removeEventListener('resize', measure);
    };
  }, [contentNode, open]);

  useEffect(() => {
    let active = true;
    if (!open) {
      exactTargetVerificationGeneration.current += 1;
      setOpeningRefreshRecord(null);
      return () => { active = false; };
    }
    const targetToken = exactTargetTokenRef.current;
    if (targetToken === null) setOpeningRefreshRecord(null);
    if (hydrationState === 'idle') {
      void hydrate();
      return;
    }
    // The local database can be updated by another tab while this surface is closed.
    if (hydrationState === 'ready') {
      const generation = targetToken === null ? null : ++exactTargetVerificationGeneration.current;
      if (generation !== null && targetToken !== null) {
        setOpeningRefreshRecord({ requestToken: targetToken, generation, status: 'pending' });
      }
      void refreshAutomationJobsWithoutUnhandledRejection(refresh).then((succeeded) => {
        if (targetToken === null || generation === null || !automationJobsMaySetExactTargetVerification(
          exactTargetVerificationGeneration.current, generation, active, exactTargetTokenRef.current, targetToken,
        )) return;
        setOpeningRefreshRecord({ requestToken: targetToken, generation, status: succeeded ? 'succeeded' : 'failed' });
      });
    }
    return () => {
      active = false;
      exactTargetVerificationGeneration.current += 1;
    };
  }, [exactTarget?.requestToken, hydrate, hydrationState, open, refresh]);

  /**
   * Scope disclosure needs a fresh local Library snapshot. Keep it separate
   * from the hydrated Zustand cache and perform exactly one read per dialog
   * opening; this is presentation-only and never changes job execution.
   */
  useEffect(() => {
    let cancelled = false;
    if (!open) {
      setScopeProjects(null);
      setScopeRevalidationStatus('idle');
      return () => {
        cancelled = true;
      };
    }
    setScopeProjects(null);
    setScopeRevalidationStatus('checking');
    void loadProjectsStrict().then(
      (projects) => {
        if (cancelled) return;
        setScopeProjects(projects);
        setScopeRevalidationStatus('ready');
      },
      () => {
        if (cancelled) return;
        setScopeProjects(null);
        setScopeRevalidationStatus('failed');
      },
    );
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open) {
      didInitialFocus.current = false;
      artifactPagerFocus.current = null;
      resolvedExactTargetToken.current = null;
      unverifiedExactTargetToken.current = null;
      setExactRequestRetryToken(() => null);
      retryExactTargetFocusAllowance.current = null;
      return;
    }
    if (exactTarget) return;
    if (loading || didInitialFocus.current) return;
    const destination = automationJobsFocusDestination(
      contentRef.current,
      automationJobsFocusCandidates(focusAttention, true),
    );
    if (!destination) return;
    didInitialFocus.current = true;
    destination.focus({ preventScroll: true });
  }, [contentNode, exactTarget, focusAttention, health.issues.length, loading, open, sections]);

  useEffect(() => {
    if (!open || loading || !exactTarget) return;
    retireResumePresentation();
    if (!automationJobsShouldResolveExactTarget(resolvedExactTargetToken.current, exactTarget)) return;
    const root = contentRef.current;
    const openingRefreshState =
      openingRefreshRecord?.requestToken === exactTarget.requestToken &&
      openingRefreshRecord.generation === exactTargetVerificationGeneration.current
        ? openingRefreshRecord.status
        : 'pending';
    const resolution = automationJobsExactTargetResolution(root, exactTarget, hydrationState, openingRefreshState === 'succeeded');
    const mayTakeFocus = automationJobsMayTakeExactTargetFocus(root)
      || automationJobsMayUseRetryFocusAllowance(
        retryExactTargetFocusAllowance.current,
        exactTargetVerificationGeneration.current,
        exactTarget.requestToken,
      );
    const handoff = automationJobsExactTargetHandoff(
      resolution,
      mayTakeFocus,
      hydrationState === 'error' || openingRefreshState === 'failed',
    );
    if (handoff === 'pending') return;
    if (handoff === 'unverified') {
      setExactRequestRetryToken((current) =>
        current === exactTarget.requestToken ? current : exactTarget.requestToken,
      );
      if (unverifiedExactTargetToken.current !== exactTarget.requestToken) {
        retirePresentation();
        unverifiedExactTargetToken.current = exactTarget.requestToken;
        announceDialog(AUTOMATION_JOBS_EXACT_TARGET_UNVERIFIED_COPY);
        const fallback = automationJobsFocusDestination(root, automationJobsFocusCandidates(focusAttention, true));
        if (fallback && automationJobsMayTakeExactTargetFocus(root)) {
          fallback.scrollIntoView({ block: 'nearest' });
          fallback.focus({ preventScroll: true });
        }
      }
      return;
    }
    setExactRequestRetryToken((current) =>
      current === exactTarget.requestToken ? null : current,
    );
    retirePresentation();
    resolvedExactTargetToken.current = exactTarget.requestToken;
    retryExactTargetFocusAllowance.current = null;
    didInitialFocus.current = true;
    const exactRow = root?.querySelector<HTMLElement>(automationJobsExactTargetSelector(exactTarget)) ?? null;
    const fallback = handoff === 'missing'
      ? automationJobsFocusDestination(root, automationJobsFocusCandidates(focusAttention, true))
      : null;
    const destination = exactRow ?? fallback;
    if (handoff === 'missing') {
      announceDialog('The requested run is not in this local Activity snapshot. Showing the current Activity status.');
    }
    if (destination && automationJobsMayFocusExactTargetDestination(handoff, mayTakeFocus, root)) {
      openEnclosingDisclosures(destination);
      destination.scrollIntoView({ block: 'nearest' });
      destination.focus({ preventScroll: true });
    }
    if (exactTarget.source === 'job-results' && exactRow) openTargetResults(exactTarget.jobId, exactRow);
    onExactTargetResolved?.(exactTarget);
  }, [announceDialog, exactTarget, focusAttention, hydrationState, loading, onExactTargetResolved, open, openTargetResults, openingRefreshRecord, retirePresentation, retireResumePresentation, sections]);

  useEffect(() => {
    const currentStore = useAutomationJobsStore.getState();
    const ordinaryRefreshOwner = ordinaryHealthRefreshOwnerRef.current;
    const feedback = ordinaryRefreshOwner?.feedback ?? null;
    if (
      !focusAfterHealthRecovery ||
      loading ||
      ordinaryRefreshOwner === null ||
      feedback === null
    )
      return;
    const root = contentRef.current;
    if (
      ordinaryHealthRefreshOwnerRef.current !== ordinaryRefreshOwner ||
      ordinaryRefreshOwner.visit !== recoveryOpenVisitRef.current ||
      exactTargetTokenRef.current !== null ||
      latestHealthRefreshFeedbackRef.current !== feedback ||
      root === null ||
      !root.isConnected ||
      !automationJobsMayFocusAfterRefresh(
        feedback,
        currentStore,
        health.issues.length > 0,
      )
    ) {
      setFocusAfterHealthRecovery(false);
      if (
        ordinaryHealthRefreshOwnerRef.current === ordinaryRefreshOwner &&
        ordinaryRefreshOwner.feedback === feedback
      )
        ordinaryHealthRefreshOwnerRef.current = null;
      return;
    }
    const activeElement = document.activeElement;
    if (
      activeElement !== ordinaryRefreshOwner.trigger &&
      activeElement !== root &&
      activeElement !== document.body
    ) {
      setFocusAfterHealthRecovery(false);
      if (
        ordinaryHealthRefreshOwnerRef.current === ordinaryRefreshOwner &&
        ordinaryRefreshOwner.feedback === feedback
      )
        ordinaryHealthRefreshOwnerRef.current = null;
      return;
    }
    setFocusAfterHealthRecovery(false);
    window.requestAnimationFrame(() => {
      const latestStore = useAutomationJobsStore.getState();
      const latestOwner = ordinaryHealthRefreshOwnerRef.current;
      const latestRoot = contentRef.current;
      if (latestOwner !== ordinaryRefreshOwner) return;
      if (
        ordinaryRefreshOwner.visit !== recoveryOpenVisitRef.current ||
        exactTargetTokenRef.current !== null ||
        ordinaryRefreshOwner.feedback !== feedback ||
        latestHealthRefreshFeedbackRef.current !== feedback ||
        latestRoot === null ||
        !latestRoot.isConnected ||
        !automationJobsMayFocusAfterRefresh(
          feedback,
          latestStore,
          healthIssueCountRef.current > 0,
        )
      ) {
        if (ordinaryHealthRefreshOwnerRef.current === ordinaryRefreshOwner)
          ordinaryHealthRefreshOwnerRef.current = null;
        return;
      }
      ordinaryHealthRefreshOwnerRef.current = null;
      const activeElement = document.activeElement;
      if (
        activeElement !== ordinaryRefreshOwner.trigger &&
        activeElement !== latestRoot &&
        activeElement !== document.body
      )
        return;
      const destination = automationJobsFocusDestination(
        latestRoot,
        automationJobsFocusCandidates(focusAttention, false),
      );
      destination?.focus({ preventScroll: true });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Feedback identity remains in the exact owner until its frame resolves; semantic changes alone schedule the one-shot handoff.
  }, [
    focusAfterHealthRecovery,
    focusAttention,
    health.issues.length,
    loading,
    sections,
    visibleHealthRefreshFeedback?.kind,
  ]);

  useEffect(() => {
    const visibleFeedback = automationJobsVisibleRefreshFeedback(
      healthRefreshFeedback,
      { error, refreshError },
      health.issues.length > 0,
    );
    if (visibleFeedback === null && healthRefreshFeedback !== null) {
      const ordinaryRefreshOwner = ordinaryHealthRefreshOwnerRef.current;
      if (ordinaryRefreshOwner?.feedback === healthRefreshFeedback) {
        ordinaryHealthRefreshOwnerRef.current = null;
        if (latestHealthRefreshFeedbackRef.current === healthRefreshFeedback)
          latestHealthRefreshFeedbackRef.current = null;
        setFocusAfterHealthRecovery(false);
      }
      setHealthRefreshFeedback(null);
    }
  }, [error, health.issues.length, healthRefreshFeedback, refreshError]);

  useEffect(() => {
    if (!reviewAcknowledgement || loading) return;
    const receipt = reviewAcknowledgement;
    setReviewAcknowledgement((current) => (current === receipt ? null : current));
    const { acknowledgement, jobId, request } = receipt;
    if (
      request.visit !== recoveryOpenVisitRef.current ||
      request.root !== contentRef.current ||
      !request.root.isConnected
    )
      return;
    if (request.phase === 'queued') return;
    const activeElement = request.root.ownerDocument.activeElement;
    if (
      presentationOwnerRef.current !== request ||
      request.phase !== 'ready' ||
      request.producer !== 'review' ||
      request.exactTargetToken !== exactTargetTokenRef.current ||
      (activeElement !== request.trigger &&
        activeElement !== request.root &&
        activeElement !== request.root.ownerDocument.body)
    ) {
      request.phase = 'retired';
      if (presentationOwnerRef.current === request)
        presentationOwnerRef.current = null;
      return;
    }
    request.phase = 'queued';
    let frames = 2;
    const focusFreshDestination = () => {
      const root = request.root;
      const currentActiveElement = root.ownerDocument.activeElement;
      if (
        presentationOwnerRef.current !== request ||
        request.phase !== 'queued' ||
        request.visit !== recoveryOpenVisitRef.current ||
        root !== contentRef.current ||
        !root.isConnected ||
        request.exactTargetToken !== exactTargetTokenRef.current ||
        (currentActiveElement !== request.trigger &&
          currentActiveElement !== root &&
          currentActiveElement !== root.ownerDocument.body)
      ) {
        request.phase = 'retired';
        if (presentationOwnerRef.current === request)
          presentationOwnerRef.current = null;
        return;
      }
      const nextAttention =
        root.querySelector<HTMLElement>(
          '[data-automation-jobs-section="attention"] [data-automation-job]',
        ) ?? null;
      const exactRow =
        root.querySelector<HTMLElement>(
          `[data-automation-job="${CSS.escape(jobId)}"]`,
        ) ?? null;
      const sectionHeading =
        root.querySelector<HTMLElement>(
          acknowledgement.destination === 'saved'
            ? '[data-automation-jobs-section="saved"] h2'
            : '#automation-jobs-history',
        ) ?? null;
      const historyFallback =
        root.querySelector<HTMLElement>('#automation-jobs-history') ?? null;
      const destination =
        nextAttention ?? exactRow ?? sectionHeading ?? historyFallback;
      if (!destination && frames-- > 0) {
        window.requestAnimationFrame(focusFreshDestination);
        return;
      }
      request.phase = 'retired';
      if (presentationOwnerRef.current === request)
        presentationOwnerRef.current = null;
      if (!destination) return;
      openEnclosingDisclosures(destination);
      destination.scrollIntoView({ block: 'nearest' });
      destination.focus({ preventScroll: true });
    };
    window.requestAnimationFrame(focusFreshDestination);
  }, [loading, reviewAcknowledgement, sections]);

  useEffect(() => {
    if (!resumeHandoff || loading) return;
    const receipt = resumeHandoff;
    setResumeHandoff((current) => (current === receipt ? null : current));
    const { handoff, request } = receipt;
    if (
      request.visit !== recoveryOpenVisitRef.current ||
      request.root !== contentRef.current ||
      !request.root.isConnected
    )
      return;
    if (
      presentationOwnerRef.current !== request ||
      request.phase !== 'ready' ||
      request.producer !== 'resume' ||
      request.exactTargetToken !== exactTargetTokenRef.current ||
      exactTargetTokenRef.current !== null
    )
      return;
    const activeElement = request.root.ownerDocument.activeElement;
    if (
      activeElement !== request.trigger &&
      activeElement !== request.root &&
      activeElement !== request.root.ownerDocument.body
    ) {
      request.phase = 'retired';
      if (presentationOwnerRef.current === request)
        presentationOwnerRef.current = null;
      return;
    }
    request.phase = 'queued';
    let frames = 2;
    const focusResumedJob = () => {
      const root = request.root;
      const currentActiveElement = root.ownerDocument.activeElement;
      if (
        presentationOwnerRef.current !== request ||
        request.phase !== 'queued' ||
        request.producer !== 'resume' ||
        request.visit !== recoveryOpenVisitRef.current ||
        root !== contentRef.current ||
        !root.isConnected ||
        request.exactTargetToken !== exactTargetTokenRef.current ||
        exactTargetTokenRef.current !== null ||
        (currentActiveElement !== request.trigger &&
          currentActiveElement !== root &&
          currentActiveElement !== root.ownerDocument.body)
      ) {
        request.phase = 'retired';
        if (presentationOwnerRef.current === request)
          presentationOwnerRef.current = null;
        return;
      }
      const exactRow =
        root?.querySelector<HTMLElement>(
          `[data-automation-job="${CSS.escape(handoff.jobId)}"]`,
        ) ?? null;
      const sectionHeading =
        root?.querySelector<HTMLElement>(
          `[data-automation-jobs-section="${handoff.destination}"] h2`,
        ) ?? null;
      const destination = exactRow ?? sectionHeading;
      if (!destination && frames-- > 0) {
        window.requestAnimationFrame(focusResumedJob);
        return;
      }
      request.phase = 'retired';
      if (presentationOwnerRef.current === request)
        presentationOwnerRef.current = null;
      if (!destination) return;
      openEnclosingDisclosures(destination);
      destination.scrollIntoView({ block: 'nearest' });
      destination.focus({ preventScroll: true });
    };
    window.requestAnimationFrame(focusResumedJob);
  }, [loading, resumeHandoff, sections]);

  useEffect(() => {
    const focus = artifactPagerFocus.current;
    if (focus === null || focus.element.isConnected) return;
    const row = Array.from(
      contentRef.current?.querySelectorAll<HTMLElement>('[data-automation-job]') ?? [],
    ).find((candidate) => candidate.dataset.automationJob === focus.jobId);
    const pager = row?.querySelector<HTMLElement>(
      '[data-automation-artifact-pager="true"]',
    );
    const destination = pager?.querySelector<HTMLElement>(
      `button[data-automation-artifact-action="${focus.action}"]:not([disabled])`,
    )
      ?? row?.querySelector<HTMLElement>('[data-automation-artifact-heading="true"]');
    if (destination) {
      openEnclosingDisclosures(destination);
      destination.focus({ preventScroll: true });
    }
    artifactPagerFocus.current = null;
  }, [sections]);

  const refreshHealth = async (trigger: HTMLElement) => {
    if (healthRefreshPending) return;
    retirePresentation();
    ordinaryHealthRefreshOwnerRef.current = null;
    latestHealthRefreshFeedbackRef.current = null;
    setFocusAfterHealthRecovery(false);
    setHealthRefreshFeedback(null);
    setHealthRefreshPending(true);
    const targetToken = exactTargetTokenRef.current;
    const visit = recoveryOpenVisitRef.current;
    const ordinaryRefreshOwner: {
      feedback: AutomationJobsRefreshFeedback | null;
      trigger: HTMLElement;
      visit: object;
    } | null =
      targetToken === null && visit !== null
        ? { feedback: null, trigger, visit }
        : null;
    if (ordinaryRefreshOwner !== null)
      ordinaryHealthRefreshOwnerRef.current = ordinaryRefreshOwner;
    const verificationGeneration = targetToken === null
      ? null
      : ++exactTargetVerificationGeneration.current;
    if (verificationGeneration !== null && targetToken !== null) {
      retryExactTargetFocusAllowance.current = document.activeElement === trigger
        ? { element: trigger, generation: verificationGeneration, requestToken: targetToken }
        : null;
      setOpeningRefreshRecord({ requestToken: targetToken, generation: verificationGeneration, status: 'pending' });
    }
    const refreshResolved =
      await refreshAutomationJobsWithoutUnhandledRejection(refresh);
    if (targetToken !== null && verificationGeneration !== null && automationJobsMaySetExactTargetVerification(
      exactTargetVerificationGeneration.current, verificationGeneration, open, exactTargetTokenRef.current, targetToken,
    )) {
      setOpeningRefreshRecord({ requestToken: targetToken, generation: verificationGeneration, status: refreshResolved ? 'succeeded' : 'failed' });
    }
    setHealthRefreshPending(false);
    if (ordinaryRefreshOwner !== null) {
      if (
        ordinaryHealthRefreshOwnerRef.current !== ordinaryRefreshOwner ||
        recoveryOpenVisitRef.current !== ordinaryRefreshOwner.visit ||
        exactTargetTokenRef.current !== null
      )
        return;
      const feedback = automationJobsRefreshFeedback(
        ++healthRefreshFeedbackId.current,
        refreshResolved,
        useAutomationJobsStore.getState(),
      );
      ordinaryRefreshOwner.feedback = feedback;
      latestHealthRefreshFeedbackRef.current = feedback;
      setHealthRefreshFeedback(feedback);
      if (feedback.kind === 'status') setFocusAfterHealthRecovery(true);
      return;
    }
    if (targetToken === null) return;
    const feedback = automationJobsRefreshFeedback(
      ++healthRefreshFeedbackId.current,
      refreshResolved,
      useAutomationJobsStore.getState(),
    );
    latestHealthRefreshFeedbackRef.current = feedback;
    setHealthRefreshFeedback(feedback);
  };

  const beginResumePresentation = (
    trigger: HTMLElement,
  ): JobPresentationRequest | null => {
    retirePresentation();
    ordinaryHealthRefreshOwnerRef.current = null;
    latestHealthRefreshFeedbackRef.current = null;
    setFocusAfterHealthRecovery(false);
    const visit = recoveryOpenVisitRef.current;
    const root = contentRef.current;
    if (
      visit === null ||
      root === null ||
      !root.isConnected ||
      !root.contains(trigger)
    )
      return null;
    const request: JobPresentationRequest = {
      exactTargetToken: exactTargetTokenRef.current,
      phase: exactTargetTokenRef.current === null ? 'pending' : 'retired',
      producer: 'resume',
      root,
      trigger,
      visit,
    };
    if (request.phase === 'pending') presentationOwnerRef.current = request;
    return request;
  };
  const beginReviewPresentation = (
    trigger: HTMLElement,
  ): JobPresentationRequest | null => {
    retirePresentation();
    ordinaryHealthRefreshOwnerRef.current = null;
    latestHealthRefreshFeedbackRef.current = null;
    setFocusAfterHealthRecovery(false);
    const visit = recoveryOpenVisitRef.current;
    const root = contentRef.current;
    if (
      visit === null ||
      root === null ||
      !root.isConnected ||
      !root.contains(trigger)
    )
      return null;
    const request: JobPresentationRequest = {
      exactTargetToken: exactTargetTokenRef.current,
      phase: 'pending',
      producer: 'review',
      root,
      trigger,
      visit,
    };
    presentationOwnerRef.current = request;
    return request;
  };
  const settlePresentation = (request: JobPresentationRequest | null) => {
    if (
      request !== null &&
      request.phase === 'pending' &&
      presentationOwnerRef.current === request
    ) {
      request.phase = 'retired';
      presentationOwnerRef.current = null;
    }
  };
  /** Keep a newly settled History row visible for the existing focus handoff. */
  const handleResumedJob = (
    resumedJob: Pick<AutomationJobRecord, 'id' | 'status'>,
    request: JobPresentationRequest | null,
  ) => {
    if (
      request === null ||
      request.visit !== recoveryOpenVisitRef.current ||
      request.root !== contentRef.current ||
      !request.root.isConnected
    ) {
      if (request !== null) request.phase = 'retired';
      return;
    }
    const handoff = automationJobResumeHandoff(resumedJob);
    const activeElement = request.root.ownerDocument.activeElement;
    const mayPresent =
      presentationOwnerRef.current === request &&
      request.phase === 'pending' &&
      request.producer === 'resume' &&
      request.exactTargetToken === exactTargetTokenRef.current &&
      exactTargetTokenRef.current === null &&
      (activeElement === request.trigger ||
        activeElement === request.root ||
        activeElement === request.root.ownerDocument.body);
    if (mayPresent) {
      if (handoff.destination === 'history') setHistoryQuery('');
      ordinaryHealthRefreshOwnerRef.current = null;
      latestHealthRefreshFeedbackRef.current = null;
      setFocusAfterHealthRecovery(false);
      setHealthRefreshFeedback(null);
      request.phase = 'ready';
      setResumeHandoff({ handoff, request });
    } else {
      request.phase = 'retired';
      if (presentationOwnerRef.current === request)
        presentationOwnerRef.current = null;
    }
  };
  const runJobControl = controlOutcomes.runControl;
  const resumeJob = (jobId: string, jobName: string, trigger: HTMLElement) =>
    runJobControl(jobId, jobName, { kind: 'resume', requested: 'resume' }, () => {
      const request = beginResumePresentation(trigger);
      return {
        handoff: (resumedJob) => handleResumedJob(resumedJob, request),
        settle: () => settlePresentation(request),
      };
    });
  const handleReviewedJob = (
    reviewedJob: Pick<AutomationJobRecord, 'id' | 'status'>,
    request: JobPresentationRequest | null,
  ) => {
    if (
      request === null ||
      request.visit !== recoveryOpenVisitRef.current ||
      request.root !== contentRef.current ||
      !request.root.isConnected
    ) {
      if (request !== null) request.phase = 'retired';
      return;
    }
    const acknowledgement = automationJobReviewAcknowledgement(reviewedJob);
    const activeElement = request.root.ownerDocument.activeElement;
    const mayPresent =
      presentationOwnerRef.current === request &&
      request.phase === 'pending' &&
      request.producer === 'review' &&
      request.exactTargetToken === exactTargetTokenRef.current &&
      (activeElement === request.trigger ||
        activeElement === request.root ||
        activeElement === request.root.ownerDocument.body);
    if (mayPresent) {
      if (acknowledgement.destination === 'history') setHistoryQuery('');
      ordinaryHealthRefreshOwnerRef.current = null;
      latestHealthRefreshFeedbackRef.current = null;
      setFocusAfterHealthRecovery(false);
      setHealthRefreshFeedback(null);
      request.phase = 'ready';
      setReviewAcknowledgement({ acknowledgement, jobId: reviewedJob.id, request });
    } else {
      request.phase = 'retired';
      if (presentationOwnerRef.current === request)
        presentationOwnerRef.current = null;
    }
  };
  const acknowledgeJob = (jobId: string, jobName: string, trigger: HTMLElement) =>
    runJobControl(jobId, jobName, { kind: 'acknowledge', requested: null }, () => {
      const request = beginReviewPresentation(trigger);
      return {
        handoff: (reviewedJob) => {
          try { handleReviewedJob(reviewedJob, request); } catch {
            // Optional focus cannot suppress acknowledgement of the native return.
          }
          announceDialog(automationJobReviewAcknowledgement(reviewedJob).announcement, false, true);
          return true;
        },
        settle: () => settlePresentation(request),
      };
    });

  const renderJobRow = (job: AutomationJobRecord, options: Pick<ComponentProps<typeof JobRow>, 'compact' | 'earlier' | 'queuePosition'>) => (
    <JobRow
      controlPending={controlOutcomes.pendingFor(job.id)}
      controlOutcome={automationJobRowControlOutcome(controlOutcomes.outcomeFor(job.id), controlOutcomes.latest)}
      onRunJobControl={controlOutcomes.runControl}
      onCheckSavedState={controlOutcomes.checkSavedState}
      clipboardBusy={clipboardBusy}
      artifactPage={artifactPageForJob(job.id)}
      isClipboardBusy={() => clipboardBusyRef.current}
      job={job}
      key={job.id}
      openChecks={openChecks.get(job.id)}
      copyPending={summaryCopyPending?.jobId === job.id ? summaryCopyPending.kind : null}
      copyResult={summaryCopyResults.get(job.id) ?? null}
      onCopyJobSummary={copyJobSummary}
      onRetireCopyResult={retireCopyResult}
      onArtifactPageChange={(page) => setArtifactPageForJob(job.id, page)}
      onArtifactPagerFocus={(element, action) => {
        artifactPagerFocus.current = { action, element, jobId: job.id };
      }}
      onAcknowledgeJob={acknowledgeJob}
      onResumeJob={resumeJob}
      onOpenProject={onOpenProject ? handleOpenProject : undefined}
      onOpenTargetResults={openTargetResults}
      onOpenCheckpointReview={openCheckpointReview}
      onOpenBatchHistory={openBatchHistory}
      onOpenStartReview={openStartReview}
      onDownloadTargetResults={downloadTargetResults}
      targetResultsPending={targetResults.downloadJobId === job.id}
      targetResultsFeedback={targetResults.feedback?.jobId === job.id ? targetResults.feedback.text : null}
      onRetireRowGesturePresentation={retireRowGesturePresentation}
      narrationState={narrationStateForJob(job.id)}
      onNarrationStateChange={(state) => setNarrationStateForJob(job.id, state)}
      onRequestCancel={requestCancel}
      runner={runner}
      scopeProjects={scopeProjects}
      scopeRevalidationStatus={
        scopeRevalidationStatus
      }
      {...options}
    />
  );

  return (
    <>
    <Dialog.Root onOpenChange={handleJobsOpenChange} open={open && targetResultsReview === null}>
      <Dialog.Portal>
        <Dialog.Overlay className={DIALOG_OVERLAY_CLASS} />
        <Dialog.Content
          data-gimpshop-focus-layer="true"
          aria-busy={loading}
          aria-describedby="automation-jobs-description"
          className="fixed inset-0 z-dialog flex h-[100dvh] max-h-[100dvh] w-full max-w-[100vw] flex-col overflow-hidden bg-elevated text-primary [box-shadow:var(--shadow-dialog)] outline-none sm:bottom-auto sm:left-1/2 sm:right-auto sm:top-[max(24px,calc(50dvh-400px))] sm:h-auto sm:max-h-[min(800px,calc(100dvh-48px))] sm:w-[min(760px,calc(100vw-48px))] sm:-translate-x-1/2 sm:rounded-dialog"
          data-automation-jobs-dialog="true"
          data-automation-workspace-host="true"
          onClickCapture={controlOutcomes.retirePresentation}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
          }}
          onEscapeKeyDown={(event) => {
            if (event.isComposing || event.keyCode === 229) { event.preventDefault(); return; }
            // Radix hears Escape before the field does, so the field's own "clear first, close second" is decided here.
            if (historyQuery && event.target instanceof HTMLInputElement
              && event.target.getAttribute('aria-controls') === 'automation-jobs-history-results') {
              event.preventDefault();
              setHistoryQuery('');
              return;
            }
            startReview.closeOnEscape(event);
          }}
          onFocusCapture={(event) => {
            const focus = artifactPagerFocus.current;
            if (focus && focus.element.isConnected && event.target !== focus.element)
              artifactPagerFocus.current = null;
          }}
          onKeyDownCapture={closeTooltip.wake}
          onPointerMove={closeTooltip.wake}
          onOpenAutoFocus={(event) => {
            // The destination is chosen after local jobs finish hydrating, so
            // Radix's immediate default focus must not overwrite that handoff.
            event.preventDefault();
            if (!focusTargetResultsReturnRow(false)) {
              contentRef.current?.focus({ preventScroll: true });
            }
          }}
          ref={setContent}
          // The surface sizes to its content and grows downward from where
          // the full 800px surface's top edge sits, so the header × and the
          // controls above never move as jobs load. Under page zoom the cap is
          // the measured viewport and the surface starts at its top edge.
          style={
            surfaceHeight === null
              ? undefined
              : { maxHeight: `${surfaceHeight}px`, top: 0 }
          }
        >
          <header className="flex min-h-[56px] shrink-0 items-center justify-between gap-3 pb-1 pl-4 pr-3 pt-3 sm:pl-5">
            <div className="flex min-w-0 items-center gap-3">
              <DialogIconTile icon={Activity} tone="tool" />
              <div className="min-w-0">
              <Dialog.Title className="truncate text-[15px] font-semibold leading-5">
                {ACTIVITY_COPY.title}
              </Dialog.Title>
              <Dialog.Description
                className={historyProject ? 'truncate text-[12px] leading-4 text-secondary' : 'sr-only'}
                id="automation-jobs-description"
              >
                {historyProject ? ACTIVITY_COPY.recipeHistory(historyProject.name) : ACTIVITY_COPY.description}
              </Dialog.Description>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {activeProjectId !== null ? (
                <button
                  className="btn btn-quiet focus-ring mo-press inline-flex min-h-8 items-center rounded bg-button-fill px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
                  onClick={clearProjectScope}
                  type="button"
                >
                  {ACTIVITY_COPY.showAllProjects}
                </button>
              ) : null}
              <Tooltip content={ACTIVITY_COPY.close} shortcut="Esc" {...closeTooltip.tooltip} side="bottom">
                <Dialog.Close asChild>
                  <button
                    aria-label={ACTIVITY_COPY.close}
                    className={BUTTON_ICON}
                    type="button"
                  >
                    {/*
                      R74 — the icon must not be the hit target. While the batch
                      runner is opening or closing its disposable document tabs,
                      `CanvasView` blocks `pointerdown`/`click` globally and exempts
                      only automation-workspace targets, and that exemption
                      (`isAutomationWorkspaceTarget`) required an `HTMLElement` until
                      it was widened to any `Element` inside the boundary. An
                      `<svg>`/`<path>` is an `SVGElement`, so a click landing on the
                      icon was refused the exemption, cancelled at `pointerdown`, and
                      never became a `click` at all — the dialog stayed open with no
                      actionability error to show for it. Keeping the icon out of
                      hit testing stays right on its own merits: the button is the
                      control, so the button is the target. `ActivityDialog.test.ts`
                      pins both the icon rule and the widened exemption.
                    */}
                    <X aria-hidden="true" className="pointer-events-none h-4 w-4" />
                  </button>
                </Dialog.Close>
              </Tooltip>
            </div>
          </header>

          {/* Outside the body, so whatever leads it is its first child and drops its top margin. */}
          <div aria-live="polite" className="sr-only">
            {dialogAnnouncement ? (
              <span key={dialogAnnouncement.id}>{dialogAnnouncement.text}</span>
            ) : loading
              ? 'Loading activity.'
              : error
                ? 'Some activity needs attention.'
                : activityCounts.length > 0 ? `${activityCounts.join(', ')}.` : ACTIVITY_COPY.idle}
          </div>
          <main className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
            {healthPresentation ? (
              <section
                className={`rounded-floating p-3 text-[12px] leading-5 ring-1 ring-inset ${health.isFatal ? 'bg-danger-surface ring-danger' : 'bg-warn-surface ring-warn-border'}`}
                role="alert"
              >
                <h2
                  className={`text-[13px] font-medium ${health.isFatal ? 'text-primary' : 'text-primary'}`}
                  id="automation-jobs-health-heading"
                  tabIndex={-1}
                >
                  {healthPresentation.heading}
                </h2>
                <div className="mt-1 space-y-2 text-secondary">
                  {healthPresentation.bodies.map((body) => (
                    <p key={body}>{body}</p>
                  ))}
                </div>
              </section>
            ) : null}
            {visibleHealthRefreshFeedback ? (
              <p
                className="mt-3 text-[11px] text-secondary"
                key={visibleHealthRefreshFeedback.id}
                role={
                  visibleHealthRefreshFeedback.kind === 'status'
                    ? 'status'
                    : 'alert'
                }
              >
                {visibleHealthRefreshFeedback.text}
              </p>
            ) : null}
            {refreshActionLabel ? (
              <button
                aria-busy={healthRefreshPending}
                aria-describedby={
                  exactRequestRetryDescriptionVisible
                    ? exactRequestRetryDescriptionId
                    : undefined
                }
                className="btn btn-quiet focus-ring mo-press mt-3 inline-flex min-h-8 items-center gap-2 rounded bg-button-fill px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
                aria-disabled={healthRefreshPending || undefined}
                onClick={(event) => void refreshHealth(event.currentTarget)}
                type="button"
              >
                <RefreshCw aria-hidden="true" className="h-4 w-4" />
                {refreshActionLabel}
              </button>
            ) : null}
            {exactRequestRetryDescriptionVisible ? (
              <p
                className="mt-2 text-[11px] text-secondary"
                id={exactRequestRetryDescriptionId}
              >
                {AUTOMATION_JOBS_EXACT_TARGET_UNVERIFIED_COPY}
              </p>
            ) : null}
            {controlOutcomes.latest ? <AutomationJobControlOutcome
              latest
              outcome={controlOutcomes.latest}
              pending={controlOutcomes.pendingFor(controlOutcomes.latest.jobId) !== null}
              onCheckSavedState={controlOutcomes.checkSavedState}
            /> : null}

            {corruptCount > 0 ? (
              <section
                className="mt-3 rounded-floating bg-danger-surface p-3 text-[12px] leading-5 text-primary ring-1 ring-inset ring-danger"
                role="alert"
              >
                <AlertTriangle
                  aria-hidden="true"
                  className="mr-1 inline h-4 w-4 align-text-bottom"
                />
                {corruptCount} unreadable{' '}
                {corruptCount === 1 ? 'activity entry was' : 'activity entries were'}{' '}
                skipped to keep the remaining history safe.
              </section>
            ) : null}

            {loading ? (
              <div aria-busy="true" className="space-y-3 py-2">
                <p aria-live="polite" className="sr-only">{AUTOMATION_JOBS_LOADING_COPY}</p>
                {[0, 1, 2].map(index => (
                  <div aria-hidden="true" className="relative h-14 overflow-hidden rounded-floating bg-control-track" key={index}>
                    <SkeletonSheen index={index} />
                  </div>
                ))}
              </div>
            ) : null}
            {!loading && !error && jobCount === 0 && exportRows.length === 0 ? (
              <div className="flex min-h-44 flex-col justify-center">
                <DialogEmptyState
                  action={activeProjectId === null ? (
                    <button
                      className="btn btn-solid focus-ring mo-press inline-flex min-h-7 items-center rounded border border-action-border bg-action px-3 text-[12px] font-medium text-on-action hover:bg-action-hover [@media(pointer:coarse)]:min-h-11"
                      onClick={handleOpenProjects}
                      type="button"
                    >
                      {AUTOMATION_JOBS_EMPTY_ACTION_LABEL}
                    </button>
                  ) : undefined}
                  {...(corruptCount === 0 && refreshError === null ? { spot: 'looks' as const } : { icon: Clock })}
                  message={emptyPresentation.body}
                  title={emptyPresentation.heading}
                  titleProps={{ id: 'automation-jobs-empty-heading', tabIndex: -1 }}
                />
              </div>
            ) : null}
            {!loading && !error && (jobCount > 0 || exportRows.length > 0) ? (
              <>
                {activityCounts.length > 0 && !(activeCount === 1 && activityCounts.length === 1) ? (
                  <section className="mt-3 flex flex-wrap gap-1.5 text-[11px] text-secondary [.sr-only:first-child+&]:mt-0" aria-label="Activity summary">
                    {activityCounts.map(label => <p className="rounded-full bg-control-fill px-2.5 py-1 tabular-nums" key={label}>{label}</p>)}
                  </section>
                ) : null}
                <section
                  className="mt-4 space-y-5 first:mt-0 empty:hidden [.sr-only:first-child+&]:mt-0"
                  aria-label={ACTIVITY_COPY.title}
                >
                  {sections
                    .filter((section) => section.id !== 'history')
                    .map((section) => <Fragment key={section.id}>{
                      section.jobs.length > 0 || (section.id === 'running' && runningExports.length > 0) ? (
                        <section
                          data-automation-jobs-section={section.id}
                          aria-labelledby={`automation-jobs-${section.id}`}
                        >
                          <div className="mb-2 flex items-baseline justify-between">
                            <h2
                              className={DIALOG_SECTION_LABEL_CLASS}
                              id={`automation-jobs-${section.id}`}
                              tabIndex={-1}
                            >
                              {section.label}
                            </h2>
                            <span className="rounded-full bg-control-fill px-2 text-[11px] tabular-nums text-muted">
                              {section.id === 'running' ? activeCount : section.jobs.length}
                            </span>
                          </div>
                          <div className="space-y-3">
                            {section.jobs.map((job, index) => renderJobRow(job, {
                              compact: section.id === 'running' && job.plan.kind === 'project-method-v1',
                              queuePosition: section.id === 'queued' ? index + 1 : undefined,
                            }))}
                            {section.id === 'running' ? <ActivityRunningExports rows={runningExports} /> : null}
                          </div>
                        </section>
                      ) : null}
                      {section.id === 'queued' ? <ActivityExportsSection rows={finishedExports} onOpenProject={onOpenProject ? handleOpenProject : undefined} /> : null}
                    </Fragment>)}
                </section>
                <section
                  className="mt-4 space-y-5 [section:first-child:empty+&]:mt-0 [.sr-only:first-child+:empty+&]:mt-0"
                  aria-label="Automation history"
                >
                  {sections
                    .filter((section) => section.id === 'history')
                    .map((section) =>
                      section.jobs.length > 0 ? (
                        <section
                          data-automation-jobs-section={section.id}
                          key={section.id}
                          aria-labelledby={`automation-jobs-${section.id}`}
                        >
                          <div className="mb-2 flex items-baseline justify-between">
                            <h2
                              className={DIALOG_SECTION_LABEL_CLASS}
                              id={`automation-jobs-${section.id}`}
                              tabIndex={-1}
                            >
                              {section.label}
                            </h2>
                            <span className="rounded-full bg-control-fill px-2 text-[11px] tabular-nums text-muted">
                              {section.jobs.length}
                            </span>
                          </div>
                          {historyGroups.length > HISTORY_SEARCH_FROM || historyQuery ? <AutomationJobsHistorySearch
                            disabled={exactTargetRequestToken !== null}
                            onQueryChange={(query) => {
                              retirePresentation();
                              controlOutcomes.retirePresentation();
                              setHistoryQuery(query);
                            }}
                            query={historyQuery}
                            total={section.jobs.length}
                            visible={visibleHistoryJobs.length}
                          /> : null}
                          <div className="space-y-2" id="automation-jobs-history-results">
                            {visibleHistoryJobs.length === 0 ? (
                              <p className="rounded-floating bg-control-fill p-3 text-center text-[12px] text-secondary">
                                {AUTOMATION_JOBS_HISTORY_SEARCH_COPY.noResults}
                              </p>
                            ) : null}
                            {groupActivityHistory(visibleHistoryJobs).map(({ key, latest, earlier }) => (
                              <div key={key}>
                                {renderJobRow(latest, { compact: true })}
                                {earlier.length > 0 ? (
                                  <details className="group/earlier text-[11px] text-secondary" data-activity-earlier-runs>
                                    <summary className="focus-ring ml-1.5 inline-flex min-h-7 w-fit cursor-pointer list-none items-center gap-1 rounded px-1.5 text-secondary tabular-nums transition-colors duration-150 ease-pro hover:text-primary [@media(pointer:coarse)]:min-h-11 [&::-webkit-details-marker]:hidden">
                                      <ChevronRight
                                        aria-hidden="true"
                                        className="h-3.5 w-3.5 transition-transform duration-[var(--motion-fast)] ease-pro group-open/earlier:rotate-90"
                                      />
                                      {ACTIVITY_COPY.earlierRuns(earlier.length, earlier.filter((job) => (automationJobStatCounts(job, openChecks.get(job.id))?.needsCheck ?? 0) > 0).length)}
                                    </summary>
                                    <div className="mb-1 ml-3.5 space-y-2 border-l border-hairline pl-3 pt-1">
                                      {earlier.map((job) => renderJobRow(job, { compact: true, earlier: true }))}
                                    </div>
                                  </details>
                                ) : null}
                              </div>
                            ))}
                          </div>
                        </section>
                      ) : null,
                    )}
                </section>
              </>
            ) : null}
          </main>
          {/* Outside the scrolling body, so Close and the runner status never scroll away. */}
          <footer className="flex min-h-[56px] shrink-0 items-center justify-between gap-3 border-t border-hairline bg-dialog-footer px-4 sm:px-5">
            <section aria-label="Local automation privacy" className="py-2 text-[11px] leading-4 text-secondary">
              <div className="flex flex-wrap items-center gap-x-2">
                <p>{ACTIVITY_COPY.savedOnDevice}</p>
                <details className="group/quiet open:basis-full">
                  <QuietSummary>{ACTIVITY_COPY.learnMore}</QuietSummary>
                  <p className="basis-full">{ACTIVITY_COPY.privacy}</p>
                </details>
              </div>
              {healthFooter ? <p>{healthFooter}</p> : null}
            </section>
            <Dialog.Close asChild>
              <button
                className="btn btn-ghost focus-ring mo-press inline-flex min-h-8 items-center justify-center rounded px-4 text-[13px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-button-fill hover:text-primary [@media(pointer:coarse)]:min-h-11"
                type="button"
              >
                Close
              </button>
            </Dialog.Close>
          </footer>
          {open && startReview.notice ? <p className="shrink-0 border-t border-hairline p-3 text-[12px] text-secondary" role="status">
            {startReview.notice}
          </p> : null}
          {open && startReview.review ? JobStartEditor && !startReview.review.failed ? (
            <JobStartEditor key={startReview.review.owner.key} owner={startReview.review.owner} dispatch={controlOutcomes.runControl} />
          ) : (
            <div className="shrink-0 space-y-2 border-t border-hairline p-3 text-[12px] text-secondary"
              aria-label={JOB_START_REVIEW_COPY.heading} role="region" ref={startReview.review.owner.bindContent}>
              <p role="status">{startReview.review.failed ? JOB_START_REVIEW_COPY.loadFailed : JOB_START_REVIEW_COPY.loading}</p>
              <button className="btn btn-quiet focus-ring mo-press min-h-7 rounded px-3 bg-button-fill font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
                onClick={startReview.review.owner.close} type="button">{JOB_START_REVIEW_COPY.returnToJobs}</button>
            </div>
          ) : null}
          {open && historyReview.review ? JobHistoryWorkspace && !historyReview.review.loading && !historyReview.review.failed ? (
            <JobHistoryWorkspace
              key={historyReview.review.owner.key}
              owner={historyReview.review.owner}
              liveUpdatedAt={jobs.find((job) => job.id === historyReview.review?.owner.jobId
                && job.plan.kind === 'project-batch-v1')?.updatedAt ?? null}
              onRestoreFocus={() => historyReview.review?.owner.restoreFocus(() => contentRef.current?.focus({ preventScroll: true }))}
            />
          ) : (
            <div className="shrink-0 space-y-2 border-t border-hairline p-3 text-[12px] text-secondary"
              key={historyReview.review.owner.key} ref={historyReview.review.owner.bindContent}>
              <p role="status">{historyReview.review.failed ? JOB_HISTORY_REVIEW_COPY.loadFailed : JOB_HISTORY_REVIEW_COPY.loading}</p>
              <button className="btn btn-quiet focus-ring mo-press min-h-7 rounded px-3 bg-button-fill font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
                onClick={() => {
                  const owner = historyReview.review?.owner;
                  owner?.close();
                  owner?.restoreFocus(() => {
                    const content = contentRef.current;
                    if (content?.isConnected) content.focus({ preventScroll: true });
                  });
                }} type="button">{JOB_HISTORY_REVIEW_COPY.returnToJobs}</button>
            </div>
          ) : null}
          {checkpointReviewLoaded ? <Suspense fallback={null}>
            <InteractiveRunCheckpointReview
              loadOpen={checkpointReviewState !== null}
              review={checkpointReviewState}
              stale={checkpointReview.stale}
              onClose={checkpointReview.closeReview}
              onRefresh={checkpointReview.refresh}
              onBeginDelete={checkpointReview.beginDelete}
              onCancelDelete={checkpointReview.cancelDelete}
              onConfirmDelete={() => void checkpointReview.confirmDelete()}
              onRestoreFocus={() => checkpointReview.restoreFocus(() => contentRef.current?.focus({ preventScroll: true }))}
            />
          </Suspense> : null}
          {cancelConfirmation ? (
            <ConfirmDialog
              body={cancelConfirmation.copy.body}
              cancelLabel={cancelConfirmation.copy.cancelLabel}
              confirmLabel={cancelConfirmation.copy.confirmLabel}
              onConfirm={confirmCancel}
              onOpenChange={(nextOpen) => {
                if (!nextOpen) setCancelConfirmation(null);
              }}
              open
              title={cancelConfirmation.copy.title}
            />
          ) : null}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
    {targetResultsLoaded ? <Suspense fallback={null}>
      <AutomationJobTargetResults
        loadOpen={targetResultsReview !== null}
        review={targetResultsReview}
        runName={targetResultsJob ? automationJobDisplayName(targetResultsJob) : undefined}
        stale={targetResults.stale}
        feedback={targetResults.reviewFeedback}
        onClose={() => {
          targetResultsReturnJobIdRef.current = targetResultsReview?.jobId ?? null;
          retireTargetResults();
        }}
        onRefresh={targetResults.refreshReview}
        onDownload={targetResults.downloadCaptured}
        onDownloadMatching={targetResults.downloadMatching}
        onSelectMatchingInProject={
          onReturnFromTargetResults && targetResultsJob?.plan.target.kind === 'project'
            ? (ordinals) => {
                const jobId = targetResultsReview?.jobId;
                if (!jobId) return;
                targetResultsReturnJobIdRef.current = null;
                retireTargetResults();
                onReturnFromTargetResults(jobId, ordinals);
              }
            : undefined
        }
        onRestoreFocus={() => {
          focusTargetResultsReturnRow(false);
        }}
      />
    </Suspense> : null}
    </>
  );
}

