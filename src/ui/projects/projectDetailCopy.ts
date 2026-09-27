/** Copy owned by Project Detail for exact capture identity and color-write feedback. */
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
} as const;
