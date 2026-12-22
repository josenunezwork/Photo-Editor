// @vitest-environment jsdom
import { createElement } from 'react';
import { cleanup, render } from '@testing-library/react';
import { automationJobOutcomeLabel } from '@/lib/automation/project/jobs/jobOutcomeCopy';
import { afterEach, describe, expect, it } from 'vitest';

import type { AutomationJobRecord } from '@/lib/automation/project/jobs/index';
import { useAutomationJobsStore } from '@/state/automationJobsStore';

import { AutomationCurrentRun, automationCurrentRunPresentation, automationCurrentRunWorkflow } from './AutomationCurrentRun';

function projectBatch(
  status: AutomationJobRecord['status'],
): AutomationJobRecord {
  const base = {
    schemaVersion: 1 as const,
    id: 'batch-job',
    dedupeKey: 'batch-job',
    createdAt: 1,
    updatedAt: 1,
    pinned: false,
    plan: {
      schemaVersion: 1 as const,
      kind: 'project-batch-v1' as const,
      recipeId: 'treatment',
      recipeVersion: '1',
      recipeSnapshot: {
        id: 'treatment',
        name: 'Treatment',
        description: 'Reviewed treatment.',
        loop: 'product-cleanup' as const,
        tags: [],
        steps: [],
      },
      target: {
        kind: 'project' as const,
        projectId: 'campaign',
        projectName: 'Campaign',
      },
      parameters: {},
      attachments: [
        {
          kind: 'project-document' as const,
          id: 'first',
          projectId: 'campaign',
          documentRefId: 'first',
          name: 'first.png',
        },
        {
          kind: 'project-document' as const,
          id: 'second',
          projectId: 'campaign',
          documentRefId: 'second',
          name: 'second.png',
        },
        {
          kind: 'project-document' as const,
          id: 'third',
          projectId: 'campaign',
          documentRefId: 'third',
          name: 'third.png',
        },
      ],
      steps: [],
    },
    attempts: [],
    steps: [],
    artifacts: [],
    control: { kind: 'none' as const },
    nextEventSequence: 0,
    fencingEpoch: 0,
    batchSummary: {
      total: 3,
      completed: 2,
      processed: 1,
      skipped: 1,
      exported: 1,
      nextOrdinal: 2,
      activeOrdinal: null,
      activeTimeMs: null,
      resumeSafety: 'safe' as const,
    },
  };
  if (status === 'running')
    return {
      ...base,
      status,
      lease: { ownerId: 'owner', fencingEpoch: 1, expiresAt: 2 },
      outcome: null,
    };
  if (status === 'succeeded')
    return {
      ...base,
      status,
      lease: null,
      outcome: { kind: 'succeeded', completedAt: 2 },
    };
  if (status === 'failed')
    return {
      ...base,
      status,
      lease: null,
      outcome: { kind: 'failed', completedAt: 2, error: 'Stopped.' },
    };
  if (status === 'cancelled')
    return {
      ...base,
      status,
      lease: null,
      outcome: { kind: 'cancelled', completedAt: 2, reason: null },
    };
  return { ...base, status, lease: null, outcome: null };
}

describe('automationCurrentRunPresentation', () => {
  it('waits for the read-only Jobs cache before calling a receipt missing', () => {
    expect(automationCurrentRunPresentation(null, 'idle')).toEqual({
      kind: 'loading',
    });
    expect(automationCurrentRunPresentation(null, 'loading')).toEqual({
      kind: 'loading',
    });
    expect(automationCurrentRunPresentation(null, 'ready')).toEqual({
      kind: 'missing',
    });
    expect(automationCurrentRunPresentation(null, 'error')).toEqual({
      kind: 'error',
    });
  });

  it('uses durable target checkpoints and labels running work without granting controls', () => {
    const job = projectBatch('running');
    job.batchSummary = { ...job.batchSummary!, activeOrdinal: 2 };

    expect(automationCurrentRunPresentation(job, 'ready')).toEqual({
      kind: 'available',
      category: 'running',
      jobName: 'Treatment',
      status: 'running',
      statusLabel: 'Running',
      liveStatus: 'Running. 2 of 3 photos done · 1 skipped · 1 file exported.',
      selected: 3,
      completed: 2,
      total: 3,
      skipped: 1,
      exported: 1,
      processed: 1,
      journeyComplete: false,
      lateCancelNotice: null,
    });
  });

  it('keeps paused, attention, and terminal durable states distinct', () => {
    expect(
      automationCurrentRunPresentation(projectBatch('paused'), 'ready'),
    ).toMatchObject({
      kind: 'available',
      category: 'paused',
      statusLabel: 'Paused',
    });
    expect(
      automationCurrentRunPresentation(projectBatch('failed'), 'ready'),
    ).toMatchObject({
      kind: 'available',
      category: 'attention',
      statusLabel: 'Failed',
    });
    expect(
      automationCurrentRunPresentation(projectBatch('succeeded'), 'ready'),
    ).toMatchObject({
      kind: 'available',
      category: 'terminal',
      statusLabel: automationJobOutcomeLabel(projectBatch('succeeded')),
    });
    expect(
      automationCurrentRunPresentation(projectBatch('succeeded'), 'ready'),
    ).toMatchObject({ journeyComplete: true });
  });
});

 it('uses the recipe rail until a durable record actually proves a reviewed canary path', () => {
  const job = projectBatch('succeeded');
  expect(automationCurrentRunWorkflow(null)).toBe('recipe');
  expect(automationCurrentRunWorkflow(job)).toBe('recipe');
  job.plan.attachments = [{ kind: 'project-document', id: 'a', projectId: 'p', documentRefId: 'a', name: 'A', approvedCanary: true }];
  expect(automationCurrentRunWorkflow(job)).toBe('reviewed');
});

it('heads a finished recipe with changed, skipped and check counts', () => {
  const source = projectBatch('succeeded');
  source.batchSummary = { ...source.batchSummary!, total: 4, completed: 4, processed: 2, skipped: 2, needsCheck: 1 };
  expect(automationCurrentRunPresentation(source, 'ready')).toMatchObject({
    statusLabel: automationJobOutcomeLabel(source), liveStatus: automationJobOutcomeLabel(source),
  });
});

afterEach(cleanup);

it('refers to Activity rather than Jobs in current-run copy', () => {
  const prior = useAutomationJobsStore.getState();
  try {
    useAutomationJobsStore.setState({ hydrationState: 'ready', jobs: [projectBatch('running')], refreshError: null });
    const running = render(createElement(AutomationCurrentRun, { jobId: 'batch-job' }));
    expect(running.container.textContent).toContain('Pause, resume or cancel it in Activity.');
    // The plain run says nothing of targets, recipes or a treatment rail it does not have.
    expect(running.container.textContent).not.toMatch(/in Jobs|target|recipe|batch|treatment/iu);
    running.unmount();

    useAutomationJobsStore.setState({ hydrationState: 'ready', jobs: [] });
    const missing = render(createElement(AutomationCurrentRun, { jobId: 'batch-job' }));
    expect(missing.container.textContent).toContain('Open Activity');
    expect(missing.container.textContent).not.toContain('Open Jobs');
  } finally {
    useAutomationJobsStore.setState(prior);
  }
});
