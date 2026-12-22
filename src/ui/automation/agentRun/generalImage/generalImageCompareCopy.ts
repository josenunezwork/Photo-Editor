export const GENERAL_IMAGE_COMPARE_COPY = Object.freeze({
  group: 'Compare images',
  mode: 'Comparison mode',
  source: 'Before',
  candidate: 'After',
  swipe: 'Swipe position',
  swipeValue: (percent: number) => `${String(percent)}% Before`,
  changes: 'Changed pixels',
  protected: 'Protected area',
  changesLegend: 'Highlight marks pixels that differ from Before. It does not judge whether the edit is correct.',
  protectedLegend: 'Highlight marks transparent mask pixels that were protected from editing.',
});
