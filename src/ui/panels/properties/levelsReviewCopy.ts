export const LEVELS_REVIEW_COPY = {
  launch: 'Edit Levels…',
  loading: 'Opening Levels review…',
  closeLoading: 'Close Levels Review',
  loadFailed: 'Levels review could not load. Close this review to try again; the quick controls remain available.',
  unavailable: 'Select a unique Levels effect on an unlocked layer and finish previews or numeric edits. Review supports complete Value, Red, Green, Blue and Alpha settings with endpoints from 0 to 1 in black-to-white order and Gamma from 0.1 to 10. Unsupported stored settings are left unchanged; the quick controls remain available.',
  retired: 'This Levels review is no longer current. Close it and open a new review from Properties.',
  applied: 'The complete Levels map was applied as one edit. Close to inspect the image and use Undo.',
  unchanged: 'Levels are unchanged. No edit was added to History.',
  refused: 'Levels were not applied. Inspect the current effect before opening a new review.',
  unconfirmed: 'Application could not be confirmed. Inspect the effect and History before making another edit.',
  undoLabel: 'Edit Levels',
} as const;
