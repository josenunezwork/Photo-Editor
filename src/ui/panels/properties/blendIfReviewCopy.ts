export const BLEND_IF_REVIEW_COPY = {
  launch: 'Edit Ranges…',
  loading: 'Opening Blend If range review…',
  closeLoading: 'Close Range Review',
  loadFailed: 'Range review could not load. The quick controls remain available.',
  unavailable: 'Use one solely selected, unlocked raster layer with a unique identity and valid Blend If ranges. Finish previews before opening range review.',
  retired: 'This range review is no longer current. Close it and open a new review from Properties.',
  applied: 'The complete Blend If setting was applied as one edit. Close to inspect the layer and use document Undo.',
  unchanged: 'The Blend If setting is unchanged. No edit was added to History.',
  refused: 'The ranges were not applied. Inspect the current layer before opening a new review.',
  unconfirmed: 'Application could not be confirmed. Inspect the layer and History before making another edit.',
} as const;
