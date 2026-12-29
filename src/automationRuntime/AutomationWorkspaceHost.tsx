import { SkeletonSheen } from '@/ui/primitives/SkeletonSheen';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';

import { Activity } from 'lucide-react';

import { readProjectExportActivity, subscribeProjectExportActivity } from '@/lib/library/projectExportActivity';
import { selectProjectReviewPhotos } from '@/lib/library/projectPhotoSelection';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { writeProjectGridView } from '@/ui/projects/projectGridViewState';
import { openProjectHub } from '@/lib/shell/projectHub';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';

import { useAutomationJobCoordinator } from '@/automationRuntime/AutomationJobCoordinatorProvider';
import { AUTOMATION_JOBS_LAUNCHER_ROW_SEAT_CLASS, AUTOMATION_JOBS_LAUNCHER_SEAT_CLASS } from '@/ui/canvas/overlay/canvasCornerSeats';
import { automationJobsHealth, type AutomationJobsHealth } from '@/ui/automation/jobs/automationJobsHealth';
import { AiTreatmentRunOverlay } from '@/ui/automation/aiTreatment/AiTreatmentRunOverlay';
import { automationJobDisplayName, automationJobEndedAt, automationJobSections, automationJobStatCounts } from '@/ui/automation/jobs/automationJobsViewModel';
import { ACTIVITY_COPY, activityRunSummary } from '@/ui/automation/jobs/automationJobsCopy';
import { usePhotosBeingRedone } from '@/state/photosBeingRedone';
import { useLookRunOpenChecks } from '@/ui/automation/jobs/useLookRunOpenChecks';
import { ACTIVITY_EXPORT_WINDOW_MS } from '@/ui/automation/jobs/activityExportWindow';
import { readRunningProjectExports, subscribeRunningProjectExports, type RunningProjectExport } from '@/ui/projects/runningProjectExports';
import { requestProjectMethodReview } from '@/ui/projects/projectMethodsRequest';
import { openJobProjectDestination } from '@/ui/automation/shared/automationWorkspaceNavigation';
import { useHubActivitySeat } from '@/ui/hub/hubActivitySeat';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { Tooltip } from '@/ui/primitives/Tooltip';

export const AUTOMATION_JOBS_LAUNCHER_BASE_CLASS = 'focus-ring fixed z-cover inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-floating border border-border floating-material px-3 [@media(pointer:fine)]:h-9 [@media(pointer:fine)]:min-h-9 [@media(pointer:fine)]:min-w-9 [@media(pointer:fine)]:px-2 text-[12px] font-medium text-primary shadow-xl shadow-black/30 transition-colors hover:bg-hover';

/** In the Hub's side rail: a row like the sections above it, with the work's own line under the name. It covers no photo. */
const RAIL_LAUNCHER_CLASS = 'focus-ring mx-2 mb-2 flex w-[calc(100%-1rem)] min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5 rounded px-3 py-1.5 text-left text-[13px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary [@media(pointer:coarse)]:min-h-11';

/**
 * The launcher sits in the EDITOR STAGE's bottom-right corner, not the raw
 * viewport's. AppShell publishes `--editor-right-gutter` (whatever right dock
 * column the stage draws — the panel dock, or the Ask column, plus its handle)
 * and `--editor-bottom-gutter` (the status bar), so this button can never
 * enter a dock, the Ask column, or the status row at any width, and it lifts
 * with the measured phone-peek strip exactly as the canvas overlays do. It is
 * the THIRD tier of the canvas's own bottom-right stack, above the
 * notification bell at 3.5rem and the zoom/view bar at 0.75rem.
 *
 * On a coarse pointer every seat below it grows by one 44px control: the view
 * bar and the bell both take the product's touch floor, so the bell's top moves
 * from 56px to 72px and this button's own seat from 6.5rem to 8.25rem
 * (72 + 44 + 16 of air). Without that second tier the launcher is painted on
 * the bell it is supposed to stack above. Both tiers are IMPORTED whole from
 * `canvasCornerSeats` — the stack's one declaration — and concatenated as
 * complete class strings, because Tailwind cannot see a class this file built
 * by interpolating a `calc()` body.
 *
 * A live treatment surface owns that lower corner for progress and its canary
 * comparison, so until the run is dismissed the launcher takes the upper escape
 * instead — below the options bar, clear of the top bar's read-only document
 * chip, and inset by the same right gutter.
 */
export function automationJobsLauncherPositionClass(aiTreatmentVisible: boolean, hubOpen = false): string {
  // The Hub draws no canvas stack (no zoom bar, no bell, no status row), so the
  // launcher takes the plain corner there instead of floating 6.5rem up over Start.
  if (hubOpen && !aiTreatmentVisible) {
    return 'bottom-3 right-[calc(var(--editor-right-gutter,0px)+0.75rem)] sm:bottom-4 sm:right-[calc(var(--editor-right-gutter,0px)+1rem)]';
  }
  return aiTreatmentVisible
    ? 'right-[calc(var(--editor-right-gutter,0px)+0.75rem)] top-[calc(var(--topbar-h)+var(--optionsbar-h)+0.75rem)]'
    : `${AUTOMATION_JOBS_LAUNCHER_SEAT_CLASS.fine} right-[calc(var(--editor-right-gutter,0px)+0.75rem)] ${AUTOMATION_JOBS_LAUNCHER_SEAT_CLASS.coarse} ${AUTOMATION_JOBS_LAUNCHER_ROW_SEAT_CLASS}`;
}

export interface AutomationJobsLauncherSummary {
  activeCount: number;
  ariaLabel: string;
  attentionCount: number;
  badge: 'active' | 'attention' | 'fatal-load' | 'mutation-unconfirmed' | 'runner-unavailable' | 'runner-stopped' | 'snapshot-stale' | null;
}

/** Launcher attention is meaningful; post-queue Views should return to work. */
export function automationJobsFocusAttentionForSource(
  source: 'launcher' | 'workspace',
  hasHealthIssues: boolean,
  attentionCount: number,
): boolean {
  return source === 'launcher' && (hasHealthIssues || attentionCount > 0);
}

/**
 * Keep the global launcher aligned with Jobs by counting its existing sections,
 * rather than reinterpreting persisted status or recovery metadata here. Exports running in this tab are active too.
 */
export function automationJobsLauncherSummary(
  jobs: Parameters<typeof automationJobSections>[0],
  health: AutomationJobsHealth,
  runningExports = 0,
): AutomationJobsLauncherSummary {
  const sections = automationJobSections(jobs);
  const activeCount = sections
    .filter((section) => section.id === 'running' || section.id === 'queued' || section.id === 'saved')
    .reduce((total, section) => total + section.jobs.length, runningExports);
  const attentionCount = sections.find((section) => section.id === 'attention')?.jobs.length ?? 0;

  switch (health.primaryIssue) {
    case 'fatal-load':
      return { activeCount, attentionCount, badge: 'fatal-load', ariaLabel: 'Open activity, local history unavailable' };
    case 'mutation-unconfirmed':
      return { activeCount, attentionCount, badge: 'mutation-unconfirmed', ariaLabel: 'Open activity, last change not confirmed' };
    case 'runner-unavailable':
      return { activeCount, attentionCount, badge: 'runner-unavailable', ariaLabel: 'Open activity, runner unavailable' };
    case 'runner-stopped':
      return { activeCount, attentionCount, badge: 'runner-stopped', ariaLabel: 'Open activity, runner needs attention' };
    case 'snapshot-stale':
      return { activeCount, attentionCount, badge: 'snapshot-stale', ariaLabel: 'Open activity, local snapshot may be out of date' };
  }
  if (attentionCount > 0) {
    return {
      activeCount,
      attentionCount,
      badge: 'attention',
      ariaLabel: `${ACTIVITY_COPY.open}, ${ACTIVITY_COPY.attentionCount(attentionCount)}`,
    };
  }
  if (activeCount > 0) {
    return { activeCount, attentionCount, badge: 'active', ariaLabel: `Open activity, ${activeCount} active` };
  }
  return { activeCount, attentionCount, badge: null, ariaLabel: 'Open activity' };
}

/** Resolve project photo IDs for either all attachments or an explicit matching ordinal subset. */
export function projectTargetDocumentIds(
  job: Pick<AutomationJobRecord, 'plan'>,
  ordinals?: readonly number[],
): string[] {
  const target = job.plan.target;
  if (target.kind !== 'project') return [];
  const selectedOrdinals = ordinals ? new Set(ordinals) : null;
  return job.plan.attachments.flatMap((attachment, ordinal) =>
    attachment.kind === 'project-document'
    && attachment.projectId === target.projectId
    && (selectedOrdinals === null || selectedOrdinals.has(ordinal))
      ? [attachment.documentRefId]
      : [],
  );
}

/** How long a finished Look stays on the Hub's corner after it ended. */
export const HUB_FINISHED_RUN_WINDOW_MS = 60 * 60 * 1000;

/** The newest Look that finished within the last hour, for the Hub's corner. */
export function hubFinishedLook(jobs: readonly AutomationJobRecord[], now: number): AutomationJobRecord | null {
  const finished = automationJobSections(jobs).find(section => section.id === 'history')?.jobs
    .find(candidate => candidate.plan.kind === 'project-method-v1');
  // The Hub's clock ticks once a minute, so a Look that finishes between ticks reads as slightly in the future: keep it.
  return finished && Math.abs(now - automationJobEndedAt(finished)) <= HUB_FINISHED_RUN_WINDOW_MS ? finished : null;
}

/**
 * The Hub's corner shows work in progress or work that may need a response first: the one thing going on in full, or
 * the progress of what runs and a count of the rest, so a second run or export is never left out. With none, it names
 * the newest Look that finished within the last hour (`now` is injected so the window is testable), then nothing.
 */
export function hubActivityLine(
  jobs: readonly AutomationJobRecord[],
  now: number = Date.now(),
  exports: readonly RunningProjectExport[] = [],
  /** Checks of the finished Look still open, once read. */
  openChecks?: number,
  /** Held photos the look is on again with an outline the person gave: work in progress that no job lists. */
  redoing = 0,
): string | null {
  const sections = automationJobSections(jobs).filter(section => section.id !== 'history' && section.jobs.length > 0);
  const progress = (job: AutomationJobRecord, name: boolean) => ACTIVITY_COPY.progress(job.status,
    name && job.plan.kind === 'project-method-v1' ? automationJobDisplayName(job) : null, job.batchSummary);
  const exporting = exports[0];
  const total = sections.reduce((sum, section) => sum + section.jobs.length, exports.length);
  if (total === 1) {
    return exporting ? ACTIVITY_COPY.exporting(exporting.processed, exporting.total) : progress(sections[0]!.jobs[0]!, true);
  }
  if (total > 1) {
    const inSection = (id: string) => sections.find(section => section.id === id)?.jobs ?? [];
    const running = inSection('running');
    const active = running.length + exports.length;
    const one = running[0] ? progress(running[0], false)
      : exporting ? ACTIVITY_COPY.exporting(exporting.processed, exporting.total) : null;
    return [
      active === 1 ? one : active > 1 ? ACTIVITY_COPY.runningCount(active) : null,
      inSection('attention').length ? ACTIVITY_COPY.runsNeedYou(inSection('attention').length) : null,
      inSection('queued').length ? ACTIVITY_COPY.queuedCount(inSection('queued').length) : null,
      inSection('saved').length ? ACTIVITY_COPY.pausedCount(inSection('saved').length) : null,
    ].filter(Boolean).join(' · ');
  }
  if (redoing > 0) return ACTIVITY_COPY.redoing(redoing);
  const finished = hubFinishedLook(jobs, now);
  if (!finished) return null;
  const { batchSummary } = finished;
  return ACTIVITY_COPY.finishedLook(automationJobDisplayName(finished), activityRunSummary(
    finished.status, automationJobStatCounts(finished, openChecks), batchSummary ? batchSummary.total - batchSummary.completed : 0));
}

/** A minute clock for the Hub corner, so a finished Look leaves it once its hour is up. Stopped while the Hub is closed. */
function useMinuteClock(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
}

const ProjectAutomationWorkspace = retryableSurface(async () => ({
  default: (await import('@/ui/automation/applyRecordedSteps/ProjectAutomationWorkspace')).ProjectAutomationWorkspace,
}), 'Apply Recorded Steps', 'dialog', { widthClass: 'w-[min(980px,calc(100vw-48px))]', rows: 10, title: null });
const ActivityDialog = retryableSurface(async () => ({
  default: (await import('@/ui/automation/jobs/ActivityDialog')).ActivityDialog,
}), 'Activity', 'dialog', {
  frameClass: 'fixed left-1/2 top-[max(24px,calc(50dvh-400px))] z-dialog flex max-h-[min(800px,calc(100dvh-48px))] w-[min(760px,calc(100vw-48px))] -translate-x-1/2 flex-col overflow-hidden rounded-dialog bg-elevated text-primary outline-none [box-shadow:var(--shadow-dialog)]', rows: 6,
});

type ProjectOptionsReturn = { readonly projectId: string; readonly jobId?: string };

type JobsFocusReturn =
  | { readonly kind: 'launcher' }
  | { readonly kind: 'workspace'; readonly element: HTMLElement }
  | ({ readonly kind: 'project' } & ProjectOptionsReturn)
  | { readonly kind: 'project-l'; readonly token: string };

export type AutomationJobsOpenRequest =
  | { readonly kind: 'agent-capability' }
  | { readonly kind: 'job-results'; readonly jobId: string }
  | { readonly kind: 'recipe-history'; readonly projectId: string }
  | { readonly kind: 'project-l'; readonly token: string };

export function automationJobsOpenRequest(event: Event): AutomationJobsOpenRequest | null {
  if (!(event instanceof CustomEvent)) return null;
  const detail = event.detail;
  if (!detail || typeof detail !== 'object') return null;
  const opener = (detail as { opener?: unknown }).opener;
  if (opener === 'agent-capability') return { kind: 'agent-capability' };
  if (opener === 'recipe-history') {
    const projectId = (detail as { projectId?: unknown }).projectId;
    return typeof projectId === 'string' && projectId.length > 0 ? { kind: opener, projectId } : null;
  }
  if (opener === 'job-results') {
    const jobId = (detail as { jobId?: unknown }).jobId;
    return typeof jobId === 'string' && jobId.length > 0 ? { kind: opener, jobId } : null;
  }
  const token = (detail as { token?: unknown }).token;
  return opener === 'project-l' && typeof token === 'string' && token.length > 0
    ? { kind: 'project-l', token }
    : null;
}

export interface AutomationJobsExactTarget {
  readonly jobId: string;
  /** A host-owned nonce prevents an older lazy dialog from consuming a newer request. */
  readonly requestToken: string;
  readonly source?: 'job-results';
}

export function automationJobsExactTargetMatches(
  current: AutomationJobsExactTarget | null,
  target: AutomationJobsExactTarget,
): boolean {
  return current?.jobId === target.jobId && current.requestToken === target.requestToken;
}

function projectRouteIsOpen(projectId: string): boolean {
  const { hubSection, hubProjectId } = useLibraryStore.getState();
  return useEditorStore.getState().hubOpen && hubSection === 'projects' && hubProjectId === projectId;
}

function focusProjectDestination(projectId: string): void {
  window.requestAnimationFrame(() => {
    window.requestAnimationFrame(() => {
      document.querySelector<HTMLButtonElement>(`[data-project-detail="${CSS.escape(projectId)}"] [data-project-detail-back]`)?.focus({ preventScroll: true });
    });
  });
}

/**
 * Global host for project automation. It deliberately lives above CanvasView:
 * the batch runner opens disposable document tabs and must never unmount the
 * planning dialog or lose its project-route return target.
 */
export function AutomationWorkspaceHost() {
  const hubOpen = useEditorStore((state) => state.hubOpen);
  const projectId = useLibraryStore((state) => state.projectAutomationProjectId);
  const closeProjectAutomation = useLibraryStore((state) => state.closeProjectAutomation);
  const { runner, submitProjectBatch } = useAutomationJobCoordinator();
  const jobs = useAutomationJobsStore((state) => state.jobs);
  const hydrationState = useAutomationJobsStore((state) => state.hydrationState);
  const jobsError = useAutomationJobsStore((state) => state.error);
  const refreshError = useAutomationJobsStore((state) => state.refreshError);
  const mutationError = useAutomationJobsStore((state) => state.mutationError);
  const health = automationJobsHealth({
    fatalLoadUnavailable: jobsError !== null,
    mutationUnconfirmed: mutationError !== null,
    runnerUnavailable: !runner.capability.available,
    runnerStopped: runner.latestPumpFailure !== null,
    snapshotStale: refreshError !== null,
  });
  const runningExports = useSyncExternalStore(subscribeRunningProjectExports, readRunningProjectExports);
  const exportReceipts = useSyncExternalStore(subscribeProjectExportActivity, readProjectExportActivity);
  const launcherSummary = automationJobsLauncherSummary(jobs, health, runningExports.length);
  const [aiTreatmentVisible, setAiTreatmentVisible] = useState(false);
  const hubNow = useMinuteClock(hubOpen);
  const hubSeat = useHubActivitySeat();
  const railSeat = hubOpen && !aiTreatmentVisible ? hubSeat : null;
  const finishedLook = useMemo(() => hubOpen ? hubFinishedLook(jobs, hubNow) : null, [hubNow, hubOpen, jobs]);
  const finishedLooks = useMemo(() => finishedLook ? [finishedLook] : [], [finishedLook]);
  const openChecks = useLookRunOpenChecks(finishedLooks, useLibraryStore((state) => state.projects));
  const redoing = usePhotosBeingRedone((state) => state.ids.size);
  const hubLine = hubOpen ? hubActivityLine(jobs, hubNow, runningExports, finishedLook ? openChecks.get(finishedLook.id) : undefined, redoing) : null;
  // An export leaves no run: without this, the only way to its row in Activity went missing in the Hub.
  const launcherVisible = hubOpen ? hubLine !== null || jobs.length > 0
      || exportReceipts.some(receipt => hubNow - receipt.at < ACTIVITY_EXPORT_WINDOW_MS)
    : jobs.length > 0 || hydrationState === 'ready' || hydrationState === 'error';
  const [submittedJobId, setSubmittedJobId] = useState<string | null>(null);
  const [jobsOpen, setJobsOpen] = useState(false);
  const [recipeHistoryProjectId, setRecipeHistoryProjectId] = useState<string | null>(null);
  const [focusJobsAttention, setFocusJobsAttention] = useState(false);
  const [jobsExactTarget, setJobsExactTarget] = useState<AutomationJobsExactTarget | null>(null);
  const [projectOptionsReturn, setProjectOptionsReturn] = useState<ProjectOptionsReturn | null>(null);
  const projectOptionsReady = useDocumentTabsStore(state => projectOptionsReturn !== null && !state.busy);
  const projectOptionsJobActive = jobs.some(job => job.id === projectOptionsReturn?.jobId
    && (job.status === 'queued' || job.status === 'running'));
  const jobsLauncherRef = useRef<HTMLButtonElement | null>(null);
  const jobsFocusReturnRef = useRef<JobsFocusReturn | null>(null);
  const jobsExactTargetRef = useRef<AutomationJobsExactTarget | null>(null);

  const replaceJobsExactTarget = useCallback((target: AutomationJobsExactTarget | null) => {
    jobsExactTargetRef.current = target;
    setJobsExactTarget(target);
  }, []);

  const returnToProjectOptions = useCallback((target: ProjectOptionsReturn) => {
    if (!projectRouteIsOpen(target.projectId)) openProjectHub({ section: 'projects', projectId: target.projectId });
    setProjectOptionsReturn(target);
  }, []);
  useEffect(() => {
    if (!projectOptionsReturn) return;
    if (projectId || jobsOpen || !projectRouteIsOpen(projectOptionsReturn.projectId)) {
      setProjectOptionsReturn(null);
      return;
    }
    const selector = `[data-project-detail="${CSS.escape(projectOptionsReturn.projectId)}"] [data-project-options-trigger]`;
    const retireIfFocusMoves = (event: FocusEvent) => {
      if (event.target instanceof HTMLElement && !event.target.matches(selector)) setProjectOptionsReturn(null);
    };
    document.addEventListener('focusin', retireIfFocusMoves);
    // Each target can make the Hub inert and drop focus again. Keep the return
    // request through the batch unless the person has moved focus elsewhere.
    const frame = projectOptionsReady ? window.requestAnimationFrame(() => {
      if (!projectRouteIsOpen(projectOptionsReturn.projectId)) {
        setProjectOptionsReturn(null);
        return;
      }
      if (useDocumentTabsStore.getState().busy) return;
      const trigger = document.querySelector<HTMLButtonElement>(selector);
      const active = document.activeElement;
      if (trigger && !trigger.closest('[inert], [aria-hidden="true"]')
        && (active === document.body || active === document.documentElement)) trigger.focus({ preventScroll: true });
      if (!projectOptionsJobActive) setProjectOptionsReturn(null);
    }) : null;
    return () => {
      document.removeEventListener('focusin', retireIfFocusMoves);
      if (frame !== null) window.cancelAnimationFrame(frame);
    };
  }, [jobsOpen, projectId, projectOptionsJobActive, projectOptionsReady, projectOptionsReturn]);

  const closeWorkspace = useCallback(() => {
    closeProjectAutomation();
    if (projectId) returnToProjectOptions({ projectId, ...(submittedJobId ? { jobId: submittedJobId } : {}) });
  }, [closeProjectAutomation, projectId, returnToProjectOptions, submittedJobId]);

  const submitAndReviewProjectBatch = useCallback(async (submission: Parameters<typeof submitProjectBatch>[0]) => {
    const receipt = await submitProjectBatch(submission);
    setSubmittedJobId(receipt.jobId);
    return receipt;
  }, [submitProjectBatch]);
  useEffect(() => {
    const job = jobs.find(entry => entry.id === submittedJobId);
    if (!job || !['succeeded', 'failed', 'cancelled'].includes(job.status)) return;
    setSubmittedJobId(null);
    if (job.status !== 'succeeded' || job.plan.kind !== 'project-batch-v1' || job.plan.target.kind !== 'project') return;
    // Open the review only for someone still on that project: a person who opened Jobs is reading a job card
    // (report, artifacts, Review Target Results) and must not be moved away from it.
    if (jobsOpen || projectId !== job.plan.target.projectId) return;
    jobsFocusReturnRef.current = { kind: 'project', projectId };
    closeProjectAutomation();
    replaceJobsExactTarget({ jobId: job.id, requestToken: crypto.randomUUID(), source: 'job-results' });
    setRecipeHistoryProjectId(null);
    setFocusJobsAttention(false);
    setJobsOpen(true);
  }, [closeProjectAutomation, jobs, jobsOpen, projectId, replaceJobsExactTarget, submittedJobId]);

  const openLauncherJobs = useCallback(() => {
    replaceJobsExactTarget(null);
    setRecipeHistoryProjectId(null);
    jobsFocusReturnRef.current = { kind: 'launcher' };
    setFocusJobsAttention(automationJobsFocusAttentionForSource('launcher', health.issues.length > 0, launcherSummary.attentionCount));
    setJobsOpen(true);
  }, [health.issues.length, launcherSummary.attentionCount, replaceJobsExactTarget]);
  const openWorkspaceJobs = useCallback(() => {
    replaceJobsExactTarget(null);
    setRecipeHistoryProjectId(null);
    jobsFocusReturnRef.current = projectId ? { kind: 'project', projectId, ...(submittedJobId ? { jobId: submittedJobId } : {}) } : null;
    closeProjectAutomation();
    setFocusJobsAttention(automationJobsFocusAttentionForSource('workspace', health.issues.length > 0, launcherSummary.attentionCount));
    setJobsOpen(true);
  }, [closeProjectAutomation, projectId, health.issues.length, launcherSummary.attentionCount, replaceJobsExactTarget, submittedJobId]);
  const onJobsOpenChange = useCallback((nextOpen: boolean) => {
    setJobsOpen(nextOpen);
    if (!nextOpen) {
      replaceJobsExactTarget(null);
      setFocusJobsAttention(false);
      const returnTarget = jobsFocusReturnRef.current;
      jobsFocusReturnRef.current = null;
      window.requestAnimationFrame(() => {
        if (returnTarget?.kind === 'project') {
          returnToProjectOptions(returnTarget);
          return;
        }
        if (returnTarget?.kind === 'project-l') {
          window.dispatchEvent(new CustomEvent('gimpshop:automation-jobs-closed', {
            detail: { opener: 'project-l', token: returnTarget.token },
          }));
          return;
        }
        if (returnTarget?.kind === 'workspace' && returnTarget.element.isConnected) {
          returnTarget.element.focus({ preventScroll: true });
          return;
        }
        const back = document.querySelector<HTMLElement>('[data-project-detail-back]');
        const activeRail = Array.from(document.querySelectorAll<HTMLElement>('[data-hub-section-focus][aria-current="page"]'))
          .find(element => element.getClientRects().length > 0);
        (jobsLauncherRef.current ?? back ?? activeRail)?.focus({ preventScroll: true });
      });
    }
  }, [replaceJobsExactTarget, returnToProjectOptions]);
  const onJobsExactTargetResolved = useCallback((target: AutomationJobsExactTarget) => {
    const current = jobsExactTargetRef.current;
    if (!automationJobsExactTargetMatches(current, target)) return;
    replaceJobsExactTarget(null);
  }, [replaceJobsExactTarget]);
  useEffect(() => {
    const openFromReviewedSurface = (event: Event) => {
      const request = automationJobsOpenRequest(event);
      if (!request) return;
      if (request.kind === 'project-l') {
        jobsFocusReturnRef.current = request;
      } else if (request.kind === 'recipe-history') {
        jobsFocusReturnRef.current = { kind: 'project', projectId: request.projectId };
      } else if (request.kind === 'job-results') {
        const opener = document.activeElement;
        jobsFocusReturnRef.current = opener instanceof HTMLElement ? { kind: 'workspace', element: opener } : null;
      } else {
        const goal = document.getElementById('agent-run-goal');
        jobsFocusReturnRef.current = goal
          ? { kind: 'workspace', element: goal }
          : { kind: 'launcher' };
      }
      setRecipeHistoryProjectId(request.kind === 'recipe-history' ? request.projectId : null);
      replaceJobsExactTarget(request.kind === 'job-results'
        ? { jobId: request.jobId, requestToken: crypto.randomUUID(), source: request.kind }
        : null);
      closeProjectAutomation();
      setFocusJobsAttention(false);
      setJobsOpen(true);
    };
    window.addEventListener('gimpshop:open-automation-jobs', openFromReviewedSurface);
    return () => window.removeEventListener('gimpshop:open-automation-jobs', openFromReviewedSurface);
  }, [closeProjectAutomation, replaceJobsExactTarget]);
  const openJobProject = useCallback((projectId: string, reviewJobId?: string) => {
    openJobProjectDestination(
      projectId,
      () => setJobsOpen(false),
      closeProjectAutomation,
      (targetProjectId) => openProjectHub({ section: 'projects', projectId: targetProjectId }),
      targetProjectId => {
        if (reviewJobId) requestProjectMethodReview(targetProjectId, reviewJobId);
        else focusProjectDestination(targetProjectId);
      },
    );
  }, [closeProjectAutomation]);
  const returnFromTargetResults = useCallback((jobId: string, ordinals?: readonly number[]) => {
    const job = useAutomationJobsStore.getState().jobs.find(entry => entry.id === jobId);
    const target = job?.plan.target;
    if (!job || target?.kind !== 'project') { onJobsOpenChange(false); return; }
    const ids = projectTargetDocumentIds(job, ordinals);
    if (ids.length > 0) writeProjectGridView(target.projectId, { selected: ids, selectionMode: true });
    openJobProject(target.projectId);
    if (ids.length > 0) selectProjectReviewPhotos(target.projectId, ids);
  }, [onJobsOpenChange, openJobProject]);
  const openProjects = useCallback(() => {
    setJobsOpen(false);
    closeProjectAutomation();
    // Explicit null clears a stale project detail selection; omission would
    // preserve it and let adaptive Hub routing fall back to Start.
    openProjectHub({ section: 'projects', projectId: null });
    let frames = 3;
    const focusProjectsEntry = () => {
      const destination = document.querySelector<HTMLElement>('[data-project-create], [data-project-create-first], [data-start-new-project]');
      if (destination) { destination.focus({ preventScroll: true }); return; }
      frames -= 1;
      if (frames > 0) window.requestAnimationFrame(focusProjectsEntry);
    };
    window.requestAnimationFrame(focusProjectsEntry);
  }, [closeProjectAutomation]);

  return (
    <div data-automation-workspace-host="true">
      <AiTreatmentRunOverlay onVisibilityChange={setAiTreatmentVisible} />
      {projectId ? (
        <Suspense fallback={null}>
          <ProjectAutomationWorkspace
            onClose={closeWorkspace}
            onCloseAutoFocus={(event) => event.preventDefault()}
            onOpenJobs={openWorkspaceJobs}
            onSubmit={submitAndReviewProjectBatch}
            projectId={projectId}
          />
        </Suspense>
      ) : null}
      {launcherVisible && railSeat ? createPortal(
        <button
          aria-describedby={hubLine ? 'hub-activity-progress' : undefined}
          aria-label={ACTIVITY_COPY.open}
          className={RAIL_LAUNCHER_CLASS}
          data-automation-jobs-launcher="rail"
          onClick={openLauncherJobs}
          ref={jobsLauncherRef}
          type="button"
        >
          <Activity aria-hidden="true" className="h-4 w-4 shrink-0" />
          <span>{ACTIVITY_COPY.title}</span>
          {hubLine ? <span className="line-clamp-3 w-full break-words text-[11px] leading-4 text-secondary" id="hub-activity-progress">{hubLine}</span> : null}
        </button>, railSeat) : launcherVisible ? (
        // Icon-only in the editor, so it names itself like the bell beside it; Projects prints the name.
        <Tooltip content={launcherSummary.badge ? launcherSummary.ariaLabel : ACTIVITY_COPY.title} open={hubOpen ? false : undefined} side="top">
        <button
          aria-describedby={hubLine ? 'hub-activity-progress' : undefined}
          aria-label={hubOpen ? ACTIVITY_COPY.open : launcherSummary.ariaLabel}
          className={`${AUTOMATION_JOBS_LAUNCHER_BASE_CLASS} ${automationJobsLauncherPositionClass(aiTreatmentVisible, hubOpen)}`}
          data-automation-jobs-launcher="true"
          onClick={openLauncherJobs}
          ref={jobsLauncherRef}
          type="button"
        >
          {hubOpen ? (
            <>
              <Activity aria-hidden="true" className="h-4 w-4 shrink-0 text-secondary" />
              <span>{ACTIVITY_COPY.title}</span>
              {hubLine ? (
                <>
                  <span aria-hidden="true" className="text-muted">·</span>
                  <span className="max-w-64 truncate text-secondary" id="hub-activity-progress">{hubLine}</span>
                </>
              ) : null}
            </>
          ) : <>
            {/* The glyph Activity has in Projects, at the size of the bell and view bar icons in this row. */}
            <Activity aria-hidden="true" className={`h-3.5 w-3.5 shrink-0 ${launcherSummary.badge && launcherSummary.badge !== 'active' ? 'text-primary' : 'text-secondary'}`} />
            {/* In the editor a quiet launcher is its icon alone; the name stays for assistive technology and returns with a badge. */}
            <span className={launcherSummary.badge ? undefined : 'sr-only'}>Activity</span>
            {launcherSummary.badge === 'fatal-load' ? <span aria-hidden="true" className="rounded-full border border-danger bg-danger-surface px-1.5 py-0.5 text-[11px] font-semibold text-primary">!</span> : null}
            {launcherSummary.badge === 'mutation-unconfirmed' || launcherSummary.badge === 'runner-unavailable' || launcherSummary.badge === 'runner-stopped' || launcherSummary.badge === 'snapshot-stale' ? <span aria-hidden="true" className="rounded-full border border-warn-border bg-warn-surface px-1.5 py-0.5 text-[11px] font-semibold text-primary">!</span> : null}
            {launcherSummary.badge === 'attention' ? <span aria-hidden="true" className="rounded-full border border-warn-border bg-warn-surface px-1.5 py-0.5 text-[11px] font-semibold text-primary">{launcherSummary.attentionCount}</span> : null}
            {launcherSummary.badge === 'active' ? <span aria-hidden="true" className="rounded-full border border-accent bg-accent-surface px-1.5 py-0.5 text-[11px] font-semibold text-primary">{launcherSummary.activeCount}</span> : null}
          </>}
        </button>
        </Tooltip>
      ) : !hubOpen && hydrationState === 'loading' ? (
        // A bare span is role=generic, where ARIA 1.2 prohibits naming, so this seat
        // announced nothing while it loaded. Its one child is an aria-hidden sheen,
        // so role=img is what the element is — and that role permits the name.
        <span aria-label="Loading activity" className={`wait-quiet fixed z-cover inline-flex h-11 w-11 items-center justify-center rounded-floating border border-border floating-material text-muted shadow-xl shadow-black/30 [@media(pointer:fine)]:h-9 [@media(pointer:fine)]:w-9 ${automationJobsLauncherPositionClass(aiTreatmentVisible, hubOpen)}`} role="img"><span aria-hidden="true" className="relative h-4 w-4 overflow-hidden rounded bg-hover"><SkeletonSheen /></span></span>
      ) : null}
      {jobsOpen ? (
        <Suspense fallback={null}>
          <ActivityDialog recipeHistoryProjectId={recipeHistoryProjectId} exactTarget={jobsExactTarget} focusAttention={focusJobsAttention} onClearProjectScope={() => setRecipeHistoryProjectId(null)} onExactTargetResolved={onJobsExactTargetResolved} onOpenChange={onJobsOpenChange} onOpenProject={openJobProject} onOpenProjects={openProjects} onReturnFromTargetResults={returnFromTargetResults} open runner={runner} />
        </Suspense>
      ) : null}
    </div>
  );
}
