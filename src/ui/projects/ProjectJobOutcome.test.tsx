import { projectJobHistory } from '@/ui/automation/jobs/job-history-lazy/jobHistoryModel';
import { automationJobSavedControlState } from '@/ui/automation/jobs/automationJobControlOutcomes';
// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { automationJobOutcomeLabel, JOB_OUTCOME_COPY } from '@/lib/automation/project/jobs/jobOutcomeCopy';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { activeProjectMethodRun, ProjectJobOutcome, projectJobOutcome } from './ProjectJobOutcome';
import { rememberClosedProjectMethodRun, takeClosedProjectMethodRun } from './projectMethodsRequest';

const job = { attempts: [], steps: [], control: { kind: 'none' }, updatedAt: 2, pinned: false, id: 'partial', createdAt: 2, status: 'succeeded', artifacts: [],
  plan: { target: { kind: 'project', projectId: 'shop' }, recipeSnapshot: { name: 'Recipe', steps: [{ type: 'isolate-subject' }] } },
  batchSummary: { processed: 14, skipped: 6, needsCheck: 2 },
} as unknown as AutomationJobRecord;

afterEach(() => { cleanup(); useAutomationJobsStore.setState({ jobs: [] }); });

it('shows the same partial outcome in the project Hub and opens its exact filtered review', () => {
  useAutomationJobsStore.setState({ jobs: [job] });
  const listener = vi.fn();
  window.addEventListener('gimpshop:open-automation-jobs', listener);
  render(<ProjectJobOutcome projectId="shop" />);
  expect(screen.getByText(`Recipe · ${automationJobOutcomeLabel(job)}`)).toBeTruthy();
  const review = screen.getByRole('button', { name: JOB_OUTCOME_COPY.reviewSkipped });
  // The page's 28 px button; only touch gets the 44 px floor.
  expect(review.className.split(' ')).toContain('min-h-7');
  fireEvent.click(review);
  expect((listener.mock.calls[0]![0] as CustomEvent).detail).toEqual({ opener: 'job-results', jobId: job.id });
  window.removeEventListener('gimpshop:open-automation-jobs', listener);
});

it('selects only the latest terminal job for this project', () => {
  expect(projectJobOutcome([job, { ...job, createdAt: 1, id: 'older' }], 'shop')?.id).toBe(job.id);
  expect(projectJobOutcome([job], 'elsewhere')).toBeNull();
});

it('resumes only an active method from this project, including a run that finishes while the dialog is closed', () => {
  const method = { ...job, id: 'method', status: 'running' as const, lease: { ownerId: 'tab', fencingEpoch: 1, expiresAt: 99 }, outcome: null,
    plan: { ...job.plan, kind: 'project-method-v1' as const } };
  expect(activeProjectMethodRun([job, method], 'shop')).toBe(method);
  expect(activeProjectMethodRun([job, method], 'elsewhere')).toBeUndefined();
  rememberClosedProjectMethodRun('shop', method.id);
  expect(activeProjectMethodRun([{ ...method, status: 'succeeded', lease: null, outcome: { kind: 'succeeded', completedAt: 3 } }], 'shop')).toBeUndefined();
  expect(takeClosedProjectMethodRun('elsewhere')).toBeNull();
  expect(takeClosedProjectMethodRun('shop')).toBe(method.id);
  expect(takeClosedProjectMethodRun('shop')).toBeNull();
});

it('carries the outcome into captured job history and saved-control state', () => {
  expect(projectJobHistory(job, 3).outcomeLabel).toBe(automationJobOutcomeLabel(job));
  expect(automationJobSavedControlState(job).outcomeLabel).toBe(automationJobOutcomeLabel(job));
});
