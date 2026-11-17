import type {
  AutomationJobTargetResult,
  AutomationJobTargetResultsReadResult,
} from '@/lib/automation/project/jobs/targetResultsSnapshot';
import { countNoun } from '@/lib/shell/copyFormat';

export const AUTOMATION_JOB_TARGET_RESULTS_COPY = Object.freeze({
  title: 'Target Results',
  review: 'Review Target Results',
  description: 'Captured target names and durable ledger facts stay on this device. Succeeded means the target recipe finished; download requests do not confirm that files saved.',
  loading: 'Reading Target Results…',
  refreshing: 'Refreshing Target Results…',
  refresh: 'Refresh Results',
  findAndFilter: 'Find and Filter',
  loadingInvestigation: 'Loading Find and Filter…',
  investigationFailed: 'Find and Filter could not load. Basic review and this snapshot’s CSV remain available. Try Find and Filter again when online.',
  refreshPositionChanged: 'The previous first visible target no longer matches. Showing the next matching page, or the last matching page if none follows.',
  refreshNoMatches: 'The previous first visible target no longer matches. This refreshed capture has no matching targets.',
  matchingPreparing: 'Preparing matching targets CSV…',
  noMatchingDownload: 'No captured targets match these criteria. No download was requested.',
  stale: 'This job changed after these results were captured. Refresh to read its current durable evidence.',
  all: 'All',
  needsReview: 'Needs Review',
  filterLabel: 'Target results filter',
  filterHelp: 'Needs Review shows skipped or uncertain targets and missing, corrupt, or mismatched ledger evidence.',
  empty: 'This captured job has no targets.',
  noReview: 'No captured targets need review in this snapshot.',
  readFailed: 'Could not read the local target results. Refresh Results to try again.',
  missing: 'This job is no longer available in local storage.',
  corruptJob: 'This job’s durable metadata is inconsistent. Target outcomes cannot be verified.',
  unsupported: 'Target Results is available for ordinary project batches.',
  download: 'Download Target Results CSV',
  downloadCaptured: 'Download This Snapshot CSV',
  preparing: 'Preparing Target Results…',
  preparationFailed: 'Could not prepare the target results CSV. No download was requested.',
  downloadUnconfirmed: 'The target results CSV download could not be confirmed. Check your browser’s downloads before trying again.',
  noDownload: 'This snapshot has no targets. No download was created.',
  close: 'Close',
  previous: 'Previous Page',
  next: 'Next Page',
  ordinal: 'Ordinal',
  name: 'Target Name',
  status: 'Status',
  downloads: 'Download Requests',
  reason: 'Reason',
  evidence: 'Evidence',
  unavailable: 'Unavailable',
  noReason: '—',
  missingEvidence: 'No durable ledger entry is available for this captured target.',
  corruptEvidence: 'This target’s durable ledger entry could not be validated.',
  mismatchedEvidence: 'The ledger identity does not match this captured target.',
  viewModeLabel: 'Target results layout',
  gridView: 'Results Grid',
  tableView: 'Status Table',
  before: 'Before',
  after: 'After',
  noBeforePreview: 'No source preview',
  noAfterPreview: 'No output preview',
  failedOutputBadge: 'Needs Review',
  compareCardAction: (name: string) => `Compare before and after for “${name}”`,
  compareHint: 'Click to compare large',
  compareDialogTitle: (ordinal: number, name: string) => `#${ordinal.toString()} · ${name}`,
  compareDialogDescription: 'Drag the split handle or use the slider to compare before and after.',
  compareModeLabel: 'Comparison view',
  compareSplit: 'Split',
  compareSideBySide: 'Side by Side',
  compareBeforeOnly: 'Before Only',
  compareAfterOnly: 'After Only',
  splitSliderLabel: 'Before and after split position',
  splitValueText: (percent: number) => `${Math.round(percent).toString()}% before`,
  previousTarget: 'Previous Target',
  nextTarget: 'Next Target',
  downloadCountBadge: (count: number | null) =>
    count === null ? 'Downloads unavailable' : countNoun(count, 'download'),
  attentionSummary: (count: number) =>
    `${countNoun(count, 'target')} ${count === 1 ? 'needs' : 'need'} visual or ledger review.`,
});

const STATUS_LABELS = Object.freeze({
  pending: 'Pending', running: 'Running', succeeded: 'Succeeded', skipped: 'Skipped', uncertain: 'Uncertain',
});

export function automationJobTargetResultStatus(row: AutomationJobTargetResult): string {
  if (row.evidence !== 'matched') {
    return row.evidence === 'missing' ? 'Missing Evidence'
      : row.evidence === 'corrupt' ? 'Corrupt Evidence' : 'Mismatched Evidence';
  }
  return row.status === null ? AUTOMATION_JOB_TARGET_RESULTS_COPY.unavailable : STATUS_LABELS[row.status];
}

export function automationJobTargetResultReason(row: AutomationJobTargetResult): string {
  const copy = AUTOMATION_JOB_TARGET_RESULTS_COPY;
  return row.evidence === 'missing' ? copy.missingEvidence
    : row.evidence === 'corrupt' ? copy.corruptEvidence
      : row.evidence === 'mismatched' ? copy.mismatchedEvidence : row.reason ?? copy.noReason;
}

export function automationJobTargetResultsUnavailable(result: AutomationJobTargetResultsReadResult): string {
  const copy = AUTOMATION_JOB_TARGET_RESULTS_COPY;
  return result.status === 'missing' ? copy.missing
    : result.status === 'corrupt-job' ? copy.corruptJob : copy.unsupported;
}

export function automationJobTargetResultsDownloadRequested(rowCount: number): string {
  return `Target results CSV download requested for ${countNoun(rowCount, 'target')}. Confirm it saved.`;
}

export function automationJobMatchingTargetResultsDownloadRequested(rowCount: number): string {
  return `Matching targets CSV download requested for ${countNoun(rowCount, 'captured target')} using the criteria captured when you chose Download. Confirm it saved.`;
}

export function automationJobTargetResultsPageSummary(page: number, pageCount: number, rowCount: number): string {
  return `Page ${(page + 1).toLocaleString()} of ${pageCount.toLocaleString()} · ${countNoun(rowCount, 'target')}`;
}

export function automationJobTargetResultsCapturedAt(updatedAt: number): string {
  return `Captured job update: ${new Date(updatedAt).toLocaleString()}`;
}
