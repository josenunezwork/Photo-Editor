import type {
  AutomationJobTargetResult,
  AutomationJobTargetResultsReadResult,
} from '@/lib/automation/project/jobs/targetResultsSnapshot';
import { countNoun } from '@/lib/shell/copyFormat';

export const AUTOMATION_JOB_TARGET_RESULTS_COPY = Object.freeze({
  title: 'Photo Results',
  review: 'Review Results',
  matchingPreparing: 'Preparing matching photos CSV…',
  noMatchingDownload: 'No captured photos match these criteria. No download was requested.',
  readFailed: 'Could not read the local photo results. Refresh Results to try again.',
  missing: 'This run is no longer available in local storage.',
  corruptJob: 'This run’s durable metadata is inconsistent. Photo outcomes cannot be verified.',
  unsupported: 'Photo Results is available for project recipe and set runs.',
  download: 'Download Results CSV',
  preparing: 'Preparing Results…',
  preparationFailed: 'Could not prepare the photo results CSV. No download was requested.',
  downloadUnconfirmed: 'The photo results CSV download could not be confirmed. Check your browser’s downloads before trying again.',
  noDownload: 'This snapshot has no photos. No download was created.',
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
  return `Photo results CSV download requested for ${countNoun(rowCount, 'photo')}. Confirm it saved.`;
}

export function automationJobMatchingTargetResultsDownloadRequested(rowCount: number): string {
  return `Matching photos CSV download requested for ${countNoun(rowCount, 'captured photo')} using the criteria captured when you chose Download. Confirm it saved.`;
}
