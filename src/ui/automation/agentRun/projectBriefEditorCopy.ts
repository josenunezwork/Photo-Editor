export const PROJECT_BRIEF_EDITOR_COPY = {
  constraintsHelp: 'What to avoid or leave unchanged',
  /** The Clear Instructions button after it has cleared; it puts the same words back. */
  undoClear: 'Undo Clear',
  saveFailed: 'These instructions could not be saved on this device.',
  /** The same words as a failed note's button. */
  saveAgain: 'Save Again',
  unsaved: (reason: string) => `Not saved yet: ${reason} Your draft stays here when you switch projects.`,
} as const;
