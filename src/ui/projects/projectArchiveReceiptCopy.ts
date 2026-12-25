import { APP_SHORT_NAME } from '@/lib/brand';
import { formatBytes } from '@/lib/document/documentStats';
import { countNoun, dimensionText } from '@/lib/shell/copyFormat';
import { savesGoStraightToDownloads } from '@/ui/canvas/hooks/projectSaveCopy';
import type { ProjectArchiveReceipt, ProjectArchiveRequestStatus } from './projectArchiveReceiptModel';

export const PROJECT_ARCHIVE_RECEIPT_COPY = {
  view: 'View Backup Details',
  title: 'Project Backup Details',
  deliveryTitle: 'Project Backup Download',
  partialTitle: 'Partial Backup',
  emptyTitle: 'Backup Has No Photos',
  close: 'Close',
  cancel: 'Cancel',
  request: 'Download',
  retry: 'Try Download Again',
  again: 'Download Again',
  exportAgain: 'Back Up Again…',
  recover: 'Recover Sources…',
  addDocument: 'Add a photo to back up this project',
  recoveryUnavailable: 'Recover Sources is not available here. Grant access to the original files, or add saved copies of the photos, then back up again.',
  scope: 'Files are read one at a time, so finish editing before backing up.',
  detached: 'Back Up Again makes a new download of this project.',
  prepared: 'Backup details stay available until you leave this project.',
  unavailableDetails: 'This project has too many files to list all the details here. The totals and download status are still available.',
  unavailableName: 'Project name unavailable',
  empty: 'No photos could be included. Grant access to the original files, or add saved copies of the photos, then back up again.',
  emptyDescription: 'No photos could be included in this backup. Grant access to the original files, add a saved copy, or download the cloud file, then try again.',
  addedPhotos: 'Added photos',
  skippedPhotos: 'Skipped photos',
  preparing: 'Preparing project backup…',
  loading: 'Loading backup details…',
  loadFailed: 'Backup details are unavailable. Reconnect and try opening them again; the result stays available during this visit.',
  retryDetails: 'Try Loading Details Again',
  buildFailed: 'The backup could not be made. Nothing was downloaded; try Back Up Again.',
  included: 'Included Photos',
  excluded: 'Skipped Photos',
  excludedUnknown: 'This photo could not be included. Check the file and back up the project again.',
  excludedPixels: "This photo isn't on this device. Get the original file and back up the project again.",
  excludedPermission: 'Its file could not be read. Grant access to the file and back up the project again.',
  excludedRemote: 'This file is on another device. Add it on this device and back up the project again.',
  excludedCloud: "Its cloud copy hasn't been downloaded to this device. Download it and back up the project again.",
  excludedTooLarge: 'This photo is too large for a file that opens again. Open it, make it smaller with Image Size or merge some layers, save it to the project, then back up again.',
  excludedUnreadable: `This version of ${APP_SHORT_NAME} can’t read this photo. It is still in the project. Reload the page to update ${APP_SHORT_NAME}, then back up the project again.`,
  excludedDetails: 'This photo has details a file could not be opened with again. Open it and export an image to keep the picture.',
  name: 'Project Name',
  filename: 'File Name',
  bytes: 'Backup Size',
  sourceTypes: 'Included File Types',
  snapshot: 'Saved photo',
  original: 'Original file',
  identity: 'Photo Reference',
} as const;

export function projectArchiveRequestCopy(status: ProjectArchiveRequestStatus): string {
  return status === 'requested' ? (savesGoStraightToDownloads() ? 'Backup saved to Downloads.' : 'Download started; confirm your browser saved it.')
    : status === 'uncertain' ? 'The download hit an error. It may already have started; check your downloads before trying again. Trying again may download a second copy.'
      : 'This backup has not been downloaded yet.';
}

export function projectArchiveReceiptSummary(receipt: ProjectArchiveReceipt): string {
  return projectArchiveCountSummary(countNoun(receipt.includedCount, 'photo'), countNoun(receipt.excludedCount, 'photo'), receipt.excludedCount);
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
  // The one reason that names the app, so only its last sentence is looked at.
  if (reason.endsWith(' It is still in the original project.')) return PROJECT_ARCHIVE_RECEIPT_COPY.excludedUnreadable;
  switch (reason) {
    case 'Its pixels are not on this device.': return PROJECT_ARCHIVE_RECEIPT_COPY.excludedPixels;
    case 'Its file could not be read (permission denied).': return PROJECT_ARCHIVE_RECEIPT_COPY.excludedPermission;
    case 'It lives on another device (a file handle that never left its origin).': return PROJECT_ARCHIVE_RECEIPT_COPY.excludedRemote;
    case 'Its cloud copy has not been downloaded to this device yet.': return PROJECT_ARCHIVE_RECEIPT_COPY.excludedCloud;
    case 'It is too large for a file that opens again.': return PROJECT_ARCHIVE_RECEIPT_COPY.excludedTooLarge;
    case 'It has details a file could not be opened with again.': return PROJECT_ARCHIVE_RECEIPT_COPY.excludedDetails;
    default: return PROJECT_ARCHIVE_RECEIPT_COPY.excludedUnknown;
  }
}

/** With nothing skipped the backup says "all N photos"; "skips 0 photos" read as a warning about nothing. */
export function projectArchiveCountSummary(included: string, excluded: string, excludedCount = -1): string {
  if (excludedCount === 0) return included === '1 photo' ? 'This backup includes 1 photo.' : `This backup includes all ${included}.`;
  return `This backup includes ${included} and skips ${excluded}.`;
}
