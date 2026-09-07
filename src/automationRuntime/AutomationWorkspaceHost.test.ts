import { describe, expect, it } from 'vitest';

import type { AutomationJobRecord } from '@/lib/automation/project/jobs/index';

import {
  AUTOMATION_JOBS_LAUNCHER_BASE_CLASS,
  automationJobsOpenRequest,
  automationJobsFocusAttentionForSource,
  automationJobsLauncherAskColumnBandV1,
  automationJobsLauncherSummary,
  automationJobsLauncherPositionClass,
  type AutomationJobsLauncherBandInputV1,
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

  it('keeps the transient AI treatment overlay available to the global automation host', () => {
    expect(AiTreatmentRunOverlay).toBeTypeOf('function');
  });

  it('moves the Jobs launcher out of the lower overlay corner while preserving a 44px target', () => {
    expect(AUTOMATION_JOBS_LAUNCHER_BASE_CLASS).toContain('min-h-11');
    expect(automationJobsLauncherPositionClass(false)).toBe('bottom-3 right-3 sm:bottom-4 sm:right-4');
    expect(automationJobsLauncherPositionClass(true)).toBe('top-3 right-3 sm:top-4 sm:right-4');
  });

  it('yields the lower-right corner to the Ask column, which puts its submit there', () => {
    // CP1 §3 — measured in Chromium at 1440 x 900 and 900 x 900, this launcher
    // was what `document.elementFromPoint` returned at the Ask send control's
    // own centre. The escape is the same upper corner a live treatment already
    // takes, so there is one rule and one position, not two.
    expect(automationJobsLauncherPositionClass(false, true)).toBe('top-3 right-3 sm:top-4 sm:right-4');
    expect(automationJobsLauncherPositionClass(true, true)).toBe('top-3 right-3 sm:top-4 sm:right-4');
    expect(automationJobsLauncherPositionClass(false, false)).toBe('bottom-3 right-3 sm:bottom-4 sm:right-4');
  });

  it('reads the Ask column band from the desktop column only', () => {
    const column: AutomationJobsLauncherBandInputV1 = {
      editorPanelsVisible: false, hubOpen: false, narrowViewport: false,
      surface: 'ask', workspaceOpen: true, zenMode: false,
    };
    expect(automationJobsLauncherAskColumnBandV1(column)).toBe(true);
    // A closed workspace, the legacy surface, restored editor panels, Hub and
    // Zen all hand the column back; below the agent breakpoint Ask is a z-50
    // modal sheet that already stands over this z-40 launcher, so moving it
    // there would only hide it behind the same sheet.
    expect(automationJobsLauncherAskColumnBandV1({ ...column, workspaceOpen: false })).toBe(false);
    expect(automationJobsLauncherAskColumnBandV1({ ...column, surface: 'legacy' })).toBe(false);
    expect(automationJobsLauncherAskColumnBandV1({ ...column, editorPanelsVisible: true })).toBe(false);
    expect(automationJobsLauncherAskColumnBandV1({ ...column, narrowViewport: true })).toBe(false);
    expect(automationJobsLauncherAskColumnBandV1({ ...column, hubOpen: true })).toBe(false);
    expect(automationJobsLauncherAskColumnBandV1({ ...column, zenMode: true })).toBe(false);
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
