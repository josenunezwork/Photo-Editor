/** Copy for keeping a person's own edit of a photo as its fix, and the "Fixed by you" section of the checks. */
export const PROJECT_METHOD_KEEP_MY_EDIT_COPY = {
  keepMyEdit: 'Keep my edit',
  keepMyEditHelp: 'Counts your own edit of this photo as the fix. Nothing is saved or changed.',
  keepFailed: 'Your edit could not be kept on this device. Nothing changed.',
  fixedSection: (count: number) => `Fixed by you (${count})`,
  fixedNote: 'You edited these after the run and kept your edit.',
  fixedPill: 'Fixed by you',
  takeBack: 'Take back',
  takeBackFailed: 'This could not be taken back on this device. Nothing changed.',
} as const;
