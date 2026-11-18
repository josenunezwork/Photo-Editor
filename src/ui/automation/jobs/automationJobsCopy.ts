import { arrowText, countNoun } from '@/lib/shell/copyFormat';

export const AUTOMATION_JOBS_EMPTY_COPY =
  `Open a project and choose Make These Consistent or ${arrowText('Options', 'Run Recipe…')}. Runs you start appear here.`;

export const AUTOMATION_JOBS_REFRESH_LABEL = 'Refresh Jobs';

export const AUTOMATION_JOBS_ACKNOWLEDGEMENT_HELP_COPY =
  'Clears this warning only; status, results, and artifacts do not change. Unpinned acknowledged jobs are eligible for normal local cleanup. Keep this job pinned before acknowledging to retain it beyond normal cleanup.';

export const AUTOMATION_JOBS_RUNNER_AVAILABLE_FOOTER_COPY =
  'The local job runner is available. Keep jobs pinned to retain them beyond normal local cleanup.';

export const AUTOMATION_JOBS_RESUME_EVIDENCE_UNAVAILABLE_COPY =
  'Resume cannot be confirmed for this saved batch. Review the project to start a new batch.';

export const AUTOMATION_JOBS_RESUME_ATTEMPTS_EXHAUSTED_COPY =
  'This batch has reached its attempt limit and cannot run again.';

export const AUTOMATION_JOBS_RESUME_REMAINING_TARGETS_COPY =
  'Resume continues only the remaining targets.';

export const AUTOMATION_JOBS_RESUME_REVIEW_PROJECT_COPY =
  'Review the project before running again; this job cannot auto-resume.';

export const AUTOMATION_JOBS_RESUME_SAVED_COPY = 'Resume saved.';

export const AUTOMATION_JOBS_EXACT_TARGET_UNVERIFIED_COPY =
  'The requested job could not be verified. The current Jobs status is shown.';

export const AUTOMATION_JOBS_ARTIFACT_COPY = Object.freeze({
  next: 'Next Artifacts',
  previous: 'Previous Artifacts',
  retainedMetadata:
    'Retained artifact metadata only; output file bytes are not retained here.',
});

export const AUTOMATION_JOBS_HISTORY_SEARCH_COPY = Object.freeze({
  label: 'Search History',
  placeholder: 'Search job or project name',
  clear: 'Clear Search',
  noResults: 'No History jobs match this search.',
});

export function automationJobsHistorySearchCount(
  visible: number,
  total: number,
): string {
  return `Showing ${countNoun(visible, 'job')} of ${countNoun(total, 'History job')}.`;
}

export function automationJobsEmptyPresentation(
  corruptCount: number,
  snapshotStale: boolean,
): { heading: string; body: string } {
  if (snapshotStale && corruptCount > 0)
    return {
      heading: 'No Readable Jobs in This Snapshot',
      body: 'The last saved local snapshot has no readable jobs and may be out of date. Refresh Jobs to check again.',
    };
  if (snapshotStale)
    return {
      heading: 'No Jobs in This Snapshot',
      body: 'The last saved local snapshot has no jobs and may be out of date. Refresh Jobs to check again.',
    };
  if (corruptCount > 0)
    return {
      heading: 'No Readable Jobs',
      body: 'Unreadable job records were skipped. Their details cannot be shown here.',
    };
  return {
    heading: 'No Automation Jobs Yet',
    body: AUTOMATION_JOBS_EMPTY_COPY,
  };
}

export function automationJobsArtifactPageSummary(
  displayedArtifactCount: number,
  page: number,
  pageCount: number,
): string {
  return `Showing ${countNoun(displayedArtifactCount, 'entry', 'entries')} on page ${page.toLocaleString()} of ${pageCount.toLocaleString()}.`;
}

export function automationJobsBatchOutcomeSummary(
  statusLabel: string,
  metrics: { processed: number; skipped: number; exported: number },
): string {
  const { processed, skipped, exported } = metrics;
  return `${statusLabel}: ${countNoun(processed + skipped, 'target')} settled: ${countNoun(processed, 'target')} processed · ${countNoun(skipped, 'target')} skipped · ${countNoun(exported, 'browser download request')} initiated.`;
}
