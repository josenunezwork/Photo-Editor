import { formatBytes } from '@/lib/document/documentStats';
import { countNoun, dimensionText } from '@/lib/shell/copyFormat';
import type { ProjectArchiveReceipt, ProjectArchiveRequestStatus } from './projectArchiveReceiptModel';

export const PROJECT_ARCHIVE_RECEIPT_COPY = {
  view: 'View Archive Details',
  title: 'Project Archive Details',
  deliveryTitle: 'Project Archive Download',
  partialTitle: 'Partial Archive',
  emptyTitle: 'Archive Has No Documents',
  close: 'Close',
  cancel: 'Cancel',
  request: 'Request Download',
  retry: 'Retry Download Request',
  again: 'Request Download Again',
  exportAgain: 'Export Project Again…',
  recover: 'Recover Sources…',
  addDocument: 'Add a document to export this project',
  recoveryUnavailable: 'Recover Sources is available with hosted access and a connected project source service. You can also re-grant access to original files or add stored Library snapshots before exporting again.',
  scope: 'Archives include stored Library snapshots and readable original files. Saved versions, Undo history, and unsaved edits in live tabs are excluded. Sources are read one at a time; this archive is not an atomic project checkpoint.',
  detached: 'Prepared download bytes have been released. Export Project Again builds a new archive from the project’s current sources.',
  prepared: 'Closing this dialog releases its prepared bytes. Archive details remain available during this Project Detail visit.',
  unavailableDetails: 'The complete captured metadata exceeds the archive-detail limits. Document names and exclusion reasons are unavailable here; the totals and download status are captured from the native report. This is not a complete detail list.',
  unavailableName: 'Captured project name unavailable within the receipt limit',
  empty: 'No documents could be included. Recover sources, re-grant access to original files, or add stored Library snapshots, then explicitly export again.',
  preparing: 'Preparing project archive…',
  loading: 'Loading archive details…',
  loadFailed: 'Archive details are unavailable. Reconnect and try opening them again; the captured receipt remains available during this visit.',
  retryDetails: 'Retry Loading Details',
  buildFailed: 'The project archive could not be prepared. Any previous archive receipt remains available.',
  included: 'Included Documents',
  excluded: 'Excluded Documents',
  name: 'Captured Project Name',
  filename: 'Suggested Filename',
  bytes: 'Archive Size',
  sourceTypes: 'Included Source Types',
  snapshot: 'Stored Library snapshot',
  original: 'Original file',
  identity: 'Captured document ID',
} as const;

export function projectArchiveRequestCopy(status: ProjectArchiveRequestStatus): string {
  return status === 'requested' ? 'Browser download requested; confirm the browser saved it.'
    : status === 'uncertain' ? 'The browser download request raised an error. It may already have been requested; check your downloads before retrying. A retry may create another download.'
      : 'No browser download has been requested for this archive.';
}

export function projectArchiveReceiptSummary(receipt: ProjectArchiveReceipt): string {
  return `This archive includes ${countNoun(receipt.includedCount, 'document')} and excludes ${countNoun(receipt.excludedCount, 'document')}.`;
}

export function projectArchiveSourceCounts(receipt: ProjectArchiveReceipt): string {
  return `${countNoun(receipt.snapshotCount, 'stored Library snapshot')} and ${countNoun(receipt.originalFileCount, 'original file')}`;
}

export function projectArchiveByteCount(bytes: number): string {
  return formatBytes(bytes);
}

export function projectArchiveRowSize(width: number, height: number): string {
  return dimensionText(width, height);
}
