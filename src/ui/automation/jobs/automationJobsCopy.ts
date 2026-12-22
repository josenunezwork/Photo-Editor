import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { JOB_OUTCOME_COPY } from '@/lib/automation/project/jobs/jobOutcomeCopy';
import { countNoun } from '@/lib/shell/copyFormat';
import { PROJECT_RUN_STATUS_COPY } from '@/ui/projects/projectRunStatusCopy';
import { PROJECT_BATCH_EXPORT_COPY } from '@/ui/projects/projectBatchExportCopy';

/** Counts are grouped as everywhere else: `1,240`. */
const grouped = (count: number) => count.toLocaleString('en-US');

export const ACTIVITY_COPY = {
  title: 'Activity',
  open: 'Open activity',
  close: 'Close activity',
  description: 'Progress and results saved on this device.',
  openProject: 'Open Project',
  /** Finished project exports, after Queued, each with the Recents receipt line verbatim. A running one is under Running. */
  exportsHeading: 'Exports',
  exportsWindow: 'Last 24 hours',
  exporting: (done: number, total: number) => `Exporting ${grouped(done)} of ${grouped(total)}`,
  stopExport: PROJECT_BATCH_EXPORT_COPY.running,
  stoppingExport: PROJECT_BATCH_EXPORT_COPY.stopping,
  applyingLook: (look: string, project: string) => `Applying ${look} to ${project}`,
  lookInProject: (look: string, project: string) => `${look} in ${project}`,
  /** A row's time while its run has not ended; an ended run shows the plain time it ended. */
  rowTime: { running: 'Started', queued: 'Queued', paused: 'Paused', interrupted: 'Interrupted' },
  more: 'More',
  moreActions: 'More actions',
  files: (count: number) => `Files (${count.toLocaleString()})`,
  savedOnDevice: 'Activity is saved on this device.',
  learnMore: 'Learn more',
  runningCount: (count: number) => `${count} running`,
  queuedCount: (count: number) => `${count} queued`,
  /** Spoken when the last run settles; the counts above speak otherwise. */
  idle: 'Nothing running.',
  attentionCount: (count: number) => `${count} ${count === 1 ? 'needs' : 'need'} you`,
  jobFailed: 'This run couldn’t finish. Some photos may already be done. Review the results before trying again.',
  privacy: 'Activity stores recipe settings, progress, and report and export details on this device. Original and exported photo files and provider credentials stay outside this history. Keep secrets out of recipe names, notes, and variables.',
  pause: 'Pause',
  pauseLook: 'Pause After This Photo',
  pausingLook: 'Pausing After This Photo…',
  recipeHistory: (projectName: string) => `Activity for “${projectName}”`,
  emptyRecipeHistory: 'No activity in this project yet',
  emptyRecipeHistoryHint: 'Looks you run on these photos appear here.',
  showAllProjects: 'Show All Projects',
  /** The Hub corner's line for a Look that finished in the last hour: History's own row line, then the name, which may be cut. */
  finishedLook: (lookName: string, summary: string) => `${summary} · ${lookName}`,
  /** The Hub corner's words for the rest of the list. "Runs" sets these apart from a finished look's photos that need you. */
  runsNeedYou: (count: number) => `${countNoun(count, 'run')} ${count === 1 ? 'needs' : 'need'} you`,
  pausedCount: (count: number) => `${count} paused`,
  /** Under the newest run of the same Look and project: how many older ones are folded away, and how many still wait on you. */
  earlierRuns: (count: number, needYou: number) =>
    `${countNoun(count, 'earlier run')}${needYou > 0 ? ` · ${needYou} ${needYou === 1 ? 'needs' : 'need'} you` : ''}`,
  progress: (status: AutomationJobRecord['status'], lookName: string | null,
    counts?: Pick<NonNullable<AutomationJobRecord['batchSummary']>, 'completed' | 'total'>) => {
    // Status and counts lead so a long Look name can only truncate itself.
    const at = counts ? ` ${grouped(counts.completed)} of ${grouped(counts.total)}` : '';
    if (status === 'running') return counts ? `Applying${at}${lookName ? ` · ${lookName}` : ''}` : lookName ? `Applying ${lookName}` : 'Applying recorded steps';
    if (status === 'queued') return lookName ? `${lookName} is waiting` : 'Recorded steps waiting';
    const paused = status === 'paused' && lookName !== null;
    // "Stopped" is only the word for a run someone ended; a failure or an interruption says so.
    const head = paused ? PROJECT_RUN_STATUS_COPY.paused
      : status === 'failed' ? 'Failed'
        : status === 'interrupted' ? 'Interrupted'
          : 'Stopped';
    if (!counts) return lookName ? (paused ? head : `${lookName} ${head.toLowerCase()}`) : `Recorded steps ${head.toLowerCase()}`;
    if (!lookName) return `Recorded steps ${head.toLowerCase()} · ${grouped(counts.completed)} of ${grouped(counts.total)}`;
    return `${head} · ${grouped(counts.completed)} of ${grouped(counts.total)} · ${lookName}`;
  },
};

export const AUTOMATION_JOBS_EMPTY_COPY = 'Looks you run and photos you export appear here.';

export const AUTOMATION_JOBS_LOADING_COPY = 'Loading activity…';

export const AUTOMATION_JOBS_EMPTY_ACTION_LABEL = 'Open Projects';

export const AUTOMATION_JOBS_REFRESH_LABEL = 'Refresh Activity';

export const AUTOMATION_JOBS_ACKNOWLEDGEMENT_HELP_COPY =
  'Acknowledged runs may be cleaned up automatically. Pin this run to keep it in Activity.';

export const AUTOMATION_JOBS_RESUME_EVIDENCE_UNAVAILABLE_COPY =
  'Can’t tell if this run can resume. Review the project, then start a new run.';

export const AUTOMATION_JOBS_RESUME_ATTEMPTS_EXHAUSTED_COPY =
  'This run has been tried as many times as it can be.';

export const AUTOMATION_JOBS_RESUME_REMAINING_TARGETS_COPY =
  'Resume carries on with the photos that are left.';

/** "From here": a paused Look run lands on this line too, and its own review in the project can still resume it. */
export const AUTOMATION_JOBS_RESUME_REVIEW_PROJECT_COPY =
  'This run can’t resume from here. Review the project before running again.';

export const AUTOMATION_JOBS_RESUME_SAVED_COPY = 'Resume saved.';

export const AUTOMATION_JOBS_EXACT_TARGET_UNVERIFIED_COPY =
  'Could not find that run. Here is your current activity.';

export const AUTOMATION_JOBS_ARTIFACT_COPY = Object.freeze({
  next: 'Next Files',
  previous: 'Previous Files',
  retainedMetadata:
    'Only the list of files is kept here, not the files themselves.',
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
  total: number,
): string {
  return `Showing ${countNoun(visible, 'run')} of ${countNoun(total, 'run')}.`;
}

export function automationJobsEmptyPresentation(
  corruptCount: number,
  snapshotStale: boolean,
): { heading: string; body: string } {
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
  pageCount: number,
): string {
  return `Showing ${countNoun(displayedArtifactCount, 'file')} on page ${page.toLocaleString()} of ${pageCount.toLocaleString()}.`;
}

export function automationJobsBatchOutcomeSummary(
  statusLabel: string,
  metrics: { processed: number; skipped: number; exported: number },
): string {
  const { processed, skipped, exported } = metrics;
  return `${statusLabel}: ${countNoun(processed + skipped, 'photo')}. ${processed} processed · ${skipped} skipped · ${countNoun(exported, 'photo')} sent to your browser downloads.`;
}

/**
 * Compact one-line summary for a finished run's row in Activity History.
 * Includes only non-zero counts in the form "3 done · 6 need you".
 */
export function activityRunSummary(
  status: AutomationJobRecord['status'],
  counts: { readonly processed: number; readonly skipped: number; readonly needsCheck: number; readonly resolved?: number; readonly exported?: number } | null,
  /** Photos the run ended before reaching; a finished run has none. */
  notReached = 0,
): string {
  const parts: string[] = [];
  if (counts) {
    if (counts.processed > 0) parts.push(`${grouped(counts.processed)} done`);
    if (counts.skipped > 0) parts.push(`${grouped(counts.skipped)} skipped`);
    if (counts.resolved) parts.push(`${grouped(counts.resolved)} resolved`);
    if (counts.needsCheck > 0) parts.push(`${grouped(counts.needsCheck)} ${counts.needsCheck === 1 ? 'needs' : 'need'} you`);
    if (counts.exported) parts.push(`${grouped(counts.exported)} exported`);
  }
  if (status === 'succeeded') {
    if (parts.length > 0) return parts.join(' · ');
    return counts ? 'No photos' : JOB_OUTCOME_COPY.legacyDone;
  }
  const head = status === 'cancelled'
    ? 'Stopped'
    : status === 'failed'
      ? 'Failed'
      : status === 'interrupted'
        ? 'Interrupted'
        : PROJECT_RUN_STATUS_COPY.paused;
  if (notReached > 0) parts.push(`${grouped(notReached)} not reached`);
  return parts.length > 0 ? `${head} · ${parts.join(' · ')}` : head;
}
