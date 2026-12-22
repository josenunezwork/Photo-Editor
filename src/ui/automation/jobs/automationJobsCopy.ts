import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { JOB_OUTCOME_COPY } from '@/lib/automation/project/jobs/jobOutcomeCopy';
import { countNoun } from '@/lib/shell/copyFormat';
import { PROJECT_RUN_STATUS_COPY } from '@/ui/projects/projectRunStatusCopy';
import { PROJECT_BATCH_EXPORT_COPY } from '@/ui/projects/projectBatchExportCopy';

export const ACTIVITY_COPY = {
  title: 'Activity',
  open: 'Open activity',
  close: 'Close activity',
  description: 'Progress and results saved on this device.',
  openProject: 'Open Project',
  /** Project exports from the last day, after Queued; a finished row reuses the Recents receipt line verbatim. */
  exportsHeading: 'Exports',
  exporting: (done: number, total: number) => `Exporting ${done} of ${total}`,
  stopExport: PROJECT_BATCH_EXPORT_COPY.running,
  stoppingExport: PROJECT_BATCH_EXPORT_COPY.stopping,
  applyingLook: (look: string, project: string) => `Applying ${look} to ${project}`,
  lookInProject: (look: string, project: string) => `${look} in ${project}`,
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
  /** The Hub corner's line for a Look that finished in the last hour; the summary is History's own row line. */
  finishedLook: (lookName: string, summary: string) => `Look · ${lookName} · ${summary}`,
  /** Under the newest run of the same Look and project: how many older ones are folded away, and how many still wait on you. */
  earlierRuns: (count: number, needYou: number) =>
    `${countNoun(count, 'earlier run')}${needYou > 0 ? ` · ${needYou} ${needYou === 1 ? 'needs' : 'need'} you` : ''}`,
  progress: (status: AutomationJobRecord['status'], lookName: string | null,
    counts?: Pick<NonNullable<AutomationJobRecord['batchSummary']>, 'completed' | 'total'>) => {
    // Status and counts lead so a long Look name can only truncate itself.
    const at = counts ? ` ${counts.completed} of ${counts.total}` : '';
    if (status === 'running') return counts ? `Applying${at}${lookName ? ` · ${lookName}` : ''}` : lookName ? `Applying ${lookName}` : 'Applying recorded steps';
    if (status === 'queued') return lookName ? `${lookName} is waiting` : 'Recorded steps waiting';
    const paused = status === 'paused' && lookName !== null;
    // "Stopped" is only the word for a run someone ended; a failure or an interruption says so.
    const head = paused ? PROJECT_RUN_STATUS_COPY.paused
      : status === 'failed' ? 'Failed'
        : status === 'interrupted' ? 'Interrupted'
          : 'Stopped';
    if (!counts) return lookName ? (paused ? head : `${lookName} ${head.toLowerCase()}`) : `Recorded steps ${head.toLowerCase()}`;
    if (!lookName) return `Recorded steps ${head.toLowerCase()} · ${counts.completed} of ${counts.total}`;
    return `${head} · ${counts.completed} of ${counts.total} · ${lookName}`;
  },
};

/**
 * Compact one-line summary for a finished Look row in Activity History.
 * Includes only non-zero counts in the form "3 done · 6 need you".
 */
export function activityLookRunSummary(
  status: AutomationJobRecord['status'],
  counts: { readonly processed: number; readonly skipped: number; readonly needsCheck: number } | null,
  /** Photos the run ended before reaching; a finished run has none. */
  notReached = 0,
): string {
  const parts: string[] = [];
  if (counts) {
    if (counts.processed > 0) parts.push(`${counts.processed} done`);
    if (counts.skipped > 0) parts.push(`${counts.skipped} skipped`);
    if (counts.needsCheck > 0) parts.push(`${counts.needsCheck} ${counts.needsCheck === 1 ? 'needs' : 'need'} you`);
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
  if (notReached > 0) parts.push(`${notReached} not reached`);
  return parts.length > 0 ? `${head} · ${parts.join(' · ')}` : head;
}
