/** Resident copy for the device-local saved-version review and its loading shell. */
export const PROJECT_VERSION_REVIEW_COPY = {
  launch: 'Review Versions…',
  original: 'Original',
  originalMeaning: 'Read-only linked original · no stored copy',
  title: 'Review Saved Versions',
  description: 'Compare the current version with the linked original or an earlier version saved on this device. Unsaved editor changes are not shown.',
  loading: 'Loading version review…',
  unavailable: 'Version review could not load. Close and choose Review Versions again when the optional review is available.',
  changed: 'The available versions changed. Open Versions and start a fresh review.',
  busy: 'Finish the current document work before reviewing saved versions.',
  invalid: 'Saved version review is unavailable for this document. Review its current Library source.',
  close: 'Close',
} as const;
