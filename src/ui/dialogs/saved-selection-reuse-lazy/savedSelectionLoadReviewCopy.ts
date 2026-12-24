import { dimensionText, numberText } from '@/lib/shell/copyFormat';

export const SAVED_SELECTION_LOAD_REVIEW_COPY = {
  source: 'Source',
  sourceLabel: 'Stored selection',
  combine: 'Combine',
  combineLabel: 'Stored selection combine mode',
  invert: 'Invert the stored selection first',
  apply: 'Load Selection',
  current: 'Current selection',
  lastReviewed: 'Selection when this opened',
  empty: 'Empty selection',
  none: 'None',
  invertedBadge: 'Inverted',
  detailsSummary: 'Details',
  featherValue: (radius: number) => `Feather ${numberText(radius, 1)} px`,
  optionLabel: (name: string, width: number, height: number) => `${name} · ${dimensionText(width, height, '')}`,
  previewAlt: (name: string, inverted: boolean) => (inverted ? `Inverted preview of ${name}` : `Preview of ${name}`),
  applying: 'Loading the selection…',
  unconfirmed: 'Could not confirm that the selection changed. Check the photo and History before trying again.',
  unchanged: 'The selection did not change.',
  loadedWithError: 'The selection loaded, but something went wrong afterward. Check the photo and History.',
};
