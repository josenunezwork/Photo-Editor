// @vitest-environment jsdom
import { AUTOMATION_JOBS_LAUNCHER_ROW_SEAT_CLASS } from '@/ui/canvas/overlay/canvasCornerSeats';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { AutomationJobRecord } from '@/lib/automation/project/jobs/index';

const jobsDialogLoad = vi.hoisted(() => ({ failuresLeft: 0 }));

vi.mock('@/ui/automation/jobs/AutomationJobsDialog', () => ({
  get AutomationJobsDialog() {
    if (jobsDialogLoad.failuresLeft > 0) {
      jobsDialogLoad.failuresLeft -= 1;
      throw new TypeError('Failed to fetch dynamically imported module: /assets/AutomationJobsDialog.js');
    }
    return () => createElement('div', { role: 'dialog', 'aria-label': 'Automation Jobs Loaded' });
  },
}));

vi.mock('@/ui/automation/aiTreatment/AiTreatmentRunOverlay', async (importActual) => ({
  ...(await importActual<Record<string, unknown>>()),
  AiTreatmentRunOverlay: () => createElement('div', { 'data-test-ai-treatment-overlay': 'true' }),
}));
vi.mock('@/automationRuntime/AutomationJobCoordinatorProvider', async (importActual) => ({
  ...(await importActual<Record<string, unknown>>()),
  useAutomationJobCoordinator: () => ({
    runner: { capability: { available: true }, latestPumpFailure: null },
    submitProjectBatch: vi.fn(),
  }),
}));

import {
  AUTOMATION_JOBS_LAUNCHER_BASE_CLASS,
  AutomationWorkspaceHost,
  automationJobsOpenRequest,
  automationJobsExactTargetMatches,
  hubActivityLine,
  HUB_FINISHED_RUN_WINDOW_MS,
  projectTargetDocumentIds,
  automationJobsFocusAttentionForSource,
  automationJobsLauncherSummary,
  automationJobsLauncherPositionClass,
} from './AutomationWorkspaceHost';
import { openJobProjectDestination } from '@/ui/automation/shared/automationWorkspaceNavigation';
import { automationJobsHealth } from '@/ui/automation/jobs/automationJobsHealth';
import { clearRunningProjectExport, publishRunningProjectExport } from '@/ui/projects/runningProjectExports';
import { ACTIVITY_COPY } from '@/ui/automation/jobs/automationJobsCopy';
import { PROJECT_METHOD_RUN_CONTROL_COPY } from '@/ui/projects/project-methods-lazy/projectMethodRunControlCopy';
import { LAZY_SURFACE_COPY } from '@/ui/layout/lazySurfaceCopy';
import { hubActivitySeatRef } from '@/ui/hub/hubActivitySeat';
import { recordProjectExportReceipt } from '@/lib/library/projectExportActivity';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useEditorStore } from '@/state/editorStore';

const healthyJobsInput = { fatalLoadUnavailable: false, mutationUnconfirmed: false, runnerUnavailable: false, runnerStopped: false, snapshotStale: false };
const healthyJobs = automationJobsHealth(healthyJobsInput);

function job(status: AutomationJobRecord['status']): AutomationJobRecord {
  const base = {
    schemaVersion: 1 as const,
    id: status,
    dedupeKey: status,
    createdAt: 1,
    updatedAt: 1,
    pinned: false,
    plan: {
      schemaVersion: 1 as const,
      kind: 'generic-v1' as const,
      recipeId: 'recipe',
      recipeVersion: '1',
      recipeSnapshot: { id: 'recipe', name: 'Recipe', description: 'Recipe', loop: 'social-variants' as const, tags: [], steps: [] },
      target: { kind: 'attachments' as const },
      parameters: {},
      attachments: [],
      steps: [],
    },
    attempts: [],
    steps: [],
    artifacts: [],
    control: { kind: 'none' as const },
    nextEventSequence: 0,
    fencingEpoch: 0,
  };
  if (status === 'running') return { ...base, status, lease: { ownerId: 'owner', fencingEpoch: 1, expiresAt: 2 }, outcome: null };
  if (status === 'succeeded') return { ...base, status, lease: null, outcome: { kind: 'succeeded', completedAt: 2 } };
  if (status === 'failed') return { ...base, status, lease: null, outcome: { kind: 'failed', completedAt: 2, error: 'Nope' } };
  if (status === 'cancelled') return { ...base, status, lease: null, outcome: { kind: 'cancelled', completedAt: 2, reason: null } };
  return { ...base, status, lease: null, outcome: null };
}

describe('openJobProjectDestination', () => {
  it('admits the bounded Agent Capability Jobs handoff without widening Project L tokens', () => {
    expect(automationJobsOpenRequest(new CustomEvent('open', { detail: { opener: 'agent-capability' } }))).toEqual({ kind: 'agent-capability' });
    expect(automationJobsOpenRequest(new CustomEvent('open', { detail: { opener: 'project-l', token: 'return-token' } }))).toEqual({ kind: 'project-l', token: 'return-token' });
    expect(automationJobsOpenRequest(new CustomEvent('open', { detail: { opener: 'project-l' } }))).toBeNull();
    expect(automationJobsOpenRequest(new CustomEvent('open', { detail: { opener: 'unknown', token: 'return-token' } }))).toBeNull();
    expect(automationJobsOpenRequest(new CustomEvent('open', { detail: { opener: 'recipe-history', projectId: 'catalogue' } }))).toEqual({ kind: 'recipe-history', projectId: 'catalogue' });
    expect(automationJobsOpenRequest(new CustomEvent('open', { detail: { opener: 'recipe-history' } }))).toBeNull();
    expect(automationJobsOpenRequest(new CustomEvent('open', { detail: { opener: 'job-critic', jobId: 'retired' } }))).toBeNull();
  });

  it('forwards a one-use exact target and clears it on a normal open', () => {
    const target = { jobId: 'job-7', requestToken: 'request-7' };
    expect(automationJobsExactTargetMatches(target, target)).toBe(true);
    expect(automationJobsExactTargetMatches(target, { ...target, requestToken: 'stale-request' })).toBe(false);
    expect(automationJobsExactTargetMatches(null, target)).toBe(false);
    const source = readFileSync(join(process.cwd(), 'src/automationRuntime/AutomationWorkspaceHost.tsx'), 'utf8');
    expect(source).toContain('requestToken: crypto.randomUUID()');
    expect(source).toContain('exactTarget={jobsExactTarget}');
    expect(source).toContain('onExactTargetResolved={onJobsExactTargetResolved}');
    expect(source).toContain('replaceJobsExactTarget(null);');
  });

  it('shows the loading seat as a quiet skeleton, not the app\'s only spinner, and keeps its name', () => {
    const source = readFileSync(join(process.cwd(), 'src/automationRuntime/AutomationWorkspaceHost.tsx'), 'utf8');
    expect(source).toContain('aria-label="Loading activity"');
    expect(source).toContain('h-11 w-11');
    expect(source).toContain('<span aria-label="Loading activity" className={`wait-quiet ');
    expect(source).toContain('<span aria-hidden="true" className="relative h-4 w-4 overflow-hidden rounded bg-hover"><SkeletonSheen /></span>');
    expect(source).not.toContain('animate-pulse');
    expect(source).not.toContain('Loader2');
    expect(source).not.toContain('animate-spin');
  });

  it('seats the Jobs launcher in the editor stage’s gutters, not the raw viewport corner', () => {
    expect(AUTOMATION_JOBS_LAUNCHER_BASE_CLASS).toContain('min-h-11');
    expect(AUTOMATION_JOBS_LAUNCHER_BASE_CLASS).toContain('floating-material');
    expect(AUTOMATION_JOBS_LAUNCHER_BASE_CLASS).not.toContain('bg-action');
    // Every inset is measured by AppShell: the right gutter subtracts whatever
    // right dock column the stage draws (the panel dock, or the Ask column),
    // so the launcher can no longer enter a dock, Ask, or the status row — and
    // the peek term lifts it with the phone strip, exactly as the canvas
    // overlays do. No raw `bottom-3`/`right-3` viewport seat survives.
    //
    // The coarse tier is the same seat re-measured for a touch pointer: the
    // view bar and the notification bell below both take the product's 44px
    // floor there, which moves the bell's top from 56px to 72px and this
    // button's own seat from 6.5rem to 8.25rem. Without it the launcher is
    // painted on the bell it is supposed to stack above.
    expect(automationJobsLauncherPositionClass(false)).toBe(
      'bottom-[calc(var(--editor-bottom-gutter,0px)+6.5rem+var(--agent-canvas-reply-peek-inset,0px))] right-[calc(var(--editor-right-gutter,0px)+0.75rem)] [@media(pointer:coarse)]:bottom-[calc(var(--editor-bottom-gutter,0px)+8.25rem+var(--agent-canvas-reply-peek-inset,0px))] ' + AUTOMATION_JOBS_LAUNCHER_ROW_SEAT_CLASS,
    );
    // Fine pointers: a 36 px capsule that joins the bottom row left of the bell; coarse keeps 44 px.
    expect(AUTOMATION_JOBS_LAUNCHER_BASE_CLASS).toContain('[@media(pointer:fine)]:h-9');
    expect(AUTOMATION_JOBS_LAUNCHER_BASE_CLASS).toContain('min-h-11');
    expect(AUTOMATION_JOBS_LAUNCHER_ROW_SEAT_CLASS).toContain('sm:[@media(pointer:fine)]:bottom-[calc(var(--editor-bottom-gutter,0px)+1px+0.75rem+');
    expect(AUTOMATION_JOBS_LAUNCHER_ROW_SEAT_CLASS).toContain('var(--canvas-view-bar-w,0px)+0.375rem+2.25rem+0.375rem)');
    expect(automationJobsLauncherPositionClass(true)).toBe(
      'right-[calc(var(--editor-right-gutter,0px)+0.75rem)] top-[calc(var(--topbar-h)+var(--optionsbar-h)+0.75rem)]',
    );
    for (const position of [automationJobsLauncherPositionClass(false), automationJobsLauncherPositionClass(true)]) {
      expect(position).toContain('var(--editor-right-gutter,0px)');
      expect(position).not.toMatch(/(^|\s)(bottom|top|right)-\d/);
    }
  });

  it('takes the plain corner in the Hub while honouring any open Ask column gutter', () => {
    // No canvas stack sits below it in the Hub, while `--editor-right-gutter` shifts
    // it clear of project-scoped Ask when Ask is open beside the Hub.
    expect(automationJobsLauncherPositionClass(false, true)).toBe(
      'bottom-3 right-[calc(var(--editor-right-gutter,0px)+0.75rem)] sm:bottom-4 sm:right-[calc(var(--editor-right-gutter,0px)+1rem)]',
    );
    expect(automationJobsLauncherPositionClass(true, true)).toBe(automationJobsLauncherPositionClass(true));
  });

  it('closes Jobs and Automate Project before routing and focusing the selected project', () => {
    const calls: string[] = [];
    openJobProjectDestination(
      'project-42',
      () => calls.push('close-jobs'),
      () => calls.push('close-workspace'),
      (projectId) => calls.push(`route:${projectId}`),
      (projectId) => calls.push(`focus:${projectId}`),
    );

    expect(calls).toEqual(['close-jobs', 'close-workspace', 'route:project-42', 'focus:project-42']);
  });
});

describe('AutomationWorkspaceHost mount', () => {
  afterEach(cleanup);

  it('mounts the transient AI treatment overlay inside the global automation host', () => {
    const { container } = render(createElement(AutomationWorkspaceHost));
    const host = container.querySelector('[data-automation-workspace-host="true"]');
    expect(host?.querySelector('[data-test-ai-treatment-overlay="true"]')).not.toBeNull();
  });
});

describe('automationJobsLauncherSummary', () => {
  it('focuses launcher warnings but keeps workspace View Jobs on operational progress', () => {
    expect(automationJobsFocusAttentionForSource('launcher', true, 0)).toBe(true);
    expect(automationJobsFocusAttentionForSource('launcher', false, 1)).toBe(true);
    expect(automationJobsFocusAttentionForSource('launcher', false, 0)).toBe(false);
    expect(automationJobsFocusAttentionForSource('workspace', true, 1)).toBe(false);
  });

  it('gives fatal local history loss precedence over attention and active work', () => {
    expect(automationJobsLauncherSummary([job('running'), job('failed')], automationJobsHealth({ ...healthyJobsInput, fatalLoadUnavailable: true }))).toMatchObject({
      activeCount: 1,
      attentionCount: 1,
      badge: 'fatal-load',
      ariaLabel: 'Open activity, local history unavailable',
    });
  });

  it('uses one health badge according to degraded-health precedence', () => {
    const allIssues = automationJobsHealth({ fatalLoadUnavailable: true, mutationUnconfirmed: true, runnerUnavailable: true, runnerStopped: true, snapshotStale: true });
    expect(automationJobsLauncherSummary([], allIssues)).toMatchObject({ badge: 'fatal-load', ariaLabel: 'Open activity, local history unavailable' });
    expect(automationJobsLauncherSummary([], automationJobsHealth({ fatalLoadUnavailable: false, mutationUnconfirmed: true, runnerUnavailable: true, runnerStopped: true, snapshotStale: true }))).toMatchObject({ badge: 'mutation-unconfirmed', ariaLabel: 'Open activity, last change not confirmed' });
    expect(automationJobsLauncherSummary([], automationJobsHealth({ fatalLoadUnavailable: false, mutationUnconfirmed: false, runnerUnavailable: true, runnerStopped: true, snapshotStale: true }))).toMatchObject({ badge: 'runner-unavailable', ariaLabel: 'Open activity, runner unavailable' });
    expect(automationJobsLauncherSummary([], automationJobsHealth({ fatalLoadUnavailable: false, mutationUnconfirmed: false, runnerUnavailable: false, runnerStopped: true, snapshotStale: true }))).toMatchObject({ badge: 'runner-stopped', ariaLabel: 'Open activity, runner needs attention' });
    expect(automationJobsLauncherSummary([], automationJobsHealth({ fatalLoadUnavailable: false, mutationUnconfirmed: false, runnerUnavailable: false, runnerStopped: false, snapshotStale: true }))).toMatchObject({ badge: 'snapshot-stale', ariaLabel: 'Open activity, local snapshot may be out of date' });
  });

  it('surfaces attention before active work using the Jobs section contract', () => {
    const uncertainCancellation = job('cancelled');
    uncertainCancellation.steps = [{ id: 'export', label: 'Export', sideEffect: 'external', status: 'uncertain', startedAt: 1, endedAt: 2, error: 'Confirmation unavailable' }];

    expect(automationJobsLauncherSummary([job('queued'), job('paused'), uncertainCancellation], healthyJobs)).toMatchObject({
      activeCount: 1,
      attentionCount: 2,
      badge: 'attention',
      ariaLabel: 'Open activity, 2 need you',
    });
    expect(automationJobsLauncherSummary([job('failed')], healthyJobs).ariaLabel).toBe('Open activity, 1 needs you');
  });

  it('retains the active badge when no record needs attention', () => {
    expect(automationJobsLauncherSummary([job('queued'), job('running')], healthyJobs)).toMatchObject({
      activeCount: 2,
      attentionCount: 0,
      badge: 'active',
      ariaLabel: 'Open activity, 2 active',
    });
  });

  it('counts reviewed resumable work as active so it remains discoverable', () => {
    const paused = job('paused');
    paused.plan = { ...paused.plan, kind: 'project-batch-v1', target: { kind: 'project', projectId: 'project' } };
    paused.batchSummary = { total: 2, completed: 1, processed: 1, skipped: 0, exported: 1, nextOrdinal: 1, activeOrdinal: null, activeTimeMs: null, resumeSafety: 'safe' };
    paused.attentionReviewedAt = 3;
    expect(automationJobsLauncherSummary([paused], healthyJobs)).toMatchObject({ activeCount: 1, badge: 'active' });
  });

  it('does not count a durably reviewed attention condition in the launcher badge', () => {
    const reviewedFailure = job('failed');
    reviewedFailure.attentionReviewedAt = 3;

    expect(automationJobsLauncherSummary([reviewedFailure], healthyJobs)).toMatchObject({
      activeCount: 0,
      attentionCount: 0,
      badge: null,
      ariaLabel: 'Open activity',
    });
  });

  it('has no badge for an empty history', () => {
    expect(automationJobsLauncherSummary([], healthyJobs)).toEqual({
      activeCount: 0,
      attentionCount: 0,
      badge: null,
      ariaLabel: 'Open activity',
    });
  });
});

it('routes a skipped-photo request to the exact job results', () => {
  expect(automationJobsOpenRequest(new CustomEvent('open', { detail: { opener: 'job-results', jobId: 'partial' } })))
    .toEqual({ kind: 'job-results', jobId: 'partial' });
  expect(automationJobsOpenRequest(new CustomEvent('open', { detail: { opener: 'job-results' } }))).toBeNull();
});

describe('Hub Activity', () => {
  it('has no corner launcher for an empty or completed history', () => {
    expect(hubActivityLine([])).toBeNull();
    expect(hubActivityLine([job('succeeded'), job('cancelled')])).toBeNull();
  });

  it('describes the look being applied and the count of photos already processed', () => {
    const look = job('running');
    look.plan = { ...look.plan, kind: 'project-method-v1', recipeSnapshot: { ...look.plan.recipeSnapshot, name: 'White Catalogue' } };
    look.batchSummary = { total: 10, completed: 4, processed: 3, skipped: 1, exported: 0, nextOrdinal: 4, activeOrdinal: 4, activeTimeMs: null, resumeSafety: 'safe' };
    expect(hubActivityLine([look])).toBe('Applying 4 of 10 · White Catalogue');
  });

  it('uses Review’s paused label for a Look and keeps any saved progress count', () => {
    const look = job('paused');
    look.plan = { ...look.plan, kind: 'project-method-v1', recipeSnapshot: { ...look.plan.recipeSnapshot, name: 'White Catalogue' } };

    expect(hubActivityLine([look])).toBe(PROJECT_METHOD_RUN_CONTROL_COPY.paused);

    look.batchSummary = { total: 10, completed: 4, processed: 3, skipped: 1, exported: 0, nextOrdinal: 4, activeOrdinal: null, activeTimeMs: null, resumeSafety: 'safe' };
    expect(hubActivityLine([look])).toBe(`${PROJECT_METHOD_RUN_CONTROL_COPY.paused} · 4 of 10 · White Catalogue`);
  });

  it.each([
    ['queued', 'White Catalogue is waiting'],
    ['failed', 'White Catalogue failed'],
    ['interrupted', 'White Catalogue interrupted'],
  ] as const)('keeps the %s Look status distinct from paused', (status, expected) => {
    const look = job(status);
    look.plan = { ...look.plan, kind: 'project-method-v1', recipeSnapshot: { ...look.plan.recipeSnapshot, name: 'White Catalogue' } };
    expect(hubActivityLine([look])).toBe(expected);
  });

  it.each([
    ['failed', 'Failed · 3 of 12 · Look'],
    ['interrupted', 'Interrupted · 3 of 12 · Look'],
    ['cancelled', 'Stopped · 3 of 12 · Look'],
  ] as const)('names a %s Look run by what happened to it', (status, expected) => {
    expect(ACTIVITY_COPY.progress(status, 'Look', { completed: 3, total: 12 })).toBe(expected);
  });

  it('keeps a resumable recipe visible after its warning is acknowledged', () => {
    const recipe = job('paused');
    recipe.attentionReviewedAt = 3;
    recipe.batchSummary = { total: 20, completed: 6, processed: 6, skipped: 0, exported: 0, nextOrdinal: 6, activeOrdinal: null, activeTimeMs: null, resumeSafety: 'safe' };
    expect(hubActivityLine([recipe])).toBe('Recorded steps stopped · 6 of 20');
  });

  function finishedLook(status: 'succeeded' | 'cancelled', updatedAt: number): AutomationJobRecord {
    const look = job(status);
    look.updatedAt = updatedAt;
    look.outcome = status === 'succeeded' ? { kind: status, completedAt: updatedAt } : { kind: status, completedAt: updatedAt, reason: null };
    look.plan = { ...look.plan, kind: 'project-method-v1', recipeSnapshot: { ...look.plan.recipeSnapshot, name: 'Clean White' } };
    look.batchSummary = { total: 12, completed: 12, processed: 9, skipped: 3, needsCheck: 3, exported: 0, nextOrdinal: 12, activeOrdinal: null, activeTimeMs: null, resumeSafety: 'safe' };
    return look;
  }

  it('names a Look that finished within the last hour, then lets it go', () => {
    const finishedAt = 10_000_000;
    const look = finishedLook('succeeded', finishedAt);
    expect(hubActivityLine([look], finishedAt)).toBe('9 done · 3 need you · Clean White');
    expect(hubActivityLine([look], finishedAt + HUB_FINISHED_RUN_WINDOW_MS)).toBe('9 done · 3 need you · Clean White');
    expect(hubActivityLine([look], finishedAt + HUB_FINISHED_RUN_WINDOW_MS + 1)).toBeNull();
    expect(HUB_FINISHED_RUN_WINDOW_MS).toBe(60 * 60 * 1000);
  });

  it('names a Look that finished after the Hub clock last ticked', () => {
    const look = finishedLook('succeeded', 10_030_000);
    expect(hubActivityLine([look], 10_000_000)).toBe('9 done · 3 need you · Clean White');
  });

  it('shows the newest finished Look, and work in progress before any finished one', () => {
    const older = finishedLook('succeeded', 1_000);
    const newer = finishedLook('cancelled', 2_000);
    newer.id = 'newer';
    newer.plan = { ...newer.plan, recipeSnapshot: { ...newer.plan.recipeSnapshot, name: 'Soft Grey' } };
    expect(hubActivityLine([older, newer], 3_000)).toBe('Stopped · 9 done · 3 need you · Soft Grey');

    const running = job('running');
    running.batchSummary = { total: 10, completed: 4, processed: 3, skipped: 1, exported: 0, nextOrdinal: 4, activeOrdinal: 4, activeTimeMs: null, resumeSafety: 'safe' };
    expect(hubActivityLine([older, running], 3_000)).toBe('Applying 4 of 10');
  });

  it('counts everything going on instead of naming only one of it', () => {
    const running = job('running');
    running.batchSummary = { total: 10, completed: 4, processed: 3, skipped: 1, exported: 0, nextOrdinal: 4, activeOrdinal: 4, activeTimeMs: null, resumeSafety: 'safe' };
    const exporting = { id: 'export', projectId: 'p', projectCreatedAt: 1, processed: 23, total: 60, stopping: false, stop: () => undefined };
    expect(hubActivityLine([], 0, [exporting])).toBe('Exporting 23 of 60');
    expect(hubActivityLine([running, job('failed')])).toBe('Applying 4 of 10 · 1 run needs you');
    expect(hubActivityLine([job('failed'), job('queued')], 0, [exporting])).toBe('Exporting 23 of 60 · 1 run needs you · 1 queued');
    expect(hubActivityLine([running, job('queued')], 0, [exporting])).toBe('2 running · 1 queued');
    expect(automationJobsLauncherSummary([running], healthyJobs, 1)).toMatchObject({ activeCount: 2, ariaLabel: 'Open activity, 2 active' });
  });

  it('says what a stopped Look never reached, and stops asking about resolved photos', () => {
    const look = finishedLook('cancelled', 1_000);
    look.batchSummary = { ...look.batchSummary!, total: 20 };
    expect(hubActivityLine([look], 1_000, [], 0)).toBe('Stopped · 9 done · 3 resolved · 8 not reached · Clean White');
  });

  it('keeps Activity reachable in the Hub when there is only an export', () => {
    const priorHubOpen = useEditorStore.getState().hubOpen;
    const priorJobs = useAutomationJobsStore.getState().jobs;
    try {
      useEditorStore.setState({ hubOpen: true });
      useAutomationJobsStore.setState({ jobs: [] });
      const { container } = render(createElement(AutomationWorkspaceHost));
      const launcher = () => container.querySelector('[data-automation-jobs-launcher]');
      expect(launcher()).toBeNull();
      act(() => publishRunningProjectExport({ id: 'export', projectId: 'p', projectCreatedAt: 1, processed: 23, total: 60, stopping: false, stop: () => undefined }));
      expect(launcher()?.textContent).toContain('Exporting 23 of 60');
      act(() => clearRunningProjectExport('export'));
      expect(launcher()).toBeNull();
      act(() => recordProjectExportReceipt({ id: 'export', projectId: 'p', projectCreatedAt: 1, at: Date.now(), delivery: 'zip', total: 60, requested: 60, failed: 0, unrequested: 0, outcome: 'completed' }));
      expect(launcher()?.textContent).toBe(ACTIVITY_COPY.title);
    } finally {
      clearRunningProjectExport('export');
      localStorage.clear();
      useEditorStore.setState({ hubOpen: priorHubOpen });
      useAutomationJobsStore.setState({ jobs: priorJobs });
    }
  });

  it('leaves finished recipe runs off the corner even within the hour', () => {
    const recipe = job('succeeded');
    recipe.updatedAt = 5_000;
    expect(hubActivityLine([recipe], 5_000)).toBeNull();
  });

  it('drops the finished Look from the rendered Hub corner once its hour is up', () => {
    vi.useFakeTimers();
    const priorHubOpen = useEditorStore.getState().hubOpen;
    const priorJobs = useAutomationJobsStore.getState().jobs;
    try {
      const start = 50_000_000;
      vi.setSystemTime(start);
      useEditorStore.setState({ hubOpen: true });
      useAutomationJobsStore.setState({ jobs: [finishedLook('succeeded', start - HUB_FINISHED_RUN_WINDOW_MS + 30_000)] });
      const { container } = render(createElement(AutomationWorkspaceHost));
      expect(container.querySelector('#hub-activity-progress')?.textContent).toBe('9 done · 3 need you · Clean White');
      act(() => { vi.advanceTimersByTime(60_000); });
      expect(container.querySelector('#hub-activity-progress')).toBeNull();
      expect(container.querySelector('[data-automation-jobs-launcher]')?.textContent).toBe(ACTIVITY_COPY.title);
    } finally {
      vi.useRealTimers();
      useEditorStore.setState({ hubOpen: priorHubOpen });
      useAutomationJobsStore.setState({ jobs: priorJobs });
    }
  });

  it('keeps a quiet Activity launcher visible on Hub when completed jobs exist and hides it when empty', () => {
    const priorHubOpen = useEditorStore.getState().hubOpen;
    const priorJobs = useAutomationJobsStore.getState().jobs;
    try {
      useEditorStore.setState({ hubOpen: true });
      useAutomationJobsStore.setState({ jobs: [] });
      const { container, rerender } = render(createElement(AutomationWorkspaceHost));
      expect(container.querySelector('[data-automation-jobs-launcher]')).toBeNull();

      useAutomationJobsStore.setState({ jobs: [job('succeeded')] });
      rerender(createElement(AutomationWorkspaceHost));
      const launcher = container.querySelector<HTMLButtonElement>('[data-automation-jobs-launcher]');
      expect(launcher).not.toBeNull();
      expect(launcher?.getAttribute('aria-label')).toBe(ACTIVITY_COPY.open);
      expect(launcher?.textContent).toBe(ACTIVITY_COPY.title);
      expect(launcher?.getAttribute('aria-describedby')).toBeNull();
    } finally {
      useEditorStore.setState({ hubOpen: priorHubOpen });
      useAutomationJobsStore.setState({ jobs: priorJobs });
    }
  });

  it('docks in the Hub rail while the rail is on screen, and returns to the corner when it is not', () => {
    const priorHubOpen = useEditorStore.getState().hubOpen;
    const priorJobs = useAutomationJobsStore.getState().jobs;
    const seat = document.createElement('div');
    document.body.append(seat);
    seat.getClientRects = () => [new DOMRect(0, 0, 168, 40)] as unknown as DOMRectList;
    try {
      useEditorStore.setState({ hubOpen: true });
      useAutomationJobsStore.setState({ jobs: [job('succeeded')] });
      const { container } = render(createElement(AutomationWorkspaceHost));
      expect(container.querySelector('[data-automation-jobs-launcher="true"]')).not.toBeNull();
      act(() => hubActivitySeatRef(seat));
      expect(container.querySelector('[data-automation-jobs-launcher]')).toBeNull();
      const docked = seat.querySelector<HTMLButtonElement>('[data-automation-jobs-launcher]')!;
      expect(docked.getAttribute('aria-label')).toBe(ACTIVITY_COPY.open);
      expect(docked.className).not.toMatch(/(^|\s)(fixed|absolute)(\s|$)/);
      act(() => hubActivitySeatRef(null));
      expect(container.querySelector('[data-automation-jobs-launcher="true"]')).not.toBeNull();
    } finally {
      act(() => hubActivitySeatRef(null));
      seat.remove();
      useEditorStore.setState({ hubOpen: priorHubOpen });
      useAutomationJobsStore.setState({ jobs: priorJobs });
    }
  });

  it('names the icon-only launcher in the editor with a tooltip, and leaves the printed name alone in Projects', async () => {
    const priorHubOpen = useEditorStore.getState().hubOpen;
    const priorJobs = useAutomationJobsStore.getState().jobs;
    try {
      useEditorStore.setState({ hubOpen: false });
      useAutomationJobsStore.setState({ jobs: [job('succeeded')] });
      const { container } = render(createElement(AutomationWorkspaceHost));
      const launcher = () => container.querySelector<HTMLButtonElement>('[data-automation-jobs-launcher]')!;
      // One glyph for Activity in both places.
      expect(launcher().querySelector('svg')?.getAttribute('class')).toContain('lucide-activity');
      fireEvent.focus(launcher());
      expect((await screen.findByRole('tooltip')).textContent).toBe(ACTIVITY_COPY.title);
      act(() => useEditorStore.setState({ hubOpen: true }));
      expect(screen.queryByRole('tooltip')).toBeNull();
      expect(launcher().querySelector('svg')?.getAttribute('class')).toContain('lucide-activity');
    } finally {
      useEditorStore.setState({ hubOpen: priorHubOpen });
      useAutomationJobsStore.setState({ jobs: priorJobs });
    }
  });

  it('resolves only the matching ordinals when isolating target results in a project', () => {
    const batch = job('succeeded');
    batch.plan = {
      ...batch.plan,
      kind: 'project-batch-v1',
      target: { kind: 'project', projectId: 'project-1', projectName: 'Catalogue' },
      attachments: [
        { kind: 'project-document', id: 'a', projectId: 'project-1', documentRefId: 'doc-0', name: '0.jpg' },
        { kind: 'project-document', id: 'b', projectId: 'project-1', documentRefId: 'doc-1', name: '1.jpg' },
        { kind: 'project-document', id: 'c', projectId: 'project-1', documentRefId: 'doc-2', name: '2.jpg' },
      ],
    };
    expect(projectTargetDocumentIds(batch, [1, 2])).toEqual(['doc-1', 'doc-2']);
    expect(projectTargetDocumentIds(batch)).toEqual(['doc-0', 'doc-1', 'doc-2']);
  });

  it('contains a failed AutomationJobsDialog chunk load in its own dialog boundary and retries cleanly', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const priorHubOpen = useEditorStore.getState().hubOpen;
    const priorJobs = useAutomationJobsStore.getState().jobs;
    jobsDialogLoad.failuresLeft = 1;
    try {
      useEditorStore.setState({ hubOpen: false });
      useAutomationJobsStore.setState({ jobs: [job('succeeded')] });
      const { container } = render(createElement(AutomationWorkspaceHost));
      const launcher = container.querySelector<HTMLButtonElement>('[data-automation-jobs-launcher]');
      expect(launcher).not.toBeNull();

      fireEvent.click(launcher!);
      expect((await screen.findByRole('alert')).textContent).toBe(LAZY_SURFACE_COPY.message('Activity'));
      // The host stays mounted behind the contained dialog failure.
      expect(container.querySelector('[data-automation-workspace-host="true"]')).not.toBeNull();

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: LAZY_SURFACE_COPY.retry }));
      });
      expect(await screen.findByRole('dialog', { name: 'Automation Jobs Loaded' })).toBeTruthy();
      expect(screen.queryByRole('alert')).toBeNull();
    } finally {
      jobsDialogLoad.failuresLeft = 0;
      useEditorStore.setState({ hubOpen: priorHubOpen });
      useAutomationJobsStore.setState({ jobs: priorJobs });
      vi.restoreAllMocks();
    }
  });
});
