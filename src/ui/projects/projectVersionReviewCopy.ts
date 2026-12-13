/** Resident copy for the device-local saved-version review and its loading shell. */
export const PROJECT_VERSION_REVIEW_COPY = {
  launch: 'Review Versions…',
  original: 'Original',
  originalMeaning: 'Your original file (read-only)',
  title: 'Review Saved Versions',
  description: 'Compare the current version with the linked original or an earlier version saved on this device. Unsaved editor changes are not shown.',
  loading: 'Loading version review…',
  unavailable: 'Versions could not load. Close and try again.',
  changed: 'The available versions changed. Open Versions and start a fresh review.',
  busy: 'Finish the current document work before reviewing saved versions.',
  invalid: 'Versions are not available for this photo.',
  close: 'Close',
} as const;
