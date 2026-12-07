/** Words for the before and after divider on the photo. */
export const RESULT_SPLIT_COMPARE_COPY = Object.freeze({
  region: 'Before and after on your photo',
  handle: 'Compare before and after',
  handleTitle: 'Drag across the photo to compare with Before',
  before: 'Before',
  after: 'After',
  valueRest: 'Showing After only',
  valueAll: 'Showing Before only',
  value: (percent: number) => `Before on the left ${String(Math.round(percent))}% of the photo, After on the right`,
});
