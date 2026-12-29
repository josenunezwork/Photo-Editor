import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { ensureReadPermission } from '@/lib/platform/fsAccess';
import { createRunWakeLock, type RunWakeLock } from '@/lib/platform/runWakeLock';
import { createRunProgressReporter, type RunProgressCounts, type RunProgressReporter } from '@/lib/platform/runProgressNotice';
import { browserRunFinishEnvironment, createRunFinishNotifier, type RunFinishEnding, type RunFinishNotifier } from '@/lib/platform/runFinishNotice';
import { getPreset } from '@/engine/ops/presets';
import { createCurrentProjectReader } from '@/lib/library/currentProjectReader';
import { loadProjectStrict } from '@/lib/library/libraryDb';
import { publishLibraryChange, subscribeLibraryChanges } from '@/lib/library/libraryNotifications';
import type { LibraryProject } from '@/lib/library/types';
import type { ContextNoteV1 } from '@/lib/automation/project/context/contextTypes';
import type { ProjectContextEvent } from '@/lib/automation/project/context/projectContext';
import type { AutomationJobsDatabase } from '@/lib/automation/project/jobs/database';
import type { ProjectMethodContextShadow } from '@/lib/automation/project/jobs/projectMethodExecutor';
import {
  AutomationJobCoordinator,
  automationJobsDatabase,
  buildProjectBatchSubmission,
  assertAdaptiveEnvelopeFingerprint,
  validateProjectBatchSubmissionReview,
  type AutomationJobControlAction,
  type AutoResumeBlocker,
  type AutomationJobHeartbeatTimer,
  type AutomationJobMutationResult,
  type AutomationJobRecord,
  type AutomationJobSubmission,
  type AutomationJobSubmitResult,
} from '@/lib/automation/project/jobs/runner';
import { consumeAdaptiveBatchApproval } from '@/lib/automation/project/jobs/adaptiveCanary';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { projectSyncAuthorityProjection, useLibraryStore } from '@/state/libraryStore';
import { useEditorStore } from '@/state/editorStore';
import { AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE, automationExecutionGate, automationRunHostGate, type AutomationExecutionCapability } from '@/lib/automation/recipe/executionGate';
import { useCanvasActions, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { runAutomationProjectBatchWhileExclusive, withAutomationRuntimeSession, type AutomationRuntimeSession } from '@/lib/automation/recipe/runtime';
import {
  detachAiTreatmentCanaryPlan,
  runAiTreatmentCanaryInSession,
  type AiTreatmentCanaryResult,
  type RunAiTreatmentCanaryRequest,
} from '@/lib/automation/project/aiTreatmentCanary';
import type { AutomationRecipe } from '@/lib/automation/recipe/recipeTypes';
import type { LookPresetSnapshotV1 } from '@/lib/automation/project/lookPresetSnapshots';
import { createDetachedProjectMissionScopeV1, type ProjectMissionScopeV1 } from '@/lib/automation/project/projectMissionScope';
import { validateProjectMissionScopeV1 } from '@/lib/automation/project/validateProjectMissionScope';
import {
  captureSourceFileContentWitness,
  isSourceFileContentWitness,
  sourceFileContentWitnessesEqual,
  type SourceFileWitness,
} from '@/lib/automation/core/sourceFileWitness';

import { detachProjectAutomationSubmission, type ProjectAutomationJobReceipt, type ProjectAutomationSubmission } from '@/ui/automation/applyRecordedSteps/projectAutomationModel';
import { openProjectHub } from '@/lib/shell/projectHub';
import { requestProjectMethodReview } from '@/ui/projects/projectMethodsRequest';
import { noteRunsWorking, runStoppedByQuit } from '@/ui/projects/away/quitMarker';
import { createSteadyTimer } from '@/ui/projects/away/steadyTimer';
import { GENERAL_IMAGE_AWAY_TITLE_PREFIX } from '@/lib/shell/awayTitlePrefix';
import { useAutomationRuntime } from '@/automationRuntime/useAutomationRuntime';
import { createProjectLookRolloutGateV1, publishProjectLookRolloutPumpV1 } from '@/automationRuntime/agentProjectLookRolloutController';
import {
  AutomationJobCoordinatorContext,
  publishAutomationJobCoordinator,
  setActiveAutomationJobInTab,
} from '@/automationRuntime/automationJobCoordinatorStore';
import { APP_NAME } from '@/lib/brand';
import { subscribeLegacyAutomationJobNotifications } from './automationJobNotifications';

// Re-exported so every existing consumer keeps importing the hook from the
// provider module. The hook's implementation lives in the entry-safe store so
// that module can be reached without pulling this file's automation graph.
export { useAutomationJobCoordinator } from '@/automationRuntime/automationJobCoordinatorStore';

export interface AutomationJobCoordinatorContextValue {
  submitProjectBatch: (submission: ProjectAutomationSubmission, options?: ProjectAutomationSubmitOptions) => Promise<ProjectAutomationJobReceipt>;
  /**
   * Executes one reviewed project source in a disposable editor tab. The
   * returned captures are in-memory preview evidence, never a Library write.
   */
  runAiTreatmentCanary: (request: ProjectAiTreatmentCanaryRequest) => Promise<AiTreatmentCanaryResult>;
  requestJobControl: (jobId: string, action: AutomationJobControlAction) => Promise<AutomationJobMutationResult>;
  setJobPinned: (jobId: string, pinned: boolean) => Promise<AutomationJobMutationResult>;
  setJobNotBefore: (jobId: string, notBeforeAt: number | null) => Promise<AutomationJobMutationResult>;
  markJobReviewed: (jobId: string) => Promise<AutomationJobMutationResult>;
  /** Queues a frozen saved-method run. Results stay detached until the person keeps them. */
  submitProjectMethod: (submission: AutomationJobSubmission) => Promise<AutomationJobSubmitResult>;
  runner: AutomationJobRunnerState;
}

export interface AutomationJobRunnerState {
  capability: AutomationExecutionCapability;
  latestPumpFailure: string | null;
}

/**
 * The runner state after a pump pass or poll. It returns `current` itself when
 * nothing a consumer can see changed, so a routine pass does not republish the
 * coordinator value and re-render every consumer.
 */
export function nextAutomationJobRunnerState(
  current: AutomationJobRunnerState,
  capability: AutomationExecutionCapability,
  latestPumpFailure: string | null = current.latestPumpFailure,
): AutomationJobRunnerState {
  const previous = current.capability;
  const sameCapability = previous.available
    ? capability.available && previous.mode === capability.mode
    : !capability.available && previous.reason === capability.reason;
  if (sameCapability && current.latestPumpFailure === latestPumpFailure) return current;
  return { capability, latestPumpFailure };
}

/** What the job runner can do here: it needs both locks, so a refusal of either one is the runner's. */
function runnerCapability(): AutomationExecutionCapability {
  const host = automationRunHostGate.getCapability();
  return host.available ? automationExecutionGate.getCapability() : host;
}

export function automationJobRunnerMessage(runner: AutomationJobRunnerState): string | null {
  if (runner.capability.available) return runner.latestPumpFailure;
  if (runner.capability.reason === 'web-locks-rejected') return 'Runner unavailable: this browser rejected the Web Locks request. Keep Activity open and reload in a secure browser context before resuming queued work.';
  if (runner.capability.reason === 'insecure-context') return `Runner unavailable: open ${APP_NAME} over HTTPS so this browser can coordinate the local runner.`;
  return `Runner unavailable: this browser does not provide Web Locks. Open ${APP_NAME} in a secure, supported browser before resuming queued work.`;
}

/** Permission prompts are allowed only from an explicit, synchronous UI action. */
export interface ProjectAutomationSubmitOptions {
  requestHandlePermission?: boolean;
}

export interface ProjectAiTreatmentCanaryRequest {
  documentRefId: string;
  /** Exact portable-look definitions bound to the reviewed AI artifact. */
  lookPresetSnapshots: readonly LookPresetSnapshotV1[];
  projectId: string;
  projectUpdatedAt: number;
  recipe: AutomationRecipe;
  /** Optional local-only Mission provenance; never a provider payload. */
  projectMissionScope?: ProjectMissionScopeV1;
}

export interface ProjectAiTreatmentCanaryDeps {
  assertExecutionAvailable: () => void;
  loadProject: (projectId: string) => Promise<LibraryProject | null>;
  materialization: { ensureReadPermission: (handle: FileSystemFileHandle) => Promise<boolean> };
  preflight: (project: Pick<LibraryProject, 'documents'>, documentRefIds: readonly string[]) => Promise<Readonly<Record<string, SourceFileWitness>>>;
  runCanaryInSession: (request: RunAiTreatmentCanaryRequest, session: AutomationRuntimeSession) => Promise<AiTreatmentCanaryResult>;
  withSession: (work: (session: AutomationRuntimeSession) => Promise<AiTreatmentCanaryResult>) => Promise<AiTreatmentCanaryResult>;
  runtime: ReturnType<typeof useAutomationRuntime>;
  reviewedProjects: readonly LibraryProject[];
}

/** Dependency seam for the click-to-durable project batch handoff. */
export interface SubmitReviewedProjectBatchDeps {
  assertExecutionAvailable: () => void;
  loadProject: (projectId: string) => Promise<LibraryProject | null>;
  preflight: (
    project: Pick<LibraryProject, 'documents'>,
    documentRefIds: readonly string[],
    options: ProjectAutomationSubmitOptions,
    expectedCanarySource: ProjectAutomationSubmission['canarySource'],
  ) => Promise<Readonly<Record<string, SourceFileWitness>>>;
  reviewedProjects: readonly LibraryProject[];
  resolveLookPreset: (presetId: string) => ReturnType<typeof resolveCurrentLookPreset>;
  submit: (submission: AutomationJobSubmission) => Promise<AutomationJobSubmitResult>;
}

/** A detached, canonical authority surface. Dependencies get copies only. */
function sealedSubmissionAuthority(submission: ProjectAutomationSubmission): string {
  return JSON.stringify({
    dedupeKey: submission.dedupeKey,
    projectId: submission.projectId,
    projectUpdatedAt: submission.projectUpdatedAt,
    documentRefIds: submission.documentRefIds,
    canarySource: submission.canarySource,
    recipe: submission.recipe,
    planFingerprint: submission.planFingerprint,
    adaptiveEnvelope: submission.adaptiveEnvelope === undefined ? undefined : {
      envelope: submission.adaptiveEnvelope.envelope,
      fingerprint: submission.adaptiveEnvelope.fingerprint,
      reviewedAt: submission.adaptiveEnvelope.reviewedAt,
    },
  });
}

/**
 * Validates the reviewed request before foreground source permission, then
 * builds the only durable submission after every selected handle has a v2
 * content witness. Kept outside React so its order is testable.
 */
export async function submitReviewedProjectBatch(
  submission: ProjectAutomationSubmission,
  options: ProjectAutomationSubmitOptions,
  deps: SubmitReviewedProjectBatchDeps,
): Promise<ProjectAutomationJobReceipt> {
  // Consume the local review capability before any clone or await. A durable
  // row contains metadata only and can never recreate this WeakSet entry.
  if (submission.adaptiveEnvelope && !consumeAdaptiveBatchApproval(submission)) {
    throw new Error('Review the Adaptive Goal Envelope again before queueing it.');
  }
  const reviewedSubmission = detachProjectAutomationSubmission(submission);
  const authority = sealedSubmissionAuthority(reviewedSubmission);
  const assertSealedAuthority = () => {
    if (sealedSubmissionAuthority(reviewedSubmission) !== authority) {
      throw new Error('The reviewed Adaptive Batch Treatment changed while it was being queued. Review it again.');
    }
  };
  // Recompute the WebCrypto binding before any permission/read await. The
  // detached object below is then the only input carried across awaits.
  if (reviewedSubmission.adaptiveEnvelope) {
    await assertAdaptiveEnvelopeFingerprint({
      goalEnvelopeSnapshot: reviewedSubmission.adaptiveEnvelope.envelope,
      envelopeFingerprint: reviewedSubmission.adaptiveEnvelope.fingerprint,
    });
  }
  assertSealedAuthority();
  deps.assertExecutionAvailable();
  const reviewedProject = deps.reviewedProjects.find((project) => project.id === reviewedSubmission.projectId) ?? null;
  if (!reviewedProject) throw new Error('The selected project is not available in this workspace. Reopen it before running automation.');
  const reviewedMissionScope = reviewedSubmission.projectMissionScope === undefined
    ? undefined
    : validateProjectMissionScopeV1(reviewedSubmission.projectMissionScope, reviewedProject.documents);
  const reviewedRequest = {
    dedupeKey: reviewedSubmission.dedupeKey,
    projectId: reviewedSubmission.projectId,
    projectUpdatedAt: reviewedSubmission.projectUpdatedAt,
    documentRefIds: [...reviewedSubmission.documentRefIds],
    recipe: JSON.parse(JSON.stringify(reviewedSubmission.recipe)) as ProjectAutomationSubmission['recipe'],
    variables: reviewedSubmission.variables,
    ...(reviewedSubmission.reviewedLookPresetSnapshots !== undefined ? { reviewedLookPresetSnapshots: reviewedSubmission.reviewedLookPresetSnapshots } : {}),
    ...(reviewedSubmission.plannerProvenance ? { plannerProvenance: reviewedSubmission.plannerProvenance } : {}),
    ...(reviewedMissionScope === undefined ? {} : { projectMissionScope: reviewedMissionScope }),
    ...(reviewedSubmission.canarySource ? { approvedCanaryDocumentRefId: reviewedSubmission.canarySource.documentRefId } : {}),
    ...(reviewedSubmission.adaptiveEnvelope ? {
      goalEnvelopeSnapshot: JSON.parse(JSON.stringify(reviewedSubmission.adaptiveEnvelope.envelope)),
      envelopeFingerprint: reviewedSubmission.adaptiveEnvelope.fingerprint,
      envelopeReviewedAt: reviewedSubmission.adaptiveEnvelope.reviewedAt,
    } : {}),
    resolveLookPreset: deps.resolveLookPreset,
  };
  // This path deliberately excludes source witnesses: it must pass for a
  // reviewed handle before its explicit click-owned permission preflight.
  const reviewedPlan = validateProjectBatchSubmissionReview(reviewedRequest, reviewedProject);
  const handleWitnesses = await deps.preflight(
    reviewedProject,
    [...reviewedSubmission.documentRefIds],
    options,
    reviewedSubmission.canarySource,
  );
  assertSealedAuthority();
  const currentProject = await deps.loadProject(reviewedSubmission.projectId);
  if (!currentProject) throw new Error('The selected project was deleted before automation could be queued.');
  assertSealedAuthority();
  if (reviewedSubmission.adaptiveEnvelope) {
    // Detect a mutated or substituted envelope after any foreground prompt.
    await assertAdaptiveEnvelopeFingerprint({
      goalEnvelopeSnapshot: reviewedSubmission.adaptiveEnvelope.envelope,
      envelopeFingerprint: reviewedSubmission.adaptiveEnvelope.fingerprint,
    });
  }
  assertSealedAuthority();
  const durableSubmission = buildProjectBatchSubmission({
    ...reviewedRequest,
    handleWitnesses,
    approvedCanaryDocumentRefId: reviewedSubmission.canarySource?.documentRefId,
  }, currentProject, reviewedPlan);
  const result = await deps.submit(durableSubmission);
  assertSealedAuthority();
  if (result.status === 'conflict') {
    throw new Error('This automation request conflicts with an existing run. Review the project and try again.');
  }
  return {
    jobId: result.job.id,
    dedupeKey: reviewedSubmission.dedupeKey,
    status: result.status === 'created' ? 'created' : 'deduped',
    durableStatus: result.job.status,
  };
}

function reviewedCanaryDocument(project: LibraryProject, request: ProjectAiTreatmentCanaryRequest) {
  if (project.updatedAt !== request.projectUpdatedAt) {
    throw new Error('This project changed after the AI treatment was reviewed. Review it again before running a canary.');
  }
  const document = project.documents.find((candidate) => candidate.id === request.documentRefId);
  if (!document) {
    throw new Error('The reviewed project document is no longer available. Review the project before running a canary.');
  }
  if (request.projectMissionScope) {
    const scope = validateProjectMissionScopeV1(request.projectMissionScope, project.documents);
    if (scope.representativeDocumentRefId !== request.documentRefId) {
      throw new Error('Project Mission scope representative no longer matches the reviewed canary document.');
    }
  }
  return document;
}

function detachedReviewedCanaryRequest(request: ProjectAiTreatmentCanaryRequest): ProjectAiTreatmentCanaryRequest {
  const detached = detachAiTreatmentCanaryPlan(request.recipe, request.lookPresetSnapshots);
  return {
    ...request,
    ...detached,
    ...(request.projectMissionScope === undefined ? {} : { projectMissionScope: createDetachedProjectMissionScopeV1(request.projectMissionScope) }),
  };
}

/**
 * Foreground-only canary boundary. Permission is preflighted from the caller's
 * click before IndexedDB work; every later handle read is query-only. Repeating
 * the strict project check inside the execution lock closes the race between
 * the native permission prompt and transient document mutation.
 */
export async function runReviewedProjectAiTreatmentCanary(
  request: ProjectAiTreatmentCanaryRequest,
  deps: ProjectAiTreatmentCanaryDeps,
): Promise<AiTreatmentCanaryResult> {
  const reviewedRequest = detachedReviewedCanaryRequest(request);
  deps.assertExecutionAvailable();
  const reviewedProject = deps.reviewedProjects.find((project) => project.id === reviewedRequest.projectId);
  if (!reviewedProject) {
    throw new Error('The selected project is not available in this workspace. Reopen it before running an AI treatment canary.');
  }
  reviewedCanaryDocument(reviewedProject, reviewedRequest);

  // This is deliberately before strict-load: it is the only stage allowed to
  // invoke a native File System Access permission dialog.
  const preflightWitnesses = await deps.preflight(reviewedProject, [reviewedRequest.documentRefId]);

  const strictProject = await deps.loadProject(reviewedRequest.projectId);
  if (!strictProject) throw new Error('The selected project was deleted before the AI treatment canary could run.');
  reviewedCanaryDocument(strictProject, reviewedRequest);

  return deps.withSession(async (session) => {
    const lockedProject = await deps.loadProject(reviewedRequest.projectId);
    if (!lockedProject) throw new Error('The selected project was deleted before the AI treatment canary could run.');
    const document = reviewedCanaryDocument(lockedProject, reviewedRequest);
    return deps.runCanaryInSession({
      document,
      materialization: {
        ...deps.materialization,
        handleWitnesses: preflightWitnesses,
        requireHandleWitness: document.source.kind === 'handle',
      },
      recipe: reviewedRequest.recipe,
      lookPresetSnapshots: reviewedRequest.lookPresetSnapshots,
      runtime: deps.runtime,
    }, session);
  });
}

/** Background Jobs must remain unclaimed when cross-tab edit coordination is unavailable. */
export function runtimeWhenExecutionAvailable<T>(capability: AutomationExecutionCapability, runtime: T): T | null {
  return capability.available ? runtime : null;
}

/**
 * Resume makes a saved job eligible for execution, unlike pause, cancel, and
 * acknowledgement controls. The durable resume transition is therefore made
 * only from within an acquired execution lock. Checking for a Web Locks-shaped
 * API alone is not enough: an initial request can still be rejected before its
 * callback begins.
 */
export async function persistJobControlWithResumeLock<T>(
  action: AutomationJobControlAction,
  persist: () => Promise<T>,
  executionGate: Pick<typeof automationExecutionGate, 'runExclusive'>,
): Promise<T> {
  if (action !== 'resume') return persist();
  return executionGate.runExclusive(persist);
}

const FALLBACK_POLL_MS = 8_000;
const FOREGROUND_CLAIM_GRACE_MS = 250;
const JOB_CHANGE_REFRESH_MS = 100;

/** `-1` is a run in this tab whose progress is unknown; `null` is no run in this tab. */
export function runningHereProgress(jobs: readonly AutomationJobRecord[], ownerId: string): number | null {
  const job = jobs.find((candidate) => candidate.status === 'running' && candidate.lease.ownerId === ownerId);
  if (!job || job.status !== 'running') return null;
  const summary = job.batchSummary;
  if (summary && summary.total > 0) return Math.max(0, Math.min(100, Math.floor((summary.completed / summary.total) * 100)));
  if (job.steps.length === 0) return -1;
  const settled = job.steps.filter((step) => step.status === 'succeeded' || step.status === 'skipped').length;
  return Math.floor((settled / job.steps.length) * 100);
}

/** The counts the desktop Dock badge and menu-bar item show for the run working in this tab; `null` when none or unknown. */
export function runningHereCounts(jobs: readonly AutomationJobRecord[], ownerId: string): RunProgressCounts | null {
  const job = jobs.find((candidate) => candidate.status === 'running' && candidate.lease.ownerId === ownerId);
  if (!job || job.status !== 'running') return null;
  const summary = job.batchSummary;
  if (summary && summary.total > 0) return { done: summary.completed, total: summary.total, held: summary.needsCheck ?? 0 };
  if (job.steps.length === 0) return null;
  return { done: job.steps.filter((step) => step.status === 'succeeded' || step.status === 'skipped').length, total: job.steps.length, held: 0 };
}

/** One string for the counts, so a store selector re-renders only when a count changes. */
export function runningHereCountsKey(jobs: readonly AutomationJobRecord[], ownerId: string): string | null {
  const counts = runningHereCounts(jobs, ownerId);
  return counts === null ? null : `${counts.done}/${counts.total}/${counts.held}`;
}

/** The id of the run working in this tab, or `null`. */
export function runningHereJobId(jobs: readonly AutomationJobRecord[], ownerId: string): string | null {
  return jobs.find((candidate) => candidate.status === 'running' && candidate.lease.ownerId === ownerId)?.id ?? null;
}

/** How a run that left `running` ended, for the away notice; `null` while it is still queued or running. */
export function runFinishEnding(job: AutomationJobRecord | undefined): RunFinishEnding | null {
  if (!job) return null;
  const counts = { ready: job.batchSummary?.processed ?? 0, needsCheck: job.batchSummary?.needsCheck ?? 0 };
  switch (job.status) {
    case 'succeeded': return { kind: 'finished', ...counts };
    case 'failed':
    case 'cancelled': return { kind: 'stopped', ...counts };
    case 'paused':
    case 'interrupted': return { kind: 'paused', reason: job.methodHold?.kind === 'storage-full' ? 'storage-full' : 'needs-you', ...counts };
    case 'queued':
    case 'running': return null;
  }
}

/** The name of the project a run worked on, from the library as it is now; `null` for a run with no project. */
export function runFinishProjectName(
  job: AutomationJobRecord,
  projects: readonly Pick<LibraryProject, 'id' | 'name'>[] = useLibraryStore.getState().projects,
): string | null {
  const target = job.plan?.target;
  if (target?.kind !== 'project') return null;
  return projects.find((project) => project.id === target.projectId)?.name ?? null;
}

/**
 * The default click route for a finish notice: the project's page in the hub, then its Review for that job.
 * `openProjectHub` keeps its own export-departure guard. A project deleted since the run ended gets nothing here.
 */
export function openRunFinishProject(projectId: string, jobId: string): void {
  if (!useLibraryStore.getState().projects.some((project) => project.id === projectId)) return;
  // The Review request waits for the hub to move, so declining the export-departure prompt leaves nothing queued.
  openProjectHub({ section: 'projects', projectId, onApplied: () => requestProjectMethodReview(projectId, jobId) });
}

export interface RunFinishWatch {
  /** The run working in this tab now (`null`: none). Sends one notice when a run goes to none. */
  update(runningJobId: string | null): void;
}

/**
 * Watches the run in this tab and, when it ends, reads that job's end state and hands it to the notifier
 * (which sends only while the tab is hidden and permission is granted). A run handing straight to the next
 * job is not an ending. Teardown sends nothing: the provider disposes the notifier instead.
 */
export function createRunFinishWatch(
  readJob: (jobId: string) => AutomationJobRecord | undefined,
  notifier: Pick<RunFinishNotifier, 'notify' | 'clear'>,
  /** The run's project name, read when the run ends (never stored on the job); `null` when unknown. */
  projectName?: (job: AutomationJobRecord) => string | null | undefined,
  /** Where a click on the notice goes: the run's project and job. Passed only for a run whose project still exists. */
  open?: (projectId: string, jobId: string) => void,
): RunFinishWatch {
  let previous = null as string | null;
  return {
    update(current) {
      const ended = previous;
      previous = current;
      if (current !== null) {
        if (ended === null) notifier.clear();
        return;
      }
      if (ended === null) return;
      const job = readJob(ended);
      const ending = runFinishEnding(job);
      if (!ending) return;
      const name = job && projectName ? projectName(job) : null;
      const target = job?.plan?.target;
      const projectId = target?.kind === 'project' ? target.projectId : null;
      if (name && open && projectId !== null) notifier.notify(ended, ending, name, () => open(projectId, ended));
      else if (name) notifier.notify(ended, ending, name);
      else notifier.notify(ended, ending);
    },
  };
}

const RUN_TITLE_PREFIX = /^\d{1,3}% · /u;
/** The arrival notice's leading marker; the progress prefix sits after it, never before it. */
const READY_TITLE_PREFIX = GENERAL_IMAGE_AWAY_TITLE_PREFIX;

/** Sets, replaces or (`null`) removes the progress prefix, keeping any leading ready marker in front. */
export function runProgressTitle(title: string, percent: number | null): string {
  const ready = title.startsWith(READY_TITLE_PREFIX) ? READY_TITLE_PREFIX : '';
  const base = title.slice(ready.length).replace(RUN_TITLE_PREFIX, '');
  return percent === null ? `${ready}${base}` : `${ready}${percent}% · ${base}`;
}

export interface RunPresenceEnvironment {
  readonly wakeLock: RunWakeLock;
  readonly window: Pick<Window, 'addEventListener' | 'removeEventListener'>;
  readonly document: { title: string };
  /** Calls back when something else rewrites the title; returns the disconnect. */
  readonly observeTitle?: (onChange: () => void) => () => void;
}

/**
 * Window events from the desktop app (the same strings as in desktop/src/main.ts). Answered: the person chose Quit
 * Anyway on the desktop sheet about work in progress, so the run no longer refuses the unload and only unsaved edits
 * still ask. Withdrawn: that quit was cancelled, and the run refuses again.
 */
export const DESKTOP_QUIT_ANSWERED_EVENT = 'gimpshop-desktop-quit-answered';
export const DESKTOP_QUIT_WITHDRAWN_EVENT = 'gimpshop-desktop-quit-withdrawn';

export interface RunPresence {
  /** `null`: nothing runs in this tab. A number: a run is working here (`-1` when its progress is unknown). */
  update(progress: number | null): void;
  dispose(): void;
}

/**
 * What a run working in this tab asks of the browser while the person may be
 * away: the screen stays awake, closing the tab asks first, and the tab title
 * leads with progress. All three exist exactly while a run works here; queued
 * or paused jobs hold none of them. The title is re-applied around whatever the
 * editor sets it to, and on stop only the progress prefix is removed, so a title
 * the editor changed meanwhile is kept.
 */
export function createRunPresence(environment: RunPresenceEnvironment): RunPresence {
  let progress = null as number | null;
  let stopObserving = null as (() => void) | null;
  let quitAnswered = false;
  const onQuitAnswered = (): void => { quitAnswered = true; };
  const onQuitWithdrawn = (): void => { quitAnswered = false; };
  environment.window.addEventListener(DESKTOP_QUIT_ANSWERED_EVENT, onQuitAnswered);
  environment.window.addEventListener(DESKTOP_QUIT_WITHDRAWN_EVENT, onQuitWithdrawn);
  const onBeforeUnload = (event: BeforeUnloadEvent): void => {
    if (quitAnswered) return;
    event.preventDefault();
    // Chromium before 119 and Safari still need returnValue to show the prompt.
    event.returnValue = '';
  };
  const applyTitle = (): void => {
    const next = runProgressTitle(environment.document.title, progress === null || progress < 0 ? null : progress);
    if (next !== environment.document.title) environment.document.title = next;
  };
  const stop = (): void => {
    environment.wakeLock.release();
    environment.window.removeEventListener('beforeunload', onBeforeUnload);
    setActiveAutomationJobInTab(false);
    stopObserving?.();
    stopObserving = null;
    progress = null;
    applyTitle();
  };
  return {
    update(next) {
      if (next === null) {
        if (progress !== null) stop();
        return;
      }
      if (progress === null) {
        environment.wakeLock.acquire();
        environment.window.addEventListener('beforeunload', onBeforeUnload);
        setActiveAutomationJobInTab(true);
        stopObserving = environment.observeTitle?.(() => {
          if (progress !== null) applyTitle();
        }) ?? null;
      }
      progress = next;
      applyTitle();
    },
    dispose() {
      environment.window.removeEventListener(DESKTOP_QUIT_ANSWERED_EVENT, onQuitAnswered);
      environment.window.removeEventListener(DESKTOP_QUIT_WITHDRAWN_EVENT, onQuitWithdrawn);
      if (progress !== null) stop();
    },
  };
}

function observeDocumentTitle(onChange: () => void): () => void {
  if (typeof MutationObserver !== 'function' || !document.head) return () => undefined;
  const observer = new MutationObserver(onChange);
  observer.observe(document.head, { childList: true, subtree: true, characterData: true });
  return () => observer.disconnect();
}

function resolveCurrentLookPreset(presetId: string) {
  return getPreset(presetId) ?? useEditorStore.getState().customPresets.find((preset) => preset.id === presetId);
}

function coordinatorOwnerId(): string {
  const random = globalThis.crypto?.randomUUID?.().replace(/-/g, '');
  return `foreground-${random ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`}`;
}

/**
 * Preflight only the source metadata selected in the reviewed plan. This runs
 * from the explicit Queue Automation click so a handle permission prompt has a
 * user gesture; no handle is returned or persisted by this helper.
 */
export async function preflightProjectBatchSources(
  project: Pick<LibraryProject, 'documents'>,
  documentRefIds: readonly string[],
  readPermission: (handle: FileSystemFileHandle) => Promise<boolean> = ensureReadPermission,
  options: ProjectAutomationSubmitOptions = {},
  expectedCanarySource?: { documentRefId: string; witness?: SourceFileWitness },
): Promise<Readonly<Record<string, SourceFileWitness>>> {
  const selected = new Set(documentRefIds);
  if (expectedCanarySource) {
    const canaryDocument = project.documents.find((document) => document.id === expectedCanarySource.documentRefId);
    if (!selected.has(expectedCanarySource.documentRefId) || !canaryDocument) {
      throw new Error('The approved canary is not one of the selected project targets. Generate a fresh disposable canary before queueing this treatment.');
    }
    if (canaryDocument.source.kind === 'handle' && !isSourceFileContentWitness(expectedCanarySource.witness)) {
      throw new Error('The approved original is missing its source witness. Generate a fresh disposable canary before queueing this treatment.');
    }
    if (canaryDocument.source.kind !== 'handle' && expectedCanarySource.witness) {
      throw new Error('The approved canary source no longer matches this project. Generate a fresh disposable canary before queueing this treatment.');
    }
  }
  let available = false;
  const handleWitnesses: Record<string, SourceFileWitness> = {};
  for (const document of project.documents) {
    if (!selected.has(document.id)) continue;
    if (document.source.kind === 'snapshot') {
      available = true;
      continue;
    }
    if (document.source.kind !== 'handle') continue;
    try {
      // Prompt sequentially: browsers may reject a burst of native permission
      // dialogs even when the originating click is still active.
      let granted: boolean;
      if (options.requestHandlePermission === false) {
        const query = document.source.handle.queryPermission;
        granted = typeof query === 'function'
          && (await query.call(document.source.handle, { mode: 'read' })) === 'granted';
      } else {
        granted = await readPermission(document.source.handle);
      }
      if (granted) {
        const file = await document.source.handle.getFile();
        const capturedWitness = await captureSourceFileContentWitness(file);
        if (expectedCanarySource?.documentRefId === document.id && expectedCanarySource.witness
          && (!isSourceFileContentWitness(expectedCanarySource.witness)
            || !sourceFileContentWitnessesEqual(capturedWitness, expectedCanarySource.witness))) {
          throw new Error('The canary source changed before approval. Generate a fresh disposable canary before queueing this treatment.');
        }
        handleWitnesses[document.id] = capturedWitness;
        available = true;
      }
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('The canary source changed')) throw error;
      // A revoked handle is simply unavailable; the later batch report records
      // any individual skip that remains after this preflight.
    }
  }
  if (expectedCanarySource?.witness && !handleWitnesses[expectedCanarySource.documentRefId]) {
    throw new Error('The approved canary source is unavailable. Generate a fresh disposable canary before queueing this treatment.');
  }
  if (!available) {
    throw new Error('None of the selected project documents are available. Re-grant an original file or add a saved snapshot before running automation.');
  }
  return handleWitnesses;
}

/**
 * Durable/background execution has no user activation. It may inspect a
 * handle's existing grant, but must never turn a queued job into a native
 * permission prompt. Missing query support is treated as unavailable rather
 * than optimistically attempting `getFile()`.
 */
export async function queryOnlyReadPermission(handle: FileSystemFileHandle): Promise<boolean> {
  const query = handle.queryPermission;
  if (typeof query !== 'function') return false;
  try {
    return (await query.call(handle, { mode: 'read' })) === 'granted';
  } catch {
    return false;
  }
}

/**
 * What keeps a Look run orphaned by a closed tab from continuing here without a
 * person, or `null`: the project must be the one the run was made for, every remaining
 * photo must still exist, and each on-disk photo must be readable now. Only
 * `queryPermission` is asked; a prompt needs the person's click, and a run
 * that cannot read its photos would mark them all skipped.
 */
export async function findProjectMethodAutoResumeBlocker(
  job: AutomationJobRecord,
  loadProject: (projectId: string) => Promise<LibraryProject | null>,
  readable: (handle: FileSystemFileHandle) => Promise<boolean> = queryOnlyReadPermission,
): Promise<AutoResumeBlocker | null> {
  const { plan, batchSummary } = job;
  const scope = plan.projectMethod;
  if (plan.kind !== 'project-method-v1' || plan.target.kind !== 'project' || !scope || !batchSummary) return 'uncertain-ledger';
  const { nextOrdinal } = batchSummary;
  if (!Number.isInteger(nextOrdinal) || nextOrdinal < 0 || nextOrdinal > scope.targets.length) return 'uncertain-ledger';
  let project: LibraryProject | null;
  try {
    project = await loadProject(plan.target.projectId);
  } catch {
    return 'library-unreadable';
  }
  if (!project || project.createdAt !== scope.projectCreatedAt) return 'project-gone';
  for (const target of scope.targets.slice(nextOrdinal)) {
    const ref = project.documents.find((document) => document.id === target.documentRefId);
    if (!ref || ref.source.kind === 'placeholder') return 'photo-gone';
    if (ref.source.kind === 'handle' && !await readable(ref.source.handle)) return 'photos-need-access';
  }
  return null;
}

type CaptureLibrarySnapshot = NonNullable<Parameters<typeof createProjectLookRolloutGateV1>[0]['captureLibrarySnapshot']>;

/**
 * A target port retains this wrapper, not a Canvas callback. The wrapper reads
 * the current callback when it is invoked, so a command-only Canvas rerender
 * cannot make an in-flight rollout write through a stale receiver.
 */
export function liveCaptureLibrarySnapshot(
  readActions: () => CanvasActions | null,
): CaptureLibrarySnapshot | null {
  const source = readActions();
  if (!source || typeof Reflect.get(source, 'captureLibrarySnapshot', source) !== 'function') return null;
  return ((...args: Parameters<CaptureLibrarySnapshot>) => {
    const currentSource = readActions();
    const current = currentSource
      ? Reflect.get(currentSource, 'captureLibrarySnapshot', currentSource)
      : undefined;
    if (typeof current !== 'function') {
      throw new TypeError('Library snapshot capture is unavailable.');
    }
    return Reflect.apply(current, currentSource, args);
  }) as CaptureLibrarySnapshot;
}

/**
 * The only React-owned integration point for durable automation jobs. The DB
 * fence remains the cross-tab authority; this provider merely supplies a
 * foreground runtime and refreshes the visual cache from IDs-only signals.
 */
export interface ProjectMethodContextShadowDeps {
  readonly loadProject: (projectId: string) => Promise<LibraryProject | null>;
  readonly database: Pick<AutomationJobsDatabase, 'list' | 'listItems' | 'readMethodCandidate'>;
  /** Defaults to `readProjectContextEvents` (lazy). */
  readonly readEvents?: (project: LibraryProject, lookId: string,
    deps: { readonly database: ProjectMethodContextShadowDeps['database'] }) => Promise<ProjectContextEvent[]>;
  /** Defaults to `recordContextNote` in localStorage (lazy). */
  readonly recordNote?: (projectId: string, note: ContextNoteV1, now: number) => boolean;
  readonly now?: () => number;
}

/**
 * The project run's shadow context port: once per run, the project's decisions for the run's own Look (the job's
 * `plan.recipeId`) become adjustments, and held photos' notes go to the capped notes store. Reads only; nothing it
 * returns decides output, and a failure anywhere is a run with no notes.
 */
export function createProjectMethodContextShadow(deps: ProjectMethodContextShadowDeps) {
  const now = deps.now ?? Date.now;
  return async (run: { readonly projectId: string; readonly lookId: string; readonly jobId: string }):
  Promise<ProjectMethodContextShadow | null> => {
    const project = await deps.loadProject(run.projectId);
    if (!project) return null;
    const [{ buildProjectContext }, { inferProjectAdjustments }, readEvents, recordNote] = await Promise.all([
      import('@/lib/automation/project/context/projectContext'),
      import('@/lib/automation/project/context/projectInference'),
      deps.readEvents ?? import('@/ui/projects/project-methods-lazy/projectContextSources').then(m => m.readProjectContextEvents),
      deps.recordNote ?? import('@/lib/automation/project/context/contextNotesStore').then(m => m.recordContextNote),
    ]);
    const events = await readEvents(project, run.lookId, { database: deps.database });
    const adjustments = inferProjectAdjustments(buildProjectContext(events, now()));
    return {
      adjustments,
      recordContextNote: (note) => {
        if (note.jobId === run.jobId) recordNote(run.projectId, note, now());
      },
    };
  };
}

/**
 * Worker-backed lease heartbeat so backgrounded tabs keep renewing their lease
 * when main-thread timers are throttled; absent `Worker` leaves the coordinator
 * on its page `setInterval` default.
 */
export function createCoordinatorHeartbeatTimer(): AutomationJobHeartbeatTimer | undefined {
  return typeof Worker !== 'undefined' ? createSteadyTimer() : undefined;
}

export function AutomationJobCoordinatorProvider({ children }: { children: ReactNode }) {
  const [runner, setRunner] = useState<AutomationJobRunnerState>(() => ({ capability: runnerCapability(), latestPumpFailure: null }));
  const canvasActions = useCanvasActions();
  const canvasActionsRef = useRef<CanvasActions | null>(canvasActions);
  canvasActionsRef.current = canvasActions;
  const runtime = useAutomationRuntime();
  const runtimeRef = useRef(runtime);
  runtimeRef.current = runtime;
  const mountedRef = useRef(true);
  const pumpRunningRef = useRef(false);
  const pumpScheduledRef = useRef<number | null>(null);
  const pumpDelayedRef = useRef(false);
  const pumpRef = useRef<() => Promise<void>>(async () => undefined);
  const refreshRef = useRef<() => Promise<void>>(async () => undefined);
  const pendingJobChangeIdsRef = useRef(new Set<string>());
  const jobChangeTimerRef = useRef<number | null>(null);
  const ownerIdRef = useRef<string | null>(null);
  if (!ownerIdRef.current) ownerIdRef.current = coordinatorOwnerId();

  refreshRef.current = async () => {
    try {
      await useAutomationJobsStore.getState().refresh();
    } catch {
      // The Jobs dialog exposes the stored error and retry action. A runner
      // notification must never create an unhandled browser rejection.
    }
  };

  const schedulePump = useCallback(() => {
    if (!mountedRef.current) return;
    const hidden = document.visibilityState === 'hidden';
    if (pumpScheduledRef.current !== null) {
      if (hidden || !pumpDelayedRef.current) return;
      window.clearTimeout(pumpScheduledRef.current);
    }
    pumpDelayedRef.current = hidden;
    pumpScheduledRef.current = window.setTimeout(() => {
      pumpScheduledRef.current = null;
      void pumpRef.current();
    }, hidden ? FOREGROUND_CLAIM_GRACE_MS : 0);
  }, []);

  const publishJobChange = useCallback((jobId: string, urgent: boolean) => {
    if (!mountedRef.current) return;
    const flush = () => {
      jobChangeTimerRef.current = null;
      const ids = [...pendingJobChangeIdsRef.current];
      pendingJobChangeIdsRef.current.clear();
      if (!mountedRef.current || ids.length === 0) return;
      void refreshRef.current();
      schedulePump();
      for (const jobId of ids) publishLibraryChange({ kind: 'job-changed', jobId });
    };
    pendingJobChangeIdsRef.current.add(jobId);
    if (urgent) {
      if (jobChangeTimerRef.current !== null) window.clearTimeout(jobChangeTimerRef.current);
      flush();
      return;
    }
    if (jobChangeTimerRef.current === null) jobChangeTimerRef.current = window.setTimeout(flush, JOB_CHANGE_REFRESH_MS);
  }, [schedulePump]);

  const coordinatorRef = useRef<AutomationJobCoordinator | null>(null);
  if (!coordinatorRef.current) {
    coordinatorRef.current = new AutomationJobCoordinator({
      database: automationJobsDatabase,
      ownerId: ownerIdRef.current,
      heartbeatTimer: createCoordinatorHeartbeatTimer(),
      getProject: (projectId) => loadProjectStrict(projectId),
      editorGate: automationExecutionGate,
      getRuntime: () => runtimeWhenExecutionAvailable(runnerCapability(), runtimeRef.current),
      canClaim: job => {
        if (job.plan.kind !== 'project-method-v1' || document.visibilityState !== 'hidden'
          || Date.now() >= job.createdAt + FOREGROUND_CLAIM_GRACE_MS) return true;
        // A poll or an already queued Web Lock may reach a just-submitted job before the hint.
        schedulePump();
        return false;
      },
      materialization: { ensureReadPermission: queryOnlyReadPermission },
      findAutoResumeBlocker: (job) => findProjectMethodAutoResumeBlocker(job, loadProjectStrict),
      stoppedByQuit: (job) => runStoppedByQuit(job.id),
      resolveLookPreset: resolveCurrentLookPreset,
      runProjectBatch: runAutomationProjectBatchWhileExclusive,
      cloudBackupBlocksLocalMutation: (projectId) => (
        projectSyncAuthorityProjection(useLibraryStore.getState(), projectId) !== 'local-only'
      ),
      // Explicit writer rollout: this host supplies transient isolation,
      // local measurement, native mutation, and browser export plumbing.
      adaptiveExecutionCapability: true,
      // Saved local methods read each photo on this device without a permission prompt and stage results detached.
      projectMethod: {
        browserWorker: {
          ensureReadPermission: queryOnlyReadPermission,
          createCurrentProjectReader,
          async openObjectSegmentation(onFailure, signal) {
            const { connectObjectSegmentation } = await import('@/ui/canvas/segmentation-lazy/objectSegmentationClient');
            signal.throwIfAborted();
            return connectObjectSegmentation(onFailure);
          },
          getPairedSam: __AGENTIC_PROVIDERS__
            ? async () => (await import('@/ui/projects/project-methods-lazy/projectMethodSamConnection')).pairedProjectMethodSam()
            : undefined,
        },
        readSource: async (project, documentRefId) => (await import('@/lib/automation/project/jobs/projectMethodSourceReader'))
          .readProjectMethodSource(project, documentRefId, { ensureReadPermission: queryOnlyReadPermission }),
        subjectEvidence: async (definition, source, signal, options) => (await import('@/ui/projects/project-methods-lazy/projectMethodSamConnection'))
          .projectMethodSubjectEvidence(definition, source, signal, options),
        browserSubjectEvidence: async (definition, source, signal, options) => (await import('@/ui/projects/project-methods-lazy/projectMethodBrowserSubject'))
          .browserProjectMethodSubjectEvidence(definition, source, signal, options),
        projectPhotoPrepReader: (project, refId, source, witness, signal) => async (pixelDigest, anchorClipped) => {
          if (pixelDigest !== witness.pixelDigest || signal?.aborted) return undefined;
          try {
            const { readPreparedProjectClassical } = await import('@/lib/library/projectPhotoPrepClassical');
            return await readPreparedProjectClassical(project, refId, source, witness, anchorClipped, signal);
          } catch { return undefined; }
        },
        learnBrandMarks: async (project, definition, photoSetDigest, signal) => {
          if (definition.schema !== 'general-image-method-v6') return null;
          const [{ readProjectMethodSource }, { learnProjectBrandMarks }] = await Promise.all([
            import('@/lib/automation/project/jobs/projectMethodSourceReader'),
            import('@/ui/projects/project-methods-lazy/projectMethodBrandMarks'),
          ]);
          return learnProjectBrandMarks(
            project,
            (proj, docId) => readProjectMethodSource(proj, docId, { ensureReadPermission: queryOnlyReadPermission }),
            signal,
            photoSetDigest,
            { useWorkers: true },
          );
        },
        contextShadow: createProjectMethodContextShadow({ loadProject: loadProjectStrict, database: automationJobsDatabase }),
      },
      // CR9 — the session grant gate. Every dependency is read LIVE at call
      // time rather than captured here, because this coordinator is built once
      // and the canvas actions, the projects, and the open document all change
      // underneath it. Without a grant in this tab, the gate answers "no" and
      // a queued rollout stays parked.
      projectLookRolloutGate: createProjectLookRolloutGateV1({
        readProjects: () => useLibraryStore.getState().projects,
        readDocument: () => useEditorStore.getState().document,
        pushVersionMode: (projectId, refId, next, versionId, options) =>
          useLibraryStore.getState().pushDocumentVersionModeV1(projectId, refId, next, versionId, options),
        get captureLibrarySnapshot() {
          return liveCaptureLibrarySnapshot(() => canvasActionsRef.current);
        },
      }),
    });
  }

  const runningHere = useAutomationJobsStore((state) => runningHereProgress(state.jobs, ownerIdRef.current!));
  const presenceRef = useRef<RunPresence | null>(null);
  useEffect(() => {
    const presence = createRunPresence({ wakeLock: createRunWakeLock(), window, document, observeTitle: observeDocumentTitle });
    presenceRef.current = presence;
    return () => {
      presenceRef.current = null;
      presence.dispose();
    };
  }, []);
  useEffect(() => {
    presenceRef.current?.update(runningHere);
  }, [runningHere]);
  // Run progress for the desktop Dock badge and menu-bar item; a browser has no such host section.
  const runningHereCountsText = useAutomationJobsStore((state) => runningHereCountsKey(state.jobs, ownerIdRef.current!));
  const progressReporterRef = useRef<RunProgressReporter | null>(null);
  useEffect(() => {
    const reporter = createRunProgressReporter();
    progressReporterRef.current = reporter;
    return () => {
      progressReporterRef.current = null;
      reporter.dispose();
    };
  }, []);
  useEffect(() => {
    const [done, total, held] = (runningHereCountsText ?? '').split('/').map(Number);
    progressReporterRef.current?.report(runningHereCountsText === null ? null : { done: done!, total: total!, held: held! });
  }, [runningHereCountsText]);
  const runningHereJob = useAutomationJobsStore((state) => runningHereJobId(state.jobs, ownerIdRef.current!));
  const finishWatchRef = useRef<RunFinishWatch | null>(null);
  useEffect(() => {
    const notifier = createRunFinishNotifier(browserRunFinishEnvironment());
    let mounted = true;
    finishWatchRef.current = createRunFinishWatch(
      (jobId) => useAutomationJobsStore.getState().jobs.find((job) => job.id === jobId),
      notifier,
      runFinishProjectName,
      (projectId, jobId) => { if (mounted) openRunFinishProject(projectId, jobId); },
    );
    return () => {
      mounted = false;
      finishWatchRef.current = null;
      notifier.dispose();
    };
  }, []);
  // Declared after the presence effect so the progress prefix is gone before the done marker goes on.
  useEffect(() => {
    finishWatchRef.current?.update(runningHereJob);
    noteRunsWorking(runningHereJob === null ? [] : [runningHereJob]);
  }, [runningHereJob]);

  pumpRef.current = async () => {
    if (pumpRunningRef.current || !mountedRef.current) return;
    pumpRunningRef.current = true;
    try {
      // `runNext` owns an IDB lease/fence, so repeated effects or another tab
      // cannot duplicate a side effect. Hold the run-host Web Lock across stale
      // recovery, claim, and execution: a suspended owner may miss its short
      // IndexedDB heartbeat, but another live tab must wait for that owner’s
      // browser-held lock instead of interrupting it. A crashed tab releases
      // its Web Lock, after which this recovery path can reclaim the lease.
      // The editor lock is the coordinator's to take inside (`editorGate`):
      // holding it here would block every open, place and Keep for a whole run.
      // Loop only after a completed candidate.
      while (mountedRef.current) {
        const result = await automationRunHostGate.runExclusive(() => coordinatorRef.current!.runNext(AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE));
        if (!mountedRef.current) break;
        setRunner((current) => nextAutomationJobRunnerState(current, runnerCapability(), null));
        await refreshRef.current();
        if (result.status !== 'ran') break;
      }
    } catch (error) {
      if (!mountedRef.current) return;
      setRunner((current) => nextAutomationJobRunnerState(current, runnerCapability(), error instanceof Error ? error.message : 'The local runner stopped unexpectedly.'));
      await refreshRef.current();
    } finally {
      pumpRunningRef.current = false;
    }
  };

  useEffect(() => {
    // This Set has stable identity: pendingJobChangeIdsRef.current is never
    // reassigned, so cleanup must clear the same collection captured at setup.
    const pendingJobChangeIds = pendingJobChangeIdsRef.current;
    const coordinator = coordinatorRef.current!;
    let active = true;
    mountedRef.current = true;
    coordinator.setChangeObserver((jobId, change) => {
      if (active) publishJobChange(jobId, change?.urgent ?? true);
    });
    // CR9b — the rollout's press writes its durable job through the jobs store
    // directly (it runs inside Agent Run, outside this provider's subtree), so
    // it has no way to ask for an immediate pump. Publishing the scheduler here
    // is that way; without it a queued rollout simply waits for the fallback
    // poll below, which is later but never lost.
    publishProjectLookRolloutPumpV1(schedulePump);
    void (async () => {
      await useAutomationJobsStore.getState().hydrate();
      if (!active) return;
      setRunner((current) => nextAutomationJobRunnerState(current, runnerCapability()));
      schedulePump();
    })();

    // BroadcastChannel keeps normal cross-tab handoff immediate, but it is not
    // a durable recovery signal: a tab can crash after a lease transition or a
    // backgrounded peer can miss a message. Keep the inexpensive poll in every
    // browser so expired leases and externally queued jobs are rediscovered.
    const pollId = window.setInterval(() => {
      if (!active) return;
      setRunner((current) => nextAutomationJobRunnerState(current, runnerCapability()));
      void refreshRef.current();
      schedulePump();
    }, FALLBACK_POLL_MS);
    const onJobChange = () => {
      if (!active) return;
      void refreshRef.current();
      schedulePump();
    };
    const unsubscribe = subscribeLibraryChanges(change => {
      if (!change || change.kind === 'job-changed') onJobChange();
      else if (change.kind === 'look-results-changed') void refreshRef.current();
    });
    // Already-open editor versions publish on this wire until their next reload.
    const unsubscribeLegacy = subscribeLegacyAutomationJobNotifications(onJobChange);
    const unsubscribeControl = useAutomationJobsStore.subscribe(state => {
      for (const job of state.jobs) {
        if (job.control.kind === 'pause' || job.control.kind === 'cancel') coordinator.observeProjectMethodControl(job);
      }
    });

    return () => {
      active = false;
      mountedRef.current = false;
      coordinator.setChangeObserver(undefined);
      publishProjectLookRolloutPumpV1(null);
      if (pumpScheduledRef.current !== null) window.clearTimeout(pumpScheduledRef.current);
      pumpScheduledRef.current = null;
      if (jobChangeTimerRef.current !== null) window.clearTimeout(jobChangeTimerRef.current);
      jobChangeTimerRef.current = null;
      pendingJobChangeIds.clear();
      window.clearInterval(pollId);
      unsubscribe();
      unsubscribeLegacy();
      unsubscribeControl();
    };
  }, [publishJobChange, schedulePump]);

  const submitProjectBatch = useCallback(async (
    submission: ProjectAutomationSubmission,
    options: ProjectAutomationSubmitOptions = {},
  ): Promise<ProjectAutomationJobReceipt> => {
    const receipt = await submitReviewedProjectBatch(submission, options, {
      assertExecutionAvailable: () => automationExecutionGate.assertAvailable(),
      loadProject: loadProjectStrict,
      preflight: (project, documentRefIds, preflightOptions, expectedCanarySource) => preflightProjectBatchSources(project, documentRefIds, ensureReadPermission, preflightOptions, expectedCanarySource),
      reviewedProjects: useLibraryStore.getState().projects,
      resolveLookPreset: resolveCurrentLookPreset,
      submit: (durableSubmission) => useAutomationJobsStore.getState().submit(durableSubmission),
    });
    schedulePump();
    publishLibraryChange({ kind: 'job-changed', jobId: receipt.jobId });
    return receipt;
  }, [schedulePump]);

  const runProjectAiTreatmentCanary = useCallback((request: ProjectAiTreatmentCanaryRequest) => runReviewedProjectAiTreatmentCanary(request, {
    assertExecutionAvailable: () => automationExecutionGate.assertAvailable(),
    loadProject: loadProjectStrict,
    materialization: { ensureReadPermission: queryOnlyReadPermission },
    preflight: (project, documentRefIds) => preflightProjectBatchSources(project, documentRefIds, ensureReadPermission),
    reviewedProjects: useLibraryStore.getState().projects,
    runCanaryInSession: runAiTreatmentCanaryInSession,
    withSession: withAutomationRuntimeSession,
    runtime: runtimeRef.current,
  }), []);

  const announceMutation = useCallback((jobId: string) => {
    schedulePump();
    publishLibraryChange({ kind: 'job-changed', jobId });
  }, [schedulePump]);

  const announceUpdated = useCallback(async (
    jobId: string,
    mutation: Promise<AutomationJobMutationResult>,
  ) => {
    const result = await mutation;
    if (result.status === 'updated') announceMutation(jobId);
    return result;
  }, [announceMutation]);

  const requestJobControl = useCallback(async (jobId: string, action: AutomationJobControlAction) => {
    try {
      const result = await persistJobControlWithResumeLock(
        action,
        () => useAutomationJobsStore.getState().requestControl(jobId, action, ownerIdRef.current!),
        automationExecutionGate,
      );
      if (result.status === 'updated') announceMutation(jobId);
      return result;
    } catch (error) {
      // `runExclusive` records a rejected initial Web Locks request. Reflect
      // that immediately instead of waiting for the next background pump.
      setRunner((current) => nextAutomationJobRunnerState(current, runnerCapability()));
      throw error;
    }
  }, [announceMutation]);

  const submitProjectMethod = useCallback(async (submission: AutomationJobSubmission) => {
    const result = await useAutomationJobsStore.getState().submit(submission);
    if (result.status !== 'conflict') {
      schedulePump();
      publishLibraryChange({ kind: 'job-changed', jobId: result.job.id });
    }
    return result;
  }, [schedulePump]);

  const value = useMemo<AutomationJobCoordinatorContextValue>(() => ({
    submitProjectBatch,
    submitProjectMethod,
    runAiTreatmentCanary: runProjectAiTreatmentCanary,
    requestJobControl,
    setJobPinned: (jobId, pinned) =>
      announceUpdated(jobId, useAutomationJobsStore.getState().setPinned(jobId, pinned)),
    setJobNotBefore: (jobId, notBeforeAt) =>
      announceUpdated(jobId, useAutomationJobsStore.getState().setNotBefore(jobId, notBeforeAt)),
    markJobReviewed: (jobId) =>
      announceUpdated(jobId, useAutomationJobsStore.getState().markReviewed(jobId)),
    runner,
  }), [announceUpdated, requestJobControl, runProjectAiTreatmentCanary, runner, submitProjectBatch, submitProjectMethod]);

  // The provider no longer wraps the application tree — it mounts inside the
  // lazily-loaded `AutomationRoot` — so consumers outside this subtree read the
  // value from the module-level channel instead of context. Publishing in a
  // layout effect makes it live before the browser paints this commit, and the
  // cleanup retracts it so an unmounted provider can never serve a stale
  // coordinator.
  useLayoutEffect(() => {
    publishAutomationJobCoordinator(value);
    return () => publishAutomationJobCoordinator(null);
  }, [value]);

  return <AutomationJobCoordinatorContext.Provider value={value}>{children}</AutomationJobCoordinatorContext.Provider>;
}
