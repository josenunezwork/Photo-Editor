import { expect, it, vi } from 'vitest';
import { PROJECT_RUN_STATUS_COPY } from '@/ui/projects/projectRunStatusCopy';

it('reads paused Activity status without loading the optional Review controls', async () => {
  const loadReviewControls = vi.fn(() => { throw new Error('Review controls are not loaded'); });
  vi.resetModules();
  vi.doMock('@/ui/projects/project-methods-lazy/projectMethodRunControlCopy', loadReviewControls);
  try {
    const { ACTIVITY_COPY } = await import('./automationJobsCopy');
    expect(ACTIVITY_COPY.progress('paused', 'Catalogue')).toBe(PROJECT_RUN_STATUS_COPY.paused);
    expect(ACTIVITY_COPY.progress('paused', 'Catalogue', { completed: 4, total: 10 }))
      .toBe(`${PROJECT_RUN_STATUS_COPY.paused} · 4 of 10 · Catalogue`);
    expect(loadReviewControls).not.toHaveBeenCalled();
  } finally {
    vi.doUnmock('@/ui/projects/project-methods-lazy/projectMethodRunControlCopy');
    vi.resetModules();
  }
});

it.each(['running', 'paused', 'interrupted'] as const)('leads the %s Activity line with status and counts before a long Look name', async status => {
  const { ACTIVITY_COPY } = await import('./automationJobsCopy');
  const longName = 'White background with a seven and a half percent margin';
  const line = ACTIVITY_COPY.progress(status, longName, { completed: 110, total: 300 });
  expect(line.startsWith(status === 'running' ? 'Preparing 110 of 300' : `${status === 'paused' ? 'Paused' : 'Stopped'} · 110 of 300`)).toBe(true);
  expect(line.endsWith(longName)).toBe(true);
});

it('formats compact finished Look counts without zeros', async () => {
  const { activityLookRunSummary } = await import('./automationJobsCopy');
  const { JOB_OUTCOME_COPY } = await import('@/lib/automation/project/jobs/jobOutcomeCopy');

  expect(activityLookRunSummary('succeeded', { processed: 3, skipped: 0, needsCheck: 6 }))
    .toBe('3 done · 6 need you');
  expect(activityLookRunSummary('succeeded', { processed: 9, skipped: 0, needsCheck: 0 }))
    .toBe('9 done');
  expect(activityLookRunSummary('succeeded', { processed: 0, skipped: 0, needsCheck: 1 }))
    .toBe('1 needs you');
  expect(activityLookRunSummary('succeeded', { processed: 0, skipped: 2, needsCheck: 0 }))
    .toBe('2 skipped');
  expect(activityLookRunSummary('succeeded', { processed: 1, skipped: 1, needsCheck: 1 }))
    .toBe('1 done · 1 skipped · 1 needs you');
  expect(activityLookRunSummary('succeeded', { processed: 0, skipped: 0, needsCheck: 0 }))
    .toBe('No photos');
  expect(activityLookRunSummary('succeeded', null)).toBe(JOB_OUTCOME_COPY.legacyDone);
  expect(activityLookRunSummary('cancelled', { processed: 0, skipped: 0, needsCheck: 0 }))
    .toBe('Cancelled');
  expect(activityLookRunSummary('cancelled', { processed: 3, skipped: 0, needsCheck: 2 }))
    .toBe('Cancelled · 3 done · 2 need you');
  expect(activityLookRunSummary('failed', { processed: 0, skipped: 0, needsCheck: 0 }))
    .toBe('Failed');
  expect(activityLookRunSummary('failed', { processed: 1, skipped: 0, needsCheck: 0 }))
    .toBe('Failed · 1 done');
});
