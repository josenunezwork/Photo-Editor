import { expect, it } from 'vitest';
import { ACTIVITY_COPY } from './automationJobsCopy';
import { AUTOMATION_JOB_CONTROL_OUTCOME_COPY, automationJobControlPendingText } from './automationJobControlOutcomeCopy';
import { AUTOMATION_JOB_TARGET_RESULTS_COPY } from './automationJobTargetResultsCopy';
import { INTERACTIVE_RUN_CHECKPOINT_REVIEW_COPY } from './interactiveRunCheckpointReviewCopy';
import { JOB_START_REVIEW_COPY } from './jobStartReviewCopy';
import { JOB_START_EDITOR_COPY } from './start-review/jobStartReviewCopy';
import { TARGET_RESULTS_REVIEW_COPY, automationJobTargetResultsCapturedAt } from './target-review-lazy/targetResultsLabels';
import { interactiveRunCheckpointDeleteSummary } from './job-history-lazy/interactiveRunCheckpointLabels';
import { JOB_HISTORY_COPY, jobHistoryCapture } from './job-history-lazy/jobHistoryCopy';
import { PROJECT_METHOD_COPY } from '@/lib/automation/project/jobs/projectMethodCopy';

/** One unit of work is a "run" in everything Activity shows; "job" is an identifier word only. */
function strings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') out.push(value);
  else if (value && typeof value === 'object') for (const v of Object.values(value)) strings(v, out);
  return out;
}

it('never calls a unit of work a job in Activity copy', () => {
  const copy = [
    ACTIVITY_COPY, AUTOMATION_JOB_CONTROL_OUTCOME_COPY, AUTOMATION_JOB_TARGET_RESULTS_COPY,
    INTERACTIVE_RUN_CHECKPOINT_REVIEW_COPY, JOB_START_REVIEW_COPY, JOB_START_EDITOR_COPY,
    TARGET_RESULTS_REVIEW_COPY, JOB_HISTORY_COPY, PROJECT_METHOD_COPY,
  ].flatMap(c => strings(c));
  copy.push(
    automationJobControlPendingText({ kind: 'start-now' } as Parameters<typeof automationJobControlPendingText>[0]),
    automationJobTargetResultsCapturedAt(0), interactiveRunCheckpointDeleteSummary(0), jobHistoryCapture('job', 0),
  );
  expect(copy.filter(text => /\bjobs?\b/i.test(text))).toEqual([]);
});
