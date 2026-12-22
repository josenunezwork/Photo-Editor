import { countNoun, countText } from '@/lib/shell/copyFormat';

export const AUTOMATION_JOBS_EMPTY_COPY = 'Looks you run on a project appear here.';

export const AUTOMATION_JOBS_LOADING_COPY = 'Loading activity…';

export const AUTOMATION_JOBS_EMPTY_ACTION_LABEL = 'Open Projects';

export const AUTOMATION_JOBS_REFRESH_LABEL = 'Refresh Activity';

export const AUTOMATION_JOBS_ACKNOWLEDGEMENT_HELP_COPY = 'Acknowledged runs may be cleaned up automatically. Pin this run to keep it in Activity.';

export const AUTOMATION_JOBS_RESUME_EVIDENCE_UNAVAILABLE_COPY = 'Can’t tell if this run can resume. Review the project, then start a new run.';

export const AUTOMATION_JOBS_RESUME_ATTEMPTS_EXHAUSTED_COPY = 'This run has been tried as many times as it can be.';

export const AUTOMATION_JOBS_RESUME_REMAINING_TARGETS_COPY = 'Resume carries on with the photos that are left.';

/** "From here": a paused Look run lands on this line too, and its own review in the project can still resume it. */
export const AUTOMATION_JOBS_RESUME_REVIEW_PROJECT_COPY = 'This run can’t resume from here. Review the project before running again.';

export const AUTOMATION_JOBS_RESUME_SAVED_COPY = 'Resume saved.';

export const AUTOMATION_JOBS_EXACT_TARGET_UNVERIFIED_COPY = 'Could not find that run. Here is your current activity.';

export const AUTOMATION_JOBS_ARTIFACT_COPY = Object.freeze({
  next: 'Next Files',
  previous: 'Previous Files',
  retainedMetadata: 'Only the list of files is kept here, not the files themselves.',
});

export const AUTOMATION_JOBS_HISTORY_SEARCH_COPY = Object.freeze({
  label: 'Search Activity',
  placeholder: 'Search recorded steps, look or project name',
  clear: 'Clear Search',
  noResults: 'No activity matches this search.',
  waiting: 'Search is ready once the run you opened is found.',
});

export function automationJobsHistorySearchCount(
  visible: number,
  total: number
): string {
  return `Showing ${countNoun(visible, 'run')} of ${countNoun(total, 'run')}.`;
}

export function automationJobsEmptyPresentation(
  corruptCount: number,
  snapshotStale: boolean
): { heading: string; body: string; } {
  if (snapshotStale && corruptCount > 0)
    return {
      heading: 'Activity could not be read',
      body: 'The last saved local snapshot has no readable activity and may be out of date. Refresh Activity to check again.',
    };
  if (snapshotStale)
    return {
      heading: 'Activity is not available right now',
      body: 'The last saved local snapshot has no activity and may be out of date. Refresh Activity to check again.',
    };
  if (corruptCount > 0)
    return {
      heading: 'Activity could not be read',
      body: 'Unreadable activity records were skipped. Their details cannot be shown here.',
    };
  return {
    heading: 'No activity yet',
    body: AUTOMATION_JOBS_EMPTY_COPY,
  };
}

export function automationJobsArtifactPageSummary(
  displayedArtifactCount: number,
  page: number,
  pageCount: number
): string {
  return `Showing ${countNoun(displayedArtifactCount, 'file')} on page ${page.toLocaleString()} of ${pageCount.toLocaleString()}.`;
}

export function automationJobsBatchOutcomeSummary(
  statusLabel: string,
  metrics: { processed: number; skipped: number; exported: number; }
): string {
  const { processed, skipped, exported } = metrics;
  return `${statusLabel}: ${countNoun(processed + skipped, 'photo')}. ${processed} processed · ${skipped} skipped · ${countNoun(exported, 'photo')} sent to your browser downloads.`;
}
