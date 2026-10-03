import type { LibraryDocumentVersion } from '@/lib/library/types';

/** Copy owned by Project Detail for capture identity, opening, save feedback, and archive requests. */
export const PROJECT_DETAIL_COPY = {
  addCurrentLabel: (title: string): string => `Add “${title}”`,
  addCurrentTooltip: (title: string): string => `Add “${title}” to this project`,
  colorSaveFailed: (projectName: string): string => `Could not save the color for “${projectName}”.`,
  emptyDrop: 'No files were added from this drop. Try dropping supported files directly or placing them near the top of the folder.',
  notesQueued: 'Notes have unsaved changes.',
  notesSaving: 'Saving notes…',
  notesFailed: 'Notes could not be saved. Your draft remains available while this tab is open.',
  notesHeaderFailed: 'Save failed',
  notesRetry: 'Retry Save',
  notesSaveFailedToast: 'Could not save the project notes.',
  notesSaveUnconfirmed: 'Could not confirm the project notes were saved.',
  archiveDownloadRequested: (projectName: string): string => `Browser download requested for “${projectName}”. Confirm it saved.`,
  archivePartialRequested: 'Browser download requested. Check your downloads before requesting another copy; GIMPshop Web cannot confirm it saved.',
  archivePartialFailed: 'Could not request the browser download. Try again.',
  archiveDownloadAction: 'Download Partial Archive',
  archiveDownloadAgain: 'Download Again',
  archiveDownloadRetry: 'Retry Download',
  openPending: (title: string, projectName: string, versionDescription?: string): string =>
    versionDescription
      ? `Opening a copy of ${versionDescription} for “${title}” from “${projectName}”…`
      : `Opening “${title}” from “${projectName}”…`,
  openNotOpened: (title: string, projectName: string, versionDescription?: string): string =>
    versionDescription
      ? `A copy of ${versionDescription} for “${title}” from “${projectName}” was not opened.`
      : `“${title}” from “${projectName}” was not opened.`,
  openRetry: 'Retry Open',
  openDismiss: 'Dismiss',
  openTargetUnavailable: 'The requested document or version changed or is no longer available. Review the project and choose Open again.',
  openTabLimit: 'Document tab limit reached — close a tab before opening another.',
  openPixelsUnavailable: 'This document’s pixels are no longer available.',
  openDocumentFailed: 'Could not open the document.',
  openVersionFailed: 'Could not open the version.',
  openVersionCopy: (description: string): string => `Open a copy of ${description}`,
  restoreVersion: (description: string): string => `Restore ${description}`,
  restoreVersionBody: (description: string, currentTitle: string): string =>
    `Restore ${description} for “${currentTitle}”? The current version will become a saved version.`,
  restoreVersionNotRestored: 'The selected version was not restored. Cancel to review the project, then reopen Versions if it is still available.',
} as const;

export function versionHistoryLabel(title: string): string {
  return `Version history for “${title}”`;
}

const versionSavedAtFormatter = new Intl.DateTimeFormat(undefined, {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  second: '2-digit',
});

export function projectVersionDescription(
  version: Pick<LibraryDocumentVersion, 'savedAt' | 'title'>,
  position: number,
  total: number,
): string {
  const date = new Date(version.savedAt);
  const savedAt = Number.isFinite(date.getTime())
    ? versionSavedAtFormatter.format(date)
    : 'Save time unavailable';
  const title = version.title?.trim();
  return `Version ${position.toString()} of ${total.toString()}${title ? ` · “${title}”` : ''} · ${savedAt}`;
}
