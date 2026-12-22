import type { AutomationJobTargetResult } from '@/lib/automation/project/jobs/targetResultsSnapshot';
import { countNoun } from '@/lib/shell/copyFormat';
import { exactTimeText } from '@/lib/shell/timeFormat';

import { AUTOMATION_JOB_TARGET_RESULTS_COPY } from '@/ui/automation/jobs/automationJobTargetResultsCopy';

// Status, paging and capture labels load with the Target Results review; Jobs keeps the entry and download copy.
export const TARGET_RESULTS_REVIEW_COPY = Object.freeze({
  ...AUTOMATION_JOB_TARGET_RESULTS_COPY,
  description: 'Captured target names and durable ledger facts stay on this device. Succeeded means the target recipe finished; download requests do not confirm that files saved.',
  needsCheck: 'Needs a check',
  loading: 'Reading Target Results…',
  refreshing: 'Refreshing Target Results…',
  refresh: 'Refresh Results',
  findAndFilter: 'Find and Filter',
  loadingInvestigation: 'Loading Find and Filter…',
  investigationFailed: 'Find and Filter could not load. Basic review and this snapshot’s CSV remain available. Try Find and Filter again when online.',
  refreshPositionChanged: 'The previous first visible target no longer matches. Showing the next matching page, or the last matching page if none follows.',
  refreshNoMatches: 'The previous first visible target no longer matches. This refreshed capture has no matching targets.',
  stale: 'This run changed after these results were captured. Refresh to read its current durable evidence.',
  all: 'All',
  needsReview: 'Needs Review',
  filterLabel: 'Target results filter',
  filterHelp: 'Needs Review shows skipped or uncertain targets and missing, corrupt, or mismatched ledger evidence.',
  empty: 'This captured run has no targets.',
  noReview: 'No captured targets need review in this snapshot.',
  downloadCaptured: 'Download This Snapshot CSV',
  close: 'Close',
  previous: 'Previous Page',
  next: 'Next Page',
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
  zoomGroupLabel: 'Comparison zoom controls',
  zoomOut: 'Zoom out',
  zoomIn: 'Zoom in',
  fit: 'Fit',
  actualSize: '100%',
  doubleSize: '200%',
  centerView: 'Center',
  zoomPercent: (scale: number, fitted: boolean) =>
    `${Math.max(1, Math.round(scale * 100)).toString()}%${fitted ? ' · Fit' : ''}`,
  panHint: 'Drag or use Arrow keys to pan both views together at 100%. Scroll to zoom.',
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
  if (row.needsCheck) return TARGET_RESULTS_REVIEW_COPY.needsCheck;
  return row.status === null ? AUTOMATION_JOB_TARGET_RESULTS_COPY.unavailable : STATUS_LABELS[row.status];
}

export function automationJobTargetResultsPageSummary(page: number, pageCount: number, rowCount: number): string {
  return `Page ${(page + 1).toLocaleString()} of ${pageCount.toLocaleString()} · ${countNoun(rowCount, 'target')}`;
}

export function automationJobTargetResultsCapturedAt(updatedAt: number): string {
  return `Captured run update: ${exactTimeText(updatedAt, { seconds: true })}`;
}
