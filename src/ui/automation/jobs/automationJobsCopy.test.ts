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
  expect(line.startsWith(status === 'running' ? 'Applying 110 of 300' : `${status === 'paused' ? 'Paused' : 'Interrupted'} · 110 of 300`)).toBe(true);
  expect(line.endsWith(longName)).toBe(true);
});

it('formats compact finished Look counts without zeros', async () => {
  const { activityRunSummary } = await import('./automationJobsCopy');
  const { JOB_OUTCOME_COPY } = await import('@/lib/automation/project/jobs/jobOutcomeCopy');

  expect(activityRunSummary('succeeded', { processed: 3, skipped: 0, needsCheck: 6 }))
    .toBe('3 done · 6 need you');
  expect(activityRunSummary('succeeded', { processed: 9, skipped: 0, needsCheck: 0 }))
    .toBe('9 done');
  expect(activityRunSummary('succeeded', { processed: 0, skipped: 0, needsCheck: 1 }))
    .toBe('1 needs you');
  expect(activityRunSummary('succeeded', { processed: 0, skipped: 2, needsCheck: 0 }))
    .toBe('2 skipped');
  expect(activityRunSummary('succeeded', { processed: 1, skipped: 1, needsCheck: 1 }))
    .toBe('1 done · 1 skipped · 1 needs you');
  expect(activityRunSummary('succeeded', { processed: 0, skipped: 0, needsCheck: 0 }))
    .toBe('No photos');
  expect(activityRunSummary('succeeded', null)).toBe(JOB_OUTCOME_COPY.legacyDone);
  expect(activityRunSummary('cancelled', { processed: 0, skipped: 0, needsCheck: 0 }))
    .toBe('Stopped');
  expect(activityRunSummary('cancelled', { processed: 3, skipped: 0, needsCheck: 2 }))
    .toBe('Stopped · 3 done · 2 need you');
  expect(activityRunSummary('failed', { processed: 0, skipped: 0, needsCheck: 0 }))
    .toBe('Failed');
  expect(activityRunSummary('failed', { processed: 1, skipped: 0, needsCheck: 0 }))
    .toBe('Failed · 1 done');
  expect(activityRunSummary('cancelled', { processed: 3, skipped: 0, needsCheck: 0 }, 37))
    .toBe('Stopped · 3 done · 37 not reached');
});

it('speaks of photos, not targets, in the batch summary and the results buttons', async () => {
  const { automationJobsBatchOutcomeSummary } = await import('./automationJobsDialogCopy');
  const { AUTOMATION_JOB_TARGET_RESULTS_COPY } = await import('./automationJobTargetResultsCopy');
  expect(automationJobsBatchOutcomeSummary('Done', { processed: 10, skipped: 2, exported: 10 }))
    .toBe('Done: 12 photos. 10 processed · 2 skipped · 10 photos sent to your browser downloads.');
  expect(automationJobsBatchOutcomeSummary('Done', { processed: 1, skipped: 0, exported: 1 }))
    .toBe('Done: 1 photo. 1 processed · 0 skipped · 1 photo sent to your browser downloads.');
  expect(AUTOMATION_JOB_TARGET_RESULTS_COPY.review).toBe('Review Results');
  expect(AUTOMATION_JOB_TARGET_RESULTS_COPY.download).toBe('Download Results CSV');
});

it('names photos waiting on the person "need you", the same name as Review and the project page', async () => {
  const { ACTIVITY_COPY } = await import('./automationJobsCopy');
  expect(ACTIVITY_COPY.attentionCount(1)).toBe('1 needs you');
  expect(ACTIVITY_COPY.attentionCount(3)).toBe('3 need you');
});

it('calls the work photos and a run a run, not targets or a batch', async () => {
  const { ACTIVITY_COPY } = await import('./automationJobsCopy');
  const { AUTOMATION_JOBS_RESUME_REMAINING_TARGETS_COPY } = await import('./automationJobsDialogCopy');
  expect(ACTIVITY_COPY.jobFailed).toBe('This run couldn’t finish. Some photos may already be done. Review the results before trying again.');
  expect(AUTOMATION_JOBS_RESUME_REMAINING_TARGETS_COPY).toBe('Resume carries on with the photos that are left.');
  const { ACTIVITY_COPY: _activity, ...shared } = await import('./automationJobsCopy');
  const rest = await import('./automationJobsDialogCopy');
  const lines = [...Object.values(shared), ...Object.values(rest)].flatMap(value => typeof value === 'string' ? [value]
    : typeof value === 'object' ? Object.values(value) : []);
  lines.push(rest.automationJobsHistorySearchCount(1, 3), rest.automationJobsArtifactPageSummary(1, 2, 2));
  for (const line of lines) expect(line).not.toMatch(/batch|artifact|recipe|entr(?:y|ies)|metadata/i);
  // A paused Look run gets this line and can still resume from its review in the project.
  expect(rest.AUTOMATION_JOBS_RESUME_REVIEW_PROJECT_COPY).toBe('This run can’t resume from here. Review the project before running again.');
  expect(rest.automationJobsHistorySearchCount(1, 3)).toBe('Showing 1 run of 3 runs.');
  expect(rest.automationJobsArtifactPageSummary(1, 2, 2)).toBe('Showing 1 file on page 2 of 2.');
});

it('calls an unnamed run "recorded steps" in every Activity line, matching the project menu row', async () => {
  const { ACTIVITY_COPY } = await import('./automationJobsCopy');
  expect(ACTIVITY_COPY.progress('running', null)).toBe('Applying recorded steps');
  expect(ACTIVITY_COPY.progress('queued', null)).toBe('Recorded steps waiting');
  expect(ACTIVITY_COPY.progress('cancelled', null)).toBe('Recorded steps stopped');
  expect(ACTIVITY_COPY.progress('failed', null, { completed: 2, total: 9 })).toBe('Recorded steps failed · 2 of 9');
  for (const status of ['running', 'queued', 'paused', 'cancelled', 'failed', 'interrupted'] as const) {
    expect(ACTIVITY_COPY.progress(status, null)).not.toMatch(/recipe/i);
    expect(ACTIVITY_COPY.progress(status, null, { completed: 1, total: 3 })).not.toMatch(/recipe/i);
  }
});

it('titles the results review in photos while the CSV keeps its column headings', async () => {
  const { TARGET_RESULTS_REVIEW_COPY: screen, automationJobTargetResultsPageSummary } = await import('./target-review-lazy/targetResultsLabels');
  const { AUTOMATION_JOB_TARGET_RESULTS_COPY: csv } = await import('./automationJobTargetResultsCopy');
  expect([screen.title, screen.ordinal, screen.name, screen.downloads]).toEqual(['Results', '#', 'Photo', 'Downloads requested']);
  expect(automationJobTargetResultsPageSummary(0, 1, 9)).toBe('9 photos');
  expect(automationJobTargetResultsPageSummary(0, 2, 60)).toBe('Page 1 of 2 · 60 photos');
  expect([csv.ordinal, csv.exportedName, csv.status, csv.downloads, csv.reason, csv.evidence])
    .toEqual(['Ordinal', 'Target Name', 'Status', 'Download Requests', 'Reason', 'Evidence']);
  expect(screen.description).toContain('download requests do not confirm that files saved');
});

it('groups thousands in Activity counts', async () => {
  const { ACTIVITY_COPY, activityRunSummary } = await import('./automationJobsCopy');
  expect(activityRunSummary('cancelled', { processed: 1238, skipped: 2, needsCheck: 1000 }, 2400))
    .toBe('Stopped · 1,238 done · 2 skipped · 1,000 need you · 2,400 not reached');
  expect(ACTIVITY_COPY.exporting(1230, 12400)).toBe('Exporting 1,230 of 12,400');
  expect(ACTIVITY_COPY.progress('running', 'White', { completed: 230, total: 1240 })).toBe('Applying 230 of 1,240 · White');
});
