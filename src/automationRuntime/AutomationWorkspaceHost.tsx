import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';

import { BriefcaseBusiness, Loader2 } from 'lucide-react';

import { agentWorkspaceUsesSheet, useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { openProjectHub } from '@/lib/shell/projectHub';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';

import { useAutomationJobCoordinator } from '@/automationRuntime/AutomationJobCoordinatorProvider';
import { automationJobsHealth, type AutomationJobsHealth } from '@/ui/automation/jobs/automationJobsHealth';
import { AiTreatmentRunOverlay } from '@/ui/automation/aiTreatment/AiTreatmentRunOverlay';
import { automationJobSections } from '@/ui/automation/jobs/automationJobsViewModel';
import { openJobProjectDestination } from '@/ui/automation/shared/automationWorkspaceNavigation';

export const AUTOMATION_JOBS_LAUNCHER_BASE_CLASS = 'focus-ring fixed z-40 inline-flex min-h-11 items-center gap-2 rounded border border-border bg-panel-raised px-3 text-[12px] font-medium text-primary shadow-xl shadow-black/30 transition-colors hover:bg-hover';

/** What decides whether Ask, rather than the canvas, owns the lower-right corner. */
export interface AutomationJobsLauncherBandInputV1 {
  readonly workspaceOpen: boolean;
  readonly surface: 'legacy' | 'ask';
  readonly editorPanelsVisible: boolean;
  readonly narrowViewport: boolean;
  readonly hubOpen: boolean;
  readonly zenMode: boolean;
}

/**
 * True while the Ask column occupies the app's lower-right corner.
 *
 * Only the DESKTOP COLUMN counts. Below the 899 px agent breakpoint Ask is a
 * `z-50` modal sheet: it already stands over this `z-40` launcher, so nothing
 * of Ask's is covered and moving the launcher would only take it somewhere else
 * behind the same sheet. Hub, Zen and the restored editor panels all hand the
 * column back, so none of them holds the corner either.
 */
export function automationJobsLauncherAskColumnBandV1(input: AutomationJobsLauncherBandInputV1): boolean {
  return input.workspaceOpen && input.surface === 'ask' && !input.editorPanelsVisible
    && !input.narrowViewport && !input.hubOpen && !input.zenMode;
}

/**
 * A live treatment surface owns the lower corner for progress and its canary
 * comparison. Keep Jobs available, but move it to the opposite edge until the
 * run is dismissed so neither phone nor desktop controls cover that feedback.
 *
 * CP1 §3 / §12 — the Ask column owns that same corner, and it puts its SUBMIT
 * there. Measured in Chromium on 2026-09-06 at 1440 × 900 and 900 × 900:
 * `document.elementFromPoint` at the send control's own centre returned this
 * launcher, so the composer's primary action could not be pressed at either
 * laptop height. Ask yields nothing here — the launcher takes the same upper
 * escape it already takes for a live treatment, which is the one corner that is
 * free of controls at every width (the top bar's rightmost seat is the
 * read-only document chip, and the column itself starts below the options bar,
 * so this escape never depends on how wide the person has dragged Ask).
 */
export function automationJobsLauncherPositionClass(aiTreatmentVisible: boolean, askColumnBand = false): string {
  return aiTreatmentVisible || askColumnBand
    ? 'top-3 right-3 sm:top-4 sm:right-4'
    : 'bottom-3 right-3 sm:bottom-4 sm:right-4';
}

/**
 * Mirrors AppShell's own agent presentation reading — both axes (R72/R95); presentation only.
 * The band this feeds is owed only while Ask is the desktop column; a sheet chosen for a short
 * viewport covers the corner exactly as one chosen for a narrow viewport does.
 */
function useAgentSheetViewport(): boolean {
  const [sheet, setSheet] = useState(
    () => typeof window !== 'undefined' && agentWorkspaceUsesSheet(window.innerWidth, window.innerHeight),
  );
  useEffect(() => {
    const update = () => setSheet(agentWorkspaceUsesSheet(window.innerWidth, window.innerHeight));
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  return sheet;
}

function useAutomationJobsLauncherAskColumnBand(): boolean {
  const workspaceOpen = useAgentWorkspaceStore((state) => state.open);
  const surface = useAgentWorkspaceStore((state) => state.surface);
  const editorPanelsVisible = useAgentWorkspaceStore((state) => state.editorPanelsVisible);
  const hubOpen = useEditorStore((state) => state.hubOpen);
  const zenMode = useEditorStore((state) => state.zenMode);
  const narrowViewport = useAgentSheetViewport();
  return automationJobsLauncherAskColumnBandV1({
    editorPanelsVisible, hubOpen, narrowViewport, surface, workspaceOpen, zenMode,
  });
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
 * rather than reinterpreting persisted status or recovery metadata here.
 */
export function automationJobsLauncherSummary(
  jobs: Parameters<typeof automationJobSections>[0],
  health: AutomationJobsHealth,
): AutomationJobsLauncherSummary {
  const sections = automationJobSections(jobs);
  const activeCount = sections
    .filter((section) => section.id === 'running' || section.id === 'queued' || section.id === 'saved')
    .reduce((total, section) => total + section.jobs.length, 0);
  const attentionCount = sections.find((section) => section.id === 'attention')?.jobs.length ?? 0;

  switch (health.primaryIssue) {
    case 'fatal-load':
      return { activeCount, attentionCount, badge: 'fatal-load', ariaLabel: 'Open automation jobs, local history unavailable' };
    case 'mutation-unconfirmed':
      return { activeCount, attentionCount, badge: 'mutation-unconfirmed', ariaLabel: 'Open automation jobs, last change not confirmed' };
    case 'runner-unavailable':
      return { activeCount, attentionCount, badge: 'runner-unavailable', ariaLabel: 'Open automation jobs, runner unavailable' };
    case 'runner-stopped':
      return { activeCount, attentionCount, badge: 'runner-stopped', ariaLabel: 'Open automation jobs, runner needs attention' };
    case 'snapshot-stale':
      return { activeCount, attentionCount, badge: 'snapshot-stale', ariaLabel: 'Open automation jobs, local snapshot may be out of date' };
  }
  if (attentionCount > 0) {
    return {
      activeCount,
      attentionCount,
      badge: 'attention',
      ariaLabel: `Open automation jobs, ${attentionCount} ${attentionCount === 1 ? 'needs' : 'need'} attention`,
    };
  }
  if (activeCount > 0) {
    return { activeCount, attentionCount, badge: 'active', ariaLabel: `Open automation jobs, ${activeCount} active` };
  }
  return { activeCount, attentionCount, badge: null, ariaLabel: 'Open automation jobs' };
}

const ProjectAutomationWorkspace = lazy(async () => ({
  default: (await import('@/ui/automation/projectMission/ProjectAutomationWorkspace')).ProjectAutomationWorkspace,
}));
const AutomationJobsDialog = lazy(async () => ({
  default: (await import('@/ui/automation/jobs/AutomationJobsDialog')).AutomationJobsDialog,
}));

type JobsFocusReturn =
  | { readonly kind: 'launcher' }
  | { readonly kind: 'workspace'; readonly element: HTMLElement }
  | { readonly kind: 'project-l'; readonly token: string };

export type AutomationJobsOpenRequest =
  | { readonly kind: 'agent-capability' }
  /** CR8 — a session pixel-check notification opening its exact named record. */
  | { readonly kind: 'job-critic'; readonly jobId: string }
  | { readonly kind: 'project-l'; readonly token: string };

export function automationJobsOpenRequest(event: Event): AutomationJobsOpenRequest | null {
  if (!(event instanceof CustomEvent)) return null;
  const detail = event.detail;
  if (!detail || typeof detail !== 'object') return null;
  const opener = (detail as { opener?: unknown }).opener;
  if (opener === 'agent-capability') return { kind: 'agent-capability' };
  if (opener === 'job-critic') {
    const jobId = (detail as { jobId?: unknown }).jobId;
    return typeof jobId === 'string' && jobId.length > 0 ? { kind: 'job-critic', jobId } : null;
  }
  const token = (detail as { token?: unknown }).token;
  return opener === 'project-l' && typeof token === 'string' && token.length > 0
    ? { kind: 'project-l', token }
    : null;
}

function focusProjectAutomationTrigger(): void {
  window.requestAnimationFrame(() => {
    document.querySelector<HTMLButtonElement>('[data-project-automation-open]')?.focus();
  });
}

function focusProjectDestination(projectId: string): void {
  window.requestAnimationFrame(() => {
    window.requestAnimationFrame(() => {
      document.querySelector<HTMLInputElement>(`[data-project-detail="${CSS.escape(projectId)}"] [data-project-detail-title]`)?.focus({ preventScroll: true });
    });
  });
}

/**
 * Global host for project automation. It deliberately lives above CanvasView:
 * the batch runner opens disposable document tabs and must never unmount the
 * planning dialog or lose its project-route return target.
 */
export function AutomationWorkspaceHost() {
  const projectId = useLibraryStore((state) => state.projectAutomationProjectId);
  const closeProjectAutomation = useLibraryStore((state) => state.closeProjectAutomation);
  const { runAiTreatmentCanary, runner, submitProjectBatch } = useAutomationJobCoordinator();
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
  const launcherSummary = automationJobsLauncherSummary(jobs, health);
  const hasHistory = jobs.length > 0;
  const [jobsOpen, setJobsOpen] = useState(false);
  const [focusJobsAttention, setFocusJobsAttention] = useState(false);
  const [aiTreatmentVisible, setAiTreatmentVisible] = useState(false);
  const askColumnBand = useAutomationJobsLauncherAskColumnBand();
  const jobsLauncherRef = useRef<HTMLButtonElement | null>(null);
  const jobsFocusReturnRef = useRef<JobsFocusReturn | null>(null);

  const closeWorkspace = useCallback(() => {
    const returnProjectId = projectId;
    closeProjectAutomation();
    if (returnProjectId) {
      openProjectHub({ section: 'projects', projectId: returnProjectId });
      focusProjectAutomationTrigger();
    }
  }, [closeProjectAutomation, projectId]);

  const openLauncherJobs = useCallback(() => {
    jobsFocusReturnRef.current = { kind: 'launcher' };
    setFocusJobsAttention(automationJobsFocusAttentionForSource('launcher', health.issues.length > 0, launcherSummary.attentionCount));
    setJobsOpen(true);
  }, [health.issues.length, launcherSummary.attentionCount]);
  const openWorkspaceJobs = useCallback(() => {
    const activeElement = document.activeElement;
    jobsFocusReturnRef.current = activeElement instanceof HTMLElement
      ? { kind: 'workspace', element: activeElement }
      : null;
    setFocusJobsAttention(automationJobsFocusAttentionForSource('workspace', health.issues.length > 0, launcherSummary.attentionCount));
    setJobsOpen(true);
  }, [health.issues.length, launcherSummary.attentionCount]);
  const onJobsOpenChange = useCallback((nextOpen: boolean) => {
    setJobsOpen(nextOpen);
    if (!nextOpen) {
      setFocusJobsAttention(false);
      const returnTarget = jobsFocusReturnRef.current;
      jobsFocusReturnRef.current = null;
      window.requestAnimationFrame(() => {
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
        jobsLauncherRef.current?.focus({ preventScroll: true });
      });
    }
  }, []);
  useEffect(() => {
    const openFromReviewedSurface = (event: Event) => {
      const request = automationJobsOpenRequest(event);
      if (!request) return;
      if (request.kind === 'project-l') {
        jobsFocusReturnRef.current = request;
      } else {
        const goal = document.getElementById('agent-run-goal');
        jobsFocusReturnRef.current = goal
          ? { kind: 'workspace', element: goal }
          : { kind: 'launcher' };
      }
      if (request.kind === 'job-critic') {
        // Opening the named record consumes its session notification. The
        // durable digest stays in Jobs; nothing about the job's state moves.
        void import('@/lib/automation/agent/review/agentReviewInboxChannel')
          .then((module) => module.consumeAutomationJobCriticNotificationsV1(request.jobId))
          .catch(() => undefined);
      }
      setFocusJobsAttention(false);
      setJobsOpen(true);
    };
    window.addEventListener('gimpshop:open-automation-jobs', openFromReviewedSurface);
    return () => window.removeEventListener('gimpshop:open-automation-jobs', openFromReviewedSurface);
  }, []);
  const openJobProject = useCallback((projectId: string) => {
    openJobProjectDestination(
      projectId,
      () => setJobsOpen(false),
      closeProjectAutomation,
      (targetProjectId) => openProjectHub({ section: 'projects', projectId: targetProjectId }),
      focusProjectDestination,
    );
  }, [closeProjectAutomation]);
  const openProjects = useCallback(() => {
    setJobsOpen(false);
    closeProjectAutomation();
    // Explicit null clears a stale project detail selection; omission would
    // preserve it and let adaptive Hub routing fall back to Start.
    openProjectHub({ section: 'projects', projectId: null });
    let frames = 3;
    const focusProjectsEntry = () => {
      const destination = document.querySelector<HTMLElement>('[data-project-create], [data-project-create-first], [data-start-projects-cta] button');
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
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              focusProjectAutomationTrigger();
            }}
            onOpenJobs={openWorkspaceJobs}
            onRunCanary={runAiTreatmentCanary}
            onSubmit={submitProjectBatch}
            projectId={projectId}
          />
        </Suspense>
      ) : null}
      {hasHistory || hydrationState === 'ready' || hydrationState === 'error' ? (
        <button
          aria-label={launcherSummary.ariaLabel}
          className={`${AUTOMATION_JOBS_LAUNCHER_BASE_CLASS} ${automationJobsLauncherPositionClass(aiTreatmentVisible, askColumnBand)}`}
          data-automation-jobs-launcher="true"
          onClick={openLauncherJobs}
          ref={jobsLauncherRef}
          type="button"
        >
          <BriefcaseBusiness aria-hidden="true" className="h-4 w-4 text-accent" />
          <span>Jobs</span>
          {launcherSummary.badge === 'fatal-load' ? <span aria-hidden="true" className="rounded-full border border-danger bg-danger-surface px-1.5 py-0.5 text-[10px] font-semibold text-primary">!</span> : null}
          {launcherSummary.badge === 'mutation-unconfirmed' || launcherSummary.badge === 'runner-unavailable' || launcherSummary.badge === 'runner-stopped' || launcherSummary.badge === 'snapshot-stale' ? <span aria-hidden="true" className="rounded-full border border-warn-border bg-warn-surface px-1.5 py-0.5 text-[10px] font-semibold text-primary">!</span> : null}
          {launcherSummary.badge === 'attention' ? <span aria-hidden="true" className="rounded-full border border-warn-border bg-warn-surface px-1.5 py-0.5 text-[10px] font-semibold text-primary">{launcherSummary.attentionCount}</span> : null}
          {launcherSummary.badge === 'active' ? <span aria-hidden="true" className="rounded-full border border-accent bg-accent-surface px-1.5 py-0.5 text-[10px] font-semibold text-primary">{launcherSummary.activeCount}</span> : null}
        </button>
      ) : hydrationState === 'loading' ? (
        <span aria-label="Loading automation jobs" className={`fixed z-40 inline-flex h-11 w-11 items-center justify-center rounded border border-border bg-panel-raised text-muted shadow-xl shadow-black/30 ${automationJobsLauncherPositionClass(aiTreatmentVisible, askColumnBand)}`}><Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /></span>
      ) : null}
      {jobsOpen ? (
        <Suspense fallback={null}>
          <AutomationJobsDialog focusAttention={focusJobsAttention} onOpenChange={onJobsOpenChange} onOpenProject={openJobProject} onOpenProjects={openProjects} open runner={runner} />
        </Suspense>
      ) : null}
    </div>
  );
}
