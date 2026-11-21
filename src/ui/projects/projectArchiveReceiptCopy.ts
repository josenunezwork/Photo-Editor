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
  recoveryUnavailable: 'Recover Sources is available with hosted access and a connected project source service. You can also re-grant access to original files or add photos saved in the project before exporting again.',
  scope: 'Archives include photos saved in the project and readable original files. Saved versions, Undo history, and unsaved edits in live tabs are excluded. Files are read one at a time, so finish editing before exporting.',
  detached: 'Export Project Again prepares a new download from this project.',
  prepared: 'Archive details remain available until you leave this project.',
  unavailableDetails: 'This project has too many files to list all the details here. The totals and download status are still available.',
  unavailableName: 'Project name unavailable',
  empty: 'No documents could be included. Recover sources, re-grant access to original files, or add photos saved in the project, then explicitly export again.',
  preparing: 'Preparing project archive…',
  loading: 'Loading archive details…',
  loadFailed: 'Archive details are unavailable. Reconnect and try opening them again; the result remains available during this visit.',
  retryDetails: 'Retry Loading Details',
  buildFailed: 'The project archive could not be prepared. Any previous archive receipt remains available.',
  included: 'Included Documents',
  excluded: 'Excluded Documents',
  excludedUnknown: 'This document could not be included. Check the source and export the project again.',
  excludedPixels: 'Its pixels are not on this device. Recover the source and export the project again.',
  excludedPermission: 'Its file could not be read. Grant access to the file and export the project again.',
  excludedRemote: 'This file is on another device. Add it on this device and export the project again.',
  excludedCloud: 'Its cloud copy has not been downloaded to this device. Download it and export the project again.',
  name: 'Project Name',
  filename: 'Suggested Filename',
  bytes: 'Archive Size',
  sourceTypes: 'Included Source Types',
  snapshot: 'Saved photo',
  original: 'Original file',
  identity: 'Document ID',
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
  return `${countNoun(receipt.snapshotCount, 'saved photo')} and ${countNoun(receipt.originalFileCount, 'original file')}`;
}

export function projectArchiveByteCount(bytes: number): string {
  return formatBytes(bytes);
}

export function projectArchiveRowSize(width: number, height: number): string {
  return dimensionText(width, height);
}

export function projectArchiveExcludedReason(reason: string): string {
  switch (reason) {
    case 'Its pixels are not on this device.': return PROJECT_ARCHIVE_RECEIPT_COPY.excludedPixels;
    case 'Its file could not be read (permission denied).': return PROJECT_ARCHIVE_RECEIPT_COPY.excludedPermission;
    case 'It lives on another device (a file handle that never left its origin).': return PROJECT_ARCHIVE_RECEIPT_COPY.excludedRemote;
    case 'Its cloud copy has not been downloaded to this device yet.': return PROJECT_ARCHIVE_RECEIPT_COPY.excludedCloud;
    default: return PROJECT_ARCHIVE_RECEIPT_COPY.excludedUnknown;
  }
}
