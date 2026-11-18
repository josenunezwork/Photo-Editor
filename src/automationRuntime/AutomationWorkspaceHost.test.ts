import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { AutomationJobRecord } from '@/lib/automation/project/jobs/index';

import {
  AUTOMATION_JOBS_LAUNCHER_BASE_CLASS,
  automationJobsOpenRequest,
  automationJobsExactTargetMatches,
  automationJobsReviewReturnTarget,
  automationJobsFocusAttentionForSource,
  automationJobsLauncherSummary,
  automationJobsLauncherPositionClass,
} from './AutomationWorkspaceHost';
import { openJobProjectDestination } from '@/ui/automation/shared/automationWorkspaceNavigation';
import { AiTreatmentRunOverlay } from '@/ui/automation/aiTreatment/AiTreatmentRunOverlay';
import { automationJobsHealth } from '@/ui/automation/jobs/automationJobsHealth';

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
    // CR8 — the session pixel-check notification names its exact record, and
    // a request without a usable job id is refused rather than opening Jobs
    // with nothing selected.
    expect(automationJobsOpenRequest(new CustomEvent('open', { detail: { opener: 'job-critic', jobId: 'job-7' } }))).toEqual({ kind: 'job-critic', jobId: 'job-7' });
    expect(automationJobsOpenRequest(new CustomEvent('open', { detail: { opener: 'job-critic' } }))).toBeNull();
    expect(automationJobsOpenRequest(new CustomEvent('open', { detail: { opener: 'job-critic', jobId: '' } }))).toBeNull();
    expect(automationJobsOpenRequest(new CustomEvent('open', { detail: { opener: 'job-critic', jobId: 7 } }))).toBeNull();
  });

  it('returns exact Review opens to their visible opener, then a surviving Review rail before Jobs', () => {
    const node = (isConnected: boolean) => ({ isConnected } as HTMLElement);
    const opener = node(true);
    const desktopReview = node(true);
    const mobileReview = node(true);
    const visible = new Set([opener, mobileReview]);
    const isVisible = (element: HTMLElement) => visible.has(element);

    expect(automationJobsReviewReturnTarget(opener, [desktopReview, mobileReview], isVisible)).toBe(opener);
    expect(automationJobsReviewReturnTarget(node(false), [desktopReview, mobileReview], isVisible)).toBe(mobileReview);
    visible.delete(mobileReview);
    expect(automationJobsReviewReturnTarget(null, [desktopReview, mobileReview], isVisible)).toBeNull();
  });

  it('forwards a one-use exact target, clears normal opens, and delays critic consumption until resolution', () => {
    const target = { jobId: 'job-7', requestToken: 'request-7' };
    expect(automationJobsExactTargetMatches(target, target)).toBe(true);
    expect(automationJobsExactTargetMatches(target, { ...target, requestToken: 'stale-request' })).toBe(false);
    expect(automationJobsExactTargetMatches(null, target)).toBe(false);
    const source = readFileSync(join(process.cwd(), 'src/automationRuntime/AutomationWorkspaceHost.tsx'), 'utf8');
    expect(source).toContain('requestToken: crypto.randomUUID()');
    expect(source).toContain('exactTarget={jobsExactTarget}');
    expect(source).toContain('onExactTargetResolved={onJobsExactTargetResolved}');
    expect(source).toContain('[data-hub-section-focus="review"]');
    expect(source).toContain('replaceJobsExactTarget(null);');
    const resolution = source.indexOf('const onJobsExactTargetResolved');
    const consume = source.indexOf('consumeAutomationJobCriticNotificationsV1');
    const eventHandler = source.indexOf('const openFromReviewedSurface');
    expect(resolution).toBeGreaterThan(-1);
    expect(consume).toBeGreaterThan(resolution);
    expect(consume).toBeLessThan(eventHandler);
  });

  it('keeps the transient AI treatment overlay available to the global automation host', () => {
    expect(AiTreatmentRunOverlay).toBeTypeOf('function');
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
      'bottom-[calc(var(--editor-bottom-gutter,0px)+6.5rem+var(--agent-canvas-reply-peek-inset,0px))] right-[calc(var(--editor-right-gutter,0px)+0.75rem)] [@media(pointer:coarse)]:bottom-[calc(var(--editor-bottom-gutter,0px)+8.25rem+var(--agent-canvas-reply-peek-inset,0px))]',
    );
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
      ariaLabel: 'Open automation jobs, local history unavailable',
    });
  });

  it('uses one health badge according to degraded-health precedence', () => {
    const allIssues = automationJobsHealth({ fatalLoadUnavailable: true, mutationUnconfirmed: true, runnerUnavailable: true, runnerStopped: true, snapshotStale: true });
    expect(automationJobsLauncherSummary([], allIssues)).toMatchObject({ badge: 'fatal-load', ariaLabel: 'Open automation jobs, local history unavailable' });
    expect(automationJobsLauncherSummary([], automationJobsHealth({ fatalLoadUnavailable: false, mutationUnconfirmed: true, runnerUnavailable: true, runnerStopped: true, snapshotStale: true }))).toMatchObject({ badge: 'mutation-unconfirmed', ariaLabel: 'Open automation jobs, last change not confirmed' });
    expect(automationJobsLauncherSummary([], automationJobsHealth({ fatalLoadUnavailable: false, mutationUnconfirmed: false, runnerUnavailable: true, runnerStopped: true, snapshotStale: true }))).toMatchObject({ badge: 'runner-unavailable', ariaLabel: 'Open automation jobs, runner unavailable' });
    expect(automationJobsLauncherSummary([], automationJobsHealth({ fatalLoadUnavailable: false, mutationUnconfirmed: false, runnerUnavailable: false, runnerStopped: true, snapshotStale: true }))).toMatchObject({ badge: 'runner-stopped', ariaLabel: 'Open automation jobs, runner needs attention' });
    expect(automationJobsLauncherSummary([], automationJobsHealth({ fatalLoadUnavailable: false, mutationUnconfirmed: false, runnerUnavailable: false, runnerStopped: false, snapshotStale: true }))).toMatchObject({ badge: 'snapshot-stale', ariaLabel: 'Open automation jobs, local snapshot may be out of date' });
  });

  it('surfaces attention before active work using the Jobs section contract', () => {
    const uncertainCancellation = job('cancelled');
    uncertainCancellation.steps = [{ id: 'export', label: 'Export', sideEffect: 'external', status: 'uncertain', startedAt: 1, endedAt: 2, error: 'Confirmation unavailable' }];

    expect(automationJobsLauncherSummary([job('queued'), job('paused'), uncertainCancellation], healthyJobs)).toMatchObject({
      activeCount: 1,
      attentionCount: 2,
      badge: 'attention',
      ariaLabel: 'Open automation jobs, 2 need attention',
    });
    expect(automationJobsLauncherSummary([job('failed')], healthyJobs).ariaLabel).toBe('Open automation jobs, 1 needs attention');
  });

  it('retains the active badge when no record needs attention', () => {
    expect(automationJobsLauncherSummary([job('queued'), job('running')], healthyJobs)).toMatchObject({
      activeCount: 2,
      attentionCount: 0,
      badge: 'active',
      ariaLabel: 'Open automation jobs, 2 active',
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
      ariaLabel: 'Open automation jobs',
    });
  });

  it('has no badge for an empty history', () => {
    expect(automationJobsLauncherSummary([], healthyJobs)).toEqual({
      activeCount: 0,
      attentionCount: 0,
      badge: null,
      ariaLabel: 'Open automation jobs',
    });
  });
});

it('routes a skipped-photo request to the exact job results', () => {
  expect(automationJobsOpenRequest(new CustomEvent('open', { detail: { opener: 'job-results', jobId: 'partial' } })))
    .toEqual({ kind: 'job-results', jobId: 'partial' });
  expect(automationJobsOpenRequest(new CustomEvent('open', { detail: { opener: 'job-results' } }))).toBeNull();
});
