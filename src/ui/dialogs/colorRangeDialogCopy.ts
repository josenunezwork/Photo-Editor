export const COLOR_RANGE_SAMPLE_ERROR = 'Color Range needs a rendered document to sample.';

/** Every visible string in Select ▸ Color Range. */
export const COLOR_RANGE_COPY = {
  title: 'Color Range',
  description: 'Selects every pixel close to the reference color, across all visible layers.',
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
} as const;
