import { dimensionText } from '@/lib/shell/copyFormat';

export const GENERAL_IMAGE_INSPECTOR_COPY = {
  open: 'Inspect Result…',
  title: 'Inspect Result',
  description: 'Compare the retained source and selected result locally. Escape closes inspection; Tab moves between controls. In Swipe, arrow keys move the divider. In Toggle, Enter or Space switches images.',
  resolution: 'This view decodes the retained image bytes at their recorded dimensions. Fit scales them for display; enlarging the view adds no detail.',
  fit: 'Fit images to view',
  before: 'Before', after: 'After Keep',
  nativeDetail: 'Actual size · Drag either image or use the arrow keys to inspect the same area in both.',
  nativeLoading: 'Preparing native detail…',
  nativeUnavailable: 'Native detail is unavailable for this result or the source photo has changed. Fit still shows the retained working pair.',
  nativeDimensions: (width: number, height: number) => `Native photo: ${dimensionText(width, height)}. Turn off Fit to compare the original detail with the pixels Keep would apply.`,
  loading: 'Opening comparison…',
  sourceDimensions: (width: number, height: number) => `Retained source: ${dimensionText(width, height)}`,
  candidateDimensions: (width: number, height: number) => `Retained result: ${dimensionText(width, height)}`,
} as const;
