export const COLOR_RANGE_SAMPLE_ERROR = 'Color Range needs a rendered document to sample.';
export const COLOR_RANGE_COMPUTE_ERROR = 'Color Range could not finish. Choose Select Colors to try again.';
/** Names the dialog's own Threshold control. */
export const COLOR_RANGE_NO_MATCH_ERROR = 'No pixels match. Raise Threshold or pick another color.';
export const COLOR_RANGE_DOCUMENT_CHANGED_ERROR = 'The photo changed. Choose Select Colors again.';

/** Every visible string in Select ▸ Color Range. */
export const COLOR_RANGE_COPY = {
  title: 'Color Range',
  reference: 'Reference',
  referenceAria: 'Color range reference color',
  selectBy: 'Select by',
  selectByAria: 'Color range criterion',
  combine: 'Combine',
  combineAria: 'Color range combine mode',
  combineItemAria: (label: string) => label + ' color range selection',
  threshold: 'Threshold',
  feather: 'Feather',
  pixelsUnit: 'px',
  edge: 'Edge',
  edgeAria: 'Color range edge antialiasing',
  edgeSmooth: 'Smooth',
  edgeSmoothAria: 'Smooth color range edge',
  edgeHard: 'Hard',
  edgeHardAria: 'Hard color range edge',
  action: 'Select Colors',
  noDocumentReason: 'Open a photo first',
  selecting: 'Selecting colors…',
  /** Said while nothing matches and nothing has been set yet: what to do, not what failed. */
  pick: 'Click a color in the photo to select it',
  previewAria: 'Matched pixels. Click a color to choose it.',
  noMatch: 'No matching pixels',
  noMatchDetail: 'Raise Threshold or pick another color',
} as const;
