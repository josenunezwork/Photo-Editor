export const TRIM_COPY = {
  action: 'Trim',
  applied: 'Trim applied.',
  blank: 'The whole photo matches, so nothing would be left.',
  failed: 'The photo could not be read. Close this and try again.',
  nothing: 'Nothing to trim: no chosen side has an empty border.',
  nothingTopLeft: 'Nothing matches the top-left color on the chosen sides. Try Bottom right or raise Tolerance.',
  nothingBottomRight: 'Nothing matches the bottom-right color on the chosen sides. Try Top left or raise Tolerance.',
  reading: 'Reading the photo…',
  sides: 'Choose at least one side.',
  title: 'Trim',
} as const;
