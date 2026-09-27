/** Copy owned by Project Detail for capture identity, save feedback, and archive requests. */
export const PROJECT_DETAIL_COPY = {
  addCurrentLabel: (title: string): string => `Add “${title}”`,
  addCurrentTooltip: (title: string): string => `Add “${title}” to this project`,
  colorSaveFailed: (projectName: string): string => `Could not save the color for “${projectName}”.`,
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
} as const;
