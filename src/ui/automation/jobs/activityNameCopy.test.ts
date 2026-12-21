import { expect, it } from 'vitest';
import { AUTOMATION_CURRENT_RUN_STALE_COPY } from './automationCurrentRunCopy';
import { automationJobControlRefusalText } from './automationJobControlOutcomeCopy';
import { automationJobControlError } from './automationJobsViewModel';
import { JOB_HISTORY_REVIEW_COPY } from './jobHistoryReviewCopy';
import { JOB_START_REVIEW_COPY } from './jobStartReviewCopy';

it('calls the surface "Activity" in every message that points back to it', () => {
  expect(AUTOMATION_CURRENT_RUN_STALE_COPY).toMatch(/^Activity could not refresh\./);
  expect(AUTOMATION_CURRENT_RUN_STALE_COPY).toContain('Open Activity and choose Refresh to check the saved record.');
  expect(JOB_HISTORY_REVIEW_COPY.returnToJobs).toBe('Return to Activity');
  expect(JOB_START_REVIEW_COPY.returnToJobs).toBe('Return to Activity');
  expect(JOB_HISTORY_REVIEW_COPY.loadFailed).toContain('Activity controls remain available.');
  expect(JOB_START_REVIEW_COPY.loadFailed).toContain('Activity controls remain available.');
  for (const status of ['missing', 'fenced'] as const) {
    expect(automationJobControlRefusalText(status)).toContain('Refresh Activity');
    expect(automationJobControlError(status)).toContain('Refresh Activity');
  }
});

it('calls one batch a run, never a job, in the refusals that point back to Activity', () => {
  for (const status of ['missing', 'corrupt', 'fenced', 'invalid-transition'] as const) {
    expect(automationJobControlRefusalText(status)).not.toMatch(/\bjob\b/);
    expect(automationJobControlError(status)).not.toMatch(/\bjob\b/);
  }
  expect(automationJobControlError('missing')).toBe('This run no longer exists. Refresh Activity.');
});
