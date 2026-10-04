import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import * as Dialog from '@radix-ui/react-dialog';
import {
  AlertTriangle,
  ChevronRight,
  CircleAlert,
  Clock3,
  Copy,
  Download,
  FileOutput,
  Loader2,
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
  automationPlanningReceiptFilename,
  automationPlanningReceiptIdentity,
  buildAutomationPlanningReceipt,
  serializeAutomationPlanningReceipt,
  type AutomationJobArtifact,
  type AutomationJobRecord,
  type AutomationJobStatus,
} from '@/lib/automation/project/jobs/index';
import { saveTextFile } from '@/lib/export/encode';
import { loadProjectsStrict } from '@/lib/library/libraryDb';
import type { LibraryProject } from '@/lib/library/types';
import { dispatchAutomationPanelCommand } from '@/lib/shell/panelDock';
import {
  beginInteractiveAgentRunRecoveryRequest,
  enqueueInteractiveAgentRunRecovery,
  isInteractiveAgentRunRecoveryRequestCurrent,
  type InteractiveAgentRunRecoveryRequestToken,
} from '@/automationRuntime/interactiveAgentRunRecoveryBridge';
import {
  automationJobAllowsSeriesReviewV1,
  CREATIVE_SERIES_JOB_KIND,
  PROJECT_LOOK_ROLLOUT_JOB_KIND,
} from '@/lib/automation/project/jobs/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { projectSyncAuthorityProjection, useLibraryStore } from '@/state/libraryStore';
import { ConfirmDialog } from '@/ui/primitives/ConfirmDialog';

import { AUTOMATION_JOB_SERIES_COPY } from './automationJobSeriesCopy';
import {
  AUTOMATION_JOBS_ACKNOWLEDGEMENT_HELP_COPY,
  AUTOMATION_JOBS_ARTIFACT_COPY,
  AUTOMATION_JOBS_EXACT_TARGET_UNVERIFIED_COPY,
  AUTOMATION_JOBS_HISTORY_SEARCH_COPY,
  AUTOMATION_JOBS_REFRESH_LABEL,
  AUTOMATION_JOBS_RESUME_SAVED_COPY,
  AUTOMATION_JOBS_RUNNER_AVAILABLE_FOOTER_COPY,
  automationJobsEmptyPresentation,
  automationJobsArtifactPageSummary,
} from './automationJobsCopy';
import { AutomationJobsHistorySearch } from './AutomationJobsHistorySearch';
import { filterAutomationJobsHistory } from './automationJobsHistoryFilter';
import type { ProjectSeriesReviewDecisionRequestV1 } from '@/lib/automation/agent/project/projectSeriesReview';
import type { ProjectSeriesRestorePortsV1 } from '@/lib/automation/project/jobs/projectSeriesRestore';

import { AutomationJobLiveRegion } from './AutomationJobLiveRegion';
import { AutomationJobControlOutcome } from './AutomationJobControlOutcome';
import { AUTOMATION_JOB_CONTROL_OUTCOME_COPY, automationJobAlertAcknowledgementAnnouncement, automationJobMixedControlSuccessAnnouncement, automationJobResumeSavedAnnouncement } from './automationJobControlOutcomeCopy';
import type { AutomationJobControlCommand, AutomationJobControlKind, AutomationJobControlOutcomeRecord } from './automationJobControlOutcomes';
import { useAutomationJobControlOutcomes } from './useAutomationJobControlOutcomes';
import {
  AUTOMATION_JOB_NARRATION_IDLE_V1,
  type AutomationJobNarrationStateV1,
} from './automationJobNarration';
import AutomationJobCriticDisclosure, {
  automationJobCriticDigestLoadedNotifier,
  useAutomationJobTerminalCriticSummary,
} from './AutomationJobCriticDisclosure';
import {
  AUTOMATION_JOB_LATE_CANCEL_COPY,
  automationJobInterruptedMessage,
  automationJobLateCancelNotice,
  automationJobLiveStatus,
  automationJobUncertaintyMessage,
  automationJobControlError,
  automationJobActiveElapsedMs,
  automationJobBatchProgress,
  automationJobBatchProgressLabel,
  automationJobDisplayName,
  automationJobExportSource,
  automationJobModelActivity,
  automationJobModelActivityHandoffText,
  automationJobMissionScopePresentation,
  automationJobOutcomeSummary,
  automationJobPlanningReceiptsSummary,
  automationJobTechnicalCorrelation,
  automationJobPlannerLine,
  automationJobReportSummary,
  automationJobPlannerTechnicalDetails,
  automationJobProjectIdentity,
  automationJobProgress,
  automationJobRequiresReview,
  automationJobResumeMessage,
  automationJobSelectedTargetCount,
  automationJobStatusLabel,
  automationJobSections,
  automationJobThroughput,
  canResumeAutomationJob,
  formatAutomationJobDuration,
  formatAutomationJobRate,
  interactiveAgentRunJobPresentation,
} from './automationJobsViewModel';
import {
  useAutomationJobCoordinator,
  type AutomationJobRunnerState,
} from '@/automationRuntime/AutomationJobCoordinatorProvider';
import {
  automationJobArtifactMetadataPage,
} from './automationJobTargetResults';
import { AutomationJobTargetResults } from './AutomationJobTargetResultsPanel';
import { AUTOMATION_JOB_TARGET_RESULTS_COPY } from './automationJobTargetResultsCopy';
import { useAutomationJobTargetResults } from './useAutomationJobTargetResults';
import { InteractiveRunCheckpointReview } from './InteractiveRunCheckpointReviewPanel';
import { INTERACTIVE_RUN_CHECKPOINT_REVIEW_COPY } from './interactiveRunCheckpointReviewCopy';
import { useInteractiveRunCheckpointReview } from './useInteractiveRunCheckpointReview';
import { useAutomationJobHistoryReview } from './useAutomationJobHistoryReview';
import { JOB_HISTORY_REVIEW_COPY } from './jobHistoryReviewCopy';
import { useAutomationJobStartReview } from './useAutomationJobStartReview';
import { JOB_START_REVIEW_COPY } from './jobStartReviewCopy';
import {
  automationJobsHealth,
  automationJobsHealthBody,
  automationJobsRunnerUnavailableBody,
  type AutomationJobsHealth,
} from './automationJobsHealth';
import { countNoun } from '@/lib/shell/copyFormat';

const ProjectSeriesReview = lazy(async () => {
  const module = await import('@/ui/automation/agentRun/project/ProjectSeriesReview');
  return { default: module.ProjectSeriesReview };
});

const ProjectSeriesContinuationPanel = lazy(async () => {
  const module = await import('@/ui/automation/agentRun/project/ProjectSeriesContinuationPanel');
  return { default: module.ProjectSeriesContinuationPanel };
});

async function projectSeriesReviewPorts(): Promise<ProjectSeriesRestorePortsV1> {
  const [library, tabs, links, editor] = await Promise.all([
    import('@/lib/library/libraryDb'),
    import('@/state/documentTabsStore'),
    import('@/ui/projects/projectDocumentLinkage'),
    import('@/state/editorStore'),
  ]);
  return {
    database: automationJobsDatabase, readProject: library.loadProjectStrict,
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
    restore: library.restoreProjectDocumentVersion,
    createOperationId: () => `series-restore:${crypto.randomUUID()}`, now: () => Date.now(),
  };
}

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Dialog and Recovery Contracts   — Focus, resume, and review handoffs keep interactive-run recovery fail-closed.
//   2. Health and Presentation Helpers — Health feedback, status labels, artifacts, and cancel copy share dialog semantics.
//   3. Artifact and Mission Details    — Artifact lists and mission revalidation present one job's durable evidence.
//   4. Job Row Orchestration           — Controls, progress, review, continuation, and exports remain correlated per job.
//   5. Dialog Store and Render Closure — Store aggregation, focus recovery, health refresh, history, and JSX share one shell.
// Search for "── N." to jump. Readers that parse this file as text: ../agentShift/AgentShiftPanel.test.tsx, ../shared/qr1abExhaustiveDeps.behavior.test.ts.
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Dialog and Recovery Contracts ──────────────────────────────────────────

export interface AutomationJobsDialogProps {
  /** A one-use request from Review to expose an exact durable row. */
  exactTarget?: AutomationJobsExactTarget | null;
  /** Open at the unresolved attention queue when the global badge prompted the visit. */
  focusAttention?: boolean;
  onOpenChange: (open: boolean) => void;
  onExactTargetResolved?: (target: AutomationJobsExactTarget) => void;
  open: boolean;
  /** The foreground coordinator is mounted; controls remain deliberately read-only. */
  runnerConnected?: boolean;
  runner?: AutomationJobRunnerState;
  onOpenProject?: (projectId: string) => void;
  onOpenProjects?: () => void;
}

export interface AutomationJobsExactTarget {
  readonly jobId: string;
  readonly requestToken: string;
}

/**
 * Foreground-only handoff from Jobs to the Agent Run host. The checkpoint is
 * integrity-bound by the database before this event is emitted; the host must
 * still rebind source, role, and review state before offering any edit.
 */
export const AUTOMATION_JOBS_CONTINUE_INTERACTIVE_AGENT_RUN_EVENT =
  'gimpshop:continue-interactive-agent-run';

export interface AutomationJobsContinueInteractiveAgentRunDetail {
  readonly jobId: string;
  readonly checkpointDigest: string;
  readonly authorityGranted: false;
}

type InteractiveAgentRunRecoveryOwnership = Readonly<{
  isCurrent: () => boolean;
  token: InteractiveAgentRunRecoveryRequestToken;
}>;

class InteractiveAgentRunRecoveryFailure extends Error {
  constructor(readonly isCurrent: () => boolean, failure: unknown) {
    super(failure instanceof Error ? failure.message : 'Interactive Agent Run checkpoint could not be verified.');
  }
}

export function dispatchAutomationJobsContinueInteractiveAgentRun(
  detail: AutomationJobsContinueInteractiveAgentRunDetail,
  ownership?: InteractiveAgentRunRecoveryOwnership,
): boolean {
  const token = ownership?.token ?? beginInteractiveAgentRunRecoveryRequest();
  const isCurrent = ownership?.isCurrent ?? (() => isInteractiveAgentRunRecoveryRequestCurrent(token));
  if (!isCurrent()) return false;
  const locator = Object.freeze({
    jobId: detail.jobId,
    checkpointDigest: detail.checkpointDigest,
    authorityGranted: false as const,
  });
  if (!enqueueInteractiveAgentRunRecovery(locator, token) || !isCurrent()) return false;
  window.dispatchEvent(
    new CustomEvent<AutomationJobsContinueInteractiveAgentRunDetail>(
      AUTOMATION_JOBS_CONTINUE_INTERACTIVE_AGENT_RUN_EVENT,
      { detail: locator },
    ),
  );
  return isCurrent();
}

/**
 * Reveal and focus the Automation panel before delivering the recovery
 * locator. The panel command is synchronous, so a mounted/narrow dock can
 * begin its bounded focus retry before the Agent Run recovery listener takes
 * the handoff. No checkpoint data is added to the navigation command.
 */
export function openInteractiveAgentRunRecovery(
  detail: AutomationJobsContinueInteractiveAgentRunDetail,
  ownership?: InteractiveAgentRunRecoveryOwnership,
): boolean {
  const token = ownership?.token ?? beginInteractiveAgentRunRecoveryRequest();
  const isCurrent = ownership?.isCurrent ?? (() => isInteractiveAgentRunRecoveryRequestCurrent(token));
  if (!isCurrent()) return false;
  dispatchAutomationPanelCommand('focus');
  if (!isCurrent()) return false;
  return dispatchAutomationJobsContinueInteractiveAgentRun(detail, { token, isCurrent });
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
        announcement: 'Alert acknowledged. The saved job remains operational.',
        destination: 'saved',
      }
    : {
        announcement: 'Alert acknowledged. The job moved to History.',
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

export { AUTOMATION_JOBS_EMPTY_COPY } from './automationJobsCopy';
export const AUTOMATION_JOBS_DIALOG_ANNOUNCEMENT_MS = 2000;

export function automationJobsDialogHealthPresentation(
  health: AutomationJobsHealth,
  runnerReason:
    'insecure-context' | 'web-locks-missing' | 'web-locks-rejected' | null,
): {
  heading: 'Jobs Could Not Be Loaded' | 'Jobs Need Attention';
  bodies: readonly string[];
} | null {
  if (health.issues.length === 0) return null;
  return {
    heading: health.isFatal
      ? 'Jobs Could Not Be Loaded'
      : 'Jobs Need Attention',
    bodies: health.issues.map((issue) =>
      issue === 'runner-unavailable'
        ? automationJobsRunnerUnavailableBody(runnerReason)
        : automationJobsHealthBody(issue),
    ),
  };
}

export function automationJobsDialogFooter(
  health: AutomationJobsHealth,
  runnerAvailable: boolean,
): string {
  if (health.isFatal)
    return 'Job status is unavailable. Retry before relying on the current view or runner.';
  if (health.issues.length > 0)
    return 'Jobs are degraded. Review the notices above before relying on the current view or runner.';
  return runnerAvailable
    ? AUTOMATION_JOBS_RUNNER_AVAILABLE_FOOTER_COPY
    : 'Runner unavailable. Queued Jobs are saved locally and will not run until Web Locks are available.';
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
      ? 'This tab could not obtain the Web Locks coordination required to resume Jobs.'
      : runner.capability.reason === 'insecure-context'
        ? 'This tab must be opened over HTTPS before it can coordinate a resumed Job.'
        : 'This tab does not provide the Web Locks coordination required to resume Jobs.';
  return {
    disabled: true,
    description: `${reason} This applies only to this tab; another tab’s runner may differ.`,
  };
}

export function automationJobsHealthActionLabel(
  health: AutomationJobsHealth,
): 'Retry Loading Jobs' | 'Refresh Jobs' | null {
  if (health.isFatal) return 'Retry Loading Jobs';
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
    ? { id, kind: 'status', text: 'Job list refreshed.' }
    : state.error !== null
      ? {
          id,
          kind: 'failure',
          text: 'Local job history still could not be loaded.',
        }
      : {
          id,
          kind: 'failure',
          text: 'Jobs could not refresh. The last saved local snapshot remains shown.',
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
  if (!Number.isFinite(timestamp) || Math.abs(timestamp) > 8.64e15)
    return 'Time unavailable';
  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(timestamp));
  } catch {
    return 'Time unavailable';
  }
}

function artifactDescription(
  job: AutomationJobRecord,
  artifact: AutomationJobArtifact,
): string {
  if (artifact.kind === 'report')
    return automationJobReportSummary(job, artifact.summary);
  const size =
    artifact.byteLength === null
      ? 'Size unavailable'
      : artifact.byteLength.toLocaleString() + ' bytes';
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
  const subject = isProjectBatch ? 'Batch' : 'Job';
  const retrySubject = isProjectBatch ? 'another batch' : 'retrying this job';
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
          ? 'Cancel Remaining Batch?'
          : `Cancel Queued ${subject}?`,
        body: hasQueuedBatchCheckpoint
          ? `The remaining targets will not start. ${browserDownloadCaveat}`
          : isProjectBatch
            ? `This queued batch will not start. No target work or browser download requests have begun. ${browserDownloadCaveat}`
            : `This queued job will not start. No work or browser download requests have begun. ${browserDownloadCaveat}`,
        cancelLabel: hasQueuedBatchCheckpoint
          ? 'Keep Remaining Batch'
          : 'Keep Queued',
        confirmLabel: `Cancel ${subject}`,
      };
    case 'running':
      return {
        title: `Cancel Running ${subject}?`,
        body: isProjectBatch
          ? `The batch will stop at a safe target checkpoint. Any target interrupted after dispatch will require review before another batch. ${browserDownloadCaveat}`
          : `The job will stop at a safe checkpoint. Work interrupted after dispatch will require review before retrying this job. ${browserDownloadCaveat}`,
        cancelLabel: 'Keep Running',
        confirmLabel: `Cancel ${subject}`,
      };
    case 'paused':
      return {
        title: `Cancel Paused ${subject}?`,
        body: isProjectBatch
          ? `The remaining targets will not start. This saved batch will be terminally cancelled. ${browserDownloadCaveat}`
          : `This saved job will be terminally cancelled. ${browserDownloadCaveat}`,
        cancelLabel: 'Keep Paused',
        confirmLabel: `Cancel ${subject}`,
      };
    case 'interrupted':
      return {
        title: `Cancel Interrupted ${subject}?`,
        body: `Cancellation terminalizes this saved job. Uncertain work still requires review before ${retrySubject}. ${browserDownloadCaveat}`,
        cancelLabel: 'Keep Interrupted',
        confirmLabel: `Cancel ${subject}`,
      };
    default:
      return null;
  }
}

// ── 3. Artifact and Mission Details ───────────────────────────────────────────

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
    <details className="group mt-3 rounded border border-border bg-input px-3 py-2 text-[11px] text-secondary">
      {/* The house idiom for a disclosure summary, matching its three siblings
          below: an 11px `py-1` summary is a ~23px target, under the 44px floor
          and under WCAG 2.5.8's 24px besides. */}
      <summary data-automation-artifact-heading="true" className="focus-ring flex min-h-11 w-full list-none cursor-pointer items-center gap-1.5 rounded py-1 text-primary hover:bg-hover">
        <ChevronRight
          aria-hidden="true"
          className="h-3.5 w-3.5 shrink-0 transition-transform duration-150 group-open:rotate-90"
        />
        Artifacts ({countNoun(artifacts.length, 'artifact')})
      </summary>
      <p className="mt-1 leading-4 text-secondary">
        {AUTOMATION_JOBS_ARTIFACT_COPY.retainedMetadata}
        {' '}{automationJobsArtifactPageSummary(
          displayedArtifacts.length,
          resolvedPage + 1,
          pageCount,
        )}
      </p>
      <ul className="mt-2 divide-y divide-border rounded border border-border bg-panel">
        {displayedArtifacts.map((artifact) => (
          <li className="flex items-start gap-2 px-3 py-2" key={artifact.id}>
            <FileOutput
              aria-hidden="true"
              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted"
            />
            <div className="min-w-0">
              <p className="truncate text-[12px] text-primary">
                {artifact.name}
              </p>
              <p className="mt-0.5 text-[11px] leading-4 text-secondary">
                {artifactDescription(job, artifact)}
                {artifact.kind === 'file-export' &&
                automationJobExportSource(job, artifact)
                  ? ` · Source: ${automationJobExportSource(job, artifact)}`
                  : ''}
              </p>
            </div>
          </li>
        ))}
      </ul>
      {pageCount > 1 ? (
        <div data-automation-artifact-pager="true" className="mt-2 flex items-center justify-between gap-2">
          <button
            data-automation-artifact-action="previous"
            className="focus-ring min-h-11 rounded border border-border px-3 text-[11px] text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50"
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
            className="focus-ring min-h-11 rounded border border-border px-3 text-[11px] text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50"
            disabled={resolvedPage === pageCount - 1}
            onClick={() => onPageChange(resolvedPage + 1)}
            onFocus={(event) => onPagerFocus(event.currentTarget, 'next')}
            type="button"
          >
            {AUTOMATION_JOBS_ARTIFACT_COPY.next}
          </button>
        </div>
      ) : null}
    </details>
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
      <details className="group mt-3 rounded border border-border bg-input px-3 py-2 text-[11px] text-secondary">
        <summary className="focus-ring flex min-h-11 w-full list-none cursor-pointer items-center gap-1.5 rounded py-1 text-primary hover:bg-hover">
          <ChevronRight
            aria-hidden="true"
            className="h-3.5 w-3.5 shrink-0 transition-transform duration-150 group-open:rotate-90"
          />
          Batch Treatment Scope · Checking…
        </summary>
        <p className="mt-2 leading-4">
          Loading local Library metadata before revalidating this frozen scope.
        </p>
      </details>
    );
  }
  if (
    revalidationStatus === 'failed' ||
    !presentation ||
    presentation.status === 'unavailable'
  ) {
    return (
      <details className="group mt-3 rounded border border-border bg-input px-3 py-2 text-[11px] text-secondary">
        <summary className="focus-ring flex min-h-11 w-full list-none cursor-pointer items-center gap-1.5 rounded py-1 text-primary hover:bg-hover">
          <ChevronRight
            aria-hidden="true"
            className="h-3.5 w-3.5 shrink-0 transition-transform duration-150 group-open:rotate-90"
          />
          Batch Treatment Scope · Unavailable
        </summary>
        <p className="mt-2 leading-4">
          Current local Batch Treatment provenance is unavailable.
        </p>
      </details>
    );
  }
  return (
    <details className="group mt-3 rounded border border-border bg-input px-3 py-2 text-[11px] text-secondary">
      <summary className="focus-ring flex min-h-11 w-full list-none cursor-pointer items-center gap-1.5 rounded py-1 text-primary hover:bg-hover">
        <ChevronRight
          aria-hidden="true"
          className="h-3.5 w-3.5 shrink-0 transition-transform duration-150 group-open:rotate-90"
        />
        Batch Treatment Scope · {presentation.targetCount.toLocaleString()}{' '}
        frozen {presentation.targetCount === 1 ? 'target' : 'targets'}
      </summary>
      <div className="mt-2 grid min-w-0 gap-2 leading-4">
        <p>Loaded Library revalidation: current as of this Jobs opening.</p>
        <ul className="grid min-w-0 gap-1 break-words">
          {presentation.ruleSummary.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <p>
          Representative: frozen target {presentation.representativeOrdinal} of{' '}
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
    </details>
  );
}

// ── 4. Job Row Orchestration ──────────────────────────────────────────────────

const AUTOMATION_JOB_CONTROL_SAVE_FAILED = AUTOMATION_JOB_CONTROL_OUTCOME_COPY.unconfirmed;

type JobSummaryCopyKind = 'copy-report' | 'copy-model-activity';
type JobSummaryCopyResult = { readonly text: string };

function JobRow({
  cancelNotice,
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
  onContinueInteractiveAgentRun,
  onResumeJob,
  onRetireRowGesturePresentation,
  onRequestCancel,
  onAcknowledgeJob,
  queuePosition,
  runner,
  scopeProjects,
  scopeRevalidationStatus,
}: {
  /** R107: the cancel sentence is held by the dialog, not by this row. */
  cancelNotice: string | null;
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
  onOpenProject?: (projectId: string) => void;
  onOpenTargetResults: (jobId: string, trigger: HTMLElement) => void;
  onOpenCheckpointReview: (jobId: string, trigger: HTMLElement) => void;
  onOpenBatchHistory: (jobId: string, trigger: HTMLElement) => void;
  onOpenStartReview: (jobId: string, trigger: HTMLElement) => void;
  onDownloadTargetResults: (jobId: string, trigger: HTMLElement) => Promise<void>;
  targetResultsPending: boolean;
  targetResultsFeedback: string | null;
  onContinueInteractiveAgentRun: (job: AutomationJobRecord) => Promise<void>;
  onResumeJob: (jobId: string, jobName: string, trigger: HTMLElement) => Promise<void>;
  onRetireRowGesturePresentation: () => void;
  onRequestCancel: (jobId: string, copy: AutomationJobCancelCopy) => void;
  onAcknowledgeJob: (jobId: string, jobName: string, trigger: HTMLElement) => Promise<void>;
  queuePosition?: number;
  runner?: AutomationJobRunnerState;
  scopeProjects: readonly LibraryProject[] | null;
  scopeRevalidationStatus: MissionScopeRevalidationStatus;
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
  const failure =
    job.status === 'failed' && job.outcome.kind === 'failed'
      ? job.outcome.error
      : null;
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
  const resumeUnavailableDescriptionId = `automation-job-${job.id}-resume-unavailable`;
  const requiresReview = automationJobRequiresReview(job);
  const pausedSeriesProjectReview =
    job.status === 'paused' &&
    (job.plan.kind === CREATIVE_SERIES_JOB_KIND ||
      job.plan.kind === PROJECT_LOOK_ROLLOUT_JOB_KIND) &&
    job.batchSummary !== undefined &&
    job.batchSummary.resumeSafety === 'safe' &&
    job.batchSummary.activeOrdinal === null &&
    project?.available === true &&
    typeof onOpenProject === 'function';
  const interruptedLookProjectReview =
    job.status === 'interrupted' &&
    job.plan.kind === PROJECT_LOOK_ROLLOUT_JOB_KIND &&
    job.batchSummary !== undefined &&
    job.batchSummary.resumeSafety === 'safe' &&
    job.batchSummary.activeOrdinal === null &&
    project?.available === true &&
    typeof onOpenProject === 'function';
  const displayedProgress = batchProgress ?? progress;
  const progressUnit = batchProgress ? 'targets' : 'steps';
  const progressLabel = batchProgress
    ? automationJobBatchProgressLabel(batchProgress)
    : `${displayedProgress.completed} of ${displayedProgress.total} ${progressUnit} settled`;
  const progressMaximum = Math.max(displayedProgress.total, 1);
  const liveStatus = automationJobLiveStatus(job);
  const displayName = automationJobDisplayName(job);
  // CR8 — the aggregate pixel-check sentence for a job that settles while this
  // card is mounted. The narration gate decides it rides only the terminal
  // status transition; this hook decides only whether a sentence exists.
  const criticSummary = useAutomationJobTerminalCriticSummary(job, displayName);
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
        `gimpshop-job-${job.id}-summary.md`,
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
  const continueInteractiveAgentRun = async () => {
    setPending('resume');
    setFeedback(null);
    try {
      await onContinueInteractiveAgentRun(job);
    } catch (error) {
      if (error instanceof InteractiveAgentRunRecoveryFailure && !error.isCurrent()) return;
      setFeedback(
        'This local recovery checkpoint could not be verified. Inspect the document and its history, then start a fresh Agent Run.',
      );
    } finally {
      setPending(null);
    }
  };

  return (
    <article
      className="rounded border border-border bg-panel-raised p-3 sm:p-4"
      aria-labelledby={'automation-job-' + job.id}
      data-automation-job={job.id}
      tabIndex={-1}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3
            className="truncate text-[13px] font-medium"
            id={'automation-job-' + job.id}
          >
            {automationJobDisplayName(job)}
          </h3>
          <p className="mt-0.5 text-[11px] text-muted">
            Updated {formatTime(job.updatedAt)}
          </p>
          {project ? (
            <p className="mt-1 break-words text-[11px] leading-4 text-secondary">
              Project: {project.name}
              {project.available ? '' : ' · Deleted or unavailable'}
            </p>
          ) : null}
          {queuePosition ? (
            <p className="mt-1 text-[11px] leading-4 text-secondary">
              Stored queue position {queuePosition}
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
              Interactive Agent Run · local recovery checkpoint
            </p>
          ) : null}
        </div>
        <span
          className={
            'shrink-0 rounded border px-2 py-1 text-[10px] font-medium ' +
            statusClass(job.status)
          }
        >
          {automationJobStatusLabel(job.status)}
        </span>
      </div>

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
      {outcomeSummary ? (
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
      {/* CR8 — the optional pixel-check disclosure sits immediately after the
          outcome sentence and before artifacts. It reads this one job's target
          ledger only when opened; Jobs hydration never scans ledgers. */}
      <AutomationJobCriticDisclosure
        job={job}
        onDigestLoaded={automationJobCriticDigestLoadedNotifier(job, displayName)}
      />
      {seriesProjectId && automationJobAllowsSeriesReviewV1(job) ? (
        <div className="mt-3">
          <button type="button" className="focus-ring min-h-11 rounded border border-border px-3 py-2 text-[12px] text-primary hover:bg-hover"
            aria-expanded={seriesReviewOpen} onClick={() => setSeriesReviewOpen((open) => !open)}>
            {AUTOMATION_JOB_SERIES_COPY.review}
          </button>
          {seriesReviewOpen ? <Suspense fallback={<p role="status" className="mt-2 text-[12px] text-secondary">{AUTOMATION_JOB_SERIES_COPY.loading}</p>}>
            <ProjectSeriesReview jobId={job.id} loadItems={loadSeriesItems} readProject={readSeriesProject} onDecision={decideSeries} />
            {job.plan.kind === 'creative-series-adaptation-v1' && job.status === 'interrupted' && job.lease === null
              ? <ProjectSeriesContinuationPanel loadRemaining={loadRemainingSeries} /> : null}
          </Suspense> : null}
        </div>
      ) : null}
      <div className="mt-3">
        <div className="flex justify-between gap-3 text-[11px] text-secondary">
          <span>
            {batchProgress
              ? 'Target progress'
              : currentStep
                ? currentStep.label
                : 'Step progress'}
          </span>
          <span className="shrink-0 numeric">
            {displayedProgress.completed}/{displayedProgress.total} settled
          </span>
        </div>
        <div
          aria-label={progressLabel}
          aria-valuemax={progressMaximum}
          aria-valuemin={0}
          aria-valuenow={displayedProgress.completed}
          className="mt-1 h-1.5 overflow-hidden rounded-full bg-input"
          role="progressbar"
        >
          <div
            className="h-full bg-accent transition-[width] duration-150"
            style={{
              width: `${displayedProgress.total === 0 ? 0 : (displayedProgress.completed / displayedProgress.total) * 100}%`,
            }}
          />
        </div>
        {batchProgress ? (
          <p className="mt-2 text-[11px] leading-4 text-secondary">
            {automationJobBatchProgressLabel(batchProgress)} ·{' '}
            {countNoun(batchProgress.exported, 'browser download request')}{' '}
            initiated
            {job.status === 'running' &&
            job.batchSummary?.activeOrdinal !== null &&
            job.batchSummary?.activeOrdinal !== undefined
              ? ` · Working on target ${job.batchSummary.activeOrdinal + 1}`
              : ''}
            {batchElapsedMs === null
              ? ' · elapsed unavailable'
              : ` · active elapsed ${formatAutomationJobDuration(batchElapsedMs)}`}
          </p>
        ) : null}
        {throughput ? (
          <p className="mt-1 text-[11px] leading-4 text-secondary">
            Observed serial throughput:{' '}
            {formatAutomationJobRate(throughput.targetsPerMinute ?? 0)} ·
            estimated remaining{' '}
            {throughput.estimatedRemainingMs === null
              ? 'unavailable'
              : formatAutomationJobDuration(throughput.estimatedRemainingMs)}
            .
          </p>
        ) : null}
      </div>

      <MissionScopeDetails
        hasScope={job.plan.projectMissionScope !== undefined}
        presentation={missionScope}
        revalidationStatus={scopeRevalidationStatus}
      />
      {interrupted ? (
        <p className="mt-3 rounded border border-danger bg-danger-surface p-2 text-[11px] leading-4 text-primary">
          <AlertTriangle
            aria-hidden="true"
            className="mr-1 inline h-3.5 w-3.5 align-text-bottom"
          />
          {interrupted}
        </p>
      ) : null}
      {uncertainty && !interrupted ? (
        <p className="mt-3 rounded border border-warn-border bg-warn-surface p-2 text-[11px] leading-4 text-primary">
          <AlertTriangle
            aria-hidden="true"
            className="mr-1 inline h-3.5 w-3.5 align-text-bottom"
          />
          {uncertainty}
        </p>
      ) : null}
      {failure ? (
        <p className="mt-3 rounded border border-danger bg-danger-surface p-2 text-[11px] leading-4 text-primary">
          <CircleAlert
            aria-hidden="true"
            className="mr-1 inline h-3.5 w-3.5 align-text-bottom"
          />
          {failure}
        </p>
      ) : null}
      {resumeMessage ? (
        <p className="mt-3 text-[11px] leading-4 text-secondary">
          {resumeMessage}
        </p>
      ) : null}
      {interactiveRun.recoveryCopy ? (
        <p className="mt-3 rounded border border-accent-muted bg-accent-surface p-2 text-[11px] leading-4 text-secondary">
          {interactiveRun.recoveryCopy}
        </p>
      ) : null}
      {requiresReview && project ? (
        <p className="mt-3 text-[11px] leading-4 text-secondary">
          Review Before Running Again
          {project.available ? ' in the project.' : ': project is unavailable.'}
        </p>
      ) : null}
      <ArtifactList
        job={job}
        onPageChange={onArtifactPageChange}
        onPagerFocus={onArtifactPagerFocus}
        page={artifactPage}
      />
      <div className="mt-3 flex flex-wrap gap-2" aria-label="Job actions" role="group">
        {job.status === 'queued' && job.plan.kind === 'project-batch-v1' ? (
          <button
            className="focus-ring inline-flex min-h-11 items-center gap-1 rounded border border-border bg-input px-3 text-[11px] hover:bg-hover"
            disabled={pending !== null}
            onClick={(event) => onOpenStartReview(job.id, event.currentTarget)}
            type="button"
          >
            <Clock3 aria-hidden="true" className="h-3.5 w-3.5" />
            {job.notBeforeAt === undefined ? JOB_START_REVIEW_COPY.set : JOB_START_REVIEW_COPY.change}
          </button>
        ) : null}
        {job.plan.kind === 'project-batch-v1' ? (
          <button
            className="focus-ring inline-flex min-h-11 items-center gap-1 rounded border border-border bg-input px-3 text-[11px] hover:bg-hover"
            disabled={pending !== null}
            onClick={(event) => {
              onRetireRowGesturePresentation();
              onOpenBatchHistory(job.id, event.currentTarget);
            }}
            type="button"
          >
            {JOB_HISTORY_REVIEW_COPY.inspect}
          </button>
        ) : null}
        {job.status === 'queued' && job.notBeforeAt !== undefined ? (
          <button
            aria-busy={pending === 'start-now'}
            className="focus-ring inline-flex min-h-11 items-center gap-1 rounded border border-border bg-input px-3 text-[11px] hover:bg-hover"
            disabled={pending !== null}
            onClick={() => runJobControl({ kind: 'start-now', requested: null })}
            type="button"
          >
            {pending === 'start-now' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Play className="h-3.5 w-3.5" />
            )}
            Start Now
          </button>
        ) : null}
        {interactiveRun.isInteractiveAgentRun ? (
          <button
            className="focus-ring inline-flex min-h-11 items-center gap-1 rounded border border-border bg-input px-3 text-[11px] hover:bg-hover"
            disabled={pending !== null}
            onClick={(event) => {
              onRetireRowGesturePresentation();
              onOpenCheckpointReview(job.id, event.currentTarget);
            }}
            type="button"
          >
            {INTERACTIVE_RUN_CHECKPOINT_REVIEW_COPY.review}
          </button>
        ) : null}
        {interactiveRun.canContinue ? (
          <button
            className="focus-ring inline-flex min-h-11 items-center gap-1 rounded border border-accent bg-accent-surface px-3 text-[11px] text-primary hover:bg-accent-surface-strong"
            disabled={pending !== null}
            onClick={() => void continueInteractiveAgentRun()}
            type="button"
          >
            <Play className="h-3.5 w-3.5" />
            Open Recovery in Agent Run
          </button>
        ) : null}
        {interactiveRun.showGenericRunnerControls && job.status === 'queued' ? (
          <button
            aria-busy={controlPending === 'pause'}
            className="focus-ring inline-flex min-h-11 items-center gap-1 rounded border border-border bg-input px-3 text-[11px] hover:bg-hover"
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
            className="focus-ring inline-flex min-h-11 items-center gap-1 rounded border border-border bg-input px-3 text-[11px] hover:bg-hover"
            disabled={pending !== null || job.control.kind !== 'none'}
            onClick={() => runJobControl({ kind: 'pause', requested: 'pause' })}
            type="button"
          >
            <Pause className="h-3.5 w-3.5" />
            {job.control.kind === 'pause'
              ? 'Pausing After Current Target…'
              : 'Pause After Current Target'}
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
              className="focus-ring inline-flex min-h-11 items-center gap-1 rounded border border-border bg-input px-3 text-[11px] hover:bg-hover"
              disabled={pending !== null || resumeAvailability.disabled}
              onClick={(event) => void resume(event.currentTarget)}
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
            className="focus-ring inline-flex min-h-11 items-center gap-1 rounded border border-danger bg-danger-surface px-3 text-[11px] text-primary hover:bg-danger-surface-strong"
            disabled={
              rowPending !== null || copyPending !== null ||
              job.control.kind === 'cancel'
            }
            onClick={() => onRequestCancel(job.id, cancelCopy)}
            type="button"
          >
            <Square className="h-3.5 w-3.5" />
            {job.status === 'running' && job.control.kind === 'cancel'
              ? 'Cancel Requested'
              : 'Cancel'}
          </button>
        ) : null}
        {project?.available && (requiresReview || pausedSeriesProjectReview || interruptedLookProjectReview) ? (
          <button
            className="focus-ring inline-flex min-h-11 items-center gap-1 rounded border border-border bg-input px-3 text-[11px] hover:bg-hover"
            onClick={() => onOpenProject?.(project.id)}
            type="button"
          >
            Review Project
          </button>
        ) : null}
        {automationJobNeedsAttention(job) ? (
          <button
            aria-busy={controlPending === 'acknowledge'}
            className="focus-ring inline-flex min-h-11 items-center gap-1 rounded border border-border bg-input px-3 text-[11px] hover:bg-hover"
            disabled={pending !== null}
            onClick={(event) => void markReviewed(event.currentTarget)}
            type="button"
          >
            {controlPending === 'acknowledge' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <ShieldCheck className="h-3.5 w-3.5" />
            )}
            Acknowledge Alert
          </button>
        ) : null}
        {automationJobNeedsAttention(job) ? (
          <p className="basis-full text-[11px] leading-4 text-muted">
            {AUTOMATION_JOBS_ACKNOWLEDGEMENT_HELP_COPY}
          </p>
        ) : null}
        {(job.status === 'succeeded' ||
          job.status === 'failed' ||
          job.status === 'interrupted' ||
          job.status === 'cancelled') &&
        report ? (
          <>
            <button
              aria-busy={pending === 'copy-report'}
              className="focus-ring inline-flex min-h-11 items-center gap-1 rounded border border-border bg-input px-3 text-[11px] hover:bg-hover"
              disabled={pending !== null || clipboardBusy}
              onClick={() => void copyReport()}
              type="button"
            >
              {pending === 'copy-report' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              Copy Report Summary
            </button>
            <button
              className="focus-ring inline-flex min-h-11 items-center gap-1 rounded border border-border bg-input px-3 text-[11px] hover:bg-hover"
              disabled={clipboardBusy}
              onClick={downloadReport}
              type="button"
            >
              <Download className="h-3.5 w-3.5" />
              Download Report Summary
            </button>
          </>
        ) : null}
        {job.plan.kind === 'project-batch-v1' ? (
          <>
          <button
            className="focus-ring inline-flex min-h-11 items-center gap-1 rounded border border-border bg-input px-3 text-[11px] hover:bg-hover"
            disabled={pending !== null}
            onClick={(event) => {
              onRetireRowGesturePresentation();
              onOpenTargetResults(job.id, event.currentTarget);
            }}
            type="button"
          >
            {AUTOMATION_JOB_TARGET_RESULTS_COPY.review}
          </button>
          <button
            aria-busy={pending === 'target-results'}
            className="focus-ring inline-flex min-h-11 items-center gap-1 rounded border border-border bg-input px-3 text-[11px] hover:bg-hover"
            disabled={pending !== null}
            onClick={(event) => {
              setFeedback(null);
              void onDownloadTargetResults(job.id, event.currentTarget);
            }}
            type="button"
          >
            {pending === 'target-results' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            {pending === 'target-results'
              ? AUTOMATION_JOB_TARGET_RESULTS_COPY.preparing
              : AUTOMATION_JOB_TARGET_RESULTS_COPY.download}
          </button>
          </>
        ) : null}
        <button
          aria-busy={controlPending === 'pin'}
          className="focus-ring inline-flex min-h-11 items-center gap-1 rounded border border-border bg-input px-3 text-[11px] hover:bg-hover"
          disabled={pending !== null}
          onClick={() => runJobControl({ kind: 'pin', requested: !job.pinned })}
          type="button"
        >
          <Pin className="h-3.5 w-3.5" />
          {job.pinned ? 'Unpin' : 'Pin'}
        </button>
        <button
          aria-busy={controlPending === 'check'}
          className="focus-ring inline-flex min-h-11 items-center gap-1 rounded border border-border bg-input px-3 text-[11px] hover:bg-hover"
          disabled={pending !== null}
          onClick={() => {
            void onCheckSavedState(job.id, displayName);
          }}
          type="button"
        >
          {controlPending === 'check' ? <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
            : <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />}
          {controlPending === 'check' ? AUTOMATION_JOB_CONTROL_OUTCOME_COPY.checking : AUTOMATION_JOB_CONTROL_OUTCOME_COPY.check}
        </button>
      </div>
      {job.control.kind !== 'none' ? (
        <p className="mt-2 text-[11px] text-secondary">
          {job.control.kind === 'cancel'
            ? // R107 — a cancel on a terminal job is a request the runner
              // outran. This row is the durable place that says so; the
              // press-time acknowledgement is transient component state.
              (automationJobLateCancelNotice(job) ??
              'Cancel request pending at the next safe checkpoint.')
            : 'Pausing after the current target reaches a safe checkpoint.'}
        </p>
      ) : null}
      {controlOutcome ? <AutomationJobControlOutcome outcome={controlOutcome} /> : null}
      {cancelNotice ? (
        <p className="mt-2 text-[11px] text-secondary" role="status">
          {cancelNotice}
        </p>
      ) : null}
      {feedback ? (
        <p className="mt-2 text-[11px] text-secondary" role="status">
          {feedback}
        </p>
      ) : null}
      <details className="mt-3 rounded border border-border bg-input px-3 py-2 text-[11px] text-secondary">
        <summary className="focus-ring flex min-h-11 w-full cursor-pointer items-center rounded py-1 text-primary">
          Technical Details
        </summary>
        <dl className="mt-2 grid gap-x-3 gap-y-1 break-all sm:grid-cols-[auto_1fr]">
          {project ? (
            <>
              <dt className="text-muted">Project ID</dt>
              <dd>{project.id}</dd>
            </>
          ) : null}
          <dt className="text-muted">Job ID</dt>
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
              <dt className="text-muted">Selected Targets</dt>
              <dd>{selectedTargetCount}</dd>
            </>
          ) : null}
        </dl>
      </details>
      {modelActivity ? (
        <details className="mt-3 rounded border border-border bg-input px-3 py-2 text-[11px] text-secondary">
          <summary className="focus-ring flex min-h-11 w-full cursor-pointer items-center rounded py-1 text-primary">
            Model Activity
          </summary>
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
            className="focus-ring mt-2 inline-flex min-h-11 items-center gap-1 rounded border border-border bg-panel px-3 text-[11px] text-primary hover:bg-hover"
            disabled={pending !== null || clipboardBusy}
            onClick={() => void copyModelActivity()}
            type="button"
          >
            {pending === 'copy-model-activity' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
            Copy Model Activity
          </button>
        </details>
      ) : null}
    </article>
  );
}

/**
 * Local-first durable job history. The coordinator owns execution and this
 * surface records only operator control intent.
 */
// ── 5. Dialog Store and Render Closure ─────────────────────────────────────────

export function AutomationJobsDialog({
  exactTarget = null,
  focusAttention = false,
  onExactTargetResolved,
  onOpenChange,
  open,
  runnerConnected = false,
  runner,
  onOpenProject,
  onOpenProjects,
}: AutomationJobsDialogProps) {
  const hydrationState = useAutomationJobsStore(
    (state) => state.hydrationState,
  );
  const jobs = useAutomationJobsStore((state) => state.jobs);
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
  const historyJobs = sections.find((section) => section.id === 'history')?.jobs ?? [];
  const visibleHistoryJobs = filterAutomationJobsHistory(
    historyJobs,
    exactTargetRequestToken === null ? historyQuery : '',
    projects,
  );
  const emptyPresentation = automationJobsEmptyPresentation(
    corruptCount,
    refreshError !== null,
  );
  const { requestJobControl } = useAutomationJobCoordinator();
  useEffect(() => {
    if (exactTargetRequestToken !== null) setHistoryQuery('');
  }, [exactTargetRequestToken]);
  // R107 — the Cancel confirmation and its sentence live HERE, not on the row.
  // A row is re-parented when its job changes section, which unmounts it: a
  // batch that settles while the confirmation is open would take the whole
  // confirmation away mid-decision, and the press that follows would land on
  // nothing. Held at the dialog, the decision stays answerable and the sentence
  // survives the reclassification that answering it causes.
  const [cancelConfirmation, setCancelConfirmation] = useState<{
    copy: AutomationJobCancelCopy;
    jobId: string;
  } | null>(null);
  const [cancelNotice, setCancelNotice] = useState<{
    attempt: object;
    jobId: string;
    text: string;
  } | null>(null);
  useLayoutEffect(() => {
    if (!open) {
      setCancelConfirmation(null);
      setCancelNotice(null);
    }
  }, [open]);
  const confirmCancel = useCallback(() => {
    if (!cancelConfirmation) return;
    const { jobId } = cancelConfirmation;
    const attempt = {};
    setCancelConfirmation(null);
    // The durable record queues behind the runner's own IndexedDB transactions
    // on a live batch (14.1 s measured on the shipped artifact). Nothing here
    // waits on that write: the request is acknowledged now, no control is left
    // pending, and the settled record replaces the sentence with what actually
    // happened. Pressing again meanwhile is harmless — a repeated cancel is
    // idempotent in the ledger.
    setCancelNotice({
      attempt,
      jobId,
      text: AUTOMATION_JOB_LATE_CANCEL_COPY.requested,
    });
    void requestJobControl(jobId, 'cancel').then(
      (result) => {
        setCancelNotice((current) =>
          current?.attempt === attempt
            ? {
                attempt,
                jobId,
                text:
                  result.status === 'updated'
                    ? (automationJobLateCancelNotice(result.job) ??
                      'Cancel request recorded.')
                    : automationJobControlError(result.status),
              }
            : current,
        );
      },
      () =>
        setCancelNotice((current) =>
          current?.attempt === attempt
            ? {
                attempt,
                jobId,
                text: AUTOMATION_JOB_CONTROL_SAVE_FAILED,
              }
            : current,
        ),
    );
  }, [cancelConfirmation, requestJobControl]);
  const planningReceipts = useMemo(
    () => automationJobPlanningReceiptsSummary(jobs),
    [jobs],
  );
  const planningReceiptExports = useMemo(() => {
    const exports = new Map<
      string,
      {
        identities: string[];
        receipt: NonNullable<ReturnType<typeof buildAutomationPlanningReceipt>>;
        serialized: string;
      }
    >();
    for (const job of jobs) {
      const receipt = buildAutomationPlanningReceipt(job);
      const identity = automationPlanningReceiptIdentity(job);
      const serialized = receipt
        ? serializeAutomationPlanningReceipt(receipt)
        : null;
      if (!receipt || !serialized || !identity) continue;
      const existing = exports.get(serialized);
      if (existing) {
        existing.identities.push(identity);
        continue;
      }
      exports.set(serialized, { identities: [identity], receipt, serialized });
    }
    return [...exports.values()]
      .map((entry) => ({
        ...entry,
        identities: [...new Set(entry.identities)].sort(),
      }))
      .sort(
        (left, right) =>
          left.receipt.planner.providerLabel.localeCompare(
            right.receipt.planner.providerLabel,
          ) ||
          left.receipt.planner.plannerRole.localeCompare(
            right.receipt.planner.plannerRole,
          ) ||
          left.receipt.planner.modelLabel.localeCompare(
            right.receipt.planner.modelLabel,
          ) ||
          left.identities[0]!.localeCompare(right.identities[0]!),
      );
  }, [jobs]);
  const plannerProvenanceCount = jobs.filter(
    (job) => job.plan.plannerProvenance !== undefined,
  ).length;
  const jobCount = sections.reduce(
    (total, section) => total + section.jobs.length,
    0,
  );
  const attentionCount =
    sections.find((section) => section.id === 'attention')?.jobs.length ?? 0;
  const activeCount =
    sections.find((section) => section.id === 'running')?.jobs.length ?? 0;
  const queuedCount =
    sections.find((section) => section.id === 'queued')?.jobs.length ?? 0;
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
  const healthPresentation = automationJobsDialogHealthPresentation(
    health,
    runner && !runner.capability.available ? runner.capability.reason : null,
  );
  const healthFooter = automationJobsDialogFooter(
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
  const checkpointDelivered = useCallback(() => {
    recoveryOpenVisitRef.current = null;
    retireTargetResults();
    retireHistoryReview();
    retireStartReview();
    onOpenChange(false);
  }, [onOpenChange, retireHistoryReview, retireStartReview, retireTargetResults]);
  const checkpointDeleted = useCallback(() => {
    void refreshAutomationJobsWithoutUnhandledRejection(refresh);
  }, [refresh]);
  const checkpointReview = useInteractiveRunCheckpointReview(
    open, jobs, getTargetResultsVisit, openInteractiveAgentRunRecovery, checkpointDelivered,
    checkpointDeleted,
  );
  const retireCheckpointReview = checkpointReview.retire;
  const openInteractiveCheckpointReview = checkpointReview.openReview;
  const handleJobsOpenChange = useCallback((nextOpen: boolean) => {
    if (!nextOpen) {
      recoveryOpenVisitRef.current = null;
      retireTargetResults();
      retireCheckpointReview();
      retireHistoryReview();
      retireStartReview();
    }
    onOpenChange(nextOpen);
  }, [onOpenChange, retireCheckpointReview, retireHistoryReview, retireStartReview, retireTargetResults]);
  const handleOpenProject = useCallback((projectId: string) => {
    retireTargetResults();
    retireCheckpointReview();
    retireHistoryReview();
    retireStartReview();
    onOpenProject?.(projectId);
  }, [onOpenProject, retireCheckpointReview, retireHistoryReview, retireStartReview, retireTargetResults]);
  const handleOpenProjects = useCallback(() => {
    retireTargetResults();
    retireCheckpointReview();
    retireHistoryReview();
    retireStartReview();
    onOpenProjects?.();
  }, [onOpenProjects, retireCheckpointReview, retireHistoryReview, retireStartReview, retireTargetResults]);
  const recoveryRequestTokenRef = useRef<InteractiveAgentRunRecoveryRequestToken | null>(null);
  const openTargetResults = useCallback((jobId: string, trigger: HTMLElement) => {
    recoveryRequestTokenRef.current = null;
    retireCheckpointReview();
    retireHistoryReview();
    retireStartReview();
    openTargetResultsReview(jobId, trigger);
  }, [retireCheckpointReview, retireHistoryReview, retireStartReview, openTargetResultsReview]);
  const openCheckpointReview = useCallback((jobId: string, trigger: HTMLElement) => {
    recoveryRequestTokenRef.current = null;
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
    (jobId: string, copy: AutomationJobCancelCopy) => {
      retirePresentation();
      retireHistoryReview();
      retireStartReview();
      setCancelConfirmation({ copy, jobId });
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
    recoveryRequestTokenRef.current = null;
    retireTargetResults();
    retireCheckpointReview();
    retireHistoryReview();
    retireStartReview();
  }, [retireCheckpointReview, retireHistoryReview, retireRowGesturePresentation, retireStartReview, retireTargetResults]);
  const controlOutcomes = useAutomationJobControlOutcomes(
    open, getTargetResultsVisit, retireControlGesturePresentation, announceDialog,
  );
  const retireControlPresentation = controlOutcomes.retirePresentation;
  const pendingControlFor = controlOutcomes.pendingFor;
  const openBatchHistory = useCallback((jobId: string, trigger: HTMLElement) => {
    recoveryRequestTokenRef.current = null;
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
  const [planningReceiptFeedback, setPlanningReceiptFeedback] = useState<{
    id: number;
    text: string;
    serialized: string;
  } | null>(null);
  const [planningReceiptPendingSerialized, setPlanningReceiptPendingSerialized] =
    useState<string | null>(null);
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
              : 'Model activity copied locally. No job authority changed.',
          }),
        );
      } catch {
        setSummaryCopyResults((current) =>
          new Map(current).set(jobId, {
            text: kind === 'copy-report'
              ? 'Could not copy the report summary. Select and copy it from the artifact instead.'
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
  const continueInteractiveAgentRun = useCallback(
    async (job: AutomationJobRecord) => {
      const openVisit = recoveryOpenVisitRef.current;
      if (openVisit === null) return;
      retirePresentation();
      retireCheckpointReview();
      const token = beginInteractiveAgentRunRecoveryRequest();
      recoveryRequestTokenRef.current = token;
      const isCurrent = () =>
        openVisit !== null &&
        recoveryOpenVisitRef.current === openVisit &&
        recoveryRequestTokenRef.current === token &&
        isInteractiveAgentRunRecoveryRequestCurrent(token);
      if (job.plan.kind !== 'interactive-agent-run-v1') {
        if (!isCurrent()) return;
        throw new InteractiveAgentRunRecoveryFailure(isCurrent, new Error('Job is not an interactive Agent Run checkpoint.'));
      }
      // Read the pair first to obtain the exact persisted digest, then ask the
      // foreground-only database path to read it again with that digest. This
      // prevents a stale visible row from handing off a replaced checkpoint.
      const loaded = await automationJobsDatabase.loadInteractiveRunJob(job.id)
        .catch((error: unknown): null => {
          if (!isCurrent()) return null;
          throw new InteractiveAgentRunRecoveryFailure(isCurrent, error);
        });
      if (!isCurrent() || loaded === null) return;
      if (loaded.status !== 'loaded')
        throw new InteractiveAgentRunRecoveryFailure(isCurrent, new Error('Interactive Agent Run checkpoint is unavailable.'));
      const verified = await automationJobsDatabase.loadInteractiveRunForExplicitResume(
          loaded.run.job.id,
          loaded.run.checkpoint.checkpointDigest,
          true,
        )
        .catch((error: unknown): null => {
          if (!isCurrent()) return null;
          throw new InteractiveAgentRunRecoveryFailure(isCurrent, error);
        });
      if (!isCurrent() || verified === null) return;
      if (verified.status !== 'loaded')
        throw new InteractiveAgentRunRecoveryFailure(isCurrent, new Error('Interactive Agent Run checkpoint no longer matches.'));
      if (!openInteractiveAgentRunRecovery({
        jobId: verified.run.job.id,
        checkpointDigest: verified.run.checkpoint.checkpointDigest,
        authorityGranted: false,
      }, { token, isCurrent })) return;
      if (!isCurrent()) return;
      handleJobsOpenChange(false);
    },
    [handleJobsOpenChange, retireCheckpointReview, retirePresentation],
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
  const announcePlanningReceipt = useCallback(
    (serialized: string, text: string) =>
      setPlanningReceiptFeedback((current) => ({
        id: (current?.id ?? 0) + 1,
        text,
        serialized,
      })),
    [],
  );
  const copyPlanningReceipt = useCallback(
    async (serialized: string) => {
      if (clipboardBusyRef.current) return;
      setClipboardLock(true);
      setPlanningReceiptPendingSerialized(serialized);
      try {
        await navigator.clipboard.writeText(serialized);
        announcePlanningReceipt(
          serialized,
          'Planning receipt from a reviewed plan copied. Planner metadata is unverified; actual usage is unavailable.',
        );
      } catch {
        announcePlanningReceipt(
          serialized,
          'Could not copy the planning receipt. Download the local JSON instead.',
        );
      } finally {
        setPlanningReceiptPendingSerialized(null);
        setClipboardLock(false);
      }
    },
    [announcePlanningReceipt, setClipboardLock],
  );
  const downloadPlanningReceipt = useCallback(
    (serialized: string) => {
      try {
        saveTextFile(
          automationPlanningReceiptFilename(),
          serialized,
          'application/json;charset=utf-8',
        );
        announcePlanningReceipt(
          serialized,
          'Planning receipt from a reviewed plan download requested. Confirm it saved. Planner metadata is unverified; actual usage is unavailable.',
        );
      } catch {
        announcePlanningReceipt(
          serialized,
          'Could not download the planning receipt. Try Copy Planning Receipt instead.',
        );
      }
    },
    [announcePlanningReceipt],
  );

  const setContent = useCallback((node: HTMLDivElement | null) => {
    // Radix replays refs while an admitted handoff owns this connected root.
    // A new node or the open visit cleanup still retires that exact owner.
    if (node === null && contentRef.current?.isConnected
      && presentationOwnerRef.current?.root === contentRef.current) return;
    if (contentRef.current !== node) retirePresentation();
    contentRef.current = node;
    setContentNode(node);
  }, [retirePresentation]);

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
      announceDialog('The requested job is not in this local Jobs snapshot. Showing the current Jobs status.');
    }
    if (destination && automationJobsMayFocusExactTargetDestination(handoff, mayTakeFocus, root)) {
      destination.scrollIntoView({ block: 'nearest' });
      destination.focus({ preventScroll: true });
    }
    onExactTargetResolved?.(exactTarget);
  }, [announceDialog, exactTarget, focusAttention, hydrationState, loading, onExactTargetResolved, open, openingRefreshRecord, retirePresentation, retireResumePresentation, sections]);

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
    destination?.focus({ preventScroll: true });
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

  return (
    <Dialog.Root onOpenChange={handleJobsOpenChange} open={open}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/55 data-[state=open]:animate-fade-in data-[state=closed]:animate-fade-out" />
        <Dialog.Content
          data-gimpshop-focus-layer="true"
          aria-busy={loading}
          aria-describedby="automation-jobs-description"
          className="fixed inset-0 z-50 flex h-[100dvh] max-h-[100dvh] w-full max-w-[100vw] flex-col overflow-hidden border-border bg-panel text-primary shadow-2xl shadow-black/50 outline-none sm:inset-1/2 sm:h-[min(800px,calc(100dvh-48px))] sm:max-h-[calc(100dvh-16px)] sm:w-[min(760px,calc(100vw-48px))] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded"
          data-automation-jobs-dialog="true"
          data-automation-workspace-host="true"
          onClickCapture={controlOutcomes.retirePresentation}
          onEscapeKeyDown={(event) => {
            if (event.isComposing || event.keyCode === 229) { event.preventDefault(); return; }
            startReview.closeOnEscape(event);
          }}
          onFocusCapture={(event) => {
            const focus = artifactPagerFocus.current;
            if (focus && focus.element.isConnected && event.target !== focus.element)
              artifactPagerFocus.current = null;
          }}
          onOpenAutoFocus={(event) => {
            // The destination is chosen after local jobs finish hydrating, so
            // Radix's immediate default focus must not overwrite that handoff.
            event.preventDefault();
            contentRef.current?.focus({ preventScroll: true });
          }}
          ref={setContent}
          style={
            surfaceHeight === null
              ? undefined
              : {
                  height: `${surfaceHeight}px`,
                  maxHeight: `${surfaceHeight}px`,
                }
          }
        >
          <header className="flex min-h-[56px] shrink-0 items-center justify-between border-b border-border bg-panel-raised px-4 sm:px-5">
            <div className="min-w-0">
              <Dialog.Title className="truncate text-sm font-semibold">
                Automation Jobs
              </Dialog.Title>
              <Dialog.Description
                className="mt-0.5 text-[12px] text-secondary"
                id="automation-jobs-description"
              >
                Local automation progress, reports, and export metadata.
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <button
                aria-label="Close automation jobs"
                className="focus-ring inline-flex h-11 w-11 shrink-0 items-center justify-center rounded text-secondary transition-colors hover:bg-hover hover:text-primary"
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
                  never became a `click` at all — the inbox stayed open with no
                  actionability error to show for it. Keeping the icon out of
                  hit testing stays right on its own merits: the button is the
                  control, so the button is the target. `AutomationJobsDialog.test.ts`
                  pins both the icon rule and the widened exemption.
                */}
                <X aria-hidden="true" className="pointer-events-none h-5 w-5" />
              </button>
            </Dialog.Close>
          </header>

          <main className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
            <div aria-live="polite" className="sr-only">
              {dialogAnnouncement ? (
                <span key={dialogAnnouncement.id}>{dialogAnnouncement.text}</span>
              ) : loading
                ? 'Loading automation jobs.'
                : error
                  ? 'Automation jobs need attention.'
                  : `${activeCount} running, ${queuedCount} queued, and ${attentionCount} needing attention.`}
            </div>
            {healthPresentation ? (
              <section
                className={`rounded p-3 text-[12px] leading-5 ${health.isFatal ? 'border border-danger bg-danger-surface' : 'border border-warn-border bg-warn-surface'}`}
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
                className="focus-ring mt-3 inline-flex h-11 items-center gap-2 rounded border border-border bg-input px-3 text-[12px] text-primary transition-colors hover:bg-hover"
                disabled={healthRefreshPending}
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
            <section
              className={`${health.issues.length > 0 || refreshActionLabel ? 'mt-3 ' : ''}rounded border border-accent-muted bg-accent-surface p-3`}
              aria-label="Local automation privacy"
            >
              <div className="flex gap-2">
                <ShieldCheck
                  aria-hidden="true"
                  className="mt-0.5 h-4 w-4 shrink-0 text-accent-hover"
                />
                <p className="text-[11px] leading-4 text-secondary">
                  Jobs stay on this device and store reviewed recipe metadata,
                  progress, report summaries, and export metadata—not source or
                  output bytes, or provider credentials. Do not put secrets in
                  recipe names, notes, or variables.
                </p>
              </div>
            </section>

            {controlOutcomes.latest ? <AutomationJobControlOutcome
              latest
              outcome={controlOutcomes.latest}
              pending={controlOutcomes.pendingFor(controlOutcomes.latest.jobId) !== null}
              onCheckSavedState={controlOutcomes.checkSavedState}
            /> : null}

            {corruptCount > 0 ? (
              <section
                className="mt-3 rounded border border-danger bg-danger-surface p-3 text-[12px] leading-5 text-primary"
                role="alert"
              >
                <AlertTriangle
                  aria-hidden="true"
                  className="mr-1 inline h-4 w-4 align-text-bottom"
                />
                {corruptCount} unreadable{' '}
                {corruptCount === 1 ? 'job record was' : 'job records were'}{' '}
                skipped to keep the remaining history safe.
              </section>
            ) : null}

            {loading ? (
              <div className="flex min-h-44 flex-col items-center justify-center gap-3 text-secondary">
                <Loader2
                  aria-hidden="true"
                  className="h-5 w-5 animate-spin text-accent"
                />
                <p>Loading local automation jobs…</p>
              </div>
            ) : null}
            {!loading && !error && jobCount === 0 ? (
              <section className="flex min-h-44 flex-col items-center justify-center rounded border border-dashed border-border px-4 text-center">
                <Clock3 aria-hidden="true" className="h-6 w-6 text-muted" />
                <h2
                  className="mt-3 text-[13px] font-medium"
                  id="automation-jobs-empty-heading"
                  tabIndex={-1}
                >
                  {emptyPresentation.heading}
                </h2>
                <p className="mt-1 max-w-sm text-[12px] leading-5 text-secondary">
                  {emptyPresentation.body}
                </p>
                <button
                  className="focus-ring mt-3 inline-flex min-h-11 items-center rounded border border-border bg-input px-3 text-[12px] hover:bg-hover"
                  onClick={handleOpenProjects}
                  type="button"
                >
                  Open Projects
                </button>
              </section>
            ) : null}
            {!loading && !error && jobCount > 0 ? (
              <>
                <section
                  className="mt-4 grid gap-2 rounded border border-border bg-input p-3 text-[11px] text-secondary sm:grid-cols-3"
                  aria-label="Job summary"
                >
                  <p>
                    <span className="font-medium text-primary">
                      {activeCount}
                    </span>{' '}
                    running
                  </p>
                  <p>
                    <span className="font-medium text-primary">
                      {queuedCount}
                    </span>{' '}
                    queued
                  </p>
                  <p>
                    <span className="font-medium text-primary">
                      {attentionCount}
                    </span>{' '}
                    need attention
                  </p>
                </section>
                <section
                  className="mt-4 space-y-5"
                  aria-label="Automation jobs"
                >
                  {sections
                    .filter((section) => section.id !== 'history')
                    .map((section) =>
                      section.jobs.length > 0 ? (
                        <section
                          data-automation-jobs-section={section.id}
                          key={section.id}
                          aria-labelledby={`automation-jobs-${section.id}`}
                        >
                          <div className="mb-2 flex items-baseline justify-between">
                            <h2
                              className="text-[12px] font-medium"
                              id={`automation-jobs-${section.id}`}
                              tabIndex={-1}
                            >
                              {section.label}
                            </h2>
                            <span className="text-[11px] text-muted">
                              {section.jobs.length}
                            </span>
                          </div>
                          <div className="space-y-3">
                            {section.jobs.map((job, index) => (
                              <JobRow
                                cancelNotice={
                                  cancelNotice?.jobId === job.id
                                    ? cancelNotice.text
                                    : null
                                }
                                controlPending={controlOutcomes.pendingFor(job.id)}
                                controlOutcome={controlOutcomes.outcomeFor(job.id)}
                                onRunJobControl={controlOutcomes.runControl}
                                onCheckSavedState={controlOutcomes.checkSavedState}
                                clipboardBusy={clipboardBusy}
                                artifactPage={artifactPageForJob(job.id)}
                                isClipboardBusy={() => clipboardBusyRef.current}
                                job={job}
                                key={job.id}
                                copyPending={summaryCopyPending?.jobId === job.id ? summaryCopyPending.kind : null}
                                copyResult={summaryCopyResults.get(job.id) ?? null}
                                onCopyJobSummary={copyJobSummary}
                                onRetireCopyResult={retireCopyResult}
                                onArtifactPageChange={(page) => setArtifactPageForJob(job.id, page)}
                                onArtifactPagerFocus={(element, action) => {
                                  artifactPagerFocus.current = { action, element, jobId: job.id };
                                }}
                                onContinueInteractiveAgentRun={
                                  continueInteractiveAgentRun
                                }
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
                                queuePosition={
                                  section.id === 'queued'
                                    ? index + 1
                                    : undefined
                                }
                                runner={runner}
                                scopeProjects={scopeProjects}
                                scopeRevalidationStatus={
                                  scopeRevalidationStatus
                                }
                              />
                            ))}
                          </div>
                        </section>
                      ) : null,
                    )}
                </section>
                {planningReceipts ? (
                  <section
                    className="mt-3 rounded border border-border bg-input p-3 text-[11px] leading-4 text-secondary"
                    aria-labelledby="automation-jobs-planning-receipts"
                  >
                    <h2
                      className="text-[12px] font-medium text-primary"
                      id="automation-jobs-planning-receipts"
                    >
                      Planning Receipts
                    </h2>
                    <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
                      <p>
                        <span className="font-medium text-primary">
                          {planningReceipts.receiptCount}
                        </span>{' '}
                        retained reviewed{' '}
                        {planningReceipts.receiptCount === 1
                          ? 'planning receipt'
                          : 'planning receipts'}
                      </p>
                      <p>
                        <span className="font-medium text-primary">
                          {planningReceipts.observedRounds.toLocaleString()}/
                          {planningReceipts.configuredRoundCaps.toLocaleString()}
                        </span>{' '}
                        observed/configured planning rounds
                      </p>
                    </div>
                    <p className="mt-1">
                      Observed/configured planning activity only—not billing or
                      exact token usage. Configured output token caps are per
                      provider round; actual usage is unavailable. Reviewed
                      rollout replay remains local; it makes no per-target
                      provider calls.
                    </p>
                    <p className="mt-1 break-words text-muted">
                      Unverified Reported Planner:{' '}
                      {planningReceipts.providerGroups.join(' · ')}
                    </p>
                    <p className="mt-1 text-muted">
                      Planning receipts from reviewed plans:{' '}
                      {planningReceipts.receiptCount} retained planning{' '}
                      {planningReceipts.receiptCount === 1
                        ? 'pass is represented'
                        : 'passes are represented'}{' '}
                      by {planningReceiptExports.length} exportable{' '}
                      {planningReceiptExports.length === 1
                        ? 'receipt'
                        : 'receipts'}
                      . Planner metadata is unverified; actual usage is
                      unavailable.
                    </p>
                    <div className="mt-2 space-y-2">
                      {planningReceiptExports.map((entry, index) => {
                        const role =
                          entry.receipt.planner.plannerRole === 'fast'
                            ? 'Fast Plan'
                            : 'Detailed Plan';
                        const headingId = `planning-receipt-${index + 1}`;
                        const pending =
                          planningReceiptPendingSerialized === entry.serialized;
                        const label = `${entry.receipt.planner.providerLabel} · ${role} · Receipt ${index + 1} of ${planningReceiptExports.length}`;
                        return (
                          <section
                            aria-labelledby={headingId}
                            className="rounded border border-border bg-panel px-2 py-2"
                            key={entry.serialized}
                          >
                            <h3
                              className="text-[11px] font-medium text-primary"
                              id={headingId}
                            >
                              {label}
                            </h3>
                            <p className="mt-1 text-[11px] text-muted">
                              Planning receipt from reviewed{' '}
                              {entry.identities.length === 1 ? 'plan' : 'plans'}
                              .
                            </p>
                            <div className="mt-2 flex flex-wrap gap-2">
                              <button
                                aria-busy={pending}
                                aria-label={`Copy Planning Receipt ${index + 1} of ${planningReceiptExports.length}`}
                                className="focus-ring inline-flex min-h-11 items-center gap-1 rounded border border-border bg-input px-3 text-[11px] hover:bg-hover"
                                disabled={clipboardBusy}
                                onClick={() =>
                                  void copyPlanningReceipt(entry.serialized)
                                }
                                type="button"
                              >
                                {pending ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Copy className="h-3.5 w-3.5" />
                                )}
                                Copy Planning Receipt
                              </button>
                              <button
                                aria-label={`Download Planning Receipt ${index + 1} of ${planningReceiptExports.length}`}
                                className="focus-ring inline-flex min-h-11 items-center gap-1 rounded border border-border bg-input px-3 text-[11px] hover:bg-hover"
                                disabled={clipboardBusy}
                                onClick={() =>
                                  downloadPlanningReceipt(entry.serialized)
                                }
                                type="button"
                              >
                                <Download className="h-3.5 w-3.5" />
                                Download Planning Receipt
                              </button>
                            </div>
                          </section>
                        );
                      })}
                    </div>
                    {planningReceiptFeedback && planningReceiptExports.some(
                      (entry) => entry.serialized === planningReceiptFeedback.serialized,
                    ) ? (
                      <p
                        className="mt-2"
                        data-planning-receipt-feedback={
                          planningReceiptFeedback.id
                        }
                        key={planningReceiptFeedback.id}
                        role="status"
                      >
                        {planningReceiptFeedback.text}
                      </p>
                    ) : null}
                  </section>
                ) : (
                  <section
                    className="mt-3 rounded border border-border bg-input p-3 text-[11px] leading-4 text-secondary"
                    aria-labelledby="automation-jobs-planning-receipts"
                  >
                    <h2
                      className="text-[12px] font-medium text-primary"
                      id="automation-jobs-planning-receipts"
                    >
                      Planning Receipts
                    </h2>
                    <p className="mt-1">
                      <span className="font-medium text-primary">0</span>{' '}
                      retained planning receipts
                    </p>
                    <p className="mt-1">
                      {plannerProvenanceCount > 0
                        ? 'No observed local-companion planning receipt is available for this imported or legacy planner metadata.'
                        : 'No Job has eligible local-companion planner provenance.'}{' '}
                      Actual usage is unavailable; hidden reasoning and raw
                      provider output are not recorded.
                    </p>
                  </section>
                )}
                <section
                  className="mt-4 space-y-5"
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
                              className="text-[12px] font-medium"
                              id={`automation-jobs-${section.id}`}
                              tabIndex={-1}
                            >
                              {section.label}
                            </h2>
                            <span className="text-[11px] text-muted">
                              {section.jobs.length}
                            </span>
                          </div>
                          <AutomationJobsHistorySearch
                            disabled={exactTargetRequestToken !== null}
                            onQueryChange={(query) => {
                              retirePresentation();
                              controlOutcomes.retirePresentation();
                              setHistoryQuery(query);
                            }}
                            query={historyQuery}
                            total={section.jobs.length}
                            visible={visibleHistoryJobs.length}
                          />
                          <div className="space-y-3" id="automation-jobs-history-results">
                            {visibleHistoryJobs.length === 0 ? (
                              <p className="rounded border border-dashed border-border p-3 text-[12px] text-secondary">
                                {AUTOMATION_JOBS_HISTORY_SEARCH_COPY.noResults}
                              </p>
                            ) : null}
                            {visibleHistoryJobs.map((job) => (
                              <JobRow
                                cancelNotice={
                                  cancelNotice?.jobId === job.id
                                    ? cancelNotice.text
                                    : null
                                }
                                controlPending={controlOutcomes.pendingFor(job.id)}
                                controlOutcome={controlOutcomes.outcomeFor(job.id)}
                                onRunJobControl={controlOutcomes.runControl}
                                onCheckSavedState={controlOutcomes.checkSavedState}
                                clipboardBusy={clipboardBusy}
                                artifactPage={artifactPageForJob(job.id)}
                                isClipboardBusy={() => clipboardBusyRef.current}
                                job={job}
                                key={job.id}
                                copyPending={summaryCopyPending?.jobId === job.id ? summaryCopyPending.kind : null}
                                copyResult={summaryCopyResults.get(job.id) ?? null}
                                onCopyJobSummary={copyJobSummary}
                                onRetireCopyResult={retireCopyResult}
                                onArtifactPageChange={(page) => setArtifactPageForJob(job.id, page)}
                                onArtifactPagerFocus={(element, action) => {
                                  artifactPagerFocus.current = { action, element, jobId: job.id };
                                }}
                                onContinueInteractiveAgentRun={
                                  continueInteractiveAgentRun
                                }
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
                                scopeProjects={scopeProjects}
                                scopeRevalidationStatus={
                                  scopeRevalidationStatus
                                }
                              />
                            ))}
                          </div>
                        </section>
                      ) : null,
                    )}
                </section>
              </>
            ) : null}
            <footer className="mt-4 flex min-h-[56px] items-center justify-between gap-3 border-t border-border bg-panel-raised px-4 sm:px-5">
              <span className="text-[11px] text-secondary">{healthFooter}</span>
              <Dialog.Close asChild>
                <button
                  className="focus-ring inline-flex h-11 items-center justify-center rounded border border-border bg-input px-4 text-[12px] transition-colors hover:bg-hover"
                  type="button"
                >
                  Close
                </button>
              </Dialog.Close>
            </footer>
          </main>
          {open && startReview.notice ? <p className="shrink-0 border-t border-border p-3 text-[12px] text-secondary" role="status">
            {startReview.notice}
          </p> : null}
          {open && startReview.review ? JobStartEditor && !startReview.review.failed ? (
            <JobStartEditor key={startReview.review.owner.key} owner={startReview.review.owner} dispatch={controlOutcomes.runControl} />
          ) : (
            <div className="shrink-0 space-y-2 border-t border-border p-3 text-[12px] text-secondary"
              aria-label={JOB_START_REVIEW_COPY.heading} role="region" ref={startReview.review.owner.bindContent}>
              <p role="status">{startReview.review.failed ? JOB_START_REVIEW_COPY.loadFailed : JOB_START_REVIEW_COPY.loading}</p>
              <button className="focus-ring min-h-11 rounded border border-border bg-input px-3 text-primary hover:bg-hover"
                onClick={startReview.review.owner.close} type="button">{JOB_START_REVIEW_COPY.returnToJobs}</button>
            </div>
          ) : null}
          <AutomationJobTargetResults
            review={open ? targetResults.review : null}
            stale={targetResults.stale}
            feedback={targetResults.reviewFeedback}
            onClose={targetResults.closeReview}
            onRefresh={targetResults.refreshReview}
            onDownload={targetResults.downloadCaptured}
            onDownloadMatching={targetResults.downloadMatching}
            onRestoreFocus={() => targetResults.restoreReviewFocus(() => contentRef.current?.focus({ preventScroll: true }))}
          />
          {open && historyReview.review ? JobHistoryWorkspace && !historyReview.review.loading && !historyReview.review.failed ? (
            <JobHistoryWorkspace
              key={historyReview.review.owner.key}
              owner={historyReview.review.owner}
              liveUpdatedAt={jobs.find((job) => job.id === historyReview.review?.owner.jobId
                && job.plan.kind === 'project-batch-v1')?.updatedAt ?? null}
              onRestoreFocus={() => historyReview.review?.owner.restoreFocus(() => contentRef.current?.focus({ preventScroll: true }))}
            />
          ) : (
            <div className="shrink-0 space-y-2 border-t border-border p-3 text-[12px] text-secondary"
              key={historyReview.review.owner.key} ref={historyReview.review.owner.bindContent}>
              <p role="status">{historyReview.review.failed ? JOB_HISTORY_REVIEW_COPY.loadFailed : JOB_HISTORY_REVIEW_COPY.loading}</p>
              <button className="focus-ring min-h-11 rounded border border-border bg-input px-3 text-primary hover:bg-hover"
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
          <InteractiveRunCheckpointReview
            review={open ? checkpointReview.review : null}
            stale={checkpointReview.stale}
            onClose={checkpointReview.closeReview}
            onRefresh={checkpointReview.refresh}
            onOpenRecovery={() => void checkpointReview.openRecovery()}
            onBeginDelete={checkpointReview.beginDelete}
            onCancelDelete={checkpointReview.cancelDelete}
            onConfirmDelete={() => void checkpointReview.confirmDelete()}
            onRestoreFocus={() => checkpointReview.restoreFocus(() => contentRef.current?.focus({ preventScroll: true }))}
          />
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
  );
}
