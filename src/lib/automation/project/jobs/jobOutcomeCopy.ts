import { countNoun } from '@/lib/shell/copyFormat';
import type { AutomationJobBatchSummary, AutomationJobRecord } from './types';

export const JOB_OUTCOME_COPY = Object.freeze({
  done: 'Done',
  legacyDone: 'Done: photo counts unavailable',
  reviewSkipped: 'Review skipped photos',
  reviewMethodResults: 'Review Results',
});

type OutcomeJob = Pick<AutomationJobRecord, 'status' | 'plan' | 'artifacts' | 'batchSummary'>;

export function automationJobHasSkippedPhotos(job: OutcomeJob): boolean {
  const report = job.artifacts.find(artifact => artifact.kind === 'report' && artifact.metrics);
  return job.status === 'succeeded' && (job.batchSummary?.skipped
    ?? (report?.kind === 'report' ? report.metrics?.skipped : 0) ?? 0) > 0;
}

/** Lifecycle success confirms the runner ended; the counts describe what happened to the photos. */
export function automationJobOutcomeLabel(job: OutcomeJob): string {
  if (job.status !== 'succeeded') return {
    queued: 'Queued', running: 'Running', paused: 'Paused', interrupted: 'Interrupted',
    failed: 'Failed', cancelled: 'Cancelled',
  }[job.status];
  const report = job.artifacts.find(artifact => artifact.kind === 'report' && artifact.metrics);
  const counts = job.batchSummary ?? (report?.kind === 'report' ? report.metrics : undefined);
  if (!counts) return job.plan.kind === 'generic-v1' || job.plan.kind === 'interactive-agent-run-v1' ? JOB_OUTCOME_COPY.done : JOB_OUTCOME_COPY.legacyDone;
  if (job.plan.kind === 'project-method-v1') return automationJobPhotoCountsLabel(counts, 'prepared', NEEDS_YOU_WORDS);
  const editsPhotos = job.plan.recipeSnapshot.steps.some(step => !['export', 'operator-note', 'fit-to-window', 'set-foreground-color', 'set-background-color'].includes(step.type));
  return automationJobPhotoCountsLabel(counts, editsPhotos ? 'changed' : 'processed', NEEDS_YOU_WORDS);
}

/** Activity's on-screen name for photos that need a person; Activity says "need you" everywhere. */
const NEEDS_YOU_WORDS = ['needs you', 'need you'] as const;

/**
 * The default words are the ones written into a run's saved report summary (projectMethodExecutor,
 * projectMethodStorage); passing other words must stay a display-only choice so stored text never changes.
 */
export function automationJobPhotoCountsLabel(
  counts: Pick<AutomationJobBatchSummary, 'processed' | 'skipped' | 'needsCheck'>,
  outcome: 'changed' | 'processed' | 'prepared',
  needsCheckWords: readonly [one: string, many: string] = ['needs a check', 'need a check'],
): string {
  const needsCheck = counts.needsCheck ?? 0;
  const skipped = counts.skipped - needsCheck;
  const parts = [outcome === 'prepared' ? countNoun(counts.processed, 'result prepared', 'results prepared') : countNoun(counts.processed, outcome, outcome)];
  if (skipped > 0) parts.push(countNoun(skipped, 'skipped', 'skipped'));
  if (needsCheck > 0) parts.push(countNoun(needsCheck, needsCheckWords[0], needsCheckWords[1]));
  return `${JOB_OUTCOME_COPY.done}: ${parts.join(', ')}`;
}

/** Navigation alone: opening a filtered ledger never grants permission to rerun a photo. */
export function openAutomationJobSkippedPhotos(jobId: string): void {
  window.dispatchEvent(new CustomEvent('gimpshop:open-automation-jobs', {
    detail: { opener: 'job-results', jobId },
  }));
}
