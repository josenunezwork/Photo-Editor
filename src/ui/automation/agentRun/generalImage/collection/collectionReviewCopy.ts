export const COLLECTION_REVIEW_COPY = {
  previewLabel: (mode: 'before' | 'after', name: string) => `${mode === 'before' ? 'Before' : 'After'}: ${name}`,
  mode: 'Preview display',
  before: 'Before',
  after: 'After',
  unavailable: 'Review preview unavailable',
  legacy: 'Only the result preview was retained',
  editIndividually: 'Edit Individually',
  fullSizeUnavailable: 'Full-size image unavailable. This retained preview is for display only.',
};
