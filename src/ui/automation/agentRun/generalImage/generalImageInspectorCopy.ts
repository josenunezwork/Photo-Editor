import { dimensionText } from '@/lib/shell/copyFormat';

export const GENERAL_IMAGE_INSPECTOR_COPY = {
  open: 'Inspect Result…',
  title: 'Inspect Result',
  description: 'Compare the retained source and selected result locally. Escape closes inspection; Tab moves between controls. In Swipe, arrow keys move the divider. In Toggle, Enter or Space switches images.',
  resolution: 'This view decodes the retained image bytes at their recorded dimensions. Fit scales them for display; enlarging the view adds no detail.',
  fit: 'Fit images to view',
  loading: 'Opening comparison…',
  sourceDimensions: (width: number, height: number) => `Retained source: ${dimensionText(width, height)}`,
  candidateDimensions: (width: number, height: number) => `Retained result: ${dimensionText(width, height)}`,
} as const;
