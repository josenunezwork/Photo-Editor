import type {
  AutomationJobTargetResult,
  AutomationJobTargetResultsReadResult,
} from '@/lib/automation/project/jobs/targetResultsSnapshot';
import { countNoun } from '@/lib/shell/copyFormat';

import { storedRunReason } from './storedRunReason';

export const AUTOMATION_JOB_TARGET_RESULTS_COPY = Object.freeze({
  title: 'Results',
  review: 'Review Results',
  matchingPreparing: 'Preparing matching results CSV…',
  noMatchingDownload: 'No photos match these filters. No download was requested.',
  readFailed: 'Could not read these results on this device. Refresh Results to try again.',
  missing: 'This run is no longer available in local storage.',
  corruptJob: 'This run’s saved record is inconsistent, so its photo outcomes cannot be verified.',
  unsupported: 'Results are available for runs of recorded steps and sets.',
  download: 'Download Results CSV',
  preparing: 'Preparing Results…',
  preparationFailed: 'Could not prepare the results CSV. No download was requested.',
  downloadUnconfirmed: 'The results CSV download could not be confirmed. Check your browser’s downloads before trying again.',
  noDownload: 'These results have no photos. No download was created.',
  // Also CSV column headings, a file format, apart from `name`: the review on screen has its own.
  ordinal: 'Ordinal',
  name: 'Photo Name',
  /** The exported CSV's column name: a file format, so it does not follow the on-screen heading. */
  exportedName: 'Target Name',
  status: 'Status',
  downloads: 'Download Requests',
  reason: 'Reason',
  evidence: 'Evidence',
  unavailable: 'Unavailable',
  noReason: '—',
  missingEvidence: 'No durable ledger entry is available for this captured photo.',
  corruptEvidence: 'This photo’s durable ledger entry could not be validated.',
  mismatchedEvidence: 'The ledger identity does not match this captured photo.',
});

/** The reason as saved, for the CSV record. */
export function automationJobTargetResultReason(row: AutomationJobTargetResult): string {
  const copy = AUTOMATION_JOB_TARGET_RESULTS_COPY;
  return row.evidence === 'missing' ? copy.missingEvidence
    : row.evidence === 'corrupt' ? copy.corruptEvidence
      : row.evidence === 'mismatched' ? copy.mismatchedEvidence : row.reason ?? copy.noReason;
}

/** The same reason on screen, in plain words. `stored` is the saved text when it has none, for Details. */
export function automationJobTargetResultShownReason(row: AutomationJobTargetResult): { readonly text: string; readonly stored: string | null } {
  if (row.evidence !== 'matched' || row.reason === null) return { text: automationJobTargetResultReason(row), stored: null };
  const reason = storedRunReason(row.reason, row.status === 'skipped' ? 'photo' : 'uncertain-photo');
  return { text: reason.text, stored: reason.known ? null : reason.stored };
}

export function automationJobTargetResultsUnavailable(result: AutomationJobTargetResultsReadResult): string {
  const copy = AUTOMATION_JOB_TARGET_RESULTS_COPY;
  return result.status === 'missing' ? copy.missing
    : result.status === 'corrupt-job' ? copy.corruptJob : copy.unsupported;
}

export function automationJobTargetResultsDownloadRequested(rowCount: number): string {
  return `Results CSV download requested for ${countNoun(rowCount, 'photo')}. Confirm it saved.`;
}

export function automationJobMatchingTargetResultsDownloadRequested(rowCount: number): string {
  return `Matching results CSV download requested for ${countNoun(rowCount, 'photo')}, using the filters set when you chose Download. Confirm it saved.`;
}
